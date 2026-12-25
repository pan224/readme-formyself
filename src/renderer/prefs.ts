/** Preferences window. Every control writes straight through to the shared settings. */
import './styles/content.css'
import './styles/swatches.css'
import './styles/prefs.css'
import type { Settings, ThemeInfo } from '../shared/types'
import { IMAGE_FOLDER } from '../shared/image-names'
import { setLocale, tr } from '../shared/i18n'
import { fade, h } from './ui/dom'
import { reportFrame } from './ui/menubar'
import { drawSeal, MOST } from './ui/seal'
import { themeChooser } from './ui/themes'

const { cinnabar } = window
const init = await cinnabar.init()
setLocale(init.locale)
document.documentElement.lang = init.locale === 'zh' ? 'zh-CN' : 'en'
document.title = document.getElementById('prefs-title')!.textContent = tr('偏好设置', 'Preferences')
let settings = init.settings
let activeTheme = init.theme
const themes: ThemeInfo[] = await cinnabar.themes()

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
const set = (p: Partial<Settings>) => { Object.assign(settings, p); void cinnabar.setSettings(p) }
const row = (label: string, control: HTMLElement, note?: string) => h('label', { className: 'row' }, h('span', null, label, note && h('small', null, note)), control)
const check = (key: Key<boolean>, label: string, note?: string) =>
  row(label, h('input', { type: 'checkbox', checked: settings[key], id: `pref-${key}`, onchange: (e: Event) => { set({ [key]: (e.target as HTMLInputElement).checked }) } }), note)
const select = <K extends keyof Settings>(key: K, label: string, options: [Settings[K], string][], note?: string) => {
  const el = h('select', { id: `pref-${key}`, onchange: () => set({ [key]: options[el.selectedIndex][0] }) }, ...options.map(([v, t]) => new Option(t, String(v), false, v === settings[key])))
  return row(label, el, note)
}
const number = (key: Key<number>, label: string, min: number, max: number, note?: string) =>
  row(label, h('input', { type: 'number', id: `pref-${key}`, min, max, value: settings[key], onchange: (e: Event) => { const i = e.target as HTMLInputElement; const v = Math.max(min, Math.min(max, Number(i.value) || min)); i.value = String(v); set({ [key]: v }) } }), note)
const text = (key: Key<string>, label: string, placeholder: string, note?: string) =>
  row(label, h('input', { type: 'text', id: `pref-${key}`, value: settings[key], placeholder, spellcheck: false, onchange: (e: Event) => set({ [key]: (e.target as HTMLInputElement).value }) }), note)
