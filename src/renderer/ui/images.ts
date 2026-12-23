/** Image insertion and the image commands of the Format menu. */
import type { Editor } from '../editor/editor'
import { editImage } from '../editor/commands'
import { parseInline } from '../editor/inline'
import { basename, resolveSrc } from '../editor/paths'
import { hasInline } from '../editor/schema'
import { tr } from '../../shared/i18n'
import { toast } from './dom'

export class ImageActions {
  constructor(private editor: Editor, private docPath: () => string | null) {}

  private get copyTo() { return this.editor.frontMatter('typora-copy-images-to') }

  private async import(req: { source?: string; data?: ArrayBuffer; mime?: string }): Promise<string | null> {
    const r = await window.mojian.importImage({ ...req, docPath: this.docPath(), copyTo: this.copyTo, inserted: true })
    if (!r.ok) { toast(r.message ?? tr('插入图片失败', 'Could not insert the image')); return null }
    return r.src!
  }

  async insertPaths(paths: string[], pos?: number): Promise<void> {
    const out: string[] = []
    for (const p of paths) {
      const src = await this.import({ source: p })
      if (src) out.push(`![${/^https?:/.test(p) ? '' : basename(p).replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')}](${src})`)
    }
    if (out.length) this.editor.insertAt(out.join(' '), pos)
  }

  async insertFiles(files: File[], pos?: number): Promise<void> {
    const out: string[] = []
    for (const f of files) {
      // Files copied in Explorer have a path; screenshots only have bytes.
      const path = window.mojian.pathForFile(f)
      const src = await this.import(path ? { source: path } : { data: await f.arrayBuffer(), mime: f.type })
      if (src) out.push(`![${path ? basename(path).replace(/\.[^.]+$/, '').replace(/[[\]]/g, '') : 'image'}](${src})`)
    }
    if (out.length) this.editor.insertAt(out.join(' '), pos)
  }

  async pick(): Promise<void> { await this.insertPaths(await window.mojian.pickImages()) }

  /** Reads the image under the caret without changing it. */
  current(): { href: string; html: boolean } | null {
    let found: { href: string; html: boolean } | null = null
    editImage(this.editor, (x) => { found = { href: x.href, html: x.html }; return null })(this.editor.view.state)
    return found
  }

  zoom(percent: number): void {
    this.editor.run(editImage(this.editor, (x) => percent === 100 && !x.html ? x.raw
      : percent === 100 ? `![${x.alt}](${x.href})`
        : `<img src="${x.href}" alt="${x.alt}" style="zoom:${percent}%;" />`))
  }

  toggleSyntax(): void {
    this.editor.run(editImage(this.editor, (x) => (x.html ? `![${x.alt}](${x.href}${x.title ? ` "${x.title}"` : ''})` : `<img src="${x.href}" alt="${x.alt}"${x.title ? ` title="${x.title}"` : ''} />`)))
  }

  private setHref(href: string) {
    return editImage(this.editor, (x) => (x.html ? x.raw.replace(/\bsrc\s*=\s*(["'])[^"']*\1/i, () => `src="${href}"`) : `![${x.alt}](${href}${x.title ? ` "${x.title}"` : ''})`))
  }

  async fileOp(op: 'copyTo' | 'moveTo' | 'delete' | 'reveal'): Promise<void> {
    const img = this.current()
    if (!img) { toast(tr('请先选中一张图片', 'Select an image first')); return }
    if (op === 'delete' && await window.mojian.confirm(tr('删除图片文件？', 'Delete the image file?'), img.href, [tr('删除', 'Delete'), tr('取消', 'Cancel')]) !== 0) return
    const r = await window.mojian.imageFileOp(op, img.href, this.docPath())
    if (!r.ok) { if (r.message) toast(r.message); return }
    if (op === 'delete') this.editor.run(editImage(this.editor, () => ''))
    else if (r.src) this.editor.run(this.setHref(r.src))
  }

  /** Every image reference in the document, last first so edits do not shift earlier ones. */
  private all(): { from: number; to: number; href: string; text: string }[] {
    const out: { from: number; to: number; href: string; text: string }[] = []
    this.editor.view.state.doc.descendants((node, pos) => {
      if (!hasInline(node)) return !node.isTextblock
      const text = node.textContent
      for (const x of parseInline(text, this.editor.inlineOptions())) if (x.type === 'image') out.push({ from: pos + 1 + x.from, to: pos + 1 + x.to, href: x.href!, text: text.slice(x.from, x.to) })
      return false
    })
    return out.reverse()
  }

  private async rewriteAll(convert: (href: string) => Promise<string | null>): Promise<void> {
    const map = new Map<string, string | null>()
    for (const { href } of this.all()) if (!map.has(href)) map.set(href, await convert(href))
    const tr2 = this.editor.view.state.tr
    let count = 0
    for (const x of this.all()) {
      const next = map.get(x.href)
      if (!next || next === x.href) continue
      tr2.insertText(x.text.replace(/\]\([^)]*?(\s+"[^"]*")?\)$/, (_m, t) => `](${next}${t ?? ''})`), x.from, x.to)
      count++
    }
    if (count) this.editor.view.dispatch(tr2)
    toast(tr(`已更新 ${count} 张图片`, `${count} images updated`))
  }

  private localPath(href: string): string | null {
    const url = resolveSrc(href, this.editor.paths())
    return url.startsWith('mojian://file/') ? decodeURIComponent(url.slice(14)) : null
  }

  async copyAll(): Promise<void> {
    const dir = await window.mojian.chooseFolder()
    if (!dir) return
    await this.rewriteAll(async (href) => {
      const r = await window.mojian.importImage({ source: this.localPath(href) ?? href, docPath: this.docPath(), copyTo: dir })
      return r.ok ? r.src! : null
    })
  }
  async uploadAll(): Promise<void> {
    await this.rewriteAll(async (href) => {
      const path = this.localPath(href)
      if (!path) return null
      const r = await window.mojian.importImage({ source: path, docPath: this.docPath(), copyTo: '@upload' })
      if (!r.ok && r.message) toast(r.message)
      return r.ok ? r.src! : null
    })
  }
}
