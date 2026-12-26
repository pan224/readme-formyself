/**
 * Draws WaveJSON: timing diagrams, registers and logic. WaveDrom reads it and says where everything goes. What it draws has
 * fixed colours, takes 220 parts and as many ids along with every diagram, and knows only Latin letters by width, so it is
 * drawn anew here: a few paths for each signal, in the colours of the page (`--w-…` in content.css), with text that is measured.
 */
import wavedrom from 'wavedrom'
import narrow from 'wavedrom/skins/narrow.js'
import narrower from 'wavedrom/skins/narrower.js'
import narrowerer from 'wavedrom/skins/narrowerer.js'
import { tr } from '../../shared/i18n'
import { attrsOf, type Drawing, dress, partsOf, plain, round, scaleOf, type Tag, tagsIn, isTag, widthOf } from './wave-parts'
import { drawSheet } from './wave-sheet'
import { countOf, type Plan } from './wave-read'
import { lanesOf, readWave } from './wave-source'
import { type Change, isTimed } from './wave-time'

// The others differ in colour only.
const skins: Record<string, Tag> = { ...wavedrom.waveSkin, ...narrow, ...narrower, ...narrowerer }

/** Of a title, and of the classes h1 to h6 that words in it can have. */
const SIZES = [14, 30, 25, 20, 16, 14, 11]

/** What the drawing says, read off its own bricks. */
function planOfLanes(lanes: Tag, first: number, cell: number, step: number, count: Plan['count']): Plan {
  const moved = (x: Tag) => (/translate\(([^)]*)/.exec(String(attrsOf(x).transform))?.[1] ?? '').split(',').map(Number).concat(0)
  const own = new Map(tagsIn(lanes).flatMap((g) => { const m = /^wavelane_(\d+)_/.exec(String(attrsOf(g).id)); return m ? [[Number(m[1]), g] as const] : [] }))
  const gaps = new Map(tagsIn(lanes).filter((g) => /^wavegaps_/.test(String(attrsOf(g).id))).flatMap(tagsIn).map((g) => [Number(/^wavegap_(\d+)_/.exec(String(attrsOf(g).id))?.[1]), tagsIn(g)] as const))
  const at = (x: number) => first + x / cell
  let to = first
  const read = [...own].map(([i, g]) => {
    const drawn = tagsIn(g).find((x) => x[0] === 'g')
    const [shift] = drawn ? moved(drawn) : [0]
    const changes: Change[] = []
    const put = (x: number, state: string) => { const t = at(x); changes.push({ at: t, min: t, max: t, state }) }
    let end = 0
    for (const use of (drawn ? tagsIn(drawn) : []).filter((x) => x[0] === 'use')) {
      const name = String(attrsOf(use)['xlink:href']).slice(1)
      const [x] = moved(use)
      const m = /^(.)m(.)/.exec(name)
      const state = /^[pn]clk$/i.test(name) ? (/^p/i.test(name) ? '1' : '0') : (m ? m[2] : name[0]).replace('v', '=')
      if (state !== changes.at(-1)?.state || m && state === '=') put((x || 0) + shift, state)
      end = (x || 0) + shift + step
    }
    to = Math.max(to, at(end))
    for (const x of (drawn ? tagsIn(drawn) : []).filter((x) => x[0] === 'text')) {
      const t = at(Number(attrsOf(x).x) + shift)
      const box = changes.findLast((c) => c.at <= t)
      if (box) box.text = plain(x)
    }
    if (!changes.length || changes[0].at > first) changes.unshift({ at: first, min: first, max: first, state: '' })
    put(end, '')
    return { i, y: moved(g)[1], changes, gaps: (gaps.get(i) ?? []).filter((x) => x[0] === 'use').map((x) => at(moved(x)[0] || 0)) }
  })
  const [start, top] = moved(lanes)
  return { lanes: read, from: first, to, x: start, cell, rows: read.map((l) => top + (l.y || 0) + 10), count }
}

export const drawWave = (code: string): string => wavedrom.onml.stringify(draw(code).svg)
/** What can be read off a drawing, or null if it has no time. */
export const planOf = (code: string): Plan | null => draw(code).plan

