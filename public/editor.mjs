let monacoRef;
let currentChapter = null;
let editors = [];
let chapterIndex = null;
let ws = null;
let wsReady = false;
let msgId = 0;
let pendingReplies = new Map();
let sessionInitialized = false;
let executedUpTo = -1; // index into flat sentence list
let sentenceStates = []; // { sentence, stateId, status }
let coqProjectFlags = [];

// --- Coqdoc rendering ---

function stripCoqdoc(content) {
  let inner = content;
  if (inner.startsWith('(**')) inner = inner.slice(3);
  if (inner.endsWith('*)')) inner = inner.slice(0, -2);
  return inner.trim();
}

function renderCoqdocText(text) {
  let html = escapeHtml(text);
  html = html.replace(/_([^_]+)_/g, '<em>$1</em>');
  html = html.replace(/\[([^\]]+)\]/g, '<code class="coq-inline">$1</code>');
  html = html.replace(/\n\n/g, '</p><p>');
  html = html.replace(/^ {4}/gm, '');
  return '<p>' + html + '</p>';
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isSeparatorComment(content) {
  const inner = content.slice(2, -2).trim();
  return /^[#=\-*]+$/.test(inner);
}

function isSubstantiveCode(content) {
  return content.trim().length > 0;
}

// --- Block merging ---

function mergeBlocks(blocks) {
  const merged = [];
  let i = 0;

  while (i < blocks.length) {
    const block = blocks[i];

    if (block.type === 'exercise_start') {
      // Collect everything from exercise_start to exercise_end
      const exercise = {
        type: 'exercise',
        name: block.name,
        stars: block.stars,
        category: block.category,
        prose: stripCoqdoc(block.content).replace(/^\*+\s*Exercise:\s*/i, '').replace(/^\d+\s+stars?,\s*\w+\s*\([^)]+\)\s*/i, ''),
        proseRaw: block.content,
        codeBlocks: [],
      };

      // Extract the prose description from the exercise heading
      const headingInner = stripCoqdoc(block.content);
      const afterStars = headingInner.replace(/^\*+\s*/, '');
      exercise.heading = afterStars;

      i++;
      let codeAccum = '';

      while (i < blocks.length && blocks[i].type !== 'exercise_end') {
        const b = blocks[i];
        if (b.type === 'code' || b.type === 'comment') {
          codeAccum += b.content;
        } else if (b.type === 'prose') {
          // Flush accumulated code
          if (codeAccum.trim()) {
            exercise.codeBlocks.push({ type: 'code', content: codeAccum });
            codeAccum = '';
          }
          exercise.codeBlocks.push({ type: 'prose', content: b.content });
        } else if (b.type === 'heading') {
          if (codeAccum.trim()) {
            exercise.codeBlocks.push({ type: 'code', content: codeAccum });
            codeAccum = '';
          }
          exercise.codeBlocks.push({ type: 'heading', content: b.content, level: b.level });
        }
        i++;
      }
      if (codeAccum.trim()) {
        exercise.codeBlocks.push({ type: 'code', content: codeAccum });
      }
      if (i < blocks.length) i++; // skip exercise_end

      merged.push(exercise);
      continue;
    }

    // Outside exercises: merge consecutive code+comment blocks into one read-only block
    if (block.type === 'code' || block.type === 'comment') {
      if (block.type === 'comment' && isSeparatorComment(block.content)) {
        merged.push({ type: 'separator' });
        i++;
        continue;
      }

      let codeAccum = block.content;
      i++;
      while (i < blocks.length) {
        const next = blocks[i];
        if (next.type === 'code') {
          codeAccum += next.content;
          i++;
        } else if (next.type === 'comment') {
          if (isSeparatorComment(next.content)) break;
          codeAccum += next.content;
          i++;
        } else {
          break;
        }
      }
      if (codeAccum.trim()) {
        merged.push({ type: 'readonly_code', content: codeAccum });
      }
      continue;
    }

    // Pass through headings, prose, etc.
    merged.push(block);
    i++;
  }

  return merged;
}

// --- Chapter loading ---

async function loadIndex() {
  const res = await fetch('/chapters/lf/_index.json');
  chapterIndex = await res.json();
  return chapterIndex;
}

