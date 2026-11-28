import { describe, expect, it } from "vitest";

import { MAX_PIXELS } from "./limits.ts";
import { jpegHeader, pngHeader } from "./test/images.ts";
import { checkImage } from "./validate.ts";

describe("checkImage", () => {
  it("accepts a JPEG and a PNG, with their real type and size", () => {
    expect(checkImage(jpegHeader(1280, 720)))
      .toEqual({ ok: true, type: "jpeg", width: 1280, height: 720 });
    expect(checkImage(pngHeader(640, 480)))
      .toEqual({ ok: true, type: "png", width: 640, height: 480 });
  });

  it.each([
    ["a text file", Buffer.from("just some text, honest")],
    ["an HTML page", Buffer.from("<!doctype html><svg>")],
    ["an empty file", Buffer.alloc(0)],
  ])("refuses %s as unsupported_type", (_, bytes) => {
    expect(checkImage(bytes))
      .toEqual({ ok: false, status: 400, code: "unsupported_type" });
  });

  it("refuses a cut-off header as unreadable_header", () => {
    expect(checkImage(jpegHeader(8, 6).subarray(0, 12)))
      .toEqual({ ok: false, status: 400, code: "unreadable_header" });
  });

  it("refuses a small file claiming a huge picture (413)", () => {
    const side = Math.ceil(Math.sqrt(MAX_PIXELS)) + 1;

    expect(checkImage(pngHeader(side, side)))
      .toEqual({ ok: false, status: 413, code: "too_many_pixels" });
  });

  it("allows a picture right at the pixel cap", () => {
    expect(checkImage(pngHeader(MAX_PIXELS / 5000, 5000)).ok).toBe(true);
  });

  it("uses the cap it's given", () => {
    expect(checkImage(pngHeader(100, 100), 9999))
      .toMatchObject({ ok: false, code: "too_many_pixels" });
    expect(checkImage(pngHeader(100, 100), 10_000).ok).toBe(true);
  });
});
