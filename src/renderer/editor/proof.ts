/**
 * What somebody would mark who reads a technical text in Chinese for the last time: punctuation of the other script,
 * numbers that stick to their unit, words written twice, brackets without their other half, and one word in several
 * spellings. Only prose is read, not code, formulas or addresses. Pure, without a browser, and nothing leaves the
 * computer. It only finds; whether something is changed is for the author to say, one by one or all of a kind at once, so
 * a rule may be wrong at times, but one that is wrong often is worse than none.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { tr } from '../../shared/i18n'
import { headingFor, slug } from '../../shared/outline'
import { collectHeadings } from './headings'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import type { End } from './loose-ends'
import { perBlock } from './per-block'

/** `number`: figures and tables that are spoken of by a number, see `mentions.ts`. `end`: what is still open, see `loose-ends.ts`; it is no mistake and never listed among the others. */
export type Rule = 'number' | 'punct' | 'quote' | 'space' | 'repeat' | 'pair' | 'term' | 'end'
export const RULES: Rule[] = ['number', 'punct', 'quote', 'space', 'repeat', 'pair', 'term', 'end']
/** Those that can be put right all at once. The others need somebody to read what is around them. */
export const AT_ONCE: Rule[] = ['number', 'punct', 'quote', 'term', 'space']
export interface Edit { from: number; to: number; text: string }
export interface Issue {
  rule: Rule
  from: number
  to: number
  /** What to change, or nothing where only the author can know. */
  edits: Edit[]
  /** What is there, and what it would be. */
  text: string
  now: string
  why: string
  before: string
  after: string
  /** The same for the same words in the same place, by which it is left alone once somebody has said so. */
  id: string
  /** For a word in several spellings: which one, and how often each is there. */
  term?: { key: string; forms: [string, number][] }
  /** What is there may be meant, or links lead to this heading by its words: not to be changed together with the others. */
  unsure?: true
  /** What is still open there. */
  end?: End
}
/** What is put right when all of its kind are. */
export const atOnce = (x: Issue): boolean => AT_ONCE.includes(x.rule) && x.edits.length > 0 && !x.unsure

/** The text as it is read, with the place of each letter in the Markdown. */
export interface Prose { text: string; at: number[]; end: number[] }
/** Stands for a formula, code, a picture or an address. */
const OBJECT = '\ufffc'

export function proseOf(raw: string, nodes: InlineNode[]): Prose {
  const out: Prose = { text: '', at: [], end: [] }
  const put = (c: string, from: number, to: number) => { for (let i = 0; i < c.length; i++) { out.text += c[i]; out.at.push(from); out.end.push(to) } }
  const plain = (from: number, to: number) => { for (let i = from; i < to; i++) put(raw[i], i, i + 1) }
  const run = (list: InlineNode[], from: number, to: number) => {
    let pos = from
    for (const x of list) {
      plain(pos, x.from)
      pos = x.to
      switch (x.type) {
        case 'comment': case 'footnote': break
        case 'htmltag': if (x.value === 'br') put('\n', x.from, x.to); else if (x.value === 'img') put(OBJECT, x.from, x.to); break
        case 'break': put('\n', x.from, x.to); break
        case 'escape': put(raw[x.from + 1], x.from, x.to); break
        case 'entity': put([...x.value ?? ''].length === 1 && x.value!.length === 1 ? x.value! : OBJECT, x.from, x.to); break
        case 'code': case 'math': case 'image': case 'autolink': case 'url': case 'emoji': case 'ref': put(OBJECT, x.from, x.to); break
        default: run(x.children, x.openEnd, x.closeStart)
      }
    }
    plain(pos, to)
  }
  run(nodes, 0, raw.length)
  return out
}

const HAN = /\p{Script=Han}/u
/** Chinese before or after a sign: a character, or a sign that only Chinese has. */
const isZh = (c: string | undefined): boolean => !!c && (HAN.test(c) || /[，。；：？！、“”‘’（）《》【】「」『』]/.test(c))
const FULL: Record<string, string> = { ',': '，', ';': '；', ':': '：', '?': '？', '!': '！', '.': '。' }

