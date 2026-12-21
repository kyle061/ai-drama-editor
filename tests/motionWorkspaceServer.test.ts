import { describe, expect, test, vi } from "vitest";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";

describe("desktop MotionWorkspaceService", () => {
  test("refreshes only missing or stale translations in the requested languages", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-refresh-captions-"));
    let rejectSpanish = true;
    const chat = vi.fn(async (_task: string, _system: string, input: string) => {
      const { translation, rows } = JSON.parse(input);
      expect(rows).toEqual([{ index: 0, text: "原文已校对", polish: false, translate: true }]);
      if (translation === "es-ES" && rejectSpanish) return '{"rows":[]}';
      return JSON.stringify({ rows: [{ index: 0, translation: translation === "en-US" ? "Proofread" : "Revisado" }] });
    });
    try {
      const service = new MotionWorkspaceService(tmp, undefined, { aiGateway: {
        chat,
        textTaskStatus: () => ({ ready: true }),
        speechTaskStatus: () => ({ ready: false }),
        transcribe: async () => { throw new Error("Unexpected speech recognition"); },
      } });
      const original = await service.writeTimeline({
        title: "字幕校对", durationSec: 4, captionDisplayLanguage: "en-US",
        subtitleTrack: [
          { id: "corrected", start: 0, end: 1, text: "原文已校对", translations: {
            "en-US": { text: "Old translation", stale: true },
            "ja-JP": { text: "古い訳", stale: true },
          } },
          { id: "manual", start: 2, end: 3, text: "继续剪辑", translations: {
            "en-US": { text: "Manually edited" }, "es-ES": { text: "Continuar" },
          } },
        ],
      });
      const { activeProjectId: projectId } = await service.listProjects();
      const target = { projectId, timelineTag: original.tag };
      const options = { mode: "translate", translations: ["en-US", "es-ES"] } as const;
      const refresh = (timelineTag: string) => service.generateCaptions({ ...target, timelineTag }, {
        ...options, translations: [...options.translations],
      });
      await expect(refresh(original.tag)).rejects.toThrow("字幕批次不完整");
      expect((await service.readTimeline()).tag).toBe(original.tag);
      rejectSpanish = false;
      const updated = await refresh(original.tag);
      expect(updated.translations).toBe(2);
      expect(updated.timeline.subtitleTrack).toEqual([
        { ...original.timeline.subtitleTrack[0], translations: {
          "en-US": { text: "Proofread" }, "es-ES": { text: "Revisado" }, "ja-JP": { text: "古い訳", stale: true },
        } },
        original.timeline.subtitleTrack[1],
      ]);
      const saved = await service.readTimeline();
      expect(await refresh(saved.tag)).toMatchObject({ changed: false, translations: 0 });
      expect(chat).toHaveBeenCalledTimes(4);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  test("concurrent first reads share the workspace initialization writes", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-startup-"));
    const service = new MotionWorkspaceService(tmp, undefined);
    const rename = fsp.rename;
    const destinations = new Map<string, number>();
    const writes = vi.spyOn(fsp, "rename").mockImplementation(async (source, dest) => {
      const file = String(dest);
      if (file.startsWith(service.baseDir + path.sep)) {
        destinations.set(file, (destinations.get(file) ?? 0) + 1);
        // Keep initialization in flight while the other requests check the empty workspace.
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return rename(source, dest);
    });
    try {
      const [projects, timeline, snapshots] = await Promise.all([
        service.listProjects(),
        service.readTimeline(),
        service.listSnapshots(),
      ]);
      expect(projects.projects).toHaveLength(1);
      expect(projects.projects[0]).toMatchObject({ id: projects.activeProjectId, title: timeline.timeline.title });
      expect(snapshots).toEqual([]);
      expect(destinations.size).toBe(3);
      expect([...destinations.values()]).toEqual([1, 1, 1]);
    } finally {
      writes.mockRestore();
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  test("preview and render share one BGM write and can retry after a failed write", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-bgm-write-"));
    const service = new MotionWorkspaceService(tmp, undefined);
    const writes = vi.spyOn(fsp, "rename");
    try {
      await service.ensureInitialized();
      writes.mockClear();
      const [preview, render] = await Promise.all([
        service.ensureBgm("warm-story", 4),
        service.resolveLocalAssetFile("/__motion/bgm/warm-story?duration=4"),
      ]);
      expect(render).toBe(preview);
      expect(writes).toHaveBeenCalledTimes(1);
      expect((await fsp.readFile(preview)).toString("ascii", 0, 4)).toBe("RIFF");

      writes.mockRejectedValueOnce(new Error("rename failed"));
      await expect(service.ensureBgm("warm-story", 5)).rejects.toThrow("rename failed");
      const retry = await service.ensureBgm("warm-story", 5);
      expect(retry).not.toBe(preview);
      expect((await fsp.stat(retry)).size).toBeGreaterThan(44);
    } finally {
      writes.mockRestore();
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  test("saves a talking-head edit once and keeps authored captions, motion, and aspect", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-talking-head-"));
    try {
      const service = new MotionWorkspaceService(tmp, undefined);
      const initial = await service.writeTimeline({
        title: "现有讲稿", width: 1280, height: 720, fps: 24, durationSec: 7,
        mediaTrack: [{ id: "still", type: "image", src: "/__motion/media/still.png", start: 0, end: 7 }],
        subtitleTrack: [{ id: "manual", text: "已校对记录", start: 3, end: 4 }],
        motionTrack: [{ id: "authored", component: "TitleHook", start: 5, end: 7, props: { title: "原有片尾" } }],
      });
      const { activeProjectId: projectId } = await service.listProjects();
      const version = async () => ({ projectId, timelineTag: (await service.readTimeline()).tag });
      const original = await version();
      const applied = await service.createTalkingHead(original);
      expect(applied).toMatchObject({ asrUsed: false, changed: true, captions: 0, effects: 1 });
      expect(applied.timeline).toMatchObject({ width: 1280, height: 720, durationSec: 7, subtitleTrack: initial.timeline.subtitleTrack });
      expect(applied.timeline.motionTrack[1]).toEqual(initial.timeline.motionTrack[0]);
      await expect(service.createTalkingHead(original)).rejects.toThrow("已更新");
      await expect(service.readVisualRenderTimeline(original)).rejects.toThrow("已更新");
      const after = await version();
      expect(applied.exportTarget).toEqual(after);
      expect(await service.readVisualRenderTimeline(applied.exportTarget)).toEqual(applied.timeline);
      const versions = await service.listSnapshots();
      expect(await service.createTalkingHead(after)).toMatchObject({ changed: false, exportTarget: after });
      expect(await version()).toEqual(after);
      expect(await service.listSnapshots()).toEqual(versions);
      await service.writeTimeline({ ...applied.timeline, lockedTracks: { subtitle: true } });
      await expect(service.createTalkingHead(await version())).rejects.toThrow("解锁");
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  test("seeds timeline, saves snapshots, restores rollback, synthesizes SFX, and builds SRT storyboard", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "desktop-motion-"));
    const seed = path.resolve("public/workspace/timeline.json");
    const svc = new MotionWorkspaceService(tmp, seed);

    const initial = await svc.readTimeline();
    expect(initial.timeline.motionTrack.length).toBeGreaterThan(0);

    // Write modified timeline -> should create pre-edit snapshot
    const modified = { ...initial.timeline, title: "桌面版已修改工程" };
    await svc.writeTimeline(modified, "修改标题测试");
    const snaps = await svc.listSnapshots();
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    expect(snaps[0].reason).toBe("修改标题测试");

    // Restore snapshot
    const restored = await svc.restoreSnapshot(snaps[0].id);
    expect(restored.timeline.title).toBe(initial.timeline.title);

    // Ensure SFX WAV synthesized on disk
    const wavPath = await svc.ensureSfx("whoosh");
    const wav = await fsp.readFile(wavPath);
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");

    // Build storyboard from SRT directly in desktop server
    const srt = [
      "1",
      "00:00:00,000 --> 00:00:03,200",
      "告别手拖时间线，开启桌面 AI 剪辑。",
      "",
      "2",
      "00:00:03,500 --> 00:00:07,000",
      "出片速度提升 10 倍，自动混音对齐。",
    ].join("\n");
    const built = await svc.buildFromSrt(srt, "SRT 桌面测试");
    expect(built.timeline.title).toBe("SRT 桌面测试");
    expect(built.timeline.motionTrack.length).toBeGreaterThanOrEqual(2);
    expect(built.timeline.motionTrack[0].component).toBe("TitleHook");

    await fsp.rm(tmp, { recursive: true, force: true });
  });

  test("compares saved versions without writing and checks both sides before restore", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-versions-"));
    try {
      const svc = new MotionWorkspaceService(tmp, path.resolve("public/workspace/timeline.json"));
      const original = await svc.readTimeline();
      const projectId = (await svc.listProjects()).activeProjectId;
      const snapshot = await svc.createCheckpoint("口播初版", { projectId, timelineTag: original.tag });
      expect((await svc.readTimeline()).tag).toBe(original.tag);
      expect(snapshot.projectId).toBe(projectId);

      await svc.writeTimeline({ ...original.timeline, title: "第二版" });
      const compared = await svc.compareSnapshot(snapshot.id);
      expect(compared.saved.title).toBe(original.timeline.title);
      expect(compared.current.title).toBe("第二版");
      expect((await svc.readTimeline()).tag).toBe(compared.restore.timelineTag);

      await svc.writeTimeline({ ...original.timeline, title: "第三版" });
      await expect(svc.restoreSnapshot(snapshot.id, compared.restore)).rejects.toThrow("已更新");
      const reread = await svc.compareSnapshot(snapshot.id);
      const recordPath = path.join(svc.historyDir, snapshot.id + ".json");
      const stored: unknown = JSON.parse(await fsp.readFile(recordPath, "utf8"));
      await fsp.writeFile(recordPath, JSON.stringify(stored));
      await expect(svc.restoreSnapshot(snapshot.id, reread.restore)).rejects.toThrow("已更新");
      expect((await svc.readTimeline()).timeline.title).toBe("第三版");

      const latest = await svc.compareSnapshot(snapshot.id);
      const second = await svc.createProject("独立工程");
      expect((await svc.listSnapshots()).map((record) => record.id)).not.toContain(snapshot.id);
      await expect(svc.compareSnapshot(snapshot.id)).rejects.toThrow("另一个工程");
      await expect(svc.restoreSnapshot(snapshot.id, latest.restore)).rejects.toThrow("已切换");
      await expect(svc.createCheckpoint("错误工程", latest.restore)).rejects.toThrow("已更新");
      expect((await svc.readTimeline()).timeline.title).toBe(second.project.title);

      await svc.switchProject(projectId);
      const toRestore = await svc.compareSnapshot(snapshot.id);
      const restored = await svc.restoreSnapshot(snapshot.id, toRestore.restore);
      expect(restored.timeline.title).toBe(original.timeline.title);
      const backup = (await svc.listSnapshots()).find((item) => item.reason === "恢复「口播初版」前的版本");
      expect(backup).toBeDefined();
      expect((await svc.compareSnapshot(backup!.id)).saved.title).toBe("第三版");

      const legacy = "v_legacy";
      await fsp.writeFile(path.join(svc.historyDir, legacy + ".json"), JSON.stringify({
        id: legacy, createdAt: "2026-11-17T12:00:00Z", reason: "旧工作区", clipCount: 1, timeline: original.timeline,
      }));
      expect((await svc.compareSnapshot(legacy)).snapshot.projectId).toBeUndefined();
      await fsp.writeFile(path.join(svc.historyDir, "v_invalid.json"), "invalid");
      expect((await svc.listSnapshots()).map((item) => item.id)).toContain(legacy);
      expect((await svc.listSnapshots()).map((item) => item.id)).not.toContain("v_invalid");
      await expect(svc.compareSnapshot("v_invalid")).rejects.toThrow("无法读取");
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });
});
