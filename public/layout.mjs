// Shows and hides the sidebar and the proof panel, and moves the keyboard
// between the parts of the page.

// `onResize` is called once the code boxes may have a new width.
// `focusCode()` puts the cursor back in a code box, if there is one.
export function createLayout({ sidebar, onResize, focusCode }) {
  const app = document.getElementById('app');
  const sidebarEl = document.getElementById('sidebar');
  const book = document.getElementById('content');
  const proof = document.getElementById('proof-state');
  let beforeSidebar = null; // what had the focus before the sidebar

  const isHidden = className => app.classList.contains(className);
  const hasFocus = el => el.contains(document.activeElement);
  // Without the focus, the arrow keys would not scroll the book.
  const focusBook = () => book.focus({ preventScroll: true });

  function setHidden(className, hidden) {
    app.classList.toggle(className, hidden);
    requestAnimationFrame(onResize);
  }

  const showPanel = () => setHidden('panel-collapsed', false);

  function togglePanel() {
    if (hasFocus(proof)) focusBook();
    setHidden('panel-collapsed', !isHidden('panel-collapsed'));
  }

  function enterSidebar() {
    beforeSidebar = document.activeElement;
    setHidden('sidebar-collapsed', false);
    sidebar.focus();
  }

  function leaveSidebar() {
    if (beforeSidebar?.isConnected && beforeSidebar !== document.body) beforeSidebar.focus({ preventScroll: true });
    else focusBook();
  }

  function toggleSidebar() {
    if (!hasFocus(sidebarEl)) {
      enterSidebar();
      return;
    }
    leaveSidebar();
    setHidden('sidebar-collapsed', true);
  }

  // Code, then the book, then the proof if it is showing, then code again.
  function switchPane() {
    const isInCode = book.contains(document.activeElement) && document.activeElement !== book;
    if (isInCode) focusBook();
    else if (!hasFocus(proof) && !isHidden('panel-collapsed')) proof.focus({ preventScroll: true });
    else focusCode();
  }

  sidebarEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') leaveSidebar();
  });

  setHidden('panel-collapsed', true); // there is no proof to show yet
  document.getElementById('panel-toggle').addEventListener('click', () => setHidden('panel-collapsed', true));
  document.getElementById('sidebar-close').addEventListener('click', () => setHidden('sidebar-collapsed', true));
  document.getElementById('sidebar-open').addEventListener('click', () => setHidden('sidebar-collapsed', false));

  return { showPanel, togglePanel, toggleSidebar, switchPane, focusBook };
}
