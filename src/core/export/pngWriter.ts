// Streaming PNG encoder. Rows go in strip by strip, the browser's native CompressionStream
// ('deflate' = zlib format, as PNG requires) compresses them, and the output is collected as
// small chunks. A full-size canvas or pixel buffer is never needed, so very large images can
// be exported, and the pixel values are exactly what we write (no premultiplied-alpha
// rounding like canvas.toBlob).

export type PngColor = 'rgba' | 'rgb' | 'gray';

const CHANNELS: Record<PngColor, number> = { rgba: 4, rgb: 3, gray: 1 };
const COLOR_TYPE: Record<PngColor, number> = { rgba: 6, rgb: 2, gray: 0 };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  let c = crc;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return c;
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff;
  dv.setUint32(8 + data.length, crc >>> 0);
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export class PngWriter {
  private readonly bpp: number;
  private readonly rowBytes: number;
  private prev: Uint8Array;
  private cur: Uint8Array;
  private rowsWritten = 0;
  private readonly parts: BlobPart[] = [];
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly drained: Promise<void>;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly color: PngColor = 'rgba',
  ) {
    this.bpp = CHANNELS[color];
    this.rowBytes = width * this.bpp;
    this.prev = new Uint8Array(this.rowBytes);
    this.cur = new Uint8Array(this.rowBytes);
    this.parts.push(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, width);
    dv.setUint32(4, height);
    ihdr[8] = 8; // bit depth
    ihdr[9] = COLOR_TYPE[color];
    // compression 0, filter 0, interlace 0
    this.parts.push(chunk('IHDR', ihdr));
    const cs = new CompressionStream('deflate');
    this.writer = cs.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    // Read concurrently so the compressor never stalls on back pressure.
    this.drained = (async () => {
      const reader = cs.readable.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.length) this.parts.push(chunk('IDAT', value as Uint8Array));
      }
    })();
  }

  /**
   * Adds `rows` rows from an RGBA buffer (width * rows * 4). Channels are taken from it as
   * needed: rgb drops alpha, gray takes the red channel.
   */
  async writeRows(rgba: Uint8ClampedArray | Uint8Array, rows: number): Promise<void> {
    if (this.rowsWritten + rows > this.height) throw new Error('PngWriter: too many rows');
    const { width: w, bpp, rowBytes } = this;
    const out = new Uint8Array(rows * (rowBytes + 1));
    for (let r = 0; r < rows; r++) {
      const cur = this.cur;
      const src = r * w * 4;
      if (bpp === 4) cur.set(rgba.subarray(src, src + w * 4));
      else if (bpp === 3) for (let x = 0; x < w; x++) (cur[x * 3] = rgba[src + x * 4]!), (cur[x * 3 + 1] = rgba[src + x * 4 + 1]!), (cur[x * 3 + 2] = rgba[src + x * 4 + 2]!);
      else for (let x = 0; x < w; x++) cur[x] = rgba[src + x * 4]!;
      // Paeth filter (type 4): good compression for photos and masks.
      const o = r * (rowBytes + 1);
      out[o] = 4;
      const prev = this.prev;
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= bpp ? cur[i - bpp]! : 0;
        const c = i >= bpp ? prev[i - bpp]! : 0;
        out[o + 1 + i] = (cur[i]! - paeth(a, prev[i]!, c)) & 0xff;
      }
      this.prev = cur;
      this.cur = prev;
    }
    this.rowsWritten += rows;
    await this.writer.write(out);
  }

  async finish(): Promise<Blob> {
    if (this.rowsWritten !== this.height) throw new Error(`PngWriter: ${this.rowsWritten} of ${this.height} rows written`);
    await this.writer.close();
    await this.drained;
    this.parts.push(chunk('IEND', new Uint8Array(0)));
    return new Blob(this.parts, { type: 'image/png' });
  }
}
