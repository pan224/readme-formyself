/** Image insertion, the names of image files, and the image commands of the Format menu. */
import type { Editor } from '../editor/editor'
import { editImage, imageAt } from '../editor/commands'
import { chapterFinder, imageRefs, isPicture, shownFiles, type ImageRef } from '../editor/image-refs'
import { hasArrived, treeAt } from '../editor/live'
import { parseMarkdown } from '../editor/parse'
import { basename, dirname, fileUrl, localFile, resolvePath, samePath, stem } from '../editor/paths'
import { hasInline, n } from '../editor/schema'
import { knownGround, sameGround, saysHow } from '../editor/paper'
import { isName } from '../editor/picture'
import { altOf as wordsOf, asHtml, asMarkdown, isPlain, rawAttrs, sized, titled, withAlt, withAttrs, withStyle, type Img } from '../editor/tags'
import { addressKey, mapAddresses, type Around } from '../../shared/addresses'
import { collectHeadings } from '../editor/headings'
import { chapterName, mentionCounter, ownFolders, parseImageName } from '../../shared/image-names'
import { tr } from '../../shared/i18n'
import type { ImageMove, ImagePlace, Settings } from '../../shared/types'
import { toast } from './dom'
import { resolveSrc } from '../editor/paths'

type Source = { source: string } | { data: ArrayBuffer; mime: string }
/** What is known about the images of one document, to be put back when it is shown again. */
export type Pictures = ReturnType<ImageActions['take']>

/**
 * Copied images are named after the chapter they stand in and their number there. When the text changes, the
 * names follow at the next save, never before it: the file on disk must always lead to images that exist.
 */
export class ImageActions {
  /** Images whose names are kept in step, by lower-case path: their names before they were inserted, and their addresses. */
  private managed = new Map<string, { original: string; src: string }>()
  /** Addresses of images inserted before the document had a path; they are copied beside it on its first save. */
  private waiting = new Set<string>()

  constructor(private editor: Editor, private docPath: () => string | null, private settings: () => Settings, private around: {
    /** The one in the side bar. */
    folder(): string | null
    /** A picture of the document has another name or place, and other documents may show it as well. */
    moved(from: string, to: string): void
  }) {}

  /** Addresses that saving keeps in step with the files. */
  ownPlaces(): { from: number; to: number }[] { return this.managed.size ? this.editor.imageRefs().filter((r) => this.managed.has(this.file(r.src)?.toLowerCase() ?? '')) : [] }

  take() { const { managed, waiting } = this; return { managed, waiting } }
  put({ managed, waiting }: Pictures): void { this.managed = managed; this.waiting = waiting }

  private get copyTo() { return this.editor.frontMatter('typora-copy-images-to') }
  private file(src: string): string | null { return localFile(src, this.editor.paths()) }
  private get docStem(): string { const p = this.docPath(); return p ? stem(p) : '' }

  /** The folders for images and other files of a document, in lower case. */
  private folders(docPath = this.docPath()): string[] {
    return docPath ? ownFolders(this.settings(), this.copyTo, stem(docPath)).map((f) => resolvePath(dirname(docPath), f).toLowerCase()) : []
  }

  /** For a newly loaded document: finds the images whose names fit where they stand in `doc`. Any other name is the user's own. */
  adopt(fresh = true, doc = this.editor.view.state.doc): void {
    if (fresh) { this.managed = new Map(); this.waiting = new Set(); this.editor.addresses.clear() }
    const folders = this.folders()
    if (!folders.length || this.editor.source) return
    const opts = this.editor.inlineOptions()
    const refs = imageRefs(doc, opts)
    if (!refs.length) return
    const styles = (['chapter', 'number'] as const).map((by) => chapterFinder(doc, opts, by, this.docStem))
    for (const r of refs) {
      const path = isPicture(r) ? this.file(r.src) : null
      if (!path || !folders.includes(dirname(path).toLowerCase()) || this.managed.has(path.toLowerCase())) continue
      const name = parseImageName(stem(path))
      if (name && styles.some((chapter) => chapter(r.from) === name.chapter)) this.managed.set(path.toLowerCase(), { original: name.original, src: r.src })
    }
  }

  /** The document was imported: its pictures lie elsewhere until it is saved. */
  awaitSave(): void { for (const r of this.editor.imageRefs()) if (isPicture(r) && this.file(r.src)) this.waiting.add(r.src) }

