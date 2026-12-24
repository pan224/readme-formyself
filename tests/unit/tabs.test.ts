import { describe, expect, it } from 'vitest'
import { folderHints } from '../../src/renderer/ui/tabs'

describe('folders after the names of tabs', () => {
  it('are shown only where names are the same', () => {
    expect(folderHints(['D:\\a\\x.md', 'D:\\b\\y.md', null, null])).toEqual(['', '', '', ''])
    expect(folderHints(['D:\\a\\x.md', 'D:\\b\\X.md', 'D:\\b\\y.md'])).toEqual(['a', 'b', ''])
  })
  it('go up as far as they differ', () => {
    expect(folderHints(['D:\\one\\notes\\x.md', 'D:\\two\\notes\\x.md'])).toEqual(['one\\notes', 'two\\notes'])
    expect(folderHints(['D:\\one\\notes\\x.md', 'D:\\two\\notes\\x.md', 'D:\\two\\other\\x.md'])).toEqual(['one\\notes', 'two\\notes', 'other'])
    expect(folderHints(['D:\\x.md', 'D:\\notes\\x.md'])).toEqual(['D:', 'notes'])
  })
})
