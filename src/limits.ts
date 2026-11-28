/* What one request may hold. Decided 2026-11-27; revisit the frame count
 * once slice 6 measures memory per frame. */
export const MAX_FRAMES = 30;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
/* All images together. Bounds the memory one request can take, well
 * under MAX_FRAMES × MAX_IMAGE_BYTES. */
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
/* Read from the image header before decoding, so a small file that
 * unpacks to a huge picture (a decompression bomb) is refused early. */
export const MAX_PIXELS = 50_000_000;

export type Limits = {
  maxFrames: number;
  maxImageBytes: number;
  maxTotalBytes: number;
  maxPixels: number;
};

/* The real limits. Validation takes a Limits so specs can use small ones
 * instead of building 100 MB of test data. */
export const LIMITS: Limits = {
  maxFrames: MAX_FRAMES,
  maxImageBytes: MAX_IMAGE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES,
  maxPixels: MAX_PIXELS,
};

/* The JSON body limit (Express's default is 100kb, too small for one
 * screenshot): the total in base64 (4 bytes for every 3), plus room for
 * each data-URL prefix and the JSON around them. */
export const BODY_LIMIT_BYTES =
  Math.ceil((MAX_TOTAL_BYTES * 4) / 3) + MAX_FRAMES * 64 + 64 * 1024;
