// Opt into the replacement workspace for this window during qualification.
export function drawingFirstEnabled() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('pcb') === 'drawing';
}