  /** The document moved to another folder and took its images along. */
  moved(from: string, to: string): void {
    if (dirname(from).toLowerCase() === dirname(to).toLowerCase()) return
    const [a, b] = [this.folders(from), this.folders(to)]
    this.managed = new Map([...this.managed].map(([p, name]) => { const i = a.indexOf(dirname(p)); return [i < 0 ? p : b[i] + p.slice(a[i].length), name] }))
  }

  /** Chapter and next number at a position of the document. */
  private place(pos?: number): ImagePlace {
    const { source, view } = this.editor
    const doc = source ? parseMarkdown(source.state.sliceDoc(0, source.state.selection.main.from)).doc : view.state.doc
    const at = source ? Infinity : pos ?? view.state.selection.from
    const opts = this.editor.inlineOptions()
    const naming = this.settings().imageNaming
    const chapterAt = chapterFinder(doc, opts, naming === 'number' ? naming : 'chapter', this.docStem)
    const chapter = chapterAt(at)
    const before = new Set(imageRefs(doc, opts).filter((r) => isPicture(r) && r.from < at && chapterAt(r.from).toLowerCase() === chapter.toLowerCase()).map((r) => this.file(r.src)?.toLowerCase()))
    const chapters = [this.docStem, ...collectHeadings(this.editor.document, opts).map((h) => h.text)].map(chapterName).filter(Boolean)
    // What is selected goes away for the new one.
    const { from, to } = view.state.selection
    const goes = (r: ImageRef) => !source && pos === undefined && r.from >= from && r.to <= to
    const shown = new Set(this.editor.imageRefs().filter((r) => !goes(r)).map((r) => this.file(r.src)?.toLowerCase()))
    return { chapter, n: [...before].filter((p) => p && this.managed.has(p)).length + 1, chapters, free: [...this.managed.keys()].filter((p) => !shown.has(p)) }
  }

  private async insert(list: { from: Source; alt: string }[], pos?: number): Promise<void> {
    const place = this.place(pos)
    const out: string[] = []
    // An upload can take a while, and the user goes on meanwhile.
    const put = this.editor.reserve(pos)
    try {
      for (const { from, alt } of list) {
        const r = await window.cinnabar.importImage({ ...from, docPath: this.docPath(), copyTo: this.copyTo, inserted: true, place })
        if (!r.ok) { toast(r.message ?? tr('插入图片失败', 'Could not insert the image')); continue }
        const plain = r.src!.replace(/^<(.*)>$/, '$1')
        const key = this.file(plain)?.toLowerCase() ?? ''
        if (r.original !== undefined) { this.managed.set(key, { original: r.original, src: plain }); place.n++ }
        place.free = place.free!.filter((p) => p !== key)
        if (r.waits) this.waiting.add(plain)
        // Without the chapter and the number that it had in another place.
        const own = r.original?.replace(/[[\]]/g, '')
        out.push(`![${own && alt.endsWith('-' + own) ? own : alt}](${r.src})`)
      }
    } finally { put(out.join(' ')) }
  }

  insertPaths(paths: string[], pos?: number): Promise<void> {
    return this.insert(paths.map((p) => ({ from: { source: p }, alt: /^https?:/.test(p) ? '' : altOf(p) })), pos)
  }

  async insertFiles(files: File[], pos?: number): Promise<void> {
    await this.insert(await Promise.all(files.map(async (f) => {
      // Files copied in Explorer have a path; screenshots only have bytes.
      const path = window.cinnabar.pathForFile(f)
      return path ? { from: { source: path }, alt: altOf(path) } : { from: { data: await f.arrayBuffer(), mime: f.type }, alt: 'image' }
    })), pos)
  }

