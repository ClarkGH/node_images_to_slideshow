import path from "node:path";

import { DEFAULT_SETTINGS, type Settings } from "./contract.ts";
import { type RunFfmpeg } from "./ffmpeg.ts";
import {
  buildFitArgs, buildRenderArgs, type Canvas, type Music, type Playback,
} from "./renderArgs.ts";

/* What one job adds to the server's render settings. An object, not
 * more positional arguments, so a new option can't be passed in the
 * wrong slot. */
export type RenderJob = {
  signal?: AbortSignal;
  /* null or missing: a silent video. */
  music?: Music | null;
  /* Missing: the defaults. */
  settings?: Settings;
};

/* Resolves once `output` is written; rejects if the render fails or
 * `signal` aborts. Images and output live in the job's own folder. */
export type Render = (
  images: string[],
  output: string,
  job?: RenderJob,
) => Promise<void>;

export const fittedName = (index: number): string =>
  `canvas-${String(index + 1).padStart(4, "0")}.png`;

/* Fits run one at a time on purpose: in parallel, every full-size photo
 * would be in memory at once, which is what two passes avoid. */
export const createRender = (
  { run, canvas, playback }:
  { run: RunFfmpeg; canvas: Canvas; playback: Playback },
): Render =>
  async (
    images,
    output,
    { signal, music = null, settings = DEFAULT_SETTINGS } = {},
  ) => {
    const timing = { ...playback, secondsPerFrame: settings.secondsPerFrame };
    const dir = path.dirname(output);
    const fitted: string[] = [];
    for (const [i, image] of images.entries()) {
      signal?.throwIfAborted();
      const file = path.join(dir, fittedName(i));
      await run(buildFitArgs(image, file, canvas), signal);
      fitted.push(file);
    }
    await run(
      buildRenderArgs({
        frames: fitted, output, canvas, timing,
        transition: settings.transition, music,
      }),
      signal,
    );
  };
