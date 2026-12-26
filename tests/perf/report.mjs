/** Writes the archive anew from the numbers in `数据`: one document for each version, and 性能档案.md with the last ones side by side. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { rows } from './rows.mjs'

/** How many versions stand side by side. */
const BESIDE = 5
const order = (v) => v.split('.').map((x) => x.padStart(4, '0')).join('.')
const shown = (x, unit) => (x === undefined ? '—' : unit === 's' || unit === '%' ? x.toFixed(1) : x < 10 ? x.toFixed(1) : String(Math.round(x)))
const table = (head, body) => [head, head.map((x, i) => (i && x !== '单位' ? '---:' : ':---')), ...body].map((x) => `| ${x.join(' | ')} |`).join('\n')

/** What failed in one of them only. */
export const failures = (before, now) => rows.flatMap((r) => (!!before.failed[r.id] === !!now.failed[r.id] || !(before.values[r.id] || now.values[r.id]) ? [] : [{ ...r, now: !!now.failed[r.id] }]))
/** What has changed so much that somebody could notice, and more than the rounds differ among themselves. */
export function changes(before, now) {
  return rows.flatMap((r) => {
    const [a, b] = [before.values[r.id], now.values[r.id]]
    if (!a || !b) return []
    const by = b.value - a.value
    // The best of one against the worst of the other: rounds that overlap prove nothing.
    const apart = by > 0 ? Math.min(...b.all) > Math.max(...a.all) : Math.max(...b.all) < Math.min(...a.all)
    return Math.abs(by) >= r.least && Math.abs(by) >= 0.15 * a.value && apart ? [{ ...r, before: a.value, now: b.value, ratio: b.value / a.value }] : []
  })
}
/** Whether two results can be set against each other at all, and if not, why. */
export function unlike(before, now) {
  const why = []
  if (before.documents !== now.documents) why.push('测试文档不是同一份')
  if (before.computer.cpu !== now.computer.cpu) why.push('不是同一台电脑')
  else if (Math.abs(now.computer.yardstick / before.computer.yardstick - 1) > 0.1) why.push(`电脑本身的快慢差了 ${Math.round(100 * Math.abs(now.computer.yardstick / before.computer.yardstick - 1))}%`)
  if (before.computer.refresh !== now.computer.refresh) why.push(`屏幕每秒画的次数不同（${before.computer.refresh} 和 ${now.computer.refresh}）`)
  return why
}
const inWords = (c) => `${c.group}：${c.label}，${shown(c.before, c.unit)} → ${shown(c.now, c.unit)} ${c.unit}`

const compared = (before, now) => {
  const [worse, better] = [changes(before, now).filter((c) => c.ratio > 1).sort((a, b) => b.ratio - a.ratio), changes(before, now).filter((c) => c.ratio < 1).sort((a, b) => a.ratio - b.ratio)]
  const why = unlike(before, now)
  const [broken, mended] = [failures(before, now).filter((x) => x.now), failures(before, now).filter((x) => !x.now)]
  const names = (all) => all.map((x) => `${x.group}：${x.label}`).join('、')
  const list = (title, all) => (all.length ? `${title}\n\n${all.map((c) => `- ${inWords(c)}`).join('\n')}\n\n` : '')
  return (why.length ? `> [!WARNING]\n> 和 ${before.version} 不能直接比：${why.join('，')}。\n\n` : '') + (broken.length ? `**这一版做不成的**：${names(broken)}。\n\n` : '') + (mended.length ? `${before.version} 做不成、现在能做的：${names(mended)}。\n\n` : '') +
    (worse.length || better.length ? list(`比 ${before.version} 慢了或大了的有 ${worse.length} 项：`, worse) + list(`比 ${before.version} 快了或小了的有 ${better.length} 项：`, better) : `和 ${before.version} 相比，没有哪一项的差别大到能感觉出来。\n\n`)
}
const circumstances = (r) => `${r.date} 在 ${r.computer.cpu.replace(/ \d+-Core Processor| CPU| @.*/g, '')}、${r.computer.memory} GB 内存的电脑上量了 ${r.rounds} 轮，取中间的一个，共用 ${Math.round(r.minutes)} min。开始时别的程序占用处理器 ${r.computer.busy}%。`