  /**
   * Just before a save: renames images whose chapter or number changed, in the folder and in the text.
   * Resolves with a function that takes it back should the save fail, or null when nothing changed.
   */
  async arrange(): Promise<(() => Promise<void>) | null> {
    const docPath = this.docPath()
    const by = this.settings().imageNaming
    if (!docPath || by === 'original' || !this.managed.size || this.editor.composing) return null
    const doc = this.editor.written()
    const refs = this.editor.imageRefs(doc).map((r) => ({ ...r, key: this.file(r.src)?.toLowerCase() ?? '' })).filter((r) => this.managed.has(r.key))
    const chapter = chapterFinder(doc, this.editor.inlineOptions(), by, this.docStem)
    const items = new Map<string, { src: string; chapter: string; original: string }>()
    const counts = new Map<string, number>()
    let fits = true
    for (const r of refs) {
      if (r.kind === 'link' || items.has(r.key)) continue
      const own = this.managed.get(r.key)!
      own.src = r.src
      const item = { src: r.src, chapter: chapter(r.from), original: own.original }
      items.set(r.key, item)
      const n = (counts.get(item.chapter.toLowerCase()) ?? 0) + 1
      counts.set(item.chapter.toLowerCase(), n)
      const name = parseImageName(stem(this.file(r.src)!))
      if (name?.chapter !== item.chapter || name.n !== n) fits = false
    }
    if (fits) return null
    // An image also named where its address cannot be changed here, as in a reference or a code block, keeps its name.
    const mentions = mentionCounter(this.editor.getText())
    for (const [key, { src }] of items) {
      if (mentions(basename(this.file(src)!)) !== refs.filter((r) => r.key === key).length) items.delete(key)
    }
    // Images taken out of the text make room and go to the end of their chapter. Undo can still bring them back.
    for (const [key, { original, src }] of this.managed) {
      const name = parseImageName(stem(key))
      if (!name || !counts.has(name.chapter) || refs.some((r) => r.key === key) || mentions(basename(key))) continue
      const chapter = [...items.values()].find((x) => x.chapter.toLowerCase() === name.chapter)?.chapter
      if (chapter) items.set(key, { src, chapter, original })
    }
    const moves = items.size ? await window.cinnabar.arrangeImages({ docPath, copyTo: this.copyTo, items: [...items.values()] }) : []
    if (!moves.length) return null
    await this.follow(moves)
    return async () => {
      await window.cinnabar.unarrangeImages(docPath, moves)
      await this.follow(moves.map((m) => ({ from: m.to.replace(/^<(.*)>$/, '$1'), to: m.from })))
    }
  }

  /**
   * After the first save, or a save under another folder: brings the images there, and draws the page for the new place.
   * Resolves with whether the text changed.
   */
  async carry(from: string | null): Promise<boolean> {
    const to = this.docPath()
    if (!to || from && dirname(from).toLowerCase() === dirname(to).toLowerCase() && this.folders(from)[0] === this.folders(to)[0]) { this.editor.refresh(); return false }
    const old = (src: string) => localFile(src, { ...this.editor.paths(), docPath: from })
    /** What the page shows it as, while it is not drawn for the new place yet. */
    const shown = (src: string) => resolveSrc(src, { ...this.editor.paths(), docPath: from })
    const drawn = new Set(this.drawn())
    const doc = this.editor.written()
    const chapter = chapterFinder(doc, this.editor.inlineOptions(), this.settings().imageNaming === 'number' ? 'number' : 'chapter', this.docStem)
    const counts = new Map<string, number>()
    const items = new Map<string, { src: string; waits: boolean; place: ImagePlace }>()
    for (const r of this.editor.imageRefs(doc)) {
      if (r.kind === 'link' || items.has(r.src) || !old(r.src)) continue
      if (r.kind === 'wave') { items.set(r.src, { src: r.src, waits: false, place: { chapter: '', n: 0 } }); continue }
      const name = chapter(r.from)
      const n = (counts.get(name.toLowerCase()) ?? 0) + 1
      counts.set(name.toLowerCase(), n)
      items.set(r.src, { src: r.src, waits: this.waiting.has(r.src), place: { chapter: name, n } })
    }
    const moves = items.size ? await window.cinnabar.carryImages({ from, to, copyTo: this.copyTo, items: [...items.values()] }) : []
    // A picture that was drawn while the copies were under way was looked for before it had arrived, or all of it.
    const early = new Set(this.drawn().filter((img) => !drawn.has(img) || !img.complete || img.parentElement!.classList.contains('md-img-error')).map((img) => img.getAttribute('src')))
    const next = new Map(moves.filter((m) => !m.same).map((m) => [m.from, m.to]))
    for (const m of moves) if (m.original !== undefined) { const src = m.to.replace(/^<(.*)>$/, '$1'); this.managed.set(this.file(src)!.toLowerCase(), { original: m.original, src }) }
    this.waiting.clear()
    // A copy is the same picture: it stays on the page, and nobody has to load it once more to look at it.
    this.keep(moves.map((m) => [shown(m.from), this.editor.src(m.to.replace(/^<(.*)>$/, '$1'))]))
    let changed = this.editor.setAddresses((r) => next.get(r.src), true) > 0
    // All else it leads to stays where it was: documents, attachments, and pictures that are named elsewhere, as behind `[name]:`.
    if (from) changed = this.editor.readdress(await window.cinnabar.addressesFrom(from, to, this.addresses())) || changed
    this.adopt(false)
    for (const r of early.size ? this.editor.imageRefs() : []) {
      const key = this.file(r.src)?.toLowerCase()
      if (key && early.has(this.editor.src(r.src))) this.editor.imageVersions.set(key, (this.editor.imageVersions.get(key) ?? 0) + 1)
    }
    this.editor.refresh()
    return changed
  }

