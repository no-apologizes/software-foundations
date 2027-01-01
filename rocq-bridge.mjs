import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';

const COQIDETOP = '/home/apologizes/.opam/apodeixis/bin/coqidetop';
const WSL_DISTRO = 'archlinux';
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const QUIT_TIMEOUT_MS = 2000;
const INTERRUPT_TIMEOUT_MS = 5000;
// Printed results are 'notice'; 'info' is chatter such as "foo is defined".
const HIDDEN_LEVELS = new Set(['debug', 'info']);

// Chapters import each other, so Rocq runs where their compiled .vo files are.
const LF_DIR = join(import.meta.dirname, 'sf-source', 'lf');
const LF_FLAGS = ['-Q', '.', 'LF'];

// --- XML helpers ---

function escapeXml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlInit() {
  return '<call val="Init"><option val="none"/></call>';
}

function xmlAdd(sentence, tipStateId) {
  return '<call val="Add"><pair>' +
    '<pair><pair><pair>' +
    `<string>${escapeXml(sentence)}</string><int>-1</int>` +
    `</pair><pair><state_id val="${tipStateId}"/>` +
    '<bool val="true"/></pair></pair>' +
    '<int>0</int></pair>' +
    '<pair><int>0</int><int>0</int></pair>' +
    '</pair></call>';
}

function xmlEditAt(stateId) {
  return `<call val="Edit_at"><state_id val="${stateId}"/></call>`;
}

function xmlGoal() {
  return '<call val="Goal"><unit/></call>';
}

function xmlQuery(queryStr, stateId) {
  return '<call val="Query"><pair>' +
    `<route_id val="0"/><pair><string>${escapeXml(queryStr)}</string>` +
    `<state_id val="${stateId}"/></pair></pair></call>`;
}

function xmlQuit() {
  return '<call val="Quit"><unit/></call>';
}

// --- Minimal streaming XML parser ---
// Parses the coqidetop XML protocol into a tree of nodes.
// Each node: { tag, attrs: {}, children: [], text: '' }
// Self-closing tags produce a node with no children.

class XmlParser {
  constructor(onElement) {
    this.onElement = onElement;
    this.buf = '';
    this.stack = [];
    this.depth = 0;
  }

  feed(chunk) {
    this.buf += chunk;
    this._parse();
  }

  _parse() {
    while (this.buf.length > 0) {
      if (this.buf[0] === '<') {
        const end = this.buf.indexOf('>');
        if (end === -1) return;
        const raw = this.buf.slice(1, end);
        this.buf = this.buf.slice(end + 1);

        if (raw.startsWith('/')) {
          // Closing tag
          const node = this.stack.pop();
          this.depth--;
          if (this.depth === 0) {
            this.onElement(node);
          } else if (this.stack.length > 0) {
            this.stack[this.stack.length - 1].children.push(node);
          }
        } else if (raw.endsWith('/')) {
          // Self-closing
          const node = this._parseTag(raw.slice(0, -1));
          if (this.depth === 0) {
            this.onElement(node);
          } else if (this.stack.length > 0) {
            this.stack[this.stack.length - 1].children.push(node);
          }
        } else if (raw.startsWith('?') || raw.startsWith('!')) {
          // Processing instruction or doctype — skip
        } else {
          // Opening tag
          const node = this._parseTag(raw);
          this.stack.push(node);
          this.depth++;
        }
      } else {
        // Text content — insert as a text-only child to preserve ordering
        const next = this.buf.indexOf('<');
        if (next === -1) return;
        const text = this.buf.slice(0, next);
        this.buf = this.buf.slice(next);
        if (this.stack.length > 0 && text.length > 0) {
          const decoded = unescapeXml(text);
          const parent = this.stack[this.stack.length - 1];
          parent.text += decoded;
          parent.children.push({ tag: '', attrs: {}, children: [], text: decoded });
        }
      }
    }
  }

  _parseTag(raw) {
    const node = { tag: '', attrs: {}, children: [], text: '' };
    const trimmed = raw.trim();
    const spaceIdx = trimmed.search(/\s/);
    if (spaceIdx === -1) {
      node.tag = trimmed;
    } else {
      node.tag = trimmed.slice(0, spaceIdx);
      const attrStr = trimmed.slice(spaceIdx);
      const re = /(\w+)\s*=\s*"([^"]*)"/g;
      let m;
      while ((m = re.exec(attrStr)) !== null) {
        node.attrs[m[1]] = unescapeXml(m[2]);
      }
    }
    return node;
  }
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

// --- XML tree traversal helpers ---

function findChild(node, tag) {
  return node.children.find(c => c.tag === tag);
}

function findChildren(node, tag) {
  return node.children.filter(c => c.tag === tag);
}

function getAttr(node, name) {
  return node.attrs[name];
}