async function loadChapter(name) {
  const res = await fetch(`/chapters/lf/${name}.json`);
  return res.json();
}

function buildSidebar(index) {
  const list = document.getElementById('chapter-list');
  list.innerHTML = '';

  for (const ch of index.chapters) {
    const li = document.createElement('li');
    li.className = 'chapter-item';
    li.dataset.chapter = ch.name;
    li.innerHTML = `<span class="chapter-dot"></span><span>${ch.name}</span>`;
    li.addEventListener('click', () => openChapter(ch.name));
    list.appendChild(li);
  }
}

function setActiveChapter(name) {
  for (const el of document.querySelectorAll('.chapter-item')) {
    el.classList.toggle('active', el.dataset.chapter === name);
  }
}

// --- Content rendering ---

async function openChapter(name) {
  const contentEl = document.getElementById('content');
  contentEl.innerHTML = '';
  disposeEditors();
  setActiveChapter(name);

  const chapter = await loadChapter(name);
  currentChapter = chapter;

  const merged = mergeBlocks(chapter.blocks);

  for (const block of merged) {
    switch (block.type) {
      case 'heading':
        contentEl.appendChild(renderHeading(block));
        break;

      case 'prose':
        contentEl.appendChild(renderProse(block));
        break;

      case 'separator':
        contentEl.appendChild(document.createElement('hr'));
        break;

      case 'readonly_code':
        contentEl.appendChild(renderReadonlyCode(block));
        break;

      case 'exercise':
        contentEl.appendChild(renderExercise(block));
        break;
    }
  }

  buildExerciseList(chapter);
  updateStatus('Ready');
}

function renderHeading(block) {
  const tag = `h${Math.min(block.level, 4)}`;
  const el = document.createElement(tag);
  el.className = 'ch-heading';
  const text = stripCoqdoc(block.content).replace(/^\*+\s*/, '');
  el.textContent = text;
  return el;
}

function renderProse(block) {
  const div = document.createElement('div');
  div.className = 'prose';
  const text = stripCoqdoc(block.content);
  div.innerHTML = renderCoqdocText(text);
  return div;
}

