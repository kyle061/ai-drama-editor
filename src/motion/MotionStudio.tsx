import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Code2,
  Columns2,
  Download,
  Film,
  Layers,
  Pause,
  Play,
  Plus,
  Quote,
  RefreshCw,
  Save,
  SkipBack,
  SkipForward,
  Sparkles,
  TrendingUp,
  Type,
  Upload,
  FileText,
  Volume2,
  VolumeX,
  FolderOpen,
} from "lucide-react";
import { MotionAudioEngine } from "./audioEngine";
import { getDesktopBridge, type RenderProgressPayload } from "./desktopBridge";
import {
  MIN_CLIP_DURATION_SEC,
  autoAlignTimeline,
  defaultPropsFor,
  TimelineSchema,
  validateTimeline,
  type CanvasOverlay,
  type MediaClip,
  type MotionClip,
  type MotionComponentType,
  type MotionTheme,
  type MotionTimeline,
} from "./schema";
import {
  applyAiVideoPlan,
  buildAiVideoPlan,
  buildVideoAnalysisFromMeta,
  type AiEditPlan,
  type VideoAnalysisSummary,
} from "../shared/aiVideoPlanner";
import {
  BGM_LIBRARY,
  applyBgmToTimeline,
  recommendBgmForTimeline,
  type BgmPreset,
} from "../shared/bgmLibrary";
import { MotionStage } from "./components/MotionStage";
import { MotionInspector, type SnapshotEntry } from "./MotionInspector";
import { MotionTimelineBar } from "./MotionTimeline";
import { HomeHub } from "./panels/HomeHub";
import { SimpleDirectorBar } from "./SimpleDirectorBar";
import { MusicAggregatorPanel } from "./panels/MusicAggregatorPanel";
import {
  analyzeMediaFileWaveform,
  executeDirectNaturalCommand,
  type DetectedSilenceSpan,
} from "../shared/smartVideoEditor";
import {
  PLATFORM_EXPORT_PRESETS,
  type PlatformPresetId,
} from "../shared/aduDirectorP0";
import {
  generateLandscapeCover,
  generateMatchingPortraitCover,
  type CoverDesignSpec,
} from "../shared/aduDirectorP2";
import {
  evaluateExportWarnings,
  generateCompositionHtml,
} from "../shared/motionPrdCore";
import { Modal } from "../ui/Modal";
import { copyText } from "./clipboard";
import {
  analyzeTranscriptSegments,
  computeRoughCut,
} from "../shared/motionRoughCut";
import { packClipsSeamlessly } from "../shared/motionMagnetic";
import {
  closeGapInTimeline,
  computeTimelineDurationSec,
  deleteMediaClip,
  deleteMotionClip,
  duplicateMotionClip,
  moveClipWithLinkedSubtitles,
  moveMediaClip,
  moveMotionClip,
  packAllTracks,
  splitMediaClip,
  splitMotionClip,
  trimClipWithLinkedSubtitles,
  trimMediaClip,
  trimMotionClip,
  updateMotionClipInTimeline,
} from "./timelineActions";
import {
  AiActionOverlay,
  type AiVisualRun,
  type AiVisualStep,
} from "./AiActionOverlay";
import { CaptionsPanel } from "./panels/CaptionsPanel";
import {
  MediaLibraryPanel,
  type BatchImportError,
  type WorkspaceMediaAsset,
} from "./panels/MediaLibraryPanel";
import { TemplateGalleryPanel } from "./panels/TemplateGalleryPanel";
import { BatchWorkflowPanel, type BatchQueueJob } from "./panels/BatchWorkflowPanel";
import {
  applyMepBatch,
  undoSingleMepOp,
  type MepAuditReceipt,
  type MepBatchRequest,
  type MepPreviewResult,
} from "../shared/mepProtocol";
import {
  buildQcAutoFixMepBatch,
  runTimelineQc,
  type TimelineQcReport,
} from "../shared/motionQc";
import {
  MOTION_TEMPLATES,
  exportEdlFromTimeline,
  exportSrtFromTimeline,
  type MotionTemplatePreset,
} from "../shared/motionTemplates";
import { remapWordAnchors } from "../shared/wordAnchors";
import { snapTimelineCutsToBeats } from "../shared/beatDetector";
import { DEFAULT_CUSTOM_MOTION_CODE } from "../shared/customMotionLayer";
import "./motion-studio.css";

interface SavedProjectEntry {
  id: string;
  name: string;
  updatedAt: string;
  timeline: MotionTimeline;
}

interface WorkspacePreferences {
  defaultTheme: MotionTheme;
  defaultAccentColor: string;
  defaultFontFamily: "sf-pro" | "pingfang" | "serif" | "mono";
}

const PROJECTS_STORAGE_KEY = "ai-motion-studio:projects-v1";
const PREFS_STORAGE_KEY = "ai-motion-studio:prefs-v1";

const COMPONENT_CATALOG: Array<{
  type: MotionComponentType;
  name: string;
  desc: string;
  icon: typeof Type;
}> = [
  {
    type: "TitleHook",
    name: "爆款大字开场",
    desc: "冲击缩放、荧光笔扫光与微震入场",
    icon: Type,
  },
  {
    type: "KeyPointCard",
    name: "重点概念卡片",
    desc: "Apple Liquid Glass 毛玻璃结构化卡片",
    icon: Layers,
  },
  {
    type: "DataCounter",
    name: "数据动态增长",
    desc: "数字滚动递增 + 柱状进度条拉伸",
    icon: TrendingUp,
  },
  {
    type: "SplitCompare",
    name: "前后对比分屏",
    desc: "痛点 vs 方案双屏滑入对比",
    icon: Columns2,
  },
  {
    type: "HighlightQuote",
    name: "金句字幕高亮",
    desc: "逐字点亮、关键词放大与金句排版",
    icon: Quote,
  },
  {
    type: "PipOverlay",
    name: "实拍 / 录屏画中画",
    desc: "圆角阴影画中画 + ZoomFocus 局部聚焦",
    icon: Film,
  },
  {
    type: "TechFlowDiagram",
    name: "科技线条流程图",
    desc: "暗黑网格 + 电路流光连线 + 节点依次点亮",
    icon: Sparkles,
  },
];

const LOCAL_STORAGE_KEY = "ai_motion_studio_timeline_v1";

const formatClock = (sec: number) => {
  const mins = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 100);
  return `${String(mins).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(2, "0")}`;
};

