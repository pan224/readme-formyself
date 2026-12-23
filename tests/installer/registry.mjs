/**
 * What the installer writes to the registry, and that uninstalling takes back exactly that: `node tests/installer/registry.mjs`.
 * Works below HKCU\Software\CinnabarTest only. Needs the NSIS that electron-builder has downloaded (after `npm run dist`).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const cache = join(process.env.LOCALAPPDATA, 'electron-builder/Cache')
const makensis = existsSync(cache) && globSync('**/makensis.exe', { cwd: cache }).sort().at(-1)
if (!makensis) { console.log('  FAIL  installer › NSIS not found: run "npm run dist" first'); process.exit(1) }

const KEY = 'HKCU\\Software\\CinnabarTest'
const reg = (...args) => spawnSync('reg', args, { encoding: 'buffer', windowsHide: true })
const dir = mkdtempSync(join(tmpdir(), 'cinnabar-installer-'))
const exe = join(dir, 'registry.exe')
/** The key as `path|name` to value. */
function read() {
  const file = join(dir, 'out.reg')
  if (reg('export', KEY, file, '/y').status) return {}
  const text = spawnSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Content -Encoding Unicode -Raw '${file}'`], { encoding: 'utf8', windowsHide: true }).stdout
  const out = {}
  let path = ''
  for (const line of text.split(/\r?\n/)) {
    const k = /^\[HKEY_CURRENT_USER\\Software\\CinnabarTest\\?(.*)\]$/.exec(line)
    if (k) { path = k[1]; continue }
    const v = /^(@|"(?:[^"\\]|\\.)*")=(.*)$/.exec(line)
    if (v) out[`${path}|${v[1] === '@' ? '' : v[1].slice(1, -1)}`] = v[2].startsWith('"') ? v[2].slice(1, -1).replace(/\\(.)/g, '$1') : v[2]
  }
  return out
}
const run = (mode, lang = '2052') => assert.equal(spawnSync(exe, [], { env: { ...process.env, CINNABAR_MODE: mode, CINNABAR_LANG: lang } }).status, 0)
const set = (path, name, value) => reg('add', `${KEY}\\${path}`, ...(name ? ['/v', name] : ['/ve']), '/d', value, '/f')

let failed = 0
const step = (label, fn) => { try { reg('delete', KEY, '/f'); fn(); console.log(`  ok    installer › ${label}`) } catch (e) { failed++; console.log(`  FAIL  installer › ${label}\n        ${e.message}`) } }
try {
  const made = spawnSync(join(cache, makensis), ['-INPUTCHARSET', 'UTF8', '-V2', `-DROOT=${root}`, `-DOUT=${exe}`, '-DCINNABAR_ROOT=Software\\CinnabarTest', join(root, 'tests/installer/registry.nsi')], { encoding: 'utf8', windowsHide: true })
  assert.equal(made.status, 0, made.stdout + made.stderr)

  step('files and folders can be opened with the app', () => {
    run('add')
    const r = read()
    const open = '"C:\\Apps\\Cinnabar\\Cinnabar.exe" "%1"'
    for (const ext of ['md', 'markdown', 'mdown', 'mkd', 'mdx', 'rmd', 'qmd']) {
      assert.ok(`Classes\\.${ext}\\OpenWithProgids|Cinnabar.Markdown` in r, ext)
      assert.equal(r[`Cinnabar\\Capabilities\\FileAssociations|.${ext}`], 'Cinnabar.Markdown')
    }
    assert.ok('Classes\\.txt\\OpenWithProgids|Cinnabar.Text' in r)
    assert.equal(r['Classes\\Cinnabar.Markdown|'], 'Markdown 文档')
    assert.equal(r['Classes\\Cinnabar.Markdown\\shell\\open\\command|'], open)
    assert.equal(r['Classes\\Applications\\Cinnabar.exe\\shell\\open\\command|'], open)
    for (const where of ['Directory', 'Directory\\Background']) {
      assert.equal(r[`Classes\\${where}\\shell\\Cinnabar|`], '通过 Cinnabar 打开')
      assert.equal(r[`Classes\\${where}\\shell\\Cinnabar\\command|`], '"C:\\Apps\\Cinnabar\\Cinnabar.exe" "%V"')
    }
    assert.equal(r['RegisteredApplications|Cinnabar'], 'Software\\CinnabarTest\\Cinnabar\\Capabilities')
    // Nobody had these types; .txt is never taken.
    assert.equal(r['Classes\\.md|'], 'Cinnabar.Markdown')
    assert.equal(r['Classes\\.txt|'], undefined)
    run('add', '1033')
    assert.equal(read()['Classes\\Directory\\shell\\Cinnabar|'], 'Open with Cinnabar')
  })
  step('another program keeps its files, before and after', () => {
    set('Classes\\.md', '', 'Other.md')
    set('Classes\\.md\\OpenWithProgids', 'Other.md', '')
    set('Classes\\Directory\\shell\\Other', '', 'Other')
    set('RegisteredApplications', 'Other', 'x')
    const before = read()
    run('add')
    assert.equal(read()['Classes\\.md|'], 'Other.md')
    run('remove')
    assert.deepEqual(read(), before)
  })
  step('uninstalling leaves no value behind', () => {
    run('add')
    run('remove')
    assert.deepEqual(read(), {})
  })
} finally {
  reg('delete', KEY, '/f')
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = failed ? 1 : 0
