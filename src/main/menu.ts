import { Menu, type MenuItemConstructorOptions as Item } from 'electron'
import { basename, dirname } from 'node:path'
import type { ExportFormat, MenuNode, Settings } from '../shared/types'
import { IMAGE_WIDTHS, textColors } from '../shared/colors'
import { tr } from '../shared/i18n'
import { listThemes } from './protocol'
import { settings, shortcuts, state } from './store'
import { focused } from './windows'

export type Dispatch = (id: string, arg?: unknown) => void

const sep: Item = { type: 'separator' }
const ENCODINGS = ['UTF-8', 'UTF-16LE', 'UTF-16BE', 'GB18030', 'Big5', 'Shift_JIS', 'EUC-JP', 'EUC-KR', 'windows-1252', 'windows-1251']

export async function buildMenu(dispatch: Dispatch): Promise<void> {
  const keys = shortcuts()
  const m = focused()?.menu
  const cmd = (id: string, label: string, arg?: unknown, extra: Item = {}): Item => ({
    label, ...(arg === undefined && keys[id] ? { accelerator: keys[id], registerAccelerator: false } : {}), click: () => dispatch(id, arg), ...extra
  })
  const check = (id: string, label: string, checked: boolean | undefined, arg?: unknown): Item => cmd(id, label, arg, { type: 'checkbox', checked: !!checked })
  const radio = (id: string, label: string, checked: boolean, arg?: unknown): Item => cmd(id, label, arg, { type: 'radio', checked })
  const sub = (label: string, submenu: Item[], enabled = true): Item => ({ label, submenu, enabled })
  const exp = (format: ExportFormat, label: string) => cmd('export', label, format)

  // The name first: a long path is cut off at its end.
  const place = (p: string) => `${basename(p) || p}${basename(p) ? `  —  ${dirname(p)}` : ''}`.replaceAll('&', '&&')
  const recent: Item[] = [
    ...state.recentFiles.slice(0, 12).map((p) => cmd('openRecent', place(p), p)),
    ...(state.recentFolders.length ? [sep] : []),
    ...state.recentFolders.slice(0, 8).map((p) => cmd('openRecent', `📁 ${place(p)}`, p)),
    sep, cmd('clearRecent', tr('清除记录', 'Clear Items'))
  ]
  const imageAction = (v: Settings['imageInsertAction'], label: string) => radio('imageInsertAction', label, settings.imageInsertAction === v, v)
  const themes = await listThemes()
  const themeList = (dark: boolean) => themes.filter((t) => t.dark === dark).flatMap((t, i, all) => [...(i && all[i - 1].group !== t.group ? [sep] : []), radio('theme', t.label, t.id === (dark ? settings.darkTheme : settings.theme), t.id)])
  const mode = (v: Settings['colorMode'], label: string) => radio('colorMode', label, settings.colorMode === v, v)
  const width = (v: number, label: string) => radio('textWidth', label, settings.textWidth === v, v)

  const template: Item[] = [
    sub(tr('文件(&F)', '&File'), [
      cmd('new', tr('新建标签页', 'New Tab')), cmd('newWindow', tr('新建窗口', 'New Window')), sep,
      cmd('open', tr('打开…', 'Open…')), cmd('openFolder', tr('打开文件夹…', 'Open Folder…')), cmd('quickOpen', tr('快速打开…', 'Open Quickly…')),
      sub(tr('打开最近文件', 'Open Recent'), recent, state.recentFiles.length + state.recentFolders.length > 0),
      cmd('reopenClosed', tr('重新打开关闭的文件', 'Reopen Closed File')),
      sub(tr('选择编码重新打开', 'Reopen with Encoding'), ENCODINGS.map((e) => cmd('reopenEncoding', e, e))), sep,
      cmd('save', tr('保存', 'Save')), cmd('saveAs', tr('另存为…', 'Save As…')), cmd('saveAll', tr('保存全部打开的文件', 'Save All')), sep,
      cmd('history', tr('历史版本', 'Version History')), cmd('revealFile', tr('打开文件位置', 'Open File Location')), cmd('revealInSidebar', tr('在侧边栏中显示', 'Reveal in Sidebar')), cmd('deleteFile', tr('删除…', 'Delete…')), sep,
      cmd('import', tr('导入…', 'Import…')),
      sub(tr('导出', 'Export'), [
        exp('pdf', 'PDF'), exp('html', 'HTML'), exp('html-plain', tr('HTML（不含样式）', 'HTML (without styles)')), exp('image', tr('图像', 'Image')), sep,
        exp('docx', 'Word (.docx)'), exp('odt', 'OpenDocument (.odt)'), exp('rtf', 'RTF (.rtf)'), exp('epub', 'Epub (.epub)'), exp('latex', 'LaTeX (.tex)'), sep,
        exp('mediawiki', 'Media Wiki'), exp('rst', 'reStructuredText'), exp('textile', 'Textile'), exp('opml', 'OPML'), sep,
        sub(tr('Word 模板', 'Word Template'), [
          radio('wordTemplate', tr('不使用', 'None'), !settings.wordTemplate, ''),
          ...(settings.wordTemplate ? [radio('wordTemplate', place(settings.wordTemplate), true, settings.wordTemplate)] : []), sep,
          cmd('wordTemplate', tr('选择…', 'Choose…'))
        ])
      ]),
      cmd('print', tr('打印…', 'Print…')), sep,
      cmd('preferences', tr('偏好设置…', 'Preferences…')), sep,
      cmd('close', tr('关闭标签页', 'Close Tab')), cmd('closeWindow', tr('关闭窗口', 'Close Window'))
    ]),
    sub(tr('编辑(&E)', '&Edit'), [
      cmd('undo', tr('撤销', 'Undo')), cmd('redo', tr('重做', 'Redo')), sep,
      { role: 'cut', label: tr('剪切', 'Cut'), accelerator: 'Ctrl+X' }, { role: 'copy', label: tr('复制', 'Copy'), accelerator: 'Ctrl+C' }, { role: 'paste', label: tr('粘贴', 'Paste'), accelerator: 'Ctrl+V' }, sep,
      cmd('copyPlain', tr('复制为纯文本', 'Copy as Plain Text')), cmd('copyMarkdown', tr('复制为 Markdown', 'Copy as Markdown')), cmd('copyHtml', tr('复制为 HTML 代码', 'Copy as HTML Code')),
      cmd('pastePlain', tr('粘贴为纯文本', 'Paste as Plain Text')), sep,
      sub(tr('选择', 'Selection'), [
        cmd('selectAll', tr('全选', 'Select All')), cmd('selectLine', tr('选中当前行/句', 'Select Line/Sentence')),
        cmd('selectScope', tr('选中当前格式文本', 'Select Styled Scope')), cmd('selectWord', tr('选中当前词', 'Select Word')), sep,
        cmd('jumpTop', tr('跳转到文首', 'Jump to Top')), cmd('jumpSelection', tr('跳转到所选内容', 'Jump to Selection')), cmd('jumpBottom', tr('跳转到文末', 'Jump to Bottom'))
      ]),
      sub(tr('删除范围', 'Delete Range'), [
        cmd('deleteBlock', tr('删除本段', 'Delete Paragraph')), cmd('deleteScope', tr('删除当前格式文本', 'Delete Styled Scope')), cmd('deleteWord', tr('删除当前词', 'Delete Word'))
      ]),
      cmd('moveUp', tr('上移该行', 'Move Row Up')), cmd('moveDown', tr('下移该行', 'Move Row Down')), sep,
      sub(tr('换行符', 'Line Endings'), [
        radio('lineEnding', 'Windows (CRLF)', m?.lineEnding === 'crlf', 'crlf'), radio('lineEnding', 'Unix (LF)', m?.lineEnding !== 'crlf', 'lf')
      ]),
      check('toggleSpellcheck', tr('拼写检查', 'Check Spelling'), settings.spellcheck), cmd('proofread', tr('校对', 'Proofread')), sep,
      sub(tr('查找和替换', 'Find and Replace'), [
        cmd('find', tr('查找', 'Find')), cmd('findNext', tr('查找下一个', 'Find Next')), cmd('findPrev', tr('查找上一个', 'Find Previous')), cmd('replace', tr('替换', 'Replace'))
      ]),
      cmd('emojiPanel', tr('表情与符号', 'Emoji && Symbols'), undefined, { accelerator: 'Super+.', registerAccelerator: false })
    ]),
    sub(tr('段落(&P)', '&Paragraph'), [
      ...['一', '二', '三', '四', '五', '六'].map((z, i) => cmd(`heading${i + 1}`, tr(`${z}级标题`, `Heading ${i + 1}`))), sep,
      cmd('paragraph', tr('段落', 'Paragraph')), sep,
      cmd('headingUp', tr('提升标题级别', 'Increase Heading Level')), cmd('headingDown', tr('降低标题级别', 'Decrease Heading Level')), sep,
      sub(tr('表格', 'Table'), [
        cmd('table', tr('插入表格', 'Insert Table')), sep,
        cmd('tableRowAbove', tr('上方插入行', 'Add Row Above')), cmd('tableRowBelow', tr('下方插入行', 'Add Row Below')), sep,
        cmd('tableColBefore', tr('左侧插入列', 'Add Column Before')), cmd('tableColAfter', tr('右侧插入列', 'Add Column After')), sep,
        cmd('moveUp', tr('上移该行', 'Move Row Up')), cmd('moveDown', tr('下移该行', 'Move Row Down')),
        cmd('tableColLeft', tr('左移该列', 'Move Column Left')), cmd('tableColRight', tr('右移该列', 'Move Column Right')), sep,
        cmd('tableDeleteRow', tr('删除行', 'Delete Row')), cmd('tableDeleteCol', tr('删除列', 'Delete Column')), sep,
        cmd('tableTitle', tr('表题', 'Title')), cmd('tableCopy', tr('复制表格', 'Copy Table')), cmd('tableDelete', tr('删除表格', 'Delete Table'))
      ]),
      sub(tr('对齐', 'Alignment'), [cmd('align', tr('靠左', 'Left'), 'left'), cmd('align', tr('居中', 'Centre'), 'center'), cmd('align', tr('靠右', 'Right'), 'right')]), sep,
      cmd('mathBlock', tr('公式块', 'Math Block')), cmd('codeBlock', tr('代码块', 'Code Fences')),
      ...(settings.wavedrom || settings.mermaid ? [sub(tr('图表', 'Diagram'), [
        ...(settings.wavedrom ? [cmd('diagram', tr('时序图', 'Timing Diagram'), 'wave'), cmd('diagram', tr('带时间参数的时序图', 'Timing Diagram with Limits'), 'timing'), cmd('importVcd', tr('导入波形（VCD、ILA）…', 'Import Waveforms (VCD, ILA)…')), cmd('diagram', tr('寄存器图', 'Register'), 'register')] : []),
        ...(settings.mermaid ? [cmd('diagram', tr('流程图', 'Flowchart'), 'flow')] : []), sep, cmd('diagramCaption', tr('图注', 'Caption'))
      ])] : []), sep,
      sub(tr('提示框', 'Alert'), ([['note', '备注'], ['tip', '提示'], ['important', '重要'], ['warning', '警告'], ['caution', '注意']] as const)
        .map(([a, z]) => cmd('alert', tr(z, a[0].toUpperCase() + a.slice(1)), a))), sep,
      cmd('quote', tr('引用', 'Quote')), sep,
      cmd('orderedList', tr('有序列表', 'Ordered List')), cmd('bulletList', tr('无序列表', 'Unordered List')), cmd('taskList', tr('任务列表', 'Task List')),
      sub(tr('任务状态', 'Task Status'), [cmd('taskToggle', tr('切换任务状态', 'Toggle Task Status')), cmd('taskDone', tr('标记为已完成', 'Mark as Complete')), cmd('taskUndone', tr('标记为未完成', 'Mark as Incomplete'))]),
      sub(tr('列表缩进', 'List Indentation'), [cmd('indent', tr('增加缩进', 'Indent')), cmd('outdent', tr('减少缩进', 'Outdent'))]), sep,
      cmd('insertBefore', tr('在上方插入段落', 'Insert Paragraph Before')), cmd('insertAfter', tr('在下方插入段落', 'Insert Paragraph After')), sep,
      cmd('linkRef', tr('链接引用', 'Link Reference')), cmd('footnote', tr('脚注', 'Footnotes')), cmd('remark', tr('批注', 'Note to Myself')), cmd('formulaRef', tr('引用图、表、公式…', 'Refer to a Figure, Table or Formula…')), sep,
      cmd('hr', tr('水平分割线', 'Horizontal Line')), cmd('toc', tr('内容目录', 'Table of Contents')), cmd('frontMatter', 'YAML Front Matter')
    ]),
    sub(tr('格式(&O)', 'F&ormat'), [
      cmd('strong', tr('加粗', 'Strong')), cmd('em', tr('斜体', 'Emphasis')), cmd('underline', tr('下划线', 'Underline')), cmd('code', tr('代码', 'Code')), sep,
      cmd('inlineMath', tr('内联公式', 'Inline Math')), cmd('strike', tr('删除线', 'Strike')), cmd('highlight', tr('高亮', 'Highlight')),
      cmd('superscript', tr('上标', 'Superscript')), cmd('subscript', tr('下标', 'Subscript')), cmd('comment', tr('注释', 'Comment')),
      sub(tr('文字颜色', 'Text Colour'), [cmd('textColor', tr('默认颜色', 'Default Colour'), null), sep, ...textColors().map((c) => cmd('textColor', c.label, c.value))]), sep,
      cmd('link', tr('超链接', 'Hyperlink')), cmd('docLink', tr('链接到文档…', 'Link to a Document…')), cmd('linkNumbers', tr('把手写的图号换成链接', 'Make Links of Numbers Written by Hand')), cmd('spellNumbers', tr('公式编号换成通用写法', 'Write Formula Numbers for Other Programs')), sub(tr('链接操作', 'Link Actions'), [cmd('openLink', tr('打开链接', 'Open Link')), cmd('copyLink', tr('复制链接地址', 'Copy Link Address'))]),
      sub(tr('图像', 'Image'), [
        cmd('image', tr('插入图片', 'Insert Image')), cmd('localImage', tr('插入本地图片…', 'Insert Local Images…')), sep,
        sub(tr('插入本地图片时', 'When Insert Local Image'), [
          imageAction('copyToFolder', tr(`复制到 ${settings.imageFolder.replaceAll('&', '&&')}`, `Copy to ${settings.imageFolder.replaceAll('&', '&&')}`)), imageAction('copyToAssets', tr('复制到 ./assets 文件夹', 'Copy to ./assets')),
          imageAction('copyToNamedAssets', tr('复制到 ./${filename}.assets 文件夹', 'Copy to ./${filename}.assets')),
          imageAction('none', tr('不复制，引用原位置', 'Leave It Where It Is')), imageAction('upload', tr('上传图片', 'Upload Image'))
        ]),
        sub(tr('图片宽度', 'Image Width'), [cmd('imageWidth', tr('原始大小', 'Original Size'), 0), sep, ...IMAGE_WIDTHS.map((w) => cmd('imageWidth', w === 100 ? tr('与正文同宽', 'As Wide as the Text') : tr(`正文的 ${w}%`, `${w}% of the Text`), w))]),
        cmd('imageSyntax', tr('切换图片语法', 'Switch Image Syntax')), sep,
        cmd('imageCopyTo', tr('复制图片到…', 'Copy Image To…')), cmd('imageMoveTo', tr('重命名/移动图片到…', 'Rename / Move Image To…')),
        cmd('imageReveal', tr('打开图片位置', 'Open Image Location')), cmd('imageDelete', tr('删除图片文件', 'Delete Image File')), sep,
        cmd('imagesCopyAll', tr('复制所有图片到文件夹…', 'Copy All Images To…')), cmd('imagesUploadAll', tr('上传所有本地图片', 'Upload All Local Images')), sep,
        cmd('imagesGather', tr('把图片移到本文档的文件夹…', 'Move Images to the Folder of the Document…')), cmd('imagesClean', tr('清理没有用到的图片…', 'Clean Up Unused Images…'))
      ]),
      sub(tr('图表编号', 'Numbers of Figures'), [
        radio('numbering', tr('全文连续（图 1、图 2）', 'Through the Whole Text (Figure 1, 2)'), !m?.numbering, null), radio('numbering', tr('按章（图 1-1）', 'By Chapter (Figure 1-1)'), m?.numbering === '-', '-'), radio('numbering', tr('按章（图 1.1）', 'By Chapter (Figure 1.1)'), m?.numbering === '.', '.')
      ]), sep,
      cmd('clearFormat', tr('清除样式', 'Clear Format'))
    ]),
    sub(tr('视图(&V)', '&View'), [
      check('toggleSidebar', tr('显示侧边栏', 'Show Sidebar'), m?.sidebarVisible), check('toggleToolbox', tr('显示工具箱', 'Show Toolbox'), m?.toolboxShown), check('toggleMarginNotes', tr('批注和脚注显示在页边', 'Notes in the Margin'), settings.marginNotes), sep,
      radio('outline', tr('大纲', 'Outline'), m?.sidebarMode === 'outline'),
      radio('fileList', tr('文档列表', 'Articles'), m?.sidebarMode === 'files' && m.fileView === 'list'),
      radio('fileTree', tr('文件树', 'File Tree'), m?.sidebarMode === 'files' && m.fileView === 'tree'),
      cmd('searchFiles', tr('在文件夹中搜索', 'Search in Folder')), sep,
      check('readingMode', tr('阅读模式', 'Reading Mode'), m?.readingMode), check('sourceMode', tr('源代码模式', 'Source Code Mode'), m?.sourceMode), sep,
      check('focusMode', tr('专注模式', 'Focus Mode'), m?.focusMode), check('typewriterMode', tr('打字机模式', 'Typewriter Mode'), m?.typewriterMode), sep,
      check('toggleStatusBar', tr('显示状态栏', 'Show Status Bar'), m?.showStatusBar), cmd('wordCount', tr('字数统计窗口', 'Word Count')), sep,
      cmd('fullscreen', tr('切换全屏', 'Toggle Fullscreen')), check('alwaysOnTop', tr('保持窗口在最前端', 'Always on Top'), focused()?.win.isAlwaysOnTop()), sep,
      sub(tr('正文宽度', 'Text Width'), [width(0, tr('由主题决定', 'Set by the Theme')), sep, ...[50, 60, 70, 80, 90].map((n) => width(n, `${n}%`)), width(100, tr('占满', 'Full'))]), sep,
      cmd('zoomReset', tr('实际大小', 'Actual Size')), cmd('zoomIn', tr('放大', 'Zoom In')), cmd('zoomOut', tr('缩小', 'Zoom Out')), sep,
      cmd('nextTab', tr('下一个标签页', 'Next Tab')), cmd('prevTab', tr('上一个标签页', 'Previous Tab')), cmd('nextWindow', tr('应用内窗口切换', 'Switch Between Windows')), sep,
       cmd('devTools', tr('开发者工具', 'Toggle DevTools'))
    ]),
    sub(tr('主题(&T)', '&Themes'), [
      mode('light', tr('白天', 'Day')), mode('dark', tr('黑夜', 'Night')), mode('system', tr('跟随系统', 'Follow the System')), sep,
      sub(tr('白天的主题', 'Day Themes'), themeList(false)), sub(tr('黑夜的主题', 'Night Themes'), themeList(true)), sep,
      cmd('themePanel', tr('主题、宽度与字号…', 'Theme, Width and Text Size…')),
      cmd('openThemeFolder', tr('打开主题文件夹', 'Open Theme Folder'))
    ]),
    sub(tr('帮助(&H)', '&Help'), [
      cmd('quickStart', tr('快速上手', 'Quick Start')), cmd('markdownReference', tr('Markdown 语法参考', 'Markdown Reference')), cmd('skills', tr('给 AI 工具安装写作 skill…', 'Install the Writing Skill for AI Tools…')), sep,
      cmd('checkUpdate', tr('检查更新', 'Check for Updates')), cmd('about', tr('关于', 'About'))
    ])
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** The menu as plain data for a page that draws it. */
export const menuNodes = (menu: Menu): MenuNode[] => menu.items.map((i) => ({
  label: i.label.replace(/\(&\w\)/, '').replace(/&(.)/g, '$1'), mnemonic: /&(\w)/.exec(i.label)?.[1].toLowerCase() ?? '', key: i.accelerator ? String(i.accelerator).replace('Super', 'Win') : '',
  type: i.type as MenuNode['type'], enabled: i.enabled, checked: i.checked, items: i.submenu ? menuNodes(i.submenu) : []
}))
