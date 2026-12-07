import { describe, expect, test, vi } from "vitest";
import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";
import { TimelineSchema } from "../src/motion/schema";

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

  test("director chat previews gateway subtitle splits without writing before confirmation", async () => {
    const tmp = await fsp.mkdtemp(
      path.join(os.tmpdir(), "director-subtitles-"),
    );
    const originalCue = {
      id: "sub_ai_1",
      start: 0,
      end: 5,
      text: "原口播文案",
    };
    const otherCue = { id: "sub_ai_3", start: 5, end: 13.8, text: "后续字幕" };
    const newCue = {
      id: "sub_ai_2",
      start: 2,
      end: 5,
      text: "修正后的精准口播文案",
      highlightWords: [],
    };
    const batch = {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "director",
      reason: "原字幕覆盖第 0–5 秒，在第 2 秒拆分，仅替换后半段文案。",
      ops: [
        {
          op: "update",
          track: "subtitleTrack",
          id: originalCue.id,
          patch: { end: 2 },
        },
        { op: "add", track: "subtitleTrack", value: newCue },
      ],
    };
    const summary =
      "将第 2–5 秒的字幕改为「修正后的精准口播文案」，保留第 0–2 秒的原字幕。";
    const chat = vi.fn(async (_task: string, _system: string) =>
      JSON.stringify({ summary, batch }),
    );
    const seed = path.join(tmp, "seed.json");
    const svc = new MotionWorkspaceService(tmp, seed, {
      aiGateway: {
        textTaskStatus: () => ({ ready: true }),
        speechTaskStatus: () => ({ ready: false }),
        chat,
        transcribe: async () => {
          throw new Error("Unexpected ASR request");
        },
      },
    });
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      void svc
        .handleHttp(req, res, url, json, async () => {
          throw new Error("Unexpected file response");
        })
        .then((handled) => {
          if (!handled) {
            res.statusCode = 404;
            res.end();
          }
        })
        .catch((error: unknown) => {
          res.statusCode = 500;
          res.end(String(error));
        });
    });

    try {
      await fsp.writeFile(
        seed,
        JSON.stringify(
          TimelineSchema.parse({
            title: "字幕剪辑回归",
            durationSec: 13.8,
            subtitleTrack: [originalCue, otherCue],
          }),
        ),
      );
      await svc.ensureInitialized();
      const originalFile = await fsp.readFile(svc.timelinePath);
      const listening = once(server, "listening");
      server.listen(0, "127.0.0.1");
      await listening;
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing HTTP port");
      const post = (route: string, data: unknown) =>
        fetch(`http://127.0.0.1:${address.port}/__motion/${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
      const roughCut = "去除全部语气词和长停顿，并磁力无缝衔接";
      const emptySource = await post("director-chat", { prompt: roughCut });
      expect(emptySource.status).toBe(422);
      expect(await emptySource.json()).toEqual({
        ok: false, inputRequired: true, error: "请先把有声口播视频或人声音频加入时间线。",
      });
      const clip = { id: "speaker", type: "video", src: "/__motion/media/speaker.mp4", start: 0, end: 5 };
      const emptyCaptions = await post("director-chat", {
        prompt: roughCut,
        timeline: { ...(await svc.readTimeline()).timeline, mediaTrack: [clip], subtitleTrack: [] },
      });
      expect(emptyCaptions.status).toBe(422);
      expect(await emptyCaptions.json()).toMatchObject({
        inputRequired: true, error: "请先生成或导入口播字幕，再去除语气词和长停顿。",
      });
      expect(chat).not.toHaveBeenCalled();
      expect(await fsp.readFile(svc.timelinePath)).toEqual(originalFile);
      const prompt = {
        prompt: summary,
        scope: "range",
        rangeStart: 2,
        rangeEnd: 5,
      };

      const response = await post("director-chat", prompt);
      expect(response.status).toBe(200);
      const planned = await response.json();
      const approvedTrack = [{ ...originalCue, end: 2 }, newCue, otherCue];
      expect(planned).toMatchObject({
        ok: true,
        source: "model-gateway",
        summary,
        batch: {
          ...batch,
          ops: [
            { op: "patchSubtitle", id: originalCue.id, end: 2 },
            { op: "addSubtitle", cue: newCue },
          ],
        },
        preview: {
          ok: true,
          currentRevision: 1,
          durationBeforeSec: 13.8,
          durationAfterSec: 13.8,
          nextTimeline: { subtitleTrack: approvedTrack },
        },
      });
      expect(chat).toHaveBeenCalledTimes(1);
      const system = chat.mock.calls[0][1];
      expect(system).toContain('"op":"patchSubtitle"');
      expect(system).toContain('"op":"addSubtitle","cue":');

      // Compatibility applies only to known gateway output. Public MEP and
      // unexpected gateway mutations remain subject to the canonical schema.
      const direct = await post("mep/preview", batch);
      expect(await direct.json()).toMatchObject({ ok: false });
      const invalidOps = [
        { ...batch.ops[0], track: "motionTrack" },
        { ...batch.ops[0], patch: { end: 2, unexpected: true } },
      ];
      for (const invalidOp of invalidOps) {
        chat.mockResolvedValueOnce(
          JSON.stringify({
            summary,
            batch: { ...batch, ops: [invalidOp, batch.ops[1]] },
          }),
        );
        const rejected = await post("director-chat", prompt);
        expect(rejected.status).toBe(502);
        expect(await rejected.json()).toMatchObject({
          ok: false,
          retryable: true,
        });
      }
      expect(chat).toHaveBeenCalledTimes(3);
      expect(await fsp.readFile(svc.timelinePath)).toEqual(originalFile);
      expect((await svc.getMepContext()).revision).toBe(1);

      const applied = await post("mep/apply", planned.batch);
      expect(applied.status).toBe(200);
      expect(await applied.json()).toMatchObject({ ok: true, revision: 2 });
      expect((await svc.readTimeline()).timeline.subtitleTrack).toEqual(
        approvedTrack,
      );
      expect((await svc.getMepContext()).revision).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });
});
