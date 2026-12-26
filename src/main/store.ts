import { app, nativeTheme } from 'electron'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Settings } from '../shared/types'
import { defaultSettings, migrateSettings, sanitizeSettings, SETTINGS_VERSION } from '../shared/settings'
import { setLocale } from '../shared/i18n'
import { defaultKeys } from '../shared/keys'

export interface AppState {
  recentFiles: string[]
  recentFolders: string[]
  closedFiles: string[]
  lastFile: string | null
  /** Folder a window showed last, which may only be where some file lies. */
  lastFolder: string | null
  /** Folder the user opened as such. */
  openedFolder: string | null
  /** Other computers whose images may be loaded, because the user inserted one from there. */
  trustedServers: string[]
  /** The windows that were open when the app ended for an update: their files, and the one in view. */
  reopen: { files: string[]; shown: string | null }[]
  bounds: { x?: number; y?: number; width: number; height: number; maximized?: boolean }
  /** The app is new here, and has not asked yet which AI programs should learn to write for it. */
  offerSkill: boolean
  /** The skill of which somebody has been told that it did not replace what they had changed. */
  skillTold: string | null
}

export const userDir = (...p: string[]) => join(app.getPath('userData'), ...p)

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

/** Replaces a file in one step: when the power fails, the old one is there or the new one, but never half of it. */
function replaceFile(path: string, text: string): void {
  try {
    writeFileSync(path + '.new', text, { flush: true })
    renameSync(path + '.new', path)
  } catch {
    // Read-only, or the disk is full. What was chosen holds until the app ends.
    try { writeFileSync(path, text) } catch (e) { console.error(e) }
  }
}

export let settings: Settings = { ...defaultSettings }
export let state: AppState = {
  recentFiles: [], recentFolders: [], closedFiles: [], lastFile: null, lastFolder: null, openedFolder: null, trustedServers: [], reopen: [], bounds: { width: 1000, height: 720 }, offerSkill: false, skillTold: null
}
/** Keeps what has the right form: the app must start whatever the file holds. */
function sanitizeState(raw: Record<string, unknown>): AppState {
  const out: Record<string, unknown> = { ...state }
  for (const [k, v] of Object.entries(state)) {
    const x = raw[k]
    // Up to 0.7.1 it was one file for each window.
    if (k === 'reopen') out[k] = (Array.isArray(x) ? x : []).map((w) => (typeof w === 'string' ? { files: [w], shown: w } : { files: (Array.isArray(w?.files) ? w.files : []).filter((p: unknown) => typeof p === 'string'), shown: typeof w?.shown === 'string' ? w.shown : null }))
    else if (Array.isArray(v)) { if (Array.isArray(x)) out[k] = x.filter((i) => typeof i === 'string') } else if (k === 'bounds') {
      const b = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
      const n = (key: string) => (Number.isFinite(b[key]) ? Math.round(b[key] as number) : undefined)
      out.bounds = { x: n('x'), y: n('y'), width: Math.max(400, n('width') ?? 1000), height: Math.max(300, n('height') ?? 720), maximized: b.maximized === true }
    } else if (typeof v === 'boolean') out[k] = x === true
    else out[k] = typeof x === 'string' ? x : null
  }
  return out as unknown as AppState
}
let keyOverrides: Record<string, string> = {}
/** Shortcuts in effect. A key the user gave to one command is taken from the command that had it. */
export function shortcuts(): Record<string, string> {
  const taken = new Set(Object.values(keyOverrides).map((k) => String(k).toLowerCase()))
  const kept = Object.entries(defaultKeys).filter(([id, k]) => !(id in keyOverrides) && !taken.has(k.toLowerCase()))
  return { ...Object.fromEntries(kept), ...keyOverrides }
}

export const locale = (): 'zh' | 'en' =>
  settings.language === 'auto' ? (app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en') : settings.language

/** Up to version 0.4 the app was called Mojian. What that left is copied once, and stays where it is as well. */
function adoptOldProfile(): void {
  const old = join(dirname(app.getPath('userData')), 'Mojian')
  if (!existsSync(old) || existsSync(userDir('settings.json')) || existsSync(userDir('state.json'))) return
  for (const name of ['settings.json', 'state.json', 'conf.user.json', 'themes', 'drafts', 'Custom Dictionary.txt']) {
    try { if (existsSync(join(old, name))) cpSync(join(old, name), userDir(name), { recursive: true }) } catch { /* the rest is still worth having */ }
  }
}

export function loadStore(): void {
  adoptOldProfile()
  mkdirSync(userDir('themes'), { recursive: true })
  settings = sanitizeSettings(migrateSettings(readJson(userDir('settings.json'))))
  nativeTheme.themeSource = settings.colorMode
  const raw = readJson(userDir('state.json'))
  if (raw && typeof raw === 'object') state = sanitizeState(raw as Record<string, unknown>)
  else if (!existsSync(userDir('settings.json'))) state.offerSkill = true
  const conf = readJson(userDir('conf.user.json')) as { keyBinding?: unknown } | null
  if (conf?.keyBinding && typeof conf.keyBinding === 'object') keyOverrides = Object.fromEntries(Object.entries(conf.keyBinding).filter(([, k]) => typeof k === 'string'))
  setLocale(locale())
}

export function patchSettings(patch: Partial<Settings>): Settings {
  settings = sanitizeSettings({ ...settings, ...patch })
  setLocale(locale())
  replaceFile(userDir('settings.json'), JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2))
  return settings
}

let stateTimer: NodeJS.Timeout | undefined
let written = ''
export function saveState(patch: Partial<AppState> = {}): void {
  clearTimeout(stateTimer)
  stateTimer = undefined
  Object.assign(state, patch)
  const text = JSON.stringify(state, null, 2)
  // Every save of a document comes by here, mostly with nothing new.
  if (text === written) return
  replaceFile(userDir('state.json'), text)
  written = text
}
/** For what is noted on the way to showing something: waiting for the disk would hold that up. */
function saveStateSoon(patch: Partial<AppState>): void {
  Object.assign(state, patch)
  stateTimer ??= setTimeout(saveState, 1000)
}
export const flushState = (): void => { if (stateTimer) saveState() }

const bump = (list: string[], item: string, max = 20) => [item, ...list.filter((x) => x.toLowerCase() !== item.toLowerCase())].slice(0, max)

export function rememberFile(path: string): void {
  saveStateSoon({ recentFiles: bump(state.recentFiles, path), lastFile: path })
  if (!process.env.CINNABAR_E2E) app.addRecentDocument(path)
}
export function rememberFolder(path: string): void {
  saveStateSoon({ recentFolders: bump(state.recentFolders, path, 10), lastFolder: path })
}
export function rememberClosed(path: string): void {
  saveState({ closedFiles: bump(state.closedFiles, path) })
}

export const isDark = () => (settings.colorMode === 'system' ? nativeTheme.shouldUseDarkColors : settings.colorMode === 'dark')
export const activeTheme = () => (isDark() ? settings.darkTheme : settings.theme)

/** Creates conf.user.json with a commented-by-example body the first time it is opened. */
export function ensureConfFile(): string {
  const path = userDir('conf.user.json')
  if (!existsSync(path)) writeFileSync(path, JSON.stringify({ keyBinding: { highlight: 'Ctrl+Shift+H' } }, null, 2))
  return path
}
