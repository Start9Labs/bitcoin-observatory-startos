/** Whether a key press belongs to a field or an open dropdown rather than to the page. */
export const isTyping = ({ target }: Event) =>
  target instanceof Element && !!target.closest('input, tui-dropdown')

/** Whether Space would press the focused control. */
export const isPressing = ({ target }: Event) =>
  target instanceof Element && !!target.closest('button, a')
