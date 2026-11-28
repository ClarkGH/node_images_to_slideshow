/* Judges one uploaded image by its bytes. Pure. POST /jobs runs it on
 * every frame after the upload's own rules (upload.ts). */
import {
  type Dimensions,
  type ImageType,
  readDimensions,
  sniffType,
} from "./images.ts";
import { LIMITS } from "./limits.ts";

export type ImageCheck =
  | ({ ok: true; type: ImageType } & Dimensions)
  | {
    ok: false;
    status: 400 | 413;
    code: "unsupported_type" | "unreadable_header" | "too_many_pixels";
  };

/* The real type from the magic bytes (never the name or MIME type), a
 * readable header, and a picture under the pixel cap, read from the
 * header before anything decodes it. */
export const checkImage = (
  bytes: Buffer,
  maxPixels: number = LIMITS.maxPixels,
): ImageCheck => {
  const type = sniffType(bytes);
  if (!type) return { ok: false, status: 400, code: "unsupported_type" };
  const size = readDimensions(bytes, type);
  if (!size) return { ok: false, status: 400, code: "unreadable_header" };
  if (size.width * size.height > maxPixels) {
    return { ok: false, status: 413, code: "too_many_pixels" };
  }
  return { ok: true, type, ...size };
};
