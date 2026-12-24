/**
 * Updates from the releases on GitHub. The windows show how it stands at the right end of the status bar and in a card
 * above it (`ui/update.ts`). Nothing is downloaded or installed without being asked for. What is downloaded is checked
 * against the SHA-512 in `latest.yml`, which electron-builder writes and which must be uploaded with it.
 *
 * Mostly only the program changes, the files in `resources`, and not Electron around it. Then these alone are
 * downloaded and laid ready, and `resources/swap.cjs` puts them in place when the app has ended. The installer is for
 * everything else: another Electron, a folder that only administrators may write to, or two failures of the above.
 */
import { app, session, shell } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { brotliDecompress } from 'node:zlib'
import { tr } from '../shared/i18n'
import { isNewer, type Package, parseRelease, shownVersion, type Release } from '../shared/release'
import type { UpdateState } from '../shared/types'
import { already, DamagedFile, download, type Fetch, NoSource, type Progress, type Source, type Wanted } from './download'
import { saveState, settings, userDir } from './store'
import { allWins, focused, mayAllClose, tell, type Win } from './windows'

declare const __RUNTIME__: string

const PAGE = 'https://github.com/pan224/readme-formyself/releases'
const test = process.env.CINNABAR_E2E ? process.env.CINNABAR_UPDATE_FROM : undefined
const HOUR = 3_600_000
/**
 * Services of others that pass on files from GitHub, put before an address there. They only ever get to send the
 * installer: what the newest version is and its checksum come from GitHub itself. Ones that are gone do no harm.
 */
const MIRRORS = test ? (process.env.CINNABAR_UPDATE_MIRRORS ?? '').split(' ').filter(Boolean) : ['https://gh-proxy.com/', 'https://ghproxy.net/', 'https://ghproxy.imciel.com/', 'https://github.ednovas.xyz/', 'https://fastgit.cc/']

/** Whether this copy was put here by the installer; one that was merely unpacked is not replaced by it. */
const installed = !!test || (app.isPackaged && existsSync(join(dirname(app.getPath('exe')), `Uninstall ${app.getName()}.exe`)))

let state: UpdateState = { phase: 'idle', now: shownVersion(app.getVersion()), installed }
export const updateState = (): UpdateState => state

/** The folder with the program, where an update puts the new one. Tests name one of their own. */
const into = test ? process.env.CINNABAR_UPDATE_INTO : process.resourcesPath

let release: Release | null = null
/** Whether the program alone is enough. */
let soft = false
/** What happens when the app has ended: a checked installer is started, or files laid ready are put in place. */
let ready: { installer: string } | { files: string[]; at: string; from: string } | null = null
/** The windows that were there when the user chose to install now; the app comes back with their files. */
let restart: Win[] | null = null
let stop: AbortController | null = null
/** The user has chosen other sources while a download was running. */
let anew = false
/** When GitHub last answered. */
let answered = 0

function set(next: Partial<UpdateState> & Pick<UpdateState, 'phase'>): void {
  state = { now: state.now, installed, soft, version: release?.version, size: release ? packageOf(release).size : undefined, done: state.done, ...next }
  for (const { win } of allWins()) {
    if (win.isDestroyed()) continue
    win.webContents.send('update', state)
    win.setProgressBar(state.phase === 'downloading' && state.size ? (state.done ?? 0) / state.size : -1)
  }
}
/** Opens the card in the window the user is in. */
const show = () => tell(focused(), 'cmd', 'updateCard')

/** A folder for each release, so that parts of different files never meet. */
const folder = () => userDir('update')
const packageOf = (r: Release): Package => (soft ? r.soft! : r)
const folderOf = (r: Release) => join(folder(), `${r.version}-${packageOf(r).sha512.replace(/\W/g, '').slice(0, 16)}`)
const wanted = (r: Release): Wanted => { const { file, size, sha512 } = packageOf(r); return { name: file, size, sha512 } }
/** Grows by a byte each time the program could not be put in place. */
const failures = (r: Release) => join(folder(), `${r.version}-failed`)

async function softFits(r: Release): Promise<boolean> {
  if (!installed || !into || r.soft?.runtime !== __RUNTIME__) return false
  if (((await stat(failures(r)).catch(() => null))?.size ?? 0) >= 2) return false
  const probe = join(into, `probe-${process.pid}`)
  try { await writeFile(probe, ''); await rm(probe); return true } catch { return false }
}

