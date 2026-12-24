import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import multer from "multer";
import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, SECONDS_PER_FRAME } from "./contract.ts";

import {
  checkFrameFields,
  isServerError,
  retryAfterSeconds,
  SECONDS_PER_QUEUED_JOB,
  uploadRejection,
  readSettings,
} from "./upload.ts";

describe("checkFrameFields", () => {
  it("gives each part its frame index, whatever order they arrived in",
    () => {
      expect(checkFrameFields(["frame-002", "frame-000", "frame-001"], 30))
        .toEqual({ ok: true, indexes: [2, 0, 1] });
    });

  it.each([
    ["a gap", ["frame-000", "frame-002"]],
    ["a repeat", ["frame-000", "frame-000"]],
    ["not starting at 000", ["frame-001", "frame-002"]],
  ])("refuses %s as invalid_order", (_, fields) => {
    expect(checkFrameFields(fields, 30))
      .toEqual({ ok: false, status: 400, code: "invalid_order" });
  });

  it.each([["frame-1"], ["photo"], ["frame-000x"], [""]])(
    "refuses a field named %j as bad_request",
    (field) => {
      expect(checkFrameFields(["frame-000", field], 30))
        .toEqual({ ok: false, status: 400, code: "bad_request" });
    },
  );

  it("refuses no parts at all as no_images", () => {
    expect(checkFrameFields([], 30))
      .toEqual({ ok: false, status: 400, code: "no_images" });
  });

  it("refuses more parts than frames allowed with a 413", () => {
    const fields = ["frame-000", "frame-001", "frame-002"];

    expect(checkFrameFields(fields, 2))
      .toEqual({ ok: false, status: 413, code: "too_many_images" });
    expect(checkFrameFields(fields, 3).ok).toBe(true);
  });
});

describe("readSettings", () => {
  /* multer's req.body has no prototype. */
  const body = (fields: Record<string, unknown>) =>
    Object.assign(Object.create(null) as object, fields);
  const settings = (value: unknown) =>
    body({ settings: JSON.stringify(value) });

  it("uses the defaults when no field is sent", () => {
    expect(readSettings(body({}))).toEqual(DEFAULT_SETTINGS);
  });

  it("reads a valid settings field", () => {
    expect(readSettings(settings({ secondsPerFrame: 3,
      transition: "circleopen" })))
      .toEqual({ secondsPerFrame: 3, transition: "circleopen" });
  });

  it.each(SECONDS_PER_FRAME)("takes %i seconds per frame", (seconds) => {
    expect(readSettings(settings({ secondsPerFrame: seconds,
      transition: "fade" }))?.secondsPerFrame).toBe(seconds);
  });

  it.each([
    ["2 seconds (below the list)", { secondsPerFrame: 2, transition: "fade" }],
    ["7 seconds (not in the list)",
      { secondsPerFrame: 7, transition: "fade" }],
    ["seconds as text", { secondsPerFrame: "5", transition: "fade" }],
    ["an xfade name that isn't offered",
      { secondsPerFrame: 5, transition: "hblur" }],
    ["filter syntax in the transition",
      { secondsPerFrame: 5, transition: "fade:duration=9;[0:v]null" }],
    ["a missing transition", { secondsPerFrame: 5 }],
    ["an extra key", { secondsPerFrame: 5, transition: "fade", fps: 60 }],
    ["an array", [5, "fade"]],
    ["null", null],
  ])("refuses %s", (_, value) => {
    expect(readSettings(settings(value))).toBeNull();
  });

  it.each([
    ["broken JSON", body({ settings: "{secondsPerFrame:5" })],
    ["another field name", body({ options: "{}" })],
    ["a second field", body({ settings: JSON.stringify(DEFAULT_SETTINGS),
      other: "x" })],
    ["a repeated field (an array)", body({ settings: ["{}", "{}"] })],
    ["no body at all", undefined],
  ])("refuses %s", (_, fields) => {
    expect(readSettings(fields)).toBeNull();
  });
});

describe("isServerError", () => {
  it("is true for a real file-system error", () => {
    let error: unknown;
    try {
      readFileSync(path.join(os.tmpdir(), "no-such-dir", "no-such-file"));
    } catch (thrown) {
      error = thrown;
    }

    expect(isServerError(error)).toBe(true);
  });

  it.each([
    ["a multer limit", new multer.MulterError("LIMIT_FILE_SIZE", "frame-0")],
    ["a malformed body", new Error("Unexpected end of form")],
    ["a string", "upload"],
    ["nothing", undefined],
  ])("is false for %s", (_, error) => {
    expect(isServerError(error)).toBe(false);
  });
});

describe("uploadRejection", () => {
  it("names the frame that was too big", () => {
    expect(uploadRejection(new multer.MulterError("LIMIT_FILE_SIZE",
      "frame-004"))).toEqual({ status: 413, code: "image_too_large",
      index: 4 });
  });

  it("leaves the index out when the too-big field isn't a frame", () => {
    expect(uploadRejection(new multer.MulterError("LIMIT_FILE_SIZE",
      "photo"))).toEqual({ status: 413, code: "image_too_large" });
    expect(uploadRejection(new multer.MulterError("LIMIT_FILE_SIZE",
      "music"))).toEqual({ status: 413, code: "music_too_large" });
  });

  it.each(["LIMIT_FILE_COUNT", "LIMIT_PART_COUNT"] as const)(
    "turns %s into too_many_images",
    (code) => {
      expect(uploadRejection(new multer.MulterError(code)))
        .toEqual({ status: 413, code: "too_many_images" });
    },
  );

  it.each([
    ["a text field", new multer.MulterError("LIMIT_FIELD_COUNT")],
    ["a long field name", new multer.MulterError("LIMIT_FIELD_KEY")],
    ["a malformed body", new Error("Unexpected end of form")],
    ["something odd", "a string"],
  ])("turns %s into a plain bad_request", (_, error) => {
    expect(uploadRejection(error)).toEqual({ status: 400,
      code: "bad_request" });
  });
});

describe("retryAfterSeconds", () => {
  it("grows with the jobs ahead, never under a second", () => {
    expect(retryAfterSeconds(0)).toBe(SECONDS_PER_QUEUED_JOB);
    expect(retryAfterSeconds(4)).toBe(5 * SECONDS_PER_QUEUED_JOB);
    expect(retryAfterSeconds(-5)).toBe(1);
  });
});

