import { describe, expect, it } from 'vitest'
import { mapSources, mapSrcset } from '../../src/shared/sources'

const mark = (s: string) => `<${s}>`

describe('addresses of media', () => {
  it('finds every one in a srcset', () => {
    expect(mapSrcset('a.png', mark)).toBe('<a.png>')
    expect(mapSrcset('a.png 1x, b.png 2x', mark)).toBe('<a.png> 1x, <b.png> 2x')
    expect(mapSrcset(' a.png 100w,b.png  200w , c.png', mark)).toBe('<a.png> 100w, <b.png>  200w, <c.png>')
    // Commas belong to an address unless they end it.
    expect(mapSrcset('data:image/png;base64,AA== 1x, x,y.png, z.png 2x', mark)).toBe('<data:image/png;base64,AA==> 1x, <x,y.png>, <z.png> 2x')
    expect(mapSrcset(' , ', mark)).toBe('')
    // One that is taken away takes its size along.
    expect(mapSrcset('a.png 1x, b.png 2x', (s) => (s === 'a.png' ? '' : s))).toBe('b.png 2x')
  })
  it('changes them in tags of media and nowhere else', () => {
    expect(mapSources('<img alt="a > b src=x" src=\'a.png\' srcset="b.png 2x">', mark)).toBe('<img alt="a > b src=x" src="<a.png>" srcset="<b.png> 2x">')
    expect(mapSources('<video controls poster=p.png src=v.mp4></video>', mark)).toBe('<video controls poster="<p.png>" src="<v.mp4>"></video>')
    expect(mapSources('<a src="a.png"><script src="x.js"></script> src="b.png" <imgx src="c">', mark)).toBe('<a src="a.png"><script src="x.js"></script> src="b.png" <imgx src="c">')
    expect(mapSources('<img data-src="a.png">', mark)).toBe('<img data-src="a.png">')
  })
})
