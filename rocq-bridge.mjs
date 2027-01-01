import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

const COQIDETOP = '/home/apologizes/.opam/apodeixis/bin/coqidetop';
const WSL_DISTRO = 'archlinux';
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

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

function xmlStatus(force) {
  return `<call val="Status"><bool val="${force ? 'true' : 'false'}"/></call>`;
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

function parseGoals(valueNode) {
  const goalsNode = findChild(valueNode, 'option');
  if (!goalsNode || getAttr(goalsNode, 'val') === 'none') return [];

  const goalsContent = goalsNode.children[0];
  if (!goalsContent) return [];

  // Goals are in the first list of the goals record
  const lists = findChildren(goalsContent, 'list');
  if (lists.length === 0) return [];

  const fgGoals = lists[0];
  return fgGoals.children.map(goalNode => {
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
  });
}

// --- Parse feedback ---

function parseFeedback(node) {
  const stateId = getStateId(node);
  const content = findChild(node, 'feedback_content');
  if (!content) return null;

  const kind = getAttr(content, 'val');
  if (kind === 'processed') {
    return { type: 'processed', stateId };
  }
  if (kind === 'errormsg') {
    const locNode = findChild(content, 'option');
    let loc = null;
    if (locNode && getAttr(locNode, 'val') === 'some') {
      const l = findChild(locNode, 'loc');
      if (l) {
        loc = {
          start: parseInt(getAttr(l, 'bp') || '0', 10),
          end: parseInt(getAttr(l, 'ep') || '0', 10),
        };
      }
    }
    const msg = collectText(content).trim();
    return { type: 'error', stateId, message: msg, loc };
  }
  if (kind === 'message') {
    const msg = collectText(content).trim();
    const levelNode = findChild(content, 'message_level');
    const level = levelNode ? getAttr(levelNode, 'val') : 'info';
    return { type: 'message', stateId, level, message: msg };
  }
  return null;
}

// --- Parse _CoqProject ---

export function parseCoqProject(text) {
  const flags = [];
  const tokens = text.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if ((tok === '-Q' || tok === '-R') && i + 2 < tokens.length) {
      flags.push(tok, tokens[i + 1], tokens[i + 2]);
      i += 3;
    } else {
      i++;
    }
  }
  return flags;
}

// --- Session ---

