/** What `latest.yml` says, the file electron-builder writes beside an installer. */
export interface Release { version: string; file: string; sha512: string; size: number }

/** Takes only what has exactly the expected form: the file name ends up on the disk and is started from there. */
export function parseRelease(yml: string): Release | null {
  const field = (name: string, form: string, before = '') => new RegExp(`^${before}${name}:[ \\t]*(['"]?)(${form})\\1[ \\t]*\\r?$`, 'm').exec(yml)?.[2]
  const version = field('version', '\\d+\\.\\d+\\.\\d+')
  const file = field('path', '[\\w-][\\w.-]*\\.exe')
  const sha512 = field('sha512', '[A-Za-z0-9+/]{86}==')
  const size = Number(field('size', '[1-9]\\d{0,9}', '[ \\t]+'))
  return version && file && sha512 && size ? { version, file, sha512, size } : null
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
