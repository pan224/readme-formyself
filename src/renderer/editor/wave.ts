/**
 * Draws WaveJSON: timing diagrams, registers and logic. WaveDrom reads it and says where everything goes. What it draws has
 * fixed colours, takes 220 parts and as many ids along with every diagram, and knows only Latin letters by width, so it is
 * drawn anew here: a few paths for each signal, in the colours of the page (`--w-…` in content.css), with text that is measured.
 */
import tspan from 'tspan'
import wavedrom from 'wavedrom'
import narrow from 'wavedrom/skins/narrow.js'
import narrower from 'wavedrom/skins/narrower.js'
import narrowerer from 'wavedrom/skins/narrowerer.js'
import { tr } from '../../shared/i18n'
import { drawArrows, marksOf } from './wave-arrows'
import { attrsOf, type Drawing, dress, inside, isCut, partsOf, plain, railOf, round, scaleOf, type Tag, tagsIn, isTag, widthOf } from './wave-parts'
import { drawSheet } from './wave-sheet'
import { countOf, type Plan } from './wave-read'
import { holdLanes, Room } from './wave-room'
import { lanesOf, readWave } from './wave-source'
import { type Change, isShown, isTimed, type Point, railsOf, timeline } from './wave-time'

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
    const put = (x: number, state: string, sharp = false) => { const t = at(x); changes.push({ at: t, min: t, max: t, state, sharp }) }
    let end = 0
    for (const use of (drawn ? tagsIn(drawn) : []).filter((x) => x[0] === 'use')) {
      const name = String(attrsOf(use)['xlink:href']).slice(1)
      const [x] = moved(use)
      const m = /^(.)m(.)/.exec(name)
      const state = /^[pn]clk$/i.test(name) ? (/^p/i.test(name) ? '1' : '0') : (m ? m[2] : name[0]).replace('v', '=')
      if (state !== changes.at(-1)?.state || m && state === '=') put((x || 0) + shift, state, /^[pn]clk$/i.test(name))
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
    changes.forEach((c, k) => { if (c.text !== undefined && isCut(c.text, (changes[k + 1].at - c.at) * cell + step * 0.4)) c.cut = true })
    return { i, y: moved(g)[1], changes, gaps: (gaps.get(i) ?? []).filter((x) => x[0] === 'use').map((x) => at(moved(x)[0] || 0)) }
  })
  const [start, top] = moved(lanes)
  return { lanes: read, from: first, to, x: start, cell, rows: read.map((l) => top + (l.y || 0) + 10), count, breaks: [] }
}

export const drawWave = (code: string): string => wavedrom.onml.stringify(draw(code).svg)
/** What can be read off a drawing, or null if it has no time. */
export function planOf(code: string): Plan | null {
  const { plan } = draw(code)
  if (!plan || plan.lanes[0]?.name !== undefined) return plan
  // The bricks know neither what a signal is called nor which of its edges they are.
  try {
    const { lanes } = timeline(readWave(code))
    plan.lanes.forEach((l, i) => {
      l.name = lanes[i].name
      for (const c of l.changes) c.nth = lanes[i].changes.find((x) => Math.abs(x.at - c.at) < 1e-6 && x.state === c.state)?.nth
    })
  } catch { /* Curves have no edges. */ }
  return plan
}

