// Types for packages that ship none: only the parts this API uses.
// videoshow and the installers go away in slice 6 (own ffmpeg pipeline).

declare module "@ffmpeg-installer/ffmpeg" {
  const ffmpeg: { path: string; version: string };
  export default ffmpeg;
}

declare module "@ffprobe-installer/ffprobe" {
  const ffprobe: { path: string; version: string };
  export default ffprobe;
}

declare module "videoshow" {
  import type { EventEmitter } from "node:events";

  type Slideshow = EventEmitter & {
    audio: (path: string) => Slideshow;
    save: (path: string) => Slideshow;
  };

  const videoshow: (
    images: string[],
    options: Record<string, unknown>,
  ) => Slideshow;
  export default videoshow;
}