  /** The pictures on the page. */
  private drawn(): HTMLImageElement[] { return [...this.editor.view.dom.querySelectorAll<HTMLImageElement>('.md-image > img')] }

  /** Every address in the document, as it is written. */
  addresses(): { address: string; around: Around }[] {
    const found: { address: string; around: Around }[] = this.editor.imageRefs().map((r) => ({ address: r.written, around: r.around }))
    mapAddresses(this.editor.getText(), (address, around) => { found.push({ address, around }); return null })
    return found
  }

  /**
   * Files of the document lie elsewhere now, given by their paths: the text leads there, and what undoing brings back does too.
   * `doc` is where the document was at that time, by which its addresses are read: it may have been moved again since.
   */
  async relocate(moves: ImageMove[], doc = this.docPath()): Promise<void> {
    if (!doc || !moves.length) return
    const { addresses, files } = await window.cinnabar.addressesAfter(doc, this.addresses(), moves)
    await this.follow(files, doc, addresses)
  }

  /** Whether the document shows files that `gather` would look at. Where that is not known, it may be asked. */
  get canGather(): boolean {
    const docPath = this.docPath()
    if (!docPath || this.editor.source) return true
    const own = this.folders().slice(0, 2)
    return !own.length || shownFiles(this.editor.view.state.doc, this.editor.inlineOptions()).some((src) => { const path = this.file(src)?.toLowerCase(); return path !== undefined && !own.some((d) => path.startsWith(d + '\\')) })
  }

  /** Before a save: brings files from the folder of older versions into that of the document. Resolves as `arrange` does. */
  async gather(): Promise<(() => Promise<void>) | null> {
    const docPath = this.docPath()
    if (!docPath || this.editor.composing) return null
    const refs = this.editor.imageRefs().flatMap((r) => { const path = this.file(r.src); return path ? [{ ...r, path }] : [] })
    /** How often each file is shown or linked to. Counted once: with hundreds of pictures, asking for every pair took half a second. */
    const times = new Map<string, number>()
    for (const r of refs) times.set(r.path.toLowerCase(), (times.get(r.path.toLowerCase()) ?? 0) + 1)
    const mentions = mentionCounter(this.editor.getText())
    // Only what is shown here belongs to the document: a link leads to something of its own, mostly another document.
    // One that is also named in code or in words is still looked for where it was.
    const items = refs.filter((r) => r.kind !== 'link').map((r) => ({ src: r.src, fixed: mentions(basename(r.path)) !== times.get(r.path.toLowerCase()) }))
    const { moves, message } = await window.cinnabar.gatherImages({ docPath, copyTo: this.copyTo, items })
    if (message || moves.length) toast(message ?? tr(`${moves.length} 个文件已放进本文档的文件夹`, `${moves.length} files are in the folder of the document now`))
    if (!moves.length) return null
    await this.relocate(moves)
    return async () => {
      await window.cinnabar.ungatherImages(docPath)
      await this.relocate(moves.map((m) => ({ from: m.to, to: m.from })))
    }
  }

