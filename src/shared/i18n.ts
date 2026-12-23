/** Two-language UI text: every call site carries both strings, e.g. `tr('保存', 'Save')`. */
let zh = true

export function setLocale(locale: 'zh' | 'en'): void { zh = locale === 'zh' }
export const tr = (chinese: string, english: string): string => (zh ? chinese : english)
