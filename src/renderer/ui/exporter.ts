/** Builds standalone HTML for export, printing and conversion. */
import katexCss from 'katex/dist/katex.min.css?raw'
import type { ExportFormat, Settings } from '../../shared/types'
import type { Editor } from '../editor/editor'
import { escapeHtml } from '../editor/entities'
import { docToHtml } from '../editor/html'
import contentCss from '../styles/content.css?raw'
import exportCss from '../styles/export.css?raw'
import { tr } from '../../shared/i18n'

const fontUrls = import.meta.glob('/../../node_modules/katex/dist/fonts/*.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>

let embedded: Promise<string> | null = null
/** KaTeX CSS with its fonts inlined, so an exported file works anywhere. */
function mathCss(): Promise<string> {
  return embedded ??= (async () => {
    const data = new Map<string, string>()
    await Promise.all(Object.entries(fontUrls).map(async ([path, url]) => {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      data.set(path.replace(/^.*\//, ''), btoa(bin))
    }))
    return katexCss.replace(/src:url\(fonts\/([^)]+\.woff2)\)[^;}]*/g, (_m, f) => `src:url(data:font/woff2;base64,${data.get(f)}) format("woff2")`)
  })()
}

export async function buildHtml(editor: Editor, settings: Settings, title: string, format: ExportFormat, themeId: string, dark: boolean): Promise<string> {
  const plain = format === 'html-plain'
  // Files on disk keep the author's image paths; in-app rendering needs loadable URLs.
  const local = format !== 'html' && !plain
  const body = await docToHtml(editor.view.state.doc, editor.htmlOptions(true, local ? (s) => editor.src(s) : undefined, dark))
  const heading = editor.frontMatter('title') ?? title
  const head = `<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(heading)}</title>`
  if (plain) return `<!DOCTYPE html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${body}</body>\n</html>\n`
  const css = [contentCss, exportCss, await window.mojian.themeCss(themeId), body.includes('class="katex') ? await mathCss() : ''].join('\n').replace(/<\/style/gi, '')
  const csp = local ? '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'">\n' : ''
  return `<!DOCTYPE html>
<html lang="${tr('zh-CN', 'en')}">
<head>
${head}
${csp}<style>:root{font-size:${settings.fontSize}px}
${css}</style>
</head>
<body class="typora-export${local ? ' typora-export-' + format : ''}">
<div class="typora-export-content">
<div id="write">
${body}</div>
</div>
</body>
</html>
`
}
