/** Writes one tall PNG from slices, which no canvas or texture could hold as a whole. */
import type { NativeImage } from 'electron'
import { once } from 'node:events'
import { crc32, createDeflate } from 'node:zlib'

const chunk = (type: string, data: Buffer): Buffer => {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8)
  return out
}

export class PngWriter {
  private deflate = createDeflate({ level: 6 })
  private packed: Buffer[] = []
  private width = 0
  private height = 0
  private above = Buffer.alloc(0)

  constructor() { this.deflate.on('data', (d: Buffer) => { this.packed.push(d) }) }

  async add(slice: NativeImage): Promise<void> {
    const { width, height } = slice.getSize()
    const bgra = slice.toBitmap()
    this.width ||= width
    if (!height || width !== this.width) throw new Error('The picture could not be captured.')
    this.height += height
    const line = width * 3 + 1
    const rows = Buffer.alloc(line * height)
    let above = this.above.length ? this.above : Buffer.alloc(line)
    for (let y = 0; y < height; y++) {
      const row = Buffer.alloc(line)
      const at = y * line
      // Filter 2 stores the difference to the row above, which is mostly nothing.
      rows[at] = 2
      for (let x = 0, from = y * width * 4, to = 1; x < width; x++, from += 4, to += 3) {
        row[to] = bgra[from + 2]; row[to + 1] = bgra[from + 1]; row[to + 2] = bgra[from]
        rows[at + to] = row[to] - above[to]; rows[at + to + 1] = row[to + 1] - above[to + 1]; rows[at + to + 2] = row[to + 2] - above[to + 2]
      }
      above = row
    }
    this.above = above
    if (!this.deflate.write(rows)) await once(this.deflate, 'drain')
  }

  async end(): Promise<Buffer> {
    this.deflate.end()
    await once(this.deflate, 'end')
    const head = Buffer.alloc(13)
    head.writeUInt32BE(this.width)
    head.writeUInt32BE(this.height, 4)
    head.set([8, 2, 0, 0, 0], 8)
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), ...this.packed.map((d) => chunk('IDAT', d)), chunk('IEND', Buffer.alloc(0))])
  }
}
