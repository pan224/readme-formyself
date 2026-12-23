import 'katex/dist/katex.min.css'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-gapcursor/style/gapcursor.css'
import './styles/app.css'
import './styles/editor.css'
import { setLocale } from '../shared/i18n'
import { App } from './app'

const init = await window.cinnabar.init()
setLocale(init.locale)
document.documentElement.lang = init.locale === 'zh' ? 'zh-CN' : 'en'
new App(init)
