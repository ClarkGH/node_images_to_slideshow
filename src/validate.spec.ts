import { describe, expect, it } from "vitest";

import {
  BODY_LIMIT_BYTES,
  MAX_FRAMES,
  MAX_IMAGE_BYTES,
  MAX_PIXELS,
  MAX_TOTAL_BYTES,
} from "./limits.ts";
import { dataUrl, jpegHeader, pngHeader } from "./test/images.ts";
import { decodeDataUrl, validateImages } from "./validate.ts";

const jpeg = dataUrl(jpegHeader(1280, 720));
const png = dataUrl(pngHeader(640, 480), "image/png");

describe("decodeDataUrl", () => {
  it("decodes the payload (the old regex left the prefix in)", () => {
    const bytes = jpegHeader(8, 6);
    const decoded = decodeDataUrl(dataUrl(bytes));

    expect(decoded).toEqual({ ok: true, bytes });
  });

  it("ignores the declared type: the bytes decide later", () => {
    const decoded = decodeDataUrl(dataUrl(pngHeader(1, 1), "text/plain"));

    expect(decoded.ok).toBe(true);
  });

  it.each([
    ["plain base64, no prefix", jpegHeader(1, 1).toString("base64")],
    ["a URL", "https://example.com/a.jpg"],
    ["not base64-encoded", "data:image/png,rawbytes"],
    ["empty", ""],
  ])("refuses %s as not a data URL", (_, text) => {
    expect(decodeDataUrl(text)).toEqual({ ok: false, code: "not_a_data_url" });
  });

  it.each([
    ["an empty payload", "data:image/png;base64,"],
    ["stray characters", "data:image/png;base64,iVBO*w0K"],
    ["a bad length", "data:image/png;base64,iVBORw0"],
    ["padding in the middle", "data:image/png;base64,iV==Rw0K"],
  ])("refuses %s as bad base64", (_, text) => {
    expect(decodeDataUrl(text)).toEqual({ ok: false, code: "bad_base64" });
  });

  it("refuses an image over the byte limit before decoding it", () => {
    const tooBig = `data:image/jpeg;base64,${"A".repeat(
      Math.ceil(((MAX_IMAGE_BYTES + 3) * 4) / 3 / 4) * 4,
    )}`;

    expect(decodeDataUrl(tooBig))
      .toEqual({ ok: false, code: "image_too_large" });
  });

  it("accepts an image right at the byte limit", () => {
    const atLimit = Buffer.alloc(MAX_IMAGE_BYTES);
    jpegHeader(8, 6).copy(atLimit);

    expect(decodeDataUrl(dataUrl(atLimit)).ok).toBe(true);
  });
});

describe("validateImages", () => {
  it("accepts mixed PNG and JPEG, keeping order, type and size", () => {
    const result = validateImages({ images: [jpeg, png] });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.images.map(({ type, width, height }) =>
      ({ type, width, height }))).toEqual([
      { type: "jpeg", width: 1280, height: 720 },
      { type: "png", width: 640, height: 480 },
    ]);
  });

  it.each([
    ["no body", undefined],
    ["null", null],
    ["a string", "images"],
    ["no images field", { frames: [jpeg] }],
    ["images not a list", { images: jpeg }],
    ["a list with a non-string", { images: [jpeg, 42] }],
  ])("refuses %s as a bad request", (_, body) => {
    expect(validateImages(body))
      .toEqual({ ok: false, status: 400, code: "bad_request" });
  });

  it("refuses an empty list", () => {
    expect(validateImages({ images: [] }))
      .toEqual({ ok: false, status: 400, code: "no_images" });
  });

  it("takes the most frames allowed, and refuses one more with a 413", () => {
    expect(validateImages({ images: Array(MAX_FRAMES).fill(jpeg) }).ok)
      .toBe(true);
    expect(validateImages({ images: Array(MAX_FRAMES + 1).fill(jpeg) }))
      .toEqual({ ok: false, status: 413, code: "too_many_images" });
  });

  it("names the image that's a renamed text file", () => {
    const text = dataUrl(Buffer.from("just some text, honest"));

    expect(validateImages({ images: [jpeg, text] })).toEqual({
      ok: false, status: 400, code: "unsupported_type", index: 1,
    });
  });

  it("names the image whose header is broken", () => {
    const broken = dataUrl(jpegHeader(8, 6).subarray(0, 12));

    expect(validateImages({ images: [broken] })).toEqual({
      ok: false, status: 400, code: "unreadable_header", index: 0,
    });
  });

  it("refuses a picture over the pixel cap from its header (413)", () => {
    // A tiny file that claims a huge picture: a decompression bomb.
    const side = Math.ceil(Math.sqrt(MAX_PIXELS)) + 1;
    const bomb = dataUrl(pngHeader(side, side), "image/png");

    expect(validateImages({ images: [png, bomb] })).toEqual({
      ok: false, status: 413, code: "too_many_pixels", index: 1,
    });
  });

  it("allows a picture right at the pixel cap", () => {
    const atCap = dataUrl(pngHeader(MAX_PIXELS / 5000, 5000), "image/png");

    expect(validateImages({ images: [atCap] }).ok).toBe(true);
  });

  describe("the total cap", () => {
    // Small limits, so the spec doesn't build 100 MB of test data.
    const small = {
      maxFrames: 10,
      maxImageBytes: 4096,
      maxTotalBytes: 2500,
      maxPixels: MAX_PIXELS,
    };
    const ofSize = (bytes: number) => {
      const buffer = Buffer.alloc(bytes);
      jpegHeader(8, 6).copy(buffer);
      return dataUrl(buffer);
    };

    it("accepts images that add up to exactly the total", () => {
      const result = validateImages(
        { images: [ofSize(1000), ofSize(1000), ofSize(500)] },
        small,
      );

      expect(result.ok).toBe(true);
    });

    it("refuses with a 413, naming the image that tipped it over", () => {
      const result = validateImages(
        { images: [ofSize(1000), ofSize(1000), ofSize(501)] },
        small,
      );

      expect(result).toEqual({
        ok: false, status: 413, code: "total_too_large", index: 2,
      });
    });

    it("is checked even when each image is under its own limit", () => {
      const fine = ofSize(2000);

      expect(validateImages({ images: [fine] }, small).ok).toBe(true);
      expect(validateImages({ images: [fine, fine] }, small))
        .toMatchObject({ code: "total_too_large", index: 1 });
    });
  });

  it("the real limits keep the total under frames × per-image bytes", () => {
    expect(MAX_TOTAL_BYTES).toBeLessThan(MAX_FRAMES * MAX_IMAGE_BYTES);
    expect(BODY_LIMIT_BYTES).toBeLessThan(MAX_TOTAL_BYTES * 1.5);
  });

  it("passes on decode failures with their index and status", () => {
    expect(validateImages({ images: [jpeg, "nope"] })).toEqual({
      ok: false, status: 400, code: "not_a_data_url", index: 1,
    });
  });

  it("stops at the first problem", () => {
    const result = validateImages({
      images: ["nope", dataUrl(Buffer.from("text"))],
    });

    expect(result).toMatchObject({ code: "not_a_data_url", index: 0 });
  });
});
