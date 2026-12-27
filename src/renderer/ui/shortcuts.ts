/** Matches keyboard events against accelerator strings such as `Ctrl+Shift+]`. */
const CODES: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right'
}

export function eventKey(e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>): string {
  // Prefer the layout's letter, but fall back to the physical key when an IME reports "Process".
  // Without Num Lock the number pad has arrows, Home and End.
  const key = /^[a-z]$/i.test(e.key) || (e.code.startsWith('Numpad') && e.key.length > 1 && e.key !== 'Process') ? e.key : CODES[e.code] ?? e.code.replace(/^(?:Key|Digit|Numpad)(?=.$)/, '')
  return normalize([(e.ctrlKey || e.metaKey) && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+'))
}

export function normalize(accelerator: string): string {
  const plus = accelerator.endsWith('++')
  const parts = (plus ? accelerator.slice(0, -2) : accelerator).toLowerCase().split('+')
  const key = plus ? '+' : parts.pop()!
  const has = (...names: string[]) => names.some((x) => parts.includes(x))
  return [has('ctrl', 'control', 'cmd', 'command', 'cmdorctrl', 'commandorcontrol', 'meta', 'super') && 'ctrl', has('alt', 'option') && 'alt', has('shift') && 'shift',
    { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', escape: 'esc', plus: '+' }[key] ?? key].filter(Boolean).join('+')
}

/** Second shortcuts, which no menu shows. */
const ALSO: Record<string, string> = { 'ctrl+alt+m': 'remark' }
export function keyTable(keys: Record<string, string>): Map<string, string> {
  return new Map([...Object.entries(ALSO), ...Object.entries(keys).filter(([, k]) => k).map(([id, k]): [string, string] => [normalize(k), id])])
}
