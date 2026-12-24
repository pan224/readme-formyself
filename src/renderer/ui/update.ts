/** The version at the right end of the status bar, and the card above it that leads through an update. */
import type { UpdateState } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h, icon } from './dom'

const MB = 1024 * 1024
const inMB = (bytes: number): string => { const n = bytes / MB; return n < 10 ? n.toFixed(1) : String(Math.round(n)) }

/** The time a download still takes, in words. */
export function timeLeft(seconds: number): string {
  const m = Math.round(seconds / 60)
  if (seconds < 50) return tr('不到 1 分钟', 'less than a minute')
  if (m < 90) return tr(`大约还要 ${Math.max(1, m)} 分钟`, `about ${Math.max(1, m)} min left`)
  return tr(`大约还要 ${Math.round(m / 60)} 小时`, `about ${Math.round(m / 60)} h left`)
}

const percent = (s: UpdateState): number => (s.size ? Math.min(100, Math.floor(((s.done ?? 0) / s.size) * 100)) : 0)

export class UpdateView {
  /** Belongs into the status bar. */
  readonly button = h('button', { className: 'status-item status-update', onclick: () => this.toggle() })
  private card = h('section', { id: 'update-card', hidden: true, role: 'status', ariaLabel: tr('软件更新', 'Update') })
  private phase = ''
  private newsTimer = 0
  /** "Up to date" is said for a moment only. */
  private news = false

