import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SKILL, skillFiles, Skills, toolsIn } from '../../src/main/skill'

let home: string
let binned: string[]
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'cinnabar-skill-')); binned = [] })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const FILES = { 'SKILL.md': 'one\n', 'references/syntax.md': 'two\n', 'scripts/check.mjs': 'three\n' }
const make = (files: Record<string, string> = FILES, version = '1.0.0') =>
  new Skills(home, version, async (p) => { binned.push(p); rmSync(p, { recursive: true }) }, {}, async () => files)
const at = (...p: string[]) => join(home, '.claude/skills', SKILL, ...p)
const states = async (s: Skills) => Object.fromEntries((await s.places()).filter((p) => p.state !== 'none').map((p) => [p.id, p.state]))
const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

describe('the skill for other programs', () => {
  it('goes where it is wanted, and away again', async () => {
    mkdirSync(join(home, '.claude/skills/other'), { recursive: true })
    mkdirSync(join(home, '.codex'))
    const s = make()
    expect((await s.places()).filter((p) => p.found).map((p) => p.id)).toEqual(['claude', 'codex'])
    expect(await s.anybody()).toBe(true)
    expect(await s.set(['claude', 'codex', 'dsh'])).toEqual([])
    expect(await states(s)).toEqual({ claude: 'current', codex: 'current', dsh: 'current' })
    expect(readFileSync(at('scripts/check.mjs'), 'utf8')).toBe('three\n')
    expect(existsSync(join(home, '.agents/skills', SKILL, 'SKILL.md'))).toBe(true)
    expect(await s.set(['codex'])).toEqual([])
    expect(await states(s)).toEqual({ codex: 'current' })
    expect(existsSync(at())).toBe(false)
    expect(existsSync(join(home, '.claude/skills/other'))).toBe(true)
    expect(binned).toEqual([])
  })
  it('stays where programs share a folder, as long as one of them wants it', async () => {
    mkdirSync(join(home, '.agents/skills'), { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(join(home, '.agents/skills'), join(home, '.claude/skills'), 'junction')
    const s = make()
    expect(await s.set(['claude'])).toEqual([])
    expect(readFileSync(at('SKILL.md'), 'utf8')).toBe('one\n')
    expect(await s.set(['codex'])).toEqual([])
    expect(readFileSync(at('SKILL.md'), 'utf8')).toBe('one\n')
    expect(await s.set([])).toEqual([])
    expect(existsSync(at())).toBe(false)
  })
  it('knows the programs whose folders others read', () => {
    const tools = toolsIn('H')
    const ids = new Set(tools.map((t) => t.id))
    expect(ids.size).toBe(tools.length)
    expect(tools.flatMap((t) => t.reads).filter((id) => !ids.has(id))).toEqual([])
  })
  it('comes along with an update, with files that are gone and new ones', async () => {
    await make().set(['claude'])
    const next = make({ 'SKILL.md': 'one, better\n', 'scripts/check.mjs': 'three\n', 'scripts/more.mjs': 'four\n' }, '1.1.0')
    expect(await states(next)).toEqual({ claude: 'old' })
    // The last time broke off after the first file.
    writeFileSync(at('SKILL.md'), 'one, better\n')
    expect(await states(next)).toEqual({ claude: 'old' })
    await next.refresh()
    expect(await states(next)).toEqual({ claude: 'current' })
    expect(existsSync(at('references/syntax.md'))).toBe(false)
    // An older copy of the app that is started later leaves it alone.
    await make().refresh()
    expect(readFileSync(at('SKILL.md'), 'utf8')).toBe('one, better\n')
  })
  it('is not put where nobody asked for it', async () => {
    mkdirSync(join(home, '.claude/skills'), { recursive: true })
    await make().refresh()
    expect(await states(make())).toEqual({})
    // Put there by hand, and other than ours: not known to be ours.
    write(at('SKILL.md'), 'by hand\n')
    await make().refresh()
    expect(readFileSync(at('SKILL.md'), 'utf8')).toBe('by hand\n')
  })
  it('stays as somebody has changed it, and goes to the recycle bin then', async () => {
    await make().set(['claude'])
    writeFileSync(at('SKILL.md'), 'my own rules\n')
    const next = make({ ...FILES, 'references/syntax.md': 'new\n' }, '2.0.0')
    expect(await states(next)).toEqual({ claude: 'changed' })
    await next.refresh()
    await next.set(['claude'])
    expect([readFileSync(at('SKILL.md'), 'utf8'), readFileSync(at('references/syntax.md'), 'utf8')]).toEqual(['my own rules\n', 'two\n'])
    await next.set([])
    expect(binned).toEqual([at()])
  })
  it('replaces what somebody has changed only when asked to, and says where there is a later one', async () => {
    const newer = async (s: Skills) => (await s.places()).filter((p) => p.newer).map((p) => p.id)
    await make().set(['claude', 'codex', 'dsh'])
    writeFileSync(at('SKILL.md'), 'my own rules\n')
    // Changed, but there is nothing later than what was changed.
    expect([await newer(make()), (await make().refresh()).behind]).toEqual([[], []])
    const next = make({ ...FILES, 'references/layout.md': 'new\n' }, '1.0.0+1')
    expect(await newer(next)).toEqual(['claude'])
    const { behind, mark } = await next.refresh()
    expect(behind).toEqual(['Claude Code'])
    expect(await states(next)).toEqual({ claude: 'changed', codex: 'current', dsh: 'current' })
    // The same skill in a later app is no news; another one is.
    expect((await make({ ...FILES, 'references/layout.md': 'new\n' }, '1.0.0+2').refresh()).mark).toBe(mark)
    expect((await make({ ...FILES, 'references/layout.md': 'newer\n' }, '1.0.0').refresh()).mark).not.toBe(mark)
    // Whoever has the later copy of the app loses nothing to an earlier one.
    await make().refresh()
    expect(await states(next)).toEqual({ claude: 'changed', codex: 'current', dsh: 'current' })
    expect(await next.set(['claude', 'codex', 'dsh'], ['claude'])).toEqual([])
    expect(await states(next)).toEqual({ claude: 'current', codex: 'current', dsh: 'current' })
    expect(binned).toEqual([at()])
    expect(await newer(next)).toEqual([])
  })
  it('knows nothing of a copy that came another way, but can replace it', async () => {
    write(at('SKILL.md'), 'by hand\n')
    const s = make()
    expect((await s.places()).find((p) => p.id === 'claude')).toMatchObject({ state: 'changed', newer: false })
    expect((await s.refresh()).behind).toEqual([])
    await s.set(['claude'], ['claude'])
    expect(await states(s)).toEqual({ claude: 'current' })
    expect(binned).toEqual([at()])
  })
  it('leaves files of others in its folder', async () => {
    await make().set(['claude'])
    write(at('scripts/mine.txt'), 'mine')
    await make().set([])
    expect(existsSync(at('scripts/mine.txt'))).toBe(true)
    expect(existsSync(at('SKILL.md'))).toBe(false)
  })
  it('takes away a link, but not what it leads to', async () => {
    const real = join(home, 'shared')
    for (const [name, text] of Object.entries(FILES)) write(join(real, name), text)
    mkdirSync(join(home, '.claude/skills'), { recursive: true })
    symlinkSync(real, at(), 'junction')
    expect(await states(make())).toEqual({ claude: 'current' })
    await make().set([])
    expect([existsSync(at()), existsSync(join(real, 'SKILL.md'))]).toEqual([false, true])
  })
  it('says what did not work, and goes on with the rest', async () => {
    writeFileSync(join(home, '.claude'), 'a file where the folder should be')
    const failed = await make().set(['claude', 'dsh'])
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatch(/^Claude Code: /)
    expect(await states(make())).toEqual({ dsh: 'current' })
  })
  it('deletes nothing outside, whatever its note says', async () => {
    await make().set(['claude'])
    writeFileSync(join(home, 'victim.txt'), 'x')
    writeFileSync(at('cinnabar.json'), JSON.stringify({ version: '0.1.0', files: { '../../../victim.txt': 'x' } }))
    await make({ 'SKILL.md': 'new\n' }, '2.0.0').set([])
    expect(existsSync(join(home, 'victim.txt'))).toBe(true)
  })
  it('follows the variables by which the programs are moved', () => {
    const dirs = Object.fromEntries(toolsIn('H', { CLAUDE_CONFIG_DIR: 'C', DSH_HOME: 'D', XDG_CONFIG_HOME: 'X' }).map((t) => [t.id, t.dir]))
    expect([dirs.claude, dirs.dsh, dirs.opencode, dirs.codex]).toEqual([join('C', 'skills'), join('D', 'skills'), join('X', 'opencode', 'skills'), join('H', '.agents', 'skills')])
  })
  it('has a name and a description that all of them accept', async () => {
    const files = await skillFiles()
    expect(Object.keys(files)).toEqual(['SKILL.md', 'references/layout.md', 'references/syntax.md', 'scripts/check.mjs'])
    const [, front] = /^---\n([^]*?)\n---\n/.exec(files['SKILL.md'])!
    const value = (k: string) => new RegExp(`^${k}: (.+)$`, 'm').exec(front)?.[1] ?? ''
    expect(value('name')).toBe(SKILL)
    // The limit of the format. A colon with a blank after it would end the value in YAML.
    expect(value('description').length).toBeGreaterThan(50)
    expect(value('description').length).toBeLessThanOrEqual(1024)
    expect(value('description')).not.toMatch(/: |\s#/)
  })
})
