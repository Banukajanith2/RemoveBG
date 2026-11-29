// Image decoding. The original ImageBitmap is kept at full resolution for the final export
// and is never modified. Copies for inference or export are made with createImageBitmap.

export interface SourceImage {
  name: string;
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export async function decodeFile(file: File): Promise<SourceImage> {
  // 'from-image' applies the EXIF orientation, so width and height are as the photo looks.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  return { name: file.name, bitmap, width: bitmap.width, height: bitmap.height };
}

/** A resized copy for model input (stretched to the model size, like rembg). */
export function modelInputCopy(src: ImageBitmap, width: number, height: number): Promise<ImageBitmap> {
  return createImageBitmap(src, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
}

/** A full-size copy that can be transferred to the worker (the original stays here). */
export function fullCopy(src: ImageBitmap): Promise<ImageBitmap> {
  return createImageBitmap(src);
}

export function baseName(name: string): string {
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name).replace(/[^\w.-]+/g, '_') || 'image';
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1]!, 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
