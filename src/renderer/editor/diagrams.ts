import { tr } from '../../shared/i18n'
import type { Settings } from '../../shared/types'

/** What draws diagrams, by the setting that switches it off, with the languages of its code blocks. Each is loaded when a document needs it. */
const PLUGINS = { mermaid: ['mermaid'], wavedrom: ['wavedrom'], flowcharts: ['flow', 'flowchart', 'sequence'] } as const

/** Languages of code blocks that can be drawn. */
export const DIAGRAMS: ReadonlySet<string> = new Set(Object.values(PLUGINS).flat())
/** Those that are, by the settings. */
/** To begin with, for the menu: what is there can be changed sooner than the signs be remembered. */
export const starters = (): Record<string, [lang: string, code: string]> => ({
  wave: ['wavedrom', `{ signal: [
  { name: "clk",   wave: "p......." },
  { name: "valid", wave: "0.1..0.." },
  { name: "data",  wave: "x.345x..", data: ["D0", "D1", "D2"] },
  { name: "ready", wave: "01......" }
], head: { text: "${tr('标题', 'Title')}", tick: 0 } }`],
  register: ['wavedrom', `{ reg: [
  { bits: 1, name: "EN" },
  { bits: 3, name: "MODE", type: 5 },
  { bits: 4 },
  { bits: 8, name: "DIV" }
] }`],
  flow: ['mermaid', tr('graph LR\n  A[开始] --> B{条件}\n  B -->|是| C[继续]\n  B -->|否| D[结束]', 'graph LR\n  A[Start] --> B{Condition}\n  B -->|yes| C[Go on]\n  B -->|no| D[End]')]
})
export const drawnBy = (s: Pick<Settings, keyof typeof PLUGINS>): ReadonlySet<string> => new Set((Object.keys(PLUGINS) as (keyof typeof PLUGINS)[]).flatMap((k) => (s[k] ? PLUGINS[k] : [])))
