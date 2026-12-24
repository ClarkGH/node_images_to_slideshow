import { describe, expect, it } from "vitest";

import { id3TagLength, sniffAudio } from "./music.ts";

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

/* An Ogg page whose first packet starts with `packet`. */
const oggPage = (packet: number[], segments = 1) => bytes(
  ...ascii("OggS"), ...Array<number>(22).fill(0),
  segments, ...Array<number>(segments).fill(packet.length),
  ...packet,
);
const MP3_FRAME = [0xff, 0xfb, 0x90, 0x64];

describe("sniffAudio", () => {
  it.each([
    ["an Ogg Vorbis page", oggPage([0x01, ...ascii("vorbis")]), "ogg"],
    ["an Ogg Opus page", oggPage(ascii("OpusHead")), "ogg"],
    ["an Ogg FLAC page", oggPage([0x7f, ...ascii("FLAC")]), "ogg"],
    ["an Ogg page with a long segment table",
      oggPage([0x01, ...ascii("vorbis")], 255), "ogg"],
    ["a bare MPEG-1 layer III frame", bytes(...MP3_FRAME), "mp3"],
    ["a bare MPEG-2 layer III frame", bytes(0xff, 0xf3, 0x90, 0x64), "mp3"],
    ["an MP3 frame after zero padding", bytes(0, 0, 0, ...MP3_FRAME), "mp3"],
  ] as const)("knows %s", (_, head, type) => {
    expect(sniffAudio(head)).toBe(type);
  });

  it.each([
    ["an Ogg holding Theora video", oggPage([0x80, ...ascii("theora")])],
    ["an Ogg page cut off before its packet", bytes(...ascii("OggS"), 0, 0)],
    ["an ID3 tag that wasn't skipped", bytes(...ascii("ID3"), 4, 0, 0, 0)],
    ["an AAC stream (frame sync, layer bits 00)",
      bytes(0xff, 0xf1, 0x50, 0x80)],
    ["a FLAC file", bytes(...ascii("fLaC"))],
    ["a reserved MPEG version", bytes(0xff, 0xeb, 0x90, 0x64)],
    ["a JPEG", bytes(0xff, 0xd8, 0xff, 0xe0)],
    ["a WAV", bytes(...ascii("RIFF"))],
    ["an HLS playlist renamed .mp3", bytes(...ascii("#EXT"))],
    ["only zeros", bytes(0, 0, 0, 0)],
    ["nothing", bytes()],
  ])("refuses %s", (_, head) => {
    expect(sniffAudio(head)).toBeNull();
  });
});

describe("id3TagLength", () => {
  const header = (flags: number, size: number[]) =>
    bytes(...ascii("ID3"), 4, 0, flags, ...size);

  it("reads the sync-safe size, plus the 10-byte header", () => {
    // 0x01 0x00 in the last two bytes: 1 × 128 + 0.
    expect(id3TagLength(header(0, [0, 0, 1, 0]))).toBe(10 + 128);
  });

  it("uses all four size bytes", () => {
    expect(id3TagLength(header(0, [0x7f, 0x7f, 0x7f, 0x7f])))
      .toBe(10 + 2 ** 28 - 1);
  });

  it("adds the footer when the flag says there is one", () => {
    expect(id3TagLength(header(0x10, [0, 0, 0, 5]))).toBe(10 + 5 + 10);
  });

  it.each([
    ["a size byte with its high bit set", header(0, [0, 0, 0x80, 0])],
    ["no ID3 marker", bytes(...MP3_FRAME, 0, 0, 0, 0, 0, 0)],
    ["a header cut short", bytes(...ascii("ID3"), 4, 0, 0)],
  ])("is 0 for %s", (_, head) => {
    expect(id3TagLength(head)).toBe(0);
  });
});
