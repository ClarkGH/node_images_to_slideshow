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

const checkPlan = ({ frames, output, canvas, timing }: RenderPlan): void => {
  if (frames.length === 0) throw new RangeError("buildRenderArgs: no frames");
  /* Absolute paths can't start with "-" and be read as an option. */
  for (const file of [...frames, output]) {
    if (!path.isAbsolute(file)) {
      throw new RangeError(`buildRenderArgs: not an absolute path: ${file}`);
    }
  }
  if (!isEvenSide(canvas.width) || !isEvenSide(canvas.height)) {
    throw new RangeError("buildRenderArgs: canvas sides must be even");
  }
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

const inputArgs = (file: string, seconds: number, fps: number): string[] => [
  "-protocol_whitelist", "file",
  "-f", "image2",
  /* A "%d" in a name would otherwise be read as a numbered sequence. */
  "-pattern_type", "none",
  "-framerate", String(fps),
  "-loop", "1",
  "-t", String(seconds),
  "-i", file,
];

/* xfade refuses inputs whose pixel format or frame rate differ, and a
 * JPEG and a PNG decode to different formats: every chain ends the same. */
const fitChain = (i: number, { width: w, height: h }: Canvas, fps: number) =>
  `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
  `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,` +
  `fps=${fps},format=yuv420p[f${i}]`;

const filterGraph = (count: number, canvas: Canvas, timing: Timing): string => {
  const chains = Array.from({ length: count }, (_, i) =>
    fitChain(i, canvas, timing.fps));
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

export const buildRenderArgs = (plan: RenderPlan): string[] => {
  checkPlan(plan);
  const { frames, output, canvas, timing } = plan;
  return [
    "-nostdin",
    "-hide_banner",
    "-loglevel", "error",
    /* Without it, -loop 1 retries an undecodable frame forever. */
    "-xerror",
    ...frames.flatMap((file, i) =>
      inputArgs(file, clipSeconds(i, frames.length, timing), timing.fps)),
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
