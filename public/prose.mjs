// Renders the book's coqdoc text as HTML.

import { escapeHtml } from './rocq-language.mjs';

const ITEM = /^( *)- +(?=\S)/;
const RULE = /^ *-{4,}/; // the line of an inference rule
const DEFAULT_INDENT = 4; // comment text lines up after `(** `
// Lines set in this far are formulas or listings, whose layout matters.
const PREFORMATTED_INDENT = 2;

// `text` is a comment's body, trimmed, so its first line has lost its indent.
export function renderProseText(text) {
  const [first, ...rest] = text.split(/\r?\n/);
  const indents = rest.filter(line => line.trim()).map(indentOf);
  const base = Math.min(DEFAULT_INDENT, ...indents);
  return renderLines([' '.repeat(base) + first, ...rest], base);
}

const indentOf = line => line.length - line.trimStart().length;

// Renders lines that share a left margin at column `margin`.
function renderLines(lines, margin) {
  let html = '';
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
    } else if (ITEM.test(lines[i])) {
      const end = listEnd(lines, i);
      html += renderList(lines.slice(i, end));
      i = end;
    } else {
      let end = i + 1;
      while (end < lines.length && lines[end].trim() && !ITEM.test(lines[end])) end++;
      html += renderParagraph(lines.slice(i, end), margin);
      i = end;
    }
  }
  return html;
}

// A list runs until text that is not set in further than its dashes.
function listEnd(lines, start) {
  const dash = indentOf(lines[start]);
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() && !(indentOf(line) > dash || (ITEM.test(line) && indentOf(line) === dash))) break;
    end++;
  }
  return end;
}

function renderList(lines) {
  const dash = indentOf(lines[0]);
  const items = [];
  for (const line of lines) {
    const match = line.match(ITEM);
    if (match && match[1].length === dash) {
      const margin = match[0].length;
      items.push({ margin, lines: [' '.repeat(margin) + line.slice(margin)] });
    } else {
      items.at(-1).lines.push(line);
    }
  }
  return `<ul>${items.map(item => `<li>${renderLines(item.lines, item.margin)}</li>`).join('')}</ul>`;
}

function renderParagraph(lines, margin) {
  const isSetIn = lines.every(line => indentOf(line) >= margin + PREFORMATTED_INDENT);
  const isPreformatted = lines.some(line => RULE.test(line)) || (isSetIn && !readsAsText(lines));
  if (!isPreformatted) return `<p>${renderInline(lines.map(line => line.trim()).join('\n'))}</p>`;

  const shared = Math.min(...lines.map(indentOf));
  // Brackets in here are lists far more often than markup for code.
  return `<pre class="prose-pre">${escapeHtml(lines.map(line => line.slice(shared)).join('\n'))}</pre>`;
}

// Some ordinary paragraphs are set in too, usually after a list. They have an even
// left edge, no columns, and end like a sentence with plenty of plain words.
function readsAsText(lines) {
  const text = lines.map(line => line.trim()).join(' ');
  return lines.every(line => indentOf(line) === indentOf(lines[0])) &&
    lines.every(line => !/\S {3,}\S/.test(line)) &&
    /[.:!?)]$/.test(text) &&
    (text.replace(/\[[^\]]*\]/g, '').match(/(?<![\w.])[a-z]{2,}(?![\w.])/g) ?? []).length >= 6;
}

// Inline markup: [code], _emphasis_, {https://links} and ## for a literal #.
export function renderInline(text) {
  let html = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      const end = bracketEnd(text, i);
      if (end > 0) {
        html += `<code class="coq-inline">${escapeHtml(text.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }
    const rest = text.slice(i);
    const link = rest.match(/^\{(https?:\/\/[^\s{}]+)\}/);
    if (link) {
      const url = escapeHtml(link[1]);
      html += `<a href="${url}" target="_blank" rel="noopener">${url}</a>`;
      i += link[0].length;
      continue;
    }
    // Only at word edges, so names such as add_0_r are left alone.
    const emphasis = !/\w/.test(text[i - 1] ?? '') && rest.match(/^_([^_\s](?:[^_]*[^_\s])?)_(?!\w)/);
    if (emphasis) {
      html += `<em>${renderInline(emphasis[1])}</em>`;
      i += emphasis[0].length;
      continue;
    }
    if (rest.startsWith('##')) i++;
    html += escapeHtml(text[i]);
    i++;
  }
  return html;
}

// Index of the bracket closing the one at `i`, or -1. Code can contain lists: [[1;2]].
function bracketEnd(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '[') depth++;
    else if (text[j] === ']' && --depth === 0) return j;
  }
  return -1;
}
