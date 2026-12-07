export function isOnPromptEdge(input: HTMLTextAreaElement, up: boolean) {
  const { value, selectionStart } = input;
  const edge = up ? 0 : value.length;
  if (selectionStart === edge) return true;
  const line = up ? value.slice(0, selectionStart) : value.slice(selectionStart);
  if (line.includes('\n')) return false;
  if (input.wrap === 'off' || !input.clientWidth) return true;

  // Match textarea wrapping, including lines produced by wrapping without a newline.
  const style = getComputedStyle(input);
  const mirror = document.createElement('div');
  for (const property of [
    'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
    'font-kerning', 'font-feature-settings', 'font-variation-settings',
    'letter-spacing', 'word-spacing', 'line-height', 'white-space',
    'overflow-wrap', 'word-break', 'tab-size', 'text-indent', 'direction',
    'padding-left', 'padding-right',
  ]) mirror.style.setProperty(property, style.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', boxSizing: 'border-box',
    width: `${input.clientWidth}px`, pointerEvents: 'none',
  });
  const text = document.createTextNode(value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const top = (offset: number) => {
      range.setStart(text, offset);
      range.collapse(true);
      return range.getBoundingClientRect().top;
    };
    return top(edge) === top(selectionStart);
  } finally {
    mirror.remove();
  }
}
