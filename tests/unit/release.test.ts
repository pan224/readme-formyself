import { UUID } from 'builder-util-runtime'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cleanArg } from '../../src/shared/args'
import { isLater, isNewer, parseRelease, shownVersion } from '../../src/shared/release'

const sum = 'A'.repeat(86) + '=='
const yml = (o = {}) => Object.entries({ version: '0.4.0', path: 'Cinnabar-Setup-0.4.0.exe', sha512: sum, ...o }).map(([k, v]) => `${k}: ${v}`).join('\n') + ('size' in o ? '' : '\n    size: 9')

describe('release information', () => {
  it('is read as electron-builder writes it', () => {
    const text = `version: 0.4.0\nfiles:\n  - url: Cinnabar-Setup-0.4.0.exe\n    sha512: ${'B'.repeat(86)}==\n    size: 116283981\npath: Cinnabar-Setup-0.4.0.exe\nsha512: ${sum}\nreleaseDate: '2026-12-23T02:49:00.000Z'\n`
    expect(parseRelease(text)).toEqual({ version: '0.4.0', file: 'Cinnabar-Setup-0.4.0.exe', sha512: sum, size: 116283981 })
    expect(parseRelease(text.replaceAll('\n', '\r\n'))?.version).toBe('0.4.0')
  })
  it('is refused if anything about it is odd', () => {
    expect(parseRelease(yml())).not.toBeNull()
    for (const o of [{ path: '../x.exe' }, { path: 'a\\b.exe' }, { path: 'C:x.exe' }, { path: 'x.cmd' }, { path: '..exe' }, { version: '1.0' }, { version: '1.0.0 & calc' }, { sha512: 'short' }, { size: 0 }, { size: 9 }]) expect(parseRelease(yml(o)), JSON.stringify(o)).toBeNull()
    expect(parseRelease('<html>Not Found</html>')).toBeNull()
  })
  it('names the program alone, which older versions of the app take no notice of', () => {
    const soft = { softPath: 'Cinnabar-Update-0.4.0.br', softSha512: 'C'.repeat(86) + '==', softSize: 42, softRuntime: 'runtime-0123456789ab' }
    const text = yml().replace('\n    size: 9', '') + '\nfiles:\n    size: 9\n' + Object.entries(soft).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n'
    const all = parseRelease(text)
    expect(all).toEqual({ version: '0.4.0', file: 'Cinnabar-Setup-0.4.0.exe', sha512: sum, size: 9, soft: { file: soft.softPath, sha512: soft.softSha512, size: 42, runtime: soft.softRuntime } })
    // Without one of its parts there is only the installer.
    for (const o of [{ softPath: '../x.br' }, { softPath: 'x.exe' }, { softSha512: 'x' }, { softSize: 0 }, { softRuntime: 'any' }]) {
      const odd = parseRelease(yml() + '\n' + Object.entries({ ...soft, ...o }).map(([k, v]) => `${k}: ${v}`).join('\n'))
      expect(odd?.file, JSON.stringify(o)).toBe('Cinnabar-Setup-0.4.0.exe')
      expect(odd?.soft, JSON.stringify(o)).toBeUndefined()
    }
  })
  it('is compared by number', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.4.0', '0.4.0')).toBe(false)
    expect(isNewer('0.3.9', '0.4.0')).toBe(false)
    // Between two releases the fourth number decides, which no release has.
    expect([['0.9.4+1', '0.9.4'], ['0.9.4+10', '0.9.4+9'], ['0.9.5', '0.9.4+12']].map(([a, b]) => [isLater(a, b), isLater(b, a), isNewer('0.9.4+1', '0.9.4')])).toEqual(Array(3).fill([true, false, false]))
    expect(isLater('0.9.4+1', '0.9.4+1')).toBe(false)
  })
  it('is offered to versions made since the last release, which have a fourth number', () => {
    expect(shownVersion('0.6.0+12')).toBe('0.6.0.12')
    expect(shownVersion('0.6.0')).toBe('0.6.0')
    for (const now of ['0.6.0+12', '0.6.0.12']) {
      expect(isNewer('0.6.1', now)).toBe(true)
      expect(isNewer('0.6.0', now)).toBe(false)
    }
  })
})

