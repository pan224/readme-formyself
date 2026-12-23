import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, shell: {} }))
const { searchFolder } = await import('../../src/main/files')

const dir = mkdtempSync(join(tmpdir(), 'cinnabar-search-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
for (let i = 0; i < 100; i++) {
  mkdirSync(join(dir, `d${i % 7}`), { recursive: true })
  writeFileSync(join(dir, `d${i % 7}`, `f${i}.md`), `# File ${i}\r\n\r\nplain text\r\n${i % 10 === 3 ? 'the Word, once more a word\r\n' : ''}`)
}
writeFileSync(join(dir, 'no.bin'), 'word')
const plain = { query: 'word', caseSensitive: false, wholeWord: false, regexp: false }

test('finds every place, in the order of the files', async () => {
  const { hits, searched, more } = await searchFolder(dir, plain)
  expect([hits.length, searched, more]).toEqual([20, 100, false])
  expect(hits[0]).toMatchObject({ line: 3, text: 'the Word, once more a word', start: 4, end: 8 })
  // Folder by folder, although several files are read at once.
  const folders = hits.map((x) => x.path.split(/[\\/]/).at(-2))
  expect(folders).toEqual(folders.toSorted())
  expect((await searchFolder(dir, { ...plain, caseSensitive: true })).hits.length).toBe(10)
  expect((await searchFolder(dir, { ...plain, query: '^plain.*text$', regexp: true })).hits.length).toBe(100)
  expect((await searchFolder(dir, { ...plain, query: '(', regexp: true })).hits).toEqual([])
})

test('says when it has not looked at everything', async () => {
  for (const most of [1, 31, 32, 33, 64, 99]) expect(await searchFolder(dir, plain, undefined, most)).toMatchObject({ searched: most, more: true })
  expect(await searchFolder(dir, plain, undefined, 100)).toMatchObject({ searched: 100, more: false })
  const many = mkdtempSync(join(tmpdir(), 'cinnabar-search-'))
  writeFileSync(join(many, 'a.md'), 'x\n'.repeat(2000))
  expect(await searchFolder(many, { ...plain, query: 'x' })).toMatchObject({ more: false, hits: { length: 2000 } })
  writeFileSync(join(many, 'b.md'), 'x\n')
  expect(await searchFolder(many, { ...plain, query: 'x' })).toMatchObject({ more: true, hits: { length: 2000 } })
  rmSync(many, { recursive: true, force: true })
})

test('stops when nobody waits any more', async () => {
  const stop = new AbortController()
  const going = searchFolder(dir, plain, stop.signal)
  stop.abort()
  expect(await going).toEqual({ hits: [], searched: 0, more: false })
})