function getStateId(node) {
  if (node.tag === 'state_id') return parseInt(getAttr(node, 'val'), 10);
  const sid = findChild(node, 'state_id');
  if (sid) return parseInt(getAttr(sid, 'val'), 10);
  for (const c of node.children) {
    const r = getStateId(c);
    if (r != null) return r;
  }
  return null;
}

function getText(node) {
  if (node.text) return node.text;
  const str = findChild(node, 'string');
  if (str) return str.text;
  for (const c of node.children) {
    const t = getText(c);
    if (t) return t;
  }
  return '';
}

function collectText(node) {
  if (node.children.length === 0) return node.text || '';
  let result = '';
  for (const c of node.children) {
    result += collectText(c);
  }
  return result;
}

// --- Parse Goal response ---

// null outside a proof, otherwise:
//   focused    the goals being worked on, [{ hypotheses, conclusion }]
//   unfocused  how many wait outside the current bullet or brace
//   shelved, admitted   how many were set aside by `shelve` or given up by `admit`
function parseGoals(valueNode) {
  const option = findChild(valueNode, 'option');
  if (!option || getAttr(option, 'val') === 'none') return null;

  const [focused, unfocused, shelved, admitted] = findChildren(option.children[0], 'list');
  return {
    focused: focused.children.map(parseGoal),
    unfocused: countGoals(unfocused),
    shelved: countGoals(shelved),
    admitted: countGoals(admitted),
  };
}

// Unfocused goals are nested, one level for each open bullet.
function countGoals(node) {
  return node.tag === 'goal' ? 1 : node.children.reduce((sum, child) => sum + countGoals(child), 0);
}

function parseGoal(goalNode) {
  // Goal children: <string>id</string> <list>hyps</list> <richpp>concl</richpp> <option .../>
  const hypsNode = findChild(goalNode, 'list');
  const conclNode = findChild(goalNode, 'richpp');

  const hypotheses = [];
  if (hypsNode) {
    for (const h of hypsNode.children) {
      const parts = findChildren(h, 'richpp');
      if (parts.length >= 2) {
        hypotheses.push({
          name: collectText(parts[0]).trim(),
          type: collectText(parts[1]).trim(),
        });
      } else {
        const text = collectText(h).trim();
        const colonIdx = text.indexOf(':');
        if (colonIdx > 0) {
          hypotheses.push({
            name: text.slice(0, colonIdx).trim(),
            type: text.slice(colonIdx + 1).trim(),
          });
        } else {
          hypotheses.push({ name: text, type: '' });
        }
      }
    }
  }

  const conclusion = conclNode ? collectText(conclNode).trim() : '';
  return { hypotheses, conclusion };
}

// --- Parse feedback ---

// { level, message } for printed output, null for progress reports.
function parseMessage(node) {
  const content = findChild(node, 'feedback_content');
  if (!content || getAttr(content, 'val') !== 'message') return null;
  const message = findChild(content, 'message');
  return {
    level: getAttr(findChild(message, 'message_level'), 'val'),
    message: collectText(message).trim(),
  };
}

// --- Session ---

