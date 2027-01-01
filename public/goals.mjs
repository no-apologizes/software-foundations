// Renders the proof state: errors, printed output and goals.

import { escapeHtml, highlightTerm } from './rocq-language.mjs';

// `goals` is null outside a proof; see parseGoals in rocq-bridge.mjs.
export function renderResult({ error, messages = [], goals }) {
  const parts = [];
  if (error) parts.push(`<div class="error-message">${escapeHtml(error)}</div>`);
  for (const message of messages) parts.push(`<div class="rocq-output">${escapeHtml(message)}</div>`);
  if (goals) {
    parts.push(...goals.focused.map((goal, i) => renderGoal(goal, i + 1, goals.focused.length)));
    parts.push(`<div class="goal-note">${describeGoals(goals)}</div>`);
  }
  return parts.join('') || '<div class="no-goals">No proof in progress.</div>';
}

// What is left to do besides the goals on screen, or '' if that is everything.
export function describeGoals({ focused, unfocused, shelved, admitted }) {
  const isDone = focused.length === 0;
  const notes = [];
  if (unfocused > 0) {
    notes.push(isDone
      ? `This part is done. ${count(unfocused)} left: start the next bullet, or close the brace.`
      : `${count(unfocused)} more after this part.`);
  }
  if (shelved > 0) notes.push(`${count(shelved)} on the shelf: bring ${shelved === 1 ? 'it' : 'them'} back with Unshelve.`);
  if (admitted > 0) notes.push(`${count(admitted)} skipped with admit, so the proof has to end with Admitted.`);
  if (isDone && notes.length === 0) notes.push('All goals are proved. Finish with Qed.');
  return notes.join(' ');
}

const count = n => `${n} goal${n === 1 ? '' : 's'}`;

function renderGoal({ hypotheses, conclusion }, number, total) {
  return `
    <div class="goal-block">
      <div class="goal-label">Goal ${number} of ${total}</div>
      ${hypotheses.map(h =>
        `<div class="hypothesis"><span class="hyp-name">${escapeHtml(h.name)}</span> : <span class="hyp-type">${highlightTerm(h.type)}</span></div>`
      ).join('')}
      <hr class="goal-divider">
      <div class="goal-conclusion">${highlightTerm(conclusion)}</div>
    </div>
  `;
}
