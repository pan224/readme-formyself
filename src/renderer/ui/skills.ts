/** Which AI programs get the skill by which they write for this editor (`main/skill.ts`). Asked once on a new computer, and in the help menu. */
import type { SkillPlace } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h, toast } from './dom'

const said = (p: SkillPlace): string => ({
  none: p.found ? '' : tr('这台电脑上没找到', 'not found here'), current: tr('已装上', 'installed'),
  old: tr('会换成新的', 'will be updated'), changed: tr('内容改过，不会动它', 'changed by hand, stays as it is')
})[p.state]

let open = false
export async function chooseSkills(): Promise<void> {
  if (open) return
  open = true
  try {
    const { places, first } = await window.cinnabar.skillPlaces()
    const has = (p: SkillPlace) => p.state !== 'none'
    // Those in use, unless somebody has chosen before.
    const chosen = new Set(places.filter((p) => (places.some(has) ? has(p) : p.found)).map((p) => p.id))
    const boxes = places.toSorted((a, b) => Number(b.found || has(b)) - Number(a.found || has(a))).map((p) => ({ p, box: h('input', { type: 'checkbox', checked: chosen.has(p.id) }) }))
    const wanted = await new Promise<string[] | null>((done) => {
      const finish = (v: string[] | null) => { dialog.close(); dialog.remove(); done(v) }
      const ok = h('button', { type: 'submit', className: 'primary' })
      const label = () => {
        const [on, before] = [boxes.filter((x) => x.box.checked).length, boxes.filter((x) => has(x.p)).length]
        ok.textContent = on || !before ? tr(`装到选中的 ${on} 个`, `Install for ${on}`) : tr('全部移走', 'Remove All')
        ok.disabled = !on && !before
      }
      label()
      const dialog = h('dialog', { className: 'md-dialog skills', ariaLabel: tr('给 AI 工具安装写作 skill', 'Install the writing skill for AI tools'), oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
        h('form', { onsubmit: (e: Event) => { e.preventDefault(); finish(boxes.filter((x) => x.box.checked).map((x) => x.p.id)) }, onchange: label },
          h('h3', null, tr('给 AI 工具安装写作 skill', 'Install the Writing Skill for AI Tools')),
          h('p', null, tr('装上以后，它们写 Markdown 时会照着这个编辑器的写法来，用上公式编号、图注、批注，写完自己检查一遍。只往下面的文件夹里放几个文本文件，软件更新时跟着更新，取消勾选就移走。',
            'The tools you choose will write Markdown the way this editor reads it, and check it afterwards. This puts a few text files into the folders below, updates them with the app, and removes them when you clear the box.')),
          h('div', { className: 'skill-list' }, ...boxes.map(({ p, box }) => h('label', { className: p.found || has(p) ? '' : 'absent', data: { id: p.id } }, box,
            h('span', null, h('b', null, p.name), h('small', null, p.folder + (p.id === 'codex' ? tr('，公用文件夹，别的工具大多也会读', ', shared: most of the others read it, too') : ''))), h('em', null, said(p))))),
          h('div', { className: 'md-dialog-buttons' },
            first && h('span', null, tr('以后在“帮助”菜单里也能找到。', 'You will find this in the Help menu later.')),
            h('button', { type: 'button', onclick: () => finish(null) }, first ? tr('以后再说', 'Not Now') : tr('取消', 'Cancel')), ok)))
      document.body.append(dialog)
      dialog.showModal()
      ok.focus()
    })
    if (!wanted) return
    const { failed } = await window.cinnabar.setSkill(wanted)
    if (failed.length) toast(tr('有的没有装好：', 'Some did not work: ') + failed.join('; '), undefined, 9000)
    else toast(wanted.length ? tr('装好了。在这些工具里新开一个对话就会用上。', 'Installed. New conversations in these tools will use it.') : tr('已经移走。', 'Removed.'))
  } finally { open = false }
}
