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
import { lanesOf, readWave } from './wave-source'
import { isTimed } from './wave-time'

// The others differ in colour only.
const skins: Record<string, Tag> = { ...wavedrom.waveSkin, ...narrow, ...narrower, ...narrowerer }

/** Of a title, and of the classes h1 to h6 that words in it can have. */
const SIZES = [14, 30, 25, 20, 16, 14, 11]

export function drawWave(code: string): string {
  const wave = readWave(code)
  if (isTimed(wave)) return wavedrom.onml.stringify(drawSheet(wave, partsOf(skins.default)))
  const config = wave.config ??= {}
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
  if (wave.signal) {
    const [, lanes, groups] = tagsIn(root.at(-1) as Tag)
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
  return wavedrom.onml.stringify(['svg', { xmlns: 'http://www.w3.org/2000/svg', class: `md-wave ${kind}`, width: wide, height, viewBox: `${round(left)} 0 ${wide} ${height}` }, ...content])
}
