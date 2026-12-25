import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/types'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<any>
const send = (channel: string) => (...args: unknown[]) => ipcRenderer.send(channel, ...args)
const listen = (channel: string) => (cb: (...args: any[]) => void) => { ipcRenderer.on(channel, (_e, ...args) => cb(...args)) }

const bridge: Bridge = {
  init: call('init'),
  onCommand: listen('cmd'),
  onSettings: listen('settings'),
  onLoadFile: listen('load-file'),
  onFileChanged: listen('file-changed'),
  onFolderChanged: listen('folder-changed'),
  onFullscreen: listen('fullscreen'),
  onUpdate: listen('update'),
  setSettings: call('set-settings'),
  mainCommand: send('main-command'),
  setMenuState: send('menu-state'),
  setFrame: send('frame'),
  menu: call('menu'),
  menuClick: send('menu-click'),
  setDocState: send('doc-state'),

  openFile: call('open-file'),
  openPath: send('open-path'),
  save: call('save'),
  confirmDiscard: call('confirm-discard'),
  confirm: call('confirm'),
  closeDoc: send('close-doc'),
  moveDoc: send('move-doc'),
  closeWindow: send('close-window'),
  saveDraft: send('save-draft'),
  removeDraft: send('remove-draft'),

  readFolder: call('read-folder'),
  listFiles: call('list-files'),
  fileNames: call('file-names'),
  searchFolder: call('search-folder'),
  chooseFolder: call('choose-folder'),
  watchFolder: send('watch-folder'),
  linksTo: call('links-to'),
  linkTargets: call('link-targets'),
  linkPreview: call('link-preview'),
  outlines: call('outlines'),
  versions: call('versions'),
  versionText: call('version-text'),
  keepVersion: call('keep-version'),
  historySize: call('history-size'),
  clearHistory: call('clear-history'),
  fileOp: call('file-op'),
  movedLinks: call('moved-links'),
  addressesFrom: call('addresses-from'),
  mendLinks: call('mend-links'),
  reveal: send('reveal'),
  openExternal: call('open-external'),
  recent: call('recent'),

  themes: call('themes'),
  themeCss: call('theme-css'),

  pickImages: call('pick-images'),
  openVcd: call('open-vcd'),
  vcdView: call('vcd-view'),
  vcdNext: call('vcd-next'),
  keepVcd: call('keep-vcd'),
  closeVcd: send('close-vcd'),
  importImage: call('import-image'),
  arrangeImages: call('arrange-images'),
  unarrangeImages: call('unarrange-images'),
  carryImages: call('carry-images'),
  gatherImages: call('gather-images'),
  ungatherImages: call('ungather-images'),
  addressesAfter: call('addresses-after'),
  cleanImages: call('clean-images'),
  skillPlaces: call('skill-places'),
  setSkill: call('set-skill'),
  imageFileOp: call('image-file-op'),
  pathForFile: (f) => webUtils.getPathForFile(f),

  exportDoc: call('export-doc'),
  print: send('print'),
  importDoc: call('import-doc'),
  popupMenu: call('popup-menu'),
  writeClipboard: send('write-clipboard'),
  readClipboardText: call('read-clipboard-text')
}

contextBridge.exposeInMainWorld('cinnabar', bridge)