function draw(code: string): { svg: Tag; plan: Plan | null } {
  const wave = readWave(code)
  if (isTimed(wave)) return drawSheet(wave, partsOf(skins.default))
  const config = wave.config ??= {}
  const tick = wave.head?.tick ?? wave.foot?.tick
  if (!Object.hasOwn(skins, String(config.skin))) delete config.skin
  const skin = skins[String(config.skin ?? 'default')]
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
  // The library counts these in bricks, of which a cell has more if it is drawn wider.
  const asked = Array.isArray(config.hbounds) ? config.hbounds.map(Number) : []
  const scale = Number(config.hscale) > 0 ? Math.min(100, Math.max(1, Math.round(Number(config.hscale)))) : 1
  if (wave.signal && asked[0] < asked[1]) config.hbounds = [Math.floor(asked[0]) * scale, Math.ceil(asked[1]) * scale]
  // Its lines above and below a signal know of neither, so they are ours.
  const all = wave.signal ? lanesOf(wave.signal).map(({ lane }) => ({ over: lane.over, under: lane.under, node: lane.node, cell: Number(lane.period ?? 1) || 1, shift: -Number(lane.phase ?? 0) || 0 })) : []
  if (wave.signal) for (const { lane } of lanesOf(wave.signal)) { delete lane.over; delete lane.under }
  let root: Tag
  try { root = wavedrom.renderAny(0, wave, skins) as Tag } catch (e) { throw new Error(tr('画不出来，请检查写法：', 'This cannot be drawn: ') + (e as Error).message) }
  const { width, height } = attrsOf(root) as { width: number; height: number }
  const socket = attrsOf(tagsIn(tagsIn(skin.find((x) => isTag(x) && x[0] === 'defs') as Tag)[0])[0])
  const o: Drawing = { parts: partsOf(skin), step: Number(socket.width), label: Number(socket.x) }
  let [left, right] = [0, width]
  let content: Tag[]
  let plan: Plan | null = null
  if (wave.signal) {
    const [, lanes, groups] = tagsIn(root.at(-1) as Tag)
    const first = asked[0] < asked[1] ? Math.floor(asked[0]) : 0
    // What comes after the part that was asked for is only outside the picture, where the cursor would bring it to light.
    if (asked[0] < asked[1]) {
      const end = (Math.ceil(asked[1]) - first) * 2 * scale * o.step
      const xOf = (x: Tag) => (x[0] === 'text' ? Number(attrsOf(x).x) : Number(/translate\((-?[\d.]+)/.exec(String(attrsOf(x).transform))?.[1] ?? 0))
      for (const g of tagsIn(lanes)) for (const d of /^wavelane_\d/.test(String(attrsOf(g).id)) ? tagsIn(g).filter((x) => x[0] === 'g') : /^wavegaps_/.test(String(attrsOf(g).id)) ? tagsIn(g) : []) {
        const by = xOf(d)
        // The words of a box that is cut stand in the middle of what is left of it.
        const boxes = new Set(tagsIn(d).filter((x) => /^#vvv/.test(String(attrsOf(x)['xlink:href']))).map((x) => Math.round(xOf(x) / o.step)))
        for (const x of tagsIn(d).filter((x) => x[0] === 'text')) {
          let [a, b] = [Math.floor((xOf(x) - o.label) / o.step), Math.ceil((xOf(x) - o.label) / o.step)]
          while (boxes.has(a - 1)) a--
          while (boxes.has(b + 1)) b++
          const last = Math.min(b, Math.ceil((end - by) / o.step - 0.01) - 1)
          if (last < b && last >= a) attrsOf(x).x = (a + last) / 2 * o.step + o.label
        }
        for (let i = d.length - 1; i > 1; i--) if (isTag(d[i]) && xOf(d[i] as Tag) + by >= end + ((d[i] as Tag)[0] === 'text' ? o.label : 0) - 0.01) d.splice(i, 1)
      }
    }
    // Its arrows lead across the signals, with their words on them.
    const at = lanes.findIndex((x) => isTag(x) && /^wavearcs_/.test(String(attrsOf(x).id)))
    if (at > 0) lanes.splice(at, 1)
    plan = planOfLanes(lanes, first, 2 * scale * o.step, o.step, countOf(tick, first))
    plan.lag = o.label / plan.cell
    const [start] = /translate\(([^)]*)/.exec(String(attrsOf(lanes).transform))![1].split(/[ ,]+/).map(Number).concat(0)
    // As much room on the left as the names need, with what is there for groups.
    const names = Math.max(...lanesOf(wave.signal).map((x) => x.depth + widthOf(plain(x.lane.name))))
    left = Math.min(start - Math.ceil(names) - 12, start - 1)
    const drawn = [dress(lanes, o)!, dress(groups, o)!]
    const to = asked[0] < asked[1] ? Math.ceil(asked[1]) : plan.to
    const nodes = new Map(all.flatMap(({ node, cell, shift }, lane) => (typeof node !== 'string' ? [] : [...node].flatMap((c, k) => (c === '.' ? [] : [[c, { x: k * cell + shift, lane }] as [string, Point]])))))
    // Its edges lean, but for those of a clock, so the middle of one is a little behind the line between the cells.
    const { lanes: read, rows, cell: long, x: zero } = plan
    const X = (t: number, lane: number | null) => zero + (t - first) * long + (lane !== null && read[lane]?.changes.some((c) => c.sharp && c.at === t) ? 0 : o.label)
    const room = new Room()
    holdLanes(room, read, rows, (t) => X(t, null), plan.to)
    const said = (words: string) => { const made = dress(['text', {}, ...tspan.parse(words)], o)!; return { content: inside(made), width: widthOf(plain(made), 12) } }
    const arrows = drawArrows(marksOf(wave.edge, nodes).filter((m) => isShown(m, { from: first, to })), [...nodes].filter(([c, p]) => c === c.toLowerCase() && p.x >= first && p.x <= to), { lanes: read, rows, X, left: zero, right: X(to, null), top: 0, bottom: height, room }, said)
    const rails = all.flatMap(({ over, under, cell, shift }, i) => railsOf({ over, under }, cell, shift, first, asked[0] < asked[1] ? to : Infinity).map((r) => railOf(r.colour, r.above, ...[r.from, r.to].map((t) => plan!.x + (t - first) * plan!.cell) as [number, number], plan!.rows[i])))
    drawn[1] = ['g', { transform: `translate(${round(left)},0)` }, ...drawn[1].slice(1).filter(isTag)]
    // A title may be wider than what is below it.
    for (const title of [wave.head?.text, wave.foot?.text]) {
      if (!title) continue
      const half = widthOf(plain(title), SIZES[Number(/"h([1-6])\b/.exec(JSON.stringify(title))?.[1] ?? 0)], 600) / 2 + 4
      const middle = Number(attrsOf(tagsIn(tagsIn(lanes)[0]).find((x) => x[0] === 'text') ?? ['']).x ?? 0) + start
      left = Math.min(left, middle - half)
      right = Math.max(right, middle + half)
    }
    content = [...arrows.back, ...drawn, ...rails, ...arrows.front]
  } else content = tagsIn(root).map((x) => dress(x, o)).filter((x) => x !== null)
  const wide = round(right - left)
  const kind = wave.signal ? 'w-signal' : wave.reg ? 'w-reg' : 'w-logic'
  return { plan, svg: ['svg', { xmlns: 'http://www.w3.org/2000/svg', class: `md-wave ${kind}`, width: wide, height, viewBox: `${round(left)} 0 ${wide} ${height}` }, ...content] }
}
