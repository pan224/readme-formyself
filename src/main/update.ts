/**
 * Updates from the releases on GitHub. The windows show how it stands at the right end of the status bar and in a card
 * above it (`ui/update.ts`). Nothing is downloaded or installed without being asked for. The installer is checked
 * against the SHA-512 in `latest.yml`, which electron-builder writes and which must be uploaded with it.
 */
import { app, session, shell } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import { isNewer, parseRelease, shownVersion, type Release } from '../shared/release'
import type { UpdateState } from '../shared/types'
import { already, DamagedFile, download, type Fetch, NoSource, type Progress, type Source, type Wanted } from './download'
import { settings, userDir } from './store'
import { allWins, focused } from './windows'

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

let release: Release | null = null
/** A checked installer, started when the app ends. */
let ready: string | null = null
let stop: AbortController | null = null
/** The user has chosen other sources while a download was running. */
let anew = false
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
const wanted = (r: Release): Wanted => ({ name: r.file, size: r.size, sha512: r.sha512 })
function sourcesOf(r: Release): Source[] {
  const url = test ? `${test}/${r.file}` : `${PAGE}/download/v${r.version}/${r.file}`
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
    if (!release) { set({ phase: 'current', done: 0 }); return }
    set({ phase: 'available', done: installed ? await already(wanted(release), folderOf(release)) : 0 })
    // Downloaded before, but the app ended without installing it.
    if (state.done === release.size) void downloadUpdate()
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
    for (const f of await readdir(folder()).catch(() => [])) if (join(folder(), f) !== mine) await rm(join(folder(), f), { recursive: true, force: true })
    ready = await download(wanted(r), mine, sourcesOf(r), freshFetch, signal, progress)
    set({ phase: 'ready', done: r.size })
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
