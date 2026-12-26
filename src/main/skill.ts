/**
 * The skill `skills/cinnabar-markdown`, by which other programs learn to write for this editor, in the folders where
 * those look for skills. Only its own files are touched, and what somebody has changed in them is never overwritten.
 */
import { createHash } from 'node:crypto'
import { access, lstat, mkdir, readdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { SkillPlace } from '../shared/types'
import { isLater } from '../shared/release'

export const SKILL = 'cinnabar-markdown'
/** Lies beside the files and says what they were like when they were put there. */
const NOTE = 'cinnabar.json'
interface Note { version: string; files: Record<string, string> }

/** By name in the skill. Read when they are needed: the checker is half a megabyte. */
export async function skillFiles(): Promise<Record<string, string>> {
  const [a, l, b, c] = await Promise.all([import('../../skills/cinnabar-markdown/SKILL.md?raw'), import('../../skills/cinnabar-markdown/references/layout.md?raw'), import('../../skills/cinnabar-markdown/references/syntax.md?raw'), import('../../skills/cinnabar-markdown/scripts/check.mjs?raw')])
  return { 'SKILL.md': a.default, 'references/layout.md': l.default, 'references/syntax.md': b.default, 'scripts/check.mjs': c.default }
}

interface Tool { id: string; name: string; sign: string; dir: string; reads: string[] }
/**
 * The programs, each with the folder that is there if somebody uses it (`sign`), the one for skills of all projects, and
 * the others whose folder it reads as well, all by their own documentation.
 */
export function toolsIn(home: string, env: NodeJS.ProcessEnv = {}): Tool[] {
  const own = (id: string, name: string, folder: string, ...reads: string[]): Tool => ({ id, name, sign: folder, dir: join(folder, 'skills'), reads })
  return [
    own('claude', 'Claude Code', env.CLAUDE_CONFIG_DIR || join(home, '.claude')),
    // Codex has none of its own any more, but the one that several share.
    { id: 'codex', name: 'Codex', sign: env.CODEX_HOME || join(home, '.codex'), dir: join(home, '.agents', 'skills'), reads: [] },
    own('dsh', 'DeepSeek Harness', env.DSH_HOME || join(home, '.dsh'), 'codex'),
    own('cursor', 'Cursor', join(home, '.cursor'), 'codex'),
    own('gemini', 'Gemini CLI', join(home, '.gemini'), 'codex'),
    own('copilot', 'GitHub Copilot', join(home, '.copilot'), 'codex'),
    own('opencode', 'OpenCode', join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode'), 'claude', 'codex'),
    own('qwen', 'Qwen Code', join(home, '.qwen'), 'codex'),
    own('kimi', 'Kimi CLI', join(home, '.kimi'), 'claude'),
    own('codewhale', 'CodeWhale', join(home, '.codewhale'))
  ]
}

const hash = (x: string | Buffer): string => createHash('sha256').update(x).digest('hex')
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false)
async function noteIn(folder: string): Promise<Note | null> {
  try {
    const x = JSON.parse(await readFile(join(folder, NOTE), 'utf8')) as Note
    // Names in it are files to be deleted later.
    return typeof x.version === 'string' && x.files && Object.keys(x.files).every((f) => /^(?:[\w-]+\/)*[\w-]+\.\w+$/.test(f)) ? x : null
  } catch { return null }
}

/** `old`: as this app has put it there, but with other files than it has now. `changed`: somebody has worked on it. */
export async function stateOf(folder: string, files: Record<string, string>): Promise<SkillPlace['state']> {
  if (!await exists(folder)) return 'none'
  const note = await noteIn(folder)
  const names = [...new Set([...Object.keys(files), ...Object.keys(note?.files ?? {})])]
  const there = await Promise.all(names.map((f) => readFile(join(folder, f)).then(hash, () => null)))
  // Nothing of ours, as after somebody has emptied the folder.
  if (there.every((x) => x === null)) return (await readdir(folder)).length ? 'changed' : 'none'
  const now = names.map((f) => (f in files ? hash(files[f]) : null))
  if (there.every((x, i) => x === now[i])) return 'current'
  // Some of the new files may be there already, if the last time was interrupted.
  return note && there.every((x, i) => x === (note.files[names[i]] ?? null) || x === now[i]) ? 'old' : 'changed'
}

const hashes = (files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hash(v)]))
/** Whether what was put there is an earlier one than this app has. Of what came another way nothing is known. */
async function isBehind(folder: string, files: Record<string, string>, version: string): Promise<boolean> {
  const note = await noteIn(folder)
  if (!note || isLater(note.version, version)) return false
  const now = hashes(files)
  return Object.keys({ ...now, ...note.files }).some((f) => now[f] !== note.files[f])
}