  /** Points the text to the new names of renamed files, as they are seen from `doc`. In `addresses` is how to write them where the author has a way of their own. */
  private async follow(moves: ImageMove[], doc = this.docPath(), addresses: Record<string, string> = {}): Promise<void> {
    const versions = this.editor.imageVersions
    const list = moves.map((m) => ({ key: this.file(m.from)!.toLowerCase(), to: m.to, path: this.file(m.to.replace(/^<(.*)>$/, '$1'))! }))
    // The user is waiting for the save, and until it is done the file on disk names pictures that are gone: no longer than needed.
    const inView = this.inView()
    const seen = new Set(moves.filter((m) => inView.has(this.editor.src(m.from))).map((m) => this.file(m.from)!.toLowerCase()))
    const own = list.map((m) => this.managed.get(m.key))
    for (const m of list) this.managed.delete(m.key)
    list.forEach((m, i) => { if (own[i]) this.managed.set(m.path.toLowerCase(), { original: own[i].original, src: m.to.replace(/^<(.*)>$/, '$1') }) })
    const shownAs = moves.map((m) => this.editor.src(m.from))
    for (const k of new Set(list.flatMap((m) => [m.key, m.path.toLowerCase()]))) versions.set(k, (versions.get(k) ?? 0) + 1)
    const stays = this.keep(moves.map((m, i) => [shownAs[i], this.editor.src(m.to.replace(/^<(.*)>$/, '$1'))]))
    // The others are loaded in advance, so that they change over without the page jumping. Only those in view have to be ready for painting, which takes far longer.
    const held: HTMLImageElement[] = []
    const ready = Promise.all(list.filter((m, i) => !stays[i] && !/\.(?:vcd|ila)$/i.test(m.path)).sort((a, b) => Number(seen.has(b.key)) - Number(seen.has(a.key))).slice(0, 40).map((m) => {
      const img = new Image()
      held.push(img)
      const loaded = new Promise((r) => { img.onload = img.onerror = r })
      img.src = this.editor.src(m.to.replace(/^<(.*)>$/, '$1'))
      return seen.has(m.key) ? img.decode().catch(() => {}) : loaded
    }))
    await Promise.race([ready, new Promise((r) => setTimeout(r, 400))])
    const then = (src: string) => localFile(src, { ...this.editor.paths(), docPath: doc })?.toLowerCase() ?? ''
    const files = new Map(moves.map((m) => [then(m.from), m.to]))
    this.editor.addresses.rename({ addresses, files, doc })
    this.editor.setAddresses((r) => addresses[addressKey(r.written, r.around)] ?? files.get(then(r.src)), true, (address, around) => addresses[addressKey(address, around)])
    // Until the page has taken them over, the browser may forget pictures nobody holds.
    setTimeout(() => { held.length = 0 }, 1000)
  }

  /**
   * Files have another name or place now, given by the addresses they were and are loaded from. A picture that the page shows is
   * the same one there, so its element stays as it is: making all of them anew reads and decodes every file once more, and
   * throwing the old ones away stops the page, half a second for 700 MB. What is known about how they look goes along as well.
   * Returns which of them stay.
   */
  private keep(pairs: [from: string, to: string][]): boolean[] {
    const arrived = this.loaded()
    return pairs.map(([from, to]) => {
      sameGround(from, to)
      const at = [this.editor.shownAs(from), from].map((url) => arrived.get(url))
      const stays = at.includes(true) && !at.includes(false)
      if (stays) this.editor.samePicture(from, to)
      return stays
    })
  }

  /**
   * Files of the document were moved, given by their paths. Said as soon as it is known, the pictures stay whichever comes
   * first: the new path of the document, by which all its addresses lead elsewhere, or its new text.
   */
  same(moves: ImageMove[]): void {
    const paths = this.editor.paths()
    this.keep(moves.map((m) => [fileUrl(m.from, paths), fileUrl(m.to, paths)]))
  }

  /** For each address that pictures on the page were loaded from, whether they have all arrived. */
  private loaded(): Map<string, boolean> {
    const found = new Map<string, boolean>()
    for (const img of this.editor.view.dom.querySelectorAll<HTMLImageElement>('.md-image > img')) {
      const src = img.getAttribute('src') ?? ''
      found.set(src, (found.get(src) ?? true) && hasArrived(img))
    }
    return found
  }