export function createSession(coqProjectFlags = []) {
  const session = new EventEmitter();

  let proc = null;
  let linuxPid = null;
  let parser = null;
  let callId = 0;
  let pendingResolve = null;
  let pendingReject = null;
  let alive = false;
  let idleTimer = null;

  // Document model
  let initStateId = null;
  let tip = null;
  const sentences = []; // { stateId, sentence }
  const processed = new Set();
  const errors = new Map(); // stateId → { message, loc }

  function resetIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      session.emit('idle-timeout');
      quit().catch(() => {});
    }, IDLE_TIMEOUT_MS);
  }

  function clearIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function ensureProcess() {
    if (proc && alive) return;

    // Flags go in as positional arguments ("$@"), never into the script text,
    // so the shell cannot interpret them.
    const script = 'echo PID=$$ >&2; exec "$@"';
    const args = [COQIDETOP, '-main-channel', 'stdfds', '-async-proofs', 'off', ...coqProjectFlags];

    proc = spawn('wsl.exe', ['-d', WSL_DISTRO, '-e', 'bash', '-c', script, 'bash', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    alive = true;
    let stderrBuf = '';
    let pidCaptured = false;

    proc.stderr.on('data', (chunk) => {
      if (!pidCaptured) {
        stderrBuf += chunk.toString();
        const nlIdx = stderrBuf.indexOf('\n');
        if (nlIdx !== -1) {
          const firstLine = stderrBuf.slice(0, nlIdx).trim();
          const match = firstLine.match(/^PID=(\d+)$/);
          if (match) linuxPid = parseInt(match[1], 10);
          pidCaptured = true;
          stderrBuf = stderrBuf.slice(nlIdx + 1);
        }
      }
      // Remaining stderr is diagnostic — emit but don't crash
      if (pidCaptured && stderrBuf.length > 0) {
        session.emit('stderr', stderrBuf);
        stderrBuf = '';
      }
    });

    parser = new XmlParser((element) => {
      if (element.tag === 'value') {
        handleValue(element);
      } else if (element.tag === 'feedback') {
        handleFeedback(element);
      } else if (element.tag === 'message') {
        const msg = collectText(element).trim();
        session.emit('message', { message: msg });
      }
    });

    proc.stdout.on('data', (chunk) => {
      parser.feed(chunk.toString('utf-8'));
    });

    proc.on('close', (code) => {
      alive = false;
      clearIdle();
      if (pendingReject) {
        pendingReject(new Error(`coqidetop exited with code ${code}`));
        pendingResolve = null;
        pendingReject = null;
      }
      session.emit('close', code);
    });

    proc.on('error', (err) => {
      alive = false;
      clearIdle();
      if (pendingReject) {
        pendingReject(err);
        pendingResolve = null;
        pendingReject = null;
      }
      session.emit('error', err);
    });

    resetIdle();
  }

  function send(xml) {
    if (!proc || !alive) throw new Error('coqidetop not running');
    proc.stdin.write(xml);
  }

  function call(xml) {
    return new Promise((resolve, reject) => {
      if (pendingResolve) {
        reject(new Error('Another call is already pending'));
        return;
      }
      pendingResolve = resolve;
      pendingReject = reject;
      send(xml);
      resetIdle();
    });
  }

  function handleValue(node) {
    const val = getAttr(node, 'val');
    if (!pendingResolve) return;
    const resolve = pendingResolve;
    const reject = pendingReject;
    pendingResolve = null;
    pendingReject = null;

    if (val === 'good') {
      resolve(node);
    } else {
      const msg = collectText(node).trim() || 'Unknown error';
      const locNode = findChild(node, 'loc');
      const err = new Error(msg);
      err.coqError = true;
      if (locNode) {
        err.loc = {
          start: parseInt(getAttr(locNode, 'bp') || '0', 10),
          end: parseInt(getAttr(locNode, 'ep') || '0', 10),
        };
      }
      reject(err);
    }
  }

  function handleFeedback(node) {
    const fb = parseFeedback(node);
    if (!fb) return;

    if (fb.type === 'processed') {
      processed.add(fb.stateId);
      session.emit('processed', fb.stateId);
    } else if (fb.type === 'error') {
      errors.set(fb.stateId, { message: fb.message, loc: fb.loc });
      session.emit('errored', fb.stateId, fb.message, fb.loc);
    } else if (fb.type === 'message') {
      session.emit('message', fb);
    }
  }

  // Wait for a state ID to be processed or errored
  function waitProcessed(stateId, timeoutMs = 30000) {
    if (processed.has(stateId)) return Promise.resolve();
    if (errors.has(stateId)) return Promise.reject(errors.get(stateId));

    return new Promise((resolve, reject) => {
      let timer;
      const onProcessed = (sid) => {
        if (sid !== stateId) return;
        cleanup();
        resolve();
      };
      const onErrored = (sid, msg, loc) => {
        if (sid !== stateId) return;
        cleanup();
        reject({ message: msg, loc });
      };
      const cleanup = () => {
        clearTimeout(timer);
        session.removeListener('processed', onProcessed);
        session.removeListener('errored', onErrored);
      };
      timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timeout waiting for state ${stateId}`));
      }, timeoutMs);
      session.on('processed', onProcessed);
      session.on('errored', onErrored);
    });
  }

  // --- Public API ---

  async function init() {
    ensureProcess();
    const resp = await call(xmlInit());
    initStateId = getStateId(resp);
    tip = initStateId;
    sentences.length = 0;
    processed.clear();
    errors.clear();
    return initStateId;
  }

  async function add(sentence) {
    const resp = await call(xmlAdd(sentence, tip));
    const newStateId = getStateId(resp);
    sentences.push({ stateId: newStateId, sentence });
    tip = newStateId;
    return newStateId;
  }

  async function editAt(stateId) {
    await call(xmlEditAt(stateId));
    // Remove all sentences after the target
    const idx = sentences.findIndex(s => s.stateId === stateId);
    if (idx >= 0) {
      const removed = sentences.splice(idx + 1);
      for (const s of removed) {
        processed.delete(s.stateId);
        errors.delete(s.stateId);
      }
    }
    tip = stateId;
    return stateId;
  }

  async function goal() {
    const resp = await call(xmlGoal());
    return parseGoals(resp);
  }

  async function status(force = false) {
    return call(xmlStatus(force));
  }

  async function query(queryStr, stateId) {
    stateId = stateId ?? tip;
    const messages = [];
    const listener = (info) => messages.push(info.message);
    session.on('message', listener);
    try {
      await call(xmlQuery(queryStr, stateId));
    } finally {
      session.removeListener('message', listener);
    }
    return messages.join('\n').trim();
  }

  // Step: add one sentence, get goals.
  // With -async-proofs off, Add is synchronous — the value response
  // means the sentence is fully checked; no need to wait for feedback.
  async function step(sentence) {
    const stateId = await add(sentence);
    const goals = await goal();
    return { stateId, goals };
  }

  // Back: retract to the previous sentence's state (or init state)
  async function back() {
    if (sentences.length === 0) return { stateId: initStateId, goals: [] };
    sentences.pop();
    const targetId = sentences.length > 0
      ? sentences[sentences.length - 1].stateId
      : initStateId;
    await editAt(targetId);
    const goals = await goal();
    return { stateId: targetId, goals };
  }

  // Run to: add multiple sentences, return final goals.
  // Each add() is synchronous with -async-proofs off.
  async function runTo(sentenceList) {
    const stateIds = [];
    for (const s of sentenceList) {
      const sid = await add(s);
      stateIds.push(sid);
    }
    const goals = await goal();
    return { stateIds, goals };
  }

  async function quit() {
    clearIdle();
    if (!proc || !alive) return;

    try {
      await call(xmlQuit());
    } catch {
      // Quit might fail if process is already dying
    }

    await new Promise(resolve => setTimeout(resolve, 2000));

    if (linuxPid && alive) {
      try {
        spawn('wsl.exe', ['-d', WSL_DISTRO, '-e', 'kill', '-INT', String(linuxPid)]);
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch {
        // best-effort
      }
    }

    if (proc && alive) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // best-effort
      }
    }

    alive = false;
    proc = null;
    linuxPid = null;
  }

  // Expose state for the server layer
  session.init = init;
  session.add = add;
  session.editAt = editAt;
  session.goal = goal;
  session.status = status;
  session.query = query;
  session.step = step;
  session.back = back;
  session.runTo = runTo;
  session.quit = quit;
  session.waitProcessed = waitProcessed;

  Object.defineProperties(session, {
    tip: { get: () => tip },
    initStateId: { get: () => initStateId },
    sentences: { get: () => [...sentences] },
    isProcessed: { value: (sid) => processed.has(sid) },
    getError: { value: (sid) => errors.get(sid) || null },
    alive: { get: () => alive },
    linuxPid: { get: () => linuxPid },
  });

  return session;
}
