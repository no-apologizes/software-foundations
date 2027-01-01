// The sidebar: the book's chapters, and under the open one its exercises.

import { escapeHtml } from './rocq-language.mjs';

// `onChapter(name)` and `onExercise(name)` are called when one is chosen.
export function createSidebar({ chapters, onChapter, onExercise }) {
  const list = document.getElementById('chapter-list');
  list.innerHTML = '';
  for (const { name } of chapters) {
    const li = document.createElement('li');
    li.className = 'chapter-item';
    li.dataset.chapter = name;
    li.innerHTML = `<span class="chapter-dot"></span><span>${name}</span>`;
    li.addEventListener('click', () => onChapter(name));
    list.appendChild(li);
  }

  function setActive(chapter) {
    for (const el of list.querySelectorAll('.chapter-item')) {
      el.classList.toggle('active', el.dataset.chapter === chapter);
    }
  }

  // Goes under the active chapter and replaces the previous chapter's list.
  function showExercises(exercises, isCompleted) {
    list.querySelector('.exercise-list')?.remove();
    if (exercises.length === 0) return;

    const ul = document.createElement('ul');
    ul.className = 'exercise-list';
    for (const { name, stars } of exercises) {
      const li = document.createElement('li');
      li.className = 'exercise-item';
      li.dataset.name = name;
      li.classList.toggle('completed', isCompleted(name));
      li.innerHTML = `<span class="exercise-stars">${'\u2605'.repeat(stars)}</span><span>${escapeHtml(name)}</span>`;
      li.addEventListener('click', () => onExercise(name));
      ul.appendChild(li);
    }
    list.querySelector('.chapter-item.active').after(ul);
  }

  function setCompleted(exercise, completed) {
    list.querySelector(`.exercise-item[data-name="${CSS.escape(exercise)}"]`)?.classList.toggle('completed', completed);
  }

  return { setActive, showExercises, setCompleted };
}
