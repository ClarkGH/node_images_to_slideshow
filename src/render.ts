import { type RunFfmpeg } from "./ffmpeg.ts";
import { buildRenderArgs, type Canvas, type Timing } from "./renderArgs.ts";

/* Resolves once `output` is written; rejects if the render fails or
 * `signal` aborts. Images and output live in the job's own folder. */
export type Render = (
  images: string[],
  output: string,
  signal?: AbortSignal,
) => Promise<void>;

export const createRender = (
  { run, canvas, timing }: { run: RunFfmpeg; canvas: Canvas; timing: Timing },
): Render =>
  async (images, output, signal) => {
    await run(buildRenderArgs({ frames: images, output, canvas, timing }),
      signal);
  };
