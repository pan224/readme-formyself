/**
 * Updates from the releases on GitHub. The windows show how it stands at the right end of the status bar and in a card
 * above it (`ui/update.ts`). Nothing is downloaded or installed without being asked for. The installer is checked
 * against the SHA-512 in `latest.yml`, which electron-builder writes and which must be uploaded with it.
 */
import { app, shell } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import { isNewer, parseRelease, type Release } from '../shared/release'
import type { UpdateState } from '../shared/types'
import { already, download, freshFetch, type Wanted } from './download'
import { settings, userDir } from './store'
import { allWins, focused } from './windows'

const PAGE = 'https://github.com/pan224/readme-formyself/releases'
const test = process.env.CINNABAR_E2E ? process.env.CINNABAR_UPDATE_FROM : undefined
const HOUR = 3_600_000

/** Whether this copy was put here by the installer; one that was merely unpacked is not replaced by it. */
const installed = !!test || (app.isPackaged && existsSync(join(dirname(app.getPath('exe')), `Uninstall ${app.getName()}.exe`)))

let state: UpdateState = { phase: 'idle', now: app.getVersion(), installed }
export const updateState = (): UpdateState => state

let release: Release | null = null
/** A checked installer, started when the app ends. */
let ready: string | null = null
let stop: AbortController | null = null
/** When GitHub last answered. */
let answered = 0

function set(next: Partial<UpdateState> & Pick<UpdateState, 'phase'>): void {
  state = { now: state.now, installed, version: release?.version, size: release?.size, done: state.done, ...next }
  for (const { win } of allWins()) {
    if (win.isDestroyed()) continue
    win.webContents.send('update', state)
    win.setProgressBar(state.phase === 'downloading' && state.size ? (state.done ?? 0) / state.size : -1)
  }
}
/** Opens the card in the window the user is in. */
const show = () => focused()?.win.webContents.send('cmd', 'updateCard')

/** A folder for each release, so that parts of different files never meet. */
const folder = () => userDir('update')
const folderOf = (r: Release) => join(folder(), `${r.version}-${r.sha512.replace(/\W/g, '').slice(0, 16)}`)
const wanted = (r: Release): Wanted => ({ url: test ? `${test}/${r.file}` : `${PAGE}/download/v${r.version}/${r.file}`, name: r.file, size: r.size, sha512: r.sha512 })

/** The newest release, or null if there is none yet. */
async function latest(): Promise<Release | null> {
  const ask = async () => {
    const r = await freshFetch(`${test ?? `${PAGE}/latest/download`}/latest.yml`, { signal: AbortSignal.timeout(15_000) })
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
    if (!release) { set({ phase: 'current', done: 0 }); return }
    set({ phase: 'available', done: installed ? await already(wanted(release), folderOf(release)) : 0 })
    if (!asked) show()
  } catch (e) {
    set(asked ? { phase: 'failed', failed: 'check', message: (e as Error).message } : { phase: release ? 'available' : 'idle' })
  }
}

/** The command in the Help menu, and a click on the version in the status bar. */
export function checkForUpdate(): void {
  show()
  void look(true)
}

export async function downloadUpdate(): Promise<void> {
  if (!release || !installed || stop || ready) return
  const r = release
  const { signal } = (stop = new AbortController())
  /** Bytes there at some moments of the last seconds, for the speed. */
  let seen: [number, number][] = []
  let told = 0
  const progress = (done: number) => {
    const now = Date.now()
    if (now - told < 250) return
    told = now
    seen = [...seen.filter(([at]) => now - at < 8000), [now, done]]
    const [at, then] = seen[0]
    set({ phase: 'downloading', done, speed: now - at > 900 ? ((done - then) * 1000) / (now - at) : undefined })
  }
  set({ phase: 'downloading' })
  try {
    const mine = folderOf(r)
    for (const f of await readdir(folder()).catch(() => [])) if (join(folder(), f) !== mine) await rm(join(folder(), f), { recursive: true, force: true })
    const damaged = () => new Error(tr('下载的文件不完整或被改动过，已经删除', 'The downloaded file was incomplete or changed, and has been deleted'))
    ready = await download(wanted(r), mine, signal, progress, damaged)
    set({ phase: 'ready', done: r.size })
    show()
  } catch (e) {
    const done = await already(wanted(r), folderOf(r))
    // Paused by the user.
    if (signal.aborted) set({ phase: 'available', done })
    else { set({ phase: 'failed', failed: 'download', done, message: (e as Error).message }); show() }
  } finally { stop = null }
}
export const pauseUpdate = (): void => stop?.abort()

/** Ends the app, which asks about unsaved text first; the installer starts when it has ended. */
export function installUpdate(): void { if (ready) app.quit() }
export const updatePage = (): Promise<void> => shell.openExternal(release ? `${PAGE}/tag/v${release.version}` : PAGE)

export function watchForUpdates(): void {
  app.on('will-quit', () => { if (ready) spawn(ready, ['--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref() })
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
