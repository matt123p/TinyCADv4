// Opt into the replacement workspace for this window during qualification.
export function drawingFirstEnabled() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('pcb') === 'drawing';
}

type Panel = 'layers' | 'files' | 'objects';

// Only an explicit pin survives a window close. A blocked preferences store
// should never prevent opening, inspecting or saving a board.
export function panelPinned(panel: Panel) {
  try {
    return localStorage.getItem('tinycad.pcb.pin.' + panel) === '1';
  } catch {
    return false;
  }
}

export function pinBoardPanel(panel: Panel, pin: boolean) {
  try {
    if (pin) localStorage.setItem('tinycad.pcb.pin.' + panel, '1');
    else localStorage.removeItem('tinycad.pcb.pin.' + panel);
  } catch {
    // Keep the change in this window only.
  }
}
