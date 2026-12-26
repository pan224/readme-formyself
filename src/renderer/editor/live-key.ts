import { PluginKey } from 'prosemirror-state'
import type { DecorationSet } from 'prosemirror-view'
import type { LinkRef } from './inline'

export interface LiveState {
  deco: DecorationSet
  refs: ReadonlyMap<string, LinkRef>
  /** Labels of the notes. */
  notes: ReadonlySet<string>
  refsKey: string
  /** Start of the textblock that shows its markers, or -1. */
  active: number
}
/** Its meta is 'all' when settings or paths have changed, 'block' to look at the block with the caret again. */
export const liveKey = new PluginKey<LiveState>('live-preview')
/** Marks a change by which a command gives a formula a number: the others make room for it (`link-keeper.ts`). */
export const numberingKey = 'number-formula'
