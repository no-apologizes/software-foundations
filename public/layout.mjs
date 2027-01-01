// Shows and hides the sidebar and the proof panel.

// `onResize` is called once the code boxes may have a new width.
export function createLayout({ onResize }) {
  const app = document.getElementById('app');

  function toggle(className, isHidden) {
    app.classList.toggle(className, isHidden);
    requestAnimationFrame(onResize);
  }

  const showPanel = () => toggle('panel-collapsed', false);

  toggle('panel-collapsed', true); // there is no proof to show yet
  document.getElementById('panel-toggle').addEventListener('click', () => toggle('panel-collapsed', true));
  document.getElementById('sidebar-close').addEventListener('click', () => toggle('sidebar-collapsed', true));
  document.getElementById('sidebar-open').addEventListener('click', () => toggle('sidebar-collapsed', false));

  return { showPanel };
}
