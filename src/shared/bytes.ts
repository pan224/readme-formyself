/**
 * Text files with some bytes that are not UTF-8, because a program added a line in another encoding, say. Each such
 * byte becomes half of a surrogate pair, U+DC80 to U+DCFF, which shows as � and occurs in no proper text. So it is
 * still known when the file is written, and what was not touched keeps its bytes.
 */

/** Length of the character that begins at `i`, or 0 if none does. */
function charAt(buf: Uint8Array, i: number): number {
  const a = buf[i]
  if (a < 0x80) return 1
  const more = a >= 0xc2 && a <= 0xdf ? 1 : a >= 0xe0 && a <= 0xef ? 2 : a >= 0xf0 && a <= 0xf4 ? 3 : 0
  for (let k = 1; k <= more; k++) if (!(buf[i + k] >= 0x80 && buf[i + k] <= 0xbf)) return 0
  const b = buf[i + 1]
  // Too long a form, half a pair, or beyond the last character.
  if (a === 0xe0 && b < 0xa0 || a === 0xed && b > 0x9f || a === 0xf0 && b < 0x90 || a === 0xf4 && b > 0x8f) return 0
  return more && more + 1
}

export function textOf(buf: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true })
  try { return utf8.decode(buf) } catch { /* not all of it is */ }
  let out = ''
  let from = 0
  for (let i = 0; i < buf.length;) {
    const n = charAt(buf, i)
    if (n) { i += n; continue }
    out += utf8.decode(buf.subarray(from, i)) + String.fromCharCode(0xdc00 + buf[i])
    from = ++i
  }
  return out + utf8.decode(buf.subarray(from))
}

export function bytesOf(text: string, bom = false): Buffer {
  if (!bom && text.isWellFormed()) return Buffer.from(text, 'utf8')
  const parts = text.split(/([\uDC80-\uDCFF]+)/u)
  return Buffer.concat([Buffer.from(bom ? [0xef, 0xbb, 0xbf] : []), ...parts.map((s, i) => (i % 2 ? Buffer.from([...s].map((c) => c.charCodeAt(0) - 0xdc00)) : Buffer.from(s, 'utf8')))])
}
