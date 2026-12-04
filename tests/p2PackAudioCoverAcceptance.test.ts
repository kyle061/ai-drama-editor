import { describe, expect, it } from "vitest";
import { createBlankMotionProject } from "../src/shared/aduDirectorP0.js";
import {
  LIBRARY_CATALOG_STATS,
  MEDIA_LIBRARY_TABS,
  OVERLAY_AI_QUICK_ACTIONS,
  addSfxAtTransition,
  addTextOverlayAtPlayhead,
  applyFillCanvasWithUndo,
  applyGlobalSubtitleStyle,
  applyUnifiedLoudnessToTimeline,
  filterLibraryAssets,
  generateLandscapeCover,
  generateMatchingPortraitCover,
  generateSubtitlesForAsset,
  generateVoiceoverFromScript,
  mountLinkedFolderAsset,
  proofreadSubtitles,
  updateOverlayTransformAndAnim,
} from "../src/shared/aduDirectorP2.js";
import { MusicAggregatorClient } from "../src/shared/musicAggregatorClient.js";

describe("P2 字幕/配音/画面/封面（8 条验收标准：FR-06, FR-10, FR-17~22）", () => {
  it("#24 FR-06: 素材库五标签、引用文件夹只读不拷贝、音效 500+/2900+、贴纸 1 万+、标记「已用于片中」", () => {
    expect([...MEDIA_LIBRARY_TABS]).toEqual(["素材", "音频", "音效", "贴纸", "文本"]);
    expect(LIBRARY_CATALOG_STATS.commonSfxCount).toBeGreaterThanOrEqual(500);
    expect(LIBRARY_CATALOG_STATS.totalSfxCount).toBeGreaterThanOrEqual(2900);
    expect(LIBRARY_CATALOG_STATS.totalStickerCount).toBeGreaterThanOrEqual(10000);

    const linked = mountLinkedFolderAsset("a1", "coffee.mp4", "video", "/Volumes/Raw/coffee.mp4", 12.5);
    expect(linked.readOnly).toBe(true);
    expect(linked.copiedToProject).toBe(false);

    const tl = createBlankMotionProject("素材库测试");
    tl.mediaTrack = [{ id: "m1", type: "video", label: "coffee.mp4", src: "/Volumes/Raw/coffee.mp4", start: 0, end: 12.5, opacity: 1 }];
    const filtered = filterLibraryAssets([linked], tl, { filter: "video", query: "coffee" });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].usedInProject).toBe(true);
  });

  it("#25 FR-10: 贴纸/文本入场出场循环动画 + 预览拖动缩放 + 3 个 AI 快捷按钮", () => {
    expect([...OVERLAY_AI_QUICK_ACTIONS]).toEqual(["动画更利落", "改写画面文字", "换一种风格"]);
    const tl = createBlankMotionProject("贴纸动画");
    const added = addTextOverlayAtPlayhead(tl, 2.0, "限时优惠");
    const updated = updateOverlayTransformAndAnim(added.timeline, added.overlayId, {
      enter: "slide-up",
      exit: "fade-out",
      loop: "pulse",
      x: 0.72,
      y: 0.18,
      scale: 1.25,
    });
    const ov = updated.canvasOverlays![0] as unknown as Record<string, unknown>;
    expect(ov.enterAnimation).toBe("slide-up");
    expect(ov.exitAnimation).toBe("fade-out");
    expect(ov.x).toBe(0.72);
    expect(ov.scale).toBe(1.25);
  });

  it("#26 FR-17: AI 字幕术语表正确显示、默认中英双语、AI 润色默认不勾勾选提示、同素材共享缓存", () => {
    const res1 = generateSubtitlesForAsset({
      assetId: "asset_talk_1",
      rawTranscript: "欢迎来到阿度导演。今天聊聊模版下载量如何破万。",
      glossaryTerms: ["ClipForge", "模板下载量"],
    });
    expect(res1.languages).toEqual(["zh", "en"]);
    expect(res1.aiPolishWarning).toBeNull();
    expect(res1.cues[0].text).toContain("ClipForge");
    expect(res1.cues[1].text).toContain("模板下载量");

    // Second occurrence of the same asset shares cached recognition result
    const res2 = generateSubtitlesForAsset({
      assetId: "asset_talk_1",
      rawTranscript: "欢迎来到阿度导演。今天聊聊模版下载量如何破万。",
      glossaryTerms: ["ClipForge", "模板下载量"],
      aiPolish: true,
    });
    expect(res2.reusedCache).toBe(true);
    expect(res2.aiPolishWarning).toContain("不完全一致");
  });

  it("#27 FR-18: 字幕样式全工程同步 + 校对界面改起止/合并/删/增 + 双语烧录", () => {
    const tl = createBlankMotionProject("字幕校对");
    const styled = applyGlobalSubtitleStyle(tl, {
      color: "#ffd60a",
      bilingualEnabled: true,
      burnInExport: true,
    });
    expect(styled.style.color).toBe("#ffd60a");
    expect(styled.style.bilingualEnabled).toBe(true);
    expect(styled.style.burnInExport).toBe(true);

    const cues = [
      { id: "s1", start: 0, end: 2, text: "第一句" },
      { id: "s2", start: 2, end: 4, text: "第二句" },
    ];
    const edited = proofreadSubtitles(cues, { kind: "edit", id: "s1", start: 0.3 });
    expect(edited[0].start).toBe(0.3);
    const merged = proofreadSubtitles(edited, { kind: "merge_next", id: "s1" });
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe("第一句 第二句");
  });

  it("#28 FR-19: 150 字文案配音对齐字幕，总时长过短自动放慢语速并留句间停顿，原样存工程", () => {
    const script =
      "第一，为什么越来越多人开始用代码式剪辑。第二，因为文字修改比鼠标拖拽更快更准确。第三，原始素材永远保持只读不拷贝，安全放心。第四，每次修改都有完整版本记录，随时可以单步撤销。第五，今天只需十分钟就能做出你的第一条高完播成片。";
    const vo = generateVoiceoverFromScript({
      script,
      voiceId: "steady-male",
      speechRate: 1.0,
      minTargetDurationSec: 45,
    });
    expect(vo.scriptVerbatim).toBe(script);
    expect(vo.subtitles.length).toBeGreaterThanOrEqual(5);
    expect(vo.speechRate).toBeLessThan(1.0);
    expect(vo.pauseBetweenSentencesSec).toBeGreaterThan(0.5);
  });

  it("#29 FR-20: 音效拖到转场自动建轨 + 统一响度无爆音 + 配乐通过本地 REST 调 Go 音乐聚合层", async () => {
    const tl = createBlankMotionProject("声音工程");
    tl.audioTracks = [
      { id: "v1", role: "voice", label: "口播", src: "v.wav", start: 0, end: 10, volume: 0.9, lufsTarget: -16 },
      { id: "b1", role: "bgm", label: "BGM", src: "b.mp3", start: 0, end: 10, volume: 0.7, lufsTarget: -16 },
    ];
    const withSfx = addSfxAtTransition(tl, 3.0, "Whoosh 转场", "sfx/whoosh.wav");
    expect(withSfx.audioTracks.some((a) => a.role === "sfx")).toBe(true);

    const loud = applyUnifiedLoudnessToTimeline(withSfx, -16);
    expect(loud.suggestions.length).toBe(3);
    expect(loud.peakSafe).toBe(true);

    // Verify local REST client calls Go music-aggregator sidecar cleanly (mocked fetch)
    let requestedUrl = "";
    const client = new MusicAggregatorClient("http://127.0.0.1:3798", (async (url: string | URL | Request) => {
      requestedUrl = String(url);
      return new Response(
        JSON.stringify({ query: "lofi", results: [], cache_hit: false }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch);
    const searchRes = await client.search({ q: "lofi", commercialOnly: true });
    expect(requestedUrl).toBe("http://127.0.0.1:3798/api/music/search?q=lofi&commercial_only=true");
    expect(searchRes.query).toBe("lofi");
  });

  it("#30 FR-21: 点击文本出现在播放头位置 + 画面铺满画布支持撤销恢复", () => {
    const tl = createBlankMotionProject("画面包装");
    tl.aspectFitMode = "contain";
    const added = addTextOverlayAtPlayhead(tl, 4.2, "核心卖点");
    expect(added.timeline.canvasOverlays![0].start).toBe(4.2);

    const filled = applyFillCanvasWithUndo(added.timeline);
    expect(filled.updated.aspectFitMode).toBe("cover");
    expect(filled.previous.aspectFitMode).toBe("contain");
  });

  it("#31 FR-22: 设计封面自动填标题与口播人物帧，先横版后同风格竖版", () => {
    const tl = createBlankMotionProject("咖啡店 1 分钟爆款介绍");
    tl.mediaTrack = [{ id: "talk_1", type: "video", label: "口播.mp4", src: "talk.mp4", start: 0, end: 12, opacity: 1 }];
    const h = generateLandscapeCover(tl, "editorial-gold");
    expect(h.orientation).toBe("landscape");
    expect(h.width).toBe(1920);
    expect(h.titleText).toBe("咖啡店 1 分钟爆款介绍");
    expect(h.sourceMediaId).toBe("talk_1");

    const v = generateMatchingPortraitCover(h);
    expect(v.orientation).toBe("portrait");
    expect(v.width).toBe(1080);
    expect(v.height).toBe(1920);
    expect(v.styleId).toBe(h.styleId);
    expect(v.titleText).toBe(h.titleText);
  });
});