/**
 * Lays the new program beside the old one. The files have numbers for names: to Electron, a path with `.asar` in it is
 * an archive. The folder is a new one each time, because the one of an app that has just ended may still be in use.
 */
async function layReady(file: string): Promise<{ files: string[]; at: string; from: string }> {
  const all = await promisify(brotliDecompress)(await readFile(file))
  let at = 4 + all.readUInt32LE(0)
  const list = JSON.parse(all.toString('utf8', 4, at)) as { path: string; size: number }[]
  if (list.some((f) => !/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(f.path)) || list.at(-1)?.path !== 'app.asar') throw new DamagedFile()
  for (const f of await readdir(into!)) {
    const old = /^new(?:-|$)/.test(f) && await stat(join(into!, f)).catch(() => null)
    if (old && Date.now() - old.mtimeMs > 10 * 60_000) await rm(join(into!, f), { recursive: true, force: true }).catch(() => {})
  }
  const beside = join(into!, `new-${process.pid}-${Date.now().toString(36)}`)
  await mkdir(beside)
  for (const [i, { size }] of list.entries()) { await writeFile(join(beside, String(i)), all.subarray(at, at + size), { flush: true }); at += size }
  if (at !== all.length) throw new DamagedFile()
  return { files: list.map((f) => f.path), at: beside, from: file }
}
function sourcesOf(r: Release): Source[] {
  const { file } = packageOf(r)
  const url = test ? `${test}/${file}` : `${PAGE}/download/v${r.version}/${file}`
  return [...(settings.updateSource === 'mirror' ? [] : [{ url, official: true }]), ...(settings.updateSource === 'official' ? [] : MIRRORS.map((m) => ({ url: m + url, official: false })))]
}

let sessions = 0
/**
 * Over a connection of its own. Within one session Chromium would send everything over a single connection, and after
 * that has died without a word, every further try as well.
 */
const freshFetch: Fetch = (url, init) => session.fromPartition(`update-${sessions++}`, { cache: false }).fetch(url, { cache: 'no-store', ...init })

/** The newest release, or null if there is none yet. */
async function latest(): Promise<Release | null> {
  const ask = async () => {
    const r = await freshFetch(`${test ?? `${PAGE}/latest/download`}/latest.yml`, { signal: AbortSignal.timeout(15_000), headers: {} })
    return { status: r.status, ok: r.ok, text: await r.text() }
  }
  // A second try often gets through where the first connection was dead.
  const r = await ask().catch(ask)
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const found = parseRelease(r.text)
  if (!found) throw new Error(tr('发布信息的格式不对', 'The release information is malformed'))
  return found
}

/** Asks GitHub. Unless the user wanted to know, a failure is not worth mentioning. */
async function look(asked: boolean): Promise<void> {
  if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'ready') return
  set({ phase: 'checking' })
  try {
    const found = await latest()
    answered = Date.now()
    release = found && isNewer(found.version, state.now) ? found : null
    soft = !!release && await softFits(release)
    if (!release) { set({ phase: 'current', done: 0 }); return }
    set({ phase: 'available', done: installed ? await already(wanted(release), folderOf(release)) : 0 })
    // Downloaded before, but the app ended without installing it.
    if (state.done === packageOf(release).size) void downloadUpdate()
    else if (!asked) show()
  } catch (e) {
    set(asked ? { phase: 'failed', failed: 'check', message: (e as Error).message } : { phase: release ? 'available' : 'idle' })
  }
}

/** The command in the Help menu, and a click on the version in the status bar. */
export function checkForUpdate(): void {
  show()
  void look(true)
}

function reason(e: Error): string {
  if (e instanceof DamagedFile) return tr('下载的文件不完整或被改动过，已经删除', 'The downloaded file was incomplete or changed, and has been deleted')
  if (settings.updateSource === 'mirror') return tr('镜像源都连不上，可以在偏好设置里换成自动或官方线路', 'No mirror could be reached. Automatic or GitHub can be chosen in the preferences') + (e instanceof NoSource ? '' : ` (${e.message})`)
  return e.message
}

