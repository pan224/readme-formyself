import { describe, expect, it } from 'vitest'
import { isNewer, parseRelease } from '../../src/shared/release'

const sum = 'A'.repeat(86) + '=='
const yml = (o = {}) => Object.entries({ version: '0.4.0', path: 'Mojian-Setup-0.4.0.exe', sha512: sum, ...o }).map(([k, v]) => `${k}: ${v}`).join('\n')

describe('release information', () => {
  it('is read as electron-builder writes it', () => {
    const text = `version: 0.4.0\nfiles:\n  - url: Mojian-Setup-0.4.0.exe\n    sha512: ${'B'.repeat(86)}==\n    size: 116283981\npath: Mojian-Setup-0.4.0.exe\nsha512: ${sum}\nreleaseDate: '2026-12-23T02:49:00.000Z'\n`
    expect(parseRelease(text)).toEqual({ version: '0.4.0', file: 'Mojian-Setup-0.4.0.exe', sha512: sum })
    expect(parseRelease(text.replaceAll('\n', '\r\n'))?.version).toBe('0.4.0')
  })
  it('is refused if anything about it is odd', () => {
    for (const o of [{ path: '../x.exe' }, { path: 'a\\b.exe' }, { path: 'C:x.exe' }, { path: 'x.cmd' }, { path: '..exe' }, { version: '1.0' }, { version: '1.0.0 & calc' }, { sha512: 'short' }]) expect(parseRelease(yml(o)), JSON.stringify(o)).toBeNull()
    expect(parseRelease('<html>Not Found</html>')).toBeNull()
  })
  it('is compared by number', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.4.0', '0.4.0')).toBe(false)
    expect(isNewer('0.3.9', '0.4.0')).toBe(false)
  })
})