/** The path of a file, which can also be looked for. */
const file = (key: Key<string>, label: string, placeholder: string, command: string, note?: string) => {
  const el = text(key, label, placeholder, note)
  const field = el.lastElementChild!
  el.append(h('span', { className: 'row-file' }, field, h('button', { type: 'button', id: `choose-${key}`, onclick: (e: Event) => { e.preventDefault(); cinnabar.mainCommand(command) } }, tr('选择…', 'Choose…'))))
  return el
}
const button = (label: string, action: string, command: string, note?: string) => row(label, h('button', { type: 'button', onclick: () => cinnabar.mainCommand(command) }, action), note)
const title = (t: string, note = '') => h('h3', null, t, note && h('small', null, note))
/** Shows the seal while its name is being written. */
const sealRow = () => {
  const picture = h('span', { id: 'seal-preview', ariaHidden: 'true' })
  const draw = (name: string) => {
    const seal = drawSeal(name)
    if (seal) Object.assign(seal.canvas.style, { width: `${seal.width}px`, height: `${seal.height}px` })
    picture.replaceChildren(...(seal ? [seal.canvas] : []))
  }
  const el = text('sealText', tr('文末印章', 'Seal at the end'), tr('不盖', 'None'), tr(`填姓名或斋号，最多 ${MOST} 个字。导出的 PDF、网页、图像和 Word 文档会在文末盖上这枚印`, 'Your name or initials. Exported PDFs, web pages, pictures and Word documents end with it as a seal'))
  const field = el.lastElementChild as HTMLInputElement
  field.addEventListener('input', () => draw(field.value))
  el.append(h('span', { className: 'row-seal' }, picture, field))
  draw(settings.sealText)
  return el
}
const historyRow = () => {
  const note = h('small', { id: 'history-size' })
  const clear = h('button', { type: 'button', id: 'clear-history', onclick: async () => show(await cinnabar.clearHistory()) }, tr('清空…', 'Delete…'))
  const show = (bytes: number) => {
    clear.disabled = !bytes
    note.textContent = bytes ? tr('占用 ', 'They take ') + (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`) : tr('还没有历史版本', 'There are none yet')
  }
  void cinnabar.historySize().then(show)
  return h('label', { className: 'row' }, h('span', null, tr('已保留的版本', 'Versions kept'), note), clear)
}
const themeOptions = () => themes.map((t): [string, string] => [t.id, t.label])

let chooser: ReturnType<typeof themeChooser> | null = null
/** The usual widths, and the one in use if it is another. */
const widths = (now: number): [number, string][] => [[0, tr('由主题决定', 'Set by the theme')], ...[...new Set([50, 60, 70, 80, 90, 100, ...(now ? [now] : [])])].sort((a, b) => a - b).map((n): [number, string] => [n, n === 100 ? tr('占满', 'Full') : `${n}%`])]

const pages: [string, () => HTMLElement[]][] = [
  [tr('通用', 'General'), () => [
    title(tr('启动', 'On Launch')),
    select('onLaunch', tr('启动时', 'When starting'), [['new', tr('打开新文件', 'Open a new file')], ['lastFile', tr('打开上次的文件', 'Reopen the last file')], ['lastFolder', tr('打开上次的文件夹', 'Reopen the last folder')]]),
    check('checkUpdates', tr('自动检查更新', 'Check for updates'), tr('启动时向 GitHub 查询最新版本，一直开着则每天一次，有新版时在右下角提示。下载和安装前都会先问。只用于安装版。', 'Asks GitHub for the newest version at every start, and once a day while the app stays open, and tells you at the lower right if there is one. Nothing is downloaded or installed without asking. Only for the installed app.')),
    select('updateSource', tr('下载线路', 'Download from'), [['auto', tr('自动选最快的', 'Whatever is fastest')], ['official', tr('官方线路 (GitHub)', 'GitHub')], ['mirror', tr('镜像源', 'Mirrors')]], tr('自动会同时用官方线路和镜像，哪条快就多用哪条。镜像是第三方的加速服务，只用来下载安装包；新版信息和校验值始终来自 GitHub，对不上就不会安装。', 'The first uses GitHub and mirrors side by side, and more of whichever is faster. Mirrors are services of others and only send the installer; what is new and its checksum always come from GitHub, and a file that does not match is never installed.')),
    title(tr('保存', 'Save')),
    check('autoSave', tr('自动保存', 'Auto save'), tr('停止输入后自动写入已保存过的文件。未保存的内容始终会留有恢复草稿。', 'Writes named files shortly after you stop typing. Unsaved text always keeps a recovery draft.')),
    select('linksOnMove', tr('改名或移动文档后', 'After renaming or moving'), [['ask', tr('询问是否更新链接', 'Ask whether to update links')], ['always', tr('自动更新链接', 'Update links')], ['never', tr('不更新链接', 'Leave links as they are')]], tr('在侧边栏里给文档或文件夹改名、移动后，同一文件夹里指向它们的链接和图片地址跟着改。', 'When a document or folder is renamed or moved in the side bar, links and pictures in the same folder that lead to it follow.')),
    check('keepHistory', tr('保留历史版本', 'Keep earlier versions'), tr('每次保存前留下原来的文字，在侧边栏最下面的“历史版本”里查看和恢复。最近一天的全部保留，往后每天、每周各留一份，满一年删除。只有文字，不含图片；存放在本软件自己的文件夹里。', 'Before each save the old text is kept; see and restore it at the foot of the side bar, under Version history. All of the last day stay, then one for each day and later for each week, up to a year. Text only, no pictures, in a folder of this app.')),
    historyRow(),
    select('defaultLineEnding', tr('新文件的换行符', 'Line ending for new files'), [['crlf', 'Windows (CRLF)'], ['lf', 'Unix (LF)']]),
    title(tr('语言', 'Language')),
    select('language', tr('界面语言', 'Interface language'), [['auto', tr('跟随系统', 'System')], ['zh', '简体中文'], ['en', 'English']], tr('重新打开窗口后完全生效', 'Applies fully to newly opened windows')),
    title(tr('高级', 'Advanced')),
    button(tr('自定义快捷键', 'Custom shortcuts'), tr('打开高级设置', 'Open Advanced Settings'), 'openConfig', tr('编辑 conf.user.json 中的 keyBinding，重启后生效', 'Edit keyBinding in conf.user.json, then restart'))
  ]],
  [tr('外观', 'Appearance'), () => [
    title(tr('白天与黑夜', 'Day and Night')),
    (chooser = themeChooser(themes, () => settings)).el,
    button(tr('自定义主题', 'Custom themes'), tr('打开主题文件夹', 'Open Theme Folder'), 'openThemeFolder', tr('放入 .css 文件即可，也可以试试为 Typora 写的主题', 'Drop .css files here. Themes written for Typora may work too')),
    title(tr('文字', 'Text')),
    number('fontSize', tr('字体大小', 'Font size'), 10, 32),
    select('textWidth', tr('正文宽度', 'Text width'), widths(settings.textWidth), tr('占窗口的比例。点右下角的墨滴可以边看边调', 'Share of the window. The ink drop at the bottom right adjusts it while you watch')),
    title(tr('窗口', 'Window')),
    select('windowStyle', tr('窗口样式', 'Window style'), [['unified', tr('标题栏与主题融为一体', 'Title bar follows the theme')], ['classic', tr('Windows 标准标题栏和菜单', 'Standard Windows title bar and menus')]], tr('对新打开的窗口生效', 'Applies to newly opened windows')),
    check('collapsibleOutline', tr('大纲允许折叠', 'Collapsible outline')), check('showStatusBar', tr('显示状态栏', 'Show status bar')), check('toolboxVisible', tr('展开工具箱', 'Open the toolbox')), check('toolboxStrip', tr('工具箱收起后留一列常用按钮', 'Keep a strip of buttons when the toolbox is folded up')),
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
    title(tr('显示', 'On the Page')),
    check('picturesOnPaper', tr('浅底图片融入纸面', 'Print pictures with a light ground on the paper'), tr('白底的曲线图、截图用纸面的颜色作底，黑夜主题里变成深底浅线，色相不变。照片不处理；不想这样的图片，在它上面点右键取消“融入纸面”。文件本身不变。', 'Charts and screenshots on white take the colour of the page, and at night they are light on dark with the same hues. Photos stay as they are. To leave out a single picture, right-click it. Files are not changed.')),
    check('pictureCaptions', tr('在图片下方显示说明', 'Show captions below pictures'), tr('单独成行的图片，把方括号里写的说明显示为“图 1　……”，按顺序编号。说明只是文件名时不显示。', 'For a picture on a line of its own, what is written in its brackets is shown as “Figure 1 …”, numbered in order. The name of a file is not shown.')),
    title(tr('插入图片时', 'When Inserting Images')),
    select('imageInsertAction', tr('操作', 'Action'), [['copyToFolder', tr('复制到下面的文件夹', 'Copy to the folder below')], ['copyToAssets', tr('复制到 ./assets', 'Copy to ./assets')], ['copyToNamedAssets', tr('复制到 ./${filename}.assets', 'Copy to ./${filename}.assets')], ['none', tr('不复制，引用原位置', 'Leave them where they are')], ['upload', tr('上传图片', 'Upload image')]]),
    text('imageFolder', tr('图片文件夹', 'Image folder'), IMAGE_FOLDER, tr('从文档所在位置算起，${filename} 是文档的名字。最后一级叫 image 时，导入的波形文件放进旁边的 other', 'Counted from the document; ${filename} is its name. If the last part is image, imported waveforms go to other beside it')),
    select('imageNaming', tr('文件名', 'File names'), [['chapter', tr('章节标题-序号-原名', 'Chapter title-number-name')], ['number', tr('章节编号-序号-原名', 'Chapter number-number-name')], ['original', tr('保留原名', 'Keep the name')]],
      tr('例如“案头清单-1-照片.png”。标题或图片顺序变了，保存文档时文件名会一起改；同一文件夹里其他文档也用到的图片不改名。', 'For example “Desk-1-photo.png”. When titles or the order of images change, saving the document renames the files too. Images that other documents in the same folder use keep their names.')),
    check('imageActionForLocal', tr('对本地图片应用上述规则', 'Apply to local images')), check('imageActionForRemote', tr('对网络图片应用上述规则', 'Apply to online images')),
    title(tr('图片语法', 'Image Syntax')),
    check('imagePreferRelative', tr('优先使用相对路径', 'Use relative paths if possible')), check('imageDotSlash', tr('为相对路径添加 ./', 'Add ./ to relative paths')), check('imageEscapeUrl', tr('插入时自动转义图片地址', 'Escape image URLs on insert')),
    title(tr('上传', 'Upload')),
    text('imageUploadCommand', tr('上传命令', 'Upload command'), 'picgo upload', tr('命令后会附加图片路径，需在最后一行输出图片地址', 'The image path is appended; the last line of output must be the URL'))
  ]],
  ['Markdown', () => [
    title(tr('语法扩展', 'Syntax Extensions')),
    check('inlineMath', tr('内联公式', 'Inline math'), '$x^2$'), check('subscript', tr('下标', 'Subscript'), 'H~2~O'), check('superscript', tr('上标', 'Superscript'), 'X^2^'), check('highlight', tr('高亮', 'Highlight'), '==key=='),
    check('alerts', tr('警告框', 'Alerts'), '> [!NOTE]'),
    title(tr('图表插件', 'Diagrams'), tr('文档里有这种图时才载入。关掉后不再载入，图显示为代码。', 'Each is loaded only for a document that has such a diagram. Switched off, it is never loaded, and its diagrams are shown as code.')),
    check('wavedrom', tr('时序图（WaveDrom）', 'Timing diagrams (WaveDrom)'), tr('代码块的语言写 wavedrom：时序图、寄存器、逻辑电路', 'Code blocks in the language wavedrom: timing, registers, logic')),
    check('mermaid', tr('流程图等（Mermaid）', 'Flowcharts and more (Mermaid)'), tr('代码块的语言写 mermaid：流程图、顺序图、状态图、甘特图……', 'Code blocks in the language mermaid: flowcharts, sequences, states, Gantt …')),
    check('flowcharts', tr('旧式流程图', 'Older flowcharts'), tr('代码块的语言写 flow 或 sequence', 'Code blocks in the languages flow and sequence')),
    title(tr('批注和脚注', 'Notes')),
    check('marginNotes', tr('显示在页边', 'Show them in the margin'), tr('注释 <!-- … --> 在正文里只留一个朱红小圈，内容写在页边；窗口窄时把鼠标停在圈上看。导出时不带批注。', 'Of a comment <!-- … --> only a small red ring stays in the text, and its words are in the margin. In a narrow window, point at the ring. Comments are never exported.')),
    title(tr('公式', 'Formulas')),
    check('numberAllMath', tr('给所有公式块编号', 'Number all formula blocks'), tr('关闭时只给写了 \\label{…} 的公式和 align、equation 等环境编号。正文里用 \\eqref{…} 引用。', 'Otherwise only formulas with \\label{…} and environments like align and equation have a number. Refer to one with \\eqref{…}.')),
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
    select('exportTheme', tr('导出主题', 'Export theme'), [['', tr('当前主题', 'Current theme')], ...themeOptions()]), number('imageExportWidth', tr('图片宽度（像素）', 'Image width (px)'), 400, 2000), sealRow(),
    title('Word'),
    file('wordTemplate', tr('Word 模板', 'Word template'), tr('不使用', 'None'), 'wordTemplate', tr('导出的 Word 文档用它的字体、页边距、页眉和页脚。模板里的正文不会带过去。', 'Exported documents get its fonts, margins, headers and footers. The text in it is left out.')),
    title('Pandoc'),
    text('pandocPath', tr('Pandoc 路径', 'Pandoc path'), tr('自动查找', 'Find automatically'), tr('导出 Word、EPUB、LaTeX 等格式以及导入时需要', 'Needed to import, and to export Word, EPUB, LaTeX and others'))
  ]]
]

const nav = document.getElementById('prefs-nav')!
const body = document.getElementById('prefs-body')!
let current = 0
function show(i: number): void {
  current = i
  chooser = null
  nav.replaceChildren(...pages.map(([name], k) => h('button', { type: 'button', className: k === i ? 'active' : '', onclick: () => show(k) }, name)))
  body.replaceChildren(...pages[i][1]())
  body.scrollTop = 0
}
show(0)
applyTheme(activeTheme)
cinnabar.onSettings((s, theme) => {
  if (theme !== activeTheme) fade(() => { const { style } = document.documentElement, before = style.colorScheme; applyTheme(theme); return style.colorScheme !== before })
  const changed = JSON.stringify(s) !== JSON.stringify(settings)
  settings = s
  chooser?.update()
  if (!changed) return
  const field = document.activeElement
  if (!body.contains(field)) { show(current); return }
  // Not while something is typed or dragged.
  if (field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type !== 'checkbox')) return
  const all = () => [...body.querySelectorAll<HTMLElement>('input, select, textarea, button')]
  const [at, top] = [all().indexOf(field as HTMLElement), body.scrollTop]
  show(current)
  body.scrollTop = top
  all()[at]?.focus({ preventScroll: true })
})
// A field reports its value when it loses the focus, which a closing window does not wait for.
window.addEventListener('beforeunload', () => (document.activeElement as HTMLElement | null)?.blur())
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.ctrlKey && e.key === 'w')) window.close() })
