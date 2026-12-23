import { describe, expect, it } from 'vitest'
import { cleanArg } from '../../src/shared/args'
import { isNewer, parseRelease, shownVersion } from '../../src/shared/release'

const sum = 'A'.repeat(86) + '=='
const yml = (o = {}) => Object.entries({ version: '0.4.0', path: 'Cinnabar-Setup-0.4.0.exe', sha512: sum, ...o }).map(([k, v]) => `${k}: ${v}`).join('\n') + ('size' in o ? '' : '\n    size: 9')

describe('release information', () => {
  it('is read as electron-builder writes it', () => {
    const text = `version: 0.4.0\nfiles:\n  - url: Cinnabar-Setup-0.4.0.exe\n    sha512: ${'B'.repeat(86)}==\n    size: 116283981\npath: Cinnabar-Setup-0.4.0.exe\nsha512: ${sum}\nreleaseDate: '2026-12-23T02:49:00.000Z'\n`
    expect(parseRelease(text)).toEqual({ version: '0.4.0', file: 'Cinnabar-Setup-0.4.0.exe', sha512: sum, size: 116283981 })
    expect(parseRelease(text.replaceAll('\n', '\r\n'))?.version).toBe('0.4.0')
  })
  it('is refused if anything about it is odd', () => {
    expect(parseRelease(yml())).not.toBeNull()
    for (const o of [{ path: '../x.exe' }, { path: 'a\\b.exe' }, { path: 'C:x.exe' }, { path: 'x.cmd' }, { path: '..exe' }, { version: '1.0' }, { version: '1.0.0 & calc' }, { sha512: 'short' }, { size: 0 }, { size: 9 }]) expect(parseRelease(yml(o)), JSON.stringify(o)).toBeNull()
    expect(parseRelease('<html>Not Found</html>')).toBeNull()
  })
  it('is compared by number', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.4.0', '0.4.0')).toBe(false)
    expect(isNewer('0.3.9', '0.4.0')).toBe(false)
  })
  it('is offered to versions made since the last release, which have a fourth number', () => {
    expect(shownVersion('0.6.0+12')).toBe('0.6.0.12')
    expect(shownVersion('0.6.0')).toBe('0.6.0')
    for (const now of ['0.6.0+12', '0.6.0.12']) {
      expect(isNewer('0.6.1', now)).toBe(true)
      expect(isNewer('0.6.0', now)).toBe(false)
    }
  })
})

describe('folders on the command line', () => {
  it('include the roots of drives', () => {
    expect(cleanArg('D:"')).toBe('D:\\')
    expect(cleanArg('D:\\a b')).toBe('D:\\a b')
    expect(cleanArg('--flag')).toBe('--flag')
  })
})