  constructor(private state: UpdateState, private leave: () => void) {
    document.body.append(this.card)
    this.card.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); this.hide() } })
    this.draw()
  }

  set(state: UpdateState): void {
    if (state.phase === 'current') {
      this.news = true
      clearTimeout(this.newsTimer)
      this.newsTimer = window.setTimeout(() => { this.news = false; this.draw() }, 6000)
    }
    this.state = state
    this.draw()
  }

  show(): void { this.card.hidden = false; this.draw() }
  private hide(): void {
    const inside = this.card.contains(document.activeElement)
    this.card.hidden = true
    if (inside) this.leave()
  }
  private toggle(): void {
    if (!this.card.hidden) { this.hide(); return }
    const { phase, failed } = this.state
    // There is nothing to show yet, so a click asks.
    if (phase === 'idle' || phase === 'current' || (phase === 'failed' && failed === 'check')) window.cinnabar.mainCommand('checkUpdate')
    this.show()
  }

  private draw(): void {
    const s = this.state
    const same = this.phase === s.phase + s.failed
    this.phase = s.phase + s.failed
    this.drawButton(s)
    if (this.card.hidden) { this.card.replaceChildren(); return }
    // While numbers run, only they change: buttons keep the focus and can be clicked.
    if (same && s.phase === 'downloading' && this.card.childElementCount) { this.drawProgress(s); return }
    const again = this.card.contains(document.activeElement)
    this.card.replaceChildren(...this.content(s))
    this.drawProgress(s)
    if (again) this.card.querySelector('button')?.focus()
  }

  private drawButton(s: UpdateState): void {
    const { button } = this
    const label: Record<UpdateState['phase'], string> = {
      idle: `v${s.now}`,
      checking: tr('正在检查更新…', 'Checking for updates…'),
      current: this.news ? tr(`v${s.now} 已是最新`, `v${s.now} is up to date`) : `v${s.now}`,
      available: tr(`v${s.now} 可更新到 ${s.version}`, `v${s.now}, ${s.version} is available`),
      downloading: tr(`正在下载 ${percent(s)}%`, `Downloading ${percent(s)}%`),
      ready: s.soft ? tr(`重启后更新到 ${s.version}`, `Restart to get ${s.version}`) : tr(`${s.version} 可以安装了`, `${s.version} is ready to install`),
      failed: s.failed === 'download' ? tr('下载中断', 'Download interrupted') : tr('没能检查更新', 'Could not check for updates')
    }
    button.classList.toggle('on', ['available', 'downloading', 'ready'].includes(s.phase))
    button.title = tr(`当前版本 ${s.now}`, `This is ${s.now}`) + (s.phase === 'idle' || s.phase === 'current' ? tr('，点击检查更新', '. Click to check for updates') : '')
    const text = button.querySelector('.status-update-text') ?? h('span', { className: 'status-update-text' })
    if (text.textContent !== label[s.phase]) text.textContent = label[s.phase]
    const mark = s.phase === 'checking' ? h('span', { className: 'md-spinner' }) : s.phase === 'downloading' ? (button.querySelector('.md-bar') ?? this.bar()) : null
    if (mark?.classList.contains('md-bar')) this.fill(mark as HTMLElement, s)
    if (button.firstElementChild !== (mark ?? text) || (mark && !mark.isConnected)) button.replaceChildren(...(mark ? [mark, text] : [text]))
  }

  private bar(): HTMLElement { return h('span', { className: 'md-bar', role: 'progressbar', ariaLabel: tr('下载进度', 'Download') }, h('span')) }
  private fill(bar: HTMLElement, s: UpdateState): void {
    bar.ariaValueNow = String(percent(s))
    ;(bar.firstElementChild as HTMLElement).style.width = `${s.size ? ((s.done ?? 0) / s.size) * 100 : 0}%`
  }

  private drawProgress(s: UpdateState): void {
    const bar = this.card.querySelector<HTMLElement>('.md-bar')
    if (!bar) return
    this.fill(bar, s)
    const [size, time] = this.card.querySelectorAll('.update-numbers span')
    size.textContent = `${inMB(s.done ?? 0)} / ${inMB(s.size ?? 0)} MB`
    const { speed } = s
    time.textContent = s.phase !== 'downloading' ? '' : speed ? `${(speed / MB).toFixed(speed < MB ? 2 : 1)} MB/s${tr('，', ', ')}${timeLeft(((s.size ?? 0) - (s.done ?? 0)) / speed)}` : tr('正在连接…', 'Connecting…')
    const { official = 0, mirrors = 0 } = s
    const from = [official && tr(`官方线路 ${official}`, `${official} to GitHub`), mirrors && tr(`镜像 ${mirrors}`, `${mirrors} to mirrors`)].filter(Boolean).join(tr('，', ', '))
    this.card.querySelector('.update-lines')!.textContent = s.phase === 'downloading' && from ? tr(`${official + mirrors} 个线程：${from}`, `${official + mirrors} connections: ${from}`) : s.phase === 'downloading' ? '\u00a0' : ''
  }

  private content(s: UpdateState): HTMLElement[] {
    const run = (id: string) => () => window.cinnabar.mainCommand(id)
    const button = (label: string, onclick: () => void, main = false) => h('button', { type: 'button', className: main ? 'primary' : '', onclick }, label)
    const later = (label: string) => button(label, () => this.hide())
    const page = button(tr('更新内容', 'What’s new'), run('updatePage'))
    const text = (t: string) => h('p', null, t)
    const progress = () => [this.bar(), h('div', { className: 'update-numbers' }, h('span'), h('span')), h('p', { className: 'update-why update-lines' })]
    const frame = (title: string, ...rest: HTMLElement[]) => [
      h('header', null, h('h3', null, title), h('button', { type: 'button', className: 'update-close', title: tr('关闭', 'Close'), onclick: () => this.hide() }, icon('close'))), ...rest]
    const buttons = (...all: HTMLElement[]) => h('div', { className: 'update-buttons' }, ...all)
    const now = tr(`当前版本 ${s.now}`, `This is ${s.now}`)
    const begun = !!s.done && !!s.size && s.done < s.size
    switch (s.phase) {
      case 'idle': case 'current': return frame(tr('已经是最新版本', 'Cinnabar is up to date'), text(now))
      case 'checking': return frame(tr('正在检查更新…', 'Checking for updates…'), text(now))
      case 'available':
        if (!s.installed) return frame(tr(`有新版本 ${s.version}`, `Version ${s.version} is available`), text(now + tr('。这一份不是用安装包装的，请到下载页获取新版。', '. This copy was not installed with the installer, so get the new one from the download page.')), buttons(later(tr('以后再说', 'Later')), button(tr('打开下载页', 'Open download page'), run('updatePage'), true)))
        return frame(tr(`有新版本 ${s.version}`, `Version ${s.version} is available`), text(now + (s.soft ? tr(`，只需下载 ${inMB(s.size!)} MB`, `. Only ${inMB(s.size!)} MB to download`) : tr(`，安装包 ${inMB(s.size!)} MB`, `. The installer has ${inMB(s.size!)} MB`))), ...(begun ? progress() : []),
          buttons(page, later(tr('以后再说', 'Later')), button(begun ? tr('继续下载', 'Resume') : tr('下载', 'Download'), run('updateDownload'), true)))
      case 'downloading': return frame(tr(`正在下载 ${s.version}`, `Downloading ${s.version}`), ...progress(), buttons(page, button(tr('暂停', 'Pause'), run('updatePause')), later(tr('收起', 'Hide'))))
      case 'ready':
        if (s.soft) return frame(tr(`${s.version} 已下载好`, `${s.version} is ready`), text(tr('重启一下就好，打开的文档会重新打开，没有保存的内容会先询问。现在不重启，下次打开时就是新版。', 'It takes a restart, which brings back the files you have open and asks about unsaved text first. Otherwise you get it the next time you start Cinnabar.')),
          buttons(page, later(tr('以后再说', 'Later')), button(tr('现在重启', 'Restart now'), run('updateInstall'), true)))
        return frame(tr(`${s.version} 已下载好`, `${s.version} is ready`), text(tr('安装时会关闭 Cinnabar，没有保存的内容会先询问，装好后自动打开。现在不装，退出时会自动安装。', 'Cinnabar closes for this, asks about unsaved text first and opens again afterwards. Otherwise it is installed when you quit.')),
        buttons(page, later(tr('退出时安装', 'When I quit')), button(tr('现在安装', 'Install now'), run('updateInstall'), true)))
      case 'failed':
        if (s.failed === 'download') return frame(tr('下载没有完成', 'The download did not finish'), text(begun ? tr('已经下载的部分留着，可以接着下。', 'What has arrived is kept, so it can go on from there.') : ''), h('p', { className: 'update-why' }, s.message ?? ''), ...(begun ? progress() : []),
          buttons(button(tr('打开下载页', 'Open download page'), run('updatePage')), button(begun ? tr('继续下载', 'Resume') : tr('重新下载', 'Try again'), run('updateDownload'), true)))
        return frame(tr('没能检查更新', 'Could not check for updates'), text(tr('没有连上 GitHub，请检查网络或代理。', 'GitHub could not be reached. Check the network or proxy.')), h('p', { className: 'update-why' }, s.message ?? ''),
          buttons(button(tr('打开下载页', 'Open download page'), run('updatePage')), button(tr('再试一次', 'Try again'), run('checkUpdate'), true)))
    }
  }
}
