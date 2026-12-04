import path from "node:path";

export type Canvas = { width: number; height: number };

export type Timing = {
  secondsPerFrame: number;
  crossfadeSeconds: number;
  fps: number;
};

export type RenderPlan = {
  frames: readonly string[];
  output: string;
  canvas: Canvas;
  timing: Timing;
};

export const CANVAS: Canvas = { width: 640, height: 360 };
export const TIMING: Timing = {
  secondsPerFrame: 5,
  crossfadeSeconds: 1,
  fps: 25,
};

/* yuv420p (needed for x264 and browsers) can't have odd sides. */
const isEvenSide = (n: number) =>
  Number.isInteger(n) && n > 0 && n % 2 === 0;

/* Absolute paths can't start with "-" and be read as an option. */
const checkPaths = (who: string, files: readonly string[]): void => {
  for (const file of files) {
    if (!path.isAbsolute(file)) {
      throw new RangeError(`${who}: not an absolute path: ${file}`);
    }
  }
};

const checkCanvas = (who: string, { width, height }: Canvas): void => {
  if (!isEvenSide(width) || !isEvenSide(height)) {
    throw new RangeError(`${who}: canvas sides must be even`);
  }
};

const checkPlan = ({ frames, output, canvas, timing }: RenderPlan): void => {
  if (frames.length === 0) throw new RangeError("buildRenderArgs: no frames");
  checkPaths("buildRenderArgs", [...frames, output]);
  checkCanvas("buildRenderArgs", canvas);
  const { secondsPerFrame, crossfadeSeconds, fps } = timing;
  if (!Number.isInteger(fps) || fps <= 0) {
    throw new RangeError("buildRenderArgs: fps must be a whole number > 0");
  }
  if (!(crossfadeSeconds > 0 && crossfadeSeconds < secondsPerFrame) ||
    !Number.isFinite(secondsPerFrame)) {
    throw new RangeError(
      "buildRenderArgs: need 0 < crossfadeSeconds < secondsPerFrame",
    );
  }
};

/* Every frame but the last runs one crossfade longer, so crossfades
 * overlap that extra time and the video stays frames × secondsPerFrame. */
const clipSeconds = (index: number, count: number, timing: Timing): number =>
  index < count - 1
    ? timing.secondsPerFrame + timing.crossfadeSeconds
    : timing.secondsPerFrame;

const COMMON = [
  "-nostdin",
  "-hide_banner",
  "-loglevel", "error",
  /* An undecodable frame stops the run instead of being retried. */
  "-xerror",
];

/* Each input is read once, as one local still image. -loop 1 would
 * decode it again for every video frame: minutes for real photos. */
const stillInput = (file: string, fps?: number): string[] => [
  "-protocol_whitelist", "file",
  "-f", "image2",
  /* A "%d" in a name would otherwise be read as a numbered sequence. */
  "-pattern_type", "none",
  ...(fps === undefined ? [] : ["-framerate", String(fps)]),
  "-i", file,
];

const fitFilter = ({ width: w, height: h }: Canvas): string =>
  `scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
  `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;

/* xfade refuses inputs whose pixel format or frame rate differ, and a
 * JPEG and a PNG decode to different formats: every chain ends the same.
 * tpad holds the one decoded frame; trim cuts the clip to length. */
const clipChain = (i: number, canvas: Canvas, fps: number, seconds: number) =>
  `[${i}:v]${fitFilter(canvas)},format=yuv420p,` +
  `tpad=stop_mode=clone:stop_duration=${seconds},` +
  `fps=${fps},trim=duration=${seconds}[f${i}]`;

const filterGraph = (count: number, canvas: Canvas, timing: Timing): string => {
  const chains = Array.from({ length: count }, (_, i) =>
    clipChain(i, canvas, timing.fps, clipSeconds(i, count, timing)));
  let last = "f0";
  for (let k = 1; k < count; k++) {
    const out = `x${k}`;
    chains.push(
      `[${last}][f${k}]xfade=transition=fade:` +
        `duration=${timing.crossfadeSeconds}:` +
        `offset=${k * timing.secondsPerFrame}[${out}]`,
    );
    last = out;
  }
  chains.push(`[${last}]null[v]`);
  return chains.join(";");
};

/* One uploaded image onto the canvas, as a still. Run per frame, one at
 * a time, so memory holds one full-size photo, not all of them. */
export const buildFitArgs = (
  input: string,
  output: string,
  canvas: Canvas,
): string[] => {
  checkPaths("buildFitArgs", [input, output]);
  checkCanvas("buildFitArgs", canvas);
  return [
    ...COMMON,
    ...stillInput(input),
    "-vf", fitFilter(canvas),
    "-frames:v", "1",
    "-n",
    output,
  ];
};

export const buildRenderArgs = (plan: RenderPlan): string[] => {
  checkPlan(plan);
  const { frames, output, canvas, timing } = plan;
  return [
    ...COMMON,
    ...frames.flatMap((file) => stillInput(file, timing.fps)),
    "-filter_complex", filterGraph(frames.length, canvas, timing),
    "-map", "[v]",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-r", String(timing.fps),
    "-movflags", "+faststart",
    "-an",
    "-n",
    output,
  ];
};