const code = (s) => '`' + s.replaceAll('`', "'") + '`'
const wrong = (r) => [...rows.filter((x) => r.failed[x.id]).map((x) => `${x.group}，${x.label}：${code(r.failed[x.id])}`), ...r.troubles.map(code)]
function ofVersion(r, before) {
  const groups = [...new Set(rows.map((x) => x.group))]
  const part = (g) => {
    const mine = rows.filter((x) => x.group === g && (r.values[x.id] || r.failed[x.id]))
    if (!mine.length) return ''
    return `## ${g}\n\n` + table(['项目', '单位', '结果', ...r.rounds > 1 ? ['最小', '最大'] : []], mine.map((x) => { if (!r.values[x.id]) return [x.label, x.unit, '**失败**', ...r.rounds > 1 ? ['—', '—'] : []]; const { value, all } = r.values[x.id]; return [x.label, x.unit, shown(value, x.unit), ...r.rounds > 1 ? (all.length > 1 ? [shown(Math.min(...all), x.unit), shown(Math.max(...all), x.unit)] : ['—', '—']) : []] })) + '\n\n'
  }
  return `# ${r.version} 的性能\n\n${circumstances(r)}总的情况见[性能档案](性能档案.md)。\n\n` +
    (before ? `## 和上一份比\n\n${compared(before, r)}` : '') + groups.map(part).join('') +
    (wrong(r).length ? `## 失败的原因\n\n${wrong(r).map((x) => `- ${x}`).join('\n')}\n` : '')
}

function overview(all) {
  const now = all.at(-1), before = all.at(-2), beside = all.slice(-BESIDE)
  const value = (id) => { const r = rows.find((x) => x.id === id); return now.values[id] ? `${shown(now.values[id].value, r.unit)} ${r.unit}` : '—' }
  const main = rows.filter((r) => r.main)
  const failing = rows.filter((r) => now.failed[r.id] && !now.values[r.id])
  return `# 性能档案

最新一份是 ${now.version}（${now.date}）：启动 ${value('start.small')}，打开 62 万字符的长文 ${value('long.open')}，在里面打一个字 ${value('long.type')}。${before ? '' : '这是第一份，以后的版本都和它比。'}

${before ? `## 和 ${before.version} 比\n\n${compared(before, now)}` : ''}## 各个版本

${table(['项目', '单位', ...beside.map((r) => r.version)], main.map((r) => [r.main, r.unit, ...beside.map((v) => (v.failed[r.id] && !v.values[r.id] ? '失败' : shown(v.values[r.id]?.value, r.unit)))]))}

都是越小越好。打字这类操作 20 ms 以内感觉不出来，超过 100 ms 才会觉得发涩。
${failing.length ? `\n**${now.version} 还做不成的**：${failing.map((r) => `${r.group}，${r.label}`).join('；')}。\n` : ''}
每一版量过的全部项目：${all.toReversed().map((r) => `[${r.version}](${r.version}.md)`).join('、')}。

## 怎么量的

- **什么时候**：每次大版本（0.x）发布前量一次，量的是打包好、要发布的那个程序。
- **用什么文档**：\`数据/测试文档.zip\`，内容和“压力测试”最初的那份相同。它不能改，改了以后，新旧版本就没法比了。“压力测试”文件夹可以随便改。
- **怎么算变慢**：差别超过 15%，大到能感觉出来，而且新版最快的一次也比旧版最慢的一次慢，三条都满足才算。
- **打字的时间**：程序处理一次按键要做的全部计算，不含等屏幕刷新的时间。
- **启动的时间**：从程序开始运行，到正文出现在屏幕上。电脑开机后第一次打开会再慢一点。

在项目文件夹里运行 \`node tests/perf/run.mjs release/版本号\` 就会再量一份，这些文档由它生成，手写进去的内容会被覆盖。
`
}

/** Gives back what a person at the console should know. */
export function report(into) {
  const data = join(into, '数据')
  if (!existsSync(data)) return ['nothing has been measured yet']
  const all = readdirSync(data).filter((x) => x.endsWith('.json')).map((x) => JSON.parse(readFileSync(join(data, x), 'utf8'))).sort((a, b) => (order(a.version) < order(b.version) ? -1 : 1))
  if (!all.length) return ['nothing has been measured yet']
  all.forEach((r, i) => writeFileSync(join(into, r.version + '.md'), ofVersion(r, all[i - 1]).trimEnd() + '\n'))
  writeFileSync(join(into, '性能档案.md'), overview(all))
  const now = all.at(-1), before = all.at(-2)
  return [`written: ${join(into, '性能档案.md')}`, ...before ? [...unlike(before, now).map((x) => 'not comparable: ' + x), ...failures(before, now).map((x) => `${x.now ? 'FAILS NOW' : 'works now'}  ${x.group}：${x.label}`), ...changes(before, now).map((c) => `${c.ratio > 1 ? 'SLOWER' : 'better'}  ${inWords(c)}`)] : []]
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) for (const x of report(resolve(process.argv[2] ?? join(import.meta.dirname, '../../md_test/性能测试')))) console.log(x)
