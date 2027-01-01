import {
  createAnswerStore, createSaveQueue, fetchAnswers, moveBrowserAnswers, sendChange,
} from './answers.mjs';
import {
  mergeBlocks, stripCoqdoc, buildSentences, codeParts, countToCursor, countToExerciseEnd,
} from './chapter-doc.mjs';
import { renderResult } from './goals.mjs';
import { renderReadonlyCode, showProgress } from './progress.mjs';
import { renderInline, renderProseText } from './prose.mjs';
import { createProver, SentenceError } from './prover.mjs';
import { connectRocq } from './rocq-client.mjs';
import { escapeHtml, registerRocqLanguage, registerTheme, setKnownNames } from './rocq-language.mjs';
import { namesIn } from './rocq-names.mjs';
import { inspectAnswer, readAssumptions } from './verdict.mjs';

let monacoRef;
let client = null; // connection to the server's Rocq session
let prover = null; // tracks which sentences Rocq has run
let chapterIndex = []; // the book's chapters in order: { name, file, names }
let currentChapter = null;
let answers = null; // saved answers for the current chapter
let applyingRemote = false; // whether an edit comes from another device
let editors = [];
let readonlyBlocks = []; // the book's own code, in chapter order
let activeEditor = null; // the code box last typed in
let openToken = 0; // identifies the latest openChapter call
let failure = null; // { index, text } of the sentence Rocq last rejected
let busy = false;
let stopRequested = false;
let progressQueued = false;

const saveQueue = createSaveQueue({ send: sendChange, onState: showSaveState });

// --- Chapter loading ---

async function loadIndex() {
  const res = await fetch('/chapters/lf/_index.json');
  return res.json();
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
  const token = ++openToken;
  setActiveChapter(name);
  let chapter;
  let saved;
  try {
    [chapter, saved] = await Promise.all([loadChapter(name), fetchAnswers(name)]);
  } catch (err) {
    // Without the answers the boxes would look untouched, and typing would overwrite them.
    if (token !== openToken) return;
    setActiveChapter(currentChapter?.chapter);
    console.error(err);
    updateStatus(`Could not load ${name}. Click it to try again.`, 'error');
    return;
  }
  if (token !== openToken) return; // another chapter was clicked meanwhile

  const contentEl = document.getElementById('content');
  contentEl.innerHTML = '';
  contentEl.scrollTop = 0;
  disposeEditors();
  activeEditor = null;
  readonlyBlocks = [];
  failure = null;

  currentChapter = chapter;
  answers = createAnswerStore(name, saved, saveQueue.add);
  for (const change of saveQueue.unsaved(name)) answers.apply(change);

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
        readonlyBlocks.push(renderReadonlyCode(block.content));
        contentEl.appendChild(readonlyBlocks.at(-1));
        break;

      case 'exercise':
        contentEl.appendChild(renderExercise(block));
        break;
    }
  }

  buildExerciseList(chapter);
  updateStatus('Ready');
  queueProgress();
}

function renderHeading(block) {
  const fragment = document.createDocumentFragment();
  const [title, ...body] = stripCoqdoc(block.content).replace(/^\*+\s*/, '').split('\n');

  const heading = document.createElement(`h${Math.min(block.level, 4)}`);
  heading.className = 'ch-heading';
  heading.innerHTML = renderInline(title);
  fragment.appendChild(heading);

  // A few headings have text in the same comment.
  if (body.length > 0) fragment.appendChild(renderProse({ content: body.join('\n') }));
  return fragment;
}

function renderProse(block) {
  const div = document.createElement('div');
  div.className = 'prose';
  const text = stripCoqdoc(block.content);
  div.innerHTML = renderProseText(text);
  return div;
}

