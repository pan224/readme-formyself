declare module 'markdown-it-emoji/lib/data/full.mjs' {
  const data: Record<string, string>
  export default data
}
declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from 'turndown'
  export const gfm: TurndownService.Plugin
}
declare module 'flowchart.js'
declare module 'katex/contrib/mhchem'
