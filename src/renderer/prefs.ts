/** Preferences window. Every control writes straight through to the shared settings. */
import './styles/content.css'
import './styles/swatches.css'
import './styles/prefs.css'
import type { Settings, ThemeInfo } from '../shared/types'
import { setLocale, tr } from '../shared/i18n'
import { h } from './ui/dom'
import { reportFrame } from './ui/menubar'
import { themeSwatches } from './ui/themes'

const { mojian } = window
const init = await mojian.init()
setLocale(init.locale)
document.documentElement.lang = init.locale === 'zh' ? 'zh-CN' : 'en'
document.title = document.getElementById('prefs-title')!.textContent = tr('偏好设置', 'Preferences')
let settings = init.settings
let activeTheme = init.theme
const themes: ThemeInfo[] = await mojian.themes()

/** Dresses this window in the active theme's colours, without the rules it has for documents. */
function applyTheme(id: string): void {
  activeTheme = id
  const { style } = document.documentElement
  for (const v of [...style].filter((x) => x.startsWith('--'))) style.removeProperty(v)
  const t = themes.find((x) => x.id === id)
  for (const [k, v] of Object.entries(t?.vars ?? {})) if (k !== '--heading-font') style.setProperty(k, v)
  style.colorScheme = t?.dark ? 'dark' : 'light'
  reportFrame(!!t?.dark)
}

type Key<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings]
const set = (p: Partial<Settings>) => { Object.assign(settings, p); void mojian.setSettings(p) }
const row = (label: string, control: HTMLElement, note?: string) => h('label', { className: 'row' }, h('span', null, label, note && h('small', null, note)), control)
const check = (key: Key<boolean>, label: string, note?: string) =>
  row(label, h('input', { type: 'checkbox', checked: settings[key], id: `pref-${key}`, onchange: (e: Event) => { set({ [key]: (e.target as HTMLInputElement).checked }); if (key === 'separateDarkTheme') show(current) } }), note)
const select = <K extends keyof Settings>(key: K, label: string, options: [Settings[K], string][], note?: string) => {
  const el = h('select', { id: `pref-${key}`, onchange: () => set({ [key]: options[el.selectedIndex][0] }) }, ...options.map(([v, t]) => new Option(t, String(v), false, v === settings[key])))
  return row(label, el, note)
}
const number = (key: Key<number>, label: string, min: number, max: number, note?: string) =>
  row(label, h('input', { type: 'number', id: `pref-${key}`, min, max, value: settings[key], onchange: (e: Event) => { const i = e.target as HTMLInputElement; const v = Math.max(min, Math.min(max, Number(i.value) || min)); i.value = String(v); set({ [key]: v }) } }), note)
const text = (key: Key<string>, label: string, placeholder: string, note?: string) =>
  row(label, h('input', { type: 'text', id: `pref-${key}`, value: settings[key], placeholder, spellcheck: false, onchange: (e: Event) => set({ [key]: (e.target as HTMLInputElement).value }) }), note)
const button = (label: string, action: string, command: string, note?: string) => row(label, h('button', { type: 'button', onclick: () => mojian.mainCommand(command) }, action), note)
const title = (t: string) => h('h3', null, t)
const themeOptions = () => themes.map((t): [string, string] => [t.id, t.label])

