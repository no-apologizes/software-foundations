import { splitSentences } from './sentences.mjs';
import { mergeBlocks, stripCoqdoc } from './chapter-doc.mjs';
import { escapeHtml, highlightRocq, registerRocqLanguage, registerTheme } from './rocq-language.mjs';

let monacoRef;
let currentChapter = null;
let editors = [];
let lastFocusedExercise = null;
let chapterIndex = null;
let ws = null;
let wsReady = false;
let msgId = 0;
let pendingReplies = new Map();
let sessionInitialized = false;
let executedUpTo = -1; // index into flat sentence list
let sentenceStates = []; // { sentence, stateId, status }
let coqProjectFlags = [];
let exerciseStatus = new Map(); // exerciseName → 'admitted' | 'completed'
let saveTimers = new Map(); // exerciseName → timeout id
let busy = false;

// --- localStorage persistence ---

function storageKey(exerciseName) {
  const ch = currentChapter?.name || 'unknown';
  return `sf:${ch}:${exerciseName}`;
}

function saveExercise(exerciseName, content) {
  try { localStorage.setItem(storageKey(exerciseName), content); } catch {}
}

function loadExercise(exerciseName) {
  try { return localStorage.getItem(storageKey(exerciseName)); } catch { return null; }
}

function scheduleSave(exerciseName, editor) {
  if (saveTimers.has(exerciseName)) clearTimeout(saveTimers.get(exerciseName));
  saveTimers.set(exerciseName, setTimeout(() => {
    saveExercise(exerciseName, editor.getValue());
    saveTimers.delete(exerciseName);
  }, 500));
}

// --- Coqdoc rendering ---

