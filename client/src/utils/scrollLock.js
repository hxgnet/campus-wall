// Reference-counted document scroll lock for full-screen camera/canvas overlays.
// A simple save/restore in each component can leave scrolling disabled when overlays overlap.
let lockCount = 0;
let restoreStyles = null;

export function lockBodyScroll() {
  if (typeof document === 'undefined' || !document.body || !document.documentElement) {
    return () => {};
  }

  if (lockCount === 0) {
    const body = document.body;
    const root = document.documentElement;
    restoreStyles = {
      bodyOverflow: body.style.overflow,
      rootOverflow: root.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
      rootOverscrollBehavior: root.style.overscrollBehavior,
    };
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    root.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';
  }

  lockCount += 1;
  let released = false;

  return function unlockBodyScroll() {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount !== 0 || !restoreStyles) return;

    const body = document.body;
    const root = document.documentElement;
    body.style.overflow = restoreStyles.bodyOverflow;
    root.style.overflow = restoreStyles.rootOverflow;
    body.style.overscrollBehavior = restoreStyles.bodyOverscrollBehavior;
    root.style.overscrollBehavior = restoreStyles.rootOverscrollBehavior;
    restoreStyles = null;
  };
}