async function put(folder: string, files: Record<string, string>, version: string): Promise<void> {
  const before = await noteIn(folder)
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    await writeFile(join(folder, name), text)
  }
  for (const name of Object.keys(before?.files ?? {})) if (!(name in files)) await rm(join(folder, name), { force: true })
  await writeFile(join(folder, NOTE), JSON.stringify({ version, files: hashes(files) } satisfies Note, null, 2))
}

/** What somebody has changed goes to the recycle bin; of the rest only the files that came from here go. */
async function takeAway(folder: string, files: Record<string, string>, trash: (path: string) => Promise<void>): Promise<void> {
  // Other programs keep one copy for all and lead to it: that one belongs to them.
  if ((await lstat(folder)).isSymbolicLink()) { await rm(folder); return }
  if (await stateOf(folder, files) === 'changed') { await trash(folder); return }
  const names = [...new Set([...Object.keys(files), ...Object.keys((await noteIn(folder))?.files ?? {}), NOTE])]
  for (const f of names) await rm(join(folder, f), { force: true })
  // Not if there is something else in them.
  for (const d of [...new Set(names.map((f) => dirname(join(folder, f))))].sort((a, b) => b.length - a.length)) await rmdir(d).catch(() => {})
}

/** Where a folder really is. It may not be there yet. */
const placeOf = async (folder: string): Promise<string> =>
  (await realpath(folder).catch(async () => join(await realpath(dirname(folder)).catch(() => dirname(folder)), basename(folder)))).toLowerCase()

export class Skills {
  constructor(private home: string, private version: string, private trash: (path: string) => Promise<void>, private env: NodeJS.ProcessEnv = {}, private files = skillFiles) {}

  async places(): Promise<SkillPlace[]> {
    const files = await this.files()
    return Promise.all(toolsIn(this.home, this.env).map(async ({ id, name, sign, dir, reads }) => {
      const state = await stateOf(join(dir, SKILL), files).catch(() => 'changed' as const)
      return { id, name, reads, folder: dir.startsWith(this.home) ? '~' + dir.slice(this.home.length) : dir, found: await exists(sign), state, newer: state === 'changed' && await isBehind(join(dir, SKILL), files, this.version) }
    }))
  }

  /** Whether somebody here uses one of the programs. */
  async anybody(): Promise<boolean> { return (await Promise.all(toolsIn(this.home, this.env).map((t) => exists(t.sign)))).some(Boolean) }

  /**
   * Puts it where it is wanted and takes it away everywhere else. What somebody has changed is only replaced where that
   * is asked for, and is in the recycle bin then. Returns what went wrong.
   */
  async set(wanted: string[], replace: string[] = []): Promise<string[]> {
    const files = await this.files()
    const failed: string[] = []
    const tools = toolsIn(this.home, this.env)
    // Several programs can share one folder by links: what one of them wants stays there for all.
    const kept = new Set(await Promise.all(tools.filter((t) => wanted.includes(t.id)).map((t) => placeOf(join(t.dir, SKILL)))))
    for (const { id, name, dir } of tools) {
      const folder = join(dir, SKILL)
      try {
        const state = await stateOf(folder, files)
        if (!wanted.includes(id)) { if (state !== 'none' && !kept.has(await placeOf(folder))) await takeAway(folder, files, this.trash) } else if (state !== 'changed') await put(folder, files, this.version)
        else if (replace.includes(id)) { await takeAway(folder, files, this.trash); await put(folder, files, this.version) }
      } catch (e) { failed.push(`${name}: ${(e as Error).message}`) }
    }
    return failed
  }

  /**
   * After an update of the app: brings along what it has put somewhere, unless a later version did that or somebody has
   * changed it. Those who have are `behind` then, by the names of the programs; `mark` is another one for each new skill.
   */
  async refresh(): Promise<{ behind: string[]; mark: string }> {
    const files = await this.files()
    const behind: string[] = []
    for (const { name, dir } of toolsIn(this.home, this.env)) {
      const folder = join(dir, SKILL)
      if (!await isBehind(folder, files, this.version)) continue
      const state = await stateOf(folder, files)
      if (state === 'old') await put(folder, files, this.version)
      else if (state === 'changed') behind.push(name)
    }
    return { behind, mark: hash(JSON.stringify(hashes(files))).slice(0, 16) }
  }
}
