/** A formula of a web page as TeX, if the page has only its drawing in MathML and not what its author wrote. */

const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'ker', 'gcd', 'deg', 'arg', 'Pr'])
const ACCENTS: Record<string, string> = { '^': 'hat', 'ˆ': 'hat', '~': 'tilde', '˜': 'tilde', '¯': 'bar', '‾': 'overline', '→': 'vec', '⃗': 'vec', '˙': 'dot', '¨': 'ddot', '⏞': 'overbrace' }
const SIGNS: Record<string, string> = { '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∬': '\\iint', '∮': '\\oint', '−': '-', '⋯': '\\cdots', '…': '\\ldots', '‖': '\\|', '∣': '\\mid ', '{': '\\{', '}': '\\}', '\\': '\\backslash ', '%': '\\%', '#': '\\#', '&': '\\&', '$': '\\$', '_': '\\_', '~': '\\sim ', '^': '\\hat{}' }
const LIMITS = /^\\(?:sum|prod|int|iint|oint|lim|max|min|sup|inf|bigcup|bigcap)$/

const letters = (s: string): string => [...s.replace(/[\u2061-\u2064]/g, '').trim()].map((c) => SIGNS[c] ?? c).join('')
/** In braces, unless it is a single sign. */
const group = (s: string): string => (/^(?:[^\\{}\s]|)$/u.test(s) && s ? s : `{${s}}`)

export function texOfMathml(el: Element): string {
  const kids = [...el.children]
  const all = (list: Element[] = kids): string => list.map(texOfMathml).reduce((a, b) => a + (/\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b) ? ' ' : '') + b, '')
  const at = (i: number): string => (kids[i] ? texOfMathml(kids[i]) : '')
  const text = el.textContent ?? ''
  switch (el.localName.toLowerCase()) {
    case 'mi': {
      const s = text.replace(/[\u2061-\u2064]/g, '').trim()
      return FUNCTIONS.has(s) ? `\\${s}` : [...s].length > 1 ? `\\mathrm{${letters(s)}}` : el.getAttribute('mathvariant') === 'normal' && /[a-z]/i.test(s) ? `\\mathrm{${s}}` : letters(s)
    }
    case 'mo': { const s = text.trim(); return FUNCTIONS.has(s) ? `\\${s}` : /^[a-z]{2,}$/i.test(s) ? `\\operatorname{${s}}` : letters(s) }
    case 'mn': return letters(text)
    case 'mtext': case 'ms': return text.trim() ? `\\text{${text.replace(/\s+/g, ' ').replace(/[{}\\$%#&_]/g, (c) => (c === '\\' ? '' : '\\' + c))}}` : '\\ '
    case 'mspace': return /\bnewline\b/.test(el.getAttribute('linebreak') ?? '') ? '\\\\' : '\\,'
    case 'mfrac': return el.getAttribute('linethickness') === '0' ? `\\binom{${at(0)}}{${at(1)}}` : `\\frac{${at(0)}}{${at(1)}}`
    case 'msqrt': return `\\sqrt{${all()}}`
    case 'mroot': return `\\sqrt[${at(1)}]{${at(0)}}`
    case 'msup': return `${base(at(0))}^${group(at(1))}`
    case 'msub': return `${base(at(0))}_${group(at(1))}`
    case 'msubsup': return `${base(at(0))}_${group(at(1))}^${group(at(2))}`
    case 'mover': {
      const accent = ACCENTS[kids[1]?.textContent?.trim() ?? '']
      return accent ? `\\${accent === 'bar' && at(0).length > 1 ? 'overline' : accent}{${at(0)}}` : LIMITS.test(at(0)) ? `${at(0)}^${group(at(1))}` : `\\overset{${at(1)}}{${at(0)}}`
    }
    case 'munder': return LIMITS.test(at(0)) ? `${at(0)}_${group(at(1))}` : kids[1]?.textContent?.trim() === '_' ? `\\underline{${at(0)}}` : `\\underset{${at(1)}}{${at(0)}}`
    case 'munderover': return LIMITS.test(at(0)) ? `${at(0)}_${group(at(1))}^${group(at(2))}` : `\\overset{${at(2)}}{\\underset{${at(1)}}{${at(0)}}}`
    case 'mfenced': {
      const between = (el.getAttribute('separators') ?? ',').trim()
      return `\\left${letters(el.getAttribute('open') ?? '(') || '.'}${kids.map(texOfMathml).join(between[0] ?? '')}\\right${letters(el.getAttribute('close') ?? ')') || '.'}`
    }
    case 'mtable': return `\\begin{matrix}${kids.map(texOfMathml).join(' \\\\ ')}\\end{matrix}`
    case 'mtr': case 'mlabeledtr': return kids.map(texOfMathml).join(' & ')
    case 'semantics': return at(0)
    case 'annotation': case 'annotation-xml': case 'mphantom': return ''
    default: return kids.length ? all() : letters(text)
  }
}
/** What an index stands at. An index of an index would be a mistake without braces. */
const base = (s: string): string => (!s ? '{}' : /[_^]/.test(s) || /^\\(?:frac|begin)/.test(s) ? `{${s}}` : s)
