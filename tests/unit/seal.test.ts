import { describe, expect, it } from 'vitest'
import { cutting } from '../../src/renderer/ui/seal'

describe('what stands on a seal', () => {
  const columns = (text: string) => { const c = cutting(text); return c && 'columns' in c ? c.columns.map((x) => x.join('')) : null }
  it('is nothing without a name', () => { expect(cutting('')).toBeNull(); expect(cutting(' \t　')).toBeNull() })
  it('is read in columns from the right, the shorter ones first', () => {
    expect(['墨', '东坡', '苏东坡', '司马相如', '东坡居士印', '知不足斋藏书', '天下为公人民心', '不以物喜不以己悲'].map(columns)).toEqual([
      ['墨'], ['东坡'], ['苏', '东坡'], ['司马', '相如'], ['东坡', '居士印'], ['知不足', '斋藏书'], ['天下', '为公', '人民心'], ['不以', '物喜不', '以己悲']])
  })
  it('leaves out what no longer fits, and blanks', () => {
    expect(columns('一二三四五六七八九十')!.join('')).toBe('一二三四五六七八九')
    expect(columns(' 苏　东 坡 ')).toEqual(['苏', '东坡'])
    expect(columns('𠮷田')).toEqual(['𠮷田'])
  })
  it('stays a line in letters', () => {
    expect(cutting(' Li  Ming ')).toEqual({ line: 'Li Ming' })
    expect(cutting('x'.repeat(40))).toEqual({ line: 'x'.repeat(24) })
  })
})
