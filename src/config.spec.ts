import { describe, expect, it } from "vitest";

import { DEFAULT_PORT, readPort } from "./config.ts";

describe("readPort", () => {
  it("defaults to 4000 (Shotlify's dev server has 3000)", () => {
    expect(readPort({})).toBe(DEFAULT_PORT);
    expect(DEFAULT_PORT).not.toBe(3000);
  });

  it("treats a blank PORT as unset", () => {
    expect(readPort({ PORT: "" })).toBe(DEFAULT_PORT);
    expect(readPort({ PORT: "   " })).toBe(DEFAULT_PORT);
  });

  it.each([["1", 1], ["8080", 8080], ["65535", 65535], [" 5000 ", 5000]])(
    "reads %j as %i",
    (raw, port) => {
      expect(readPort({ PORT: raw })).toBe(port);
    },
  );

  it.each(["0", "65536", "-1", "80.5", "1e3", "0x50", "abc", "40 00"])(
    "refuses %j with a message naming it",
    (raw) => {
      expect(() => readPort({ PORT: raw })).toThrow(`got "${raw.trim()}"`);
    },
  );
});
