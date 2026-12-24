import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "./app.ts";
import { ErrorResponse, MusicList } from "./contract.ts";
import { createMemoryQueue } from "./queue.ts";
import { createMemoryStore } from "./store.ts";

describe("GET /music", () => {
  let jobsDir: string;
  let musicDir: string;

  const appWith = (dir: string | null) => createApp({
    jobs: {
      store: createMemoryStore(),
      queue: createMemoryQueue(5),
      jobsDir,
      kick: () => undefined,
    },
    musicDir: dir,
  });

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "music-route-jobs-"));
    musicDir = await mkdtemp(path.join(os.tmpdir(), "music-route-songs-"));
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
    await rm(musicDir, { recursive: true, force: true });
  });

  it("lists the songs, without their file type", async () => {
    await writeFile(path.join(musicDir, "lullaby.ogg"),
      Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0]));

    const response = await request(appWith(musicDir)).get("/music");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(MusicList.strict().parse(response.body)).toEqual({
      tracks: [{ id: "lullaby.ogg", name: "lullaby" }],
    });
  });

  it("is an empty list for an empty folder", async () => {
    const response = await request(appWith(musicDir)).get("/music");

    expect(response.body).toEqual({ tracks: [] });
  });

  it("is the contract's 404 when music is off", async () => {
    const response = await request(appWith(null)).get("/music");

    expect(response.status).toBe(404);
    expect(ErrorResponse.parse(response.body)).toEqual({ error: "not_found" });
  });

  it("answers internal, with no path, if the folder goes away", async () => {
    await rm(musicDir, { recursive: true });

    const response = await request(appWith(musicDir)).get("/music");

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "internal" });
    expect(response.text).not.toContain(musicDir);
  });
});