export async function downloadUpdate(): Promise<void> {
  if (!release || !installed || stop || ready) return
  const r = release
  const { signal } = (stop = new AbortController())
  /** Bytes there at some moments of the last seconds, for the speed. */
  let seen: [number, number][] = []
  let told = 0
  const progress = ({ done, official, mirrors }: Progress) => {
    const now = Date.now()
    if (now - told < 250) return
    told = now
    seen = [...seen.filter(([at]) => now - at < 8000), [now, done]]
    const [at, then] = seen[0]
    set({ phase: 'downloading', done, speed: now - at > 900 ? Math.max(0, ((done - then) * 1000) / (now - at)) : undefined, official, mirrors })
  }
  set({ phase: 'downloading' })
  try {
    const mine = folderOf(r)
    for (const f of await readdir(folder()).catch(() => [])) if (join(folder(), f) !== mine && !f.endsWith('-failed')) await rm(join(folder(), f), { recursive: true, force: true })
    const file = await download(wanted(r), mine, sourcesOf(r), freshFetch, signal, progress)
    ready = soft ? await layReady(file) : { installer: file }
    set({ phase: 'ready', done: packageOf(r).size })
    show()
  } catch (e) {
    const done = await already(wanted(r), folderOf(r))
    // Paused by the user.
    if (signal.aborted) { if (!anew) set({ phase: 'available', done }) }
    else { set({ phase: 'failed', failed: 'download', done, message: reason(e as Error) }); show() }
  } finally { stop = null }
  if (anew) { anew = false; void downloadUpdate() }
}
export const pauseUpdate = (): void => { anew = false; stop?.abort() }
/** Goes on from the sources that are chosen now. */
export const changeUpdateSource = (): void => { if (stop) { anew = true; stop.abort() } }

/** Ends the app, which asks about unsaved text first, and brings it back in the new version. */
export async function installUpdate(): Promise<void> {
  if (!ready || restart) return
  const front = focused()
  restart = allWins().sort((a, b) => Number(a === front) - Number(b === front))
  try { if (!laid()) ready = await layReady((ready as { from: string }).from) } catch (e) {
    restart = ready = null
    set({ phase: 'failed', failed: 'download', done: 0, message: reason(e as Error) })
    return
  }
  if (await mayAllClose()) app.quit()
  else restart = null
}
/** Somebody may have cleared away what was laid ready. */
const laid = (): boolean => !ready || !('files' in ready) || existsSync(join(ready.at, String(ready.files.length - 1)))
/** Somebody wants to go on writing after all. The update waits until the app ends the next time. */
export const closeCancelled = (): void => { restart = null }

function finish(): void {
  if (!ready || !release) return
  if (restart) saveState({ reopen: restart.map((w) => ({ files: [...w.docs.values()].flatMap((d) => d.path ?? []), shown: w.docs.get(w.shown)?.path ?? null })).filter((w) => w.files.length) })
  // It is downloaded still, and the next start finds it. Whoever wanted a restart gets one.
  if (!laid()) { if (restart) app.relaunch({ args: [...(app.isPackaged ? [] : [app.getAppPath()]), '--updated'] }); return }
  const how = { detached: true, stdio: 'ignore', windowsHide: true } as const
  if ('installer' in ready) { spawn(ready.installer, ['--updated', ...(restart ? ['--force-run'] : [])], how).unref(); return }
  const job = join(ready.at, 'job.json')
  writeFileSync(job, JSON.stringify({
    pid: process.pid, into, from: ready.at, files: ready.files, version: release.version, failed: failures(release), register: !test,
    start: restart && [process.execPath, ...(app.isPackaged ? [] : [app.getAppPath()]), '--updated']
  }))
  const script = app.isPackaged ? join(process.resourcesPath, 'swap.cjs') : join(app.getAppPath(), 'resources/swap.cjs')
  spawn(process.execPath, [script, job], { ...how, cwd: dirname(process.execPath), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).unref()
}
export const updatePage = (): Promise<void> => shell.openExternal(release ? `${PAGE}/tag/v${release.version}` : PAGE)

export function watchForUpdates(): void {
  app.on('will-quit', finish)
  if (!installed) return
  // Installers of updates that are done. One that is still running cannot be removed yet and goes the next time.
  const clear = (dir: string, old: (name: string) => boolean) => void readdir(dir).then((all) => Promise.all(all.filter(old).map((f) => rm(join(dir, f), { recursive: true, force: true })))).catch(() => {})
  clear(folder(), (f) => !isNewer(f, state.now))
  // Where versions up to 0.5.3 put them.
  if (!test) clear(app.getPath('temp'), (f) => f.startsWith('cinnabar-update-'))
  // At every start, then once a day; without an answer again after an hour.
  const quietly = () => { if (settings.checkUpdates && Date.now() - answered > 23 * HOUR) void look(false) }
  setTimeout(quietly, test ? 500 : 2500)
  setInterval(quietly, HOUR)
}
