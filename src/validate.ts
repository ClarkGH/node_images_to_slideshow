/* Checks a /slideshow request body before anything touches the disk.
 * Pure: returns a result, never throws, so the route only has to send
 * it. Every rejection is a short code (and the image's index when one
 * image is the problem). */
import {
  type Dimensions,
  type ImageType,
  readDimensions,
  sniffType,
} from "./images.ts";
import { type Limits, LIMITS, MAX_IMAGE_BYTES } from "./limits.ts";

export type ValidImage = Dimensions & { bytes: Buffer; type: ImageType };

export type RejectionCode =
  | "bad_request"
  | "no_images"
  | "too_many_images"
  | "not_a_data_url"
  | "bad_base64"
  | "image_too_large"
  | "total_too_large"
  | "unsupported_type"
  | "unreadable_header"
  | "too_many_pixels";

export type ValidationResult =
  | { ok: true; images: ValidImage[] }
  | { ok: false; status: 400 | 413; code: RejectionCode; index?: number };

/* "data:<anything>;base64,<payload>". The declared type is ignored: the
 * bytes decide (sniffType). The old regex lacked the ";", so the prefix
 * was never stripped and got decoded as junk. */
const DATA_URL = /^data:[^,;]*;base64,(.*)$/s;
/* Strict base64: Buffer.from(…, "base64") silently skips bad characters,
 * which would turn garbage into a "valid" short file. Checked without a
 * repeated regex group: on a payload of several MB, V8's regex engine
 * recurses on one and overflows the stack. */
const NOT_BASE64 = /[^A-Za-z0-9+/=]/;
const isStrictBase64 = (payload: string): boolean => {
  if (payload.length % 4 !== 0 || NOT_BASE64.test(payload)) return false;
  // "=" is padding: at most two, and only at the very end.
  const firstPad = payload.indexOf("=");
  return firstPad === -1 ||
    (firstPad >= payload.length - 2 &&
      payload.slice(firstPad).split("").every((c) => c === "="));
};

type Decoded =
  | { ok: true; bytes: Buffer }
  | { ok: false; code: "not_a_data_url" | "bad_base64" | "image_too_large" };

/* A data URL's bytes. The size is checked from the base64 length before
 * decoding, so an oversized image is never decoded at all. */
export const decodeDataUrl = (
  text: string,
  maxBytes: number = MAX_IMAGE_BYTES,
): Decoded => {
  const payload = DATA_URL.exec(text)?.[1];
  if (payload === undefined) return { ok: false, code: "not_a_data_url" };
  if (Math.floor((payload.length * 3) / 4) > maxBytes + 2) {
    return { ok: false, code: "image_too_large" };
  }
  if (payload.length === 0 || !isStrictBase64(payload)) {
    return { ok: false, code: "bad_base64" };
  }
  const bytes = Buffer.from(payload, "base64");
  if (bytes.length > maxBytes) {
    return { ok: false, code: "image_too_large" };
  }
  return { ok: true, bytes };
};

const reject = (
  status: 400 | 413,
  code: RejectionCode,
  index?: number,
): ValidationResult =>
  index === undefined
    ? { ok: false, status, code }
    : { ok: false, status, code, index };

export type ImageCheck =
  | ({ ok: true; type: ImageType } & Dimensions)
  | {
    ok: false;
    status: 400 | 413;
    code: "unsupported_type" | "unreadable_header" | "too_many_pixels";
  };

/* One image's bytes, judged by their content: real type, a readable
 * header, a picture under the pixel cap. Shared by the JSON endpoint and
 * POST /jobs, so both refuse exactly the same files. */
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

/* Checks the whole body, stopping at the first problem. Order matters:
 * cheap checks on the request shape first, then each image from its
 * size to its type to its header. `limits` is LIMITS in the app; specs
 * pass small ones. */
export const validateImages = (
  body: unknown,
  limits: Limits = LIMITS,
): ValidationResult => {
  const images: unknown =
    typeof body === "object" && body !== null && "images" in body
      ? body.images
      : undefined;
  if (!Array.isArray(images) || !images.every((i) => typeof i === "string")) {
    return reject(400, "bad_request");
  }
  if (images.length === 0) return reject(400, "no_images");
  if (images.length > limits.maxFrames) {
    return reject(413, "too_many_images");
  }

  const valid: ValidImage[] = [];
  let total = 0;
  for (const [index, text] of images.entries()) {
    const decoded = decodeDataUrl(text, limits.maxImageBytes);
    if (!decoded.ok) {
      const status = decoded.code === "image_too_large" ? 413 : 400;
      return reject(status, decoded.code, index);
    }
    total += decoded.bytes.length;
    // The index is the image that tipped it over.
    if (total > limits.maxTotalBytes) {
      return reject(413, "total_too_large", index);
    }
    const image = checkImage(decoded.bytes, limits.maxPixels);
    if (!image.ok) return reject(image.status, image.code, index);
    const { type, width, height } = image;
    valid.push({ bytes: decoded.bytes, type, width, height });
  }
  return { ok: true, images: valid };
};
