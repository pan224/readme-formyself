import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { History, outdated, worthKeeping } from '../../src/main/history'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const now = new Date(2026, 5, 17, 15, 0).getTime()
let root = ''
let history: History
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cinnabar-history-')); history = new History(join(root, 'history')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))
const path = 'D:\\Notes\\甲.md'
const texts = async (p = path) => Promise.all((await history.versions(p)).map((v) => history.text(p, v.id)))

describe('which texts are kept', () => {
  it('takes one of those saved in a row, and what stood for a while', () => {
    expect(worthKeeping(now - MIN, now, null, 100, 110)).toBe(true)
    expect(worthKeeping(now - MIN, now, now - 5 * MIN, 100, 110)).toBe(false)
    expect(worthKeeping(now - MIN, now, now - 11 * MIN, 100, 110)).toBe(true)
    // Left in the evening, five minutes after the last one was kept.
    expect(worthKeeping(now - 9 * HOUR, now, now - 9 * HOUR - 5 * MIN, 100, 110)).toBe(true)
  })
  it('takes what goes when much is deleted', () => {
    expect(worthKeeping(now - MIN, now, now - 2 * MIN, 5000, 4900)).toBe(false)
    expect(worthKeeping(now - MIN, now, now - 2 * MIN, 5000, 4700)).toBe(true)
    expect(worthKeeping(now - MIN, now, now - 2 * MIN, 100, 70)).toBe(true)
    expect(worthKeeping(now - MIN, now, now - 2 * MIN, 100, 90)).toBe(false)
  })
  it('thins them out with time', () => {
    const at = (list: number[]) => list.map((age) => ({ replaced: now - age }))
    const left = (list: number[]) => { const all = at(list); const old = outdated(all, now); return all.filter((v) => !old.includes(v)).map((v) => now - v.replaced) }
    expect(left([MIN, 2 * HOUR, 23 * HOUR])).toEqual([MIN, 2 * HOUR, 23 * HOUR])
    // Two days ago there were three; the last one stays.
    expect(left([2 * DAY - HOUR, 2 * DAY, 2 * DAY + 3 * HOUR, 3 * DAY])).toEqual([2 * DAY - HOUR, 3 * DAY])
    // Every hour for two years.
    const all = left(Array.from({ length: 730 * 24 }, (_, i) => i * HOUR + 1))
    expect(all.filter((a) => a < DAY).length).toBe(24)
    expect(all.filter((a) => a >= DAY && a < 30 * DAY).length).toBeLessThanOrEqual(31)
    expect(all.filter((a) => a >= 30 * DAY).length).toBeLessThanOrEqual(50)
    expect(all.filter((a) => a >= 30 * DAY).length).toBeGreaterThanOrEqual(47)
    expect(Math.max(...all)).toBeLessThan(365 * DAY)
  })
})

