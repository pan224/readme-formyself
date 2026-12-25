/** Command line of the checker: `node check.mjs file.md …`. Ends with 1 if something is broken. */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { setLocale } from '../shared/i18n'
import { check, type Disk, type Level } from './check'

const NAMES: Record<Level, string> = { error: '错误', warn: '注意', hint: '建议', proof: '校对' }
/** So many of one kind say enough. */
const MOST = 25

setLocale('zh')
const args = process.argv.slice(2)
const files = args.filter((a) => !a.startsWith('--'))
if (!files.length) {
  console.log('用法：node check.mjs 文档.md [更多.md] [--no-proof]\n用 Cinnabar 编辑器自己的解析器检查文档：公式、引用、链接、图片、表格、HTML，以及中文校对（--no-proof 关掉）。只读，不改文件。')
  process.exit(2)
}
let broken = false
for (const file of files) {
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { console.log(`${file}：读不到`); broken = true; continue }
  const dir = dirname(resolve(file))
  const disk: Disk = {
    exists: (path) => existsSync(resolve(dir, path)),
    read: (path) => { try { return readFileSync(resolve(dir, path), 'utf8') } catch { return null } }
  }
  const found = check(text, disk, !args.includes('--no-proof'))
  console.log(found.length ? `${file}：` : `${file}：没有发现问题`)
  for (const level of ['error', 'warn', 'hint', 'proof'] as Level[]) {
    const own = found.filter((f) => f.level === level)
    for (const f of own.slice(0, MOST)) console.log(`  第 ${f.line} 行 ${NAMES[level]}：${f.text}`)
    if (own.length > MOST) console.log(`  …还有 ${own.length - MOST} 条${NAMES[level]}`)
  }
  broken ||= found.some((f) => f.level === 'error')
}
process.exitCode = broken ? 1 : 0
