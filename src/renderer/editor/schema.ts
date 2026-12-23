import { Schema, type DOMOutputSpec, type NodeSpec, type Node as PMNode } from 'prosemirror-model'
import { tableNodes } from 'prosemirror-tables'

export const ALERTS = ['note', 'tip', 'important', 'warning', 'caution'] as const

/**
 * Block structure is modelled as nodes; inline content is raw Markdown *text* (there are no marks).
 * Class names follow the conventions of existing Typora theme CSS so those themes mostly apply.
 */
const source = (tag: string, cls: string, extra: NodeSpec = {}): NodeSpec => ({
  content: 'text*', group: 'block', code: true, defining: true, isolating: false, marks: '',
  toDOM: () => [tag, { class: cls, spellcheck: 'false' }, 0] as DOMOutputSpec,
  ...extra
})

const tables = tableNodes({
  tableGroup: 'block',
  cellContent: 'cell_text',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (d) => (d as HTMLElement).style.textAlign || null,
      setDOMAttr: (v, attrs) => { if (v) attrs.style = `text-align: ${v};${attrs.style ?? ''}` }
    }
  }
})

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'front_matter? block+' },
  text: {},

  paragraph: {
    content: 'text*', group: 'block', whitespace: 'pre',
    parseDOM: [{ tag: 'p' }],
    toDOM: () => ['p', { class: 'md-p' }, 0]
  },
  heading: {
    content: 'text*', group: 'block', defining: true, attrs: { level: { default: 1 } },
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: 'h' + level, attrs: { level } })),
    toDOM: (n) => ['h' + n.attrs.level, { class: 'md-heading' }, 0]
  },
  blockquote: {
    content: 'block+', group: 'block', defining: true, attrs: { alert: { default: null } },
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: (n) => n.attrs.alert
      ? ['blockquote', { class: `md-alert md-alert-${n.attrs.alert}`, 'data-alert': n.attrs.alert }, 0]
      : ['blockquote', 0]
  },
  /** Text or images moved to the middle or a side, which only HTML can say. `open` is the tag as the author wrote it. */
  aligned: {
    content: 'block+', group: 'block', defining: true, attrs: { align: { default: 'center' }, open: { default: null } },
    toDOM: (n) => ['div', { class: 'md-align', align: n.attrs.align }, 0]
  },
  bullet_list: {
    content: 'list_item+', group: 'block list', attrs: { tight: { default: true }, marker: { default: null } },
    parseDOM: [{ tag: 'ul' }],
    toDOM: (n) => ['ul', { class: 'ul-list' + (n.attrs.tight ? ' tight' : ''), 'data-mark': n.attrs.marker ?? '-' }, 0]
  },
  ordered_list: {
    content: 'list_item+', group: 'block list',
    attrs: { tight: { default: true }, start: { default: 1 }, marker: { default: null } },
    parseDOM: [{ tag: 'ol', getAttrs: (d) => ({ start: (d as HTMLOListElement).start || 1 }) }],
    toDOM: (n) => ['ol', { class: 'ol-list' + (n.attrs.tight ? ' tight' : ''), start: n.attrs.start }, 0]
  },
  list_item: {
    content: 'block+', defining: true, attrs: { checked: { default: null } },
    parseDOM: [{ tag: 'li' }],
    toDOM: (n) => n.attrs.checked === null
      ? ['li', { class: 'md-list-item' }, 0]
      : ['li', { class: 'md-list-item md-task-list-item task-list-item' + (n.attrs.checked ? ' task-list-done' : '') },
          ['input', { type: 'checkbox', contenteditable: 'false', ...(n.attrs.checked ? { checked: '' } : {}) }],
          ['div', { class: 'task-list-content' }, 0]]
  },
  fence: source('pre', 'md-fences', { attrs: { lang: { default: '' }, marker: { default: '```' } }, parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }] }),
  math_block: source('pre', 'md-math-block'),
  html_block: source('pre', 'md-htmlblock'),
  front_matter: source('pre', 'md-meta-block', { group: undefined, isolating: true }),
  link_def: {
    content: 'text*', group: 'block', code: true, defining: true,
    toDOM: () => ['div', { class: 'md-def-link', spellcheck: 'false' }, 0]
  },
  footnote_def: {
    content: 'block+', group: 'block', defining: true, isolating: true, attrs: { label: { default: '1' } },
    toDOM: (n) => ['div', { class: 'md-def-footnote', 'data-label': n.attrs.label },
      ['span', { class: 'md-def-name', contenteditable: 'false' }, n.attrs.label], ['div', { class: 'md-def-content' }, 0]]
  },
  hr: {
    group: 'block', selectable: true,
    parseDOM: [{ tag: 'hr' }],
    toDOM: () => ['div', { class: 'md-hr' }, ['hr']]
  },
  toc: { group: 'block', atom: true, selectable: true, toDOM: () => ['div', { class: 'md-toc' }] },

  ...tables,
  table: { ...tables.table, toDOM: () => ['figure', { class: 'md-table-fig' }, ['div', { class: 'md-table-scroll' }, ['table', { class: 'md-table' }, ['tbody', 0]]]] },
  cell_text: {
    content: 'text*', whitespace: 'pre',
    toDOM: () => ['span', { class: 'td-span' }, 0]
  }
}

export const schema = new Schema({ nodes, marks: {} })
export const n = schema.nodes

/** Nodes whose text is parsed as inline Markdown. */
export const hasInline = (node: PMNode): boolean =>
  node.type === n.paragraph || node.type === n.heading || node.type === n.cell_text

/** Nodes edited through an embedded CodeMirror view. */
export const isSourceBlock = (node: PMNode): boolean =>
  node.type === n.fence || node.type === n.math_block || node.type === n.html_block || node.type === n.front_matter

export const textNodes = (text: string): PMNode[] => (text ? [schema.text(text)] : [])
