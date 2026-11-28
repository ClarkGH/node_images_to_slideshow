import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "./app.ts";
import { ErrorResponse } from "./contract.ts";
import { createMemoryQueue } from "./queue.ts";
import { createMemoryStore, type JobStore } from "./store.ts";

const ID = "11111111-1111-4111-8111-111111111111";

/* The app's own parts: the routes are specced in jobs.spec.ts,
 * jobs.read.spec.ts and http.spec.ts. */
const appWith = (store: JobStore = createMemoryStore()) =>
  createApp({
    jobs: {
      store, queue: createMemoryQueue(5), jobsDir: "/unused",
      kick: () => undefined,
    },
  });

describe("createApp", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds an app without listening on a port", () => {
    expect(typeof appWith().listen).toBe("function");
  });

  it("no longer has the old JSON endpoint", async () => {
    const response = await request(appWith()).post("/slideshow")
      .send({ images: [] });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  describe("when something throws", () => {
    const broken: JobStore = {
      ...createMemoryStore(),
      get: () => Promise.reject(
        new Error("disk gone at /srv/slideshow-jobs/secret")),
    };

    it("answers 500 internal and nothing more", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});

      const response = await request(appWith(broken)).get(`/jobs/${ID}`);

      expect(response.status).toBe(500);
      expect(ErrorResponse.parse(response.body))
        .toEqual({ error: "internal" });
      expect(response.text).not.toMatch(/disk|srv|secret|at /);
    });

    it("logs the real error on the server", async () => {
      const logged = vi.spyOn(console, "error")
        .mockImplementation(() => {});

      await request(appWith(broken)).get(`/jobs/${ID}`);

      expect(logged).toHaveBeenCalledWith(
        new Error("disk gone at /srv/slideshow-jobs/secret"));
    });
  });
});
