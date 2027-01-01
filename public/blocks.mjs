// Turns the book's headings and text into page elements.

import { stripCoqdoc } from './chapter-doc.mjs';
import { renderInline, renderProseText } from './prose.mjs';

export function renderHeading(block) {
  const fragment = document.createDocumentFragment();
  const [title, ...body] = stripCoqdoc(block.content).replace(/^\*+\s*/, '').split('\n');

  const heading = document.createElement(`h${Math.min(block.level, 4)}`);
  heading.className = 'ch-heading';
  heading.innerHTML = renderInline(title);
  fragment.appendChild(heading);

  // A few headings have text in the same comment.
  if (body.length > 0) fragment.appendChild(renderProse(body.join('\n')));
  return fragment;
}

export function renderProse(comment) {
  return proseElement(stripCoqdoc(comment), 'prose');
}

export function renderExerciseProse(text) {
  return proseElement(text, 'prose exercise-prose');
}

function proseElement(text, className) {
  const div = document.createElement('div');
  div.className = className;
  div.innerHTML = renderProseText(text);
  return div;
}
