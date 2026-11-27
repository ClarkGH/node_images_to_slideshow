import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "./app.ts";
import { type Render } from "./render.ts";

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

const dataUrl = "data:image/jpeg;base64,/9j/";
const body = (count: number) => ({ images: Array(count).fill(dataUrl) });

/* The JSON response holds the video as Node's serialized Buffer. */
const videoText = (response: request.Response) =>
  Buffer.from(
    (response.body as { slideshow: { data: number[] } }).slideshow.data,
  ).toString();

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

describe("POST /slideshow work folders", () => {
  it("renders the images in the order sent and returns the video", async () => {
    const { render } = fakeRender();

    const response = await request(createApp({ render }))
      .post("/slideshow")
      .send(body(3));

    expect(response.status).toBe(200);
    expect(videoText(response))
      .toBe("3:image00.jpeg,image01.jpeg,image02.jpeg");
  });

  it("removes the request's folder once the response is ready", async () => {
    const { render, dirs } = fakeRender();

    await request(createApp({ render })).post("/slideshow").send(body(2));

    expect(dirs).toHaveLength(1);
    expect(existsSync(dirs[0] ?? "")).toBe(false);
  });

  it("answers a failed render with a 500 (not a hang) and cleans up",
    async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const dirs: string[] = [];
      const render: Render = async (_, output) => {
        dirs.push(path.dirname(output));
        await Promise.resolve();
        throw new Error("ffmpeg exploded");
      };

      const response = await request(createApp({ render }))
        .post("/slideshow")
        .send(body(1));

      expect(response.status).toBe(500);
      expect(existsSync(dirs[0] ?? "")).toBe(false);
      vi.restoreAllMocks();
    });

  it("keeps two renders at once apart: each gets its own video", async () => {
    const { render, dirs } = fakeRender(50);
    const app = createApp({ render });

    const [one, three] = await Promise.all([
      request(app).post("/slideshow").send(body(1)),
      request(app).post("/slideshow").send(body(3)),
    ]);

    expect(videoText(one)).toBe("1:image00.jpeg");
    expect(videoText(three))
      .toBe("3:image00.jpeg,image01.jpeg,image02.jpeg");
    expect(new Set(dirs).size).toBe(2);
  });

  it("writes nothing into the project folder", async () => {
    const before = await readdir(process.cwd());
    const { render } = fakeRender();

    await request(createApp({ render })).post("/slideshow").send(body(2));

    expect(await readdir(process.cwd())).toEqual(before);
  });
});