describe('putting a new version in place', () => {
  const script = join(import.meta.dirname, '../../resources/swap.cjs')
  const dir = mkdtempSync(join(tmpdir(), 'cinnabar-swap-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  let n = 0
  /** An installation with an old version, and a new one laid ready. */
  const make = (o = {}) => {
    const into = join(dir, `程序 ${n++}`, 'resources')
    const from = join(into, 'new')
    const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }
    for (const f of ['app.asar', 'themes/a.css', 'themes/gone.css', 'elevate.exe']) put(join(into, f), 'old')
    const files = ['themes/a.css', 'themes/b.css', 'app.asar']
    files.forEach((_f, i) => put(join(from, String(i)), `new ${i}`))
    const failed = join(into, '..', 'failed')
    put(join(from, 'job.json'), JSON.stringify({ pid: 0x7ffffff0, into, from, files, version: '9.9.9', failed, register: false, start: null, ...o }))
    const read = (f: string) => (existsSync(join(into, f)) ? readFileSync(join(into, f), 'utf8') : null)
    return { into, from, failed, read, job: join(from, 'job.json') }
  }
  it('replaces the files, takes away themes that are gone, and tidies up', () => {
    const x = make()
    expect(spawnSync(process.execPath, [script, x.job]).status).toBe(0)
    expect([x.read('app.asar'), x.read('themes/a.css'), x.read('themes/b.css'), x.read('themes/gone.css'), x.read('elevate.exe')]).toEqual(['new 2', 'new 0', 'new 1', null, 'old'])
    expect(readdirSync(x.into).sort()).toEqual(['app.asar', 'elevate.exe', 'themes'])
    expect(existsSync(x.failed)).toBe(false)
  })
  it('waits for the app to end, and starts it again', async () => {
    const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 900)'])
    const mark = join(dir, 'started.txt')
    const x = make({ pid: app.pid, start: [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, String(process.env.ELECTRON_RUN_AS_NODE))`] })
    const swap = spawn(process.execPath, [script, x.job], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    await new Promise((r) => setTimeout(r, 400))
    expect(x.read('app.asar')).toBe('old')
    await new Promise((r) => swap.once('exit', r))
    expect(x.read('app.asar')).toBe('new 2')
    await expect.poll(() => existsSync(mark) && readFileSync(mark, 'utf8'), { timeout: 5000 }).toBe('undefined')
  })
  it('leaves a program that works, and a note, if a file cannot be replaced', () => {
    // Without a restart, the app was perhaps only started again at once. That says nothing about the next time.
    for (const start of [[process.execPath, '-e', ''], null]) {
      const x = make({ patience: 400, start })
      // A folder of that name is in the way, like a file that is held.
      rmSync(join(x.into, 'app.asar'))
      mkdirSync(join(x.into, 'app.asar/held'), { recursive: true })
      expect(spawnSync(process.execPath, [script, x.job]).status).toBe(0)
      expect(existsSync(join(x.into, 'app.asar/held'))).toBe(true)
      expect(existsSync(x.failed) && readFileSync(x.failed, 'utf8')).toBe(start && 'x' || false)
      expect(x.read('themes/gone.css')).toBe('old')
    }
  })
  it('knows the entry in the list of apps', () => {
    const id = /^appId: (.+)$/m.exec(readFileSync(join(import.meta.dirname, '../../electron-builder.yml'), 'utf8'))![1].trim()
    expect(readFileSync(script, 'utf8')).toContain(UUID.v5(id, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')))
  })
})

describe('folders on the command line', () => {
  it('include the roots of drives', () => {
    expect(cleanArg('D:"')).toBe('D:\\')
    expect(cleanArg('D:\\a b')).toBe('D:\\a b')
    expect(cleanArg('--flag')).toBe('--flag')
  })
})