function renderExercise(exercise) {
  const region = document.createElement('div');
  region.className = 'exercise-region';
  region.dataset.exercise = exercise.name;

  const isWritten = isManual(exercise);

  // Exercise header
  const marker = document.createElement('div');
  marker.className = 'exercise-marker';
  const stars = '\u2605'.repeat(exercise.stars);
  marker.innerHTML = `
    <span class="ex-name">${escapeHtml(exercise.name)}</span>
    <span class="ex-meta">${stars} ${escapeHtml(exercise.category)}</span>
  `;
  const status = document.createElement(isWritten ? 'button' : 'span');
  if (isWritten) {
    region.dataset.manual = '';
    status.title = 'Rocq cannot grade this one, so mark it yourself';
    status.addEventListener('click', () => setCompleted(exercise.name, !answers.isCompleted(exercise.name)));
  }
  marker.appendChild(status);
  region.appendChild(marker);
  showStatus(region, answers.isCompleted(exercise.name));

  if (exercise.prose) {
    const proseDiv = document.createElement('div');
    proseDiv.className = 'prose exercise-prose';
    proseDiv.innerHTML = renderProseText(exercise.prose);
    region.appendChild(proseDiv);
  }

  // Exercise code — one Monaco editor per code chunk
  let index = 0;

  for (const part of exercise.codeBlocks) {
    if (part.type === 'code') {
      const saved = answers.load(exercise.name, index);
      const content = saved ?? part.content.trim();
      region.appendChild(renderCodeBlock(content, exercise.name, index++));
    } else if (part.type === 'prose') {
      const div = document.createElement('div');
      div.className = 'prose exercise-prose';
      div.innerHTML = renderProseText(stripCoqdoc(part.content));
      region.appendChild(div);
    } else if (part.type === 'heading') {
      region.appendChild(renderHeading(part));
    }
  }

  return region;
}

