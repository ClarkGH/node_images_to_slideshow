import { describe, expect, it } from "vitest";

import { createMemoryQueue } from "./queue.ts";

describe("createMemoryQueue", () => {
  it("hands jobs out first in, first out", async () => {
    const queue = createMemoryQueue(5);
    for (const id of ["a", "b", "c"]) await queue.enqueue(id);

    expect([await queue.take(), await queue.take(), await queue.take()])
      .toEqual(["a", "b", "c"]);
  });

  it("returns null when nothing is waiting", async () => {
    expect(await createMemoryQueue(5).take()).toBeNull();
  });

  it("counts only waiting jobs as its depth", async () => {
    const queue = createMemoryQueue(5);
    await queue.enqueue("a");
    await queue.enqueue("b");

    await queue.take();

    expect(await queue.depth()).toBe(1);
  });

  it("is full at one rendering plus `cap` waiting", async () => {
    const queue = createMemoryQueue(2);
    expect(await queue.enqueue("a")).toBe(true);
    await queue.take(); // a renders
    expect(await queue.enqueue("b")).toBe(true);
    expect(await queue.enqueue("c")).toBe(true);

    expect(await queue.enqueue("d")).toBe(false);
  });

  it("makes room when a render finishes", async () => {
    const queue = createMemoryQueue(1);
    await queue.enqueue("a");
    await queue.take();
    await queue.enqueue("b");
    expect(await queue.enqueue("c")).toBe(false);

    await queue.finished("a");

    expect(await queue.enqueue("c")).toBe(true);
  });

  it("says whether there's room, without taking a place", async () => {
    const queue = createMemoryQueue(1);
    expect(await queue.hasRoom()).toBe(true);
    await queue.enqueue("a");
    expect(await queue.hasRoom()).toBe(true);
    await queue.enqueue("b");

    expect(await queue.hasRoom()).toBe(false);
    expect(await queue.depth()).toBe(2);
  });

  it("with a cap of 0, takes one job when idle and no more", async () => {
    const queue = createMemoryQueue(0);

    expect(await queue.enqueue("a")).toBe(true);
    expect(await queue.enqueue("b")).toBe(false);
    await queue.take();
    expect(await queue.enqueue("b")).toBe(false);
    await queue.finished("a");
    expect(await queue.enqueue("b")).toBe(true);
  });
});