type Add = (rule: Rule, from: number, to: number, changes: [number, number, string][], why: string, shown?: [number, number], unsure?: boolean) => void

function punctuation({ text, at, end }: Prose, add: Add): void {
  if (!HAN.test(text)) return
  const mixed = () => tr('中文里用全角标点', 'Chinese takes full-width punctuation')
  for (const m of text.matchAll(/ *([,;:?!.]+) */g)) {
    const signs = m[1]
    const start = m.index + m[0].indexOf(signs)
    const [before, next] = [text[m.index - 1], text[m.index + m[0].length]]
    const zh = isZh(before)
    if (/^\.{3,}$/.test(signs)) { if (zh) add('punct', m.index, start + signs.length, [[m.index, start + signs.length, '……']], tr('省略号是六个点', 'The Chinese ellipsis has six dots')); continue }
    // `:=`, `!=`, `::`, `?:` are no punctuation.
    if (signs.length > 1 && !/^([!?])[!?]*$/.test(signs) || next === '=' || before === '=') continue
    const spaced = m[0].length > start - m.index + signs.length
    const wrong = signs[0] === '.' ? zh && (!next || next === '\n' || spaced || isZh(next))
      : signs === ',' || signs === ':' ? zh || !!before && before !== '\n' && isZh(next) : zh
    if (!wrong || !before) continue
    add('punct', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, [...signs].map((c) => FULL[c]).join('') + (next === undefined || next === '\n' ? m[0].slice(start - m.index + signs.length) : '')]], mixed())
  }
  for (const m of text.matchAll(/。{3,}/g)) add('punct', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, '……']], tr('省略号是六个点', 'The Chinese ellipsis has six dots'))
  for (const m of text.matchAll(/([，、；：。])\1+|[，、；：。]{2,}/g)) {
    if (/^。{3,}$/.test(m[0])) continue
    add('punct', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, ['。', '；', '：', '，', '、'].find((c) => m[0].includes(c))!]], tr('标点重复', 'Punctuation twice'))
  }
  for (const m of text.matchAll(/[Ａ-Ｚａ-ｚ０-９]+/g)) add('punct', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, m[0].normalize('NFKC')]], tr('字母和数字用半角', 'Letters and digits are half-width'))
  for (const m of text.matchAll(/(?<=[^\s]) +(?=[，。；：！？、）》】])|(?<=[，。；：！？、（《【]) +(?=[^\s])/g)) {
    // Beside a sign of Markdown it may be there for that: without it, others do not take `**……。**` for bold.
    if (at[m.index] !== end[m.index - 1] || at[m.index + m[0].length] !== end[m.index + m[0].length - 1]) continue
    // Shown with its neighbours: a space alone cannot be seen.
    add('punct', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, '']], tr('全角标点旁边不空格', 'No space beside full-width punctuation'), [m.index - 1, m.index + m[0].length + 1])
  }
}

const UNITS = ('ms us µs μs ns ps min Hz kHz MHz GHz mV µV μV uV kV mA µA μA uA nA mW µW kW MW mΩ kΩ MΩ Ω pF nF µF μF uF mF nH µH μH uH mH mm cm dm km µm μm um nm mg µg μg ug kg Pa hPa kPa MPa GPa kJ kN mN dB dBm dBi ' +
  'bit bps kbps Mbps Gbps KB MB GB TB kB rpm rad mrad deg lx lm mol mL ml ℃ °C °F V A W N J F H m s g h L').split(' ')
