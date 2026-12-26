/** Which AI programs get the skill by which they write for this editor (`main/skill.ts`). Asked once on a new computer, and in the help menu. */
import type { SkillPlace } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h, toast } from './dom'

const has = (p: SkillPlace) => p.state !== 'none'
const order = (p: SkillPlace) => (p.newer ? 0 : has(p) ? 1 : p.found ? 2 : 3)

/** Which programs have it, by name, above the list. */
function summary(places: SkillPlace[]): HTMLElement {
  const names = (list: SkillPlace[]) => list.map((p) => p.name).join(tr('、', ', '))
  const without = places.filter((p) => p.found && !has(p))
  const from = (p: SkillPlace) => places.find((q) => p.reads.includes(q.id) && has(q))
  const line = (kind: string, title: string, text: string) => text && h('div', { className: kind }, h('b', null, title), h('span', null, text))
  return h('div', { className: 'skill-summary' },
    line('there', tr('已装上', 'Installed'), names(places.filter(has)) || tr('无', 'none yet')),
    line('through', tr('不用装', 'Not needed'), without.filter(from).map((p) => tr(`${p.name}（会读 ${from(p)!.name} 那份）`, `${p.name} (reads the one of ${from(p)!.name})`)).join(tr('、', ', '))),
    line('missing', tr('还没装', 'Not installed'), names(without.filter((p) => !from(p)))))
}

/** After an update, once for each new skill: what somebody has changed was left as it is. */
export function skillsBehind(names: string[]): void {
  // What the app has to say about the document comes first.
  if (document.querySelector('.md-toast, dialog[open]')) { setTimeout(() => skillsBehind(names), 2000); return }
  const some = names.slice(0, 3).join(tr('、', ', '))
  toast(names.length > 3 ? tr(`写作 skill 有新版。${some} 等 ${names.length} 处你改过，没有换`, `There is a new writing skill. ${some} and others keep the one you changed`)
    : tr(`写作 skill 有新版。${some} 里的你改过，没有换`, `There is a new writing skill. ${some} ${names.length > 1 ? 'keep' : 'keeps'} the one you changed`),
    { label: tr('看看', 'Look'), run: () => void chooseSkills() }, 12_000)
}