function renderCodeBlock(content, exerciseName, partIndex) {
  const wrapper = document.createElement('div');
  wrapper.className = 'code-block';
  wrapper.innerHTML = '<div class="code-gutter"></div><div class="monaco-container"></div>';

  const container = wrapper.querySelector('.monaco-container');
  const lines = content.split('\n');
  const height = Math.max(lines.length * 19 + 8, 38);
  container.style.height = height + 'px';

  const token = openToken;
  requestAnimationFrame(() => {
    if (token !== openToken) return; // the chapter was closed before this frame

    const editor = monacoRef.editor.create(container, {
      value: content,
      language: 'coq',
      theme: 'sf-dark',
      minimap: { enabled: false },
      lineNumbers: 'on',
      glyphMargin: false,
      folding: false,
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      scrollbar: { vertical: 'hidden', horizontal: 'auto', alwaysConsumeMouseWheel: false },
      wordWrap: 'on',
      fontSize: 14,
      lineHeight: 19,
      padding: { top: 4, bottom: 4 },
      automaticLayout: true,
      contextmenu: false,
      bracketPairColorization: { enabled: false }, // the tokenizer does it
      guides: { bracketPairs: 'active' },
    });

    editor.onDidContentSizeChange(() => {
      const h = Math.max(editor.getContentHeight(), 38);
      container.style.height = h + 'px';
      editor.layout();
    });

    editor._exerciseName = exerciseName;
    editor._partIndex = partIndex;
    editor.onDidFocusEditorText(() => { activeEditor = editor; });
    editor.onDidChangeModelContent(() => {
      if (!applyingRemote) {
        answers.save({ exercise: exerciseName, part: partIndex, text: editor.getValue() });
        unmark(exerciseName);
      }
      queueProgress();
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
    li.dataset.name = ex.name;
    li.classList.toggle('completed', answers.isCompleted(ex.name));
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

function showResult(result) {
  document.getElementById('proof-state').innerHTML = renderResult(result);
  if (result.error || result.messages?.length > 0 || result.goals) {
    document.getElementById('app').classList.remove('panel-collapsed');
  }
}

// --- Status ---

function updateStatus(text, type) {
  const el = document.getElementById('status');
  el.textContent = text;
  el.className = 'status' + (type ? ' ' + type : '');
}

// --- Keyboard shortcuts ---

function bindKeys() {
  const shortcuts = {
    'alt+ArrowDown': 'btn-step',
    'alt+ArrowUp': 'btn-back',
    'ctrl+Enter': 'btn-run',
  };
  // Capture phase, so the editor does not also move or insert lines.
  document.addEventListener('keydown', (e) => {
    if (e.shiftKey || e.metaKey || e.altKey === e.ctrlKey) return;
    const button = shortcuts[`${e.altKey ? 'alt' : 'ctrl'}+${e.key}`];
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    document.getElementById(button).click();
  }, true);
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

// --- Running code ---

function currentDoc() {
  return buildSentences(mergeBlocks(currentChapter.blocks), boxText);
}

// Current text of a code box. Edits are saved as they are made, so the saved
// answer is always up to date.
function boxText(exercise, part, original) {
  const editor = editors.find(e => e._exerciseName === exercise && e._partIndex === part);
  return editor?.getValue() ?? answers.load(exercise, part) ?? original;
}

// Redraws the shading at most once per frame, after any new editors exist.
function queueProgress() {
  if (progressQueued) return;
  progressQueued = true;
  requestAnimationFrame(() => {
    progressQueued = false;
    const doc = currentDoc();
    const position = prover.position(doc.sentences.map(s => s.text));
    // Once the sentence or anything before it is edited, the error is out of date.
    const next = doc.sentences[position];
    const failed = failure?.index === position && failure.text === next?.text ? next : null;
    setKnownNames(visibleNames(doc));
    showProgress(doc, position, failed, editors, readonlyBlocks);
  });
}

// Names from the chapters before this one, then those in this one as edited.
const namesBySentence = new Map();
function visibleNames(doc) {
  const names = new Map();
  for (const chapter of chapterIndex) {
    if (chapter.name === currentChapter.chapter) break;
    for (const [name, kind] of Object.entries(chapter.names)) names.set(name, kind);
  }
  for (const { text } of doc.sentences) {
    if (!namesBySentence.has(text)) namesBySentence.set(text, namesIn(text));
    for (const [name, kind] of namesBySentence.get(text)) names.set(name, kind);
  }
  return names;
}

// One toolbar action at a time; the buttons stay disabled while it runs.
async function runAction(action) {
  if (busy || !currentChapter) return;
  stopRequested = false;
  setBusy(true);
  const token = openToken;
  try {
    await action(() => token !== openToken);
  } catch (err) {
    if (token === openToken) {
      // Stopping a query, or a tactic that had to be killed, ends up here.
      if (stopRequested && !(err instanceof SentenceError)) updateStatus('Stopped');
      else showFailure(err);
    }
  } finally {
    setBusy(false);
    queueProgress();
  }
}

function setBusy(value) {
  busy = value;
  for (const button of document.querySelectorAll('.toolbar button')) {
    if (button.id === 'btn-stop') button.hidden = !value;
    else button.disabled = value;
  }
}

function stop() {
  if (!busy || stopRequested) return;
  stopRequested = true;
  updateStatus('Stopping...');
  client.request('interrupt').catch(() => {}); // not connected: the action fails by itself
}

function showFailure(err) {
  showResult({ error: err.message, goals: err.goals });
  updateStatus(err.where ? `Error in ${err.where}` : err.message, 'error');
}

// Moves Rocq to `target` sentences. Resolves with null if the chapter was closed
// meanwhile, or if the user stopped it, which is then shown already.
async function moveTo(doc, target, isCancelled) {
  updateStatus('Running...');
  failure = null;
  try {
    const result = await prover.moveTo(doc.sentences.map(s => s.text), target, {
      isCancelled,
      isStopped: () => stopRequested,
      onProgress: (done, total) => {
        if (isCancelled() || stopRequested) return;
        updateStatus(`Running ${done}/${total}`);
        queueProgress();
      },
    });
    if (isCancelled() || !result) return null;
    if (result.stopped) {
      showStopped(doc, result);
      return null;
    }
    return result;
  } catch (err) {
    if (err instanceof SentenceError) {
      const failed = doc.sentences[err.index];
      failure = { index: err.index, text: failed.text };
      err.exercise = failed.exercise;
      err.where = failed.exercise ?? 'the chapter code';
      err.message = `${failed.text}\n\n${err.message}`;
    }
    throw err;
  }
}

function showStopped(doc, result) {
  const position = prover.position(doc.sentences.map(s => s.text));
  const next = doc.sentences[position];
  showResult({ ...result, messages: [...result.messages, `Stopped before finishing:\n${next.text}`] });
  updateStatus(`Stopped at step ${position}/${doc.sentences.length}`);
}

async function runTo(doc, target, isCancelled) {
  const result = await moveTo(doc, target, isCancelled);
  if (!result) return;
  showResult(result);
  updateStatus(target > 0 ? `Step ${target}/${doc.sentences.length}` : 'At the start', 'connected');
}

async function step(isCancelled) {
  const doc = currentDoc();
  const target = prover.position(doc.sentences.map(s => s.text)) + 1;
  if (target > doc.sentences.length) {
    updateStatus('End of chapter');
    return;
  }
  await runTo(doc, target, isCancelled);
}

async function back(isCancelled) {
  const doc = currentDoc();
  const position = prover.position(doc.sentences.map(s => s.text));
  if (position === 0) {
    updateStatus('At the start');
    return;
  }
  await runTo(doc, position - 1, isCancelled);
}

async function runToCursor(isCancelled) {
  if (!activeEditor) {
    updateStatus('Click in an exercise first');
    return;
  }
  const doc = currentDoc();
  const offset = activeEditor.getModel().getOffsetAt(activeEditor.getPosition());
  await runTo(doc, countToCursor(doc, activeEditor._exerciseName, activeEditor._partIndex, offset), isCancelled);
}

// --- Checking exercises ---

// The exercise last typed in, if it is still on screen; otherwise the one
// nearest the middle of the screen.
function exerciseToCheck() {
  const regions = [...document.querySelectorAll('.exercise-region')];
  const active = regions.find(r => r.dataset.exercise === activeEditor?._exerciseName);
  const box = active?.getBoundingClientRect();
  if (box && box.bottom > 0 && box.top < window.innerHeight) return active.dataset.exercise;

  const distance = (region) => {
    const { top, bottom } = region.getBoundingClientRect();
    const middle = window.innerHeight / 2;
    return Math.max(top - middle, middle - bottom, 0);
  };
  return regions.sort((a, b) => distance(a) - distance(b))[0]?.dataset.exercise;
}

async function check(isCancelled) {
  const name = exerciseToCheck();
  if (!name) {
    updateStatus('No exercises in this chapter');
    return;
  }

  const doc = currentDoc();
  if (!doc.boxes.some(b => b.exercise === name)) {
    updateStatus(`${name} has no code to check`);
    return;
  }
  let result;
  try {
    result = await moveTo(doc, countToExerciseEnd(doc, name), isCancelled);
  } catch (err) {
    if (err instanceof SentenceError) unmark(name);
    if (err.exercise !== name && err.where) err.where = `${err.where}, which ${name} comes after`;
    throw err;
  }
  if (!result) return;

  const verdict = await judge(name);
  if (isCancelled()) return;
  if (!verdict.manual) setCompleted(name, verdict.solved);
  showResult({ ...result, messages: [verdict.detail ?? verdict.summary] });
  updateStatus(`${name}: ${verdict.summary}`, verdict.solved ? 'connected' : verdict.manual ? '' : 'error');
}

// Call once Rocq has run to the end of the exercise.
async function judge(name) {
  const exercise = mergeBlocks(currentChapter.blocks).find(b => b.type === 'exercise' && b.name === name);
  const originals = codeParts(exercise);
  const current = originals.map((original, part) => boxText(name, part, original));

  const inspection = inspectAnswer(originals, current);
  if (inspection.status === 'manual') {
    return { solved: false, manual: true, summary: 'runs without errors. Mark it done yourself when you are happy with it' };
  }
  if (inspection.status === 'incomplete') {
    return { solved: false, summary: 'incomplete', detail: `${name} is incomplete: ${inspection.reason}` };
  }

  const dependsOn = new Set();
  for (const declared of inspection.prove) {
    const { output } = await client.request('query', { query: `Print Assumptions ${declared}.` });
    const assumptions = readAssumptions(output, inspection.own);
    if (!assumptions.proved) {
      return { solved: false, summary: 'incomplete', detail: `${declared} is not fully proved:\n${output}` };
    }
    for (const fact of assumptions.dependsOn) dependsOn.add(fact);
  }
  return {
    solved: true,
    summary: 'all proofs verified!',
    detail: dependsOn.size > 0
      ? `${name}: all proofs verified!\n\nThey use these facts, which are unproved elsewhere:\n${[...dependsOn].join('\n')}`
      : undefined,
  };
}

function setCompleted(name, completed) {
  if (answers.isCompleted(name) !== completed) answers.save({ exercise: name, completed });
  showCompleted(name, completed);
}

function showCompleted(name, completed) {
  const region = findRegion(name);
  if (region) showStatus(region, completed);
  document.querySelector(`.exercise-item[data-name="${CSS.escape(name)}"]`)?.classList.toggle('completed', completed);
}

function showStatus(region, completed) {
  const badge = region.querySelector('.exercise-marker').lastElementChild;
  badge.className = `ex-status ${completed ? 'completed' : 'admitted'}`;
  const unfinished = 'manual' in region.dataset ? 'Mark done' : 'Admitted';
  badge.textContent = completed ? 'Completed' : unfinished;
}

// After an edit or an error Rocq has to check the exercise again. Written
// answers keep the mark, since only the reader can judge them.
function unmark(name) {
  if (answers.isCompleted(name) && !('manual' in findRegion(name).dataset)) setCompleted(name, false);
}

const findRegion = name => document.querySelector(`[data-exercise="${CSS.escape(name)}"]`);

const isManual = exercise => inspectAnswer(codeParts(exercise), codeParts(exercise)).status === 'manual';

// --- Saving ---

function showSaveState(state, reply) {
  const missed = reply?.failedBackups ?? [];
  const saved = missed.length > 0 ? `Saved, but not backed up to ${missed.join(', ')}` : 'Saved';
  const el = document.getElementById('save-state');
  el.textContent = { saving: 'Saving...', saved, failed: 'Not saved, retrying...' }[state];
  el.classList.toggle('error', state === 'failed' || missed.length > 0);
}

// Shows a change saved by another device, unless a newer edit here is on its way.
function applyRemoteChange({ chapter, change }) {
  if (chapter !== answers?.chapter || saveQueue.isUnsaved(chapter, change)) return;
  answers.apply(change);
  if (change.text === undefined) {
    showCompleted(change.exercise, change.completed);
    return;
  }
  const editor = editors.find(e => e._exerciseName === change.exercise && e._partIndex === change.part);
  if (!editor || editor.getValue() === change.text) return;
  const cursor = editor.getPosition();
  applyingRemote = true;
  editor.setValue(change.text);
  applyingRemote = false;
  editor.setPosition(cursor);
}

// Catches up on what other devices saved while this page was disconnected.
async function refreshAnswers() {
  const chapter = answers?.chapter;
  if (!chapter) return;
  const saved = await fetchAnswers(chapter).catch(() => null);
  if (!saved || chapter !== answers.chapter) return;
  for (const [exercise, boxes] of Object.entries(saved.answers)) {
    for (const [part, text] of Object.entries(boxes)) {
      applyRemoteChange({ chapter, change: { exercise, part: Number(part), text } });
    }
  }
  for (const { dataset } of document.querySelectorAll('.exercise-region')) {
    const completed = saved.completed[dataset.exercise] === true;
    applyRemoteChange({ chapter, change: { exercise: dataset.exercise, completed } });
  }
}

function setupSaving() {
  window.addEventListener('pagehide', () => saveQueue.flush());
  window.addEventListener('beforeunload', (e) => {
    if (!saveQueue.isEmpty) e.preventDefault(); // the browser asks before closing
  });
}

// --- Connection ---

function handleConnection(state) {
  if (state === 'connected') {
    updateStatus('Connected', 'connected');
    refreshAnswers();
  }
  else if (state === 'logged-out') updateStatus('Login expired. Open this site in a new tab to log in, then this page reconnects.', 'error');
  else updateStatus('Disconnected, retrying...', 'error');
}

function handleRocqStopped(reason) {
  prover.stopped();
  if (reason === 'idle') updateStatus('Rocq paused after 10 idle minutes. It resumes when you continue.');
  else if (reason === 'exited') updateStatus('Rocq stopped. It restarts when you continue.', 'error');
}

// --- Init ---

function setupToolbar() {
  // Keep the cursor in the editor when a button is clicked.
  document.getElementById('toolbar').addEventListener('mousedown', e => e.preventDefault());

  document.getElementById('btn-stop').addEventListener('click', stop);
  const actions = { 'btn-step': step, 'btn-back': back, 'btn-run': runToCursor, 'btn-check': check };
  for (const [id, action] of Object.entries(actions)) {
    document.getElementById(id).addEventListener('click', () => runAction(action));
  }
}

export async function init(monaco) {
  monacoRef = monaco;
  registerRocqLanguage(monaco);
  registerTheme(monaco);

  let moveError = null;
  await moveBrowserAnswers(localStorage).catch((err) => { moveError = err; });

  const index = await loadIndex();
  chapterIndex = index.chapters;
  buildSidebar(index);
  bindKeys();
  setupToggles();
  setupToolbar();
  setupSaving();

  client = connectRocq({
    onConnection: handleConnection,
    onRocqStopped: handleRocqStopped,
    onAnswerChanged: applyRemoteChange,
  });
  prover = createProver(client.request);

  document.getElementById('loading').classList.add('hidden');

  if (index.chapters.length > 0) {
    await openChapter(index.chapters[1]?.name || index.chapters[0].name);
  }
  // They are still in the browser, and the next page load tries again.
  if (moveError) updateStatus(moveError.message, 'error');
}
