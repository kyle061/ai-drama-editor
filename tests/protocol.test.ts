import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import cases from "../packages/edl/fixtures/cases.json";
import {
  deserializeEdl,
  serializeEdl,
  validateEdl,
  frameToTicks,
  TICKS_PER_SECOND,
} from "@auto-studio/edl";
import {
  migrateEdl,
  restoreEdlContent,
  toProtocolEdl,
} from "../src/core/protocol.js";
import { toEdl } from "../src/core/edl.js";
import { Store } from "../src/server/store.js";
import { Engine, newClip } from "../src/server/engine.js";
import { ModelGateway } from "../src/server/ai.js";
import { OperationService } from "../src/server/operations.js";
let root: string, store: Store, engine: Engine, operations: OperationService;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "auto-studio-protocol-"));
  store = new Store(root);
  await store.init();
  engine = new Engine(store, new ModelGateway(store));
  operations = new OperationService(store, engine);
});
afterEach(async () => {
  await operations.dispose();
  engine.shutdown();
  await fs.rm(root, { recursive: true, force: true });
});
describe("shared EDL protocol", () => {
  for (const item of cases)
    it(item.name, () => {
      if (item.valid) {
        const edl = validateEdl(item.document);
        expect(deserializeEdl(serializeEdl(edl))).toEqual(edl);
      } else expect(() => validateEdl(item.document)).toThrow();
    });
  it("maps NTSC frames and audio samples into integer ticks without accumulated frame drift", () => {
    expect(frameToTicks(30000, 30000, 1001)).toBe(1001 * TICKS_PER_SECOND);
    expect(TICKS_PER_SECOND / 48000).toBe(735);
    expect(TICKS_PER_SECOND / 44100).toBe(800);
    expect(() => frameToTicks(Number.MAX_SAFE_INTEGER, 1, 1)).toThrow();
  });
  it("exports a project, migrates old @1, restores through preview confirmation and undo", async () => {
    let p = await store.create("EDL restore", "edit", "16:9");
    p.assets.push({
      id: "asset",
      kind: "video",
      path: path.join(root, "fixture.mp4"),
      name: "fixture.mp4",
      durationMs: 4000,
      hasAudio: true,
      status: "ready",
      origin: "import",
      analysisStatus: "none",
    });
    p.clips.push({
      ...newClip(p, p.assets[0]),
      id: "clip",
      sourceInMs: 1000 / 30,
      shotId: "shot-1",
    });
    await store.save(p);
    const saved = toProtocolEdl(p);
    expect(saved.tracks[0].clips[0].shotId).toBe("shot-1");
    expect(saved.assets[0]).not.toHaveProperty("path");
    expect(migrateEdl(toEdl(p)).tracks).toEqual(saved.tracks);
    let preview = await operations.prepare(p, "edit", {
      commands: [{ type: "trim", clipId: "clip", sourceOutMs: 2000 }],
      label: "trim",
    });
    p = await operations.confirm(p, preview.id);
    const current = p.clips[0].sourceOutMs;
    preview = await operations.prepare(p, "restore-edl", {
      edl: JSON.parse(serializeEdl(saved)),
    });
    expect(p.clips[0].sourceOutMs).toBe(current);
    expect(preview.after.clips[0].sourceOutMs).toBe(4000);
    p = await operations.confirm(p, preview.id);
    expect(p.clips[0].sourceOutMs).toBe(4000);
    expect(p.clips[0].shotId).toBe("shot-1");
    const undo = await operations.prepare(p, "undo", {});
    p = await operations.confirm(p, undo.id);
    expect(p.clips[0].sourceOutMs).toBe(current);
  });
  it("refuses missing registry assets and unsupported lanes without changing the project", async () => {
    const p = await store.create("capabilities", "edit", "16:9"),
      before = structuredClone(p);
    const edl = validateEdl(cases[0].document);
    edl.project.id = p.id;
    expect(() => restoreEdlContent(p, edl)).toThrow(/素材/);
    const multi = validateEdl(
      cases.find((c) => c.name === "multiple-tracks")!.document,
    );
    multi.project.id = p.id;
    expect(() => restoreEdlContent(p, multi)).toThrow(/轨道/);
    expect(p).toEqual(before);
  });
});
