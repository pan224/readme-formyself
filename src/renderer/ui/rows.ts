/** The rows of the side bar by keyboard. There can be thousands, so Tab comes to the list as a whole and the arrow keys go through it. */
const ROWS = '.file-node, .article, .outline-item, .search-hit, .link-from, summary'

const idOf = (row: HTMLElement): string => row.dataset.path ?? row.dataset.i ?? ''
const rowsOf = (list: HTMLElement): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(ROWS)]
const go = (row: HTMLElement | undefined): boolean => {
  if (!row) return false
  if (row.localName !== 'summary') row.tabIndex = -1
  row.focus()
  return true
}

/** Goes to the row that is open, or else to the first one. False if there is none. */
export const enterRows = (list: HTMLElement): boolean => go(list.querySelector<HTMLElement>(`:is(${ROWS}).active`) ?? rowsOf(list)[0])

/** `toggle` opens or closes a row that has others below it, and says whether it did. */
export function walkRows(list: HTMLElement, leave: () => void, toggle: (row: HTMLElement) => boolean): void {
  list.tabIndex = 0
  list.addEventListener('focusin', (e) => {
    // By mouse the focus stays where it was clicked.
    if (e.target === list) { if (list.matches(':focus-visible')) enterRows(list) } else list.tabIndex = -1
  })
  list.addEventListener('focusout', (e) => { if (!list.contains(e.relatedTarget as Node)) list.tabIndex = 0 })
  list.addEventListener('keydown', (e) => {
    const at = e.target as HTMLElement
    if (e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return
    if (at.localName === 'input') {
      // From the field for searching down to what was found.
      if (e.key === 'ArrowDown' && !at.classList.contains('file-rename') && go(rowsOf(list)[0])) e.preventDefault()
      return
    }
    if (!at.matches(ROWS)) return
    const all = rowsOf(list)
    const i = all.indexOf(at)
    const next = (by: number) => { let k = i + by; while (all[k] && !all[k].checkVisibility()) k += by; return go(all[k]) }
    const open = at.classList.contains('open') || (at.parentElement as HTMLDetailsElement).open === true
    if (e.key === 'ArrowDown') next(1)
    else if (e.key === 'ArrowUp') { if (!next(-1)) list.querySelector('input')?.focus() }
    else if (e.key === 'Home') go(all[0])
    else if (e.key === 'End') { go(all.findLast((x) => x.checkVisibility())) }
    else if (e.key === 'ArrowRight') { if (open || !toggle(at)) next(1) }
    else if (e.key === 'ArrowLeft') {
      if (open && toggle(at)) { /* closed */ } else {
        const left = (x: HTMLElement) => parseFloat(getComputedStyle(x).paddingLeft)
        go(all.slice(0, i).findLast((x) => x.localName === 'summary' || left(x) < left(at)))
      }
    } else if (e.key === 'Escape') leave()
    else if ((e.key === 'Enter' || e.key === ' ') && at.localName !== 'summary') at.click()
    else return
    if (at.localName !== 'summary' || e.key !== 'Enter' && e.key !== ' ') e.preventDefault()
    e.stopPropagation()
  })
}

/** Remembers the row with the focus while the list is drawn anew. */
export function keepingRow(list: HTMLElement, draw: () => void): void {
  const at = document.activeElement as HTMLElement
  const id = list.contains(at) && at.matches(ROWS) ? idOf(at) : ''
  draw()
  if (id) go(rowsOf(list).find((x) => idOf(x) === id) ?? rowsOf(list)[0])
}
