import { describe, expect, it } from "vitest";

import { fileNameFor } from "./names.ts";

describe("fileNameFor", () => {
  it("numbers frames from 0001", () => {
    expect(fileNameFor(0, "jpeg")).toBe("0001.jpg");
    expect(fileNameFor(29, "jpeg")).toBe("0030.jpg");
  });

  it("names the extension after the real type", () => {
    expect(fileNameFor(0, "png")).toBe("0001.png");
    expect(fileNameFor(1, "jpeg")).toBe("0002.jpg");
  });

  it("sorts alphabetically in frame order (the old image010 sorted first)",
    () => {
      const names = Array.from({ length: 120 }, (_, i) =>
        fileNameFor(i, "jpeg"));

      expect([...names].sort()).toEqual(names);
    });

  it("covers the last four-digit frame", () => {
    expect(fileNameFor(9998, "png")).toBe("9999.png");
  });

  it.each([-1, 1.5, Number.NaN, 9999])("refuses index %s", (index) => {
    expect(() => fileNameFor(index, "jpeg")).toThrow(RangeError);
  });
});
