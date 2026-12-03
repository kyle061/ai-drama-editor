import { describe, expect, test } from "vitest";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";

describe("desktop MotionWorkspaceService", () => {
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
});
