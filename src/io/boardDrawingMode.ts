// The URL is a window override. Only the explicit startup commands write
// preferences. Cache the choice so an open project never changes editor
// because a second window changed its preferences.
const startupKey = 'tinycad.pcb.preview';
type Startup = 'previous' | 'drawing' | 'previous-once';
let active: boolean | undefined;
let recovery = false;

export function boardStartup(): Startup {
  try {
    const value = localStorage.getItem(startupKey);
    if (value === 'drawing' || value === 'previous-once') return value;
  } catch {
    // Restricted storage still allows a window override and local files.
  }
  return 'previous';
}

export function saveBoardStartup(value: Startup) {
  try {
    if (value === 'previous') localStorage.removeItem(startupKey);
    else localStorage.setItem(startupKey, value);
    return true;
  } catch {
    return false;
  }
}

export function drawingFirstEnabled() {
  if (typeof window === 'undefined') return false;
  if (active !== undefined) return active;
  const startup = boardStartup();
  const override = new URLSearchParams(window.location.search).get('pcb');
  recovery = startup === 'previous-once' || override === 'previous';
  if (startup === 'previous-once') saveBoardStartup('drawing');
  active = !recovery && (override === 'drawing' || startup === 'drawing');
  return active;
}

export function reviewCircuitChanges() {
  return drawingFirstEnabled() || recovery;
}

export function changeBoardLayout(enabled: boolean) {
  active = enabled;
  // Keep review explicit after switching an internal project back.
  recovery = !enabled;
  const url = new URL(window.location.href);
  url.searchParams.set('pcb', enabled ? 'drawing' : 'previous');
  window.history.replaceState(window.history.state, '', url);
}

export function clearBoardOverride() {
  const url = new URL(window.location.href);
  url.searchParams.delete('pcb');
  window.history.replaceState(window.history.state, '', url);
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