export function MotionStudio() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialT = Number(params.get("t"));
  const headlessRender =
    params.get("render") === "1" || params.get("headless") === "1";

  const [timeline, setTimeline] = useState<MotionTimeline | null>(null);
  const [history, setHistory] = useState<MotionTimeline[]>([]);
  const [future, setFuture] = useState<MotionTimeline[]>([]);
  const [currentTime, setCurrentTime] = useState(
    Number.isFinite(initialT) && initialT >= 0 ? initialT : 0,
  );
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [leftTab, setLeftTab] = useState<
    "media" | "templates" | "components" | "transcript" | "music"
  >("media");
  const [mediaAssets, setMediaAssets] = useState<WorkspaceMediaAsset[]>([]);
  const [mediaImportErrors, setMediaImportErrors] = useState<BatchImportError[]>([]);
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [savedProjects, setSavedProjects] = useState<SavedProjectEntry[]>(() => {
    try {
      const raw = localStorage.getItem(PROJECTS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedProjectEntry[]) : [];
    } catch {
      return [];
    }
  });
  const [workspacePrefs, setWorkspacePrefs] = useState<WorkspacePreferences>(() => {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as WorkspacePreferences;
    } catch {
      // ignore
    }
    return {
      defaultTheme: "apple-pro-dark",
      defaultAccentColor: "#0a84ff",
      defaultFontFamily: "sf-pro",
    };
  });
  const [exportCounter, setExportCounter] = useState(1);
  const appliedProposalKeysRef = useRef<Set<string>>(new Set());
  const [revision, setRevision] = useState(1);
  const [mepReceipts, setMepReceipts] = useState<MepAuditReceipt[]>([]);
  const [previewBgmId, setPreviewBgmId] = useState("");
  const bgmPreviewRef = useRef<{ stop: () => void } | null>(null);
  const [onlineMusicQuery, setOnlineMusicQuery] = useState("electronic tech");
  const [onlineMusicLoading, setOnlineMusicLoading] = useState(false);
  const [onlineMusicError, setOnlineMusicError] = useState("");
  const [onlineTracks, setOnlineTracks] = useState<
    Array<{
      id: string;
      title: string;
      creator: string;
      license: string;
      source: string;
      durationSec: number;
      audioUrl: string;
    }>
  >([]);
  const [downloadingTrackId, setDownloadingTrackId] = useState("");
  const onlineAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const copiedCmdTimerRef = useRef<number | null>(null);
  const [excludedCueIds, setExcludedCueIds] = useState<string[]>([]);
  const [trimLongPauses, setTrimLongPauses] = useState(true);
  const [showAiEditModal, setShowAiEditModal] = useState(false);
  const [aiScriptInput, setAiScriptInput] = useState("");
  const [aiClipPrompt, setAiClipPrompt] = useState("");
  const [aiFeedback, setAiFeedback] = useState("");
  const [aiVisualRun, setAiVisualRun] = useState<AiVisualRun | null>(null);
  const [videoGoal, setVideoGoal] = useState("快节奏科技口播成片");
  const [videoAnalysis, setVideoAnalysis] =
    useState<VideoAnalysisSummary | null>(null);
  const [videoPlan, setVideoPlan] = useState<AiEditPlan | null>(null);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);
  const [exportResolution, setExportResolution] = useState<"720p" | "1080p" | "4k">("1080p");
  const [exportFormat, setExportFormat] = useState<
    "mp4" | "wav" | "gif" | "project"
  >("mp4");
  const [showHomeHub, setShowHomeHub] = useState(false);
  const [simpleMode, setSimpleMode] = useState(true);
  const [detectedSilences, setDetectedSilences] = useState<DetectedSilenceSpan[]>([]);
  const [lastDirectSummary, setLastDirectSummary] = useState<string | null>(null);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [mobileDraftStep, setMobileDraftStep] = useState(0);
  const [mobileIdea, setMobileIdea] = useState("");
  const [exportLufsTarget, setExportLufsTarget] = useState<number>(-16);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [deepQcReport, setDeepQcReport] = useState<TimelineQcReport | null>(null);
  const [deepQcBusy, setDeepQcBusy] = useState(false);
  const [beatsSec, setBeatsSec] = useState<number[]>([]);
  const [audioMeasureText, setAudioMeasureText] = useState("");
  const [diskProjects, setDiskProjects] = useState<
    Array<{ id: string; title: string; width: number; height: number; durationSec: number; updatedAt: string }>
  >([]);
  const [activeDiskProjectId, setActiveDiskProjectId] = useState<string>("");
  const aiTimersRef = useRef<number[]>([]);

  const stopAllBgmPreviews = useCallback(() => {
    bgmPreviewRef.current?.stop();
    bgmPreviewRef.current = null;
    if (onlineAudioRef.current) {
      onlineAudioRef.current.pause();
      onlineAudioRef.current.removeAttribute("src");
      onlineAudioRef.current.load();
      onlineAudioRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      aiTimersRef.current.forEach((t) => window.clearTimeout(t));
      stopAllBgmPreviews();
      if (previewAudioCtxRef.current) {
        void previewAudioCtxRef.current.close().catch(() => undefined);
        previewAudioCtxRef.current = null;
      }
      if (copiedCmdTimerRef.current !== null) {
        window.clearTimeout(copiedCmdTimerRef.current);
      }
      for (const url of objectUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current = [];
    },
    [stopAllBgmPreviews],
  );

  const handleTogglePreviewBgm = (preset: BgmPreset) => {
    stopAllBgmPreviews();
    if (previewBgmId === preset.id) {
      setPreviewBgmId("");
      return;
    }
    setPreviewBgmId(preset.id);
    // Reuse a single AudioContext across previews to stay well under browser limits
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    if (!previewAudioCtxRef.current || previewAudioCtxRef.current.state === "closed") {
      previewAudioCtxRef.current = new Ctx();
    }
    const ctx = previewAudioCtxRef.current;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const gain = ctx.createGain();
    gain.gain.value = 0.14;
    gain.connect(ctx.destination);
    const notes =
      preset.id === "tech-pulse"
        ? [220, 261.63, 329.63, 392]
        : preset.id === "cyber-drift"
          ? [196, 233.08, 293.66, 349.23]
          : [261.63, 329.63, 392, 493.88];
    let step = 0;
    let stopped = false;
    const playStep = () => {
      if (stopped || ctx.state === "closed") return;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = preset.id === "tech-pulse" || preset.id === "cyber-drift" ? "triangle" : "sine";
      osc.frequency.value = notes[step % notes.length];
      env.gain.setValueAtTime(0.001, ctx.currentTime);
      env.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.04);
      env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
      osc.connect(env);
      env.connect(gain);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
      };
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
      step++;
    };
    playStep();
    const interval = window.setInterval(playStep, Math.round((60 / preset.bpm) * 1000));
    const autoStop = window.setTimeout(() => {
      stopped = true;
      window.clearInterval(interval);
      gain.disconnect();
      setPreviewBgmId("");
    }, 6000);
    bgmPreviewRef.current = {
      stop: () => {
        stopped = true;
        window.clearInterval(interval);
        window.clearTimeout(autoStop);
        gain.disconnect();
      },
    };
  };

  const handleApplyBgmPreset = (preset: BgmPreset, withVisual = true) => {
    if (!timeline) return;
    if (!withVisual) {
      commitTimelineUpdater(
        (latest) =>
          applyBgmToTimeline(latest, preset, {
            startSec: 0,
            endSec: latest.durationSec,
          }),
        `配乐并自动裁剪：${preset.name}`,
      );
      return;
    }
    runAiVisualSequence(
      `AI 智能配乐 · ${preset.name}`,
      [
        {
          targetSelector: ".pro-lane.audio",
          badge: "1/2 匹配情绪与节拍",
          detail: `加载 ${preset.name} (${preset.bpm} BPM) 并启用侧链避让`,
          color: preset.accentColor,
        },
        {
          targetSelector: '[data-ai-target="timeline-pack"]',
          badge: "2/2 自动裁剪对齐时长",
          detail: `精准裁剪至 0.0s–${timeline.durationSec.toFixed(1)}s（含淡入淡出）`,
          color: "#30d158",
        },
      ],
      () =>
        commitTimelineUpdater(
          (latest) =>
            applyBgmToTimeline(latest, preset, {
              startSec: 0,
              endSec: latest.durationSec,
            }),
          `AI 配乐并自动裁剪：${preset.name}`,
        ),
    );
  };

  const handleImportLocalBgm = (file: File) => {
    if (!timeline) return;
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.push(url);
    commitTimelineUpdater((latest) => {
      const kept = latest.audioTracks.filter((a) => a.role !== "bgm");
      return {
        ...latest,
        audioTracks: [
          ...kept,
          {
            id: `bgm_local_${Date.now()}`,
            src: url,
            label: `BGM · ${file.name}`.slice(0, 60),
            role: "bgm",
            start: 0,
            end: latest.durationSec,
            volume: 0.25,
            lufsTarget: -16,
          },
        ],
      };
    }, `导入本地背景音乐 ${file.name}`);
  };

  const handleSearchOnlineMusic = async (customQuery?: string) => {
    const q = (customQuery ?? onlineMusicQuery).trim() || "electronic tech";
    setOnlineMusicQuery(q);
    setOnlineMusicLoading(true);
    setOnlineMusicError("");
    try {
      // Try desktop server proxy first; fallback to direct public Openverse CC0 API
      let res = await fetch(
        `/__motion/music-search?q=${encodeURIComponent(q)}&license=cc0,pdm`,
      );
      if (res.ok) {
        const data = await res.json();
        setOnlineTracks(Array.isArray(data.tracks) ? data.tracks : []);
        if (data.error) setOnlineMusicError(data.error);
      } else {
        res = await fetch(
          `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&license=cc0,pdm&category=music&page_size=10`,
        );
        if (!res.ok) throw new Error(`搜索接口返回 ${res.status}`);
        const raw = await res.json();
        const mapped = (raw.results || [])
          .filter((item: any) => typeof item?.url === "string" && item.url.startsWith("https://"))
          .map((item: any) => ({
            id: String(item.id),
            title: String(item.title || "CC0 Track").slice(0, 60),
            creator: String(item.creator || "Public Domain"),
            license: String(item.license || "cc0").toUpperCase(),
            source: String(item.provider || item.source || "openverse"),
            durationSec: item.duration
              ? Number((item.duration > 1000 ? item.duration / 1000 : item.duration).toFixed(1))
              : 0,
            audioUrl: String(item.url),
          }));
        setOnlineTracks(mapped);
      }
    } catch (err) {
      setOnlineMusicError(
        err instanceof Error ? err.message : "在线搜歌失败，可使用下方内置离线曲库",
      );
    } finally {
      setOnlineMusicLoading(false);
    }
  };

  const handlePreviewOnlineTrack = (trackId: string, audioUrl: string) => {
    stopAllBgmPreviews();
    if (previewBgmId === trackId) {
      setPreviewBgmId("");
      return;
    }
    setPreviewBgmId(trackId);
    const audio = new Audio(audioUrl);
    audio.volume = 0.45;
    audio.onended = () => setPreviewBgmId("");
    audio.onerror = () => setPreviewBgmId("");
    onlineAudioRef.current = audio;
    void audio.play().catch(() => setPreviewBgmId(""));
  };

  const handleApplyOnlineTrack = async (track: {
    id: string;
    title: string;
    license: string;
    audioUrl: string;
  }) => {
    if (!timelineRef.current) return;
    setDownloadingTrackId(track.id);
    try {
      let srcUrl = track.audioUrl;
      // Download into local desktop workspace if server endpoint is available
      try {
        const res = await fetch("/__motion/music-download", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audioUrl: track.audioUrl, title: track.title }),
        });
        if (res.ok) {
          const saved = await res.json();
          if (saved.url) srcUrl = saved.url;
        }
      } catch {
        // Fallback to direct HTTPS stream URL in browser preview mode
      }
      const durDisplay = (timelineRef.current?.durationSec ?? 12).toFixed(1);
      runAiVisualSequence(
        `加载免版权音乐 · ${track.title}`,
        [
          {
            targetSelector: ".pro-lane.audio",
            badge: `1/2 导入 ${track.license} 音频`,
            detail: `已缓存到本地工程并开启口播侧链避让`,
            color: "#0a84ff",
          },
          {
            targetSelector: '[data-ai-target="timeline-pack"]',
            badge: "2/2 自动裁剪对齐视频",
            detail: `精准裁剪至 0.0s–${durDisplay}s`,
            color: "#30d158",
          },
        ],
        () =>
          commitTimelineUpdater((latest) => {
            const kept = latest.audioTracks.filter((a) => a.role !== "bgm");
            return {
              ...latest,
              audioTracks: [
                ...kept,
                {
                  id: `bgm_cc0_${track.id.slice(0, 8)}`,
                  src: srcUrl,
                  label: `BGM [${track.license}] · ${track.title}`.slice(0, 60),
                  role: "bgm",
                  start: 0,
                  end: latest.durationSec,
                  volume: 0.25,
                  lufsTarget: -16,
                },
              ],
            };
          }, `应用免版权音乐 ${track.title}`),
      );
    } finally {
      setDownloadingTrackId("");
    }
  };

  const runAiVisualSequence = (
    title: string,
    steps: AiVisualStep[],
    onCommit?: () => void,
  ) => {
    aiTimersRef.current.forEach((t) => window.clearTimeout(t));
    aiTimersRef.current = [];
    const runId = Date.now();
    setShowAiEditModal(false);
    setAiVisualRun({ id: runId, title, steps, stepIndex: 0, done: false });

    const stepMs = 680;
    steps.forEach((_, idx) => {
      if (idx === 0) return;
      const timer = window.setTimeout(() => {
        setAiVisualRun((prev) =>
          prev && prev.id === runId ? { ...prev, stepIndex: idx } : prev,
        );
      }, idx * stepMs);
      aiTimersRef.current.push(timer);
    });

    const finishTimer = window.setTimeout(() => {
      onCommit?.();
      setAiVisualRun((prev) =>
        prev && prev.id === runId
          ? { ...prev, stepIndex: steps.length - 1, done: true }
          : prev,
      );
      const hideTimer = window.setTimeout(() => {
        setAiVisualRun((prev) => (prev && prev.id === runId ? null : prev));
      }, 1100);
      aiTimersRef.current.push(hideTimer);
    }, steps.length * stepMs);
    aiTimersRef.current.push(finishTimer);
  };
  const [selectedId, setSelectedId] = useState("");
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);
  const [syncStatus, setSyncStatus] = useState<
    "synced" | "saving" | "local-only"
  >("synced");
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [exportPlatform, setExportPlatform] = useState<PlatformPresetId>("douyin");
  const [coverHorizontal, setCoverHorizontal] = useState<CoverDesignSpec | null>(null);
  const [coverVertical, setCoverVertical] = useState<CoverDesignSpec | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] =
    useState<RenderProgressPayload | null>(null);
  const [renderOutputPath, setRenderOutputPath] = useState("");
  const [renderError, setRenderError] = useState("");

  const desktop = useMemo(() => getDesktopBridge(), []);
  const audioRef = useRef<MotionAudioEngine | null>(null);
  const prevTimeRef = useRef<number>(currentTime);
  const currentTimeRef = useRef<number>(currentTime);
  currentTimeRef.current = currentTime;
  const timelineRef = useRef<MotionTimeline | null>(timeline);
  timelineRef.current = timeline;
  const stageHostRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 320, h: 568 });
  const lastMtimeRef = useRef<number>(0);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ timeline: MotionTimeline; reason: string } | null>(null);
  const saveInFlightRef = useRef(false);

  // Expose deterministic single-frame setter & readiness flag for Electron/Playwright Offscreen Renderer
  useEffect(() => {
    window.__setMotionTime = (sec: number) => {
      setPlaying(false);
      setCurrentTime(Math.max(0, sec));
    };
    return () => {
      delete window.__setMotionTime;
      delete window.__motionReady;
    };
  }, []);

  useEffect(() => {
    window.__motionReady = Boolean(timeline);
  }, [timeline]);

  // Initialize Web Audio SFX & Track sync engine
  useEffect(() => {
    if (headlessRender) return;
    const engine = new MotionAudioEngine();
    audioRef.current = engine;
    void engine.preloadSfx(["whoosh", "pop", "ding", "tap", "swoosh"]);
    return () => {
      engine.dispose();
      audioRef.current = null;
    };
  }, [headlessRender]);

  // Trigger SFX & sync audio tracks during playback
  useEffect(() => {
    if (headlessRender || !timeline || !audioRef.current) return;
    const prev = prevTimeRef.current;
    prevTimeRef.current = currentTime;
    audioRef.current.syncTracks(
      timeline.audioTracks,
      currentTime,
      playing,
      rate,
      muted,
    );
    if (playing && currentTime > prev && currentTime - prev < 0.3) {
      for (const clip of timeline.motionTrack) {
        if (!clip.sfx?.name) continue;
        const triggerAt = Math.max(
          0,
          clip.start + (clip.sfx.offsetMs || 0) / 1000,
        );
        if (triggerAt >= prev && triggerAt < currentTime) {
          audioRef.current.playSfx(
            clip.sfx.name,
            clip.sfx.volume ?? 0.85,
            muted,
          );
        }
      }
    }
  }, [currentTime, playing, rate, muted, timeline, headlessRender]);

  // Listen to Electron render progress & native menu commands
  useEffect(() => {
    if (!desktop || headlessRender) return;
    const offProgress = desktop.onRenderProgress((p) => setRenderProgress(p));
    return () => {
      offProgress();
    };
  }, [desktop, headlessRender]);

  // Load timeline.json + snapshots
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch("/__motion/timeline");
        if (res.ok) {
          const payload = await res.json();
          const parsed = TimelineSchema.safeParse(payload.timeline ?? payload);
          if (parsed.success && active) {
            setTimeline(parsed.data);
            setSelectedId(parsed.data.motionTrack[0]?.id || "");
            lastMtimeRef.current = payload.mtimeMs || 0;
            setSyncStatus("synced");
            return;
          }
        }
      } catch {
        // Fallback to static workspace JSON or localStorage
      }
      try {
        const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (cached) {
          const parsed = TimelineSchema.safeParse(JSON.parse(cached));
          if (parsed.success && active) {
            setTimeline(parsed.data);
            setSelectedId(parsed.data.motionTrack[0]?.id || "");
            setSyncStatus("local-only");
            return;
          }
        }
      } catch {
        // ignore
      }
      const fallback = await fetch("/workspace/timeline.json");
      const raw = await fallback.json();
      const parsed = TimelineSchema.parse(raw);
      if (active) {
        setTimeline(parsed);
        setSelectedId(parsed.motionTrack[0]?.id || "");
        setSyncStatus("local-only");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const refreshSnapshots = async () => {
    try {
      const res = await fetch("/__motion/snapshots");
      if (res.ok) {
        const data = await res.json();
        setSnapshots(data.snapshots || []);
      }
    } catch {
      // ignore in static mode
    }
  };

  const refreshAuditReceipts = useCallback(async () => {
    try {
      const res = await fetch("/__motion/mep/audit");
      if (res.ok) {
        const data = await res.json();
        if (typeof data.revision === "number") setRevision(data.revision);
        if (Array.isArray(data.receipts)) setMepReceipts(data.receipts);
      }
    } catch {
      // offline/static mode keeps local audit state
    }
  }, []);

  useEffect(() => {
    if (!headlessRender) {
      void refreshSnapshots();
      void refreshAuditReceipts();
    }
  }, [headlessRender, refreshAuditReceipts]);

  // Hot-reload polling when external CLI/Agent modifies timeline.json on disk
  useEffect(() => {
    if (headlessRender) return;
    let active = true;
    let polling = false;
    const timer = window.setInterval(async () => {
      if (polling || saveInFlightRef.current || pendingSaveRef.current) return;
      polling = true;
      try {
        const res = await fetch("/__motion/timeline");
        if (!res.ok || !active) return;
        const payload = await res.json();
        if (
          active &&
          !saveInFlightRef.current &&
          !pendingSaveRef.current &&
          payload.mtimeMs &&
          lastMtimeRef.current &&
          payload.mtimeMs > lastMtimeRef.current
        ) {
          const parsed = TimelineSchema.safeParse(payload.timeline);
          if (parsed.success) {
            lastMtimeRef.current = payload.mtimeMs;
            setTimeline(parsed.data);
            setSyncStatus("synced");
          }
        }
      } catch {
        // ignore
      } finally {
        polling = false;
      }
    }, 1800);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [headlessRender]);

  // Responsive stage sizing preserving exact aspect ratio
  useEffect(() => {
    const el = stageHostRef.current;
    if (!el || !timeline || headlessRender) return;
    const compute = () => {
      const availW = Math.max(180, el.clientWidth - 28);
      const availH = Math.max(200, el.clientHeight - 28);
      const ratio = timeline.width / timeline.height;
      let w = availW;
      let h = w / ratio;
      if (h > availH) {
        h = availH;
        w = h * ratio;
      }
      setStageSize({ w: Math.round(w), h: Math.round(h) });
    };
    compute();
    const obs = new ResizeObserver(compute);
    obs.observe(el);
    return () => obs.disconnect();
  }, [timeline?.width, timeline?.height, headlessRender]);

  // Playback loop (avoids side-effects inside state updater)
  useEffect(() => {
    if (!playing || !timeline) return;
    let raf = 0;
    let last = performance.now();
    const duration = timeline.durationSec;
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * rate;
      last = now;
      const next = currentTimeRef.current + dt;
      if (next >= duration) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        setPlaying(false);
        return;
      }
      currentTimeRef.current = next;
      setCurrentTime(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, timeline?.durationSec]);

  const flushPersistTimeline = useCallback(
    async (next: MotionTimeline, reason = "工作台编辑") => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = { timeline: next, reason };
      if (saveInFlightRef.current) return;

      saveInFlightRef.current = true;
      try {
        while (pendingSaveRef.current) {
          const item = pendingSaveRef.current;
          pendingSaveRef.current = null;
          try {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(item.timeline));
          } catch {
            // ignore storage quota errors
          }
          setSyncStatus("saving");
          try {
            const res = await fetch("/__motion/timeline", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ timeline: item.timeline, reason: item.reason }),
            });
            if (res.ok) {
              const payload = await res.json();
              lastMtimeRef.current = payload.mtimeMs || Date.now();
              setSyncStatus("synced");
              void refreshSnapshots();
              continue;
            }
          } catch {
            // ignore offline fallback
          }
          setSyncStatus("local-only");
        }
      } finally {
        saveInFlightRef.current = false;
      }
    },
    [],
  );

  const persistTimeline = useCallback(
    (next: MotionTimeline, reason = "工作台编辑", immediate = false) => {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (immediate) {
        return flushPersistTimeline(next, reason);
      }
      pendingSaveRef.current = { timeline: next, reason };
      setSyncStatus("saving");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const queued = pendingSaveRef.current;
        if (queued) {
          void flushPersistTimeline(queued.timeline, queued.reason);
        }
      }, 180);
      return Promise.resolve();
    },
    [flushPersistTimeline],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const commitTimelineUpdater = useCallback(
    (
      updater: (latest: MotionTimeline) => MotionTimeline | null,
      reason: string,
      immediate = false,
    ): MotionTimeline | null => {
      const current = timelineRef.current;
      if (!current) return null;
      const next = updater(current);
      if (!next) return null;
      timelineRef.current = next;
      setHistory((h) => [...h.slice(-29), current]);
      setFuture([]);
      setTimeline(next);
      void persistTimeline(next, reason, immediate);
      return next;
    },
    [persistTimeline],
  );

  const commitTimeline = useCallback(
    (next: MotionTimeline, reason: string, immediate = false) => {
      commitTimelineUpdater(() => next, reason, immediate);
    },
    [commitTimelineUpdater],
  );

  const handleUndo = useCallback(() => {
    const current = timelineRef.current;
    if (!current) return;
    setHistory((h) => {
      if (!h.length) return h;
      const prev = h[h.length - 1];
      timelineRef.current = prev;
      setFuture((f) => [current, ...f]);
      setTimeline(prev);
      setExcludedCueIds([]);
      void persistTimeline(prev, "撤销修改", true);
      return h.slice(0, -1);
    });
  }, [persistTimeline]);

  const handleRedo = useCallback(() => {
    const current = timelineRef.current;
    if (!current) return;
    setFuture((f) => {
      if (!f.length) return f;
      const [next, ...rest] = f;
      timelineRef.current = next;
      setHistory((h) => [...h, current]);
      setTimeline(next);
      setExcludedCueIds([]);
      void persistTimeline(next, "重做修改", true);
      return rest;
    });
  }, [persistTimeline]);

  const handleSplitAt = useCallback(
    (clip: MotionClip, atSec: number) => {
      const current = timelineRef.current;
      if (!current) return;
      const result = splitMotionClip(current, clip, atSec);
      if (!result) return;
      setSelectedId(result.rightId);
      commitTimeline(result.timeline, "分割动效镜头");
    },
    [commitTimeline],
  );

  const handleDuplicate = useCallback(
    (clip: MotionClip) => {
      const current = timelineRef.current;
      if (!current) return;
      const { timeline: next, copy } = duplicateMotionClip(current, clip);
      setSelectedId(copy.id);
      setCurrentTime(copy.start);
      commitTimeline(next, "复制动效镜头");
    },
    [commitTimeline],
  );

  const handleDelete = useCallback(
    (clipId: string, magnetic = true) => {
      const next = commitTimelineUpdater(
        (latest) => deleteMotionClip(latest, clipId, magnetic),
        magnetic ? "删除镜头并自动磁吸衔接" : "删除动效镜头",
      );
      if (next) {
        setSelectedId((prev) =>
          prev === clipId ? next.motionTrack[0]?.id || "" : prev,
        );
      }
    },
    [commitTimelineUpdater],
  );

  const handleMoveClip = useCallback(
    (clipId: string, newStart: number, magnetic = true, linkSubtitles = false) => {
      const next = commitTimelineUpdater(
        (latest) => {
          if (linkSubtitles) {
            const linked = moveClipWithLinkedSubtitles(latest, "motion", clipId, newStart, magnetic);
            if (!linked.ok) {
              setAiFeedback(linked.error);
              return null;
            }
            return linked.timeline;
          }
          return moveMotionClip(latest, clipId, newStart, magnetic);
        },
        magnetic ? "磁吸拖动并无缝衔接" : "拖动调整镜头位置",
      );
      const moved = next?.motionTrack.find((c) => c.id === clipId);
      if (moved) setCurrentTime(moved.start);
    },
    [commitTimelineUpdater],
  );

  const handleTrimClip = useCallback(
    (clipId: string, start: number, end: number, magnetic = true, linkSubtitles = false) => {
      commitTimelineUpdater(
        (latest) => {
          if (linkSubtitles) {
            const linked = trimClipWithLinkedSubtitles(latest, "motion", clipId, start, end, magnetic);
            if (!linked.ok) {
              setAiFeedback(linked.error);
              return null;
            }
            return linked.timeline;
          }
          return trimMotionClip(latest, clipId, start, end, magnetic);
        },
        magnetic ? "边缘裁切并无缝衔接" : "边缘裁切镜头时长",
      );
    },
    [commitTimelineUpdater],
  );

  const handlePackClips = useCallback(() => {
    commitTimelineUpdater(
      (latest) => packAllTracks(latest),
      "一键无缝衔接全部短片",
    );
  }, [commitTimelineUpdater]);

  const handleMoveMedia = useCallback(
    (mediaId: string, newStart: number, magnetic = true, linkSubtitles = false) => {
      commitTimelineUpdater(
        (latest) => {
          if (linkSubtitles) {
            const linked = moveClipWithLinkedSubtitles(latest, "media", mediaId, newStart, magnetic);
            if (!linked.ok) {
              setAiFeedback(linked.error);
              return null;
            }
            return linked.timeline;
          }
          return moveMediaClip(latest, mediaId, newStart, magnetic);
        },
        "拖动调整视频片段位置",
      );
    },
    [commitTimelineUpdater],
  );

  const handleTrimMedia = useCallback(
    (mediaId: string, start: number, end: number, magnetic = true, linkSubtitles = false) => {
      commitTimelineUpdater(
        (latest) => {
          if (linkSubtitles) {
            const linked = trimClipWithLinkedSubtitles(latest, "media", mediaId, start, end, magnetic);
            if (!linked.ok) {
              setAiFeedback(linked.error);
              return null;
            }
            return linked.timeline;
          }
          return trimMediaClip(latest, mediaId, start, end, magnetic);
        },
        "裁剪视频片段时长",
      );
    },
    [commitTimelineUpdater],
  );

  const handleSplitMediaAt = useCallback(
    (media: MediaClip, atSec: number) => {
      commitTimelineUpdater(
        (latest) => splitMediaClip(latest, media, atSec),
        "剃刀剪开视频片段",
      );
    },
    [commitTimelineUpdater],
  );

  const handleDeleteMedia = useCallback(
    (mediaId: string, magnetic = true) => {
      commitTimelineUpdater(
        (latest) => deleteMediaClip(latest, mediaId, magnetic),
        magnetic ? "删除视频片段并磁吸衔接" : "删除视频片段",
      );
    },
    [commitTimelineUpdater],
  );

  const handleAnalyzeLocalVideoFile = async (file: File) => {
    setAnalyzingVideo(true);
    setAiFeedback("");
    try {
      const objectUrl = URL.createObjectURL(file);
      objectUrlsRef.current.push(objectUrl);
      const meta = await new Promise<{
        duration: number;
        width: number;
        height: number;
      }>((resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          resolve({
            duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 14,
            width: video.videoWidth || 1080,
            height: video.videoHeight || 1920,
          });
        };
        video.onerror = () => resolve({ duration: 14, width: 1080, height: 1920 });
        video.src = objectUrl;
      });
      const analysis = buildVideoAnalysisFromMeta({
        name: file.name,
        src: objectUrl,
        durationSec: meta.duration,
        width: meta.width,
        height: meta.height,
      });
      const plan = buildAiVideoPlan(analysis, videoGoal);
      setVideoAnalysis(analysis);
      setVideoPlan(plan);
      // Zero-confirm direct execution: immediately execute AI edits + 10 colorful cursors + auto BGM!
      executeVideoPlanDirect(analysis, plan);
    } finally {
      setAnalyzingVideo(false);
    }
  };

  const handleAnalyzeServerMedia = async (mediaSrc: string, labelName: string) => {
    setAnalyzingVideo(true);
    setAiFeedback("");
    try {
      const res = await fetch("/__motion/auto-analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaSrc, goal: videoGoal }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "无模板 AI 分析失败");
      }
      const analysis = buildVideoAnalysisFromMeta({
        name: labelName,
        src: mediaSrc,
        durationSec: data.probe?.durationSec || 12,
        width: data.probe?.width || 1080,
        height: data.probe?.height || 1920,
        detectedSilences: data.silenceIntervals || [],
        detectedBlacks: data.blackIntervals || [],
        detectedSceneCuts: data.sceneCuts || [],
      });
      const plan = buildAiVideoPlan(analysis, videoGoal);
      if (typeof data.summary === "string" && data.summary.trim()) {
        plan.summary = data.summary.trim();
      }
      setVideoAnalysis(analysis);
      setVideoPlan(plan);
      setAiFeedback(
        `已完成无模板分析（${data.source === "ffmpeg+model-gateway" ? "FFmpeg 信号 + AI 语义" : "本地 FFmpeg 实测信号"}）：检测到 ${data.silenceIntervals?.length ?? 0} 处停顿、${data.blackIntervals?.length ?? 0} 处黑屏、${data.sceneCuts?.length ?? 0} 处转场切点。`,
      );
    } catch (err) {
      setAiFeedback(err instanceof Error ? err.message : "无模板分析失败");
    } finally {
      setAnalyzingVideo(false);
    }
  };

  const handleAnalyzeImportedVideo = async () => {
    const firstDiskVideo = timelineRef.current?.mediaTrack.find(
      (m) => m.type === "video" && (m.src.startsWith("/__motion/media/") || m.src.startsWith("/__motion/linked/")),
    );
    if (firstDiskVideo) {
      await handleAnalyzeServerMedia(firstDiskVideo.src, firstDiskVideo.label || "当前工程视频");
      return;
    }
    if (desktop) {
      const picked = await desktop.openMediaFile();
      if (picked.canceled || !picked.filePath) return;
      setAnalyzingVideo(true);
      try {
        const res = await fetch("/__motion/import-media", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filePath: picked.filePath }),
        });
        const data = await res.json();
        if (!res.ok || !data.url) throw new Error(data.error || "素材导入失败");
        await handleAnalyzeServerMedia(data.url, data.name || "本地素材");
      } catch (err) {
        setAiFeedback(err instanceof Error ? err.message : "素材导入分析失败");
        setAnalyzingVideo(false);
      }
      return;
    }
    setAiFeedback("请先通过「导入素材」把本地视频加入工程，或点击右侧「导入本地视频分析」。");
  };

  const handleAnalyzeDemoVideo = () => {
    const analysis = buildVideoAnalysisFromMeta({
      name: "AI_14条视频工作流实拍样片.mp4",
      src: "",
      durationSec: 15.6,
      width: 1080,
      height: 1920,
    });
    const plan = buildAiVideoPlan(analysis, videoGoal);
    setVideoAnalysis(analysis);
    setVideoPlan(plan);
    executeVideoPlanDirect(analysis, plan);
  };

  const executeVideoPlanDirect = (
    snapshotAnalysis: VideoAnalysisSummary,
    snapshotPlan: AiEditPlan,
  ) => {
    if (!timelineRef.current) return;
    const enabledSteps = snapshotPlan.steps.filter((s) => s.enabled);
    if (enabledSteps.length === 0) return;
    runAiVisualSequence(
      `AI 直出自动剪辑 · ${snapshotAnalysis.name}`,
      enabledSteps.map((s, idx) => ({
        targetSelector: s.targetSelector,
        badge: `${idx + 1}/${enabledSteps.length} ${s.title.slice(0, 12)}`,
        detail: s.detail,
        color: s.color,
      })),
      () => {
        const nextTimeline = commitTimelineUpdater(
          (latest) => {
            const edited = applyAiVideoPlan(
              latest,
              snapshotAnalysis,
              snapshotPlan,
            );
            const rec = recommendBgmForTimeline(edited);
            return applyBgmToTimeline(edited, rec.preset, {
              startSec: 0,
              endSec: edited.durationSec,
            });
          },
          `AI 免询问直出自动剪辑（${snapshotAnalysis.name}）`,
          true,
        );
        if (nextTimeline) {
          setSelectedId(nextTimeline.motionTrack[0]?.id || "");
          setCurrentTime(0);
        }
      },
    );
  };

  const handleExecuteVideoPlan = () => {
    if (!videoAnalysis || !videoPlan) return;
    executeVideoPlanDirect(videoAnalysis, videoPlan);
  };

  const handleImportMediaDesktop = useCallback(async () => {
    const current = timelineRef.current;
    if (!desktop || !current) return;
    const picked = await desktop.openMediaFile();
    if (picked.canceled || !picked.filePath) return;
    const res = await fetch("/__motion/import-media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filePath: picked.filePath }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const isAudio = /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(data.name);
    if (isAudio) {
      commitTimelineUpdater((latest) => ({
        ...latest,
        audioTracks: [
          ...latest.audioTracks,
          {
            id: `aud_${Date.now()}`,
            src: data.url,
            label: String(data.name || "audio").slice(0, 60),
            role: "voice" as const,
            start: 0,
            end: latest.durationSec,
            volume: 1,
            lufsTarget: -16,
          },
        ],
      }), `导入音轨 ${data.name}`, true);
    } else {
      const isImg = /\.(png|jpg|jpeg|webp)$/i.test(data.name);
      commitTimelineUpdater((latest) => {
        const insertAt = Number(Math.max(0, currentTimeRef.current).toFixed(3));
        const end = Number(Math.max(insertAt + 4, Math.min(latest.durationSec, insertAt + 4)).toFixed(3));
        const nextMedia: MediaClip[] = [
          ...latest.mediaTrack,
          {
            id: `med_${Date.now()}`,
            type: (isImg ? "image" : "video") as "image" | "video",
            src: data.url,
            label: String(data.name || "media").slice(0, 60),
            start: insertAt,
            end,
            sourceStart: 0,
            opacity: 1,
          },
        ];
        return {
          ...latest,
          mediaTrack: nextMedia,
          durationSec: computeTimelineDurationSec(
            { ...latest, mediaTrack: nextMedia },
            latest.durationSec,
          ),
        };
      }, `导入素材 ${data.name}`, true);
    }
  }, [desktop, commitTimelineUpdater]);

  const handleImportSubtitleDesktop = useCallback(async () => {
    const current = timelineRef.current;
    if (!desktop || !current) return;
    const picked = await desktop.openSubtitleFile();
    if (picked.canceled || !picked.content) return;
    const res = await fetch("/__motion/storyboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ srt: picked.content, title: current.title }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const parsed = TimelineSchema.safeParse(data.timeline);
    if (parsed.success) {
      timelineRef.current = parsed.data;
      setHistory((h) => [...h.slice(-29), current]);
      setFuture([]);
      setExcludedCueIds([]);
      setTimeline(parsed.data);
      setSelectedId(parsed.data.motionTrack[0]?.id || "");
      setCurrentTime(0);
      lastMtimeRef.current = data.mtimeMs || Date.now();
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed.data));
      } catch {
        // ignore
      }
      void refreshSnapshots();
    }
  }, [desktop]);

  const handleNativeExportMp4 = async () => {
    const current = timelineRef.current;
    if (!desktop || !current || rendering) return;
    setRenderError("");
    setRenderOutputPath("");
    const ext = exportFormat === "wav" ? "wav" : exportFormat === "gif" ? "gif" : "mp4";
    const picked = await desktop.saveExportPath(
      `${current.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}_${exportResolution}.${ext}`,
    );
    if (picked.canceled || !picked.filePath) return;
    setRendering(true);
    setRenderProgress({
      frame: 0,
      totalFrames: Math.ceil(current.durationSec * current.fps),
      percent: 0,
      stage: `准备离屏渲染管线 (${exportResolution} · ${exportFormat.toUpperCase()})…`,
    });
    try {
      await persistTimeline(current, "导出前自动保存", true);
      const result = await desktop.renderMp4({
        outputPath: picked.filePath,
        resolution: exportResolution,
        fps: (current.fps === 24 || current.fps === 60 ? current.fps : 30) as 24 | 30 | 60,
        format: exportFormat === "project" ? "mp4" : exportFormat,
        lufsTarget: exportLufsTarget,
      });
      if (result.canceled) {
        setRenderError("已取消导出并清理未完成文件");
        setRenderProgress(null);
      } else if (result.ok) {
        setRenderOutputPath(result.outputPath);
        void fetch("/__motion/provenance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stage: "export",
            summary: `导出 ${exportFormat.toUpperCase()} (${exportResolution} @ ${current.fps}fps, ${exportLufsTarget} LUFS): ${result.outputPath}`,
          }),
        }).catch(() => undefined);
      }
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : String(err));
    } finally {
      setRendering(false);
    }
  };

  useEffect(() => {
    if (!desktop || headlessRender) return;
    return desktop.onMenuAction((action) => {
      const current = timelineRef.current;
      if (!current) return;
      if (action === "import-media") void handleImportMediaDesktop();
      else if (action === "import-subtitle") void handleImportSubtitleDesktop();
      else if (action === "save-snapshot")
        void persistTimeline(current, "菜单快捷键保存快照", true);
      else if (action === "export-mp4") setShowRenderModal(true);
      else if (action === "aspect-9-16")
        commitTimeline({ ...current, width: 1080, height: 1920 }, "切换 9:16");
      else if (action === "aspect-16-9")
        commitTimeline({ ...current, width: 1920, height: 1080 }, "切换 16:9");
    });
  }, [
    desktop,
    headlessRender,
    handleImportMediaDesktop,
    handleImportSubtitleDesktop,
    persistTimeline,
    commitTimeline,
  ]);

  const handleAddComponent = (type: MotionComponentType) => {
    if (!timeline) return;
    const lastEnd = timeline.motionTrack.length
      ? Math.max(...timeline.motionTrack.map((c) => c.end))
      : 0;
    const start = Number(lastEnd.toFixed(2));
    const end = Number((start + 3.5).toFixed(2));
    const newClip = {
      id: `shot_${type.toLowerCase()}_${Math.random().toString(36).slice(2, 6)}`,
      label: COMPONENT_CATALOG.find((c) => c.type === type)?.name || type,
      start,
      end,
      component: type,
      sfx: { name: "pop" as const, offsetMs: 0, volume: 0.85 },
      props: defaultPropsFor(type),
    } as MotionClip;
    const next: MotionTimeline = {
      ...timeline,
      durationSec: Math.max(timeline.durationSec, end),
      motionTrack: [...timeline.motionTrack, newClip],
    };
    setSelectedId(newClip.id);
    setCurrentTime(start);
    commitTimeline(next, `新增 ${type}`);
  };

  // Global keyboard shortcuts (uses refs so listener is NOT torn down at 60fps during playback)
  useEffect(() => {
    if (headlessRender) return;
    const onKey = (e: KeyboardEvent) => {
      const current = timelineRef.current;
      if (!current) return;
      if (
        /INPUT|TEXTAREA|SELECT/.test(
          (e.target as HTMLElement)?.tagName || "",
        ) ||
        (e.target as HTMLElement)?.isContentEditable
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPlaying(false);
        setCurrentTime((t) => Math.max(0, t - 1 / current.fps));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPlaying(false);
        setCurrentTime((t) =>
          Math.min(current.durationSec, t + 1 / current.fps),
        );
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey) {
        const sel = current.motionTrack.find((c) => c.id === selectedId);
        if (sel) handleSplitAt(sel, currentTimeRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [headlessRender, selectedId, handleRedo, handleUndo, handleSplitAt]);

  const validation = useMemo(
    () => (timeline ? validateTimeline(timeline) : { valid: true, issues: [] }),
    [timeline],
  );

  const conflictIds = useMemo(
    () =>
      new Set(
        validation.issues
          .map((i) => i.clipId)
          .filter((id): id is string => !!id),
      ),
    [validation],
  );

  const transcriptSegments = useMemo(
    () => (timeline ? analyzeTranscriptSegments(timeline, 0.8) : []),
    [timeline],
  );
  const bgmRec = useMemo(
    () => (timeline ? recommendBgmForTimeline(timeline) : null),
    [timeline],
  );
  const excludedSet = useMemo(() => new Set(excludedCueIds), [excludedCueIds]);
  const roughCutPreview = useMemo(
    () =>
      timeline
        ? computeRoughCut(timeline, excludedSet, {
            trimLongPauses,
            pauseThresholdSec: 0.8,
            maxPauseSec: 0.35,
          })
        : null,
    [timeline, excludedSet, trimLongPauses],
  );

  const localQcReport = useMemo(
    () => (timeline ? runTimelineQc(timeline) : null),
    [timeline],
  );
  const qcReport = deepQcReport || localQcReport;

  useEffect(() => {
    // Clear stale server deep-QC report whenever timeline changes so live local QC stays fresh
    setDeepQcReport(null);
  }, [timeline]);

  const handleApproveMepBatch = useCallback(
    (batch: MepBatchRequest, preview: MepPreviewResult) => {
      // F04: Idempotent confirmation guard — repeated confirmation of the same proposal key has no additional effect
      const proposalKey = `${batch.baseRevision}:${batch.reason}:${JSON.stringify(batch.ops)}`;
      if (appliedProposalKeysRef.current.has(proposalKey)) {
        return;
      }
      appliedProposalKeysRef.current.add(proposalKey);

      const visualSteps: AiVisualStep[] = preview.changes
        .slice(0, 4)
        .map((ch, idx, arr) => ({
          targetSelector:
            ch.op === "setBgm" || ch.op === "setAudioVolume"
              ? ".pro-lane.audio"
              : ch.op === "packTracks" || ch.op === "autoAlign"
                ? '[data-ai-target="timeline-pack"]'
                : ch.op === "roughCut" || ch.op === "splitClip"
                  ? '[data-ai-target="timeline-blade"]'
                  : ch.targetId
                    ? `[data-ai-target="clip-${ch.targetId}"]`
                    : '[data-ai-target="timeline-lane"]',
          badge: `${idx + 1}/${arr.length} ${ch.op}`,
          detail: ch.description,
          color: idx === arr.length - 1 ? "#30d158" : "#0a84ff",
        }));

      const executeAtomic = async () => {
        const current = timelineRef.current;
        if (!current) return;
        const freshBatch: MepBatchRequest = {
          ...batch,
          baseRevision: revision,
        };
        try {
          const res = await fetch("/__motion/mep/apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(freshBatch),
          });
          if (res.ok) {
            const data = await res.json();
            const parsed = TimelineSchema.safeParse(data.timeline);
            if (parsed.success) {
              timelineRef.current = parsed.data;
              setHistory((h) => [...h.slice(-29), current]);
              setFuture([]);
              setTimeline(parsed.data);
              setRevision(data.revision ?? revision + 1);
              if (data.receipt) {
                setMepReceipts((prev) => [data.receipt, ...prev].slice(0, 40));
              }
              lastMtimeRef.current = data.mtimeMs || Date.now();
              try {
                localStorage.setItem(
                  LOCAL_STORAGE_KEY,
                  JSON.stringify(parsed.data),
                );
              } catch {
                // ignore
              }
              void refreshSnapshots();
              return;
            }
          }
        } catch {
          // Offline / browser-only fallback: execute locally with identical MEP engine
        }
        const applied = applyMepBatch(current, revision, freshBatch);
        if (applied.preview.ok && applied.preview.nextTimeline && applied.receipt) {
          commitTimeline(
            applied.preview.nextTimeline,
            `MEP r${applied.receipt.revision}: ${applied.receipt.reason}`,
            true,
          );
          setRevision(applied.receipt.revision);
          setMepReceipts((prev) => [applied.receipt!, ...prev].slice(0, 40));
        }
      };

      runAiVisualSequence(
        `AI 导演 MEP 执行 · ${batch.reason.slice(0, 20)}`,
        visualSteps.length
          ? visualSteps
          : [
              {
                targetSelector: '[data-ai-target="timeline-lane"]',
                badge: "1/1 执行 MEP 方案",
                detail: batch.reason,
                color: "#0a84ff",
              },
            ],
        () => {
          void executeAtomic();
        },
      );
    },
    [revision, commitTimeline],
  );

  const handleRollbackReceipt = useCallback(
    async (receiptId: string) => {
      const current = timelineRef.current;
      if (!current) return;
      try {
        const res = await fetch("/__motion/mep/rollback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: receiptId }),
        });
        if (res.ok) {
          const data = await res.json();
          const parsed = TimelineSchema.safeParse(data.timeline);
          if (parsed.success) {
            timelineRef.current = parsed.data;
            setHistory((h) => [...h.slice(-29), current]);
            setFuture([]);
            setTimeline(parsed.data);
            if (typeof data.revision === "number") setRevision(data.revision);
            if (data.receipt) {
              setMepReceipts((prev) => [data.receipt, ...prev].slice(0, 40));
            }
            lastMtimeRef.current = data.mtimeMs || Date.now();
            setSelectedId(parsed.data.motionTrack[0]?.id || "");
            void refreshSnapshots();
            return;
          }
        }
      } catch {
        // Offline local fallback
      }
      const target = mepReceipts.find((r) => r.id === receiptId);
      if (target) {
        commitTimeline(
          target.beforeTimeline,
          `撤回 MEP 回执 r${target.revision}`,
          true,
        );
        setRevision((r) => r + 1);
        setSelectedId(target.beforeTimeline.motionTrack[0]?.id || "");
      }
    },
    [mepReceipts, commitTimeline],
  );

  const handleAutoFixQc = useCallback(
    (selectedFindingIds?: string[]) => {
      const current = timelineRef.current;
      if (!current || !qcReport) return;
      const filteredReport: TimelineQcReport = selectedFindingIds
        ? {
            ...qcReport,
            findings: qcReport.findings.filter((f) =>
              selectedFindingIds.includes(f.id),
            ),
          }
        : qcReport;
      const fixBatch = buildQcAutoFixMepBatch(current, revision, filteredReport);
      if (!fixBatch) return;
      const applied = applyMepBatch(current, revision, fixBatch);
      if (applied.preview.ok) {
        handleApproveMepBatch(fixBatch, applied.preview);
      }
    },
    [qcReport, revision, handleApproveMepBatch],
  );

  const handleRunDeepMediaQc = useCallback(async () => {
    const current = timelineRef.current;
    if (!current || deepQcBusy) return;
    setDeepQcBusy(true);
    try {
      const res = await fetch("/__motion/qc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeline: current,
          deepMediaScan: true,
          targetLufs: exportLufsTarget,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setDeepQcReport(data as TimelineQcReport);
      }
    } catch {
      // keep local QC
    } finally {
      setDeepQcBusy(false);
    }
  }, [deepQcBusy, exportLufsTarget]);

  const handleUndoSingleOp = useCallback(
    async (receiptId: string, opIndex: number) => {
      const current = timelineRef.current;
      if (!current) return;
      try {
        const res = await fetch("/__motion/mep/undo-single", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receiptId, opIndex }),
        });
        const data = await res.json();
        if (res.ok && data.ok && data.timeline) {
          const parsed = TimelineSchema.safeParse(data.timeline);
          if (parsed.success) {
            timelineRef.current = parsed.data;
            setHistory((h) => [...h.slice(-29), current]);
            setFuture([]);
            setTimeline(parsed.data);
            if (typeof data.revision === "number") setRevision(data.revision);
            if (data.receipt) {
              setMepReceipts((prev) => [data.receipt, ...prev].slice(0, 40));
            }
            void refreshSnapshots();
            return;
          }
        } else if (data.error) {
          setAiFeedback(data.error);
          return;
        }
      } catch {
        // Offline local fallback
      }
      const localRes = undoSingleMepOp(
        current,
        revision,
        mepReceipts,
        receiptId,
        opIndex,
      );
      if (!localRes.ok || !localRes.timeline || !localRes.receipt) {
        setAiFeedback(localRes.error || "单步撤回失败");
        return;
      }
      commitTimeline(localRes.timeline, localRes.receipt.reason, true);
      setRevision(localRes.receipt.revision);
      setMepReceipts((prev) => [localRes.receipt!, ...prev].slice(0, 40));
    },
    [revision, mepReceipts, commitTimeline],
  );

  const handleSnapToBeats = useCallback(async () => {
    const current = timelineRef.current;
    if (!current) return;
    const bgmTrack =
      current.audioTracks.find((a) => a.role === "bgm" && !a.muted) ||
      current.audioTracks.find((a) => !a.muted);
    if (!bgmTrack) {
      setAiFeedback("请先添加一条 BGM 或音频轨道再执行音乐节拍检测。");
      return;
    }
    try {
      const res = await fetch("/__motion/audio/beats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ src: bgmTrack.src }),
      });
      if (res.ok) {
        const data = await res.json();
        const beats: number[] = Array.isArray(data.beats) ? data.beats : [];
        setBeatsSec(beats);
        if (beats.length > 0) {
          const snapped = snapTimelineCutsToBeats(current, beats, 0.3);
          if (snapped.snappedCount > 0) {
            commitTimeline(
              snapped.timeline,
              `按 ${data.bpm || 120} BPM 节拍对齐 ${snapped.snappedCount} 处切点`,
              true,
            );
          }
          setAiFeedback(
            `已检测 ${data.bpm || "未知"} BPM（${beats.length} 个鼓点），对齐了 ${snapped.snappedCount} 处镜头切点`,
          );
          return;
        }
      }
    } catch {
      // Fallback: deterministic 120 BPM beat grid in browser preview mode
    }
    const syntheticBeats: number[] = [];
    for (let t = 0.5; t < current.durationSec; t += 0.5) {
      syntheticBeats.push(Number(t.toFixed(2)));
    }
    setBeatsSec(syntheticBeats);
    const snapped = snapTimelineCutsToBeats(current, syntheticBeats, 0.25);
    if (snapped.snappedCount > 0) {
      commitTimeline(snapped.timeline, `按 120 BPM 节拍网格对齐 ${snapped.snappedCount} 处切点`, true);
    }
  }, [commitTimeline]);

  const handleMeasureAudio = useCallback(
    async (src: string) => {
      setAudioMeasureText("正在运行 FFmpeg EBU R128 响度实测…");
      try {
        const res = await fetch("/__motion/audio/measure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ src, targetLufs: exportLufsTarget }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setAudioMeasureText(data.error || "响度检测不可用");
          return;
        }
        setAudioMeasureText(
          `实测响度 ${data.integratedLufs?.toFixed(1) ?? "N/A"} LUFS · 真峰值 ${data.truePeakDbtp?.toFixed(1) ?? "N/A"} dBTP · 目标 ${exportLufsTarget} LUFS (${data.withinTolerance ? "达标 ✓" : "偏离目标"})`,
        );
      } catch {
        setAudioMeasureText("仅在本地桌面服务运行时支持 FFmpeg 响度实测");
      }
    },
    [exportLufsTarget],
  );

  const handleAddCanvasOverlay = useCallback(
    (type: CanvasOverlay["type"]) => {
      const current = timelineRef.current;
      if (!current) return;
      const start = Number(Math.max(0, currentTimeRef.current).toFixed(2));
      const end = Number(Math.min(current.durationSec, start + 3.5).toFixed(2));
      const ov: CanvasOverlay = {
        id: `ov_${Date.now().toString(36)}`,
        type,
        label:
          type === "customCode"
            ? "自定义函数动效层"
            : type === "image"
              ? "自由图片图层"
              : type === "sticker"
                ? "贴纸角标"
                : "自由文字图层",
        start,
        end: Math.max(start + 0.5, end),
        x: 50,
        y: type === "sticker" ? 16 : 24,
        scale: 1,
        animation: type === "sticker" ? "loop" : "entrance",
        text:
          type === "customCode"
            ? "frame(t) 代码动效"
            : type === "image"
              ? "图片叠加"
              : type === "sticker"
                ? "✨ 重点标注"
                : "双击文字修改 · 拖动定位",
        color: "#ffffff",
        bgColor:
          type === "image"
            ? "rgba(0, 0, 0, 0.16)"
            : type === "sticker"
              ? "rgba(255, 159, 10, 0.34)"
              : "rgba(10, 132, 255, 0.28)",
        ...(type === "image"
          ? {
              imageSrc:
                mediaAssets.find((a) => a.kind === "image")?.src ||
                "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='140'%3E%3Crect width='240' height='140' rx='18' fill='%230a84ff'/%3E%3Ctext x='120' y='78' text-anchor='middle' fill='white' font-size='22' font-family='sans-serif'%3EIMAGE LAYER%3C/text%3E%3C/svg%3E",
              widthPx: 260,
            }
          : {}),
        ...(type === "customCode" ? { code: DEFAULT_CUSTOM_MOTION_CODE } : {}),
      };
      commitTimelineUpdater(
        (latest) => ({
          ...latest,
          canvasOverlays: [...(latest.canvasOverlays || []), ov],
        }),
        `新增${ov.label}`,
      );
    },
    [commitTimelineUpdater],
  );

  const handleUpdateOverlay = useCallback(
    (overlayId: string, patch: Partial<CanvasOverlay>) => {
      commitTimelineUpdater(
        (latest) => ({
          ...latest,
          canvasOverlays: (latest.canvasOverlays || []).map((ov) =>
            ov.id === overlayId ? { ...ov, ...patch } : ov,
          ),
        }),
        `调整画布图层 ${overlayId}`,
      );
    },
    [commitTimelineUpdater],
  );

  const refreshDiskProjects = useCallback(async () => {
    try {
      const res = await fetch("/__motion/projects");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.projects)) {
        setDiskProjects(data.projects);
        setActiveDiskProjectId(String(data.activeProjectId || ""));
      }
    } catch {
      // browser static fallback uses savedProjects in localStorage
    }
  }, []);

  const handleSwitchDiskProject = useCallback(async (projectId: string) => {
    try {
      const res = await fetch("/__motion/projects/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: projectId }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const parsed = TimelineSchema.safeParse(data.timeline);
      if (parsed.success) {
        timelineRef.current = parsed.data;
        setTimeline(parsed.data);
        setSelectedId(parsed.data.motionTrack[0]?.id || "");
        setCurrentTime(0);
        setActiveDiskProjectId(projectId);
        if (Array.isArray(data.index?.projects)) setDiskProjects(data.index.projects);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleRunBatchExportJob = useCallback(
    async (job: BatchQueueJob): Promise<{ ok: boolean; error?: string }> => {
      const current = timelineRef.current;
      if (!current) return { ok: false, error: "当前无工程" };
      const safeName =
        current.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "project";
      if (job.format === "srt") {
        downloadTextArtifact(
          exportSrtFromTimeline(current),
          `${safeName}_${job.resolution}.srt`,
        );
        return { ok: true };
      }
      if (job.format === "edl") {
        downloadTextArtifact(
          exportEdlFromTimeline(current),
          `${safeName}_${job.resolution}.edl.json`,
          "application/json;charset=utf-8",
        );
        return { ok: true };
      }
      if (desktop) {
        const picked = await desktop.saveExportPath(
          `${safeName}_${job.resolution}_${job.fps}fps.mp4`,
        );
        if (picked.canceled || !picked.filePath) {
          return { ok: false, error: "已取消保存位置选择" };
        }
        const res = await desktop.renderMp4({
          outputPath: picked.filePath,
          resolution: job.resolution,
          fps: job.fps,
          format: "mp4",
          lufsTarget: exportLufsTarget,
        });
        return { ok: Boolean(res.ok) };
      }
      // In web preview mode, validate QC & export downloadable EDL+manifest package honestly
      const report = runTimelineQc(current);
      if (!report.canExportSafely) {
        return { ok: false, error: `质检发现 ${report.blockers} 项阻断错误` };
      }
      downloadTextArtifact(
        exportEdlFromTimeline({ ...current, fps: job.fps }),
        `${safeName}_${job.resolution}_${job.fps}fps.edl.json`,
        "application/json;charset=utf-8",
      );
      return { ok: true };
    },
    [desktop, exportLufsTarget],
  );

  const handleApplyTemplatePreset = useCallback(
    (nextTimeline: MotionTimeline, template: MotionTemplatePreset) => {
      runAiVisualSequence(
        `套用代码模板 · ${template.name}`,
        [
          {
            targetSelector: '[data-ai-target="timeline-lane"]',
            badge: "1/2 注入代码级分镜模板",
            detail: `${template.aspect} · ${template.durationSec}s · ${template.category}`,
            color: template.accentColor,
          },
          {
            targetSelector: ".pro-lane.audio",
            badge: "2/2 同步配乐与无缝衔接",
            detail: "对齐字幕、动效与 BGM 并自动保存快照",
            color: "#30d158",
          },
        ],
        () => {
          commitTimeline(nextTimeline, `套用模板：${template.name}`, true);
          setRevision((r) => r + 1);
          setSelectedId(nextTimeline.motionTrack[0]?.id || "");
          setCurrentTime(0);
        },
      );
    },
    [commitTimeline],
  );

  const handleToggleTrackLock = useCallback(
    (track: "motion" | "media" | "subtitle" | "audio") => {
      commitTimelineUpdater((latest) => {
        const cur = latest.lockedTracks || {
          motion: false,
          media: false,
          subtitle: false,
          audio: false,
        };
        return {
          ...latest,
          lockedTracks: { ...cur, [track]: !cur[track] },
        };
      }, `切换${track}轨道锁定状态`);
    },
    [commitTimelineUpdater],
  );

  const handleMarkIntentionalGap = useCallback(
    (gapId: string) => {
      commitTimelineUpdater((latest) => {
        const nextIds = Array.from(
          new Set([...(latest.ignoredQcGapIds || []), gapId]),
        );
        return { ...latest, ignoredQcGapIds: nextIds };
      }, `标记有意黑场 ${gapId}`);
    },
    [commitTimelineUpdater],
  );

  const handleCloseGap = useCallback(
    (gapStart: number, gapEnd: number) => {
      const current = timelineRef.current;
      if (!current) return;
      const res = closeGapInTimeline(current, gapStart, gapEnd);
      if (!res.ok) {
        setAiFeedback(res.error);
        return;
      }
      commitTimeline(
        res.timeline,
        `波纹消除 ${res.shiftedSec.toFixed(2)}s 空隙（同步前移后续片段与字幕）`,
        true,
      );
    },
    [commitTimeline],
  );

  const handleRemapWordAnchors = useCallback(() => {
    const current = timelineRef.current;
    if (!current) return;
    const { timeline: next, reports } = remapWordAnchors(current);
    if (reports.length === 0) return;
    commitTimeline(next, `重映射 ${reports.length} 处口播词锚点`, true);
  }, [commitTimeline]);

  const handleSaveCurrentProjectToList = useCallback(() => {
    const current = timelineRef.current;
    if (!current) return;
    const entry: SavedProjectEntry = {
      id: `proj_${Date.now().toString(36)}`,
      name: current.title,
      updatedAt: new Date().toISOString(),
      timeline: current,
    };
    setSavedProjects((prev) => {
      const deduped = [entry, ...prev.filter((p) => p.name !== current.title)].slice(0, 24);
      try {
        localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(deduped));
      } catch {
        // ignore
      }
      return deduped;
    });
  }, []);

  const handleUpdateWorkspacePrefs = useCallback(
    (patch: Partial<WorkspacePreferences>) => {
      setWorkspacePrefs((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [],
  );

  const handleNewBlankProject = useCallback(() => {
    const blank: MotionTimeline = {
      version: "1.0",
      title: `未命名工程 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 10,
      theme: workspacePrefs.defaultTheme,
      audioTracks: [],
      mediaTrack: [],
      subtitleTrack: [],
      motionTrack: [
        {
          id: `shot_blank_${Date.now().toString(36)}`,
          label: "开场标题",
          start: 0,
          end: 3.5,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.85 },
          props: {
            ...defaultPropsFor("TitleHook"),
            accentColor: workspacePrefs.defaultAccentColor,
          },
        } as MotionClip,
      ],
    };
    commitTimeline(blank, "新建空白工程（继承工作区偏好）", true);
    setRevision((r) => r + 1);
    setSelectedId(blank.motionTrack[0].id);
    setCurrentTime(0);
  }, [commitTimeline, workspacePrefs]);

  const handleExportCoverPng = useCallback(() => {
    const current = timelineRef.current;
    if (!current) return;
    const canvas = document.createElement("canvas");
    canvas.width = current.width;
    canvas.height = current.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, "#0b0d14");
    grad.addColorStop(1, "#162033");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const activeVideo = document.querySelector<HTMLVideoElement>(
      '[data-motion-stage="true"] video',
    );
    if (activeVideo && activeVideo.readyState >= 2) {
      try {
        ctx.drawImage(activeVideo, 0, 0, canvas.width, canvas.height);
      } catch {
        // fallback gradient cover
      }
    }
    ctx.fillStyle = "rgba(0,0,0,0.38)";
    ctx.fillRect(0, canvas.height * 0.72, canvas.width, canvas.height * 0.28);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${Math.round(canvas.width * 0.055)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillText(current.title.slice(0, 26), canvas.width * 0.07, canvas.height * 0.84);
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    const seq = String(exportCounter).padStart(2, "0");
    setExportCounter((n) => n + 1);
    a.href = url;
    a.download = `${current.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "cover"}_${seq}.png`;
    a.click();
  }, [exportCounter]);

  const handleAddMediaAssetToTimeline = useCallback(
    (asset: WorkspaceMediaAsset) => {
      commitTimelineUpdater((latest) => {
        if (asset.kind === "audio") {
          const end = Number(
            Math.max(1, asset.durationSec ?? latest.durationSec).toFixed(2),
          );
          const nextAudio = [
            ...latest.audioTracks,
            {
              id: `aud_${Date.now().toString(36)}`,
              src: asset.src,
              label: asset.name.slice(0, 60),
              role: "voice" as const,
              start: 0,
              end,
              sourceStart: 0,
              volume: 1,
              lufsTarget: -16,
            },
          ];
          return {
            ...latest,
            audioTracks: nextAudio,
            durationSec: computeTimelineDurationSec(
              { ...latest, audioTracks: nextAudio },
              latest.durationSec,
            ),
          };
        }
        const lastEnd = latest.mediaTrack.length
          ? Math.max(...latest.mediaTrack.map((m) => m.end))
          : 0;
        const dur = Math.max(1, asset.durationSec ?? 4);
        const start = Number(lastEnd.toFixed(3));
        const end = Number((start + dur).toFixed(3));
        const nextMedia: MediaClip[] = [
          ...latest.mediaTrack,
          {
            id: `med_${Date.now().toString(36)}`,
            type: asset.kind === "image" ? "image" : "video",
            src: asset.src,
            label: asset.name.slice(0, 60),
            start,
            end,
            sourceStart: 0,
            opacity: 1,
          },
        ];
        return {
          ...latest,
          mediaTrack: nextMedia,
          durationSec: computeTimelineDurationSec(
            { ...latest, mediaTrack: nextMedia },
            latest.durationSec,
          ),
        };
      }, `添加素材「${asset.name}」至时间线`, true);
    },
    [commitTimelineUpdater],
  );

  const handleImportSrtAsset = useCallback(
    async (asset: WorkspaceMediaAsset) => {
      if (!asset.srtText) return;
      try {
        const res = await fetch("/__motion/storyboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            srt: asset.srtText,
            title: timelineRef.current?.title || asset.name,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          const parsed = TimelineSchema.safeParse(data.timeline);
          if (parsed.success) {
            commitTimeline(parsed.data, `从 ${asset.name} 生成字幕分镜`, true);
            setSelectedId(parsed.data.motionTrack[0]?.id || "");
            setCurrentTime(0);
            return;
          }
        }
      } catch {
        // fallback below
      }
      setAiScriptInput(asset.srtText);
      setShowAiEditModal(true);
    },
    [commitTimeline],
  );

  const downloadTextArtifact = (
    content: string,
    fileName: string,
    mime = "text/plain;charset=utf-8",
  ) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!timeline || !bgmRec || !roughCutPreview || !qcReport) {
    return (
      <div className="motion-loading" role="status">
        正在加载 AI 代码式视频工作台…
      </div>
    );
  }

  // Headless frame-accurate render surface (?t=1.500&render=1)
  if (headlessRender) {
    return (
      <div className="motion-headless-root">
        <MotionStage
          timeline={timeline}
          currentTimeSec={currentTime}
          displayWidth={timeline.width}
          displayHeight={timeline.height}
          playing={false}
        />
      </div>
    );
  }

  const selectedClip = timeline.motionTrack.find((c) => c.id === selectedId);
  const canSplit =
    !!selectedClip &&
    currentTime > selectedClip.start + MIN_CLIP_DURATION_SEC &&
    currentTime < selectedClip.end - MIN_CLIP_DURATION_SEC;

  const activeBgm = timeline.audioTracks.find((a) => a.role === "bgm");

  const handleToggleCueExclude = (cueId: string, startSec: number) => {
    setCurrentTime(startSec);
    setExcludedCueIds((prev) =>
      prev.includes(cueId)
        ? prev.filter((id) => id !== cueId)
        : [...prev, cueId],
    );
  };

  const handleSelectAllFillers = () => {
    const fillerIds = transcriptSegments
      .filter((s) => s.fillers.length > 0)
      .map((s) => s.id);
    setExcludedCueIds((prev) => Array.from(new Set([...prev, ...fillerIds])));
  };

  const handleApplyRoughCut = () => {
    if (roughCutPreview.savedSec <= 0 && roughCutPreview.removedCount === 0) {
      return;
    }
    commitTimeline(
      roughCutPreview.nextTimeline,
      `文稿波纹粗剪（精简 ${roughCutPreview.savedSec.toFixed(1)}s）`,
    );
    setExcludedCueIds([]);
    setCurrentTime(0);
  };

  const handleAiAutoStoryboard = async () => {
    if (!timeline) return;
    const raw = aiScriptInput.trim();
    if (!raw) {
      setAiFeedback("请先输入口播文案或粘贴 SRT 字幕，或点击「填入示例文案」。");
      return;
    }
    // If SRT format, try desktop server storyboard endpoint first
    if (raw.includes("-->")) {
      try {
        const res = await fetch("/__motion/storyboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ srt: raw, title: timeline.title }),
        });
        if (res.ok) {
          const data = await res.json();
          const parsed = TimelineSchema.safeParse(data.timeline);
          if (parsed.success) {
            const packed = packClipsSeamlessly(parsed.data.motionTrack);
            commitTimeline(
              {
                ...parsed.data,
                motionTrack: packed,
                durationSec: Math.max(2, ...packed.map((c) => c.end)),
              },
              "AI SRT 自动剪辑分镜",
            );
            setSelectedId(packed[0]?.id || "");
            setCurrentTime(0);
            setAiFeedback(`✓ 已自动生成 ${packed.length} 个无缝衔接的动效短片`);
            return;
          }
        }
      } catch {
        // Fallback to local parser below
      }
    }

    // Local deterministic script-to-storyboard splitter (3.5s beats, seamless join)
    const lines = raw
      .split(/[\n。！？!?]+/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 2);
    if (!lines.length) {
      setAiFeedback("未识别到有效文案段落。");
      return;
    }
    let cursor = 0;
    const nextClips: MotionClip[] = lines.map((line, idx) => {
      const dur = Number(Math.min(5, Math.max(2.6, line.length * 0.16)).toFixed(2));
      const start = Number(cursor.toFixed(3));
      const end = Number((start + dur).toFixed(3));
      cursor = end;
      const headline = line.slice(0, 10);
      const id = `shot_ai_${String(idx + 1).padStart(2, "0")}`;
      const numMatch = line.match(/(\d+(?:\.\d+)?)\s*(%|倍|x|万|秒)/i);
      if (idx === 0) {
        return {
          id,
          label: `${headline} (开场)`,
          start,
          end,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
          props: {
            ...defaultPropsFor("TitleHook"),
            title: headline,
            subtitle: line.slice(0, 42),
            highlight: headline.slice(0, Math.min(4, headline.length)),
          },
        } as MotionClip;
      }
      if (numMatch) {
        const val = Number(numMatch[1]);
        return {
          id,
          label: `${headline} (数据)`,
          start,
          end,
          component: "DataCounter",
          sfx: { name: "ding", offsetMs: 50, volume: 0.85 },
          props: {
            headline,
            caption: line.slice(0, 48),
            accentColor: "#30d158",
            layout: "bars",
            metrics: [
              {
                label: headline,
                from: 0,
                to: val,
                unit: numMatch[2],
                prefix: "",
                decimals: Number.isInteger(val) ? 0 : 1,
                progress: Math.min(100, Math.max(25, val)),
              },
            ],
          },
        } as MotionClip;
      }
      if (/流程|步骤|架构|链路|管线|工作流/.test(line)) {
        return {
          id,
          label: `${headline} (科技线条)`,
          start,
          end,
          component: "TechFlowDiagram",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.85 },
          props: {
            ...defaultPropsFor("TechFlowDiagram"),
            headline,
          },
        } as MotionClip;
      }
      if (/对比|传统|之前|现在|vs/i.test(line)) {
        return {
          id,
          label: `${headline} (对比)`,
          start,
          end,
          component: "SplitCompare",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.8 },
          props: {
            ...defaultPropsFor("SplitCompare"),
            headline,
            after: {
              badge: "AI 方案",
              title: headline,
              points: [line.slice(0, 32)],
              accentColor: "#30d158",
            },
          },
        } as MotionClip;
      }
      if (idx === lines.length - 1) {
        return {
          id,
          label: `${headline} (金句)`.slice(0, 60),
          start,
          end,
          component: "HighlightQuote",
          sfx: { name: "tap", offsetMs: 40, volume: 0.75 },
          props: {
            ...defaultPropsFor("HighlightQuote"),
            quote: line.slice(0, 200),
            keywords: [headline.slice(0, 4)],
          },
        } as MotionClip;
      }
      return {
        id,
        label: `${headline} (要点)`.slice(0, 60),
        start,
        end,
        component: "KeyPointCard",
        sfx: { name: "pop", offsetMs: 30, volume: 0.85 },
        props: {
          ...defaultPropsFor("KeyPointCard"),
          index: String(idx + 1).padStart(2, "0"),
          title: headline,
          description: line.slice(0, 180),
        },
      } as MotionClip;
    });
    const nextSubs = nextClips.map((c, idx) => ({
      id: `sub_ai_${idx + 1}`,
      start: c.start,
      end: c.end,
      text: lines[idx],
      highlightWords: [lines[idx].slice(0, 5)],
    }));
    runAiVisualSequence(
      "AI 自动剪辑分镜",
      [
        {
          targetSelector: '[data-ai-target="timeline-blade"]',
          badge: "1/3 智能切分",
          detail: `按 3–5 秒节奏切分为 ${nextClips.length} 个动效短片`,
          color: "#0a84ff",
        },
        {
          targetSelector: '[data-ai-target="timeline-lane"]',
          badge: "2/3 匹配组件与音效",
          detail: "自动注入 TitleHook / 概念卡 / 数据增长与 SFX",
          color: "#bf5af2",
        },
        {
          targetSelector: '[data-ai-target="timeline-pack"]',
          badge: "3/3 磁力无缝衔接",
          detail: "首尾 0 缝隙贴合，自动保存版本快照",
          color: "#30d158",
        },
      ],
      () => {
        commitTimelineUpdater(
          (latest) => ({
            ...latest,
            durationSec: computeTimelineDurationSec(
              { ...latest, motionTrack: nextClips, subtitleTrack: nextSubs },
              Math.max(2, cursor),
            ),
            motionTrack: nextClips,
            subtitleTrack: nextSubs,
          }),
          `AI 自动剪辑生成 ${nextClips.length} 个短片`,
          true,
        );
        setSelectedId(nextClips[0]?.id || "");
        setCurrentTime(0);
      },
    );
  };

  const handleAiOneClickClean = () => {
    const current = timelineRef.current;
    if (!current) return;
    const fillerIds = new Set(
      transcriptSegments
        .filter((s) => s.fillers.length > 0)
        .map((s) => s.id),
    );
    const preview = computeRoughCut(current, fillerIds, {
      trimLongPauses: true,
      pauseThresholdSec: 0.8,
      maxPauseSec: 0.35,
    });
    runAiVisualSequence(
      "AI 节奏精简与磁力衔接",
      [
        {
          targetSelector: '[data-ai-target="timeline-blade"]',
          badge: "1/2 剔除语气词与停顿",
          detail: `定位 ${fillerIds.size} 处语气词与长静音（预计精简 ${preview.savedSec.toFixed(1)}s）`,
          color: "#ff9f0a",
        },
        {
          targetSelector: '[data-ai-target="timeline-pack"]',
          badge: "2/2 波纹无缝衔接",
          detail: "自动收拢全部空隙，短片首尾紧贴",
          color: "#30d158",
        },
      ],
      () => {
        commitTimelineUpdater((latest) => {
          const res = computeRoughCut(latest, fillerIds, {
            trimLongPauses: true,
            pauseThresholdSec: 0.8,
            maxPauseSec: 0.35,
          });
          const packedMotion = packClipsSeamlessly(res.nextTimeline.motionTrack);
          const packedMedia = packClipsSeamlessly(res.nextTimeline.mediaTrack);
          return {
            ...res.nextTimeline,
            motionTrack: packedMotion,
            mediaTrack: packedMedia,
            durationSec: computeTimelineDurationSec({
              ...res.nextTimeline,
              motionTrack: packedMotion,
              mediaTrack: packedMedia,
            }),
          };
        }, `AI 一键去语气词并无缝衔接（精简 ${preview.savedSec.toFixed(1)}s）`, true);
        setExcludedCueIds([]);
      },
    );
  };

  const handleAiEditSelectedClip = () => {
    if (!timeline || !selectedClip || !aiClipPrompt.trim()) return;
    const instruction = aiClipPrompt.trim();
    const secMatch = instruction.match(/(\d+(?:\.\d+)?)\s*秒/);
    let nextClip: MotionClip = { ...selectedClip };
    if (secMatch) {
      const targetDur = Math.max(0.8, Math.min(12, Number(secMatch[1])));
      nextClip = {
        ...nextClip,
        end: Number((nextClip.start + targetDur).toFixed(3)),
      };
    }
    if (/数据|指标|增长/.test(instruction) && nextClip.component !== "DataCounter") {
      nextClip = {
        ...nextClip,
        component: "DataCounter",
        props: {
          ...defaultPropsFor("DataCounter"),
          headline: instruction.slice(0, 12),
        },
      } as MotionClip;
    } else if (/对比|分屏/.test(instruction) && nextClip.component !== "SplitCompare") {
      nextClip = {
        ...nextClip,
        component: "SplitCompare",
        props: {
          ...defaultPropsFor("SplitCompare"),
          headline: instruction.slice(0, 12),
        },
      } as MotionClip;
    } else if (/金句|字幕/.test(instruction) && nextClip.component !== "HighlightQuote") {
      nextClip = {
        ...nextClip,
        component: "HighlightQuote",
        props: {
          ...defaultPropsFor("HighlightQuote"),
          quote: instruction.slice(0, 200),
        },
      } as MotionClip;
    } else {
      const props = { ...(nextClip.props as Record<string, unknown>) };
      if ("title" in props) props.title = instruction.slice(0, 24);
      else if ("headline" in props) props.headline = instruction.slice(0, 24);
      else if ("quote" in props) props.quote = instruction.slice(0, 200);
      nextClip = { ...nextClip, props } as MotionClip;
    }
    const targetId = selectedClip.id;
    const targetLabel = selectedClip.label || selectedClip.id;
    const updatedClip = nextClip;
    setAiClipPrompt("");
    runAiVisualSequence(
      `AI 局部优化 · ${targetLabel}`,
      [
        {
          targetSelector: `[data-ai-target="clip-${targetId}"]`,
          badge: "1/2 锁定目标镜头",
          detail: `仅改「${targetLabel}」，保护前后镜头不被破坏`,
          color: "#0a84ff",
        },
        {
          targetSelector: '[data-ai-target="timeline-pack"]',
          badge: "2/2 同步衔接时间轴",
          detail: `应用「${instruction.slice(0, 16)}」并无缝对齐`,
          color: "#30d158",
        },
      ],
      () => {
        commitTimelineUpdater((latest) => {
          const replaced = latest.motionTrack.map((c) =>
            c.id === targetId ? updatedClip : c,
          );
          const packed = packClipsSeamlessly(replaced);
          return {
            ...latest,
            motionTrack: packed,
            durationSec: computeTimelineDurationSec({
              ...latest,
              motionTrack: packed,
            }),
          };
        }, `AI 局部优化镜头 ${targetId}`, true);
      },
    );
  };

  const renderCommand = `node scripts/render_frames.mjs --fps ${timeline.fps} && node scripts/render_video.mjs`;

  return (
    <div
      className="app studio-workspace motion-studio-app"
      data-desktop-platform={desktop?.platform}
    >
      <header className="titlebar">
        <div className="brand">
          <span className="brand-mark">
            <Clapperboard />
          </span>
          <strong>AI Motion Studio</strong>
          <span className="version-badge">APPLE PRO</span>
        </div>

        <div className="motion-topbar-controls">
          <div className="segments" role="group" aria-label="画幅比例">
            <button
              type="button"
              className={timeline.width < timeline.height ? "active" : ""}
              onClick={() =>
                commitTimeline(
                  { ...timeline, width: 1080, height: 1920 },
                  "切换 9:16 竖屏",
                )
              }
            >
              9:16 竖屏
            </button>
            <button
              type="button"
              className={timeline.width > timeline.height ? "active" : ""}
              onClick={() =>
                commitTimeline(
                  { ...timeline, width: 1920, height: 1080 },
                  "切换 16:9 横屏",
                )
              }
            >
              16:9 横屏
            </button>
            <button
              type="button"
              className={timeline.width === timeline.height ? "active" : ""}
              onClick={() =>
                commitTimeline(
                  { ...timeline, width: 1080, height: 1080 },
                  "切换 1:1 方形",
                )
              }
            >
              1:1 方形
            </button>
          </div>

          <select
            aria-label="主题风格"
            value={timeline.theme}
            onChange={(e) =>
              commitTimeline(
                { ...timeline, theme: e.target.value as MotionTheme },
                "切换视觉主题",
              )
            }
          >
            <option value="apple-pro-dark">Apple Pro Dark</option>
            <option value="liquid-glass">Liquid Glass 液态玻璃</option>
            <option value="midnight-cyan">Midnight Cyan 午夜青</option>
            <option value="editorial-light">Editorial Light 浅色极简</option>
          </select>
        </div>

        <div className="titlebar-right">
          <button
            type="button"
            className={simpleMode ? "button primary small" : "button subtle small"}
            title="切换极简模式（隐藏多余高级按钮）与专业模式"
            onClick={() => setSimpleMode((v) => !v)}
          >
            {simpleMode ? "⚡ 极简模式" : "🎛 专业模式"}
          </button>

          {!simpleMode && (
            <span
              className={
                "motion-status-pill " + (validation.issues.length ? "warn" : "ok")
              }
            >
              {validation.issues.length ? (
                <AlertTriangle size={13} />
              ) : (
                <CheckCircle2 size={13} />
              )}
              {validation.issues.length
                ? `${validation.issues.length} 项校验提示`
                : "时间轴校验通过"}
            </span>
          )}

          <span className="motion-sync-state" title="FR-05/FR-08 持续自动保存">
            <RefreshCw size={12} />
            {syncStatus === "saving" ? "正在保存…" : "已自动保存"}
          </span>

          <button
            type="button"
            className="button subtle"
            title="FR-01 返回首页三入口（新创作 / 进行中 / 新手教程）"
            onClick={() => setShowHomeHub(true)}
          >
            ← 首页
          </button>

          <button
            type="button"
            className="button subtle"
            title="FR-05/FR-08 查看与手动创建版本记录"
            onClick={() => {
              commitTimeline(timeline, "手动创建版本记录", true);
              void refreshSnapshots();
            }}
          >
            版本记录
          </button>

          {!simpleMode && (
            <>
              <button
                type="button"
                className="button subtle"
                title="FR-38~40 移动端对话式创作预览"
                onClick={() => setShowMobileModal(true)}
              >
                移动端 Beta
              </button>

              <button
                type="button"
                className="button subtle"
                title="管理项目列表与工作区偏好"
                onClick={() => {
                  handleSaveCurrentProjectToList();
                  void refreshDiskProjects();
                  setShowProjectsModal(true);
                }}
              >
                <FolderOpen size={14} />
                项目 ({Math.max(1, diskProjects.length || savedProjects.length)})
              </button>
            </>
          )}

          <button
            type="button"
            className="button subtle"
            title="查看生产溯源日志与批量导出队列 (F12)"
            onClick={() => setShowBatchModal(true)}
          >
            <Layers size={14} />
            批量与日志
          </button>

          <button
            type="button"
            className="button subtle"
            title="新建空白工程"
            onClick={handleNewBlankProject}
          >
            <Plus size={14} />
            新建空白
          </button>

          <button
            type="button"
            className="button subtle"
            title="切换至 Go/FFmpeg 实拍工程 NLE 模式"
            onClick={() => {
              window.location.search = "?legacy=1";
            }}
          >
            <Film size={14} />
            实拍 NLE
          </button>

          <button
            type="button"
            data-ai-target="ai-trigger"
            className="button motion-ai-primary-btn"
            onClick={() => {
              setAiFeedback("");
              setShowAiEditModal(true);
            }}
          >
            <Sparkles size={14} />
            AI 智能剪辑
          </button>

          <button
            type="button"
            className="button subtle"
            onClick={() => void persistTimeline(timeline, "手动保存工程")}
          >
            <Save size={14} />
            保存快照
          </button>

          <button
            type="button"
            className="button primary"
            onClick={() => setShowRenderModal(true)}
          >
            <Download size={14} />
            渲染导出 MP4
          </button>
        </div>
      </header>

      <div className="shell">
        <main className="main editor-main motion-editor-main">
          <div className="editor-grid">
            {/* Left Sidebar: 6 Motion Components + Transcript Rough Cut + Global Config */}
            <aside className="library motion-library" aria-label="动效组件与文稿粗剪">
              <div className="segments motion-left-tabs apple-segmented" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "media"}
                  className={leftTab === "media" ? "active" : ""}
                  onClick={() => setLeftTab("media")}
                >
                  素材
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "templates"}
                  className={leftTab === "templates" ? "active" : ""}
                  onClick={() => setLeftTab("templates")}
                >
                  模板
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "components"}
                  className={leftTab === "components" ? "active" : ""}
                  onClick={() => setLeftTab("components")}
                >
                  动效
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "transcript"}
                  className={leftTab === "transcript" ? "active" : ""}
                  onClick={() => setLeftTab("transcript")}
                >
                  字幕
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "music"}
                  className={leftTab === "music" ? "active" : ""}
                  onClick={() => setLeftTab("music")}
                >
                  音频
                </button>
              </div>
              {desktop && (
                <div className="motion-desktop-actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => void handleImportMediaDesktop()}
                  >
                    <Upload size={13} />
                    导入音视频
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => void handleImportSubtitleDesktop()}
                  >
                    <FileText size={13} />
                    SRT 自动分镜
                  </button>
                </div>
              )}

              {leftTab === "media" ? (
                <MediaLibraryPanel
                  timeline={timeline}
                  assets={mediaAssets}
                  importErrors={mediaImportErrors}
                  onAssetsAdded={(valid, errors) => {
                    if (valid.length) {
                      setMediaAssets((prev) => [...valid, ...prev]);
                    }
                    setMediaImportErrors(errors);
                  }}
                  onAddAssetToTimeline={handleAddMediaAssetToTimeline}
                  onImportSrtAsset={(asset) => void handleImportSrtAsset(asset)}
                  onTrackObjectUrl={(url) => objectUrlsRef.current.push(url)}
                  onOpenDesktopImport={
                    desktop ? () => void handleImportMediaDesktop() : undefined
                  }
                />
              ) : leftTab === "templates" ? (
                <TemplateGalleryPanel
                  timeline={timeline}
                  revision={revision}
                  onApplyTemplate={handleApplyTemplatePreset}
                  onImportBundle={(imported) => {
                    commitTimeline(imported, "导入 .motion 工程文件", true);
                    setRevision((r) => r + 1);
                    setSelectedId(imported.motionTrack[0]?.id || "");
                    setCurrentTime(0);
                  }}
                />
              ) : leftTab === "components" ? (
                <>
                  <p className="library-subhead">
                    点击组件卡片，立即追加到时间轴并定位调试。
                  </p>

                  <div className="motion-component-list">
                    {COMPONENT_CATALOG.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.type}
                          type="button"
                          className="motion-component-card"
                          onClick={() => handleAddComponent(item.type)}
                        >
                          <span className="motion-component-icon">
                            <Icon size={16} />
                          </span>
                          <div>
                            <strong>{item.name}</strong>
                            <span>{item.desc}</span>
                          </div>
                          <Plus size={14} className="motion-add-glyph" />
                        </button>
                      );
                    })}
                  </div>

                  {/* F07/F09: Freeform Canvas Overlays & Custom frame(t) Code Layers */}
                  <div className="captions-options-box" style={{ marginTop: 10 }}>
                    <strong style={{ fontSize: 12 }}>自由画布图层 &amp; 代码动效 (F07/F09)</strong>
                    <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => handleAddCanvasOverlay("text")}
                      >
                        <Type size={11} /> + 自由文字
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => handleAddCanvasOverlay("sticker")}
                      >
                        <Sparkles size={11} /> + 贴纸角标
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => handleAddCanvasOverlay("image")}
                      >
                        <Layers size={11} /> + 自由图片
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => handleAddCanvasOverlay("customCode")}
                      >
                        <Code2 size={11} /> + frame(t) 代码层
                      </button>
                    </div>
                    {(timeline.canvasOverlays || []).length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                        {(timeline.canvasOverlays || []).map((ov) => (
                          <div key={ov.id} className="caption-edit-card">
                            <div className="row between" style={{ fontSize: 11 }}>
                              <strong>{ov.label || ov.type}</strong>
                              <button
                                type="button"
                                className="motion-media-del"
                                title="移除图层"
                                onClick={() =>
                                  commitTimelineUpdater(
                                    (latest) => ({
                                      ...latest,
                                      canvasOverlays: (latest.canvasOverlays || []).filter(
                                        (x) => x.id !== ov.id,
                                      ),
                                    }),
                                    `移除画布图层 ${ov.id}`,
                                  )
                                }
                              >
                                ×
                              </button>
                            </div>
                            <div className="row" style={{ gap: 4 }}>
                              <input
                                type="text"
                                value={ov.text}
                                onChange={(e) =>
                                  handleUpdateOverlay(ov.id, { text: e.target.value })
                                }
                                style={{ flex: 1, fontSize: 11 }}
                              />
                              <select
                                value={ov.animation}
                                onChange={(e) =>
                                  handleUpdateOverlay(ov.id, {
                                    animation: e.target.value as CanvasOverlay["animation"],
                                  })
                                }
                                style={{ fontSize: 11 }}
                              >
                                <option value="entrance">入场</option>
                                <option value="hold">常驻</option>
                                <option value="exit">退场</option>
                                <option value="loop">循环呼吸</option>
                              </select>
                            </div>
                            {ov.type === "customCode" && (
                              <textarea
                                rows={4}
                                className="mono"
                                style={{ fontSize: 10, marginTop: 4 }}
                                value={ov.code || ""}
                                onChange={(e) =>
                                  handleUpdateOverlay(ov.id, { code: e.target.value })
                                }
                                spellCheck={false}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : leftTab === "transcript" ? (
                <CaptionsPanel
                  timeline={timeline}
                  segments={transcriptSegments}
                  excludedSet={excludedSet}
                  trimLongPauses={trimLongPauses}
                  roughCutPreview={roughCutPreview}
                  onToggleTrimLongPauses={setTrimLongPauses}
                  onToggleCueExclude={handleToggleCueExclude}
                  onSelectAllFillers={handleSelectAllFillers}
                  onApplyRoughCut={handleApplyRoughCut}
                  onUpdateSubtitles={(nextSubs, reason) =>
                    commitTimelineUpdater(
                      (latest) => ({ ...latest, subtitleTrack: nextSubs }),
                      reason,
                    )
                  }
                  onUpdateCaptionOptions={(patch) =>
                    commitTimelineUpdater(
                      (latest) => ({ ...latest, ...patch }),
                      "更新字幕显示与术语配置",
                    )
                  }
                  onRemapWordAnchors={handleRemapWordAnchors}
                  onSeek={(sec) => {
                    setPlaying(false);
                    setCurrentTime(sec);
                  }}
                />
              ) : (
                <div className="motion-bgm-panel">
                  <div className="motion-bgm-rec">
                    <div className="row between">
                      <strong>✨ AI 推荐配乐</strong>
                      <span className="motion-bgm-score">{bgmRec.score}% 匹配</span>
                    </div>
                    <p>{bgmRec.reason}</p>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="button primary"
                        style={{ flex: 1 }}
                        onClick={() => handleApplyBgmPreset(bgmRec.preset, true)}
                      >
                        <Sparkles size={13} />
                        一键配乐并裁剪 ({timeline.durationSec.toFixed(1)}s)
                      </button>
                      <label className="button subtle" style={{ cursor: "pointer" }} title="导入本地 MP3/WAV 并自动裁剪至当前视频时长">
                        <Upload size={13} />
                        <input
                          type="file"
                          accept="audio/*"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImportLocalBgm(f);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {timeline.audioTracks.length > 0 && (
                    <div className="audio-mixer-box">
                      <strong className="audio-mixer-title">独立音轨混音 (F06)</strong>
                      {timeline.audioTracks.map((trk) => (
                        <div key={trk.id} className="audio-mixer-row">
                          <div className="row between">
                            <span>
                              [{trk.role.toUpperCase()}] {trk.label || trk.id}
                            </span>
                            <button
                              type="button"
                              className={`apple-pill-toggle ${trk.muted ? "active" : ""}`}
                              onClick={() =>
                                commitTimelineUpdater(
                                  (latest) => ({
                                    ...latest,
                                    audioTracks: latest.audioTracks.map((a) =>
                                      a.id === trk.id
                                        ? { ...a, muted: !a.muted }
                                        : a,
                                    ),
                                  }),
                                  `切换音轨静音 ${trk.id}`,
                                )
                              }
                            >
                              {trk.muted ? "已静音" : "发声"}
                            </button>
                          </div>
                          <div className="property-grid">
                            <label>
                              淡入 <span>s</span>
                              <input
                                type="number"
                                min={0}
                                max={5}
                                step={0.2}
                                value={trk.fadeInSec ?? 0}
                                onChange={(e) => {
                                  const v = Math.max(0, Math.min(5, Number(e.target.value) || 0));
                                  commitTimelineUpdater(
                                    (latest) => ({
                                      ...latest,
                                      audioTracks: latest.audioTracks.map((a) =>
                                        a.id === trk.id ? { ...a, fadeInSec: v } : a,
                                      ),
                                    }),
                                    `调整音轨淡入 ${v}s`,
                                  );
                                }}
                              />
                            </label>
                            <label>
                              淡出 <span>s</span>
                              <input
                                type="number"
                                min={0}
                                max={5}
                                step={0.2}
                                value={trk.fadeOutSec ?? 0}
                                onChange={(e) => {
                                  const v = Math.max(0, Math.min(5, Number(e.target.value) || 0));
                                  commitTimelineUpdater(
                                    (latest) => ({
                                      ...latest,
                                      audioTracks: latest.audioTracks.map((a) =>
                                        a.id === trk.id ? { ...a, fadeOutSec: v } : a,
                                      ),
                                    }),
                                    `调整音轨淡出 ${v}s`,
                                  );
                                }}
                              />
                            </label>
                          </div>
                          <button
                            type="button"
                            className="button subtle small full"
                            style={{ marginTop: 4 }}
                            onClick={() => void handleMeasureAudio(trk.src)}
                          >
                            FFmpeg 实测响度 (LUFS) &amp; 真峰值
                          </button>
                        </div>
                      ))}
                      {audioMeasureText && (
                        <p className="motion-empty-tip mono" style={{ margin: "4px 0 0", fontSize: 11 }}>
                          {audioMeasureText}
                        </p>
                      )}
                    </div>
                  )}

                  {activeBgm && (
                    <div className="motion-bgm-active">
                      <div className="row between">
                        <span>当前：{activeBgm.label}</span>
                        <button
                          type="button"
                          className="motion-media-del"
                          title="移除背景音乐"
                          onClick={() =>
                            commitTimeline(
                              {
                                ...timeline,
                                audioTracks: timeline.audioTracks.filter(
                                  (a) => a.id !== activeBgm.id,
                                ),
                              },
                              "移除背景音乐",
                            )
                          }
                        >
                          ×
                        </button>
                      </div>
                      <label className="motion-bgm-vol">
                        音量 {Math.round(activeBgm.volume * 100)}%（口播自动避让）
                        <input
                          type="range"
                          min={0.05}
                          max={0.8}
                          step={0.02}
                          value={activeBgm.volume}
                          onChange={(e) => {
                            const vol = Number(e.target.value);
                            commitTimeline(
                              {
                                ...timeline,
                                audioTracks: timeline.audioTracks.map((a) =>
                                  a.id === activeBgm.id
                                    ? { ...a, volume: vol }
                                    : a,
                                ),
                              },
                              "调整背景音乐音量",
                            );
                          }}
                        />
                      </label>
                    </div>
                  )}

                  <div className="motion-bgm-online">
                    <div className="row between">
                      <strong>🌐 在线免版权搜歌 (CC0 / 无版权)</strong>
                      <span className="motion-bgm-score">商用免费</span>
                    </div>
                    <div className="row" style={{ gap: 5 }}>
                      <input
                        type="text"
                        placeholder="输入关键词如 tech / piano / lofi"
                        value={onlineMusicQuery}
                        onChange={(e) => setOnlineMusicQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleSearchOnlineMusic();
                        }}
                      />
                      <button
                        type="button"
                        className="button primary"
                        disabled={onlineMusicLoading}
                        onClick={() => void handleSearchOnlineMusic()}
                      >
                        {onlineMusicLoading ? "搜索中…" : "搜歌"}
                      </button>
                    </div>
                    <div className="motion-bgm-chips">
                      {[
                        { label: "科技电子", q: "electronic tech" },
                        { label: "极简钢琴", q: "minimal piano" },
                        { label: "Lo-Fi", q: "lofi chill" },
                        { label: "史诗推进", q: "cinematic" },
                      ].map((chip) => (
                        <button
                          key={chip.q}
                          type="button"
                          onClick={() => void handleSearchOnlineMusic(chip.q)}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                    {onlineMusicError && (
                      <span className="motion-bgm-err">{onlineMusicError}</span>
                    )}
                    {onlineTracks.length > 0 && (
                      <div className="motion-bgm-list">
                        {onlineTracks.map((tr) => (
                          <div key={tr.id} className="motion-bgm-card">
                            <div className="row between">
                              <strong>{tr.title}</strong>
                              <span className="motion-bgm-score">{tr.license}</span>
                            </div>
                            <span className="motion-bgm-mood">
                              {tr.creator} · {tr.source}
                              {tr.durationSec > 0 ? ` · ${tr.durationSec}s` : ""}
                            </span>
                            <div className="row" style={{ gap: 6, marginTop: 6 }}>
                              <button
                                type="button"
                                className="button subtle"
                                onClick={() =>
                                  handlePreviewOnlineTrack(tr.id, tr.audioUrl)
                                }
                              >
                                {previewBgmId === tr.id ? "停止" : "试听"}
                              </button>
                              <button
                                type="button"
                                className="button"
                                style={{ flex: 1 }}
                                disabled={downloadingTrackId === tr.id}
                                onClick={() => void handleApplyOnlineTrack(tr)}
                              >
                                {downloadingTrackId === tr.id
                                  ? "下载中…"
                                  : "下载并裁剪应用"}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="motion-bgm-links">
                      免版权曲库直达：
                      <a href="https://pixabay.com/music/" target="_blank" rel="noreferrer">Pixabay</a> ·{" "}
                      <a href="https://mixkit.co/free-stock-music/" target="_blank" rel="noreferrer">Mixkit</a> ·{" "}
                      <a href="https://freepd.com/" target="_blank" rel="noreferrer">FreePD (CC0)</a> ·{" "}
                      <a href="https://openverse.org/search/audio/" target="_blank" rel="noreferrer">Openverse</a>
                    </div>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <MusicAggregatorPanel
                      videoDurationSec={timeline.durationSec}
                      onAddMusicTrack={(track) => {
                        const nextAudio = [
                          ...timeline.audioTracks.filter((a) => a.role !== "bgm"),
                          {
                            id: `bgm_${track.source}_${track.source_id}`,
                            role: "bgm" as const,
                            label: `${track.title} · ${track.artist} [${track.license_level}]`,
                            src: track.stream_url || track.preview_url || "",
                            start: 0,
                            end: Math.max(5, timeline.durationSec),
                            volume: 0.35,
                            lufsTarget: -16,
                            fadeOutSec: 2,
                          },
                        ];
                        commitTimeline(
                          { ...timeline, audioTracks: nextAudio },
                          `从 Go 音乐聚合层入轨配乐：${track.title}（${track.license_level} 级）`,
                          true,
                        );
                      }}
                    />
                  </div>

                  <div className="motion-bgm-list">
                    {BGM_LIBRARY.map((preset) => {
                      const isCurrent = activeBgm?.id === `bgm_${preset.id}`;
                      const isPlaying = previewBgmId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          className={"motion-bgm-card" + (isCurrent ? " active" : "")}
                        >
                          <div className="row between">
                            <strong>{preset.name}</strong>
                            <span className="mono">{preset.bpm} BPM</span>
                          </div>
                          <span className="motion-bgm-mood">{preset.mood}</span>
                          <div className="row" style={{ gap: 6, marginTop: 6 }}>
                            <button
                              type="button"
                              className="button subtle"
                              onClick={() => handleTogglePreviewBgm(preset)}
                            >
                              {isPlaying ? "停止试听" : "试听"}
                            </button>
                            <button
                              type="button"
                              className="button"
                              style={{ flex: 1 }}
                              onClick={() => handleApplyBgmPreset(preset, true)}
                            >
                              {isCurrent ? "已应用 ✓" : "自动裁剪并应用"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="motion-global-card">
                <h3>
                  <Code2 size={13} /> 工程全局配置
                </h3>
                <div className="property-grid">
                  <label>
                    帧率 <span>fps</span>
                    <input
                      type="number"
                      min={15}
                      max={60}
                      value={timeline.fps}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        const clampedFps = Math.max(15, Math.min(60, Math.round(raw)));
                        commitTimeline(
                          { ...timeline, fps: clampedFps },
                          "调整帧率",
                        );
                      }}
                    />
                  </label>
                  <label>
                    总时长 <span>秒</span>
                    <input
                      type="number"
                      min={2}
                      step={0.5}
                      value={timeline.durationSec}
                      onChange={(e) =>
                        commitTimeline(
                          {
                            ...timeline,
                            durationSec: Math.max(
                              2,
                              Number(e.target.value) || 10,
                            ),
                          },
                          "调整总时长",
                        )
                      }
                    />
                  </label>
                </div>
                <a
                  className="button subtle full"
                  href="?legacy=1"
                  style={{ marginTop: 8, justifyContent: "center" }}
                >
                  打开原素材剪辑工作台
                </a>
              </div>
            </aside>

            {/* Center Monitor */}
            <section className="preview-column" aria-label="画幅监看器">
              <div className="preview-player">
                <div className="preview-meta">
                  <div className="preview-heading">
                    <strong>实时画布</strong>
                    <span className="preview-source">{timeline.title}</span>
                  </div>
                  <div className="preview-tools">
                    <button
                      type="button"
                      className={`apple-pill-toggle ${showSafeArea ? "active" : ""}`}
                      title="显示标题与字幕安全区参考框"
                      onClick={() => setShowSafeArea((v) => !v)}
                    >
                      安全区
                    </button>
                    <button
                      type="button"
                      className={`apple-pill-toggle ${timeline.hideMotionLayer ? "active" : ""}`}
                      title="隐藏动效层（导出也将不包含动效）"
                      onClick={() =>
                        commitTimeline(
                          {
                            ...timeline,
                            hideMotionLayer: !timeline.hideMotionLayer,
                          },
                          timeline.hideMotionLayer ? "显示动效层" : "隐藏动效层",
                        )
                      }
                    >
                      {timeline.hideMotionLayer ? "已隐藏动效" : "动效可见"}
                    </button>
                    <button
                      type="button"
                      className="apple-pill-toggle"
                      title="切换画幅裁切铺满或黑边留白预览"
                      onClick={() =>
                        commitTimeline(
                          {
                            ...timeline,
                            aspectFitMode:
                              timeline.aspectFitMode === "contain"
                                ? "cover"
                                : "contain",
                          },
                          "切换画幅适配模式",
                        )
                      }
                    >
                      {timeline.aspectFitMode === "contain" ? "黑边留白" : "裁切铺满"}
                    </button>
                    <div className="preview-format">
                      <span>
                        {timeline.width}×{timeline.height}
                      </span>
                      <span>{timeline.fps} fps</span>
                    </div>
                  </div>
                </div>

                <div className="player-stage" ref={stageHostRef}>
                  <div className="motion-stage-frame">
                    <MotionStage
                      timeline={timeline}
                      currentTimeSec={currentTime}
                      displayWidth={stageSize.w}
                      displayHeight={stageSize.h}
                      playing={playing}
                      playbackRate={rate}
                      showSafeArea={showSafeArea}
                      onUpdateOverlay={handleUpdateOverlay}
                    />
                  </div>

                  <div
                    className="player-floating-hud"
                    role="toolbar"
                    aria-label="画布悬浮控制"
                  >
                    <button
                      type="button"
                      className="icon-button"
                      title="上一帧（←）"
                      onClick={() => {
                        setPlaying(false);
                        setCurrentTime((t) =>
                          Math.max(0, t - 1 / timeline.fps),
                        );
                      }}
                    >
                      <SkipBack size={14} />
                    </button>
                    <button
                      type="button"
                      className="player-hud-play"
                      title={playing ? "暂停（空格）" : "播放（空格）"}
                      onClick={() => setPlaying((p) => !p)}
                    >
                      {playing ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="FR-09 全屏预览当前帧"
                      aria-label="全屏预览"
                      onClick={() => {
                        const el = stageHostRef.current;
                        if (!el) return;
                        if (document.fullscreenElement) {
                          void document.exitFullscreen?.();
                        } else {
                          void el.requestFullscreen?.();
                        }
                      }}
                    >
                      ⛶
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="下一帧（→）"
                      onClick={() => {
                        setPlaying(false);
                        setCurrentTime((t) =>
                          Math.min(timeline.durationSec, t + 1 / timeline.fps),
                        );
                      }}
                    >
                      <SkipForward size={14} />
                    </button>
                    {canSplit && selectedClip && (
                      <button
                        type="button"
                        className="player-hud-split"
                        onClick={() => handleSplitAt(selectedClip, currentTime)}
                      >
                        <Sparkles size={13} />
                        <span>在此帧分割</span>
                      </button>
                    )}
                  </div>
                </div>

                {simpleMode && (
                  <div style={{ padding: "8px 12px 0" }}>
                    <SimpleDirectorBar
                      hasMedia={timeline.mediaTrack.length > 0}
                      detectedSilenceCount={detectedSilences.length}
                      lastActionSummary={lastDirectSummary}
                      canUndo={history.length > 0}
                      onUndo={() => handleUndo()}
                      onImportVideo={(file) => {
                        const url = URL.createObjectURL(file);
                        objectUrlsRef.current.push(url);
                        const videoEl = document.createElement("video");
                        videoEl.preload = "metadata";
                        videoEl.src = url;
                        videoEl.onloadedmetadata = () => {
                          const dur = Number(Math.max(2, videoEl.duration || 12).toFixed(2));
                          const w = videoEl.videoWidth || timeline.width;
                          const h = videoEl.videoHeight || timeline.height;
                          const nextTl: MotionTimeline = {
                            ...timeline,
                            title: file.name.replace(/\.[^.]+$/, ""),
                            width: w,
                            height: h,
                            durationSec: dur,
                            aspectFitMode: "cover",
                            motionTrack: [],
                            mediaTrack: [
                              {
                                id: `vid_${Date.now()}`,
                                type: "video",
                                label: file.name,
                                src: url,
                                start: 0,
                                end: dur,
                                sourceStart: 0,
                                opacity: 1,
                              },
                            ],
                          };
                          commitTimeline(nextTl, `导入本地视频：${file.name}`, true);
                          setCurrentTime(0);
                          setLastDirectSummary(`已导入「${file.name}」（${dur}s），正在分析真实波形静音…`);
                          void analyzeMediaFileWaveform(file, dur).then((wf) => {
                            setDetectedSilences(wf.silentSpans);
                            setLastDirectSummary(
                              `已导入「${file.name}」· 真实波形检测到 ${wf.silentSpans.length} 处静音停顿`,
                            );
                          });
                        };
                      }}
                      onExecutePrompt={(prompt) => {
                        const res = executeDirectNaturalCommand(timeline, prompt, {
                          detectedSilences,
                        });
                        runAiVisualSequence(
                          `⚡ ${prompt.slice(0, 22)}`,
                          [
                            {
                              targetSelector: res.targetSelector,
                              badge: "1/2 AI 直接剪辑",
                              detail: res.summary,
                              color: res.color,
                            },
                            {
                              targetSelector: ".motion-stage-frame",
                              badge: "2/2 实时预览生效",
                              detail: "不满意可随时一键撤销",
                              color: "#30d158",
                            },
                          ],
                          () => {
                            commitTimeline(res.timeline, `⚡ ${prompt}`, true);
                            if (res.playbackRate) setRate(res.playbackRate);
                            setLastDirectSummary(res.summary);
                            setCurrentTime(0);
                            setPlaying(true);
                          },
                        );
                      }}
                    />
                  </div>
                )}

                <div className="player-controls">
                  <div className="monitor-scrub-row">
                    <span className="mono monitor-current">
                      {formatClock(currentTime)}
                    </span>
                    <div className="monitor-progress">
                      <div className="monitor-progress-scale">
                        <div
                          className="monitor-progress-track"
                          style={
                            {
                              "--monitor-played": `${(currentTime / Math.max(0.1, timeline.durationSec)) * 100}%`,
                            } as CSSProperties
                          }
                        />
                      </div>
                      <input
                        className="player-scrub"
                        aria-label="播放进度"
                        type="range"
                        min={0}
                        max={timeline.durationSec}
                        step={1 / timeline.fps}
                        value={currentTime}
                        onChange={(e) => {
                          setPlaying(false);
                          setCurrentTime(Number(e.target.value));
                        }}
                      />
                    </div>
                    <span className="mono monitor-duration">
                      {formatClock(timeline.durationSec)}
                    </span>
                  </div>

                  <div className="transport">
                    <div className="playback-buttons">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="上一帧"
                        onClick={() => {
                          setPlaying(false);
                          setCurrentTime((t) =>
                            Math.max(0, t - 1 / timeline.fps),
                          );
                        }}
                      >
                        <SkipBack />
                      </button>
                      <button
                        type="button"
                        className="play-button"
                        aria-label={playing ? "暂停" : "播放"}
                        onClick={() => setPlaying((p) => !p)}
                      >
                        {playing ? <Pause /> : <Play />}
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="下一帧"
                        onClick={() => {
                          setPlaying(false);
                          setCurrentTime((t) =>
                            Math.min(
                              timeline.durationSec,
                              t + 1 / timeline.fps,
                            ),
                          );
                        }}
                      >
                        <SkipForward />
                      </button>
                    </div>
                    <div className="monitor-controls">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={muted ? "取消静音" : "静音预览"}
                        title={muted ? "取消静音" : "静音预览"}
                        onClick={() => setMuted((m) => !m)}
                      >
                        {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                      </button>
                      <select
                        aria-label="倍速播放"
                        value={rate}
                        onChange={(e) => setRate(Number(e.target.value))}
                        style={{ padding: "3px 8px", fontSize: 12 }}
                      >
                        <option value={0.5}>0.5x</option>
                        <option value={1}>1x</option>
                        <option value={1.5}>1.5x</option>
                        <option value={2}>2x</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Right Inspector: Docked AI Chat + Properties + QC & Versions (F01) */}
            <MotionInspector
              timeline={timeline}
              revision={revision}
              selectedClip={selectedClip}
              issues={validation.issues}
              snapshots={snapshots}
              qcReport={qcReport}
              mepReceipts={mepReceipts}
              onSelectClip={setSelectedId}
              onSeek={(sec) => {
                setPlaying(false);
                setCurrentTime(sec);
              }}
              onApproveMepBatch={handleApproveMepBatch}
              onAutoFixQc={handleAutoFixQc}
              onRunDeepMediaQc={() => void handleRunDeepMediaQc()}
              deepQcBusy={deepQcBusy}
              onRollbackReceipt={(id) => void handleRollbackReceipt(id)}
              onUndoSingleOp={(rid, opIdx) => void handleUndoSingleOp(rid, opIdx)}
              onMarkIntentionalGap={handleMarkIntentionalGap}
              onUpdateClip={(updated, originalId) => {
                commitTimelineUpdater(
                  (latest) => updateMotionClipInTimeline(latest, updated, originalId),
                  `更新 ${updated.id}`,
                );
                if (originalId && originalId !== updated.id) {
                  setSelectedId(updated.id);
                }
              }}
              onAutoAlign={() =>
                commitTimelineUpdater(
                  (latest) => autoAlignTimeline(latest),
                  "自动对齐轨道冲突",
                )
              }
              onCreateSnapshot={(reason) =>
                void persistTimeline(timeline, reason, true)
              }
              onRestoreSnapshot={async (id) => {
                const current = timelineRef.current;
                try {
                  const res = await fetch("/__motion/snapshots/restore", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id }),
                  });
                  if (res.ok) {
                    const data = await res.json();
                    const parsed = TimelineSchema.safeParse(data.timeline);
                    if (parsed.success) {
                      if (current) {
                        setHistory((h) => [...h.slice(-29), current]);
                      }
                      setFuture([]);
                      setExcludedCueIds([]);
                      timelineRef.current = parsed.data;
                      setTimeline(parsed.data);
                      setSelectedId(parsed.data.motionTrack[0]?.id || "");
                      lastMtimeRef.current = data.mtimeMs || Date.now();
                      try {
                        localStorage.setItem(
                          LOCAL_STORAGE_KEY,
                          JSON.stringify(parsed.data),
                        );
                      } catch {
                        // ignore
                      }
                      void refreshSnapshots();
                    }
                  }
                } catch {
                  // ignore
                }
              }}
            />
          </div>

          <MotionTimelineBar
            timeline={timeline}
            currentTimeSec={currentTime}
            selectedId={selectedId}
            conflictIds={conflictIds}
            canUndo={history.length > 0}
            canRedo={future.length > 0}
            onSeek={(sec) => {
              setPlaying(false);
              setCurrentTime(Math.min(timeline.durationSec, Math.max(0, sec)));
            }}
            onSelect={setSelectedId}
            onSplitAt={handleSplitAt}
            onMoveClip={handleMoveClip}
            onTrimClip={handleTrimClip}
            onDuplicate={handleDuplicate}
            onDelete={handleDelete}
            onMoveMedia={handleMoveMedia}
            onTrimMedia={handleTrimMedia}
            onSplitMediaAt={handleSplitMediaAt}
            onDeleteMedia={handleDeleteMedia}
            onPackClips={handlePackClips}
            onCloseGap={handleCloseGap}
            onSnapToBeats={() => void handleSnapToBeats()}
            beatsSec={beatsSec}
            onToggleTrackLock={handleToggleTrackLock}
            onOpenAiEdit={() => {
              setAiFeedback("");
              setShowAiEditModal(true);
            }}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        </main>
      </div>

      {showAiEditModal && (
        <Modal
          title="AI 智能自动剪辑工作台"
          onClose={() => setShowAiEditModal(false)}
          className="studio-export-dialog"
        >
          <div className="motion-ai-modal-body">
            {aiFeedback && <div className="motion-ai-feedback">{aiFeedback}</div>}

            {/* Core 3-Step Workflow: Analyze Video -> Review Editing Plan -> Execute */}
            <div className="motion-ai-section motion-ai-plan-section">
              <div className="row between wrap" style={{ gap: 8 }}>
                <strong>1. 无模板 AI 自动分析 → 勾选方案 → 确认执行</strong>
                <div className="row wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="button primary"
                    disabled={analyzingVideo}
                    onClick={() => void handleAnalyzeImportedVideo()}
                  >
                    <Sparkles size={13} />
                    {analyzingVideo ? "FFmpeg 正在扫描…" : "分析工程/本地视频（FFmpeg实测）"}
                  </button>
                  <label className="button subtle" style={{ cursor: "pointer" }}>
                    <Upload size={13} />
                    {analyzingVideo ? "正在分析…" : "选择视频文件"}
                    <input
                      type="file"
                      accept="video/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleAnalyzeLocalVideoFile(file);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="button subtle"
                    onClick={handleAnalyzeDemoVideo}
                  >
                    分析样片预览方案
                  </button>
                </div>
              </div>

              <input
                type="text"
                placeholder="输入剪辑目标（如：快节奏科技口播成片、干货教程精剪）"
                value={videoGoal}
                onChange={(e) => {
                  const nextGoal = e.target.value;
                  setVideoGoal(nextGoal);
                  if (videoAnalysis) {
                    setVideoPlan(buildAiVideoPlan(videoAnalysis, nextGoal));
                  }
                }}
              />

              {videoPlan && videoAnalysis && (
                <div className="motion-plan-card">
                  <div className="motion-plan-summary">
                    <span>{videoPlan.summary}</span>
                    <strong className="mono">
                      {videoPlan.originalDurationSec}s →{" "}
                      {videoPlan.estimatedDurationSec}s
                    </strong>
                  </div>
                  <div className="motion-plan-steps">
                    {videoPlan.steps.map((step) => (
                      <label key={step.id} className="motion-plan-step">
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) =>
                            setVideoPlan((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    steps: prev.steps.map((s) =>
                                      s.id === step.id
                                        ? { ...s, enabled: e.target.checked }
                                        : s,
                                    ),
                                  }
                                : prev,
                            )
                          }
                        />
                        <div>
                          <strong>{step.title}</strong>
                          <span>{step.detail}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="button motion-ai-primary-btn"
                    onClick={handleExecuteVideoPlan}
                  >
                    <Sparkles size={14} />
                    确认并执行 AI 剪辑方案（可视化流光演示）
                  </button>
                </div>
              )}
            </div>

            <div className="motion-ai-section">
              <div className="row between">
                <strong>2. AI 一键文案 / SRT 自动剪辑成片</strong>
                <button
                  type="button"
                  className="button subtle"
                  onClick={() =>
                    setAiScriptInput(
                      "3 分钟做出 Apple 发布会质感短视频！\n传统剪辑需要反复手动对齐关键帧，现在用代码时间轴自动生成。\n渲染效率提升 5 倍，局部修改只重渲染变更片段。\n记住：让 AI 管节奏和动效，你只管创意和表达！",
                    )
                  }
                >
                  填入示例文案
                </button>
              </div>
              <textarea
                rows={4}
                placeholder="粘贴口播文案（按句自动拆分为 3–5 秒动效短片）或直接粘贴 SRT 字幕…"
                value={aiScriptInput}
                onChange={(e) => setAiScriptInput(e.target.value)}
              />
              <div className="row wrap" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => void handleAiAutoStoryboard()}
                >
                  <Sparkles size={14} />
                  一键 AI 自动分镜并无缝衔接
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    if (!timeline) return;
                    const techClips: MotionClip[] = [
                      {
                        id: "shot_tech_01",
                        label: "爆款开场 · 14条AI视频",
                        start: 0,
                        end: 3.5,
                        component: "TitleHook",
                        sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
                        props: {
                          ...defaultPropsFor("TitleHook"),
                          badge: "AI 工业化流水线",
                          title: "上个月用 AI 做了 14 条视频",
                          highlight: "14 条视频",
                          subtitle: "完整科技线条工作流深度拆解",
                        },
                      } as MotionClip,
                      {
                        id: "shot_tech_02",
                        label: "科技线条 · 4步工作流",
                        start: 3.5,
                        end: 9.0,
                        component: "TechFlowDiagram",
                        sfx: { name: "swoosh", offsetMs: 0, volume: 0.85 },
                        props: defaultPropsFor("TechFlowDiagram"),
                      } as MotionClip,
                      {
                        id: "shot_tech_03",
                        label: "数据复盘 · 效率提升",
                        start: 9.0,
                        end: 13.0,
                        component: "DataCounter",
                        sfx: { name: "ding", offsetMs: 60, volume: 0.85 },
                        props: {
                          headline: "单人批量生产力对比",
                          caption: "从脚本到渲染全链路代码自动化",
                          accentColor: "#30d158",
                          layout: "bars",
                          metrics: [
                            {
                              label: "月度稳定出片",
                              from: 0,
                              to: 14,
                              unit: "条",
                              prefix: "",
                              decimals: 0,
                              progress: 92,
                            },
                            {
                              label: "单条剪辑提速",
                              from: 0,
                              to: 5,
                              unit: "倍",
                              prefix: "",
                              decimals: 0,
                              progress: 86,
                            },
                          ],
                        },
                      } as MotionClip,
                      {
                        id: "shot_tech_04",
                        label: "金句收尾",
                        start: 13.0,
                        end: 16.5,
                        component: "HighlightQuote",
                        sfx: { name: "tap", offsetMs: 40, volume: 0.75 },
                        props: {
                          ...defaultPropsFor("HighlightQuote"),
                          quote: "AI 是放大器：用代码生成科技线条与节奏，把时间留给创意和表达。",
                          keywords: ["科技线条", "创意和表达"],
                        },
                      } as MotionClip,
                    ];
                    runAiVisualSequence(
                      "套用「科技线条 AI 批量工作流」模板",
                      [
                        {
                          targetSelector: '[data-ai-target="timeline-lane"]',
                          badge: "1/2 注入科技线条模板",
                          detail: "生成 TitleHook + 科技电路流程图 + 数据对比",
                          color: "#64d2ff",
                        },
                        {
                          targetSelector: '[data-ai-target="timeline-pack"]',
                          badge: "2/2 磁力无缝衔接",
                          detail: "4 段短片 0 缝隙贴合，自动保存快照",
                          color: "#30d158",
                        },
                      ],
                      () => {
                        commitTimelineUpdater(
                          (latest) => ({
                            ...latest,
                            theme: "midnight-cyan",
                            durationSec: 16.5,
                            motionTrack: techClips,
                            subtitleTrack: [
                              {
                                id: "sub_t1",
                                start: 0,
                                end: 3.5,
                                text: "上个月用 AI 做了 14 条视频，今天揭秘完整科技工作流",
                                highlightWords: ["14 条视频", "科技工作流"],
                              },
                              {
                                id: "sub_t2",
                                start: 3.5,
                                end: 9.0,
                                text: "从选题拆解、科技线条动效、侧链混音到局部缓存批量出片",
                                highlightWords: ["科技线条动效", "批量出片"],
                              },
                              {
                                id: "sub_t3",
                                start: 9.0,
                                end: 13.0,
                                text: "单人月产 14 条高质量科技视频，剪辑效率直接提升 5 倍",
                                highlightWords: ["14 条", "5 倍"],
                              },
                              {
                                id: "sub_t4",
                                start: 13.0,
                                end: 16.5,
                                text: "用代码生成科技线条与节奏，把时间留给真正的创意和表达",
                                highlightWords: ["创意和表达"],
                              },
                            ],
                          }),
                          "套用科技线条 AI 批量工作流模板",
                          true,
                        );
                        setSelectedId("shot_tech_02");
                        setCurrentTime(6.2);
                      },
                    );
                  }}
                >
                  一键套用：科技线条 4 步流模板
                </button>
              </div>
            </div>

            <div className="motion-ai-section">
              <strong>3. AI 一键节奏精简 &amp; 磁力衔接</strong>
              <div className="row wrap" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="button"
                  onClick={handleAiOneClickClean}
                >
                  <Sparkles size={14} />
                  一键去语气词与停顿（自动衔接）
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    runAiVisualSequence(
                      "AI 磁力无缝衔接",
                      [
                        {
                          targetSelector: '[data-ai-target="timeline-magnet"]',
                          badge: "1/2 启用磁吸规则",
                          detail: "检测全部短片首尾缝隙与重叠",
                          color: "#ffd60a",
                        },
                        {
                          targetSelector: '[data-ai-target="timeline-pack"]',
                          badge: "2/2 执行无缝衔接",
                          detail: "收拢所有空隙并重算总时长",
                          color: "#30d158",
                        },
                      ],
                      () => handlePackClips(),
                    );
                  }}
                >
                  一键消除缝隙 · 无缝衔接全部短片
                </button>
              </div>
            </div>

            {selectedClip && (
              <div className="motion-ai-section">
                <strong>
                  4. AI 局部调整当前镜头（{selectedClip.label || selectedClip.id}）
                </strong>
                <div className="row" style={{ gap: 8 }}>
                  <input
                    type="text"
                    placeholder="例如：改为 2.5 秒、换成数据增长卡片、标题改为「效率翻倍」"
                    value={aiClipPrompt}
                    onChange={(e) => setAiClipPrompt(e.target.value)}
                  />
                  <button
                    type="button"
                    className="button primary"
                    disabled={!aiClipPrompt.trim()}
                    onClick={handleAiEditSelectedClip}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {showRenderModal && (
        <Modal
          title="导出 1080P MP4 · 桌面离屏渲染与 -16 LUFS 混音"
          onClose={() => !rendering && setShowRenderModal(false)}
          className="studio-export-dialog"
        >
          <div className="modal-description">
            桌面端内置 Electron 离屏帧管道直连
            FFmpeg（无需安装外部浏览器），同步混入多轨音轨、转场 SFX 并执行 `-16
            LUFS` 响度标准化。
          </div>

          {/* Export Format Options: Aspect Ratio, Crop/Padding Preview, SRT & EDL (F10) */}
          {coverHorizontal && (
            <div
              data-testid="cover-designer-preview"
              style={{
                padding: "8px 12px",
                marginBottom: 10,
                borderRadius: 8,
                background: "rgba(99,102,241,0.12)",
                fontSize: 12,
              }}
            >
              <div className="row between wrap" style={{ gap: 8 }}>
                <span>
                  横版封面 ({coverHorizontal.width}×{coverHorizontal.height})：标题「{coverHorizontal.titleText}」· 取帧 {coverHorizontal.sourceFrameSec}s
                </span>
                <button
                  type="button"
                  className="button primary small"
                  onClick={() => setCoverVertical(generateMatchingPortraitCover(coverHorizontal))}
                >
                  满意，同风格生成竖版 (9:16)
                </button>
              </div>
              {coverVertical && (
                <div style={{ marginTop: 4, color: "#34d399" }}>
                  已生成同风格竖版封面 ({coverVertical.width}×{coverVertical.height})：风格 {coverVertical.styleId} · 标题「{coverVertical.titleText}」
                </div>
              )}
            </div>
          )}
          <div className="export-format-bar">
            <div className="apple-segmented small">
              <button
                type="button"
                className={timeline.width < timeline.height ? "active" : ""}
                onClick={() =>
                  commitTimeline({ ...timeline, width: 1080, height: 1920 }, "导出画幅 9:16")
                }
              >
                9:16 竖屏
              </button>
              <button
                type="button"
                className={timeline.width >= timeline.height ? "active" : ""}
                onClick={() =>
                  commitTimeline({ ...timeline, width: 1920, height: 1080 }, "导出画幅 16:9")
                }
              >
                16:9 横屏
              </button>
            </div>
            <div className="apple-segmented small">
              <button
                type="button"
                className={timeline.aspectFitMode !== "contain" ? "active" : ""}
                onClick={() =>
                  commitTimeline({ ...timeline, aspectFitMode: "cover" }, "裁切铺满")
                }
              >
                裁切铺满
              </button>
              <button
                type="button"
                className={timeline.aspectFitMode === "contain" ? "active" : ""}
                onClick={() =>
                  commitTimeline({ ...timeline, aspectFitMode: "contain" }, "黑边留白")
                }
              >
                黑边留白
              </button>
            </div>
            <button
              type="button"
              className="button small"
              onClick={() => {
                const seq = String(exportCounter).padStart(2, "0");
                setExportCounter((n) => n + 1);
                downloadTextArtifact(
                  exportSrtFromTimeline(timeline),
                  `${timeline.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "captions"}_${seq}.srt`,
                );
              }}
            >
              <FileText size={12} /> 导出 SRT
            </button>
            <button
              type="button"
              className="button small"
              onClick={() => {
                const seq = String(exportCounter).padStart(2, "0");
                setExportCounter((n) => n + 1);
                downloadTextArtifact(
                  exportEdlFromTimeline(timeline),
                  `${timeline.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "project"}_${seq}.edl.json`,
                  "application/json;charset=utf-8",
                );
              }}
            >
              <Code2 size={12} /> 导出 EDL 2.0
            </button>
            <button
              type="button"
              className="button small"
              onClick={handleExportCoverPng}
            >
              <Download size={12} /> 导出封面 PNG
            </button>
            <button
              type="button"
              className="button small"
              onClick={() => {
                const h = generateLandscapeCover(timeline, "editorial-gold");
                setCoverHorizontal(h);
                setCoverVertical(null);
              }}
            >
              设计封面（横→竖）
            </button>
            <select
              aria-label="平台音量标准"
              value={exportPlatform}
              onChange={(e) => setExportPlatform(e.target.value as PlatformPresetId)}
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              {(Object.keys(PLATFORM_EXPORT_PRESETS) as PlatformPresetId[]).map((pid) => {
                const p = PLATFORM_EXPORT_PRESETS[pid];
                return (
                  <option key={pid} value={pid}>
                    {p.name} ({p.targetLufs} LUFS / 不破音)
                  </option>
                );
              })}
            </select>
            <select
              aria-label="导出帧率"
              value={timeline.fps}
              onChange={(e) =>
                commitTimeline({ ...timeline, fps: Number(e.target.value) || 30 }, "设置导出帧率")
              }
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
            <select
              aria-label="导出分辨率"
              value={exportResolution}
              onChange={(e) =>
                setExportResolution(e.target.value as "720p" | "1080p" | "4k")
              }
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value="720p">720p 轻量</option>
              <option value="1080p">1080p 全高清</option>
              <option value="4k">4K 超清</option>
            </select>
            <select
              aria-label="导出格式"
              value={exportFormat}
              onChange={(e) =>
                setExportFormat(
                  e.target.value as "mp4" | "wav" | "gif" | "project",
                )
              }
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value="mp4">MP4 (H.264/AAC)</option>
              <option value="wav">纯音频 WAV</option>
              <option value="gif">动态 GIF</option>
              <option value="project">.motion 工程包 (composition.html)</option>
            </select>
            <select
              aria-label="发布响度预设"
              value={exportLufsTarget}
              onChange={(e) => setExportLufsTarget(Number(e.target.value))}
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value={-16}>B站 / YouTube / 播客 (-16 LUFS)</option>
              <option value={-14}>抖音 / Reels / Shorts (-14 LUFS)</option>
            </select>
            <button
              type="button"
              className="button subtle small"
              disabled={deepQcBusy}
              onClick={() => void handleRunDeepMediaQc()}
            >
              {deepQcBusy ? "FFmpeg 检测中…" : "FFmpeg 深度质检"}
            </button>
          </div>

          {/* FR-35: Aspect letterbox ratio + upscale warnings + project export */}
          {(() => {
            const targetW =
              exportResolution === "4k"
                ? timeline.width >= timeline.height
                  ? 3840
                  : 2160
                : exportResolution === "720p"
                  ? timeline.width >= timeline.height
                    ? 1280
                    : 720
                  : timeline.width;
            const targetH =
              exportResolution === "4k"
                ? timeline.width >= timeline.height
                  ? 2160
                  : 3840
                : exportResolution === "720p"
                  ? timeline.width >= timeline.height
                    ? 720
                    : 1280
                  : timeline.height;
            const fitMode =
              timeline.aspectFitMode === "contain" ? "contain" : "cover";
            const warn = evaluateExportWarnings({
              projectWidth: timeline.width,
              projectHeight: timeline.height,
              targetWidth: targetW,
              targetHeight: targetH,
              fitMode,
            });
            return (
              <>
                {warn.letterboxWarning && (
                  <div className="media-error-box" style={{ marginBottom: 8 }}>
                    <span>⚠️ {warn.letterboxWarning}</span>
                  </div>
                )}
                {warn.upscaleWarning && (
                  <div className="media-error-box" style={{ marginBottom: 8 }}>
                    <span>⚠️ {warn.upscaleWarning}</span>
                  </div>
                )}
                {exportFormat === "project" && (
                  <button
                    type="button"
                    className="button primary"
                    style={{ marginBottom: 10 }}
                    onClick={() => {
                      const html = generateCompositionHtml(timeline);
                      const blob = new Blob([html], {
                        type: "text/html;charset=utf-8",
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${timeline.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}_composition.html`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    <Download size={14} /> 导出可读工程文件 (composition.html)
                  </button>
                )}
              </>
            );
          })()}

          {/* Pre-Export Automated Safety & QC Gate */}
          <div
            className={`export-qc-gate ${
              qcReport.canExportSafely
                ? qcReport.warnings > 0
                  ? "warn"
                  : "pass"
                : "block"
            }`}
          >
            <div className="export-qc-gate-head">
              {qcReport.canExportSafely ? (
                <CheckCircle2 size={16} />
              ) : (
                <AlertTriangle size={16} />
              )}
              <div>
                <strong>
                  {qcReport.canExportSafely
                    ? `导出前安全质检通过（${qcReport.score}/100）`
                    : `质检拦截：发现 ${qcReport.blockers} 项音画/轨道严重冲突，已暂停导出`}
                </strong>
                <span>
                  检查项：黑屏空隙 · 轨道重叠 · 音画同步 · 响度削波 · 落盘素材安全
                </span>
              </div>
            </div>
            {qcReport.findings.length > 0 && (
              <ul className="export-qc-list">
                {qcReport.findings.slice(0, 4).map((f) => (
                  <li key={f.id}>
                    <strong>[{f.severity === "blocker" ? "阻断" : "提示"}]</strong>{" "}
                    {f.title} — {f.detail}
                  </li>
                ))}
              </ul>
            )}
            {qcReport.findings.some((f) => f.autoFixable) && (
              <button
                type="button"
                className="button primary small"
                onClick={() => handleAutoFixQc()}
              >
                一键自动修复并解锁安全导出
              </button>
            )}
          </div>

          {desktop ? (
            <div className="motion-render-box">
              {renderProgress && (
                <div className="motion-render-progress">
                  <span>
                    {renderProgress.stage} ({renderProgress.percent}%)
                  </span>
                  <progress value={renderProgress.percent} max={100} />
                </div>
              )}
              {renderError && <p className="warning">{renderError}</p>}
              {renderOutputPath && (
                <div className="row between wrap">
                  <span className="success-text mono small">
                    已导出：{renderOutputPath}
                  </span>
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      void desktop.revealInFolder(renderOutputPath)
                    }
                  >
                    <FolderOpen size={14} />
                    在文件夹中显示
                  </button>
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="button primary"
                  style={{ flex: 1 }}
                  disabled={rendering || !qcReport.canExportSafely}
                  onClick={() => void handleNativeExportMp4()}
                >
                  <Download size={14} />
                  {!qcReport.canExportSafely
                    ? "请先修复阻断质检项后再导出"
                    : rendering
                      ? "正在离屏渲染与编码…"
                      : `选择保存位置并直接导出 ${exportFormat.toUpperCase()}`}
                </button>
                {rendering && desktop.cancelRender && (
                  <button
                    type="button"
                    className="button subtle"
                    onClick={() => void desktop.cancelRender?.()}
                  >
                    取消导出
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="motion-render-box">
              <pre className="mono">{renderCommand}</pre>
              <button
                type="button"
                className="button primary"
                onClick={async () => {
                  const ok = await copyText(renderCommand);
                  if (ok) {
                    setCopiedCmd(true);
                    if (copiedCmdTimerRef.current !== null) {
                      window.clearTimeout(copiedCmdTimerRef.current);
                    }
                    copiedCmdTimerRef.current = window.setTimeout(() => {
                      copiedCmdTimerRef.current = null;
                      setCopiedCmd(false);
                    }, 1800);
                  }
                }}
              >
                {copiedCmd ? "已复制命令 ✓" : "复制 CLI 渲染命令"}
              </button>
            </div>
          )}
        </Modal>
      )}

      {showProjectsModal && (
        <Modal
          title="项目列表与工作区偏好 (F01 / F12)"
          onClose={() => setShowProjectsModal(false)}
          className="studio-export-dialog"
        >
          <div className="projects-modal-body">
            <div className="row between wrap" style={{ gap: 8 }}>
              <strong>已保存项目 ({savedProjects.length})</strong>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="button small"
                  onClick={handleSaveCurrentProjectToList}
                >
                  <Save size={12} /> 保存当前工程到列表
                </button>
                <button
                  type="button"
                  className="button primary small"
                  onClick={() => {
                    handleNewBlankProject();
                    setShowProjectsModal(false);
                  }}
                >
                  <Plus size={12} /> 新建空白项目
                </button>
              </div>
            </div>
            <div className="projects-list">
              {diskProjects.length > 0 &&
                diskProjects.map((dp) => (
                  <div key={`disk-${dp.id}`} className="project-row-card">
                    <div>
                      <strong>
                        {dp.title} {dp.id === activeDiskProjectId ? "（当前）" : ""}
                      </strong>
                      <span className="mono">
                        磁盘工程 · {dp.width}×{dp.height} · {dp.durationSec.toFixed(1)}s ·{" "}
                        {new Date(dp.updatedAt).toLocaleString("zh-CN")}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button small"
                      disabled={dp.id === activeDiskProjectId}
                      onClick={() => {
                        void handleSwitchDiskProject(dp.id);
                        setShowProjectsModal(false);
                      }}
                    >
                      {dp.id === activeDiskProjectId ? "打开中" : "切换"}
                    </button>
                  </div>
                ))}
              {savedProjects.map((proj) => (
                <div key={proj.id} className="project-row-card">
                  <div>
                    <strong>{proj.name}</strong>
                    <span className="mono">
                      {proj.timeline.width}×{proj.timeline.height} ·{" "}
                      {proj.timeline.durationSec.toFixed(1)}s ·{" "}
                      {new Date(proj.updatedAt).toLocaleString("zh-CN")}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button small"
                    onClick={() => {
                      commitTimeline(proj.timeline, `打开项目 ${proj.name}`, true);
                      setSelectedId(proj.timeline.motionTrack[0]?.id || "");
                      setCurrentTime(0);
                      setShowProjectsModal(false);
                    }}
                  >
                    打开
                  </button>
                </div>
              ))}
            </div>
            <div className="workspace-prefs-card">
              <strong>工作区全局偏好（新建项目自动继承，单项目可覆盖）</strong>
              <div className="property-grid">
                <label>
                  默认主题
                  <select
                    value={workspacePrefs.defaultTheme}
                    onChange={(e) =>
                      handleUpdateWorkspacePrefs({
                        defaultTheme: e.target.value as MotionTheme,
                      })
                    }
                  >
                    <option value="apple-pro-dark">Apple Pro Dark</option>
                    <option value="midnight-cyan">Midnight Cyan</option>
                    <option value="liquid-glass">Liquid Glass</option>
                    <option value="editorial-light">Editorial Light</option>
                  </select>
                </label>
                <label>
                  默认强调色
                  <input
                    type="color"
                    value={workspacePrefs.defaultAccentColor}
                    onChange={(e) =>
                      handleUpdateWorkspacePrefs({
                        defaultAccentColor: e.target.value,
                      })
                    }
                  />
                </label>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {showBatchModal && (
        <Modal
          title="批量导出队列与生产溯源日志 (F12)"
          onClose={() => setShowBatchModal(false)}
          className="studio-export-dialog"
        >
          <BatchWorkflowPanel
            projectTitle={timeline.title}
            onRunSingleExportJob={handleRunBatchExportJob}
          />
        </Modal>
      )}

      {showHomeHub && (
        <div className="adudir-home-overlay">
          <HomeHub
            projects={
              diskProjects.length > 0
                ? diskProjects.map((p) => ({
                    id: p.id,
                    title: p.title,
                    updatedAt: p.updatedAt,
                    clipCount: 0,
                    durationSec: p.durationSec,
                  }))
                : savedProjects.map((p) => ({
                    id: p.id,
                    title: p.timeline.title,
                    updatedAt: p.updatedAt,
                    clipCount: p.timeline.motionTrack.length,
                    durationSec: p.timeline.durationSec,
                  }))
            }
            onStartFromIdea={(idea) => {
              setAiScriptInput(idea);
              setShowHomeHub(false);
              setShowAiEditModal(false);
              const bestPreset =
                recommendBgmForTimeline(timeline).preset || BGM_LIBRARY[0];
              const baseTpl =
                /知识|教程|科普/.test(idea)
                  ? MOTION_TEMPLATES.find((t) => t.category.includes("科普") || t.category.includes("教程")) || MOTION_TEMPLATES[0]
                  : MOTION_TEMPLATES[0];
              const builtPart = baseTpl.build(idea);
              const builtBase: MotionTimeline = {
                ...timeline,
                title: idea.slice(0, 32),
                width: builtPart.width,
                height: builtPart.height,
                theme: builtPart.theme,
                motionTrack: builtPart.motionTrack,
                subtitleTrack: builtPart.subtitleTrack,
                durationSec: Math.max(
                  6,
                  ...builtPart.motionTrack.map((c) => c.end),
                ),
              };
              const finalTimeline = applyBgmToTimeline(builtBase, bestPreset);
              runAiVisualSequence(
                `⚡ AI 直接执行：${idea.slice(0, 22)}`,
                [
                  {
                    targetSelector: '[data-ai-target="timeline-lane"]',
                    badge: "1/4 智能分镜与大字动效",
                    detail: `已按「${idea.slice(0, 18)}」排布 ${builtPart.motionTrack.length} 个镜头`,
                    color: "#0a84ff",
                  },
                  {
                    targetSelector: '[data-ai-target="timeline-pack"]',
                    badge: "2/4 磁力无隙自动对齐",
                    detail: "消除全部空隙并逐帧对齐字幕与动效层",
                    color: "#bf5af2",
                  },
                  {
                    targetSelector: ".pro-lane.audio",
                    badge: "3/4 自动配乐与人声避让",
                    detail: `已匹配「${bestPreset.name}」并铺满全片 + 结尾淡出`,
                    color: "#ff9f0a",
                  },
                  {
                    targetSelector: ".motion-stage-frame",
                    badge: "4/4 自检完成，立即预览",
                    detail: "所有改动均可单步撤销或回滚版本",
                    color: "#30d158",
                  },
                ],
                () => {
                  commitTimeline(finalTimeline, `⚡ AI 一句话直接出片：${idea}`, true);
                  setSelectedId(finalTimeline.motionTrack[0]?.id || "");
                  setCurrentTime(0);
                  setPlaying(true);
                },
              );
            }}
            onNewBlankProject={() => {
              handleNewBlankProject();
              setShowHomeHub(false);
            }}
            onOpenProject={(id) => {
              const found = savedProjects.find((p) => p.id === id);
              if (found) {
                commitTimeline(
                  found.timeline,
                  `打开项目：${found.timeline.title}`,
                  true,
                );
              }
              setShowHomeHub(false);
            }}
            onApplyTemplate={(tpl) => {
              const builtPart = tpl.build(timeline.title);
              const built: MotionTimeline = {
                ...timeline,
                width: builtPart.width,
                height: builtPart.height,
                theme: builtPart.theme,
                motionTrack: builtPart.motionTrack,
                subtitleTrack: builtPart.subtitleTrack,
                durationSec: Math.max(
                  2,
                  ...builtPart.motionTrack.map((c) => c.end),
                ),
              };
              commitTimeline(
                built,
                `从模板「${tpl.name}」新建工程（原模板只读保护）`,
                true,
              );
              setSelectedId(built.motionTrack[0]?.id || "");
              setCurrentTime(0);
              setShowHomeHub(false);
            }}
            onImportFiles={(files) => {
              const first = files[0];
              if (first && first.type.startsWith("video/")) {
                void handleAnalyzeLocalVideoFile(first);
              }
              setShowHomeHub(false);
            }}
            onEnterEditor={() => setShowHomeHub(false)}
          />
        </div>
      )}

      {showMobileModal && (
        <Modal
          title="移动端对话式创作预览 (Beta · FR-38~40)"
          onClose={() => setShowMobileModal(false)}
          className="studio-export-dialog"
        >
          <div className="mobile-companion-preview">
            <div className="mobile-steps-row">
              {["1 想法/素材", "2 整理内容", "3 查看草稿", "4 对话修改", "5 确认导出"].map(
                (label, idx) => (
                  <button
                    key={label}
                    type="button"
                    className={
                      "director-prefill-pill" +
                      (mobileDraftStep === idx ? " active" : "")
                    }
                    onClick={() => setMobileDraftStep(idx)}
                  >
                    {label}
                  </button>
                ),
              )}
            </div>
            <p className="hint">
              原片优先留在本地设备（FR-39）；无需专业时间线，对话中即可查看草稿、反馈修改并确认导出。
            </p>
            <div className="row" style={{ gap: 8 }}>
              <input
                type="text"
                style={{ flex: 1 }}
                placeholder="例如：用这些片段做一个 30 秒咖啡店 Vlog"
                value={mobileIdea}
                onChange={(e) => setMobileIdea(e.target.value)}
              />
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  setMobileDraftStep((s) => Math.min(4, s + 1));
                  if (mobileDraftStep >= 3) {
                    setShowMobileModal(false);
                    setShowRenderModal(true);
                  }
                }}
              >
                {mobileDraftStep >= 3 ? "确认导出 →" : "下一步 →"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      <AiActionOverlay run={aiVisualRun} />
    </div>
  );
}