function highlightRocq(src) {
  const VERNACULAR = new Set([
    'Definition', 'Fixpoint', 'Inductive', 'Record', 'Structure',
    'Lemma', 'Theorem', 'Corollary', 'Proposition', 'Fact',
    'Example', 'Remark', 'Hypothesis', 'Variable', 'Axiom',
    'Proof', 'Qed', 'Defined', 'Admitted', 'Abort',
    'Require', 'Import', 'Export', 'From', 'Module', 'Section', 'End',
    'Notation', 'Compute', 'Check', 'Print', 'Search', 'Eval',
    'Variant',
  ]);
  const KW = new Set([
    'Type', 'Prop', 'Set', 'forall', 'exists', 'fun', 'match',
    'with', 'end', 'if', 'then', 'else', 'let', 'in', 'return',
    'as', 'where',
  ]);
  const TACTIC = new Set([
    'intros', 'intro', 'apply', 'exact', 'rewrite', 'simpl',
    'unfold', 'destruct', 'induction', 'case', 'reflexivity',
    'symmetry', 'transitivity', 'assumption', 'contradiction',
    'discriminate', 'injection', 'inversion', 'subst', 'clear',
    'rename', 'assert', 'pose', 'set', 'remember', 'generalize',
    'specialize', 'revert', 'split', 'left', 'right', 'constructor',
    'econstructor', 'exists', 'auto', 'eauto', 'tauto', 'omega',
    'lia', 'ring', 'field', 'trivial', 'congruence', 'f_equal',
    'replace', 'change', 'pattern', 'cbv', 'cbn', 'lazy',
    'repeat', 'try', 'first', 'solve', 'now',
  ]);

  let out = '';
  let i = 0;
  while (i < src.length) {
    // Nested comments: (* ... *)
    if (src[i] === '(' && src[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < src.length && depth > 0) {
        if (src[j] === '(' && src[j + 1] === '*') { depth++; j += 2; }
        else if (src[j] === '*' && src[j + 1] === ')') { depth--; j += 2; }
        else j++;
      }
      out += `<span class="rocq-comment">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    // Strings
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j++;
      j++; // closing quote
      out += `<span class="rocq-string">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(src[i]) && (i === 0 || /[\s(,;:=|]/.test(src[i - 1]))) {
      let j = i;
      while (j < src.length && /[0-9]/.test(src[j])) j++;
      out += `<span class="rocq-number">${src.slice(i, j)}</span>`;
      i = j;
      continue;
    }
    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(src[i])) {
      let j = i;
      while (j < src.length && /[a-zA-Z0-9_']/.test(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'true' || word === 'false') {
        out += `<span class="rocq-builtin">${word}</span>`;
      } else if (VERNACULAR.has(word)) {
        out += `<span class="rocq-vernacular">${word}</span>`;
      } else if (KW.has(word)) {
        out += `<span class="rocq-keyword">${word}</span>`;
      } else if (TACTIC.has(word)) {
        out += `<span class="rocq-tactic">${word}</span>`;
      } else {
        out += escapeHtml(word);
      }
      i = j;
      continue;
    }
    // Operators
    if (':=><->+*|&!'.includes(src[i])) {
      let j = i;
      while (j < src.length && ':=><->+*|&!'.includes(src[j])) j++;
      out += `<span class="rocq-operator">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    out += escapeHtml(src[i]);
    i++;
  }
  return out;
}

function renderReadonlyCode(block) {
  const pre = document.createElement('pre');
  pre.className = 'code-static';
  const code = document.createElement('code');
  code.innerHTML = highlightRocq(block.content.trim());
  pre.appendChild(code);
  return pre;
}

function renderExercise(exercise) {
  const region = document.createElement('div');
  region.className = 'exercise-region';
  region.dataset.exercise = exercise.name;

  // Exercise header
  const marker = document.createElement('div');
  marker.className = 'exercise-marker';
  const stars = '\u2605'.repeat(exercise.stars);
  marker.innerHTML = `
    <span class="ex-name">${escapeHtml(exercise.name)}</span>
    <span class="ex-meta">${stars} ${escapeHtml(exercise.category)}</span>
    <span class="ex-status admitted">Admitted</span>
  `;
  region.appendChild(marker);

  // Exercise prose description (from the heading comment)
  const headingInner = stripCoqdoc(exercise.proseRaw);
  const proseText = headingInner.replace(/^\*+\s*Exercise:\s*\d+\s+stars?,\s*\w+(?:,\s*\w+)?\s*\(\w+\)\s*/i, '').trim();
  if (proseText) {
    const proseDiv = document.createElement('div');
    proseDiv.className = 'prose exercise-prose';
    proseDiv.innerHTML = renderCoqdocText(proseText);
    region.appendChild(proseDiv);
  }

  // Exercise code — one Monaco editor per code chunk
  for (const part of exercise.codeBlocks) {
    if (part.type === 'code') {
      region.appendChild(renderCodeBlock(part.content.trim(), true));
    } else if (part.type === 'prose') {
      const div = document.createElement('div');
      div.className = 'prose exercise-prose';
      div.innerHTML = renderCoqdocText(stripCoqdoc(part.content));
      region.appendChild(div);
    } else if (part.type === 'heading') {
      region.appendChild(renderHeading(part));
    }
  }

  return region;
}

function renderCodeBlock(content, editable) {
  const wrapper = document.createElement('div');
  wrapper.className = 'code-block' + (editable ? '' : ' readonly');
  wrapper.innerHTML = '<div class="code-gutter"></div><div class="monaco-container"></div>';

  const container = wrapper.querySelector('.monaco-container');
  const lines = content.split('\n');
  const height = Math.max(lines.length * 19 + 8, 38);
  container.style.height = height + 'px';

  requestAnimationFrame(() => {
    const editor = monacoRef.editor.create(container, {
      value: content,
      language: 'coq',
      theme: 'sf-dark',
      readOnly: !editable,
      minimap: { enabled: false },
      lineNumbers: editable ? 'on' : 'off',
      glyphMargin: false,
      folding: false,
      scrollBeyondLastLine: false,
      renderLineHighlight: editable ? 'line' : 'none',
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      scrollbar: { vertical: 'hidden', horizontal: 'auto', alwaysConsumeMouseWheel: false },
      wordWrap: 'on',
      fontSize: 14,
      lineHeight: 19,
      padding: { top: 4, bottom: 4 },
      automaticLayout: true,
      contextmenu: false,
      domReadOnly: !editable,
    });

    editor.onDidContentSizeChange(() => {
      const h = Math.max(editor.getContentHeight(), 38);
      container.style.height = h + 'px';
      editor.layout();
    });

    editors.push(editor);
  });

  return wrapper;
}

function disposeEditors() {
  for (const e of editors) e.dispose();
  editors = [];
}

function buildExerciseList(chapter) {
  // Remove any existing exercise lists
  for (const el of document.querySelectorAll('.exercise-list')) el.remove();

  const activeItem = document.querySelector('.chapter-item.active');
  if (!activeItem) return;

  const exercises = chapter.blocks.filter(b => b.type === 'exercise_start');
  if (exercises.length === 0) return;

  const ul = document.createElement('ul');
  ul.className = 'exercise-list';

  for (const ex of exercises) {
    const li = document.createElement('li');
    li.className = 'exercise-item';
    const stars = '\u2605'.repeat(ex.stars);
    li.innerHTML = `<span class="exercise-stars">${stars}</span><span>${escapeHtml(ex.name)}</span>`;
    li.addEventListener('click', () => {
      const region = document.querySelector(`[data-exercise="${ex.name}"]`);
      if (region) region.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    ul.appendChild(li);
  }

  activeItem.parentElement.insertBefore(ul, activeItem.nextSibling);
}

// --- Proof state display ---

function showGoals(goals) {
  const el = document.getElementById('proof-state');
  if (!goals || goals.length === 0) {
    el.innerHTML = '<div class="no-goals">No goals.</div>';
    return;
  }

  el.innerHTML = goals.map((g, i) => `
    <div class="goal-block">
      <div class="goal-label">Goal ${i + 1} of ${goals.length}</div>
      ${g.hypotheses.map(h =>
        `<div class="hypothesis"><span class="hyp-name">${escapeHtml(h.name)}</span> : ${escapeHtml(h.type)}</div>`
      ).join('')}
      <hr class="goal-divider">
      <div class="goal-conclusion">${escapeHtml(g.conclusion)}</div>
    </div>
  `).join('');
}

function showError(msg) {
  const el = document.getElementById('proof-state');
  el.innerHTML = `<div class="error-message">${escapeHtml(msg)}</div>`;
}

// --- Status ---

function updateStatus(text, type) {
  const el = document.getElementById('status');
  el.textContent = text;
  el.className = 'status' + (type ? ' ' + type : '');
}

// --- Rocq language definition for Monaco ---

function registerRocqLanguage(monaco) {
  monaco.languages.register({ id: 'coq' });

  monaco.languages.setMonarchTokensProvider('coq', {
    vernacular: [
      'Admitted', 'Arguments', 'Check', 'Compute', 'CoFixpoint',
      'Definition', 'End', 'Eval', 'Example', 'Fixpoint',
      'From', 'Function', 'Hypothesis', 'Implicit',
      'Import', 'Inductive', 'Lemma', 'Locate',
      'Module', 'Notation', 'Open', 'Parameter',
      'Print', 'Proof', 'Qed', 'Record', 'Require',
      'Scope', 'Search', 'Section', 'Set',
      'Show', 'Theorem', 'Unset', 'Variable',
    ],
    keywords: [
      'as', 'else', 'end', 'forall', 'fun', 'if', 'in',
      'let', 'match', 'return', 'then', 'with',
      'Prop', 'Type', 'Set', 'Fun', 'Let',
    ],
    tactics: [
      'apply', 'assert', 'assumption', 'auto', 'case',
      'clear', 'compute', 'constructor', 'destruct', 'discriminate',
      'eauto', 'elim', 'exact', 'exists', 'f_equal',
      'generalize', 'induction', 'injection', 'intro', 'intros',
      'inversion', 'left', 'lia', 'omega', 'reflexivity', 'remember',
      'replace', 'rewrite', 'right', 'ring', 'simpl',
      'specialize', 'split', 'subst', 'symmetry', 'tauto',
      'transitivity', 'trivial', 'try', 'unfold',
    ],
    builtins: ['true', 'false', 'nat', 'bool', 'list', 'option', 'unit', 'tt'],
    tokenizer: {
      root: [
        [/\(\*\*/, 'comment.doc', '@coqdoc'],
        [/\(\*/, 'comment', '@comment'],
        [/"/, 'string', '@string'],
        [/[a-zA-Z_]\w*/, {
          cases: {
            '@builtins': 'keyword.builtin',
            '@vernacular': 'keyword.vernacular',
            '@keywords': 'keyword',
            '@tactics': 'keyword.tactic',
            '@default': 'identifier',
          }
        }],
        [/[{}()|;:.,]/, 'delimiter'],
        [/=>|:=|->|<-|<>|\|\||&&/, 'operator'],
        [/[+\-*/=<>!@#$%^&|~?]+/, 'operator'],
        [/\d+/, 'number'],
      ],
      comment: [
        [/\(\*/, 'comment', '@push'],
        [/\*\)/, 'comment', '@pop'],
        [/./, 'comment'],
      ],
      coqdoc: [
        [/\(\*/, 'comment.doc', '@push'],
        [/\*\)/, 'comment.doc', '@pop'],
        [/./, 'comment.doc'],
      ],
      string: [
        [/""/, 'string.escape'],
        [/"/, 'string', '@pop'],
        [/./, 'string'],
      ],
    },
  });
}

function registerTheme(monaco) {
  monaco.editor.defineTheme('sf-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword.vernacular', foreground: 'bb9af7', fontStyle: 'bold' },
      { token: 'keyword', foreground: 'c0a8ff' },
      { token: 'keyword.tactic', foreground: '73daca' },
      { token: 'keyword.builtin', foreground: 'ff9e64', fontStyle: 'italic' },
      { token: 'comment', foreground: '565f89', fontStyle: 'italic' },
      { token: 'comment.doc', foreground: '737aa2', fontStyle: 'italic' },
      { token: 'string', foreground: '9ece6a' },
      { token: 'number', foreground: 'ff9e64' },
      { token: 'identifier', foreground: 'c0caf5' },
      { token: 'operator', foreground: '89ddff' },
      { token: 'delimiter', foreground: '636c8a' },
    ],
    colors: {
      'editor.background': '#252738',
      'editor.foreground': '#c0caf5',
      'editor.lineHighlightBackground': '#2e3148',
      'editor.selectionBackground': '#364a82',
      'editorCursor.foreground': '#c0caf5',
      'editorWhitespace.foreground': '#3b3f5c',
    },
  });
}

// --- Keyboard shortcuts ---

function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      document.getElementById('btn-step').click();
    }
    if (e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      document.getElementById('btn-back').click();
    }
    if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-run').click();
    }
  });
}

// --- Panel & sidebar toggles ---

function setupToggles() {
  const app = document.getElementById('app');

  // Start with panel collapsed (bridge not connected yet)
  app.classList.add('panel-collapsed');

  const relayout = () => requestAnimationFrame(() => {
    for (const e of editors) e.layout();
  });

  document.getElementById('panel-toggle').addEventListener('click', () => {
    app.classList.toggle('panel-collapsed');
    relayout();
  });

  document.getElementById('sidebar-close').addEventListener('click', () => {
    app.classList.add('sidebar-collapsed');
    relayout();
  });

  document.getElementById('sidebar-open').addEventListener('click', () => {
    app.classList.remove('sidebar-collapsed');
    relayout();
  });
}

// --- Sentence splitter ---
// Splits Rocq source into sentences (commands ending with '.')
// Handles strings, comments, qualified names (e.g., Nat.add)

function splitSentences(code) {
  const sentences = [];
  let i = 0;
  let start = 0;

  while (i < code.length) {
    const ch = code[i];

    if (ch === '(' && code[i + 1] === '*') {
      // Emit any accumulated sentence text before the comment
      const pre = code.slice(start, i).trim();
      if (pre) sentences.push(pre);
      // Skip nested comment
      i += 2;
      let depth = 1;
      while (i < code.length && depth > 0) {
        if (code[i] === '(' && code[i + 1] === '*') { depth++; i += 2; }
        else if (code[i] === '*' && code[i + 1] === ')') { depth--; i += 2; }
        else i++;
      }
      start = i;
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < code.length) {
        if (code[i] === '"' && code[i + 1] === '"') i += 2;
        else if (code[i] === '"') { i++; break; }
        else i++;
      }
      continue;
    }

    if (ch === '.') {
      // A sentence-ending dot is followed by whitespace or EOF
      const next = code[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const sentence = code.slice(start, i + 1).trim();
        if (sentence) sentences.push(sentence);
        start = i + 1;
      }
    }

    i++;
  }

  // Trailing content without a dot (shouldn't happen in valid Rocq, but don't lose it)
  const tail = code.slice(start).trim();
  if (tail) sentences.push(tail);

  return sentences;
}

// Gather all code in the chapter (readonly + exercise) as sentences, in order
function gatherSentences() {
  if (!currentChapter) return [];
  const merged = mergeBlocks(currentChapter.blocks);
  const all = [];
  for (const block of merged) {
    if (block.type === 'readonly_code') {
      all.push(...splitSentences(block.content));
    } else if (block.type === 'exercise') {
      for (const part of block.codeBlocks) {
        if (part.type === 'code') {
          // Use the editor's current value if one exists
          all.push(...splitSentences(part.content));
        }
      }
    }
  }
  return all;
}

// Get current code from all editors (exercise blocks may have been edited)
function getEditorContent() {
  const sentences = [];
  if (!currentChapter) return sentences;
  const merged = mergeBlocks(currentChapter.blocks);
  for (const block of merged) {
    if (block.type === 'readonly_code') {
      sentences.push(...splitSentences(block.content));
    } else if (block.type === 'exercise') {
      for (const part of block.codeBlocks) {
        if (part.type === 'code') {
          // Find the editor for this block if it exists
          const editor = editors.find(e => e._exerciseName === block.name);
          const content = editor ? editor.getValue() : part.content;
          sentences.push(...splitSentences(content));
        }
      }
    }
  }
  return sentences;
}

// --- WebSocket bridge ---

function connectWs() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}/`);

  ws.addEventListener('open', () => {
    wsReady = true;
    updateStatus('Connected', 'connected');
  });

  ws.addEventListener('close', () => {
    wsReady = false;
    ws = null;
    sessionInitialized = false;
    updateStatus('Disconnected');
    // Reconnect after a delay
    setTimeout(connectWs, 3000);
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    handleWsMessage(msg);
  });
}

function handleWsMessage(msg) {
  // Resolve pending RPC replies
  if (msg.id !== undefined && pendingReplies.has(msg.id)) {
    const { resolve, reject } = pendingReplies.get(msg.id);
    pendingReplies.delete(msg.id);
    if (msg.type === 'error') reject(new Error(msg.error));
    else resolve(msg);
    return;
  }

  // Async events from the bridge
  switch (msg.type) {
    case 'connected':
      updateStatus('Connected', 'connected');
      break;
    case 'processed':
      // Mark sentence as processed — could update gutter color
      break;
    case 'errored':
      showError(msg.message || 'Error');
      break;
    case 'message':
      updateStatus(msg.message);
      break;
    case 'status':
      updateStatus(msg.status);
      break;
  }
}

function wsSend(type, payload = {}) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    if (!ws || !wsReady) {
      reject(new Error('Not connected'));
      return;
    }
    pendingReplies.set(id, { resolve, reject });
    ws.send(JSON.stringify({ type, id, ...payload }));
    // Timeout after 30s
    setTimeout(() => {
      if (pendingReplies.has(id)) {
        pendingReplies.delete(id);
        reject(new Error('Timeout'));
      }
    }, 30000);
  });
}