function draw(code: string): { svg: Tag; plan: Plan | null } {
  const wave = readWave(code)
  if (isTimed(wave)) return drawSheet(wave, partsOf(skins.default))
  const config = wave.config ??= {}
  const tick = wave.head?.tick ?? wave.foot?.tick
  if (!Object.hasOwn(skins, String(config.skin))) delete config.skin
  const skin = skins[String(config.skin ?? 'default')]
  if (wave.signal) config.arcFontSize ??= 12
  const nodes = wave.signal ? lanesOf(wave.signal).flatMap((x) => (typeof x.lane.node === 'string' ? [...x.lane.node] : [])) : []
  if (wave.signal) {
    const [first, last] = Array.isArray(config.hbounds) ? [Math.floor(Number(config.hbounds[0])), Math.ceil(Number(config.hbounds[1]))] : [0, 0]
    // More than there can be: with three words and more the library takes them as they are.
    const cells = 3 + Math.ceil(Math.max(...lanesOf(wave.signal).map(({ lane }) => ((lane.wave?.length ?? 0) + Math.abs(Number(lane.phase ?? 0))) * Math.max(1, Number(lane.period ?? 1)))))
    for (const side of [wave.head, wave.foot]) {
      if (!side) continue
      const every = Math.max(1, Math.round(Number(side.every) || 1))
      delete side.every
      for (const key of ['tick', 'tock']) {
        const labels = scaleOf(side[key], cells, first < last ? Math.max(0, first) : 0, every)
        if (!labels.length) delete side[key]
        else Object.defineProperty(side, key, { get: () => labels, set: () => { /* It would add a number to them. */ } })
      }
    }
  }
  let root: Tag
  try { root = wavedrom.renderAny(0, wave, skins) as Tag } catch (e) { throw new Error(tr('画不出来，请检查写法：', 'This cannot be drawn: ') + (e as Error).message) }
  const { width, height } = attrsOf(root) as { width: number; height: number }
  const socket = attrsOf(tagsIn(tagsIn(skin.find((x) => isTag(x) && x[0] === 'defs') as Tag)[0])[0])
  const o: Drawing = { parts: partsOf(skin), step: Number(socket.width), label: Number(socket.x), named: new Set(nodes.filter((c) => c !== '.' && c === c.toLowerCase())) }
  let [left, right] = [0, width]
  let content: Tag[]
  let plan: Plan | null = null
  if (wave.signal) {
    const [, lanes, groups] = tagsIn(root.at(-1) as Tag)
    const bounds = Array.isArray(config.hbounds) ? config.hbounds.map(Number) : []
    const first = bounds[0] < bounds[1] ? Math.floor(bounds[0]) : 0
    const scale = Number(config.hscale) > 0 ? Math.min(100, Math.max(1, Math.round(Number(config.hscale)))) : 1
    plan = planOfLanes(lanes, first, 2 * scale * o.step, o.step, countOf(tick, first))
    const start = Number(/translate\((-?[\d.]+)/.exec(String(attrsOf(lanes).transform))![1])
    // As much room on the left as the names need, with what is there for groups.
    const names = Math.max(...lanesOf(wave.signal).map((x) => x.depth + widthOf(plain(x.lane.name))))
    left = Math.min(start - Math.ceil(names) - 12, start - 1)
    const drawn = [dress(lanes, o)!, dress(groups, o)!]
    drawn[1] = ['g', { transform: `translate(${round(left)},0)` }, ...drawn[1].slice(1).filter(isTag)]
    // A title may be wider than what is below it.
    for (const title of [wave.head?.text, wave.foot?.text]) {
      if (!title) continue
      const half = widthOf(plain(title), SIZES[Number(/"h([1-6])\b/.exec(JSON.stringify(title))?.[1] ?? 0)], 600) / 2 + 4
      const middle = Number(attrsOf(tagsIn(tagsIn(lanes)[0]).find((x) => x[0] === 'text') ?? ['']).x ?? 0) + start
      left = Math.min(left, middle - half)
      right = Math.max(right, middle + half)
    }
    content = drawn
  } else content = tagsIn(root).map((x) => dress(x, o)).filter((x) => x !== null)
  const wide = round(right - left)
  const kind = wave.signal ? 'w-signal' : wave.reg ? 'w-reg' : 'w-logic'
  return { plan, svg: ['svg', { xmlns: 'http://www.w3.org/2000/svg', class: `md-wave ${kind}`, width: wide, height, viewBox: `${round(left)} 0 ${wide} ${height}` }, ...content] }
}
