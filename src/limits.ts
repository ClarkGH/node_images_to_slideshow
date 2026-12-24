/* What one request may hold. Decided 2026-11-27; the frame count was
 * kept after slice 6 measured render memory and time per frame. */
export const MAX_FRAMES = 30;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
/* All images together. Bounds the memory one request can take, well
 * under MAX_FRAMES × MAX_IMAGE_BYTES. */
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
/* Read from the image header before decoding, so a small file that
 * unpacks to a huge picture (a decompression bomb) is refused early. */
export const MAX_PIXELS = 50_000_000;
/* One song. A five-minute MP3 at the highest common bitrate is ~12 MB. */
export const MAX_MUSIC_BYTES = 25 * 1024 * 1024;

export type Limits = {
  maxFrames: number;
  maxImageBytes: number;
  maxTotalBytes: number;
  maxPixels: number;
  maxMusicBytes: number;
};

/* The real limits. Validation takes a Limits so specs can use small ones
 * instead of building 100 MB of test data. */
export const LIMITS: Limits = {
  maxFrames: MAX_FRAMES,
  maxImageBytes: MAX_IMAGE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES,
  maxPixels: MAX_PIXELS,
  maxMusicBytes: MAX_MUSIC_BYTES,
};
