import MarkdownIt from 'markdown-it'

const { unescapeAll } = new MarkdownIt().utils

/** Decodes one `&name;` / `&#n;` reference, or returns null when the name is unknown. */
export function decodeEntity(entity: string): string | null {
  const s = unescapeAll(entity)
  return s === entity ? null : s
}

export const decodeEntities = (s: string): string => s.replace(/&(?:#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/gi, (m) => decodeEntity(m) ?? m)

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