// One coqidetop process and the list of sentences it has accepted.
// Emits 'close' ({ reason }) when the process ends, for whatever reason.
export function createSession({ flags = LF_FLAGS, cwd = LF_DIR } = {}) {
  const session = new EventEmitter();

  let proc = null;
  let linuxPid = null;
  let pending = null; // { resolve, reject } of the call in flight
  let alive = false;
  let idleTimer = null;
  let stopReason = 'exited';

  let initStateId = null;
  const stateIds = []; // state after each accepted sentence
  let messages = []; // Rocq output since the current sentence or query began
  let interruptible = false; // whether a run or query is in progress
  let interrupting = null; // promise, from the moment Stop is asked for

  const tip = () => stateIds.at(-1) ?? initStateId;

  function resetIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stopReason = 'idle';
      quit();
    }, IDLE_TIMEOUT_MS);
  }

  function start() {
    // Flags go in as positional arguments ("$@"), never into the script text,
    // so the shell cannot interpret them.
    const script = 'echo PID=$$ >&2; exec "$@"';
    const args = [COQIDETOP, '-main-channel', 'stdfds', '-async-proofs', 'off', ...flags];

    proc = spawn('wsl.exe', ['-d', WSL_DISTRO, '--cd', cwd, '-e', 'bash', '-c', script, 'bash', ...args]);
    alive = true;

    const parser = new XmlParser(handleElement);
    proc.stdout.setEncoding('utf8'); // keeps characters split across chunks intact
    proc.stdout.on('data', chunk => parser.feed(chunk));

    let stderr = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
      linuxPid ??= Number(stderr.match(/PID=(\d+)\n/)?.[1]) || null;
    });

    // Writing to a dead process reports here; 'close' does the cleanup.
    proc.stdin.on('error', () => {});
    proc.on('error', err => handleEnd(`could not start: ${err.message}`));
    proc.on('close', code => handleEnd(`exited with code ${code}. ${stderr.replace(/PID=\d+\n/, '').trim()}`));

    resetIdle();
  }

  function handleEnd(detail) {
    if (!alive) return;
    alive = false;
    clearTimeout(idleTimer);
    settle('reject', new Error(`Rocq ${detail}`.trim()));
    session.emit('close', { reason: stopReason });
  }

  function settle(outcome, value) {
    const call = pending;
    pending = null;
    call?.[outcome](value);
  }

  function call(xml) {
    return new Promise((resolve, reject) => {
      if (!alive) throw new Error('Rocq is not running');
      if (pending) throw new Error('Another call is already pending');
      pending = { resolve, reject };
      proc.stdin.write(xml);
      resetIdle();
    });
  }

  function handleElement(node) {
    if (node.tag === 'value') {
      if (getAttr(node, 'val') === 'good') {
        settle('resolve', node);
      } else {
        const err = new Error(collectText(node).trim() || 'Unknown error');
        err.rocqError = true;
        settle('reject', err);
      }
      return;
    }
    if (node.tag === 'feedback') {
      const output = parseMessage(node);
      if (output && !HIDDEN_LEVELS.has(output.level)) messages.push(output.message);
    }
  }

  // --- Public API ---

  async function init() {
    start();
    initStateId = getStateId(await call(xmlInit()));
    stateIds.length = 0;
    return initStateId;
  }

  async function goal() {
    return parseGoals(await call(xmlGoal()));
  }

  // Rocq accepts a sentence before running it, so a failing tactic only shows
  // up when something asks for the resulting state. Asking for the goals forces
  // that. On failure the sentence has to be retracted, or every later call
  // would fail with the same error.
  async function add(sentence) {
    const before = tip();
    messages = [];
    try {
      const stateId = getStateId(await call(xmlAdd(sentence, before)));
      const goals = await goal();
      stateIds.push(stateId);
      return goals;
    } catch (err) {
      if (err.rocqError) await call(xmlEditAt(before));
      throw err;
    }
  }

  // Run sentences in order, stopping at the first error. The goals describe the
  // state after the last accepted sentence. `stopped` is set after interrupt().
  async function run(sentences) {
    let accepted = 0;
    let goals;
    let error;
    interruptible = true;
    try {
      for (const sentence of sentences) {
        if (interrupting) break;
        goals = await add(sentence);
        accepted++;
      }
    } catch (err) {
      if (!err.rocqError) throw err;
      goals = undefined;
      error = err.message;
    } finally {
      interruptible = false;
    }
    if (await absorbInterrupt()) {
      const printed = messages.filter(m => m !== 'User interrupt.');
      return { accepted, goals: await goal(), messages: printed, stopped: true };
    }
    return { accepted, goals: goals === undefined ? await goal() : goals, messages, error };
  }

  // Ask Rocq to give up on the current run or query, like Ctrl+C.
  async function interrupt() {
    if (!interruptible || interrupting) return;
    interrupting = signal('INT');
    const stuckCall = pending;
    setTimeout(() => {
      if (stuckCall && pending === stuckCall) quit();
    }, INTERRUPT_TIMEOUT_MS).unref();
    await interrupting;
  }

  // The signal may arrive after the run has ended, and would then fail the next
  // call. Make that a call whose result does not matter.
  async function absorbInterrupt() {
    if (!interrupting) return false;
    await interrupting;
    await goal().catch((err) => { if (!err.rocqError) throw err; });
    interrupting = null;
    return true;
  }

  // Resolves once the signal has been sent.
  function signal(name) {
    return new Promise((resolve) => {
      const kill = spawn('wsl.exe', ['-d', WSL_DISTRO, '-e', 'kill', `-${name}`, String(linuxPid)]);
      kill.on('error', resolve);
      kill.on('close', resolve);
    });
  }

  // Keep only the first `count` sentences.
  async function rewind(count) {
    if (count < stateIds.length) {
      await call(xmlEditAt(count > 0 ? stateIds[count - 1] : initStateId));
      stateIds.length = count;
    }
    messages = [];
    return { goals: await goal(), messages };
  }

  async function query(text) {
    messages = [];
    interruptible = true;
    try {
      await call(xmlQuery(text, tip()));
    } finally {
      interruptible = false;
      await absorbInterrupt();
    }
    return messages.join('\n').trim();
  }

  async function quit() {
    clearTimeout(idleTimer);
    if (!alive) return;
    const closed = new Promise(resolve => session.once('close', () => resolve(true)));
    const closedWithin = ms => Promise.race([closed, new Promise(resolve => setTimeout(resolve, ms, false))]);

    // A call still in flight means Rocq is busy and would not read the request.
    if (!pending) {
      call(xmlQuit()).catch(() => {});
      if (await closedWithin(QUIT_TIMEOUT_MS)) return;
    }
    if (linuxPid) signal('KILL');
    if (await closedWithin(QUIT_TIMEOUT_MS)) return;
    proc.kill();
    handleEnd('was stopped');
  }

  return Object.assign(session, { init, add, goal, run, rewind, query, interrupt, quit });
}
