import { describe, expect, it } from "vitest";

import { jobPaths } from "./paths.ts";

const ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

describe("jobPaths", () => {
  it("puts everything in the job's own folder", () => {
    expect(jobPaths("/srv/jobs", ID)).toEqual({
      dir: `/srv/jobs/${ID}`,
      frames: `/srv/jobs/${ID}/frames`,
      video: `/srv/jobs/${ID}/slideshow.mp4`,
      music: {
        mp3: `/srv/jobs/${ID}/music.mp3`,
        ogg: `/srv/jobs/${ID}/music.ogg`,
      },
    });
  });

  it.each([
    ["traversal", "../../etc"],
    ["a traversal after an id", `${ID}/../../etc`],
    ["an absolute path", "/etc/passwd"],
    ["empty", ""],
  ])("refuses %s before building any path", (_, id) => {
    expect(() => jobPaths("/srv/jobs", id)).toThrow("isn't a job id");
  });
});
