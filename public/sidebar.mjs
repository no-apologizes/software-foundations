// The sidebar: the book's chapters, and under the open one its exercises.

import { escapeHtml } from './rocq-language.mjs';

// `onChapter(name)` and `onExercise(name, isKeyboard)` are called when one is chosen.
export function createSidebar({ chapters, onChapter, onExercise }) {
  const list = document.getElementById('chapter-list');
  list.innerHTML = '';
  for (const { name } of chapters) {
    const li = document.createElement('li');
    li.className = 'chapter-item';
    li.dataset.chapter = name;
    li.tabIndex = -1; // reached with the arrow keys
    li.innerHTML = `<span class="chapter-dot"></span><span>${name}</span>`;
    li.addEventListener('click', () => onChapter(name));
    list.appendChild(li);
  }
  list.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (!moveOrChoose(e.key, e.target)) return;
    e.preventDefault(); // the arrows would also scroll
  });

  // Returns whether the key does something here.
  function moveOrChoose(key, item) {
    if (key === 'Enter') {
      if (item.dataset.chapter) onChapter(item.dataset.chapter);
      else onExercise(item.dataset.name, true);
      return true;
    }
    const items = [...list.querySelectorAll('.chapter-item, .exercise-item')];
    const index = items.indexOf(item);
    const target = {
      ArrowDown: items[index + 1], ArrowUp: items[index - 1], Home: items[0], End: items.at(-1),
    }[key];
    target?.focus();
    return target !== undefined;
  }

  // The exercise last used, or else the open chapter.
  const focus = () => (list.querySelector('.exercise-item.current') ?? list.querySelector('.chapter-item.active'))?.focus();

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
      li.tabIndex = -1;
      li.classList.toggle('completed', isCompleted(name));
      li.innerHTML = `<span class="exercise-stars">${'\u2605'.repeat(stars)}</span><span>${escapeHtml(name)}</span>`;
      li.addEventListener('click', () => onExercise(name, false));
      ul.appendChild(li);
    }
    list.querySelector('.chapter-item.active').after(ul);
  }

  function setCompleted(exercise, completed) {
    list.querySelector(`.exercise-item[data-name="${CSS.escape(exercise)}"]`)?.classList.toggle('completed', completed);
  }

  function setCurrent(exercise) {
    for (const el of list.querySelectorAll('.exercise-item')) el.classList.toggle('current', el.dataset.name === exercise);
  }

  return { focus, setActive, setCurrent, showExercises, setCompleted };
}
