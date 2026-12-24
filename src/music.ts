import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";

export type AudioType = "mp3" | "ogg";

/* type is for the render (it forces ffmpeg's demuxer); clients only see
 * id and name. */
export type MusicTrack = { id: string; name: string; type: AudioType };

/* Run at startup, like checkFfmpeg: a typo in MUSIC_DIR should stop the
 * server, not quietly offer no songs. */
export const checkMusicDir = async (dir: string): Promise<void> => {
  let isFolder: boolean;
  try {
    isFolder = (await stat(dir)).isDirectory();
  } catch (error) {
    throw new Error(`MUSIC_DIR: can't read "${dir}"`, { cause: error });
  }
  if (!isFolder) throw new Error(`MUSIC_DIR: "${dir}" is not a folder`);
};

const SNIFF_BYTES = 4;

/* An MP3 starts with an ID3 tag or straight with a frame. A frame's sync
 * bits alone also match AAC (layer bits 00), so those are checked too. */
const isMp3Frame = (b0: number, b1: number): boolean =>
  b0 === 0xff && (b1 & 0xe0) === 0xe0 &&
  (b1 & 0x06) !== 0 && ((b1 >> 3) & 0x03) !== 0x01;

/* The file's real type from its first bytes; the extension is ignored. */
export const sniffAudio = (bytes: Uint8Array): AudioType | null => {
  const [b0 = -1, b1 = -1, b2 = -1, b3 = -1] = bytes;
  if (b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53) return "ogg";
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return "mp3";
  if (isMp3Frame(b0, b1)) return "mp3";
  return null;
};

const readHead = async (file: string): Promise<Uint8Array> => {
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } =
      await handle.read(Buffer.alloc(SNIFF_BYTES), 0, SNIFF_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

/* Read fresh on every call, so a song dropped into the folder shows up
 * without a restart. Plain files only: no subfolders or links. */
export const listTracks = async (dir: string): Promise<MusicTrack[]> => {
  const entries = await readdir(dir, { withFileTypes: true });
  const tracks: MusicTrack[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const type = sniffAudio(await readHead(path.join(dir, entry.name)));
    if (type === null) continue;
    tracks.push({ id: entry.name, name: path.parse(entry.name).name, type });
  }
  return tracks.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }));
};
