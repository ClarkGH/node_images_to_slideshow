import path from "node:path";

import { type RunFfmpeg } from "./ffmpeg.ts";
import {
  buildFitArgs, buildRenderArgs, type Canvas, type Music, type Timing,
} from "./renderArgs.ts";

/* Resolves once `output` is written; rejects if the render fails or
 * `signal` aborts. Images and output live in the job's own folder. */
export type Render = (
  images: string[],
  output: string,
  signal?: AbortSignal,
  music?: Music | null,
) => Promise<void>;

export const fittedName = (index: number): string =>
  `canvas-${String(index + 1).padStart(4, "0")}.png`;

/* Fits run one at a time on purpose: in parallel, every full-size photo
 * would be in memory at once, which is what two passes avoid. */
export const createRender = (
  { run, canvas, timing }: { run: RunFfmpeg; canvas: Canvas; timing: Timing },
): Render =>
  async (images, output, signal, music = null) => {
    const dir = path.dirname(output);
    const fitted: string[] = [];
    for (const [i, image] of images.entries()) {
      signal?.throwIfAborted();
      const file = path.join(dir, fittedName(i));
      await run(buildFitArgs(image, file, canvas), signal);
      fitted.push(file);
    }
    await run(
      buildRenderArgs({ frames: fitted, output, canvas, timing, music }),
      signal,
    );
  };
