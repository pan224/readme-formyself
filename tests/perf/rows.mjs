/** What is measured, in the order of the archive. `least` is the difference below which nobody would notice, whatever it is in per cent; `main` puts a row into the overview. */
const documents = [
  ['long', '长文，62 万字符'], ['formulas', '2000 条公式'], ['pictures', '500 张图片'], ['tables', '102 张表格'], ['diagrams', '150 张图表'], ['code', '两万行代码'], ['odd', '极端写法']
]
/** The same for each of the documents. */
const each = [
  ['open', '打开', 'ms', 40], ['ready', '后台准备好', 'ms', 300], ['type', '打一个字', 'ms', 3], ['enter', '按一次回车', 'ms', 5], ['scroll', '翻一页', 'ms', 4], ['worst', '翻页时最慢的一帧', 'ms', 25],
  ['source', '进源代码模式', 'ms', 40], ['back', '回到页面', 'ms', 40], ['width', '改正文宽度', 'ms', 30], ['night', '换到黑夜', 'ms', 40], ['save', '保存', 'ms', 30], ['html', '导出 HTML', 'ms', 150], ['pdf', '导出 PDF', 's', 1], ['memory', '占用内存', 'MB', 40]
]
/** More of single documents: the slow places that are known, and what they are there for. */
const own = {
  long: [['find', '查找一个词，数完全部', 'ms', 30], ['clear', '全选删除', 'ms', 40], ['restore', '撤销，全部回来', 'ms', 60], ['outline', '显示大纲', 'ms', 40], ['proof', '校对全文', 'ms', 60]],
  formulas: [['insert', '最前面插一条，后面全部重编号', 'ms', 30]],
  pictures: [['remove', '删掉第一张，后面全部重编号', 'ms', 30]],
  tables: [['cell', '在两千行的表里打一个字', 'ms', 12], ['row', '给两千行的表加一行', 'ms', 40]],
  code: [['line', '在两万行中间打一个字', 'ms', 3]]
}
const main = { 'long.open': '打开 62 万字符的长文', 'long.type': '在长文里打一个字', 'long.pdf': '长文导出 PDF', 'formulas.insert': '2000 条公式前面插一条', 'pictures.open': '打开 500 张图片的文档', 'tables.cell': '在两千行的表里打一个字', 'diagrams.open': '打开 150 张图表的文档', 'odd.type': '在十万字的一段里打字' }

const row = (group, id, [, label, unit, least]) => ({ id, group, label, unit, least, main: main[id] })
export const rows = [
  { id: 'start.small', group: '启动', label: '打开一篇短文档，到看见正文', unit: 'ms', least: 60, main: '启动' },
  { id: 'start.long', group: '启动', label: '打开 62 万字符的长文，到看见正文', unit: 'ms', least: 80, main: '启动并打开长文' },
  ...documents.flatMap(([doc, name]) => [...each, ...own[doc] ?? []].map((x) => row(name, `${doc}.${x[0]}`, x))),
  { id: 'folder.tree', group: '一千篇文档的文件夹', label: '列出文件树', unit: 'ms', least: 40 },
  { id: 'folder.links', group: '一千篇文档的文件夹', label: '找出相关文档', unit: 'ms', least: 80, main: '在一千篇里找相关文档' },
  { id: 'folder.quick', group: '一千篇文档的文件夹', label: '快速打开，找到一篇', unit: 'ms', least: 40 },
  { id: 'folder.search', group: '一千篇文档的文件夹', label: '搜索全部内容', unit: 'ms', least: 80, main: '搜索一千篇的内容' },
  { id: 'folder.rename', group: '一千篇文档的文件夹', label: '改名，一千篇里的链接跟着改', unit: 's', least: 0.5, main: '改名，一千篇里的链接跟着改' },
  { id: 'memory.start', group: '内存和空闲', label: '刚启动', unit: 'MB', least: 25, main: '刚启动占用内存' },
  { id: 'memory.all', group: '内存和空闲', label: '七份测试文档都开着', unit: 'MB', least: 120 },
  { id: 'idle.cpu', group: '内存和空闲', label: '放着不动时占用一个核', unit: '%', least: 1 },
  { id: 'size.setup', group: '大小', label: '安装包', unit: 'MB', least: 2 },
  { id: 'size.update', group: '大小', label: '更新时下载的小包', unit: 'MB', least: 0.3, main: '更新时下载' },
  { id: 'size.installed', group: '大小', label: '安装后', unit: 'MB', least: 5 }
]
