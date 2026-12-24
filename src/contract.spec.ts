import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  contractJson,
  ErrorCode,
  ErrorResponse,
  frameField,
  frameIndex,
  Health,
  JobCreated,
  JobStatus,
  JobStatusResponse,
  MusicList,
} from "./contract.ts";

const here = (name: string) => new URL(name, import.meta.url);
const ID = randomUUID();

describe("the pinned contract", () => {
  it("matches contract.schema.json exactly (run `pnpm contract`)", () => {
    const pinned = readFileSync(here("contract.schema.json"), "utf8");

    expect(contractJson(),
      "contract.ts changed: run `pnpm contract`, then copy both files to " +
      "Shotlify").toBe(pinned);
  });

  it("imports nothing but zod, so Shotlify can copy it as is", () => {
    const source = readFileSync(here("contract.ts"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)]
      .map((match) => match[1]);

    expect(imports).toEqual(["zod"]);
  });
});

describe("JobCreated", () => {
  it("is an id and the queued status", () => {
    expect(JobCreated.parse({ id: ID, status: "queued" }))
      .toEqual({ id: ID, status: "queued" });
  });

  it.each([
    ["any other status", { id: ID, status: "done" }],
    ["an id that isn't a job id", { id: "../x", status: "queued" }],
    ["an uppercase id", { id: ID.toUpperCase(), status: "queued" }],
    ["no id", { status: "queued" }],
  ])("refuses %s", (_, body) => {
    expect(JobCreated.safeParse(body).success).toBe(false);
  });
});

describe("JobStatusResponse", () => {
  it.each([
    ["queued", { id: ID, status: "queued", error: null, expiresAt: null }],
    ["done", { id: ID, status: "done", error: null, expiresAt: 1_800_000 }],
    ["failed", {
      id: ID, status: "failed", error: "render_timeout", expiresAt: 5,
    }],
  ])("takes a %s job", (_, body) => {
    expect(JobStatusResponse.parse(body)).toEqual(body);
  });

  it("covers every job status, in order", () => {
    expect(JobStatus.options)
      .toEqual(["queued", "rendering", "done", "failed"]);
  });

  it.each([
    ["an unknown status", { id: ID, status: "lost", error: null,
      expiresAt: null }],
    ["a missing error field", { id: ID, status: "queued", expiresAt: null }],
    ["an unknown failure", { id: ID, status: "failed", error: "oops",
      expiresAt: 1 }],
    ["a fractional time", { id: ID, status: "done", error: null,
      expiresAt: 1.5 }],
  ])("refuses %s", (_, body) => {
    expect(JobStatusResponse.safeParse(body).success).toBe(false);
  });
});

describe("ErrorResponse", () => {
  it("takes a code alone, or with the frame at fault", () => {
    expect(ErrorResponse.parse({ error: "queue_full" }))
      .toEqual({ error: "queue_full" });
    expect(ErrorResponse.parse({ error: "unsupported_type", index: 3 }))
      .toEqual({ error: "unsupported_type", index: 3 });
  });

  it.each([
    ["an unknown code", { error: "nope" }],
    ["a negative index", { error: "unsupported_type", index: -1 }],
    ["a message instead of a code", { error: "Something broke at /srv" }],
  ])("refuses %s", (_, body) => {
    expect(ErrorResponse.safeParse(body).success).toBe(false);
  });

  it("leaves out the JSON endpoint's data-URL codes (retired in 2.8)", () => {
    const codes: readonly string[] = ErrorCode.options;

    expect(codes).not.toContain("not_a_data_url");
    expect(codes).not.toContain("bad_base64");
  });
});

describe("Health", () => {
  it("is ok and how many jobs wait", () => {
    expect(Health.parse({ status: "ok", queueDepth: 2 }))
      .toEqual({ status: "ok", queueDepth: 2 });
    expect(Health.safeParse({ status: "ok", queueDepth: -1 }).success)
      .toBe(false);
  });
});

describe("MusicList", () => {
  it("is a list of songs, each with an id and a name", () => {
    const list = { tracks: [{ id: "lullaby.ogg", name: "lullaby" }] };

    expect(MusicList.parse(list)).toEqual(list);
    expect(MusicList.parse({ tracks: [] })).toEqual({ tracks: [] });
  });

  it.each([
    ["an empty id", { tracks: [{ id: "", name: "x" }] }],
    ["an empty name", { tracks: [{ id: "x.ogg", name: "" }] }],
    ["no tracks field", {}],
  ])("refuses %s", (_, body) => {
    expect(MusicList.safeParse(body).success).toBe(false);
  });
});

describe("frame fields", () => {
  it("names frames with three digits, from 000", () => {
    expect([0, 1, 29].map(frameField))
      .toEqual(["frame-000", "frame-001", "frame-029"]);
  });

  it("reads the index back from the name", () => {
    for (const index of [0, 7, 29, 999]) {
      expect(frameIndex(frameField(index))).toBe(index);
    }
  });

  it.each(["frame-1", "frame-0001", "frames-000", "frame-000x", "000",
    "frame-abc", ""])("isn't fooled by %j", (field) => {
    expect(frameIndex(field)).toBeNull();
  });
});
