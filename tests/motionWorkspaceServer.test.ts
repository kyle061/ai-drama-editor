import { describe, expect, test } from "vitest";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";

describe("desktop MotionWorkspaceService", () => {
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
