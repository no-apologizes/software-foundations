// Shades the code Rocq has accepted so far and underlines the sentence it rejected.

import { executedEnds } from './chapter-doc.mjs';
import { highlightRocq, highlightVersion } from './rocq-language.mjs';

// `readonlyBlocks` are the elements made by renderReadonlyCode, in chapter order.
// `failed` is the rejected sentence from `doc`, or null.
export function showProgress(doc, count, failed, editors, readonlyBlocks) {
  for (const { exercise, part, end, complete } of executedEnds(doc, count)) {
    const failedHere = failed?.exercise === exercise && failed.part === part ? failed : null;
    if (exercise === null) {
      shadeReadonly(readonlyBlocks[part], end, failedHere);
    } else {
      const editor = editors.find(e => e._exerciseName === exercise && e._partIndex === part);
      if (editor) shadeEditor(editor, end, failedHere, complete);
    }
  }
}

export function renderReadonlyCode(content) {
  const pre = document.createElement('pre');
  pre.className = 'code-static';
  pre._content = content;
  pre.appendChild(document.createElement('code'));
  shadeReadonly(pre, 0, null);
  return pre;
}

function shadeReadonly(pre, end, failed) {
  const shown = `${end}:${failed?.start}:${highlightVersion()}`;
  if (pre._shaded === shown) return;
  pre._shaded = shown;

  const content = pre._content;
  const first = content.length - content.trimStart().length;
  const last = content.trimEnd().length;
  // Every cut is at the edge of a sentence, so none splits a comment or string.
  const piece = (from, to, className) => {
    const html = highlightRocq(content.slice(Math.max(from, first), Math.min(to, last)));
    return html && className ? `<span class="${className}">${html}</span>` : html;
  };
  const failedFrom = failed?.start ?? end;
  const failedTo = failed?.end ?? end;
  pre.firstChild.innerHTML =
    piece(0, end, 'rocq-executed') + piece(end, failedFrom) +
    piece(failedFrom, failedTo, 'rocq-failed') + piece(failedTo, content.length);
}

function shadeEditor(editor, end, failed, complete) {
  const model = editor.getModel();
  const shown = `${model.getVersionId()}:${end}:${failed?.start}`;
  if (editor._shaded === shown) return;
  editor._shaded = shown;

  const decoration = (from, to, options) => {
    const a = model.getPositionAt(from);
    const b = model.getPositionAt(to);
    return {
      range: {
        startLineNumber: a.lineNumber, startColumn: a.column,
        endLineNumber: b.lineNumber, endColumn: b.column,
      },
      options: { ...options, stickiness: 1 }, // 1: never grow when typing at the edge
    };
  };
  const decorations = [];
  if (end > 0) decorations.push(decoration(0, end, { className: 'rocq-executed' }));
  if (failed) decorations.push(decoration(failed.start, failed.end, { inlineClassName: 'rocq-failed' }));
  editor._decorations ??= editor.createDecorationsCollection();
  editor._decorations.set(decorations);

  const box = editor.getContainerDomNode().closest('.code-block');
  box.classList.toggle('executed', complete);
  box.classList.toggle('error', failed !== null);
}
