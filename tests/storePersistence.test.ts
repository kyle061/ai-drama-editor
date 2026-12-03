import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Store } from "../src/server/store";

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve: () => resolve() };
}

it("waits for queued project writes before exposing terminal status to disk-based consumers", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "auto-store-barrier-"),
  );
  const store = new Store(directory);
  await store.init();
  const p = await store.create("Explicit persistence fixture", "edit", "16:9");
  p.jobs.push({
    id: "explicit-export-receipt",
    kind: "export",
    state: "running",
    phase: "explicit receipt fixture; no render claimed",
    progress: null,
    createdAt: "2026-11-19",
    updatedAt: "2026-11-19",
  });
  await store.save(p);
  const file = path.join(p.directory, "project.json");
  const gate = deferred(),
    entered = deferred();
  const rename = fs.rename.bind(fs);
  const intercept = vi
    .spyOn(fs, "rename")
    .mockImplementation(async (from, to) => {
      if (to.toString() === file) {
        entered.resolve();
        await gate.promise;
      }
      await rename(from, to);
    });
  const writes: Promise<void>[] = [];
  try {
    p.jobs[0].state = "completed";
    writes.push(store.save(p));
    p.name = "Final queued snapshot";
    writes.push(store.save(p));
    await entered.promise;
    let settled = false;
    const barrier = store.flush(p.id).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(JSON.parse(await fs.readFile(file, "utf8")).jobs[0].state).toBe(
      "running",
    );
    gate.resolve();
    await barrier;
    const durable = JSON.parse(await fs.readFile(file, "utf8"));
    expect(durable.jobs[0].state).toBe("completed");
    expect(durable.name).toBe("Final queued snapshot");
  } finally {
    gate.resolve();
    await Promise.allSettled(writes);
    intercept.mockRestore();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
