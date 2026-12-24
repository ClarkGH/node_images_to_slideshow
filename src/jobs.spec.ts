import fs from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "./app.ts";
import {
  DEFAULT_SETTINGS, ErrorResponse, JobCreated,
} from "./contract.ts";
import { type Limits, LIMITS } from "./limits.ts";
import { jobPaths } from "./paths.ts";
import { createMemoryQueue, type JobQueue } from "./queue.ts";
import { createMemoryStore } from "./store.ts";
import { jpegHeader, pngHeader } from "./test/images.ts";

const jpeg = jpegHeader(64, 36);
const png = pngHeader(64, 36);

describe("POST /jobs", () => {
  let jobsDir: string;
  const kick = vi.fn();

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "jobs-spec-"));
    kick.mockReset();
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
  });

  const setup = ({
    limits = LIMITS,
    queue = createMemoryQueue(5),
  }: { limits?: Limits; queue?: JobQueue } = {}) => {
    const store = createMemoryStore();
    const app = createApp({
      jobs: { store, queue, jobsDir, kick, now: () => 1234, limits },
    });
    return { app, store, queue };
  };

  /* POST /jobs with frames attached as [field, bytes, file name]. */
  const upload = (
    app: ReturnType<typeof createApp>,
    parts: [string, Buffer, string][],
  ) => {
    let req = request(app).post("/jobs");
    for (const [field, bytes, name] of parts) {
      req = req.attach(field, bytes, name);
    }
    return req;
  };

  /* A rejection: the right code, a valid error body, and nothing left. */
  const expectRefused = async (
    response: request.Response,
    store: ReturnType<typeof createMemoryStore>,
    status: number,
    body: object,
  ) => {
    expect(response.status).toBe(status);
    expect(response.body).toEqual(body);
    expect(ErrorResponse.safeParse(response.body).success).toBe(true);
    expect(await readdir(jobsDir)).toEqual([]);
    expect(await store.list()).toEqual([]);
    expect(kick).not.toHaveBeenCalled();
  };

  describe("the server failing to save the upload", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("answers 500 internal, not the client's fault, and logs it",
      async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(fs, "createWriteStream").mockImplementation(() => {
          const stream = new PassThrough();
          process.nextTick(() => stream.emit("error", Object.assign(
            new Error("no space left"), { code: "ENOSPC", syscall: "write" },
          )));
          return stream as unknown as fs.WriteStream;
        });
        const { app, store } = setup();

        const response = await upload(app, [["frame-000", jpeg, "a.jpg"]]);

        await expectRefused(response, store, 500, { error: "internal" });
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({ code: "ENOSPC" }));
      });
  });

  describe("accepting a job", () => {
    it("answers 202 with the job, its Location, and queues it", async () => {
      const { app, store, queue } = setup();

      const response = await upload(app, [
        ["frame-000", jpeg, "a.jpg"], ["frame-001", png, "b.png"],
      ]);

      expect(response.status).toBe(202);
      const created = JobCreated.parse(response.body);
      expect(response.headers.location).toBe(`/jobs/${created.id}`);
      expect(await store.get(created.id)).toMatchObject({
        status: "queued", frameCount: 2, createdAt: 1234,
      });
      expect(await queue.depth()).toBe(1);
      expect(kick).toHaveBeenCalledTimes(1);
    });

    it("saves the frames under server names for their real types",
      async () => {
        const { app } = setup();

        const response = await upload(app, [
          ["frame-000", jpeg, "../../evil.png"],
          ["frame-001", png, "photo.jpg"], // a PNG with a .jpg name
        ]);

        const { id } = JobCreated.parse(response.body);
        const { frames } = jobPaths(jobsDir, id);
        expect((await readdir(frames)).sort())
          .toEqual(["0001.jpg", "0002.png"]);
        expect(await readFile(path.join(frames, "0002.png"))).toEqual(png);
      });

    it("orders frames by field name, not by arrival", async () => {
      const { app } = setup();

      const response = await upload(app, [
        ["frame-001", png, "second.png"], ["frame-000", jpeg, "first.jpg"],
      ]);

      const { frames } = jobPaths(jobsDir, JobCreated.parse(response.body).id);
      expect(await readFile(path.join(frames, "0001.jpg"))).toEqual(jpeg);
      expect(await readFile(path.join(frames, "0002.png"))).toEqual(png);
    });
  });

  describe("with a song", () => {
    const OGG = Buffer.concat([
      Buffer.from("OggS"), Buffer.alloc(22), Buffer.from([1, 30]),
      Buffer.from("\x01vorbis"), Buffer.alloc(23),
    ]);
    /* The tag is longer than one sniff read, so the route must skip it. */
    const id3 = (body: number) => Buffer.concat([
      Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 0, body >> 7, body & 0x7f]),
      Buffer.alloc(body),
    ]);
    const MP3 =
      Buffer.concat([id3(600), Buffer.from([0xff, 0xfb, 0x90, 0x64])]);
    const TAGGED_AAC =
      Buffer.concat([id3(600), Buffer.from([0xff, 0xf1, 0x50, 0x80])]);

    const withSong = (
      app: ReturnType<typeof createApp>,
      song: Buffer,
      name = "lullaby.ogg",
    ) => request(app).post("/jobs")
      .attach("music", song, name).attach("frame-000", jpeg, "a.jpg");

    it("saves the song beside the frames, under its real type", async () => {
      const { app, store } = setup();

      const response = await withSong(app, OGG, "../../evil.mp3");

      expect(response.status).toBe(202);
      const { id } = JobCreated.parse(response.body);
      expect(await store.get(id))
        .toMatchObject({ music: "ogg", frameCount: 1 });
      const paths = jobPaths(jobsDir, id);
      expect(await readFile(paths.music.ogg)).toEqual(OGG);
      expect(await readdir(paths.frames)).toEqual(["0001.jpg"]);
    });

    it("takes the song after the frames too", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .attach("frame-000", jpeg, "a.jpg").attach("music", MP3, "x.mp3");

      const { id } = JobCreated.parse(response.body);
      expect(await store.get(id)).toMatchObject({ music: "mp3" });
    });

    it("has no song when none is sent", async () => {
      const { app, store } = setup();

      const response = await upload(app, [["frame-000", jpeg, "a.jpg"]]);

      const { id } = JobCreated.parse(response.body);
      expect(await store.get(id)).toMatchObject({ music: null });
    });

    it("refuses a file that isn't MP3 or Ogg by its bytes", async () => {
      const { app, store } = setup();

      const response = await withSong(app, Buffer.from("#EXTM3U\n"),
        "playlist.mp3");

      await expectRefused(response, store, 400,
        { error: "unsupported_music" });
    });

    it("refuses an AAC file behind an ID3 tag", async () => {
      const { app, store } = setup();

      const response = await withSong(app, TAGGED_AAC, "song.mp3");

      await expectRefused(response, store, 400,
        { error: "unsupported_music" });
    });

    it("refuses two songs as bad_request", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .attach("music", OGG, "a.ogg").attach("music", MP3, "b.mp3")
        .attach("frame-000", jpeg, "a.jpg");

      await expectRefused(response, store, 400, { error: "bad_request" });
    });

    it("refuses a song with no frames as no_images", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .attach("music", OGG, "a.ogg");

      await expectRefused(response, store, 400, { error: "no_images" });
    });

    it("refuses a text field as bad_request, music included", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .field("music", "lullaby.ogg").attach("frame-000", jpeg, "a.jpg");

      await expectRefused(response, store, 400, { error: "bad_request" });
    });

    describe("with small limits", () => {
      const small: Limits = {
        maxFrames: 2, maxImageBytes: 1000, maxTotalBytes: 1500,
        maxPixels: LIMITS.maxPixels, maxMusicBytes: 1200,
      };
      const big = (head: Buffer, bytes: number) =>
        Buffer.concat([head, Buffer.alloc(bytes - head.length)]);

      it("refuses a song over its limit as music_too_large", async () => {
        const { app, store } = setup({ limits: small });

        const response = await withSong(app, big(OGG, 1201));

        await expectRefused(response, store, 413,
          { error: "music_too_large" });
      });

      it("lets a song pass that's bigger than an image may be", async () => {
        const { app } = setup({ limits: small });

        const response = await withSong(app, big(OGG, 1100));

        expect(response.status).toBe(202);
      });

      it("still refuses an image over its own, smaller limit", async () => {
        const { app, store } = setup({ limits: small });

        const response = await upload(app, [
          ["frame-000", Buffer.concat([jpeg, Buffer.alloc(1100 - jpeg.length)]),
            "a.jpg"],
        ]);

        await expectRefused(response, store, 413,
          { error: "image_too_large", index: 0 });
      });

      it("counts the song apart from the frames' total", async () => {
        const { app } = setup({ limits: small });

        const response = await request(app).post("/jobs")
          .attach("music", big(OGG, 1100), "a.ogg")
          .attach("frame-000", jpeg, "a.jpg")
          .attach("frame-001", png, "b.png");

        expect(response.status).toBe(202);
      });
    });
  });

  describe("with settings", () => {
    const withSettings = (app: ReturnType<typeof createApp>, text: string) =>
      request(app).post("/jobs")
        .field("settings", text).attach("frame-000", jpeg, "a.jpg");

    it("saves the settings on the job", async () => {
      const { app, store } = setup();
      const settings = { secondsPerFrame: 3, transition: "circleopen" };

      const response = await withSettings(app, JSON.stringify(settings));

      expect(response.status).toBe(202);
      const { id } = JobCreated.parse(response.body);
      expect((await store.get(id))?.settings).toEqual(settings);
    });

    it("takes the settings after the frames too", async () => {
      const { app, store } = setup();
      const settings = { secondsPerFrame: 10, transition: "dissolve" };

      const response = await request(app).post("/jobs")
        .attach("frame-000", jpeg, "a.jpg")
        .field("settings", JSON.stringify(settings));

      const { id } = JobCreated.parse(response.body);
      expect((await store.get(id))?.settings).toEqual(settings);
    });

    it("uses the defaults when none are sent", async () => {
      const { app, store } = setup();

      const response = await upload(app, [["frame-000", jpeg, "a.jpg"]]);

      const { id } = JobCreated.parse(response.body);
      expect((await store.get(id))?.settings).toEqual(DEFAULT_SETTINGS);
    });

    it.each([
      ["settings that aren't offered",
        JSON.stringify({ secondsPerFrame: 2, transition: "fade" })],
      ["filter syntax in the transition",
        JSON.stringify({ secondsPerFrame: 5, transition: "fade[x];[x]null" })],
      ["broken JSON", "{"],
      ["settings far too long", " ".repeat(1000)],
    ])("refuses %s as bad_request", async (_, text) => {
      const { app, store } = setup();

      const response = await withSettings(app, text);

      await expectRefused(response, store, 400, { error: "bad_request" });
    });

    it("refuses a second text field as bad_request", async () => {
      const { app, store } = setup();

      const response = await withSettings(app,
        JSON.stringify(DEFAULT_SETTINGS)).field("extra", "x");

      await expectRefused(response, store, 400, { error: "bad_request" });
    });
  });

  describe("refusing, and leaving nothing behind", () => {
    it("refuses a JSON body with 415 unsupported_body", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .send({ images: ["data:image/jpeg;base64,/9j/"] });

      await expectRefused(response, store, 415,
        { error: "unsupported_body" });
    });

    it("refuses an upload with no parts as no_images", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .set("Content-Type", "multipart/form-data; boundary=x")
        .send("--x--\r\n");

      await expectRefused(response, store, 400, { error: "no_images" });
    });

    it("refuses a gap in the frames as invalid_order", async () => {
      const { app, store } = setup();

      const response = await upload(app, [
        ["frame-000", jpeg, "a.jpg"], ["frame-002", jpeg, "c.jpg"],
      ]);

      await expectRefused(response, store, 400, { error: "invalid_order" });
    });

    it("refuses a field that isn't a frame as bad_request", async () => {
      const { app, store } = setup();

      const response = await upload(app, [["photo", jpeg, "a.jpg"]]);

      await expectRefused(response, store, 400, { error: "bad_request" });
    });

    it("refuses a text field as bad_request", async () => {
      const { app, store } = setup();

      const response = await request(app).post("/jobs")
        .attach("frame-000", jpeg, "a.jpg").field("title", "my video");

      await expectRefused(response, store, 400, { error: "bad_request" });
    });

    it("names the frame that's a renamed text file", async () => {
      const { app, store } = setup();

      const response = await upload(app, [
        ["frame-000", jpeg, "a.jpg"],
        ["frame-001", Buffer.from("just text"), "photo.jpg"],
      ]);

      await expectRefused(response, store, 400,
        { error: "unsupported_type", index: 1 });
    });

    it("names the frame with a broken header", async () => {
      const { app, store } = setup();

      const response = await upload(app,
        [["frame-000", jpeg.subarray(0, 12), "cut.jpg"]]);

      await expectRefused(response, store, 400,
        { error: "unreadable_header", index: 0 });
    });

    it("names a frame over the pixel cap (413)", async () => {
      const { app, store } = setup();
      const bomb = pngHeader(20_000, 20_000);

      const response = await upload(app, [["frame-000", bomb, "bomb.png"]]);

      await expectRefused(response, store, 413,
        { error: "too_many_pixels", index: 0 });
    });

    describe("with small limits", () => {
      const small: Limits = {
        maxFrames: 2, maxImageBytes: 1000, maxTotalBytes: 1500,
        maxPixels: LIMITS.maxPixels, maxMusicBytes: 1200,
      };
      const padded = (bytes: number) => {
        const buffer = Buffer.alloc(bytes);
        jpeg.copy(buffer);
        return buffer;
      };

      it("names the frame over the per-image size (413)", async () => {
        const { app, store } = setup({ limits: small });

        const response = await upload(app, [
          ["frame-000", padded(500), "a.jpg"],
          ["frame-001", padded(1001), "b.jpg"],
        ]);

        await expectRefused(response, store, 413,
          { error: "image_too_large", index: 1 });
      });

      it("refuses more frames than allowed (413)", async () => {
        const { app, store } = setup({ limits: small });

        const response = await upload(app, [
          ["frame-000", jpeg, "a.jpg"], ["frame-001", jpeg, "b.jpg"],
          ["frame-002", jpeg, "c.jpg"],
        ]);

        await expectRefused(response, store, 413,
          { error: "too_many_images" });
      });

      it("refuses frames that add up past the total (413)", async () => {
        const { app, store } = setup({ limits: small });

        const response = await upload(app, [
          ["frame-000", padded(900), "a.jpg"],
          ["frame-001", padded(900), "b.jpg"],
        ]);

        await expectRefused(response, store, 413,
          { error: "total_too_large" });
      });

      it("refuses a declared body too big before reading it", async () => {
        const tiny = { ...small, maxFrames: 1, maxTotalBytes: 100,
          maxImageBytes: 100_000 };
        const { app, store } = setup({ limits: tiny });

        const response = await upload(app,
          [["frame-000", padded(5000), "a.jpg"]]);

        await expectRefused(response, store, 413,
          { error: "total_too_large" });
      });
    });

    it("refuses with 503 queue_full and a Retry-After, before the upload",
      async () => {
        const queue = createMemoryQueue(0);
        await queue.enqueue("11111111-1111-4111-8111-111111111111");
        const enqueue = vi.spyOn(queue, "enqueue");
        const { app, store } = setup({ queue });

        const response = await upload(app, [["frame-000", jpeg, "a.jpg"]]);

        await expectRefused(response, store, 503, { error: "queue_full" });
        expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
        // Refused up front: the frames were never received or checked.
        expect(enqueue).not.toHaveBeenCalled();
      });

    it("cleans up if the queue fills while the frames upload", async () => {
      const real = createMemoryQueue(5);
      const queue: JobQueue = {
        ...real,
        hasRoom: () => Promise.resolve(true),
        enqueue: () => Promise.resolve(false),
      };
      const { app, store } = setup({ queue });

      const response = await upload(app, [["frame-000", jpeg, "a.jpg"]]);

      await expectRefused(response, store, 503, { error: "queue_full" });
    });
  });
});
