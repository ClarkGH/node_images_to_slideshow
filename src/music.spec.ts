import { describe, expect, it } from "vitest";

import { sniffAudio } from "./music.ts";

const bytes = (...values: number[]) => Uint8Array.from(values);
const OGG = [0x4f, 0x67, 0x67, 0x53];
const ID3 = [0x49, 0x44, 0x33, 0x04];
const MP3_FRAME = [0xff, 0xfb, 0x90, 0x64];

describe("sniffAudio", () => {
  it.each([
    ["an Ogg page", OGG, "ogg"],
    ["an ID3 tag", ID3, "mp3"],
    ["a bare MPEG-1 layer III frame", MP3_FRAME, "mp3"],
    ["a bare MPEG-2 layer III frame", [0xff, 0xf3, 0x90, 0x64], "mp3"],
  ] as const)("knows %s", (_, head, type) => {
    expect(sniffAudio(bytes(...head))).toBe(type);
  });

  it.each([
    ["an AAC stream (frame sync, layer bits 00)", [0xff, 0xf1, 0x50, 0x80]],
    ["a reserved MPEG version", [0xff, 0xeb, 0x90, 0x64]],
    ["a JPEG", [0xff, 0xd8, 0xff, 0xe0]],
    ["a WAV", [0x52, 0x49, 0x46, 0x46]],
    ["an HLS playlist renamed .mp3", [0x23, 0x45, 0x58, 0x54]],
    ["too few bytes", [0x4f, 0x67]],
    ["nothing", []],
  ])("refuses %s", (_, head) => {
    expect(sniffAudio(bytes(...head))).toBeNull();
  });
});
