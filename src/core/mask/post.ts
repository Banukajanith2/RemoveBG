/** Min-max normalizes raw output to 0..1 (ISNet). A constant input maps to all zeros. */
export function minMaxNormalize(raw: Float32Array, out: Float32Array = new Float32Array(raw.length)): Float32Array {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]!;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const range = mx - mn;
  if (!(range > 1e-12)) {
    out.fill(0);
    return out;
  }
  const k = 1 / range;
  for (let i = 0; i < raw.length; i++) out[i] = (raw[i]! - mn) * k;
  return out;
}

/** Logistic sigmoid (BiRefNet outputs logits). */
export function sigmoid(raw: Float32Array, out: Float32Array = new Float32Array(raw.length)): Float32Array {
  for (let i = 0; i < raw.length; i++) out[i] = 1 / (1 + Math.exp(-raw[i]!));
  return out;
}

/** Quantizes 0..1 floats to 0..255 bytes with rounding and clamping. */
export function unitToUint8(src: Float32Array, out: Uint8Array = new Uint8Array(src.length)): Uint8Array {
  for (let i = 0; i < src.length; i++) {
    const v = Math.round(src[i]! * 255);
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}
