/** Comments as notes from the author to the author. */
import { tr } from '../../shared/i18n'

/** Left alone: what is written for a program (`<!-- more -->`, `<!-- prettier-ignore -->`), and what was taken out of the text for a while. */
const FOR_PROGRAMS = /^(?:\/?toc(?:stop)?|more|truncate|excerpt|(?:end|start|begin)[-_:]\S+|\S+[-_:](?:start|begin|end)|#?(?:end)?region\b.*|(?:prettier|markdownlint|eslint|textlint|remark|cspell|spell-checker|vale|lint|alex|dprint|omit|include|import|ignore)[-_: ].*|[<{$@!#|].*)$/is

/** A block with a note is drawn a moment after it was changed. */
export const REMARK_DRAWN = 'md-remark-drawn'
/** What is left of a note in the text. */
export function remarkRing(note: string): HTMLElement {
  const el = document.createElement('span')
  el.className = 'md-remark'
  el.contentEditable = 'false'
  el.dataset.note = note
  el.role = 'note'
  el.ariaLabel = tr('批注：', 'Note: ') + note
  return el
}

/** Whether a place in a paragraph is within a comment that has an end. */
export function inComment(text: string, at: number): boolean {
  const open = text.lastIndexOf('<!--', at - 4)
  return open >= 0 && text.indexOf('-->', open + 4) >= at
}

/** The words of a text that is nothing but comments, or null if there is no note in it. */
export function remarkOf(source: string): string | null {
  const said: string[] = []
  let rest = source.trim()
  if (!rest) return null
  while (rest) {
    const m = /^<!--([\s\S]*?)-->\s*/.exec(rest)
    if (!m) return null
    const words = m[1].trim().split('\n').map((x) => x.trim()).join('\n')
    if (words && !FOR_PROGRAMS.test(words)) said.push(words)
    rest = rest.slice(m[0].length)
  }
  return said.length ? said.join('\n') : null
}
