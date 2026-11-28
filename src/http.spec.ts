import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "./app.ts";
import { ErrorResponse, Health } from "./contract.ts";
import { createMemoryQueue, type JobQueue } from "./queue.ts";
import { createMemoryStore } from "./store.ts";

const ALLOWED = "https://shotlify.example.com";
const ID = "11111111-1111-4111-8111-111111111111";

describe("HTTP hardening", () => {
  let jobsDir: string;
  let queue: JobQueue;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "http-spec-"));
    queue = createMemoryQueue(5);
    app = createApp({
      jobs: {
        store: createMemoryStore(), queue, jobsDir, kick: () => undefined,
      },
      allowedOrigin: ALLOWED,
    });
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
  });

  describe("CORS: one origin only", () => {
    it("lets the allowed origin read responses", async () => {
      const response = await request(app).get("/health")
        .set("Origin", ALLOWED);

      expect(response.headers["access-control-allow-origin"]).toBe(ALLOWED);
      expect(response.headers.vary).toMatch(/Origin/);
      expect(response.headers["access-control-expose-headers"])
        .toBe("Location,Retry-After");
    });

    it.each([
      ["another site", "https://evil.example"],
      ["a look-alike subdomain", "https://shotlify.example.com.evil.example"],
      ["the right host over http", "http://shotlify.example.com"],
      ["another Vercel app", "https://someone-else.vercel.app"],
    ])("says nothing to %s", async (_, origin) => {
      const response = await request(app).get("/health").set("Origin", origin);

      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("answers the allowed origin's preflight (upload progress needs one)",
      async () => {
        const response = await request(app).options("/jobs")
          .set("Origin", ALLOWED)
          .set("Access-Control-Request-Method", "POST");

        expect(response.status).toBe(204);
        expect(response.headers["access-control-allow-origin"])
          .toBe(ALLOWED);
        expect(response.headers["access-control-allow-methods"])
          .toBe("GET,POST");
      });

    it("gives another origin's preflight no permission", async () => {
      const response = await request(app).options("/jobs")
        .set("Origin", "https://evil.example")
        .set("Access-Control-Request-Method", "POST");

      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("is on error responses too, so the client can read why", async () => {
      const response = await request(app).get(`/jobs/${ID}`)
        .set("Origin", ALLOWED);

      expect(response.status).toBe(404);
      expect(response.headers["access-control-allow-origin"]).toBe(ALLOWED);
    });
  });

  describe("security headers on every response", () => {
    it.each([
      ["a 200", "/health"],
      ["a known job route's 404", `/jobs/${ID}`],
      ["an unknown path's 404", "/nope"],
      ["the old endpoint's GET 404", "/slideshow"],
    ])("are on %s", async (_, url) => {
      const response = await request(app).get(url);

      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["x-powered-by"]).toBeUndefined();
    });

    it("are on a refused upload", async () => {
      const response = await request(app).post("/jobs")
        .send({ images: [] });

      expect(response.status).toBe(415);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    });
  });

  describe("GET /health", () => {
    it("is ok, with how many jobs wait", async () => {
      await queue.enqueue(ID);

      const response = await request(app).get("/health");

      expect(response.status).toBe(200);
      expect(Health.parse(response.body))
        .toEqual({ status: "ok", queueDepth: 1 });
    });
  });

  describe("anything else: the contract's 404, not Express's page", () => {
    it.each([
      ["an unknown path", "get", "/admin"],
      ["a raw traversal", "get", "/jobs/../../etc/passwd"],
      ["a job's unknown sub-route", "get", `/jobs/${ID}/frames`],
      ["a method no route takes", "delete", `/jobs/${ID}`],
    ] as const)("answers %s with JSON not_found", async (_, method, url) => {
      const response = await request(app)[method](url);

      expect(response.status).toBe(404);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(ErrorResponse.parse(response.body))
        .toEqual({ error: "not_found" });
      expect(response.text).not.toContain("etc/passwd");
    });
  });
});