function renderCoqdocText(text) {
  let html = escapeHtml(text);
  html = html.replace(/_([^_]+)_/g, '<em>$1</em>');
  html = html.replace(/\[([^\]]+)\]/g, '<code class="coq-inline">$1</code>');
  html = html.replace(/\n\n/g, '</p><p>');
  html = html.replace(/^ {4}/gm, '');
  return '<p>' + html + '</p>';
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
  sessionInitialized = false;
  executedUpTo = -1;
  sentenceStates = [];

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

  const status = exerciseStatus.get(exercise.name) || 'admitted';

  // Exercise header
  const marker = document.createElement('div');
  marker.className = 'exercise-marker';
  const stars = '\u2605'.repeat(exercise.stars);
  marker.innerHTML = `
    <span class="ex-name">${escapeHtml(exercise.name)}</span>
    <span class="ex-meta">${stars} ${escapeHtml(exercise.category)}</span>
    <span class="ex-status ${status}">${status === 'completed' ? 'Completed' : 'Admitted'}</span>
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
      const saved = loadExercise(exercise.name);
      const content = saved ?? part.content.trim();
      region.appendChild(renderCodeBlock(content, true, exercise.name));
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

function renderCodeBlock(content, editable, exerciseName) {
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

    if (editable && exerciseName) {
      editor._exerciseName = exerciseName;
      editor.onDidChangeModelContent(() => scheduleSave(exerciseName, editor));
      editor.onDidFocusEditorText(() => { lastFocusedExercise = exerciseName; });
    }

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
        `<div class="hypothesis"><span class="hyp-name">${escapeHtml(h.name)}</span> : <span class="hyp-type">${highlightRocq(h.type)}</span></div>`
      ).join('')}
      <hr class="goal-divider">
      <div class="goal-conclusion">${highlightRocq(g.conclusion)}</div>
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
    executedUpTo = -1;
    sentenceStates = [];
    busy = false;
    for (const { reject } of pendingReplies.values()) {
      reject(new Error('Disconnected'));
    }
    pendingReplies.clear();
    updateStatus('Disconnected');
    setTimeout(connectWs, 3000);
  });

  ws.addEventListener('error', () => {
    updateStatus('Connection error', 'error');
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
      if (msg.status === 'disconnected') {
        sessionInitialized = false;
        executedUpTo = -1;
        sentenceStates = [];
        busy = false;
      }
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

// --- Exercise completion ---

function findExerciseForSentence(sentence) {
  if (!currentChapter) return null;
  const merged = mergeBlocks(currentChapter.blocks);
  for (const block of merged) {
    if (block.type !== 'exercise') continue;
    for (const part of block.codeBlocks) {
      if (part.type === 'code' && part.content.includes(sentence.replace(/\.$/, ''))) {
        return block.name;
      }
    }
  }
  return null;
}

async function checkCompletion(sentence) {
  const trimmed = sentence.trim();
  if (!/^Qed\b/.test(trimmed) && !/^Defined\b/.test(trimmed)) return;

  // Find which exercise this Qed belongs to by looking at recent sentences
  const exerciseNames = new Set();
  for (const s of sentenceStates) {
    const match = s.sentence.match(/^(?:Lemma|Theorem|Example|Fact|Corollary|Proposition)\s+(\w+)/);
    if (match) exerciseNames.add(match[1]);
  }

  for (const name of exerciseNames) {
    if (exerciseStatus.get(name) === 'completed') continue;
    try {
      const result = await wsSend('query', { query: `Print Assumptions ${name}.` });
      if (result.result && result.result.includes('Closed under the global context')) {
        markExercise(name, 'completed');
      }
    } catch {}
  }
}

function markExercise(name, status) {
  exerciseStatus.set(name, status);
  try { localStorage.setItem(`sf:status:${name}`, status); } catch {}

  // Update badge in the exercise region
  const region = document.querySelector(`[data-exercise="${name}"]`);
  if (region) {
    const badge = region.querySelector('.ex-status');
    if (badge) {
      badge.className = `ex-status ${status}`;
      badge.textContent = status === 'completed' ? 'Completed' : 'Admitted';
    }
  }

  // Update sidebar star color
  updateSidebarExercise(name, status);
}

function updateSidebarExercise(name, status) {
  const items = document.querySelectorAll('.exercise-item');
  for (const item of items) {
    if (item.textContent.includes(name)) {
      item.classList.toggle('completed', status === 'completed');
    }
  }
}

function loadExerciseStatuses() {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('sf:status:')) {
      const name = key.slice('sf:status:'.length);
      exerciseStatus.set(name, localStorage.getItem(key));
    }
  }
}

// --- Toolbar actions ---

async function doStep() {
  if (busy) return;
  busy = true;
  try {
    await ensureSession();
    const sentences = getEditorContent();
    const nextIdx = executedUpTo + 1;
    if (nextIdx >= sentences.length) {
      updateStatus('End of chapter');
      return;
    }
    updateStatus('Stepping...');
    const sentence = sentences[nextIdx];
    const result = await wsSend('step', { sentence });
    executedUpTo = nextIdx;
    sentenceStates.push({ stateId: result.stateId, sentence });
    showGoals(result.goals);
    updateStatus(`Step ${nextIdx + 1}/${sentences.length}`, 'connected');
    if (result.goals && result.goals.length > 0) {
      document.getElementById('app').classList.remove('panel-collapsed');
      for (const e of editors) e.layout();
    }
    checkCompletion(sentence);
  } catch (err) {
    showError(err.message);
    updateStatus('Error', 'error');
  } finally {
    busy = false;
  }
}

async function doBack() {
  if (busy) return;
  busy = true;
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
  } finally {
    busy = false;
  }
}

async function doRunToCursor() {
  if (busy) return;
  busy = true;
  try {
    await ensureSession();
    const allSentences = getEditorContent();

    const focused = editors.find(e => e.hasTextFocus());
    if (!focused?._exerciseName) {
      updateStatus('Click in an exercise first');
      return;
    }
    const name = focused._exerciseName;

    // Compute the exercise's position in the full sentence list
    const merged = mergeBlocks(currentChapter.blocks);
    let sentenceIdx = 0;
    let exStartIdx = -1;
    for (const block of merged) {
      if (block.type === 'readonly_code') {
        sentenceIdx += splitSentences(block.content).length;
      } else if (block.type === 'exercise') {
        for (const part of block.codeBlocks) {
          if (part.type === 'code') {
            let content = part.content;
            if (block.name === name) {
              const editor = editors.find(e => e._exerciseName === name);
              if (editor) content = editor.getValue();
              if (exStartIdx < 0) exStartIdx = sentenceIdx;
            }
            sentenceIdx += splitSentences(content).length;
          }
        }
      }
    }

    // Count sentences before cursor within the exercise editor
    const cursorOffset = focused.getModel().getOffsetAt(focused.getPosition());
    const beforeCursor = focused.getValue().slice(0, cursorOffset);
    const beforeCount = splitSentences(beforeCursor).length;
    const targetIdx = exStartIdx + beforeCount - 1;

    if (targetIdx <= executedUpTo) {
      updateStatus('Already past cursor');
      return;
    }

    const count = targetIdx - executedUpTo;
    updateStatus(`Running ${count} sentences...`);
    for (let i = executedUpTo + 1; i <= targetIdx; i++) {
      const result = await wsSend('step', { sentence: allSentences[i] });
      executedUpTo = i;
      sentenceStates.push({ stateId: result.stateId, sentence: allSentences[i] });
      showGoals(result.goals);
      updateStatus(`Running... ${i + 1}/${targetIdx + 1}`);
    }
    updateStatus(`Step ${executedUpTo + 1}/${allSentences.length}`, 'connected');
    if (sentenceStates.length > 0) {
      const last = sentenceStates[sentenceStates.length - 1];
      checkCompletion(last.sentence);
    }
  } catch (err) {
    showError(err.message);
    updateStatus(err.message || 'Error', 'error');
  } finally {
    busy = false;
  }
}

async function doCheck() {
  if (busy) return;
  busy = true;
  try {
    // Reset session so Check always replays from scratch
    sessionInitialized = false;
    await ensureSession();
    const focused = editors.find(e => e.hasTextFocus());
    let name = focused?._exerciseName || lastFocusedExercise;
    if (!name) {
      // Fall back to the exercise nearest the viewport center
      const vpCenter = window.innerHeight / 2;
      let bestDist = Infinity;
      for (const ed of editors) {
        if (!ed._exerciseName) continue;
        const rect = ed.getDomNode().getBoundingClientRect();
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - vpCenter);
        if (dist < bestDist) { bestDist = dist; name = ed._exerciseName; }
      }
    }
    if (!name) {
      updateStatus('No exercise found');
      return;
    }
    updateStatus(`Checking ${name}...`);

    const allSentences = getEditorContent();
    if (allSentences.length === 0) {
      updateStatus('No code to check');
      return;
    }

    // Find the range of sentences that belong to this exercise
    const merged = mergeBlocks(currentChapter.blocks);
    const exerciseBlock = merged.find(b => b.type === 'exercise' && b.name === name);
    if (!exerciseBlock) {
      updateStatus('Exercise not found');
      return;
    }

    // Walk merged blocks to compute the sentence index range for this exercise
    let sentenceIdx = 0;
    let exStartIdx = -1;
    let exEndIdx = -1;
    for (const block of merged) {
      if (block.type === 'readonly_code') {
        sentenceIdx += splitSentences(block.content).length;
      } else if (block.type === 'exercise') {
        const isTarget = block.name === name;
        for (const part of block.codeBlocks) {
          if (part.type === 'code') {
            let content = part.content;
            if (isTarget) {
              const editor = editors.find(e => e._exerciseName === name);
              if (editor) content = editor.getValue();
              if (exStartIdx < 0) exStartIdx = sentenceIdx;
            }
            sentenceIdx += splitSentences(content).length;
            if (isTarget) exEndIdx = sentenceIdx - 1;
          }
        }
      }
    }
    if (exStartIdx < 0 || exEndIdx < 0) {
      updateStatus('Exercise sentences not found');
      return;
    }

    const exSentences = allSentences.slice(exStartIdx, exEndIdx + 1);
    const targetIdx = exEndIdx;
    if (executedUpTo < targetIdx) {
      updateStatus(`Loading ${name}... (${targetIdx - executedUpTo} sentences)`);
      for (let i = executedUpTo + 1; i <= targetIdx; i++) {
        const result = await wsSend('step', { sentence: allSentences[i] });
        executedUpTo = i;
        sentenceStates.push({ stateId: result.stateId, sentence: allSentences[i] });
        showGoals(result.goals);
        updateStatus(`Loading ${name}... ${i + 1}/${targetIdx + 1}`);
      }
    }

    // Find all theorem/lemma/example/definition names in the exercise
    const defNames = [];
    for (const s of exSentences) {
      const m = s.match(/^(?:Lemma|Theorem|Example|Fact|Corollary|Proposition|Definition)\s+(\w+)/);
      if (m) defNames.push(m[1]);
    }

    if (defNames.length === 0) {
      updateStatus('No definitions found to check');
      return;
    }

    // Check assumptions for each definition
    let allClosed = true;
    for (const defName of defNames) {
      try {
        const result = await wsSend('query', { query: `Print Assumptions ${defName}.` });
        if (!result.result || !result.result.includes('Closed under the global context')) {
          allClosed = false;
          showError(`${defName}: ${result.result || 'Has unverified assumptions'}`);
          break;
        }
      } catch {
        allClosed = false;
      }
    }

    if (allClosed) {
      markExercise(name, 'completed');
      updateStatus(`${name}: all proofs verified!`, 'connected');
    } else {
      updateStatus(`${name}: incomplete`, 'error');
    }
  } catch (err) {
    showError(err.message);
    updateStatus(err.message || 'Error', 'error');
  } finally {
    busy = false;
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

  loadExerciseStatuses();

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
