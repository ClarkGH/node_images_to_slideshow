/* What a client is told when something goes wrong: a status and a short
 * code, never a message, stack, file path or ffmpeg output. The details
 * go to the server log instead. Pure. */

export type ErrorCode =
  | "render_failed"
  | "body_too_large"
  | "bad_json"
  | "unsupported_body"
  | "internal";

export type ErrorResponse = { status: number; code: ErrorCode };

/* A render that failed. Wraps the renderer's own error as `cause` so the
 * log keeps it while the client only sees "render_failed". */
export class RenderFailed extends Error {
  constructor(cause: unknown) {
    super("render failed", { cause });
    this.name = "RenderFailed";
  }
}

/* express.json() marks its errors with a `type` string. */
const bodyParserType = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "type" in error &&
    typeof error.type === "string"
    ? error.type
    : undefined;

export const toErrorResponse = (error: unknown): ErrorResponse => {
  if (error instanceof RenderFailed) {
    return { status: 500, code: "render_failed" };
  }
  switch (bodyParserType(error)) {
    case "entity.too.large":
      return { status: 413, code: "body_too_large" };
    case "entity.parse.failed":
      return { status: 400, code: "bad_json" };
    case "encoding.unsupported":
    case "charset.unsupported":
      return { status: 415, code: "unsupported_body" };
    default:
      return { status: 500, code: "internal" };
  }
};
