/**
 * Updates from the releases on GitHub. Nothing is downloaded or installed without being asked for. The installer is
 * checked against the SHA-512 in `latest.yml`, which electron-builder writes and which must be uploaded with it.
 */
import { app, dialog, net, shell, type MessageBoxOptions } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, open, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import { isNewer, parseRelease, type Release } from '../shared/release'
import { saveState, settings, state } from './store'
import { allWins, focused } from './windows'

const PAGE = 'https://github.com/pan224/readme-formyself/releases'
const test = process.env.CINNABAR_E2E ? process.env.CINNABAR_UPDATE_FROM : undefined
const SOURCE = test ?? `${PAGE}/latest/download`
const PREFIX = 'cinnabar-update-'
const DAY = 24 * 3_600_000

/** Whether this copy was put here by the installer; one that was merely unpacked is not replaced by it. */
const installed = () => !!test || (app.isPackaged && existsSync(join(dirname(app.getPath('exe')), `Uninstall ${app.getName()}.exe`)))

let busy = false
/** A checked installer, started when the app ends. */
let ready: { path: string; version: string } | null = null

const box = (o: MessageBoxOptions) => {
  const w = focused()
  return w ? dialog.showMessageBox(w.win, { noLink: true, ...o }) : dialog.showMessageBox({ noLink: true, ...o })
}
const tell = (id: string, arg: unknown) => focused()?.win.webContents.send('cmd', id, arg)

/** The newest release, or null if there is none yet. */
async function latest(): Promise<Release | null> {
  const r = await net.fetch(`${SOURCE}/latest.yml`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const release = parseRelease(await r.text())
  if (!release) throw new Error(tr('发布信息的格式不对', 'The release information is malformed'))
  return release
}

async function download({ version, file, sha512 }: Release): Promise<void> {
  const dir = await mkdtemp(join(app.getPath('temp'), PREFIX))
  const path = join(dir, file)
  const stop = new AbortController()
  // Slow is fine, silence is not.
  let timer = setTimeout(() => stop.abort(), 60_000)
  const progress = (x: number) => { for (const w of allWins()) if (!w.win.isDestroyed()) w.win.setProgressBar(x) }
  const out = await open(path, 'wx')
  try {
    progress(2)
    const r = await net.fetch(`${SOURCE}/${file}`, { cache: 'no-store', signal: stop.signal })
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
    const size = Number(r.headers.get('content-length')) || 0
    const hash = createHash('sha512')
    let done = 0
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer)
      timer = setTimeout(() => stop.abort(), 60_000)
      hash.update(chunk)
      await out.writeFile(chunk)
      done += chunk.length
      if (size) progress(done / size)
    }
    if (hash.digest('base64') !== sha512) throw new Error(tr('下载的文件不完整或被改动过', 'The downloaded file is incomplete or was changed'))
    ready = { path, version }
  } finally {
    clearTimeout(timer)
    progress(-1)
    await out.close()
    if (!ready) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function offerInstall(): Promise<void> {
  const { response } = await box({
    type: 'question', message: tr(`${ready!.version} 已下载好，现在安装吗？`, `${ready!.version} is ready. Install it now?`),
    detail: tr('安装时会关闭 Cinnabar，没有保存的内容会先询问。', 'Cinnabar closes for this and asks about unsaved text first.'),
    buttons: [tr('关闭并安装', 'Close and Install'), tr('退出时再安装', 'Install When I Quit')], defaultId: 0, cancelId: 1
  })
  if (response === 0) app.quit()
}

/** The command in the Help menu: always answers. */
export async function checkForUpdate(): Promise<void> {
  if (busy) return
  busy = true
  try {
    if (ready) { await offerInstall(); return }
    const release = await latest()
    const now = app.getVersion()
    if (!release) { await box({ type: 'info', message: tr('还没有发布过安装包', 'Nothing has been released yet'), detail: tr(`当前版本 ${now}`, `This is ${now}`) }); return }
    if (!isNewer(release.version, now)) { await box({ type: 'info', message: tr('已经是最新版本', 'Cinnabar is up to date'), detail: tr(`当前版本 ${now}`, `This is ${now}`) }); return }
    const message = tr(`有新版本 ${release.version}`, `Version ${release.version} is available`)
    if (!installed()) {
      const { response } = await box({
        type: 'info', message, detail: tr(`当前版本 ${now}。这一份不是用安装包装的，请到下载页获取新版。`, `This is ${now}. This copy was not installed with the installer, so get the new one from the download page.`),
        buttons: [tr('打开下载页', 'Open Download Page'), tr('以后再说', 'Later')], cancelId: 1
      })
      if (response === 0) await shell.openExternal(PAGE)
      return
    }
    const { response } = await box({
      type: 'info', message, detail: tr(`当前版本 ${now}`, `This is ${now}`),
      buttons: [tr('下载并安装', 'Download and Install'), tr('查看更新内容', 'What’s New'), tr('以后再说', 'Later')], cancelId: 2
    })
    if (response === 1) await shell.openExternal(PAGE)
    if (response !== 0) return
    tell('notice', tr(`正在下载 ${release.version}，可以继续编辑。`, `Downloading ${release.version}. You can go on writing.`))
    await download(release)
    await offerInstall()
  } catch (e) {
    const { response } = await box({
      type: 'warning', message: tr('检查更新失败', 'Could not check for updates'), detail: tr('没能从 GitHub 取得更新，请检查网络或代理。', 'GitHub could not be reached or did not answer as expected. Check the network or proxy.') + `\n\n${(e as Error).message}`,
      buttons: [tr('打开下载页', 'Open Download Page'), tr('关闭', 'Close')], defaultId: 1, cancelId: 1
    })
    if (response === 0) await shell.openExternal(PAGE)
  } finally { busy = false }
}

/** Looks once a day and only mentions what it finds: a dialog could take a key press meant for the text. */
async function lookQuietly(): Promise<void> {
  if (!settings.checkUpdates || busy || ready || Math.abs(Date.now() - (Date.parse(state.updateChecked ?? '') || 0)) < DAY) return
  try {
    const release = await latest()
    saveState({ updateChecked: new Date().toISOString() })
    if (release && isNewer(release.version, app.getVersion())) tell('updateFound', release.version)
  } catch { /* offline: next time */ }
}

export function watchForUpdates(): void {
  app.on('will-quit', () => {
    if (ready) spawn(ready.path, ['--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
  })
  if (!installed()) return
  // Installers of earlier updates. One that is still running cannot be removed yet and goes the next time.
  if (!test) {
    const temp = app.getPath('temp')
    void readdir(temp).then((all) => Promise.all(all.filter((f) => f.startsWith(PREFIX)).map((f) => rm(join(temp, f), { recursive: true, force: true })))).catch(() => {})
  }
  setTimeout(() => void lookQuietly(), test ? 500 : 15_000)
  setInterval(() => void lookQuietly(), DAY / 6)
}
