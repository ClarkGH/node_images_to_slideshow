import { describe, expect, it, vi } from "vitest";

import { type RunFfmpeg } from "./ffmpeg.ts";
import { createRender, fittedName } from "./render.ts";
import {
  buildFitArgs, buildRenderArgs, CANVAS, PLAYBACK, TIMING,
} from "./renderArgs.ts";

const frames = ["/job/frames/0001.jpg", "/job/frames/0002.png"];
const fitted = ["/job/canvas-0001.png", "/job/canvas-0002.png"];

describe("createRender", () => {
  it("fits each frame in order, then renders the fitted frames", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.resolve());
    const signal = new AbortController().signal;

    await createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      frames, "/job/video.mp4", { signal },
    );

    expect(run.mock.calls).toEqual([
      [buildFitArgs(frames[0] ?? "", fitted[0] ?? "", CANVAS), signal],
      [buildFitArgs(frames[1] ?? "", fitted[1] ?? "", CANVAS), signal],
      [buildRenderArgs({
        frames: fitted, output: "/job/video.mp4", canvas: CANVAS,
        timing: TIMING, transition: "fade",
      }), signal],
    ]);
  });

  it("renders with the job's settings", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.resolve());

    await createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      frames, "/job/video.mp4",
      { settings: { secondsPerFrame: 3, transition: "circleopen" } },
    );

    expect(run.mock.calls[2]?.[0]).toEqual(buildRenderArgs({
      frames: fitted, output: "/job/video.mp4", canvas: CANVAS,
      timing: { ...PLAYBACK, secondsPerFrame: 3 }, transition: "circleopen",
    }));
  });

  it("runs one ffmpeg at a time", async () => {
    let running = 0;
    let most = 0;
    const run = vi.fn<RunFfmpeg>(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    });

    await createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      frames, "/job/video.mp4",
    );

    expect(most).toBe(1);
  });

  it("stops between fits once aborted, never rendering", async () => {
    const controller = new AbortController();
    const run = vi.fn<RunFfmpeg>(() => {
      controller.abort();
      return Promise.resolve();
    });

    await expect(createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      frames, "/job/video.mp4", { signal: controller.signal },
    )).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("stops at the first failed fit", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.reject(new Error("exit 69")));

    await expect(createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      frames, "/job/video.mp4",
    )).rejects.toThrow("exit 69");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("rejects, never throws, on a plan that can't render", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.resolve());

    const result = createRender({ run, canvas: CANVAS, playback: PLAYBACK })(
      [], "/job/video.mp4",
    );

    await expect(result).rejects.toThrow(RangeError);
    expect(run).not.toHaveBeenCalled();
  });

  it("names fitted frames so they sort in order", () => {
    expect([fittedName(0), fittedName(9), fittedName(29)])
      .toEqual(["canvas-0001.png", "canvas-0010.png", "canvas-0030.png"]);
  });
});