async function ensureSession() {
  if (sessionInitialized) return;
  updateStatus('Starting Rocq...');
  const flags = coqProjectFlags;
  await wsSend('init', { flags });
  sessionInitialized = true;
  executedUpTo = -1;
  sentenceStates = [];
  updateStatus('Ready', 'connected');
}

// --- Toolbar actions ---

async function doStep() {
  try {
    await ensureSession();
    const sentences = getEditorContent();
    const nextIdx = executedUpTo + 1;
    if (nextIdx >= sentences.length) {
      updateStatus('End of chapter');
      return;
    }
    updateStatus('Stepping...');
    const result = await wsSend('step', { sentence: sentences[nextIdx] });
    executedUpTo = nextIdx;
    sentenceStates.push({ stateId: result.stateId, sentence: sentences[nextIdx] });
    showGoals(result.goals);
    updateStatus(`Step ${nextIdx + 1}/${sentences.length}`, 'connected');
    // Open proof panel if goals exist
    if (result.goals && result.goals.length > 0) {
      document.getElementById('app').classList.remove('panel-collapsed');
      for (const e of editors) e.layout();
    }
  } catch (err) {
    showError(err.message);
    updateStatus('Error', 'error');
  }
}

async function doBack() {
  try {
    await ensureSession();
    if (executedUpTo < 0) {
      updateStatus('At start');
      return;
    }
    updateStatus('Retracting...');
    const result = await wsSend('back');
    executedUpTo--;
    sentenceStates.pop();
    showGoals(result.goals);
    updateStatus(executedUpTo >= 0 ? `Step ${executedUpTo + 1}` : 'Ready', 'connected');
  } catch (err) {
    showError(err.message);
    updateStatus('Error', 'error');
  }
}

