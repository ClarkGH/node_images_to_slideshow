// Turns image files into an MP4. A function type, passed into createApp,
// so tests can use a fake and slice 6 can swap in its own ffmpeg pipeline.
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import ffmpeg from "fluent-ffmpeg";
import videoshow from "videoshow";

/* Resolves once `output` is written; rejects if the render fails. */
export type Render = (images: string[], output: string) => Promise<void>;

const videoOptions = {
  fps: 25,
  loop: 5, // seconds.
  transition: true,
  transitionDuration: 1, // seconds.
  videoBitrate: 1024,
  videoCodec: "libx264",
  size: "640x?",
  audioBitrate: "128k",
  audioChannels: 2,
  format: "mp4",
  pixelFormat: "yuv420p",
};

// Set path to the ffmpeg binaries or break functionality.
ffmpeg.setFfmpegPath(ffmpegInstaller.path);
ffmpeg.setFfprobePath(ffprobeInstaller.path);

/* videoshow, as before. The hard-coded music file isn't in the repo, so
 * this fails until 1.4 removes it. */
export const renderWithVideoshow: Render = (images, output) =>
  new Promise((resolve, reject) => {
    videoshow(images, videoOptions)
      .audio("mixkit-tech-house-vibes-130.mp3")
      .save(output)
      .on("start", (command: string) => {
        console.log("ffMPEG slideshow process started:", command);
      })
      .on("error", (err: Error, _: unknown, stderr: string) => {
        console.error("Error:", err);
        console.error("ffMPEG StdError:", stderr);
        reject(err);
      })
      .on("end", () => {
        resolve();
      });
  });
