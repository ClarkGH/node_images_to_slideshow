import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "./app.ts";
import { MAX_FRAMES } from "./limits.ts";
import { type Render } from "./render.ts";
import { dataUrl, jpegHeader, pngHeader } from "./test/images.ts";

/* A stand-in for ffmpeg: writes "<count>:<file names>" as the video after
 * `delayMs`, and remembers the folder it was given. */
const fakeRender = (delayMs = 0) => {
  const dirs: string[] = [];
  const render: Render = async (images, output) => {
    dirs.push(path.dirname(output));
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const names = images.map((file) => path.basename(file)).join(",");
    await writeFile(output, `${images.length}:${names}`);
  };
  return { render, dirs };
};

const image = dataUrl(jpegHeader(64, 36));
const body = (count: number) => ({ images: Array(count).fill(image) });

/* POST /slideshow, collecting a video response as raw bytes (supertest
 * only parses text and JSON on its own). */
const post = (app: ReturnType<typeof createApp>, payload: object) =>
  request(app)
    .post("/slideshow")
    .send(payload)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    });

/* The fake renderer's "video" as text. */
const videoText = (response: request.Response) =>
  (response.body as Buffer).toString();

/* JSON from a response collected as bytes by `post`. */
const jsonOf = (response: request.Response): unknown =>
  JSON.parse((response.body as Buffer).toString());

/* Only what stays true through slice 1. The bugs being fixed (1.1-1.4)
 * get their specs in the step that fixes them, not pinned here first. */
describe("createApp", () => {
  it("builds an app without listening on a port", () => {
    const app = createApp();

    expect(typeof app.listen).toBe("function");
  });

  it("answers 404 for a route it doesn't have", async () => {
    const response = await request(createApp()).get("/nope");

    expect(response.status).toBe(404);
  });

  it("has no GET on /slideshow (it's POST only)", async () => {
    const response = await request(createApp()).get("/slideshow");

    expect(response.status).toBe(404);
  });
});

describe("POST /slideshow validation", () => {
  it("answers a renamed text file with a 400, its code and its index",
    async () => {
      const { render, dirs } = fakeRender();
      const text = dataUrl(Buffer.from("I am text, not a picture"));

      const response = await request(createApp({ render }))
        .post("/slideshow")
        .send({ images: [image, text] });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "unsupported_type", index: 1 });
      // Rejected before any work folder or render.
      expect(dirs).toEqual([]);
    });

  it("answers a body with no images list with a 400 and no index",
    async () => {
      const response = await request(createApp({ render: fakeRender().render }))
        .post("/slideshow")
        .send({ frames: [] });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "bad_request" });
    });

  it("answers too many frames with a 413", async () => {
    const response = await request(createApp({ render: fakeRender().render }))
      .post("/slideshow")
      .send(body(MAX_FRAMES + 1));

    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: "too_many_images" });
  });

  it("takes a body far over Express's old 100kb default", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024);
    jpegHeader(64, 36).copy(big);

    const response = await request(createApp({ render: fakeRender().render }))
      .post("/slideshow")
      .send({ images: [dataUrl(big)] });

    expect(response.status).toBe(200);
  });
});

describe("POST /slideshow rendering", () => {
  it("streams the video back as an MP4", async () => {
    const { render } = fakeRender();

    const response = await post(createApp({ render }), body(3));

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("video/mp4");
    expect(response.headers["content-length"])
      .toBe(String((response.body as Buffer).length));
    expect(videoText(response)).toBe("3:0001.jpg,0002.jpg,0003.jpg");
  });

  it("saves each image under a server-chosen name for its real type",
    async () => {
      const { render } = fakeRender();
      const png = dataUrl(pngHeader(64, 36), "image/jpeg"); // mislabeled

      const response = await post(createApp({ render }),
        { images: [image, png] });

      // The bytes said PNG, whatever the data URL claimed.
      expect(videoText(response)).toBe("2:0001.jpg,0002.png");
    });

  it("removes the request's folder after the last byte is sent", async () => {
    const { render, dirs } = fakeRender();

    await post(createApp({ render }), body(2));

    expect(dirs).toHaveLength(1);
    // Removal follows the stream's end, so it can trail the response.
    await vi.waitFor(() => {
      expect(existsSync(dirs[0] ?? "")).toBe(false);
    });
  });

  it("keeps two renders at once apart: each gets its own video", async () => {
    const { render, dirs } = fakeRender(50);
    const app = createApp({ render });

    const [one, three] = await Promise.all([
      post(app, body(1)),
      post(app, body(3)),
    ]);

    expect(videoText(one)).toBe("1:0001.jpg");
    expect(videoText(three)).toBe("3:0001.jpg,0002.jpg,0003.jpg");
    expect(new Set(dirs).size).toBe(2);
  });

  it("writes nothing into the project folder", async () => {
    const before = await readdir(process.cwd());
    const { render } = fakeRender();

    await post(createApp({ render }), body(2));

    expect(await readdir(process.cwd())).toEqual(before);
  });
});

describe("errors reach the client as codes only", () => {
  // The handler logs each error in full; keep the test output quiet.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("answers a failed render with 500 render_failed and cleans up",
    async () => {
      const dirs: string[] = [];
      const render: Render = async (_, output) => {
        dirs.push(path.dirname(output));
        await Promise.resolve();
        throw new Error(`ffmpeg exploded reading ${output}`);
      };

      const response = await post(createApp({ render }), body(1));

      expect(response.status).toBe(500);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(jsonOf(response)).toEqual({ error: "render_failed" });
      // None of the renderer's message, the folder or a stack.
      const text = (response.body as Buffer).toString();
      expect(text).not.toMatch(/ffmpeg|exploded|slideshow-|at /);
      expect(existsSync(dirs[0] ?? "")).toBe(false);
    });

  it("logs the real error on the server", async () => {
    const logged = vi.mocked(console.error);
    const render: Render = () => Promise.reject(new Error("disk full"));

    await post(createApp({ render }), body(1));

    const error = logged.mock.calls.flat().find((arg) => arg instanceof Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).cause).toEqual(new Error("disk full"));
  });

  it("answers malformed JSON with 400 bad_json", async () => {
    const response = await request(createApp())
      .post("/slideshow")
      .set("Content-Type", "application/json")
      .send('{"images": [');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "bad_json" });
  });
});
