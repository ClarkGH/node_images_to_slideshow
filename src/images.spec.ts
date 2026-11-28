import { describe, expect, it } from "vitest";

import { readDimensions, sniffType } from "./images.ts";
import { jpegHeader, pngHeader } from "./test/images.ts";

describe("sniffType", () => {
  it("knows a PNG and a JPEG by their first bytes", () => {
    expect(sniffType(pngHeader(1, 1))).toBe("png");
    expect(sniffType(jpegHeader(1, 1))).toBe("jpeg");
  });

  it.each([
    ["text renamed .jpg", Buffer.from("hello, I am a text file")],
    ["a GIF", Buffer.from("GIF89a\x01\x00\x01\x00")],
    ["an HTML page", Buffer.from("<!doctype html><svg>")],
    ["an empty file", Buffer.alloc(0)],
    ["half a PNG signature", Buffer.from([0x89, 0x50, 0x4e, 0x47])],
    ["two JPEG bytes", Buffer.from([0xff, 0xd8])],
  ])("refuses %s", (_, bytes) => {
    expect(sniffType(bytes)).toBeNull();
  });
});

describe("readDimensions, PNG", () => {
  it("reads width and height from IHDR", () => {
    expect(readDimensions(pngHeader(1920, 1080), "png"))
      .toEqual({ width: 1920, height: 1080 });
  });

  it("reads sizes past 16 bits", () => {
    expect(readDimensions(pngHeader(100_000, 3), "png"))
      .toEqual({ width: 100_000, height: 3 });
  });

  it("refuses a file cut off inside the header", () => {
    expect(readDimensions(pngHeader(10, 10).subarray(0, 20), "png"))
      .toBeNull();
  });

  it("refuses a first chunk that isn't IHDR", () => {
    const bytes = pngHeader(10, 10);
    bytes.write("tEXt", 12, "latin1");

    expect(readDimensions(bytes, "png")).toBeNull();
  });

  it("refuses a zero side", () => {
    expect(readDimensions(pngHeader(0, 10), "png")).toBeNull();
  });
});

describe("readDimensions, JPEG", () => {
  it("reads height then width from a baseline frame", () => {
    expect(readDimensions(jpegHeader(1280, 720), "jpeg"))
      .toEqual({ width: 1280, height: 720 });
  });

  it.each([
    ["progressive", 0xc2],
    ["extended", 0xc1],
    ["lossless", 0xc3],
    ["arithmetic progressive", 0xca],
  ])("reads a %s frame", (_, sof) => {
    expect(readDimensions(jpegHeader(640, 480, { sof }), "jpeg"))
      .toEqual({ width: 640, height: 480 });
  });

  it("skips a big Exif segment before the frame, as phones write", () => {
    expect(readDimensions(jpegHeader(4032, 3024, { exifBytes: 30_000 }),
      "jpeg")).toEqual({ width: 4032, height: 3024 });
  });

  it("allows fill bytes before a marker", () => {
    expect(readDimensions(jpegHeader(8, 6, { fill: 3 }), "jpeg"))
      .toEqual({ width: 8, height: 6 });
  });

  it.each([
    ["a Huffman table (C4)", 0xc4],
    ["the reserved C8", 0xc8],
    ["arithmetic conditioning (CC)", 0xcc],
  ])("doesn't mistake %s for a frame", (_, marker) => {
    // With that marker in place of the frame, there's no frame at all.
    expect(readDimensions(jpegHeader(8, 6, { sof: marker }), "jpeg"))
      .toBeNull();
  });

  it("refuses a file that reaches the image data with no frame", () => {
    const noFrame = Buffer.from([
      0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9,
    ]);

    expect(readDimensions(noFrame, "jpeg")).toBeNull();
  });

  it("refuses a file cut off anywhere in its header", () => {
    const full = jpegHeader(640, 480, { exifBytes: 10 });
    const frameAt = full.indexOf(Buffer.from([0xff, 0xc0]));

    for (let end = 2; end < frameAt + 9; end += 1) {
      expect(readDimensions(full.subarray(0, end), "jpeg")).toBeNull();
    }
  });

  it("refuses a segment length too short to be real", () => {
    const bytes = jpegHeader(8, 6);
    bytes.writeUInt16BE(1, 4); // APP0's length

    expect(readDimensions(bytes, "jpeg")).toBeNull();
  });

  it("refuses garbage where a marker should be", () => {
    const bytes = jpegHeader(8, 6);
    bytes[2] = 0x00;

    expect(readDimensions(bytes, "jpeg")).toBeNull();
  });

  it("refuses a zero side", () => {
    expect(readDimensions(jpegHeader(0, 6), "jpeg")).toBeNull();
  });

  it("always stops, even on a header that loops on fill bytes", () => {
    const onlyFill = Buffer.from([0xff, 0xd8, ...Array<number>(50).fill(0xff)]);

    expect(readDimensions(onlyFill, "jpeg")).toBeNull();
  });
});
