/**
 * Image files are renamed while the undo history and the clipboard still hold their old addresses, and an old
 * name may belong to another picture by then. This remembers which renames came after a piece of text was
 * recorded, so its addresses can be brought up to date when it returns.
 */
import { redoDepth, undoDepth } from 'prosemirror-history'
import type { EditorState, Transaction } from 'prosemirror-state'
import { addressKey } from '../../shared/addresses'
import type { ImageRef } from './image-refs'

/** New addresses: by `addressKey` of the old ones, or by the path of a file in lower case, seen from where the document was then. */
export interface Renamed { addresses?: Readonly<Record<string, string>>; files?: ReadonlyMap<string, string>; doc?: string | null }

/** What belongs to one document, to be put back when it is shown again. */
export interface Renames { renames: Renamed[]; undoAt: number[]; redoAt: number[] }

export interface Returned { at: number; ranges: [number, number][] }

export class AddressHistory {
  /** One entry for each time files were renamed. */
  private renames: Renamed[] = []
  /** How many renames there had been when each undo or redo step was recorded, by its depth. */
  private undoAt: number[] = []
  private redoAt: number[] = []
  private copied = { text: '', at: 0 }
  private pastedAt: number | null = null

  constructor(dom: HTMLElement, private file: (src: string, doc?: string | null) => string | null) {
    const copied = (e: ClipboardEvent) => { this.copied = { text: e.clipboardData?.getData('text/plain') ?? '', at: this.renames.length } }
    dom.addEventListener('copy', copied)
    dom.addEventListener('cut', copied)
    dom.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text/plain')
      this.pastedAt = text && text.replace(/\r\n/g, '\n') === this.copied.text.replace(/\r\n/g, '\n') ? this.copied.at : null
      setTimeout(() => { this.pastedAt = null })
    }, true)
  }

  clear(): void { this.put({ renames: [], undoAt: [], redoAt: [] }) }
  take(): Renames { const { renames, undoAt, redoAt } = this; return { renames, undoAt, redoAt } }
  /** What was copied before comes from another document, or from before the text was loaded anew. */
  put(r: Renames): void { Object.assign(this, r); this.copied = { text: '', at: 0 } }
  rename(batch: Renamed): void { this.renames.push(batch) }

  /** Follows the undo history. Resolves with the text a transaction brought back from before the last renames, if any. */
  track(before: EditorState, tr: Transaction, after: EditorState): Returned | null {
    if (!tr.docChanged) return null
    const now = this.renames.length
    const [u0, u1, r0, r1] = [undoDepth(before), undoDepth(after), redoDepth(before), redoDepth(after)]
    let at = now
    if (u1 === u0 - 1 && r1 === r0 + 1) { at = this.undoAt[u0] ?? now; this.redoAt[r1] = now } else if (u1 === u0 + 1 && r1 === r0 - 1) { at = this.redoAt[r0] ?? now; this.undoAt[u1] = now } else if (tr.getMeta('addToHistory') !== false) {
      // The history drops its oldest steps in bulk once it is full.
      if (u1 < u0) this.undoAt.splice(0, u0 + 1 - u1)
      this.undoAt[u1] = now
      if (this.pastedAt !== null) at = this.pastedAt
    }
    if (at >= now) return null
    const ranges: [number, number][] = []
    tr.mapping.maps.forEach((map, i) => map.forEach((_a, _b, from, to) => {
      const rest = tr.mapping.slice(i + 1)
      ranges.push([rest.map(from, -1), rest.map(to, 1)])
    }))
    return { at, ranges }
  }

  /** Today's address of what text from back then calls so, or null if it is still the same. */
  current({ src, written, around }: Pick<ImageRef, 'src' | 'written' | 'around'>, at: number): string | null {
    let to = null as string | null
    for (const { addresses, files, doc } of this.renames.slice(at)) {
      const now: string | undefined = to?.replace(/^<(.*)>$/, '$1')
      to = addresses?.[addressKey(now ?? written, around)] ?? files?.get(this.file(now ?? src, doc)?.toLowerCase() ?? '') ?? to
    }
    return to
  }
}