/** As often no unit: 20H is a number, 2N twice N, 3F a floor. */
const MAY_BE_NONE = /^[HFNJhL]$/
const UNIT = `(?:${[...UNITS].sort((a, b) => b.length - a.length).join('|')})(?:[²³]|\\^-?\\d)?`
// Not in the names of parts and versions (STM32F4, v1.5, 802.11), nor where something goes on behind it (3V3, 8B/10B).
const QUANTITY = new RegExp(`(?<![A-Za-z0-9_#\\\\/.]|[A-Za-z]-)(\\d+(?:\\.\\d+)?)(${UNIT}(?:[/·]${UNIT})*)(?![A-Za-z0-9_²³])`, 'g')
function spaces({ text }: Prose, add: Add): void {
  for (const m of text.matchAll(QUANTITY)) {
    const [, number, unit] = m
    // Table 2A, option 3h, the 1980s.
    if (unit.length === 1 && (/(?:表|图|式|第|附录|附件|方案|型号|版|节|章|步骤|选项|编号|引脚|table|figure|fig\.?|step|option)\s*$/i.test(text.slice(Math.max(0, m.index - 8), m.index)) || unit === 's' && /^(?:19|20)?\d0$/.test(number) && /^(?:\s*年代)/.test(text.slice(m.index + m[0].length)) || /^(?:19|20)\d0$/.test(number) && unit === 's')) continue
    if (/^802\.\d+$/.test(number)) continue
    const at = m.index + number.length
    add('space', m.index, m.index + m[0].length, [[at, at, ' ']], tr('数字和单位之间空一格', 'A space between number and unit'), undefined, MAY_BE_NONE.test(unit) && !number.includes('.'))
  }
}

/** Little words that hardly ever stand twice in a row. Where the first is the end of another word (为了|了解), they do. */
const TWICE = new RegExp(['的的(?!确)', '(?<!不)了了(?![之无解结却断然])', '是是(?![非否])', '(?<![存现实所内外潜自正])在在', '(?<![总饱调温中柔缓暖亲共混])和和(?![气平美睦谐])', '(?<![参赋给授])与与(?!否)', '或或', '把把', '(?<!棉)被被', '(?<![服顺跟自])从从(?!容)',
  '(?<![自理缘原])由由', '让让', '而而', '(?<![而并况尚])且且', '也也', '(?<![成首古旧])都都', '(?<!成)就就', '(?<![合兼归])并并', '(?<![规原法准否细])则则', '于于', '不不', '我我', '你你', '这这', '那那', '(?<!其)它它', '(?<![以涉普])及及(?![时其])'].join('|'), 'g')
const MAY_REPEAT = /^(?:[一每越].*|研究|讨论|考虑|商量|了解|学习|休息|收拾|放松|尝试|体验|沟通|交流|介绍|整理|调整|很多|非常|许多|好多|十分|特别)$/
function repeats({ text }: Prose, add: Add): void {
  const twice = () => tr('重复的字', 'Written twice')
  for (const m of text.matchAll(TWICE)) add('repeat', m.index, m.index + 2, [[m.index, m.index + 2, m[0][0]]], twice())
  for (const m of text.matchAll(/(\p{Script=Han}{2,8})\1/gu)) if (!/^(.)\1+$/u.test(m[1]) && !MAY_REPEAT.test(m[1])) add('repeat', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, m[1]]], twice())
  for (const m of text.matchAll(/(?<![\w.-])([A-Za-z]{2,})\s+\1(?![\w-])/gi)) if (!/^(?:that|had|bye|ha)$/i.test(m[1])) add('repeat', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, m[1]]], twice())
}

