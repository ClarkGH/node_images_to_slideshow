/* Rules for a POST /jobs upload that don't need the files' contents:
 * which frame each part is, and what multer's own limit errors mean.
 * Pure. Every rejection is a contract error code. */
import {
  DEFAULT_SETTINGS,
  type ErrorCode,
  frameIndex,
  MUSIC_FIELD,
  Settings,
  SETTINGS_FIELD,
} from "./contract.ts";

export type Rejection = { status: number; code: ErrorCode; index?: number };

const reject = (status: number, code: ErrorCode, index?: number) =>
  index === undefined ? { status, code } : { status, code, index };

/* The upload's field names, in the order the parts arrived. Each must be
 * frame-NNN, and together they must be exactly frame-000 … frame-(n-1):
 * no gaps, no repeats. Returns each part's frame index. */
export const checkFrameFields = (
  fields: readonly string[],
  maxFrames: number,
): { ok: true; indexes: number[] } | ({ ok: false } & Rejection) => {
  if (fields.length === 0) return { ok: false, ...reject(400, "no_images") };
  if (fields.length > maxFrames) {
    return { ok: false, ...reject(413, "too_many_images") };
  }

  const indexes: number[] = [];
  for (const field of fields) {
    const index = frameIndex(field);
    if (index === null) return { ok: false, ...reject(400, "bad_request") };
    indexes.push(index);
  }
  const seen = new Set(indexes);
  const complete = seen.size === indexes.length &&
    indexes.every((index) => index < indexes.length);
  if (!complete) return { ok: false, ...reject(400, "invalid_order") };
  return { ok: true, indexes };
};

/* The upload's text fields (multer's req.body) as Settings. No fields:
 * the defaults. Anything else must be exactly one SETTINGS_FIELD holding
 * a Settings as JSON; otherwise null (bad_request). */
export const readSettings = (fields: unknown): Settings | null => {
  if (typeof fields !== "object" || fields === null) return null;
  const names = Object.keys(fields);
  if (names.length === 0) return DEFAULT_SETTINGS;
  if (names.length !== 1 || names[0] !== SETTINGS_FIELD) return null;
  const text: unknown = Object.values(fields)[0];
  if (typeof text !== "string") return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Settings.safeParse(json);
  return parsed.success ? parsed.data : null;
};

/* The server's own failure while saving the upload (a full disk, a
 * permission), not the client's: Node's file-system errors name the call
 * that failed. Those are a 500, never a 400. */
export const isServerError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "syscall" in error;

/* multer's limit errors, as contract codes. A too-big file names its
 * frame when the field is a frame field. Anything unrecognized (a
 * malformed body, a newer multer code) is a plain bad_request. */
export const uploadRejection = (error: unknown): Rejection => {
  const code = typeof error === "object" && error !== null &&
    "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
  const field = typeof error === "object" && error !== null &&
    "field" in error && typeof error.field === "string"
    ? error.field
    : undefined;

  switch (code) {
    case "LIMIT_FILE_SIZE": {
      if (field === MUSIC_FIELD) return reject(413, "music_too_large");
      const index = field === undefined ? null : frameIndex(field);
      return reject(413, "image_too_large", index ?? undefined);
    }
    case "LIMIT_FILE_COUNT":
    case "LIMIT_PART_COUNT":
      return reject(413, "too_many_images");
    default:
      return reject(400, "bad_request");
  }
};

/* Retry-After for a full queue: roughly how long the jobs ahead take. */
export const SECONDS_PER_QUEUED_JOB = 15;
export const retryAfterSeconds = (waiting: number): number =>
  Math.max(1, (waiting + 1) * SECONDS_PER_QUEUED_JOB);
