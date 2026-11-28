/* Header-only images for specs: just the bytes the header parser reads
 * (src/images.ts), not a decodable picture. Real files from ffmpeg are
 * checked in the real-render step. */

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [
  (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff,
];

/* Signature, then an IHDR chunk (length, "IHDR", width, height, 5 more
 * header bytes, a CRC the parser doesn't check). */
export const pngHeader = (width: number, height: number): Buffer =>
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...u32(13), ...Buffer.from("IHDR"), ...u32(width), ...u32(height),
    8, 2, 0, 0, 0,
    0, 0, 0, 0,
  ]);

/* A segment: marker, then a length that counts itself plus the body. */
const segment = (marker: number, body: number[]) => [
  0xff, marker, ...u16(body.length + 2), ...body,
];

type JpegOptions = {
  /* The start-of-frame marker: 0xC0 baseline, 0xC2 progressive, … */
  sof?: number;
  /* Bytes of an APP1 (Exif) segment before the frame, as phones write. */
  exifBytes?: number;
  /* 0xFF fill bytes before the frame marker (allowed by the format). */
  fill?: number;
};

/* Start marker, a JFIF APP0, optional Exif, the frame header with height
 * then width, then the start of scan and end markers. */
export const jpegHeader = (
  width: number,
  height: number,
  { sof = 0xc0, exifBytes = 0, fill = 0 }: JpegOptions = {},
): Buffer =>
  Buffer.from([
    0xff, 0xd8,
    ...segment(0xe0, [...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(exifBytes ? segment(0xe1, Array<number>(exifBytes).fill(0)) : []),
    ...Array<number>(fill).fill(0xff),
    ...segment(sof, [8, ...u16(height), ...u16(width), 3,
      1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
    0xff, 0xd9,
  ]);

export const dataUrl = (bytes: Buffer, mime = "image/jpeg"): string =>
  `data:${mime};base64,${bytes.toString("base64")}`;