const CLOSES: Record<string, string> = { ')': '(', '）': '(', ']': '[', '】': '【', '》': '《', '」': '「', '』': '『' }
const NUMBERED = /(?:^|[\s，。；：、,;:（(])(?:\d{1,3}|[a-zA-Z]|[一二三四五六七八九十]{1,3}|[ivx]{1,4})$/
function pairs({ text }: Prose, add: Add): void {
  const alone = (i: number, zh: string, en: string) => add('pair', i, i + 1, [], tr(zh, en))
  const open: { sign: string; at: number }[] = []
  for (const m of text.matchAll(/[()（）[\]【】《》「」『』]/g)) {
    const [c, i] = [m[0], m.index]
    const wanted = CLOSES[c]
    if (!wanted) { open.push({ sign: c === '（' ? '(' : c, at: i }); continue }
    const top = open.at(-1)
    const inside = top && text.slice(top.at + 1, i)
    // [0, 1) is an interval.
    if (top && (top.sign === wanted || '(['.includes(top.sign) && '(['.includes(wanted) && !HAN.test(inside!))) {
      open.pop()
      if (wanted !== '(' || top.sign !== '(') continue
      const [a, b] = [text[top.at], c]
      const chinese = HAN.test(inside!)
      if (a === '(' === (b === ')') && !(a === '(' && chinese)) continue
      const full = chinese || isZh(text[top.at - 1]?.trim() || text[top.at - 2])
      // A space beside a full-width bracket is one too many.
      const [from, to] = [full && text[top.at - 1] === ' ' && isZh(text[top.at - 2]) ? top.at - 1 : top.at, full && text[i + 1] === ' ' && isZh(text[i + 2]) ? i + 2 : i + 1]
      add(a === '(' === (b === ')') ? 'punct' : 'pair', from, to, [[from, top.at + 1, full ? '（' : '('], [i, to, full ? '）' : ')']], a === '(' === (b === ')') ? tr('括号里是中文，用全角', 'Chinese in brackets takes full-width ones') : tr('括号一边全角、一边半角', 'One bracket is full-width, the other is not'))
      continue
    }
    // 1) and a) begin the items of a list.
    if (wanted === '(' && NUMBERED.test(text.slice(Math.max(0, i - 6), i))) continue
    // One of those that are open is meant: what stands above it has lost its other half.
    const k = open.findLastIndex((x) => x.sign === wanted)
    if (k < 0) { alone(i, '缺少左半边', 'Its left half is missing'); continue }
    for (const x of open.splice(k).slice(1)) alone(x.at, '缺少右半边', 'Its right half is missing')
  }
  for (const x of open) alone(x.at, '缺少右半边', 'Its right half is missing')

  const quotes = [...text.matchAll(/[“”]/g)]
  const wrong = quotes.filter((m, i) => m[0] !== '“”'[i % 2])
  if (quotes.length % 2 === 0) for (const m of wrong) add('pair', m.index, m.index + 1, [[m.index, m.index + 1, m[0] === '“' ? '”' : '“']], tr('引号的方向反了', 'The quotation mark points the wrong way'))
  else {
    // The first that has no partner beside it.
    const lost = quotes.find((m, i) => (m[0] === '“' ? quotes[i + 1]?.[0] !== '”' : quotes[i - 1]?.[0] !== '“'))
    if (lost) alone(lost.index, lost[0] === '“' ? '缺少右引号' : '缺少左引号', lost[0] === '“' ? 'Its closing mark is missing' : 'Its opening mark is missing')
  }
  // Behind a number it stands for inches or seconds, unless it ends what is quoted.
  const straight = [...text.matchAll(/"/g)].filter((m, i, all) => !/\d/.test(text[m.index - 1] ?? '') || i % 2 && !/\d/.test(text[all[i - 1].index - 1] ?? ''))
  if (straight.length % 2 === 0) for (let i = 0; i < straight.length; i += 2) {
    const [a, b] = [straight[i].index, straight[i + 1].index]
    if (HAN.test(text.slice(a, b)) && !text.slice(a, b).includes('\n')) add('quote', a, b + 1, [[a, a + 1, '“'], [b, b + 1, '”']], tr('中文用弯引号', 'Chinese takes curved quotation marks'))
  }
}

/** Always wrong, or as good as: characters that look or sound alike. */
const TYPOS: [RegExp, string][] = ([['阀值', '阈值'], ['座标', '坐标'], ['图象', '图像'], ['象素', '像素'], ['帐号', '账号'], ['帐户', '账户'], ['部份(?!额)', '部分'], ['按装(?![配置载入订箱车])', '安装'], ['布署', '部署'], ['重迭', '重叠'], ['迭加', '叠加'], ['复盖', '覆盖'], ['磨擦', '摩擦'],
  ['既使(?![用得其能])', '即使'], ['即然', '既然'], ['由其(?=是|在|对|当|重要|明显|适合)', '尤其'], ['(?<![叫当称])做为', '作为'], ['兰牙', '蓝牙'], ['兰色', '蓝色'], ['松驰', '松弛'], ['幅射', '辐射'], ['震荡器', '振荡器'], ['付作用', '副作用'], ['粘帖', '粘贴'], ['收索', '搜索'], ['搜素', '搜索'],
  ['登陆(?=账号|系统|网站|密码|页面|界面|名|后台|账户)', '登录'], ['必需(?=要)', '必须'], ['以经(?![过由历济营典验])', '已经'], ['己经', '已经'], ['巳经', '已经'], ['自已(?!经)', '自己'], ['因该', '应该'], ['一至(?=的|性|地)', '一致'], ['末知', '未知'], ['未端', '末端'], ['侯选', '候选'], ['时侯', '时候'],
  ['侧试', '测试'], ['检侧', '检测'], ['测式', '测试'], ['甚致', '甚至'], ['导至', '导致'], ['好象', '好像']] as const).map(([re, right]) => [new RegExp(re, 'g'), right])
function typos({ text }: Prose, add: Add): void {
  for (const [re, right] of TYPOS) for (const m of text.matchAll(re)) add('term', m.index, m.index + m[0].length, [[m.index, m.index + m[0].length, right]], tr('多半是错字', 'Most likely a wrong character'))
}

/** Words that are written in more than one way. Which is right does not matter, but it should be the same one throughout. */
const FORMS = [['其他', '其它'], ['登录', '登陆'], ['启动', '起动'], ['唯一', '惟一'], ['撤销', '撤消'], ['想象', '想像'], ['卡尔曼', '卡曼'], ['振荡', '震荡'], ['默认', '缺省'], ['粘贴', '黏贴'], ['程序', '程式'], ['软件', '软体'], ['网络', '网路']]
const FORM = new RegExp(FORMS.flat().join('|'), 'g')
const FORM_KEY = new Map(FORMS.flatMap((all) => all.map((x) => [x, all[0]])))
const PROPER = new Map(['GitHub', 'GitLab', 'JavaScript', 'TypeScript', 'Markdown', 'Linux', 'Windows', 'macOS', 'Wi-Fi', 'Bluetooth', 'MATLAB', 'Simulink', 'Python', 'LaTeX', 'FreeRTOS', 'Node.js', 'PyTorch', 'TensorFlow', 'OpenCV', 'MySQL', 'JSON', 'YAML', 'HTML', 'URL', 'USB'].map((x) => [keyOf(x), x]))
const UNIT_WORDS = new Set(UNITS.map((x) => x.toLowerCase()))
function keyOf(word: string): string { return word.toLowerCase().replaceAll('-', '') }

/** Words of a sentence in English, and two that are not one: a Mac has a MAC address. */
const NO_TERM = new Set('a an the it is in on of to we one with and or for by from as at if this that are be not can no so our its mac'.split(' '))

interface Word { key: string; text: string; from: number; to: number; prose: Prose; base: number }
/** The words that could be spelled in another way elsewhere. Letters count only within Chinese, where they are terms. */
function wordsOf(prose: Prose, base: number, out: Word[]): void {
  const { text } = prose
  for (const m of text.matchAll(FORM)) out.push({ key: FORM_KEY.get(m[0])!, text: m[0], from: m.index, to: m.index + m[0].length, prose, base })
  if (!HAN.test(text)) return
  for (const m of text.matchAll(/(?<![A-Za-z0-9_./\\@#$%&~-])[A-Za-z][A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?![A-Za-z0-9_\\/@(]|\.[A-Za-z0-9])/g)) {
    const [word, from, to] = [m[0], m.index, m.index + m[0].length]
    if (UNIT_WORDS.has(word.toLowerCase()) || NO_TERM.has(word.toLowerCase())) continue
    // At the edge of an English sentence that is quoted.
    if (/^ +[A-Za-z][\w-]*,? +[a-z]/.test(text.slice(to, to + 40)) || /[a-z],? +[A-Za-z][\w-]* +$/.test(text.slice(Math.max(0, from - 40), from))) continue
    const [before, after] = [text.slice(0, from).trimEnd().at(-1), text.slice(to).trimStart()[0]]
    if (!isZh(before) && !isZh(after)) continue
    // Any word has a capital at the beginning of a sentence.
    if (/^[A-Z][a-z]+$/.test(word) && (!before || /[。！？\n.]/.test(before) || text.slice(0, from).trimEnd() === '')) continue
    out.push({ key: keyOf(word), text: word, from, to, prose, base })
  }
}

export function context({ text }: Prose, from: number, to: number): [string, string] {
  let start = Math.max(0, from - 12)
  // No half words and numbers.
  if (/[\w.]/.test(text[start - 1] ?? '')) while (start < from && /[\w.]/.test(text[start])) start++
  return [text.slice(start, from).replaceAll(OBJECT, '□').split('\n').at(-1)!, text.slice(to, to + 16).replaceAll(OBJECT, '□').split('\n')[0]]
}

/** Everything in one top-level block, counted from its start. */
const inBlock = perBlock((block, opts) => {
  const issues: Issue[] = []
  const words: Word[] = []
  const leads: string[] = []
  const look = (node: PMNode, at: number) => {
    if (!node.isTextblock || node.type.spec.code || !node.content.size) return
    const raw = node.textContent
    const tree = parseInline(raw, opts)
    const prose = proseOf(raw, tree)
    if (raw.includes('](#')) leadsOf(tree, leads)
    if (!prose.text.trim()) return
    const base = at + 1
    const found: Issue[] = []
    const add: Add = (rule, from, to, changes, why, shown = [from, to], unsure = false) => {
      const edits = changes.map(([a, b, text]): Edit => ({ from: base + (prose.at[a] ?? raw.length), to: base + (b > a ? prose.end[b - 1] : prose.at[a] ?? raw.length), text }))
      // Signs of Markdown between the letters would go with them.
      const whole = changes.every(([a, b]) => { for (let i = a + 1; i < b; i++) if (prose.at[i] !== prose.end[i - 1]) return false; return true })
      const [a, b] = [Math.max(0, shown[0]), Math.min(prose.text.length, shown[1])]
      let now = ''
      let pos = a
      for (const [x, y, text] of changes) { now += prose.text.slice(pos, x) + text; pos = y }
      const [before, after] = context(prose, a, b)
      const text = prose.text.slice(a, b).replaceAll(OBJECT, '□')
      found.push({ rule, from: base + prose.at[from], to: base + prose.end[to - 1], edits: whole ? edits : [], text, now: (now + prose.text.slice(pos, b)).replaceAll(OBJECT, '□'), why, before, after, id: `${rule}|${before.slice(-4)}|${text}|${after.slice(0, 4)}`, ...(unsure ? { unsure } : {}) })
    }
    for (const rule of [punctuation, pairs, spaces, repeats, typos]) rule(prose, add)
    // Of two things in one place one is enough; changed one after the other they would get in each other's way.
    found.sort((a, b) => a.from - b.from || b.to - a.to)
    let end = -1
    for (const x of found) {
      const clash = x.from < end && issues.some((y) => y.from < x.to && x.from < y.to && y.edits.some((e) => x.edits.some((f) => e.from < f.to && f.from < e.to || e.from === f.from)))
      if (clash) continue
      issues.push(x)
      end = Math.max(end, x.to)
    }
    wordsOf(prose, base, words)
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
  return { issues, words, leads }
})

function leadsOf(nodes: InlineNode[], out: string[]): void {
  for (const x of nodes) { if (x.type === 'link' && x.href?.startsWith('#')) out.push(x.href.slice(1)); leadsOf(x.children, out) }
}

/** `choice`: which spelling of a word the author has decided for, by its key. */
export function proofread(doc: PMNode, opts: InlineOptions, choice: ReadonlyMap<string, string> = new Map()): Issue[] {
  const out: Issue[] = []
  const words = new Map<string, { forms: Map<string, number>; all: { word: Word; offset: number }[] }>()
  const linked = new Set<string>()
  doc.forEach((block, offset) => {
    if (block.type.spec.code) return
    const { issues, words: here, leads } = inBlock(block, opts)
    for (const x of leads) linked.add(x)
    for (const x of issues) out.push({ ...x, from: x.from + offset, to: x.to + offset, edits: x.edits.map((e) => ({ ...e, from: e.from + offset, to: e.to + offset })) })
    for (const word of here) {
      let w = words.get(word.key)
      if (!w) words.set(word.key, w = { forms: new Map(), all: [] })
      w.forms.set(word.text, (w.forms.get(word.text) ?? 0) + 1)
      w.all.push({ word, offset })
    }
  })
  for (const [key, { forms, all }] of words) {
    if (forms.size < 2) continue
    const capitals = (s: string) => s.replace(/[^A-Z]/g, '').length
    const list = [...forms].sort(([a, x], [b, y]) => y - x || capitals(b) - capitals(a) || FORMS.findIndex((f) => f[0] === b) - FORMS.findIndex((f) => f[0] === a))
    const known = [choice.get(key), PROPER.get(key)].find((x) => x && forms.has(x))
    const right = known ?? list[0][0]
    for (const { word: { text, from, to, prose, base }, offset } of all) {
      if (text === right) continue
      const [a, b] = [base + offset + prose.at[from], base + offset + prose.end[to - 1]]
      const [before, after] = context(prose, from, to)
      out.push({ rule: 'term', from: a, to: b, edits: b - a === to - from ? [{ from: a, to: b, text: right }] : [], text, now: right, why: tr('同一个词有几种写法：', 'One word in several spellings: ') + list.map(([x, n]) => `${x} ${n}`).join(tr('，', ', ')), before, after, id: `term|${key}|${text}`, term: { key, forms: list }, ...(known || forms.get(right)! >= 2 * forms.get(text)! && !otherThing(text, right) ? {} : { unsure: true as const }) })
    }
  }
  if (linked.size) {
    const headings = collectHeadings(doc, opts)
    const at = new Set([...linked].flatMap((x) => headingFor(headings, x)?.pos ?? []))
    for (const x of out) {
      if (x.unsure || !x.edits.length) continue
      const $at = doc.resolve(x.from)
      if (!at.has($at.before($at.depth)) || !$at.parent.isTextblock) continue
      const { textContent } = $at.parent
      const now = x.edits.toSorted((a, b) => b.from - a.from).reduce((s, e) => s.slice(0, e.from - $at.start()) + e.text + s.slice(e.to - $at.start()), textContent)
      if (slug(now) !== slug(textContent)) { x.unsure = true; x.why += tr('。有链接指向这个标题，改了要一起改链接', '. A link leads to this heading and has to be changed as well') }
    }
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to)
}

/** CNT may be a signal beside a variable cnt. The other way round it is an IMU that somebody has typed in a hurry. */
const otherThing = (text: string, right: string): boolean => text === right.toUpperCase() && right === right.toLowerCase()

const meet = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to

/**
 * Puts right all of one kind, except what somebody has ignored. Returns how many there were, and what is ignored by its
 * new name: that is made of the words around it, and those may have changed.
 */
export function putRight(tr: Transaction, rule: Rule, opts: InlineOptions, choice: ReadonlyMap<string, string>, ignored: (x: Issue) => boolean): { count: number; ignored: string[] } {
  let kept = proofread(tr.doc, opts, choice).filter(ignored).map(({ rule, from, to }) => ({ rule, from, to }))
  const left = (x: Issue) => ignored(x) || kept.some((k) => k.rule === x.rule && meet(k, x))
  let count = 0
  // Of two that meet, the second is seen again once the first is done. That ends by itself; the limit is for a rule that goes
  // in circles. Of words there is one round only, as each change makes the usual spelling more usual.
  for (let round = 0; round < (rule === 'term' ? 1 : 5); round++) {
    let end = -1
    const now = proofread(tr.doc, opts, choice).filter((x) => {
      if (x.rule !== rule || !atOnce(x) || x.from < end || left(x)) return false
      end = x.to
      return true
    })
    if (!now.length) break
    count += now.length
    const step = tr.mapping.maps.length
    for (const e of now.flatMap((x) => x.edits).sort((a, b) => b.from - a.from)) if (e.text) tr.insertText(e.text, e.from, e.to); else tr.delete(e.from, e.to)
    const moved = tr.mapping.slice(step)
    kept = kept.map((k) => ({ ...k, from: moved.map(k.from, 1), to: moved.map(k.to, -1) }))
  }
  return { count, ignored: count ? proofread(tr.doc, opts, choice).filter((x) => !ignored(x) && left(x)).map((x) => x.id) : [] }
}