  /** Addresses of the pictures in the window, as they are loaded. */
  private inView(): Set<string> {
    const { dom } = this.editor.view
    const { top, bottom } = dom.parentElement!.getBoundingClientRect()
    // By way of their blocks: asking a picture out of view where it is would lay it out.
    const blocks = [...dom.children].filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > top && r.top < bottom })
    return new Set(blocks.flatMap((x) => [...x.querySelectorAll('.md-image img')].map((img) => img.getAttribute('src')!)))
  }

  async pick(): Promise<void> { await this.insertPaths(await window.cinnabar.pickImages()) }

  /** Reads the image under the caret without changing it. */
  current(): Img | null {
    let found: Img | null = null
    editImage(this.editor, (x) => { found = x; return null })(this.editor.view.state)
    return found
  }

  /** The image under the caret on screen, and the width that 100 % of the text is there. */
  private shown(): { el: HTMLElement; img: HTMLImageElement; room: number; inCell: boolean } | null {
    const { source, view } = this.editor
    const { $from } = view.state.selection
    if (source || !hasInline($from.parent)) return null
    const hit = imageAt(treeAt(view.state, $from.parent, this.editor), $from.parentOffset)
    const block = hit && view.nodeDOM($from.before()) as HTMLElement | null
    const el = block && [...block.querySelectorAll<HTMLElement>('.md-image')].find((x) => view.posAtDOM(x, 0) - $from.start() === hit.to)
    if (!el) return null
    const inCell = $from.parent.type === n.cell_text
    const holder = inCell ? view.dom : block
    const style = getComputedStyle(holder)
    return { el, img: el.querySelector('img')!, room: holder.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), inCell }
  }

  /** How wide the image under the caret is, in percent of the text. */
  shownWidth(): number | null {
    const x = this.shown()
    const width = x?.img.getBoundingClientRect().width
    return x && width && x.room > 0 ? Math.max(1, Math.min(100, Math.round(100 * width / x.room))) : null
  }

  /** Takes back what `preview` changed on screen. */
  private unpreview: (() => void) | null = null
  endPreview(): void { this.unpreview?.(); this.unpreview = null }

  /** Shows the image in another width while a slider moves. The text stays as it is until `resize`. */
  preview(percent: number): void {
    const x = this.shown()
    if (!x) return
    if (!this.unpreview) {
      const [outer, own, height] = [x.el.style.cssText, x.img.style.cssText, x.img.getAttribute('height')]
      this.unpreview = () => { x.el.style.cssText = outer; x.img.style.cssText = own; if (height !== null) x.img.setAttribute('height', height) }
    }
    for (const { style } of [x.el, x.img]) for (const k of ['zoom', 'min-width', 'max-width', 'min-height', 'max-height']) style.removeProperty(k)
    x.img.style.height = 'auto'
    x.img.removeAttribute('height')
    if (x.inCell) { x.img.style.width = `${Math.round(x.room * percent / 100)}px`; return }
    x.el.style.width = `${percent}%`
    x.img.style.width = '100%'
  }

  /** Gives the image a width in percent of the text, or its own size again with 0. A cell is as wide as what is in it, so there it takes pixels. Steps made with the keys are `joined` for undoing. */
  resize(percent: number, joined = false): void {
    this.endPreview()
    const x = this.shown()
    const { $from } = this.editor.view.state.selection
    const width = !percent ? null : x?.inCell ? String(Math.max(1, Math.round(x.room * percent / 100))) : `${percent}%`
    const centred = $from.depth > 1 && $from.node(-1).type === n.aligned
    this.editor.run(editImage(this.editor, (img) => {
      if (width === null && !img.html) return img.raw
      const next = { ...img, html: true, raw: sized(img, width), alt: img.html ? img.alt : '' }
      return isPlain(next) && !centred ? asMarkdown(next) : next.raw
    }), joined)
  }

  /** What is said about the picture under the caret, and nothing if that is only the name of its file. */
  words(): { href: string; text: string } | null {
    const img = this.current()
    if (!img) return null
    const text = wordsOf(img)
    return { href: img.href, text: isName(text, img.href) ? '' : text }
  }
  /** Says something else about it, if it is still that picture. */
  describe(href: string, text: string): void {
    if (this.current()?.href === href) this.editor.run(editImage(this.editor, (img) => withAlt(img, text)))
  }

  /** Whether the picture under the caret is printed on the paper, see editor/paper.ts. Null if there is nothing to choose. */
  onPaper(): boolean | null {
    const img = this.settings().picturesOnPaper ? this.current() : null
    if (!img) return null
    return img.html && saysHow(rawAttrs(img.raw).style) ? false : knownGround(this.editor.src(img.href)) ? true : null
  }
  /** One that is left out says so in its tag, in a way that every browser understands. */
  toggleOnPaper(): void {
    const on = this.onPaper()
    if (on === null) return
    this.editor.run(editImage(this.editor, (img) => {
      const next = { ...img, html: true, raw: withStyle(asHtml(img), { 'mix-blend-mode': on ? 'normal' : null }) }
      return isPlain(next) ? asMarkdown(next) : next.raw
    }))
  }

  toggleSyntax(): void {
    this.editor.run(editImage(this.editor, (x) => (x.html ? asMarkdown(x) : asHtml(x))))
  }

  private setHref(href: string) {
    return editImage(this.editor, (x) => (x.html ? withAttrs(x.raw, { src: href.replace(/^<(.*)>$/, '$1') }) : `![${x.alt}](${href}${titled(x.title)})`))
  }

  async fileOp(op: 'copyTo' | 'moveTo' | 'delete' | 'reveal'): Promise<void> {
    const img = this.current()
    if (!img) { toast(tr('请先选中一张图片', 'Select an image first')); return }
    const path = this.file(img.href)
    if (op === 'delete' && await window.cinnabar.confirm(tr('删除图片文件？', 'Delete the image file?'), [path ?? img.href, ...path ? await this.usedBy(path) : []].join('\n\n'), [tr('删除', 'Delete'), tr('取消', 'Cancel')]) !== 0) return
    const r = await window.cinnabar.imageFileOp(op, img.href, path, this.docPath())
    if (!r.ok) { if (r.message) toast(r.message); return }
    if (op === 'delete') this.editor.run(editImage(this.editor, () => ''))
    else if (op === 'moveTo' && path && r.path) {
      // Somebody has given it this name, so it is not for us to give it another one with the next save.
      this.managed.delete(path.toLowerCase())
      // It may stand in several places, and undoing must not lead to where it is no more.
      if (!r.followed) await (this.docPath() ? this.relocate([{ from: path, to: r.path }]) : this.follow([{ from: img.href, to: r.src! }]))
      this.around.moved(path, r.path)
    } else if (r.src) this.editor.run(this.setHref(r.src))
  }
  /** Who else shows a picture, in words. */
  private async usedBy(path: string): Promise<string[]> {
    const here = this.editor.imageRefs().filter((r) => isPicture(r) && samePath(this.file(r.src), path)).length - 1
    const folder = this.around.folder()
    const others = folder ? (await window.cinnabar.leadingTo(path, folder)).filter((x) => !samePath(x, this.docPath())).map(basename) : []
    const names = others.slice(0, 5).join(tr('、', ', ')) + (others.length > 5 ? tr(' 等', ' and others') : '')
    return [
      here > 0 ? tr(`本文里还有 ${here} 处显示这张图。`, `It is shown ${here > 1 ? `in ${here} other places` : 'once more'} in this document.`) : '',
      others.length ? tr(`另有 ${others.length} 篇文档用到它：${names}。`, `${others.length} other document${others.length > 1 ? 's use' : ' uses'} it: ${names}.`) : ''
    ].filter(Boolean)
  }

  private async rewriteAll(convert: (href: string) => Promise<string | null>): Promise<void> {
    const map = new Map<string, string | null>()
    for (const r of this.editor.imageRefs()) if (isPicture(r) && !map.has(r.src)) map.set(r.src, await convert(r.src))
    const count = this.editor.setAddresses((r) => (isPicture(r) ? map.get(r.src) : null), false)
    toast(tr(`已更新 ${count} 张图片`, `${count} images updated`))
  }

  async copyAll(): Promise<void> {
    const dir = await window.cinnabar.chooseFolder()
    if (!dir) return
    await this.rewriteAll(async (href) => {
      const r = await window.cinnabar.importImage({ source: this.file(href) ?? href, docPath: this.docPath(), copyTo: dir })
      return r.ok ? r.src! : null
    })
  }
  async clean(): Promise<void> {
    const docPath = this.docPath()
    if (!docPath) { toast(tr('请先保存文档', 'Save the document first')); return }
    const { removed, message } = await window.cinnabar.cleanImages({ docPath, copyTo: this.copyTo, text: this.editor.getText() })
    for (const p of removed) this.managed.delete(p.toLowerCase())
    if (message) toast(message)
  }

  async uploadAll(): Promise<void> {
    await this.rewriteAll(async (href) => {
      const path = this.file(href)
      if (!path) return null
      const r = await window.cinnabar.importImage({ source: path, docPath: this.docPath(), copyTo: '@upload' })
      if (!r.ok && r.message) toast(r.message)
      return r.ok ? r.src! : null
    })
  }
}

const altOf = (path: string) => stem(path).replace(/[[\]]/g, '')
