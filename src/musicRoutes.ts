import { Router } from "express";

import { type MusicList } from "./contract.ts";
import { listTracks } from "./music.ts";

/* Mounted only when MUSIC_DIR is set; otherwise /music is the app's 404,
 * which is how Shotlify knows to hide the picker. */
export const musicRouter = (musicDir: string): Router => {
  const router = Router();
  router.get("/music", async (_req, res) => {
    const tracks = await listTracks(musicDir);
    const body: MusicList = {
      tracks: tracks.map(({ id, name }) => ({ id, name })),
    };
    res.json(body);
  });
  return router;
};
