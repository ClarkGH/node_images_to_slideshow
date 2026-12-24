/* What a song file is, read from its first bytes. Never trusts a file
 * name or a declared MIME type. Pure. */

export type AudioType = "mp3" | "ogg";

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
