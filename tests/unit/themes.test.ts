import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const dir = 'resources/themes/'
const vars = (css: string) => Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const [lightCss, darkCss] = readFileSync('src/renderer/styles/content.css', 'utf8').split(':root:where(.dark-paper)')
const base = vars(lightCss)
const seal = [...readFileSync('src/renderer/styles/app.css', 'utf8').matchAll(/--seal: (#\w+)/g)].map((m) => m[1])
const remark = [...readFileSync('src/renderer/styles/editor.css', 'utf8').matchAll(/--remark: (#\w+)/g)].map((m) => m[1])

/** What belongs together in a timing diagram, with the part of the colour of the text that it gets. */
const ties = [...readFileSync('src/renderer/styles/content.css', 'utf8').matchAll(/\.w-tie\d \{ --w-accent: color-mix\(in srgb, (#\w+) (\d+)%, var\(--w-ink\)\)/g)].map((m) => [m[1], Number(m[2]) / 100] as const)

const rgb = (hex: string) => (hex.length === 4 ? [...hex.slice(1)].map((c) => c + c) : hex.slice(1).match(/../g)!).map((h) => parseInt(h, 16) / 255)
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('built-in themes', () => {
  for (const file of [...readdirSync(dir), 'defaults for dark themes']) {
    it(`${file} is named and readable`, () => {
      const css = file.endsWith('.css') ? readFileSync(dir + file, 'utf8') : '/* @theme x | y */' + darkCss.slice(0, darkCss.indexOf('}'))
      expect(css).toMatch(/^\/\* @theme .+ \| .+/)
      if (file.endsWith('.css')) {
        expect(css).toMatch(/@group .+ \| .+\n\s+@about .+ \| .+\n/)
        // The details that all of them have in common: Chinese is not slanted, a table has a line under its head, and alerts are left to content.css.
        expect(css).toMatch(/#write em \{ font-synthesis-style: none;/)
        expect(css).toContain('--table-head-rule: ')
        expect(css).not.toContain('blockquote.md-alert {')
      }
      const v = { ...base, ...(/color-scheme: dark/.test(css) ? vars(darkCss.slice(0, darkCss.indexOf('}'))) : {}), ...vars(css) }
      const at = (fg: string, bg: string, min: number) => {
        const got = contrast(v[fg], v[bg])
        expect(got, `${fg} ${v[fg]} on ${bg} ${v[bg]} = ${got.toFixed(2)}`).toBeGreaterThanOrEqual(min)
      }
      at('--text-color', '--bg-color', 7)
      at('--text-color', '--code-bg-color', 7)
      at('--text-color', '--mark-bg-color', 4.5)
      at('--text-color', '--select-text-bg-color', 4.5)
      at('--primary-color', '--bg-color', 4.5)
      at('--on-primary-color', '--primary-color', 4.5)
      at('--meta-content-color', '--bg-color', 4.5)
      at('--control-text-color', '--side-bar-bg-color', 4.5)
      at('--control-text-color', '--bg-color', 4.5)
      at('--active-file-text-color', '--active-file-bg-color', 7)
      for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) at('--alert-' + kind, '--bg-color', 4.5)
      at('--md-char-color', '--bg-color', 2.9)
      v['--remark'] ??= remark[/color-scheme: dark/.test(css) || !file.endsWith('.css') ? 1 : 0]
      at('--remark', '--bg-color', 4.5)
      v['--seal'] ??= seal[seal.length === 2 && v['--remark'] === remark[1] ? 1 : 0]
      at('--seal', '--bg-color', 3)
      at('--seal', '--side-bar-bg-color', 3)
      expect(ties).toHaveLength(5)
      ties.forEach(([colour, share], i) => {
        const ink = rgb(v['--text-color'])
        v['--tie'] = '#' + rgb(colour).map((c, k) => Math.round(255 * (c * share + ink[k] * (1 - share))).toString(16).padStart(2, '0')).join('')
        expect(contrast(v['--tie'], v['--bg-color']), `w-tie${i + 1} ${v['--tie']} on ${v['--bg-color']}`).toBeGreaterThanOrEqual(3.8)
      })
      for (const k of Object.keys(base).filter((x) => x.startsWith('--syn-'))) at(k, '--code-bg-color', k === '--syn-comment' ? 3.5 : 4)
    })
  }
})
