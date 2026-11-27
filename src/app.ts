// The Express app, without listening (server.ts does that), so tests can
// drive it in memory. Still to fix: the data-URL regex and limits (1.2),
// file names and types (1.3), the response shape, error codes and the
// music file (1.4).
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import express, { type Express } from "express";

import { type Render, renderWithVideoshow } from "./render.ts";
import { withWorkDir } from "./workdir.ts";

const decodeDataUrl = (base64String: string): Buffer =>
  Buffer.from(base64String.replace(/^data:image\/\w+base64,/, ""), "base64");

type AppOptions = {
  /* The renderer; tests pass a fake. */
  render?: Render;
};

export const createApp = ({
  render = renderWithVideoshow,
}: AppOptions = {}): Express => {
  const app = express();
  app.use(express.json());

  /* Each request works in its own folder (withWorkDir), removed when the
   * response is ready or the render fails. Express 5 sends a rejected
   * render to its error handler, so a failure is answered, not hung. */
  app.post("/slideshow", async (req, res) => {
    const { images } = req.body as { images: string[] };

    const video = await withWorkDir(async (dir) => {
      // The files in the order they arrived (not a folder listing).
      const files = await Promise.all(
        images.map(async (imageSource, i) => {
          const file = path.join(dir, `image0${i}.jpeg`);
          await writeFile(file, decodeDataUrl(imageSource));
          return file;
        }),
      );
      const output = path.join(dir, "slideshow.mp4");
      await render(files, output);
      return readFile(output);
    });

    res.json({ slideshow: video });
  });

  return app;
};
