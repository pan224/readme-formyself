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

/** Says how many points an inch has, by which other programs know how large to show it. */
export function withDensity(png: Buffer, dpi: number): Buffer {
  const data = Buffer.alloc(9)
  data.writeUInt32BE(Math.round(dpi / 0.0254))
  data.writeUInt32BE(Math.round(dpi / 0.0254), 4)
  data[8] = 1
  // Behind the first chunk, which is always as long.
  return Buffer.concat([png.subarray(0, 33), chunk('pHYs', data), png.subarray(33)])
}

export class PngWriter {
  private deflate = createDeflate({ level: 6 })
  private packed: Buffer[] = []
  private width = 0
  private height = 0
  /** The last row of the slice before, as it came. */
  private above: Uint8Array = new Uint8Array(0)

  constructor() { this.deflate.on('data', (d: Buffer) => { this.packed.push(d) }) }

  async add(slice: NativeImage): Promise<void> {
    const { width, height } = slice.getSize()
    const bgra = slice.toBitmap()
    this.width ||= width
    if (!height || width !== this.width) throw new Error('The picture could not be captured.')
    this.height += height
    const line = width * 4
    const rows = Buffer.alloc((width * 3 + 1) * height)
    let above: Uint8Array = this.above.length ? this.above : new Uint8Array(line)
    let to = 0
    for (let y = 0; y < height; y++) {
      const row = bgra.subarray(y * line, (y + 1) * line)
      // Filter 2 stores the difference to the row above, which is mostly nothing.
      rows[to++] = 2
      for (let i = 0; i < line; i += 4) {
        rows[to++] = row[i + 2] - above[i + 2]
        rows[to++] = row[i + 1] - above[i + 1]
        rows[to++] = row[i] - above[i]
      }
      above = row
    }
    // A copy: the slice it belongs to is large.
    this.above = Uint8Array.from(above)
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
