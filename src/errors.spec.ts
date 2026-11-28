import { describe, expect, it } from "vitest";

import { RenderFailed, toErrorResponse } from "./errors.ts";

/* express.json() errors carry a `type` and a status of their own. */
const parserError = (type: string) =>
  Object.assign(new Error("parser message"), { type, status: 400 });

describe("toErrorResponse", () => {
  it("answers a failed render with 500 render_failed", () => {
    expect(toErrorResponse(new RenderFailed(new Error("ffmpeg"))))
      .toEqual({ status: 500, code: "render_failed" });
  });

  it.each([
    ["entity.too.large", 413, "body_too_large"],
    ["entity.parse.failed", 400, "bad_json"],
    ["encoding.unsupported", 415, "unsupported_body"],
    ["charset.unsupported", 415, "unsupported_body"],
  ])("maps the body parser's %s to %i %s", (type, status, code) => {
    expect(toErrorResponse(parserError(type))).toEqual({ status, code });
  });

  it.each([
    ["a plain Error", new Error("secret path /home/x")],
    ["an unknown parser type", parserError("something.new")],
    ["a string", "boom"],
    ["null", null],
    ["undefined", undefined],
  ])("answers %s with 500 internal and nothing else", (_, error) => {
    expect(toErrorResponse(error)).toEqual({ status: 500, code: "internal" });
  });
});

describe("RenderFailed", () => {
  it("keeps the renderer's error as its cause, for the log", () => {
    const cause = new Error("ffmpeg exited with code 1");
    const error = new RenderFailed(cause);

    expect(error.cause).toBe(cause);
    expect(error.name).toBe("RenderFailed");
    expect(error.message).toBe("render failed");
  });
});
