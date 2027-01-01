// Shades the code Rocq has accepted so far.

import { executedEnds } from './chapter-doc.mjs';
import { highlightRocq } from './rocq-language.mjs';

// `readonlyBlocks` are the elements made by renderReadonlyCode, in chapter order.
export function showProgress(doc, count, editors, readonlyBlocks) {
  for (const { exercise, part, end, complete } of executedEnds(doc, count)) {
    if (exercise === null) {
      shadeReadonly(readonlyBlocks[part], end);
    } else {
      const editor = editors.find(e => e._exerciseName === exercise && e._partIndex === part);
      if (editor) shadeEditor(editor, end, complete);
    }
  }
}

export function renderReadonlyCode(content) {
  const pre = document.createElement('pre');
  pre.className = 'code-static';
  pre._content = content;
  pre.appendChild(document.createElement('code'));
  shadeReadonly(pre, 0);
  return pre;
}

function shadeReadonly(pre, end) {
  if (pre._shadedTo === end) return;
  pre._shadedTo = end;
  // `end` closes a sentence, so cutting there never splits a comment or string.
  const done = highlightRocq(pre._content.slice(0, end).trimStart());
  const rest = highlightRocq(end > 0 ? pre._content.slice(end).trimEnd() : pre._content.trim());
  pre.firstChild.innerHTML = (done && `<span class="rocq-executed">${done}</span>`) + rest;
}

function shadeEditor(editor, end, complete) {
  const model = editor.getModel();
  const shown = `${model.getVersionId()}:${end}`;
  if (editor._shaded === shown) return;
  editor._shaded = shown;

  const from = model.getPositionAt(0);
  const to = model.getPositionAt(end);
  editor._executed ??= editor.createDecorationsCollection();
  editor._executed.set(end === 0 ? [] : [{
    range: {
      startLineNumber: from.lineNumber, startColumn: from.column,
      endLineNumber: to.lineNumber, endColumn: to.column,
    },
    options: { className: 'rocq-executed', stickiness: 1 }, // 1: never grow when typing at the edge
  }]);
  editor.getContainerDomNode().closest('.code-block').classList.toggle('executed', complete);
}