const pages: [string, () => HTMLElement[]][] = [
  [tr('通用', 'General'), () => [
    title(tr('启动', 'On Launch')),
    select('onLaunch', tr('启动时', 'When starting'), [['new', tr('打开新文件', 'Open a new file')], ['lastFile', tr('打开上次的文件', 'Reopen the last file')], ['lastFolder', tr('打开上次的文件夹', 'Reopen the last folder')]]),
    title(tr('保存', 'Save')),
    check('autoSave', tr('自动保存', 'Auto save'), tr('停止输入后自动写入已保存过的文件。未保存的内容始终会留有恢复草稿。', 'Writes named files shortly after you stop typing. Unsaved text always keeps a recovery draft.')),
    select('defaultLineEnding', tr('新文件的换行符', 'Line ending for new files'), [['crlf', 'Windows (CRLF)'], ['lf', 'Unix (LF)']]),
    title(tr('语言', 'Language')),
    select('language', tr('界面语言', 'Interface language'), [['auto', tr('跟随系统', 'System')], ['zh', '简体中文'], ['en', 'English']], tr('重新打开窗口后完全生效', 'Applies fully to newly opened windows')),
    title(tr('高级', 'Advanced')),
    button(tr('自定义快捷键', 'Custom shortcuts'), tr('打开高级设置', 'Open Advanced Settings'), 'openConfig', tr('编辑 conf.user.json 中的 keyBinding，重启后生效', 'Edit keyBinding in conf.user.json, then restart'))
  ]],
  [tr('外观', 'Appearance'), () => [
    title(tr('主题', 'Themes')),
    themeSwatches(themes, settings.theme, (theme) => set({ theme }), 'pref-theme'),
    check('separateDarkTheme', tr('在系统深色模式下使用单独的主题', 'Use a separate theme in dark mode')),
    ...(settings.separateDarkTheme ? [title(tr('深色模式下的主题', 'Theme in Dark Mode')), themeSwatches([...themes].sort((a, b) => Number(b.dark) - Number(a.dark)), settings.darkTheme, (darkTheme) => set({ darkTheme }), 'pref-darkTheme')] : []),
    button(tr('自定义主题', 'Custom themes'), tr('打开主题文件夹', 'Open Theme Folder'), 'openThemeFolder', tr('放入 .css 文件即可，也可以试试为 Typora 写的主题', 'Drop .css files here. Themes written for Typora may work too')),
    title(tr('文字', 'Text')),
    number('fontSize', tr('字体大小', 'Font size'), 10, 32),
    title(tr('窗口', 'Window')),
    select('windowStyle', tr('窗口样式', 'Window style'), [['unified', tr('标题栏与主题融为一体', 'Title bar follows the theme')], ['classic', tr('Windows 标准标题栏和菜单', 'Standard Windows title bar and menus')]], tr('对新打开的窗口生效', 'Applies to newly opened windows')),
    check('collapsibleOutline', tr('大纲允许折叠', 'Collapsible outline')), check('showStatusBar', tr('显示状态栏', 'Show status bar')),
    number('readingSpeed', tr('阅读速度（词/分钟）', 'Reading speed (words/min)'), 50, 2000)
  ]],
  [tr('编辑器', 'Editor'), () => [
    title(tr('输入', 'Typing')),
    select('indentSize', tr('默认缩进', 'Default indent'), [[2, '2'], [4, '4'], [8, '8']]),
    check('autoPairBrackets', tr('匹配括号和引号', 'Auto pair brackets and quotes')), check('autoPairMarkdown', tr('匹配 Markdown 字符', 'Auto pair common Markdown syntax'), '* _ ` $ ~ = ^'),
    check('typewriterAlwaysCenter', tr('打字机模式下光标始终居中', 'Keep the caret centred in typewriter mode')),
    check('emojiAutocomplete', tr('输入 : 时自动补全表情', 'Autocomplete emoji after ":"')),
    title(tr('复制', 'Copy')),
    check('copyMarkdownAsPlainText', tr('复制纯文本时保留 Markdown 源码', 'Copy Markdown source as plain text')), check('copyWholeLine', tr('未选中内容时复制整行', 'Copy the whole line when nothing is selected')),
    title(tr('拼写检查', 'Spell Check')),
    check('spellcheck', tr('检查拼写', 'Check spelling')), select('spellLanguage', tr('词典', 'Dictionary'), [['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['ru', 'Русский']])
  ]],
  [tr('图像', 'Image'), () => [
    title(tr('插入图片时', 'When Inserting Images')),
    select('imageInsertAction', tr('操作', 'Action'), [['none', tr('无特殊操作', 'No special action')], ['copyToAssets', tr('复制到 ./assets', 'Copy to ./assets')], ['copyToNamedAssets', tr('复制到 ./${filename}.assets', 'Copy to ./${filename}.assets')], ['copyToFolder', tr('复制到指定路径', 'Copy to a custom folder')], ['upload', tr('上传图片', 'Upload image')]]),
    text('imageFolder', tr('指定路径', 'Custom folder'), './assets', tr('可使用 ${filename}', '${filename} is available')),
    check('imageActionForLocal', tr('对本地图片应用上述规则', 'Apply to local images')), check('imageActionForRemote', tr('对网络图片应用上述规则', 'Apply to online images')),
    title(tr('图片语法', 'Image Syntax')),
    check('imagePreferRelative', tr('优先使用相对路径', 'Use relative paths if possible')), check('imageDotSlash', tr('为相对路径添加 ./', 'Add ./ to relative paths')), check('imageEscapeUrl', tr('插入时自动转义图片地址', 'Escape image URLs on insert')),
    title(tr('上传', 'Upload')),
    text('imageUploadCommand', tr('上传命令', 'Upload command'), 'picgo upload', tr('命令后会附加图片路径，需在最后一行输出图片地址', 'The image path is appended; the last line of output must be the URL'))
  ]],
  ['Markdown', () => [
    title(tr('语法扩展', 'Syntax Extensions')),
    check('inlineMath', tr('内联公式', 'Inline math'), '$x^2$'), check('subscript', tr('下标', 'Subscript'), 'H~2~O'), check('superscript', tr('上标', 'Superscript'), 'X^2^'), check('highlight', tr('高亮', 'Highlight'), '==key=='),
    check('diagrams', tr('图表', 'Diagrams'), 'mermaid, flow, sequence'), check('alerts', tr('警告框', 'Alerts'), '> [!NOTE]'),
    title(tr('写入风格', 'Written Style')),
    select('headingStyle', tr('标题', 'Headings'), [['atx', '# ATX'], ['setext', 'Setext ===']]), select('bulletMarker', tr('无序列表', 'Unordered list'), [['-', '-'], ['*', '*'], ['+', '+']]), select('orderedDelimiter', tr('有序列表', 'Ordered list'), [['.', '1.'], [')', '1)']],
      tr('仅影响新建或修改过的内容，其余原样保存', 'Only affects new or edited blocks; the rest is saved as it was')),
    title(tr('代码块', 'Code Fences')),
    check('codeLineNumbers', tr('显示行号', 'Show line numbers')), check('codeWrap', tr('自动换行', 'Wrap long lines'))
  ]],
  [tr('导出', 'Export'), () => [
    title('PDF'),
    select('pdfPageSize', tr('纸张大小', 'Page size'), [['A4', 'A4'], ['A3', 'A3'], ['A5', 'A5'], ['Letter', 'Letter'], ['Legal', 'Legal']]), number('pdfMargin', tr('页边距（毫米）', 'Margin (mm)'), 0, 50), check('pdfHeaderFooter', tr('显示标题和页码', 'Show title and page numbers')),
    title(tr('样式', 'Style')),
    select('exportTheme', tr('导出主题', 'Export theme'), [['', tr('当前主题', 'Current theme')], ...themeOptions()]), number('imageExportWidth', tr('图片宽度（像素）', 'Image width (px)'), 400, 2000),
    title('Pandoc'),
    text('pandocPath', tr('Pandoc 路径', 'Pandoc path'), tr('自动查找', 'Find automatically'), tr('导出 Word、EPUB、LaTeX 等格式以及导入时需要', 'Needed to import, and to export Word, EPUB, LaTeX and others'))
  ]]
]

const nav = document.getElementById('prefs-nav')!
const body = document.getElementById('prefs-body')!
let current = 0
function show(i: number): void {
  current = i
  nav.replaceChildren(...pages.map(([name], k) => h('button', { type: 'button', className: k === i ? 'active' : '', onclick: () => show(k) }, name)))
  body.replaceChildren(...pages[i][1]())
}
show(0)
applyTheme(activeTheme)
mojian.onSettings((s, theme) => {
  if (theme !== activeTheme) applyTheme(theme)
  const changed = JSON.stringify(s) !== JSON.stringify(settings)
  settings = s
  if (changed && !body.contains(document.activeElement)) show(current)
})
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.ctrlKey && e.key === 'w')) window.close() })