async function doRunToCursor() {
  try {
    await ensureSession();
    const sentences = getEditorContent();

    // Find where the cursor is — use the focused editor's position
    const focused = editors.find(e => e.hasTextFocus());
    let targetIdx = sentences.length - 1;

    if (focused) {
      // Count how many sentences are before the cursor position in the exercise
      const cursorOffset = focused.getModel().getOffsetAt(focused.getPosition());
      const editorContent = focused.getValue();
      const beforeCursor = editorContent.slice(0, cursorOffset);
      const beforeSentences = splitSentences(beforeCursor);
      // The target is: all sentences up to and including the one at cursor
      const exerciseSentenceCount = beforeSentences.length;
      // Find where this editor's sentences start in the overall list
      const editorSentences = splitSentences(editorContent);
      const firstMatch = sentences.indexOf(editorSentences[0], executedUpTo);
      if (firstMatch >= 0) {
        targetIdx = firstMatch + exerciseSentenceCount - 1;
      }
    }

    if (targetIdx <= executedUpTo) {
      updateStatus('Already past cursor');
      return;
    }

    const toRun = sentences.slice(executedUpTo + 1, targetIdx + 1);
    if (toRun.length === 0) return;

    updateStatus(`Running ${toRun.length} sentences...`);
    const result = await wsSend('runTo', { sentences: toRun });
    for (const s of toRun) {
      sentenceStates.push({ stateId: result.stateId, sentence: s });
    }
    executedUpTo = targetIdx;
    showGoals(result.goals);
    updateStatus(`Step ${executedUpTo + 1}/${sentences.length}`, 'connected');
    if (result.goals && result.goals.length > 0) {
      document.getElementById('app').classList.remove('panel-collapsed');
      for (const e of editors) e.layout();
    }
  } catch (err) {
    showError(err.message);
    updateStatus('Error', 'error');
  }
}

