/** Asks the disk what `editor/loose-ends.ts` cannot know, and remembers the answers for the document in view. */
import type { Editor } from '../editor/editor'
import { keyOf, type Address, type Lost } from '../editor/loose-ends'
import { localFile } from '../editor/paths'
import type { Issue } from '../editor/proof'

export class LooseEnds {
  private known = new Map<string, Lost>()
  private asked: string | null = null
  private old = false

  /** `answered`: there is more to say than before. */
  constructor(private editor: Editor, private path: () => string | null, private answered: () => void) {}

  /** Files may have come and gone since they were asked for. What was known counts until there is an answer. */
  forget(): void { this.old = true }
  /** By what is known now. The rest is asked for. */
  list(): Issue[] {
    if (!this.editor.canProof) return []
    void this.ask().then((more) => { if (more) this.answered() })
    return this.editor.looseEnds(this.known)
  }
  /** With every file looked for anew. */
  async all(): Promise<Issue[]> {
    this.forget()
    if (!this.editor.canProof) return []
    await this.ask()
    return this.editor.canProof ? this.editor.looseEnds(this.known) : []
  }

  /** Whether the answers are other ones than before. */
  private async ask(): Promise<boolean> {
    const path = this.path()
    if (path !== this.asked) { this.known = new Map(); this.asked = path }
    const { known, old } = this
    this.old = false
    const want = this.editor.filesIn().filter((x) => old || !known.has(keyOf(x.as, x.address)))
    if (!want.length) return false
    // Not to be asked for again meanwhile.
    for (const x of want) if (!known.has(keyOf(x.as, x.address))) known.set(keyOf(x.as, x.address), null)
    const paths = this.editor.paths()
    /** Links know nothing of the folder that a document names for its pictures. */
    const fileOf = ({ as, address }: Address) => (path || /^(?:file:|[a-z]:|\\\\)/i.test(address) ? localFile(address, as === 'picture' ? paths : { docPath: path, rootUrl: null }) : null)
    const [docs, files] = [want.filter((x) => x.as === 'doc' && path), want.filter((x) => x.as !== 'doc' && fileOf(x))]
    const [leads, there] = await Promise.all([docs.length ? window.cinnabar.linkTargets(path!, docs.map((x) => x.address)) : [], files.length ? window.cinnabar.filesThere(files.map((x) => fileOf(x)!)) : []])
    let news = false
    const put = (x: Address, now: Lost) => { news ||= known.get(keyOf(x.as, x.address)) !== now; known.set(keyOf(x.as, x.address), now) }
    docs.forEach((x, i) => put(x, leads[i]?.there === false ? 'file' : leads[i]?.partLost ? 'part' : null))
    files.forEach((x, i) => put(x, there[i] === false ? 'file' : null))
    return news
  }
}
