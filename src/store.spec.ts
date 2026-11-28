import { describe, expect, it } from "vitest";

import { type Job, newJob, startRendering } from "./job.ts";
import { createMemoryStore } from "./store.ts";

const ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const OTHER = "9b8a7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

describe("createMemoryStore", () => {
  it("gives back what was created", async () => {
    const store = createMemoryStore();
    const job = newJob(ID, 3, 1000);

    await store.create(job);

    expect(await store.get(ID)).toEqual(job);
  });

  it("returns null for a job it doesn't have", async () => {
    expect(await createMemoryStore().get(ID)).toBeNull();
  });

  it("refuses to create the same id twice", async () => {
    const store = createMemoryStore();
    await store.create(newJob(ID, 1, 0));

    await expect(store.create(newJob(ID, 2, 0))).rejects.toThrow(
      "already exists",
    );
  });

  it("saves a new version of a job", async () => {
    const store = createMemoryStore();
    const job = newJob(ID, 1, 0);
    await store.create(job);

    await store.save(startRendering(job, 50));

    expect((await store.get(ID))?.status).toBe("rendering");
  });

  it("refuses to save a job it never had", async () => {
    await expect(createMemoryStore().save(newJob(ID, 1, 0)))
      .rejects.toThrow("doesn't exist");
  });

  it("deletes, and deleting twice is fine", async () => {
    const store = createMemoryStore();
    await store.create(newJob(ID, 1, 0));

    await store.delete(ID);
    await store.delete(ID);

    expect(await store.get(ID)).toBeNull();
  });

  it("lists every job", async () => {
    const store = createMemoryStore();
    await store.create(newJob(ID, 1, 0));
    await store.create(newJob(OTHER, 2, 0));

    expect((await store.list()).map((job) => job.id).sort())
      .toEqual([ID, OTHER].sort());
  });

  it("hands out copies: changing one never changes the store", async () => {
    const store = createMemoryStore();
    const job = newJob(ID, 1, 0);
    await store.create(job);

    job.frameCount = 99;
    const fetched = await store.get(ID);
    if (fetched) fetched.frameCount = 77;

    expect((await store.get(ID))?.frameCount).toBe(1);
  });

  it("stores JSON, so a non-JSON value shows up wrong at once", async () => {
    const store = createMemoryStore();
    const notJson = { ...newJob(ID, 1, 0), createdAt: new Date(0) };

    await store.create(notJson as unknown as Job);

    // A Date comes back as a string, like it would from Redis.
    expect(typeof (await store.get(ID))?.createdAt).toBe("string");
  });
});