async function doCheck() {
  try {
    await ensureSession();
    updateStatus('Checking exercise...');
    // Find the exercise the user is in
    const focused = editors.find(e => e.hasTextFocus());
    if (!focused) {
      updateStatus('Click in an exercise first');
      return;
    }
    const result = await wsSend('query', { query: 'Print Assumptions.' });
    updateStatus('Check: ' + (result.result || 'No assumptions'), 'connected');
  } catch (err) {
    showError(err.message);
    updateStatus('Error', 'error');
  }
}

document.getElementById('btn-step').addEventListener('click', doStep);
document.getElementById('btn-back').addEventListener('click', doBack);
document.getElementById('btn-run').addEventListener('click', doRunToCursor);
document.getElementById('btn-check').addEventListener('click', doCheck);

// --- Init ---

export async function init(monaco) {
  monacoRef = monaco;
  registerRocqLanguage(monaco);
  registerTheme(monaco);

  const index = await loadIndex();
  buildSidebar(index);
  bindKeys();
  setupToggles();

  // Parse coqProject flags from the index
  if (index.coqProject) {
    const tokens = index.coqProject.split(/\s+/).filter(Boolean);
    coqProjectFlags = tokens;
  }

  connectWs();

  document.getElementById('loading').classList.add('hidden');

  if (index.chapters.length > 0) {
    openChapter(index.chapters[1]?.name || index.chapters[0].name);
  }
}
