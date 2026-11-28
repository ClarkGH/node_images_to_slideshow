import { type ImageType } from "./images.ts";

/* The extension each real type is saved under. From the sniffed bytes,
 * never from anything the client sent. */
const EXTENSIONS: Record<ImageType, string> = { png: "png", jpeg: "jpg" };

/* Four digits: names sort the same as alphabetically as by number. */
const DIGITS = 4;
const MAX_INDEX = 10 ** DIGITS - 2;

/* The file name for the frame at `index` (0-based): "0001.jpg",
 * "0002.png", … The server picks every part, so nothing the client sends
 * ever ends up in a path. Throws on an index that can't be a frame: that
 * would be a bug here, not bad input. */
export const fileNameFor = (index: number, type: ImageType): string => {
  if (!Number.isInteger(index) || index < 0 || index > MAX_INDEX) {
    throw new RangeError(`fileNameFor: no frame at index ${index}`);
  }
  return `${String(index + 1).padStart(DIGITS, "0")}.${EXTENSIONS[type]}`;
};
