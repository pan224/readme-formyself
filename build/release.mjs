/**
 * Publishes a version on GitHub: `node build/release.mjs 0.5.0 --latest <files…>`.
 * The tag `v<version>` must have been pushed, and CHANGELOG.md must have a section for it. Works on a draft until every
 * file has arrived with the right checksum; started again, it goes on where it stopped. Without `--latest` the version
 * is not offered as an update. The login is GH_TOKEN or the one Git uses; it is passed to curl on its standard input.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

const REPO = 'pan224/readme-formyself'
const [version, ...rest] = process.argv.slice(2)
const latest = rest.includes('--latest')
const files = rest.filter((x) => x !== '--latest')
const fail = (m) => { console.error(m); process.exit(1) }
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !files.length) fail('usage: node build/release.mjs <version> [--latest] <files…>')
if (latest) {
  const yml = files.find((f) => basename(f) === 'latest.yml')
  if (!yml) fail('the latest version needs latest.yml, or the app cannot find the update')
  const small = /^softPath: (.+)$/m.exec(readFileSync(yml, 'utf8'))?.[1].trim()
  if (!small) fail('latest.yml says nothing about the small package: run build/soft.mjs')
  if (!files.some((f) => basename(f) === small)) fail(`the latest version needs ${small}, too`)
}

const section = readFileSync(join(import.meta.dirname, '../CHANGELOG.md'), 'utf8').split(/^## /m).find((s) => s.startsWith(version + '（'))
if (!section) fail(`CHANGELOG.md says nothing about ${version}`)
const notes = section.replace(/^.*\n+/, '').trim() + `\n\n---\n\n下载 \`.exe\` 安装，需要 64 位 Windows 10 或 11。安装包没有代码签名，Windows 可能提示“未知发布者”。${latest ? '`.br` 和 `latest.yml` 供软件自己更新时使用，不用下载。' : '这是旧版本，建议使用[最新版](https://github.com/' + REPO + '/releases/latest)。'}`

const token = process.env.GH_TOKEN || /^password=(.*)$/m.exec(spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }).stdout)?.[1]
if (!token) fail('no login for GitHub found')

const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function api(method, url, { json, file } = {}) {
  const args = ['-sS', '--fail-with-body', '-K', '-', '-X', method, '-w', '\n%{http_code}', '-H', 'Accept: application/vnd.github+json', '-H', 'User-Agent: release-script']
  // Escaped, because curl for Windows reads its arguments in the code page of the system.
  if (json) args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(json).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
  if (file) args.push('-H', 'Content-Type: application/octet-stream', '-T', file)
  else args.push('--max-time', '60', '--retry', method === 'GET' ? '4' : '0', '--retry-all-errors')
  const go = () => spawnSync('curl', [...args, url.startsWith('https:') ? url : `https://api.github.com/repos/${REPO}${url}`], { input: `header = "Authorization: Bearer ${token}"\n`, encoding: 'utf8', maxBuffer: 1 << 26 })
  let r = go()
  // No connection came about, so nothing has been done yet and it is safe to ask again.
  for (let i = 0; i < 6 && [5, 6, 7, 35].includes(r.status); i++) { wait(3000); r = go() }
  const at = r.stdout.lastIndexOf('\n')
  const status = Number(r.stdout.slice(at + 1))
  const body = r.stdout.slice(0, at)
  return { status, body: body ? JSON.parse(body) : null, error: r.stderr.trim() }
}
const need = (r, what) => (r.status >= 200 && r.status < 300 ? r.body : fail(`${what}: HTTP ${r.status} ${r.body?.message ?? ''} ${r.error}`))

const tag = 'v' + version
need(api('GET', `/git/ref/tags/${tag}`), `the tag ${tag} is not on GitHub`)
let release = need(api('GET', '/releases?per_page=100'), 'reading the releases').find((r) => r.tag_name === tag)
if (release && !release.draft) fail(`${tag} is already published: ${release.html_url}`)
const about = { tag_name: tag, name: `${Number(version.split('.')[1]) < 5 && version.startsWith('0.') ? 'Mojian' : 'Cinnabar'} ${version}`, body: notes }
release = release ? need(api('PATCH', `/releases/${release.id}`, { json: about }), 'updating the draft') : need(api('POST', '/releases', { json: { ...about, draft: true } }), 'creating the draft')

for (const path of files) {
  const name = basename(path).replaceAll(' ', '-')
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(path)).digest('hex')
  const right = (a) => a.state === 'uploaded' && a.size === statSync(path).size && a.digest === digest
  for (let i = 1; ; i++) {
    const there = need(api('GET', `/releases/${release.id}/assets?per_page=100`), 'reading the files of the draft').find((a) => a.name === name)
    if (there && right(there)) { console.log(`${tag}  ${name} uploaded and checked`); break }
    // What an interrupted upload left in this draft.
    if (there) need(api('DELETE', `/releases/assets/${there.id}`), 'removing an incomplete file')
    if (i > 4) fail(`${name} could not be uploaded`)
    const r = api('POST', `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { file: path })
    if (r.status !== 201) { console.log(`${tag}  ${name}, attempt ${i}: HTTP ${r.status} ${r.body?.message ?? ''} ${r.error}`); wait(3000) }
  }
}
const done = need(api('PATCH', `/releases/${release.id}`, { json: { draft: false, make_latest: String(latest) } }), 'publishing')
console.log(`${tag}  published: ${done.html_url}`)