let open = false
export async function chooseSkills(): Promise<void> {
  if (open) return
  open = true
  try {
    const { places, first } = await window.cinnabar.skillPlaces()
    // What is there. If there is nothing yet, those in use, but only once where several read the same folder.
    const chosen = new Set(places.filter(has).map((p) => p.id))
    if (!chosen.size) for (const p of places.filter((x) => x.found).sort((a, b) => a.reads.length - b.reads.length)) if (!p.reads.some((id) => chosen.has(id))) chosen.add(p.id)
    const boxes = places.toSorted((a, b) => order(a) - order(b)).map((p) => ({ p, box: h('input', { type: 'checkbox', checked: chosen.has(p.id) }), note: h('span'), swap: h('button', { type: 'button' }), swapped: false }))
    const chose = await new Promise<{ wanted: string[]; replace: string[] } | null>((done) => {
      const finish = (v: { wanted: string[]; replace: string[] } | null) => { dialog.close(); dialog.remove(); done(v) }
      const ok = h('button', { type: 'submit', className: 'primary' })
      const said = ({ p, box, swapped }: (typeof boxes)[number]): string => {
        if (box.checked && swapped) return tr('会换掉，旧的进回收站', 'replaced, the old one goes to the recycle bin')
        if (box.checked) return { none: tr('会装上', 'will be installed'), current: tr('已装上', 'installed'), old: tr('会换成新的', 'will be updated'), changed: p.newer ? tr('有新版，你改过', 'changed by you, there is a new one') : tr('你改过，不会动它', 'changed by you, stays as it is') }[p.state]
        if (has(p)) return p.state === 'changed' ? tr('会放进回收站', 'goes to the recycle bin') : tr('会移走', 'will be removed')
        if (!p.found) return tr('这台电脑上没找到', 'not found here')
        const other = boxes.find((x) => x.box.checked && p.reads.includes(x.p.id))
        if (other) return tr(`会读 ${other.p.name} 那份，不用另装`, `reads the one of ${other.p.name}`)
        return tr('还没装', 'not installed')
      }
      const update = () => {
        for (const x of boxes) {
          x.note.textContent = said(x)
          x.swap.hidden = x.p.state !== 'changed' || !x.box.checked
          x.swap.textContent = x.swap.hidden ? '' : x.swapped ? tr('还是留着', 'Keep it') : x.p.newer ? tr('换成新版', 'Use the New One') : tr('换回自带的', 'Use the Original')
        }
        const put = boxes.filter((x) => x.box.checked && x.p.state === 'none').length
        const anew = boxes.filter((x) => x.box.checked && (x.p.state === 'old' || x.swapped)).length
        const away = boxes.filter((x) => !x.box.checked && has(x.p)).length
        const todo = [put && tr(`装 ${put} 个`, `Install ${put}`), anew && tr(`换 ${anew} 个`, `Replace ${anew}`), away && tr(`移走 ${away} 个`, `Remove ${away}`)].filter(Boolean)
        ok.textContent = todo.length > 1 ? todo.join(tr('，', ', ')) : put ? tr(`装上 ${put} 个`, `Install ${put}`) : anew ? tr(`换掉 ${anew} 个`, `Replace ${anew}`) : todo[0] || tr('没有要改的', 'Nothing to Change')
        ok.disabled = !todo.length
      }
      for (const x of boxes) x.swap.onclick = () => { x.swapped = !x.swapped; update() }
      update()
      const cancel = h('button', { type: 'button', onclick: () => finish(null) }, first ? tr('以后再说', 'Not Now') : tr('关闭', 'Close'))
      const dialog = h('dialog', { className: 'md-dialog skills', ariaLabel: tr('给 AI 工具安装写作 skill', 'Install the writing skill for AI tools'), oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
        h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (!ok.disabled) finish({ wanted: boxes.filter((x) => x.box.checked).map((x) => x.p.id), replace: boxes.filter((x) => x.box.checked && x.swapped).map((x) => x.p.id) }) }, onchange: update },
          h('h3', null, tr('给 AI 工具安装写作 skill', 'Install the Writing Skill for AI Tools')),
          h('p', null, tr('装上以后，它们写 Markdown 时会照着这个编辑器的写法来，用上公式编号、图注、批注，写完自己检查一遍。只往下面的文件夹里放几个文本文件，软件更新时跟着更新，取消勾选就移走。',
            'The tools you choose will write Markdown the way this editor reads it, and check it afterwards. This puts a few text files into the folders below, updates them with the app, and removes them when you clear the box.')),
          summary(places),
          h('div', { className: 'skill-list' }, ...boxes.map(({ p, box, note, swap }) => h('label', { className: p.found || has(p) ? '' : 'absent', data: { id: p.id } }, box,
            h('span', null, h('b', null, p.name), h('small', null, p.folder + (p.id === 'codex' ? tr('，几家公用的文件夹', ', shared by several') : ''))), h('em', null, note, swap)))),
          h('div', { className: 'md-dialog-buttons' }, first && h('span', null, tr('以后在“帮助”菜单里也能找到。', 'You will find this in the Help menu later.')), cancel, ok)))
      document.body.append(dialog)
      dialog.showModal();
      (ok.disabled ? cancel : ok).focus()
    })
    if (!chose) return
    const { wanted, replace } = chose
    const { failed } = await window.cinnabar.setSkill(wanted, replace)
    if (failed.length) toast(tr('有的没有装好：', 'Some did not work: ') + failed.join('; '), undefined, 9000)
    else toast(wanted.length ? tr('好了。在这些工具里新开一个对话就会用上。', 'Done. New conversations in these tools will use it.') : tr('已经移走。', 'Removed.'))
  } finally { open = false }
}
