import { IMAGE_FOLDER, OLD_FOLDER } from './image-names'
import type { Settings } from './types'

export const defaultSettings: Settings = {
  language: 'auto',
  onLaunch: 'lastFolder',
  checkUpdates: true,
  updateSource: 'auto',
  autoSave: false,
  keepHistory: true,
  linksOnMove: 'ask',
  numberAllMath: false,
  marginNotes: true,
  picturesOnPaper: true,
  pictureCaptions: true,
  colorMode: 'system',
  theme: 'sujian',
  darkTheme: 'night',
  windowStyle: 'unified',
  fontSize: 16,
  textWidth: 0,
  zoom: 1,
  showStatusBar: true,
  sidebarVisible: false,
  toolboxShown: true,
  toolboxOpen: true,
  sidebarMode: 'files',
  fileView: 'tree',
  fileSort: 'natural',
  fileSortDesc: false,
  groupByFolder: true,
  collapsibleOutline: true,
  readingSpeed: 382,
  indentSize: 4,
  autoPairBrackets: true,
  autoPairMarkdown: true,
  spellcheck: false,
  spellLanguage: 'en-US',
  copyMarkdownAsPlainText: true,
  copyWholeLine: false,
  defaultLineEnding: 'crlf',
  typewriterAlwaysCenter: true,
  imageInsertAction: 'copyToFolder',
  imageFolder: IMAGE_FOLDER,
  imageNaming: 'chapter',
  imageActionForLocal: true,
  imageActionForRemote: false,
  imagePreferRelative: true,
  imageDotSlash: false,
  imageEscapeUrl: true,
  imageUploadCommand: '',
  inlineMath: true,
  subscript: false,
  superscript: false,
  highlight: true,
  mermaid: true,
  wavedrom: true,
  flowcharts: true,
  alerts: true,
  emojiAutocomplete: true,
  headingStyle: 'atx',
  bulletMarker: '-',
  orderedDelimiter: '.',
  codeLineNumbers: false,
  codeWrap: true,
  pandocPath: '',
  wordTemplate: '',
  pdfPageSize: 'A4',
  pdfMargin: 15,
  pdfHeaderFooter: false,
  exportTheme: '',
  sealText: '',
  imageExportWidth: 900
}

/** Limits of the numbers, and the values of settings that are a choice. */
const RANGES: Partial<Record<keyof Settings, [number, number]>> = { zoom: [0.5, 3], fontSize: [10, 32], textWidth: [0, 100], indentSize: [1, 8], imageExportWidth: [400, 2000], pdfMargin: [0, 50] }
const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  colorMode: ['light', 'dark', 'system'], imageNaming: ['chapter', 'number', 'original'], windowStyle: ['unified', 'classic'], linksOnMove: ['ask', 'always', 'never'], updateSource: ['auto', 'official', 'mirror'], language: ['auto', 'zh', 'en'],
  imageInsertAction: ['none', 'copyToFolder', 'copyToAssets', 'copyToNamedAssets', 'upload']
}

/** Drops unknown keys and values that make no sense, so a hand-edited settings file cannot break startup. */
export function sanitizeSettings(raw: unknown): Settings {
  const out: Record<string, unknown> = { ...defaultSettings }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const key = k as keyof Settings
      if (!(k in defaultSettings) || typeof v !== typeof out[k] || (CHOICES[key] && !CHOICES[key].includes(v as string)) || Number.isNaN(v)) continue
      const range = RANGES[key]
      out[k] = range ? Math.min(range[1], Math.max(range[0], v as number)) : v
    }
  }
  return out as unknown as Settings
}

/** Written into the settings file, so that files of older versions can be told apart. */
export const SETTINGS_VERSION = 6

/**
 * Brings the settings file of an older version up to date. The file holds every setting, chosen or not,
 * so old defaults would otherwise hide the new ones for good.
 */
export function migrateSettings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const out = { ...raw } as Record<string, unknown>
  const version = 'version' in out ? Number(out.version) : 1
  if (version < 3 && out.onLaunch === 'new') delete out.onLaunch
  // Up to 0.9.1 there was one switch for all diagrams.
  if (version < 4 && out.diagrams === false) Object.assign(out, { mermaid: false, wavedrom: false, flowcharts: false })
  if (version < 5 && out.imageFolder === OLD_FOLDER) delete out.imageFolder
  // Folded up, the toolbox could be a strip or be gone, by a setting of its own.
  if (version < 6 && out.toolboxVisible === false) { if (out.toolboxStrip === false) out.toolboxShown = false; else out.toolboxOpen = false }
  if (version >= 2) return out
  if ('separateDarkTheme' in out) {
    const dark = ['night', 'dengxia', 'ciqing', 'beita'].includes(String(out.theme))
    out.colorMode = out.separateDarkTheme ? 'system' : dark ? 'dark' : 'light'
    if (dark && !out.separateDarkTheme) { out.darkTheme = out.theme; delete out.theme }
  }
  if ('imageFolder' in out && (out.imageInsertAction === 'none' || out.imageInsertAction === 'copyToAssets')) { delete out.imageInsertAction; delete out.imageFolder }
  return out
}
