/* What a song file is, read from its bytes. Never trusts a file name or a
 * declared MIME type. Pure: the caller reads the bytes. */

export type AudioType = "mp3" | "ogg";

/* How much to read where the audio starts: an Ogg page header with a
 * full segment table (27 + 255) plus the first packet's signature. */
export const SNIFF_BYTES = 512;

const ID3_HEADER_BYTES = 10;
const ID3_FOOTER_FLAG = 0x10;

/* "ID3" alone says nothing: AAC and FLAC files carry the tag too, and it
 * can hold megabytes of cover art. Returns the whole tag's length from
 * its 10-byte header, or 0 if there isn't a valid one. */
export const id3TagLength = (head: Uint8Array): number => {
  if (head.length < ID3_HEADER_BYTES) return 0;
  if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  const size = head.subarray(6, ID3_HEADER_BYTES);
  // Sync-safe: 7 bits per byte, so a set high bit means it isn't a tag.
  if (size.some((byte) => byte >= 0x80)) return 0;
  const body = size.reduce((total, byte) => total * 128 + byte, 0);
  const footer = ((head[5] ?? 0) & ID3_FOOTER_FLAG) !== 0
    ? ID3_HEADER_BYTES
    : 0;
  return ID3_HEADER_BYTES + body + footer;
};

/* A frame's sync bits alone also match AAC (layer bits 00), so the
 * layer and the reserved version are checked too. */
const isMp3Frame = (b0: number, b1: number): boolean =>
  b0 === 0xff && (b1 & 0xe0) === 0xe0 &&
  (b1 & 0x06) !== 0 && ((b1 >> 3) & 0x03) !== 0x01;

const ascii = (text: string): number[] =>
  Array.from(text, (char) => char.charCodeAt(0));

const OGG_MAGIC = ascii("OggS");
const OGG_SEGMENT_COUNT_AT = 26;
/* First-packet signatures of the codecs ffmpeg's Ogg demuxer plays as
 * audio. An Ogg that starts with video (Theora) is refused. */
const OGG_AUDIO = [
  [0x01, ...ascii("vorbis")],
  ascii("OpusHead"),
  [0x7f, ...ascii("FLAC")],
];

const startsWith = (
  bytes: Uint8Array,
  at: number,
  signature: readonly number[],
): boolean => signature.every((value, i) => bytes[at + i] === value);

const isOggAudio = (bytes: Uint8Array): boolean => {
  if (!startsWith(bytes, 0, OGG_MAGIC)) return false;
  const segments = bytes[OGG_SEGMENT_COUNT_AT];
  if (segments === undefined) return false;
  const packet = OGG_SEGMENT_COUNT_AT + 1 + segments;
  return OGG_AUDIO.some((signature) => startsWith(bytes, packet, signature));
};

/* The song's type from the bytes where its audio starts: past any ID3
 * tag (id3TagLength). Zero padding before the first MP3 frame is
 * allowed; some taggers leave it after the tag. */
export const sniffAudio = (bytes: Uint8Array): AudioType | null => {
  if (isOggAudio(bytes)) return "ogg";
  let at = 0;
  while (bytes[at] === 0) at += 1;
  if (isMp3Frame(bytes[at] ?? -1, bytes[at + 1] ?? -1)) return "mp3";
  return null;
};
