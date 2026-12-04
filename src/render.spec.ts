import { describe, expect, it, vi } from "vitest";

import { type RunFfmpeg } from "./ffmpeg.ts";
import { createRender } from "./render.ts";
import { buildRenderArgs, CANVAS, TIMING } from "./renderArgs.ts";

describe("createRender", () => {
  it("runs the built args with the caller's signal", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.resolve());
    const signal = new AbortController().signal;
    const frames = ["/job/frames/0001.jpg", "/job/frames/0002.png"];

    await createRender({ run, canvas: CANVAS, timing: TIMING })(
      frames, "/job/video.mp4", signal,
    );

    expect(run).toHaveBeenCalledWith(buildRenderArgs({
      frames, output: "/job/video.mp4", canvas: CANVAS, timing: TIMING,
    }), signal);
  });

  it("rejects, never throws, on a plan that can't render", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.resolve());
    const render = createRender({ run, canvas: CANVAS, timing: TIMING });

    const result = render([], "/job/video.mp4");

    await expect(result).rejects.toThrow(RangeError);
    expect(run).not.toHaveBeenCalled();
  });

  it("passes on the runner's failure", async () => {
    const run = vi.fn<RunFfmpeg>(() => Promise.reject(new Error("exit 69")));

    await expect(createRender({ run, canvas: CANVAS, timing: TIMING })(
      ["/job/frames/0001.png"], "/job/video.mp4",
    )).rejects.toThrow("exit 69");
  });
});
