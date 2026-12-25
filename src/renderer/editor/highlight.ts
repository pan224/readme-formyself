/** Code highlighting shared by the fence editor and HTML export. */
import { LanguageDescription, type LanguageSupport } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightCode, tagHighlighter, tags as t } from '@lezer/highlight'
import { escapeHtml } from './entities'

/** Emits CodeMirror 5 style `cm-*` classes, which is what existing Typora themes colour. */
export const cmHighlighter = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self], class: 'cm-keyword' },
  { tag: [t.atom, t.bool, t.null, t.special(t.variableName)], class: 'cm-atom' },
  { tag: [t.number, t.unit, t.color], class: 'cm-number' },
  { tag: [t.string, t.character, t.attributeValue, t.docString], class: 'cm-string' },
  { tag: [t.regexp, t.escape, t.special(t.string), t.url], class: 'cm-string-2' },
  { tag: t.comment, class: 'cm-comment' },
  { tag: [t.definition(t.variableName), t.function(t.definition(t.variableName)), t.className, t.definition(t.typeName)], class: 'cm-def' },
  { tag: [t.function(t.variableName), t.macroName], class: 'cm-variable-2' },
  { tag: [t.typeName, t.namespace], class: 'cm-variable-3' },
  { tag: t.variableName, class: 'cm-variable' },
  { tag: t.propertyName, class: 'cm-property' },
  { tag: t.operator, class: 'cm-operator' },
  { tag: [t.meta, t.processingInstruction, t.annotation], class: 'cm-meta' },
  { tag: t.standard(t.name), class: 'cm-builtin' },
  { tag: [t.tagName, t.angleBracket], class: 'cm-tag' },
  { tag: t.attributeName, class: 'cm-attribute' },
  { tag: t.heading, class: 'cm-header' },
  { tag: t.link, class: 'cm-link' },
  { tag: t.quote, class: 'cm-quote' },
  { tag: t.strong, class: 'cm-strong' },
  { tag: t.emphasis, class: 'cm-em' },
  { tag: t.strikethrough, class: 'cm-strikethrough' },
  { tag: t.monospace, class: 'cm-comment' },
  { tag: t.inserted, class: 'cm-positive' },
  { tag: t.deleted, class: 'cm-negative' },
  { tag: t.invalid, class: 'cm-error' }
])

const EXTRA: Record<string, string> = { shell: 'shell', bash: 'shell', zsh: 'shell', console: 'shell', vue: 'vue', jsonc: 'json', wavedrom: 'javascript', golang: 'go', 'c#': 'c#', csharp: 'c#', objc: 'objective-c', plaintext: '', text: '', txt: '' }

export const languageNames = [...new Set(languages.flatMap((l) => [l.name.toLowerCase(), ...l.alias]))].sort()

/** First word of the info string: "js {1,2}" -> "js". */
export const langOf = (info: string): string => /^[^\s{,:]*/.exec(info.trim())![0].toLowerCase()

export async function loadLanguage(info: string): Promise<LanguageSupport | null> {
  const name = EXTRA[langOf(info)] ?? langOf(info)
  if (!name) return null
  const d = LanguageDescription.matchLanguageName(languages, name, false) ?? LanguageDescription.matchFilename(languages, 'x.' + name)
  return d ? d.load().catch(() => null) : null
}

export async function highlightToHtml(code: string, info: string): Promise<string> {
  const lang = await loadLanguage(info)
  if (!lang) return escapeHtml(code)
  let out = ''
  highlightCode(code, lang.language.parser.parse(code), cmHighlighter,
    (text, cls) => { out += cls ? `<span class="${cls}">${escapeHtml(text)}</span>` : escapeHtml(text) },
    () => { out += '\n' })
  return out
}
