/* What an image file is and how big its picture is, read from its first
 * bytes. Never trusts a file name or a declared MIME type. Pure. */

export type ImageType = "png" | "jpeg";
export type Dimensions = { width: number; height: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, prefix: readonly number[]) =>
  prefix.every((byte, i) => bytes[i] === byte);

/* The file's real type from its magic bytes, or null for anything else
 * (a text file renamed .jpg included). */
export const sniffType = (bytes: Uint8Array): ImageType | null => {
  if (startsWith(bytes, PNG_SIGNATURE)) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  return null;
};

/* PNG: the IHDR chunk must come first; width and height are its first
 * two 4-byte big-endian numbers. */
const pngDimensions = (bytes: Buffer): Dimensions | null => {
  if (bytes.length < 24) return null;
  if (bytes.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

/* JPEG start-of-frame markers: baseline, progressive, lossless and the
 * arithmetic-coded variants. C4 (Huffman tables), C8 (reserved) and CC
 * (arithmetic conditioning) share the range but aren't frames. */
const isStartOfFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf &&
  marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/* Markers with no length field after them. */
const isStandalone = (marker: number) =>
  marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);

/* JPEG: walk the segments after the start marker until a start-of-frame,
 * which holds height then width. Reaching the image data (SOS) or the
 * end without one means the header is broken. */
const jpegDimensions = (bytes: Buffer): Dimensions | null => {
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1] ?? 0;
    // Any number of 0xFF fill bytes may sit before a marker.
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1] ?? 0;
    }
    offset += 2;
    if (isStandalone(marker)) continue;
    if (marker === 0xda || marker === 0xd9) return null;
    if (offset + 2 > bytes.length) return null;

    const length = bytes.readUInt16BE(offset);
    if (length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (offset + 7 > bytes.length) return null;
      return {
        height: bytes.readUInt16BE(offset + 3),
        width: bytes.readUInt16BE(offset + 5),
      };
    }
    offset += length;
  }
  return null;
};

/* Width and height from the header, without decoding the picture. null
 * when the header is missing, cut short or malformed, or a side is 0. */
export const readDimensions = (
  bytes: Buffer,
  type: ImageType,
): Dimensions | null => {
  const found = type === "png" ? pngDimensions(bytes) : jpegDimensions(bytes);
  if (!found || found.width === 0 || found.height === 0) return null;
  return found;
};
