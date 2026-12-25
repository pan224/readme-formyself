/** Which AI programs get the skill by which they write for this editor (`main/skill.ts`). Asked at the start when one has not got it, once for each, and in the help menu. */
import type { SkillPlace } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h, toast } from './dom'

const has = (p: SkillPlace) => p.state !== 'none'

/** What was found out about the programs on this computer. */
function summary(places: SkillPlace[]): string {
  const here = places.filter((p) => p.found || has(p))
  if (!here.length) return tr('这台电脑上没有找到认得的 AI 工具。', 'None of the AI tools known to Cinnabar was found on this computer.')
  const own = here.filter(has).length
  const through = here.filter((p) => !has(p) && places.some((q) => p.reads.includes(q.id) && has(q))).length
  const none = here.length - own - through
  if (!none) return tr(`检查过了：这台电脑上的 ${here.length} 个 AI 工具都能用上，不用再装。`, `Checked: all ${here.length} AI tools on this computer have it already.`)
  return tr(`检查过了：这台电脑上有 ${here.length} 个 AI 工具，${own ? `${own} 个装过了，` : ''}${through ? `${through} 个能读到别家装好的，` : ''}${none} 个还没有。`,
    `Checked: ${here.length} AI tools on this computer, ${own} with the skill, ${through} that read it from another, ${none} without.`)
}

let open = false
export async function chooseSkills(offered = false): Promise<void> {
  if (open) return
  open = true
  try {
    const places = await window.cinnabar.skillPlaces()
    // What is there, and those in use that nobody has decided about, but only once where several read the same folder.
    const undecided = places.some((p) => p.fresh) ? places.filter((p) => p.fresh) : places.some(has) ? [] : places.filter((p) => p.found)
    const chosen = new Set(places.filter(has).map((p) => p.id))
    for (const p of [...undecided].sort((a, b) => a.reads.length - b.reads.length)) if (!p.reads.some((id) => chosen.has(id))) chosen.add(p.id)
    const boxes = places.toSorted((a, b) => Number(b.found || has(b)) - Number(a.found || has(a))).map((p) => ({ p, box: h('input', { type: 'checkbox', checked: chosen.has(p.id) }), note: h('em') }))
    const wanted = await new Promise<string[] | null>((done) => {
      const finish = (v: string[] | null) => { dialog.close(); dialog.remove(); done(v) }
      const ok = h('button', { type: 'submit', className: 'primary' })
      const said = ({ p, box }: (typeof boxes)[number]): string => {
        if (box.checked) return { none: tr('会装上', 'will be installed'), current: tr('已装上', 'installed'), old: tr('会换成新的', 'will be updated'), changed: tr('你改过，不会动它', 'changed by you, stays as it is') }[p.state]
        if (has(p)) return p.state === 'changed' ? tr('会放进回收站', 'goes to the recycle bin') : tr('会移走', 'will be removed')
        if (!p.found) return tr('这台电脑上没找到', 'not found here')
        const other = boxes.find((x) => x.box.checked && p.reads.includes(x.p.id))
        if (other) return tr(`会读 ${other.p.name} 那份，不用另装`, `reads the one of ${other.p.name}`)
        return tr('还没装', 'not installed')
      }
      const update = () => {
        for (const x of boxes) x.note.textContent = said(x)
        const put = boxes.filter((x) => x.box.checked && (x.p.state === 'none' || x.p.state === 'old')).length
        const away = boxes.filter((x) => !x.box.checked && has(x.p)).length
        ok.textContent = put && away ? tr(`装 ${put} 个，移走 ${away} 个`, `Install ${put}, Remove ${away}`) : put ? tr(`装上 ${put} 个`, `Install ${put}`) : away ? tr(`移走 ${away} 个`, `Remove ${away}`) : tr('没有要改的', 'Nothing to Change')
        ok.disabled = !put && !away
      }
      update()
      const cancel = h('button', { type: 'button', onclick: () => finish(null) }, offered ? tr('不用了', 'No, Thanks') : tr('关闭', 'Close'))
      const dialog = h('dialog', { className: 'md-dialog skills', ariaLabel: tr('给 AI 工具安装写作 skill', 'Install the writing skill for AI tools'), oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
        h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (!ok.disabled) finish(boxes.filter((x) => x.box.checked).map((x) => x.p.id)) }, onchange: update },
          h('h3', null, tr('给 AI 工具安装写作 skill', 'Install the Writing Skill for AI Tools')),
          h('p', null, tr('装上以后，它们写 Markdown 时会照着这个编辑器的写法来，用上公式编号、图注、批注，写完自己检查一遍。只往下面的文件夹里放几个文本文件，软件更新时跟着更新，取消勾选就移走。',
            'The tools you choose will write Markdown the way this editor reads it, and check it afterwards. This puts a few text files into the folders below, updates them with the app, and removes them when you clear the box.')),
          h('p', { className: 'skill-summary' }, summary(places)),
          h('div', { className: 'skill-list' }, ...boxes.map(({ p, box, note }) => h('label', { className: p.found || has(p) ? '' : 'absent', data: { id: p.id } }, box,
            h('span', null, h('b', null, p.name), h('small', null, p.folder + (p.id === 'codex' ? tr('，几家公用的文件夹', ', shared by several') : ''))), note))),
          h('div', { className: 'md-dialog-buttons' }, offered && h('span', null, tr('以后在“帮助”菜单里也能装。', 'You will find this in the Help menu later.')), cancel, ok)))
      document.body.append(dialog)
      dialog.showModal();
      (ok.disabled ? cancel : ok).focus()
    })
    if (!wanted) return
    const { failed } = await window.cinnabar.setSkill(wanted)
    if (failed.length) toast(tr('有的没有装好：', 'Some did not work: ') + failed.join('; '), undefined, 9000)
    else toast(wanted.length ? tr('好了。在这些工具里新开一个对话就会用上。', 'Done. New conversations in these tools will use it.') : tr('已经移走。', 'Removed.'))
  } finally { open = false }
}
