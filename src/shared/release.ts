export interface Package { file: string; sha512: string; size: number }
/**
 * What `latest.yml` says, the file electron-builder writes beside an installer. `soft` is the program alone, added by
 * `build/soft.mjs`; it only fits where everything around the program is that of the same `runtime`.
 */
export interface Release extends Package { version: string; soft?: Package & { runtime: string } }

/** Takes only what has exactly the expected form: the file name ends up on the disk and is started from there. */
export function parseRelease(yml: string): Release | null {
  const field = (name: string, form: string, before = '') => new RegExp(`^${before}${name}:[ \\t]*(['"]?)(${form})\\1[ \\t]*\\r?$`, 'm').exec(yml)?.[2]
  const version = field('version', '\\d+\\.\\d+\\.\\d+')
  const file = field('path', '[\\w-][\\w.-]*\\.exe')
  const sha512 = field('sha512', '[A-Za-z0-9+/]{86}==')
  const size = Number(field('size', '[1-9]\\d{0,9}', '[ \\t]+'))
  if (!version || !file || !sha512 || !size) return null
  const soft = { file: field('softPath', '[\\w-][\\w.-]*\\.br'), sha512: field('softSha512', '[A-Za-z0-9+/]{86}=='), size: Number(field('softSize', '[1-9]\\d{0,9}')), runtime: field('softRuntime', 'runtime-[0-9a-f]{12}') }
  return { version, file, sha512, size, ...(soft.file && soft.sha512 && soft.size && soft.runtime ? { soft: soft as Release['soft'] } : {}) }
}

/**
 * Versions between two releases have a fourth number. npm and electron-builder allow only three, so `package.json`
 * has it as 0.6.0+1, which is shown as 0.6.0.1.
 */
export const shownVersion = (version: string): string => version.replace('+', '.')

/** Compares releases, so the fourth number does not matter. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('.').map((x) => parseInt(x, 10) || 0))
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  return false
}

/** The same with the fourth number: which of two copies of the app was made later. */
export function isLater(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => Number(/\+(\d+)$/.exec(v)?.[1] ?? 0))
  return isNewer(version, than) || !isNewer(than, version) && a > b
}