describe('the store', () => {
  it('gives out texts with the links of today', async () => {
    await history.keep(path, '见[乙](乙.md)和[丙](<丙 丙.md>)，`[乙](乙.md)`\n', now - 3 * HOUR, undefined, now - 2 * HOUR)
    // What the present text has is known; the rest is asked for with all the texts.
    await history.readdressed(path, { 'bare 乙.md': '../乙.md' }, async (all) => { expect(all).toHaveLength(1); return { 'brackets 丙 丙.md': '../丙%20丙.md', 'bare 乙.md': 'x' } }, now - HOUR - MIN, now - HOUR)
    expect(await texts()).toEqual(['见[乙](../乙.md)和[丙](<../丙%20丙.md>)，`[乙](乙.md)`\n'])
    // What that change itself has replaced shows what it did.
    await history.keep(path, '新的[乙](乙.md)\n', now - 2 * HOUR, undefined, now - HOUR - MIN)
    expect((await texts())[0]).toBe('新的[乙](乙.md)\n')
    await history.readdressed('D:\\Notes\\没有.md', { a: 'b' }, async () => { throw new Error('nothing to ask') }, 0)
    expect(await history.versions('D:\\Notes\\没有.md')).toEqual([])
  })
  it('gives back what it was given, the newest first', async () => {
    await history.keep(path, '一\r\n二\r\n', now - 3 * HOUR, '一', now - 2 * HOUR)
    await history.keep(path, '一', now - 2 * HOUR, '一二三', now - HOUR)
    expect(await texts()).toEqual(['一', '一\n二\n'])
    expect((await history.versions(path)).map(({ time, chars }) => [now - time, chars])).toEqual([[2 * HOUR, 1], [3 * HOUR, 2]])
    expect(await history.versions('D:\\Notes\\乙.md')).toEqual([])
    expect(await history.versions(path.toLowerCase())).toHaveLength(2)
    expect(await history.size()).toBeGreaterThan(20)
    await history.clear()
    expect([await texts(), await history.size()]).toEqual([[], 0])
  })
  it('keeps nothing twice, nothing empty and nothing that is not replaced', async () => {
    await history.keep(path, '一', now - HOUR, '一\n', now)
    await history.keep(path, '一', now - HOUR, undefined, now + 1)
    await history.keep(path, ' \n', now - HOUR, '二', now)
    await history.keep(path, '三\r\n', now - HOUR, '三\n', now)
    expect(await texts()).toEqual(['一'])
    // Asked for in so many words, the ten minutes do not count.
    await history.keep(path, '二', now + MIN, undefined, now + 2 * MIN)
    expect(await texts()).toEqual(['二', '一'])
  })
  it('keeps a text from years ago that is replaced today', async () => {
    await history.keep(path, '旧', now - 900 * DAY, '新', now)
    expect(await texts()).toEqual(['旧'])
    await history.tidy(now + DAY)
    expect(await texts()).toEqual(['旧'])
    await history.tidy(now + 366 * DAY)
    expect(await texts()).toEqual([])
    expect(readdirSync(join(root, 'history'))).toEqual([])
  })
  it('follows files and folders to their new names', async () => {
    const [b, c] = ['D:\\Notes\\sub\\乙.md', 'D:\\Notes\\sub\\deep\\丙.md']
    for (const p of [path, b, c, 'D:\\Notes\\subway.md']) await history.keep(p, p, now - HOUR, '', now)
    await history.moved(path, 'D:\\Notes\\新.md')
    await history.moved('D:\\Notes\\sub', 'D:\\Elsewhere\\more')
    expect(await texts('D:\\Notes\\新.md')).toEqual([path])
    expect(await texts('D:\\Elsewhere\\more\\乙.md')).toEqual([b])
    expect(await texts('D:\\Elsewhere\\more\\deep\\丙.md')).toEqual([c])
    expect(await texts('D:\\Notes\\subway.md')).toEqual(['D:\\Notes\\subway.md'])
    expect(await texts(path)).toEqual([])
    // Where another file of that name has left some, both are there. Only the case changes: nothing gets lost.
    await history.moved('D:\\Notes\\新.md', 'D:\\Notes\\subway.md')
    expect((await texts('D:\\Notes\\subway.md')).sort()).toEqual([path, 'D:\\Notes\\subway.md'].sort())
    await history.moved('D:\\Notes\\subway.md', 'D:\\Notes\\SUBWAY.md')
    expect(await texts('D:\\Notes\\subway.md')).toHaveLength(2)
    await history.moved('D:\\nothing', 'D:\\there')
  })
  it('knows the pictures under the names they have now', async () => {
    const text = '![](image_md/甲-1-a.png) ![](image_md/甲-2-b.png) 甲-1-a.png ![](image_md/小甲-1-a.png)'
    await history.keep(path, text, now - 3 * HOUR, '', now - 2 * HOUR)
    // They change places, then the chapter gets another title.
    await history.renamed(path, { '甲-1-a.png': '甲-2-a.png', '甲-2-b.png': '甲-1-b.png' }, now - 2 * HOUR - 1)
    await history.keep(path, '![](image_md/甲-2-a.png)', now - 2 * HOUR, '', now - HOUR)
    await history.renamed(path, { '甲-2-a.png': '乙%20c-2-a.png', '甲-1-b.png': '乙%20c-1-b.png' }, now - HOUR - 1)
    expect(await texts()).toEqual(['![](image_md/乙%20c-2-a.png)', '![](image_md/乙%20c-2-a.png) ![](image_md/乙%20c-1-b.png) 甲-1-a.png ![](image_md/小甲-1-a.png)'])
    await history.moved(path, path + 'x')
    expect((await texts(path + 'x'))[0]).toBe('![](image_md/乙%20c-2-a.png)')
  })
  it('gives nothing but versions, and survives broken ones', async () => {
    await history.keep(path, '一', now - HOUR, '', now)
    const folder = join(root, 'history', readdirSync(join(root, 'history'))[0])
    writeFileSync(join(folder, '5-6-7.gz'), 'broken')
    writeFileSync(join(folder, 'new'), 'half')
    expect(await history.versions(path)).toHaveLength(2)
    expect(await history.text(path, '5-6-7.gz')).toBe(null)
    expect(await history.text(path, 'path.txt')).toBe(null)
    expect(await history.text(path, '..\\..\\secret.gz')).toBe(null)
  })
  it('does one thing after the other', async () => {
    void history.keep(path, '一', now - 2 * HOUR, '', now - HOUR)
    void history.keep(path, '二', now - HOUR, '', now)
    void history.moved(path, path + 'x')
    await history.done()
    expect(await texts(path + 'x')).toEqual(['二', '一'])
  })
})
