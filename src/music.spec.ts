import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkMusicDir, listTracks, sniffAudio } from "./music.ts";

describe("checkMusicDir", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "music-spec-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("accepts a folder", async () => {
    await expect(checkMusicDir(dir)).resolves.toBeUndefined();
  });

  it("refuses a folder that isn't there, naming it", async () => {
    const missing = path.join(dir, "nope");

    await expect(checkMusicDir(missing))
      .rejects.toThrow(`MUSIC_DIR: can't read "${missing}"`);
  });

  it("refuses a file", async () => {
    const file = path.join(dir, "song.mp3");
    await writeFile(file, "not a folder");

    await expect(checkMusicDir(file))
      .rejects.toThrow(`MUSIC_DIR: "${file}" is not a folder`);
  });
});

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

describe("listTracks", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "music-list-spec-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const put = (name: string, head: readonly number[]) =>
    writeFile(path.join(dir, name), bytes(...head, 0, 0, 0, 0));

  it("lists songs by their bytes, named without the extension", async () => {
    await put("lullaby.ogg", OGG);
    await put("first steps.mp3", ID3);

    expect(await listTracks(dir)).toEqual([
      { id: "first steps.mp3", name: "first steps", type: "mp3" },
      { id: "lullaby.ogg", name: "lullaby", type: "ogg" },
    ]);
  });

  it("judges by bytes, not extension", async () => {
    await put("really-ogg.mp3", OGG);
    await put("notes.mp3", [0x68, 0x69, 0x0a, 0x0a]);

    expect(await listTracks(dir)).toEqual([
      { id: "really-ogg.mp3", name: "really-ogg", type: "ogg" },
    ]);
  });

  it("sorts numbers like a person would", async () => {
    await put("track 10.mp3", ID3);
    await put("track 2.mp3", ID3);

    expect((await listTracks(dir)).map((t) => t.name))
      .toEqual(["track 2", "track 10"]);
  });

  it("skips subfolders, links and empty files", async () => {
    await put("real.ogg", OGG);
    await mkdir(path.join(dir, "album.mp3"));
    await symlink(path.join(dir, "real.ogg"), path.join(dir, "link.ogg"));
    await writeFile(path.join(dir, "empty.mp3"), "");

    expect((await listTracks(dir)).map((t) => t.id)).toEqual(["real.ogg"]);
  });

  it("sees a song added after the last call", async () => {
    expect(await listTracks(dir)).toEqual([]);
    await put("new.ogg", OGG);

    expect(await listTracks(dir)).toHaveLength(1);
  });
});
