import type { Settings } from './types'

export const defaultSettings: Settings = {
  language: 'auto',
  onLaunch: 'new',
  autoSave: false,
  theme: 'sujian',
  darkTheme: 'night',
  separateDarkTheme: false,
  windowStyle: 'unified',
  fontSize: 16,
  zoom: 1,
  showStatusBar: true,
  sidebarVisible: false,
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
  imageInsertAction: 'none',
  imageFolder: './assets',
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
  diagrams: true,
  alerts: true,
  emojiAutocomplete: true,
  headingStyle: 'atx',
  bulletMarker: '-',
  orderedDelimiter: '.',
  codeLineNumbers: false,
  codeWrap: true,
  pandocPath: '',
  pdfPageSize: 'A4',
  pdfMargin: 15,
  pdfHeaderFooter: false,
  exportTheme: '',
  imageExportWidth: 900
}

/** Drops unknown keys and values of the wrong type, so a hand-edited settings file cannot break startup. */
export function sanitizeSettings(raw: unknown): Settings {
  const out: Record<string, unknown> = { ...defaultSettings }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (k in defaultSettings && typeof v === typeof out[k]) out[k] = v
    }
  }
  return out as unknown as Settings
}
