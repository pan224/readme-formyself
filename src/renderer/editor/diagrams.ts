import { tr } from '../../shared/i18n'
import type { Settings } from '../../shared/types'

/** What draws diagrams, by the setting that switches it off, with the languages of its code blocks. Each is loaded when a document needs it. */
const PLUGINS = { mermaid: ['mermaid'], wavedrom: ['wavedrom'], flowcharts: ['flow', 'flowchart', 'sequence'] } as const

/** Languages of code blocks that can be drawn. */
export const DIAGRAMS: ReadonlySet<string> = new Set(Object.values(PLUGINS).flat())
/** To begin with, for the menu: what is there can be changed sooner than the signs be remembered. */
export const starters = (): Record<string, [lang: string, code: string]> => ({
  wave: ['wavedrom', `{ signal: [
  { name: "clk",   wave: "p......." },
  { name: "valid", wave: "0.1..0.." },
  { name: "data",  wave: "x.345x..", data: ["D0", "D1", "D2"] },
  { name: "ready", wave: "01......" }
], head: { text: "${tr('标题', 'Title')}", tick: 0 } }`],
  timing: ['wavedrom', `{ signal: [
  { name: "CLK",  wave: "p...." },
  { name: "DIN",  wave: "x=x=x", times: [3, 6.2, 13, 16.2], data: ["D0", "D1"] },
  { name: "DOUT", wave: "==.=.", shift: ["0.8ns", "2.6ns"], data: ["Q0", "Q1", "Q2"] }
],
timing: [
  { name: "tSU", text: "${tr('建立时间', 'Setup time')}", from: "DIN edge 1", to: "CLK rise 2", min: 1.5 },
  { name: "tH", text: "${tr('保持时间', 'Hold time')}", from: "CLK rise 2", to: "DIN edge 2", min: 0.8 },
  { name: "tCO", text: "${tr('时钟到输出', 'Clock to output')}", from: "CLK rise 2", to: "DOUT edge 1 max", min: 0.8, max: 2.6 }
],
config: { cycle: "5ns" }, head: { text: "${tr('标题', 'Title')}", time: true } }`],
  register: ['wavedrom', `{ reg: [
  { bits: 1, name: "EN" },
  { bits: 3, name: "MODE", type: 5 },
  { bits: 4 },
  { bits: 8, name: "DIV" }
] }`],
  flow: ['mermaid', tr('graph LR\n  A[开始] --> B{条件}\n  B -->|是| C[继续]\n  B -->|否| D[结束]', 'graph LR\n  A[Start] --> B{Condition}\n  B -->|yes| C[Go on]\n  B -->|no| D[End]')]
})
/** Those that are drawn, by the settings. */
export const drawnBy = (s: Pick<Settings, keyof typeof PLUGINS>): ReadonlySet<string> => new Set((Object.keys(PLUGINS) as (keyof typeof PLUGINS)[]).flatMap((k) => (s[k] ? PLUGINS[k] : [])))
