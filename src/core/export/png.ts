export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  /** 6 = RGBA, 2 = RGB, 0 = gray, 4 = gray + alpha, 3 = palette. */
  colorType: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Reads the IHDR chunk. Throws if the bytes are not a PNG. */
export function readPngInfo(bytes: Uint8Array): PngInfo {
  if (bytes.length < 33) throw new Error('Not a PNG: too short');
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('Not a PNG: bad signature');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (type !== 'IHDR') throw new Error('Not a PNG: first chunk is not IHDR');
  return {
    width: dv.getUint32(16),
    height: dv.getUint32(20),
    bitDepth: bytes[24]!,
    colorType: bytes[25]!,
  };
}
