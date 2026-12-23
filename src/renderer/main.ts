import 'katex/dist/katex.min.css'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-gapcursor/style/gapcursor.css'
import './styles/app.css'
import './styles/editor.css'
import { setLocale } from '../shared/i18n'
import { App } from './app'
import { themeLink } from './ui/dom'

// Before the document: a long one takes a while to lay out, and a theme that came later would mean doing it again.
// Also before `init`, because from then on the main process expects answers.
const theme = new URLSearchParams(location.search).get('theme')
if (theme) await themeLink(theme).loaded
const init = await window.cinnabar.init()
setLocale(init.locale)
document.documentElement.lang = init.locale === 'zh' ? 'zh-CN' : 'en'
new App(init)
