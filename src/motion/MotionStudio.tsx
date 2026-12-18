import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";
import type { ZodType } from "zod";
import {
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Code2,
  Columns2,
  Download,
  Film,
  Layers,
  Maximize,
  Minimize,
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
  History,
  ChevronDown,
} from "lucide-react";
import { api } from "../ui/api";
import { SFX_LIBRARY, sfxSource } from "../shared/sfxLibrary";
import { WorkbenchRecording } from "./panels/WorkbenchRecording";
import { useMotionDucking, useMotionPreviewAudio } from "./useMotionPreviewAudio";
import {
  getDesktopBridge,
  type ExportAspect,
  type ExportFit,
  type ExportResolution,
  type ProjectExportResult,
  type ProjectInspection,
  type RenderProgressPayload,
  type RenderQualityReport,
} from "./desktopBridge";
import { containedAreaFraction, prepareMotionExport, type ExportFormat } from "./exportSettings";
import type { CoverStyle } from "./coverDesign";
import { HighlightNarration, type NarrationInput } from "./panels/HighlightNarration";
import { CoverDesigner } from "./panels/CoverDesigner";
import { CANVAS_LIBRARY, CanvasLibraryPanel, type CanvasLibraryItem } from "./panels/CanvasLibraryPanel";
import {
  MIN_CLIP_DURATION_SEC,
  autoAlignTimeline,
  defaultPropsFor,
  TimelineSchema,
  BeatGridSchema,
  type BeatGrid,
  validateTimeline,
  type CanvasOverlay,
  type CaptionStyle,
  type LockedTracks,
  type MediaClip,
  type MotionClip,
  type MotionComponentType,
  type MotionTheme,
  type MotionTimeline,
  type SfxName,
  SfxNameSchema,
} from "./schema";
import {
  BGM_LIBRARY,
  applyBgmToTimeline,
  recommendBgmForTimeline,
  type BgmPreset,
} from "../shared/bgmLibrary";
import { MotionStage } from "./components/MotionStage";
import { paintMotionVideoFrames } from "./components/MotionVideoFrame";
import { getMotionFrame, mediaAspectFit, motionFrameSignature, prepareRenderImages } from "./renderFrames";
import { CaptionGenerationResultSchema, type CaptionGenerationInput } from "./captionGeneration";
import { MotionInspector } from "./MotionInspector";
import { placeMediaAsset } from "./mediaPlacement";
import { ProjectHome, type DiskProjectEntry } from "./panels/ProjectHome";
import type { DirectorStartCommand } from "./panels/DirectorAgentPanel";
import { motionAppearanceOf, preferredMotionProps, type WorkspacePreferences } from "./stylePreferences";
import type { CustomMotionDraft } from "./panels/CustomMotionCodeEditor";
import { CanvasOverlayProperties } from "./panels/CanvasOverlayProperties";
import { applyCanvasOverlayEdit, type CanvasOverlayEdit } from "./canvasOverlayActions";
import { VersionComparisonDialog } from "./panels/VersionComparisonDialog";
import {
  readSavedProjectTimeline,
  readVersionResponse,
  InsertIntroResultSchema,
  RestoredVersionTimelineSchema,
  SavedVersionTimelineSchema,
  SnapshotMetaSchema,
  TalkingHeadResultSchema,
  type SnapshotEntry,
  type VersionComparison,
  type VersionTarget,
} from "./versions";
import { MotionTimelineBar } from "./MotionTimeline";
import type { EditClipGain } from "./TimelineAudioClip";
import { assertAudioEditAllowed, AudioTrackLockedError, createVideoOriginalAudio } from "./linkedAudio";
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
  type TimelineGapTrack,
  updateMotionClipInTimeline,
} from "./timelineActions";
import {
  AiActionOverlay,
  type AiVisualRun,
  type AiVisualStep,
} from "./AiActionOverlay";
import { mepFollowSteps, type MepFollowStep } from "./mepFollow";
import { useMepFollow } from "./useMepFollow";
import { CaptionsPanel } from "./panels/CaptionsPanel";
import { AudioBalancePanel } from "./panels/AudioBalancePanel";
import { AudioBalanceResultSchema } from "./audioBalance";
import {
  MediaLibraryPanel,
  MEDIA_LIBRARY_DRAG,
  tryUploadToDisk,
  fileToBase64,
  workspaceMediaAsset,
  type BatchImportError,
  type WorkspaceMediaAsset,
} from "./panels/MediaLibraryPanel";
import { TemplateGalleryPanel } from "./panels/TemplateGalleryPanel";
import type { PhotoStoryInput } from "../shared/photoStory";
import type { BatchQueueJob } from "./exportQueue";
import {
  applyMepBatch,
  MepBatchRequestSchema,
  previewMepBatch,
  type MepAuditReceipt,
  type MepBatchRequest,
  type MepPreviewResult,
} from "../shared/mepProtocol";
import type { VideoEditBrief } from "../shared/semanticHighlights";
import {
  buildQcAutoFixMepBatch,
  runTimelineQc,
  type TimelineQcReport,
} from "../shared/motionQc";
import {
  exportEdlFromTimeline,
  exportSrtFromTimeline,
} from "../shared/motionTemplates";
import { DEFAULT_CUSTOM_MOTION_CODE } from "../shared/customMotionLayer";

interface SavedProjectEntry {
  id: string;
  name: string;
  updatedAt: string;
  timeline: MotionTimeline;
}

const WorkspacePreferencesPanel = lazy(() => import("./panels/WorkspacePreferencesPanel"));
const ProjectPackagesPanel = lazy(() => import("./panels/ProjectPackagesPanel").then(({ ProjectPackagesPanel }) => ({
  default: ProjectPackagesPanel,
})));

const BatchWorkflowPanel = lazy(() => import("./panels/BatchWorkflowPanel").then(({ BatchWorkflowPanel }) => ({
  default: BatchWorkflowPanel,
})));

const PROJECTS_STORAGE_KEY = "ai-motion-studio:projects-v1";
const PREFS_STORAGE_KEY = "ai-motion-studio:prefs-v1";
const LIBRARY_TABS = [
  { name: "素材分类", entries: [["media", "素材"], ["music", "音频"], ["sfx", "音效"], ["stickers", "贴纸"], ["text", "文本"]] },
  { name: "剪辑工具", entries: [["templates", "模板"], ["components", "动效"], ["transcript", "字幕"]] },
] as const;

type LibraryTab = typeof LIBRARY_TABS[number]["entries"][number][0];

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

function HighlightReviewPanel({
  review, frame, error, saving, countdown, onSelect, onOriginal, onResult, onDismiss, onConfirm, onRevise,
  narrationBusy, onNarrationOpen, onNarrationPrepare,
}: {
  review: { batch: MepBatchRequest; preview: MepPreviewResult };
  frame?: number;
  error: string;
  saving: boolean;
  countdown?: number;
  narrationBusy: boolean;
  onNarrationOpen: () => void;
  onNarrationPrepare: (input: NarrationInput) => void;
  onSelect: (id: string, keep: boolean) => void;
  onRevise: () => void;
  onOriginal: (time: number) => void;
  onResult: (time: number) => void;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const operation = review.batch.ops.find((entry) => entry.op === "keepSemanticHighlights");
  if (!operation) return null;
  const selected = operation.selected.filter(({ id }) => !operation.selectedIds || operation.selectedIds.includes(id));
  let sourcePosition = operation.scope.start;
  const removed: Array<[number, number]> = [];
  for (const segment of [...selected].sort((a, b) => a.start - b.start)) {
    if (segment.start - sourcePosition > 0.001) removed.push([sourcePosition, segment.start]);
    sourcePosition = segment.end;
  }
  if (operation.scope.end - sourcePosition > 0.001) removed.push([sourcePosition, operation.scope.end]);
  let resultPosition = operation.scope.start;
  const retained = operation.selected.map((segment) => {
    const keep = selected.includes(segment);
    const position = keep ? resultPosition : undefined;
    if (keep) resultPosition += segment.end - segment.start;
    return { ...segment, position, keep };
  });

  return (
    <section className="motion-highlight-review" aria-label="剪辑方案审阅">
      <div className="row between wrap">
        <strong>{operation.brief?.template === "talking-head" ? "口播精剪" : "精彩剪辑"} · 剪辑方案</strong>
        <span aria-live="polite">{frame === undefined ? "原片预览" : "方案画面预览"}</span>
        <span className="mono">{formatClock(review.preview.durationBeforeSec)} → {formatClock(review.preview.durationAfterSec)}</span>
      </div>
      {operation.coverage && (
        <div>已抽样 {operation.coverage.sampledCandidates} / {operation.coverage.totalCandidates} 个候选，每段 2 帧</div>
      )}
      {operation.brief && (
        <div className="motion-review-instruction">
          {operation.brief.transition === "fade" ? "片段入场淡入" : "硬切"}
          {operation.brief.prompt && <span> · {operation.brief.prompt}</span>}
        </div>
      )}
      <div className="motion-cut-map" aria-label="原片保留和拟删区间">
        {selected.map((segment) => (
          <button key={segment.id} type="button" className="motion-cut-map-keep"
            style={{ left: (100 * segment.start / review.preview.durationBeforeSec) + "%", width: (100 * (segment.end - segment.start) / review.preview.durationBeforeSec) + "%" }}
            title={"保留 " + formatClock(segment.start) + "–" + formatClock(segment.end)}
            onClick={() => onOriginal(segment.start)} />
        ))}
      </div>
      <div className="motion-highlight-ranges">
        <ol aria-label="成片片段顺序">
          {retained.map((segment) => (
            <li key={segment.id}>
              {operation.brief && <input type="checkbox" checked={segment.keep}
                aria-label={"保留片段 " + formatClock(segment.sourceStart)}
                disabled={saving || narrationBusy || (segment.keep && selected.length === 1)}
                onChange={(event) => onSelect(segment.id, event.target.checked)} />}
              <button type="button" className="button subtle small"
                onClick={() => segment.position === undefined ? onOriginal(segment.start) : onResult(segment.position)}
                aria-pressed={segment.position !== undefined && frame === segment.position}>
                {formatClock(segment.sourceStart)}–{formatClock(segment.sourceEnd)}
              </button>
              <span>{segment.reason}</span>
            </li>
          ))}
        </ol>
        {removed.length > 0 && (
          <div className="motion-highlight-removals row wrap" aria-label="拟删时间段">
            <span>拟删</span>
            {removed.map(([start, end]) => (
              <button key={start} type="button" className="button subtle small" onClick={() => onOriginal(start)}>
                {formatClock(start)}–{formatClock(end)}
              </button>
            ))}
          </div>
        )}
      </div>
      {operation.brief && <HighlightNarration plan={operation} busy={narrationBusy}
        disabled={saving} onOpen={onNarrationOpen} onPrepare={onNarrationPrepare} />}
      {error && <p role="alert">{error}</p>}
      <div className="row wrap">
        {frame !== undefined && (
          <button type="button" className="button subtle small" onClick={() => onOriginal(operation.scope.start)}>查看原片</button>
        )}
        <button type="button" className="button subtle small" disabled={saving || narrationBusy} onClick={onRevise}>
          {countdown === undefined ? "修改指令" : "否决并修改"}
        </button>
        <button type="button" className="button small" disabled={saving || narrationBusy} onClick={onDismiss}>放弃方案</button>
        <button type="button" className="button primary small" disabled={saving || narrationBusy} onClick={onConfirm}>
          {saving ? "正在应用…" : countdown === undefined ? "确认应用" : "确认应用（" + countdown + " 秒）"}
        </button>
      </div>
    </section>
  );
}

export function MotionStudio() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialT = Number(params.get("t"));
  const headlessRender =
    params.get("render") === "1" || params.get("headless") === "1";
  const injectedRender = headlessRender && params.get("snapshot") === "1";
  const [showProjectHome, setShowProjectHome] = useState(!headlessRender &&
    (params.get("home") === "1" || !window.location.search));
  const [homeCommand, setHomeCommand] = useState<DirectorStartCommand>();
  const unsentHomeCommand = useRef<DirectorStartCommand>();
  const takeHomeCommand = useCallback((request: DirectorStartCommand) => {
    if (unsentHomeCommand.current !== request) return false;
    unsentHomeCommand.current = undefined;
    setHomeCommand(undefined);
    return true;
  }, []);

  const [timeline, setTimeline] = useState<MotionTimeline | null>(null);
  const [history, setHistory] = useState<MotionTimeline[]>([]);
  const [future, setFuture] = useState<MotionTimeline[]>([]);
  const [currentTime, setCurrentTime] = useState(
    Number.isFinite(initialT) && initialT >= 0 ? initialT : 0,
  );
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [leftTab, setLeftTab] = useState<LibraryTab>("media");
  const [captionGenerationSource, setCaptionGenerationSource] = useState<string>();
  const [captionStyleOpen, setCaptionStyleOpen] = useState(false);
  const [audioBalanceOpen, setAudioBalanceOpen] = useState(false);
  const [directorSaving, setDirectorSaving] = useState(false);
  const [timelineEditSaving, setTimelineEditSaving] = useState(false);
  const [mediaAssets, setMediaAssets] = useState<WorkspaceMediaAsset[]>([]);
  const [mediaRevision, setMediaRevision] = useState(0);
  const mergeMediaAssets = useCallback((assets: WorkspaceMediaAsset[]) => {
    setMediaAssets((previous) => {
      const byId = new Map(assets.map((asset) => [asset.id, asset]));
      return [...assets, ...previous.filter((asset) => !byId.has(asset.id))];
    });
  }, []);
  const [mediaImportErrors, setMediaImportErrors] = useState<BatchImportError[]>([]);
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [showWorkbenchRecording, setShowWorkbenchRecording] = useState(false);
  const [projectError, setProjectError] = useState("");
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
  const applyingProposalRef = useRef(false);
  const [revision, setRevision] = useState(1);
  const [mepReceipts, setMepReceipts] = useState<MepAuditReceipt[]>([]);
  const [previewAudioId, setPreviewAudioId] = useState("");
  const [musicMood, setMusicMood] = useState<BgmPreset["category"] | "">("");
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
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const [excludedCueIds, setExcludedCueIds] = useState<string[]>([]);
  const [trimLongPauses, setTrimLongPauses] = useState(true);
  const [showAiEditModal, setShowAiEditModal] = useState(false);
  const [aiScriptInput, setAiScriptInput] = useState("");
  const [aiClipPrompt, setAiClipPrompt] = useState("");
  const [aiFeedback, setAiFeedback] = useState("");
  const [timelineEditError, setTimelineEditError] = useState("");
  const [insertingIntro, setInsertingIntro] = useState(false);
  const [aiVisualRun, setAiVisualRun] = useState<AiVisualRun | null>(null);
  const [videoGoal, setVideoGoal] = useState("");
  const [videoTarget, setVideoTarget] = useState(60);
  const [videoReorder, setVideoReorder] = useState(true);
  const [videoTemplate, setVideoTemplate] = useState<VideoEditBrief["template"]>("highlights");
  const [videoTransition, setVideoTransition] = useState<VideoEditBrief["transition"]>("cut");
  const [smartEditOpen, setSmartEditOpen] = useState(false);
  const [compactPanel, setCompactPanel] = useState<"media" | "assistant" | "timeline">("assistant");
  const [autoApprove, setAutoApprove] = useState(false);
  const [approveDelay, setApproveDelay] = useState(5);
  const approvalDeadlineRef = useRef<number>();
  const [approvalDeadline, setApprovalDeadline] = useState<number>();
  const [approvalSeconds, setApprovalSeconds] = useState<number>();
  const [videoScopeStart, setVideoScopeStart] = useState("");
  const [videoScopeEnd, setVideoScopeEnd] = useState("");
  const [highlightReview, setHighlightReview] = useState<{
    projectId: string;
    source: MotionTimeline;
    batch: MepBatchRequest;
    preview: MepPreviewResult;
  }>();
  const [highlightFrame, setHighlightFrame] = useState<number>();
  const [narrationBusy, setNarrationBusy] = useState(false);
  const narrationRequest = useRef<AbortController>();
  const [highlightError, setHighlightError] = useState("");
  const autoVideoBusyRef = useRef(false);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);
  const browserExportAbort = useRef<AbortController>();
  const [browserDownload, setBrowserDownload] = useState("");
  const [exportResolution, setExportResolution] = useState<ExportResolution>("original");
  const [exportFormat, setExportFormat] = useState<ExportFormat | "project">("mp4");
  const [exportLufsTarget, setExportLufsTarget] = useState<number>(-16);
  const [exportAspect, setExportAspect] = useState<ExportAspect>("original");
  const [exportFit, setExportFit] = useState<ExportFit>();
  const [exportFps, setExportFps] = useState<number>();
  const [exportIncludeAudio, setExportIncludeAudio] = useState(true);
  const [exportBurnIn, setExportBurnIn] = useState<boolean>();
  const [exportPreviewAt, setExportPreviewAt] = useState<number>();
  const exportPresentation = {
    resolution: exportResolution, fps: exportFps, aspect: exportAspect, fit: exportFit,
    lufsTarget: exportLufsTarget, includeAudio: exportIncludeAudio, burnInSubtitles: exportBurnIn,
  };
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchModalOpened, setBatchModalOpened] = useState(false);
  const [deepQcReport, setDeepQcReport] = useState<TimelineQcReport | null>(null);
  const [deepQcBusy, setDeepQcBusy] = useState(false);
  const [measuredGrid, setMeasuredGrid] = useState<{ forTimeline: MotionTimeline; grid: BeatGrid }>();
  const [scanningBeats, setScanningBeats] = useState(false);
  const beatScanRef = useRef(false);
  const [audioMeasureText, setAudioMeasureText] = useState("");
  const [diskProjects, setDiskProjects] = useState<DiskProjectEntry[]>([]);
  const projectListRequest = useRef(0);
  const [activeDiskProjectId, setActiveDiskProjectId] = useState<string>("");
  const aiTimersRef = useRef<number[]>([]);

  const stopAudioPreview = useCallback(() => {
    const audio = audioPreviewRef.current;
    audioPreviewRef.current = null;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
  }, []);

  useEffect(
    () => () => {
      aiTimersRef.current.forEach((t) => window.clearTimeout(t));
      stopAudioPreview();
    },
    [stopAudioPreview],
  );

  useEffect(() => {
    if ((leftTab !== "music" && leftTab !== "sfx") || playing) {
      stopAudioPreview();
      setPreviewAudioId("");
    }
  }, [leftTab, playing, stopAudioPreview]);
  const selectLibraryTab = (tab: LibraryTab) => {
    if (tab !== leftTab) {
      stopAudioPreview();
      setPreviewAudioId("");
      setLeftTab(tab);
    }
  };

  const handleApplyBgmPreset = (preset: BgmPreset) => {
    stopAudioPreview();
    setPreviewAudioId("");
    commitTimelineUpdater((latest) => applyBgmToTimeline(latest, preset), `应用配乐：${preset.name}`, true);
  };

  const handleImportLocalBgm = async (file: File) => {
    const base = timelineRef.current;
    if (!base || base.lockedTracks?.audio) return;
    setAudioMeasureText("");
    const result = await tryUploadToDisk(file);
    if (result.asset) mergeMediaAssets([result.asset]);
    const asset = result.asset;
    if (asset?.kind !== "audio" || !asset.durationSec) {
      setAudioMeasureText(result.error?.reason || "请选择可解码的音频文件。");
      return;
    }
    if (timelineRef.current !== base) {
      setAudioMeasureText("工程在导入期间已改变，音频已保存到素材库。");
      return;
    }
    const duration = Math.min(base.durationSec, asset.durationSec);
    commitTimelineUpdater((latest) => ({
      ...latest,
      audioTracks: [...latest.audioTracks.filter((track) => track.role !== "bgm"), {
        id: `bgm_local_${crypto.randomUUID()}`, label: asset.name.slice(0, 60), src: asset.src,
        role: "bgm", start: 0, end: duration, volume: .25, lufsTarget: -16,
        fadeOutSec: Math.min(1.2, duration / 4),
      }],
    }), `使用本地配乐：${asset.name}`, true);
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

  const playAudioPreview = (id: string, src: string, volume = .45) => {
    stopAudioPreview();
    if (previewAudioId === id) {
      setPreviewAudioId("");
      return;
    }
    setPlaying(false);
    setAudioMeasureText("");
    const audio = new Audio(src);
    audio.volume = volume;
    audioPreviewRef.current = audio;
    setPreviewAudioId(id);
    const end = () => {
      if (audioPreviewRef.current === audio) {
        audioPreviewRef.current = null;
        setPreviewAudioId("");
      }
    };
    const fail = () => {
      if (audioPreviewRef.current !== audio) return;
      end();
      setAudioMeasureText("无法试听此音频，请检查素材。");
    };
    audio.onended = end;
    audio.onerror = fail;
    void audio.play().catch(fail);
  };

  const handleTogglePreviewBgm = (preset: BgmPreset) => {
    if (!timeline) return;
    const sample = applyBgmToTimeline(timeline, preset).audioTracks.at(-1);
    if (sample) playAudioPreview(preset.id, sample.src, preset.defaultVolume);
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
  const [overlayTextEditRequest, setOverlayTextEditRequest] = useState<{ id: string }>();
  const [motionTextEditRequest, setMotionTextEditRequest] = useState<{ id: string; field: string }>();
  const locateMepFollow = useCallback((step: MepFollowStep) => {
    setPlaying(false);
    if (step.previewSec !== undefined) setCurrentTime(step.previewSec);
    if (step.track === "motion" || step.track === "media") setSelectedId(step.targetId ?? "");
  }, []);
  const { current: editFollow, start: startEditFollow, stop: stopEditFollow, replay: replayEditFollow } = useMepFollow(
    timeline, activeDiskProjectId, locateMepFollow,
  );
  const selectMotionText = useCallback((id: string, field: string) => {
    stopEditFollow();
    setPlaying(false);
    setSelectedId(id);
    setMotionTextEditRequest({ id, field });
  }, [stopEditFollow]);
  const followStep = editFollow?.active ? editFollow.steps[editFollow.index] : undefined;
  const followVisual = useMemo((): AiVisualStep | undefined => {
    if (!followStep) return undefined;
    const targetSelector = followStep.track === "canvas" ? ".motion-stage-frame"
      : followStep.targetId ? `[data-ai-target="clip-${CSS.escape(followStep.targetId)}"]`
        : '[data-ai-target="mep-follow-time"]';
    return { targetSelector, badge: followStep.label, detail: followStep.description, color: followStep.color };
  }, [followStep]);
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);
  const [versionSelection, setVersionSelection] = useState<{ id: string; projectId: string }>();
  const [versionError, setVersionError] = useState("");
  const [versionBusy, setVersionBusy] = useState(false);
  const snapshotRefreshRef = useRef(0);
  const [syncStatus, setSyncStatus] = useState<
    "synced" | "saving" | "local-only"
  >("synced");
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [rendering, setRendering] = useState(false);
  const autoExportPending = useRef(false);
  const [renderProgress, setRenderProgress] =
    useState<RenderProgressPayload | null>(null);
  const renderProgressIndeterminate = renderProgress?.indeterminate ?? renderProgress?.checking;
  const [renderOutputPath, setRenderOutputPath] = useState("");
  const [renderQuality, setRenderQuality] = useState<RenderQualityReport | null>(null);
  const [renderQualityError, setRenderQualityError] = useState("");
  const [renderError, setRenderError] = useState("");
  const [exportingCover, setExportingCover] = useState(false);
  const [coverStyle, setCoverStyle] = useState<CoverStyle>("clean");

  const desktop = useMemo(() => getDesktopBridge(), []);
  const { hasVoices, result: currentDucking } = useMotionDucking(timeline, !headlessRender, mediaRevision);
  useMotionPreviewAudio({
    timeline, time: currentTime, playing, rate, muted, ducking: currentDucking?.plan,
    enabled: !headlessRender && !showProjectHome && !versionSelection, mediaRevision,
  });
  const currentTimeRef = useRef<number>(currentTime);
  currentTimeRef.current = currentTime;
  const timelineRef = useRef<MotionTimeline | null>(timeline);
  timelineRef.current = timeline;
  const monitorRef = useRef<HTMLDivElement>(null);
  const [monitorFullscreen, setMonitorFullscreen] = useState(false);
  const stageHostRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 320, h: 568 });
  const lastMtimeRef = useRef<number>(0);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ timeline: MotionTimeline; reason: string } | null>(null);
  const saveInFlightRef = useRef(false);
  const saveDrainRef = useRef<Promise<void>>();
  const savedTimelineRef = useRef<MotionTimeline | null>(null);
  const lastExternalEditRef = useRef<string>();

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
    if (!injectedRender) return;
    window.__prepareMotionFrame = async (sec, cacheable) => {
      flushSync(() => setCurrentTime(sec));
      const stage = document.querySelector<HTMLElement>('[data-motion-stage="true"]');
      if (!stage) throw new Error("离屏舞台未就绪。");
      await paintMotionVideoFrames(stage);
      let loaded = false;
      if (cacheable) {
        let timeout: number | undefined;
        loaded = await Promise.race([
          Promise.all([document.fonts.ready, ...Array.from(stage.querySelectorAll("img"), (img) => img.decode())])
            .then(() => true, () => false),
          new Promise<boolean>((resolve) => { timeout = window.setTimeout(() => resolve(false), 1000); }),
        ]);
        window.clearTimeout(timeout);
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return loaded;
    };
    window.__readCaptionTextBoxes = async (image, width, height) =>
      (await import("./captionRecognition")).readCaptionTextBoxes(image, width, height);
    window.__setMotionSnapshot = async (source, reuseFrames) => {
      const parsed = TimelineSchema.parse(source);
      if (!reuseFrames) {
        delete window.__describeMotionFrames;
        setTimeline(parsed);
        return;
      }
      const { timeline: snapshot, digests } = await prepareRenderImages(parsed);
      const namespace = JSON.stringify([
        window.location.origin, window.innerWidth, window.innerHeight, window.devicePixelRatio,
        snapshot.width, snapshot.height, snapshot.fps, snapshot.theme, snapshot.aspectFitMode,
        ...Array.from(document.querySelectorAll("script[src], link[rel=stylesheet]"), (node) =>
          node.getAttribute("src") ?? node.getAttribute("href")),
      ]);
      window.__describeMotionFrames = (start, count) =>
        Array.from({ length: count }, (_, i) => {
          const signature = motionFrameSignature(snapshot, (start + i) / snapshot.fps, digests);
          return signature === null ? null : namespace + signature;
        });
      setTimeline(snapshot);
    };
    return () => {
      delete window.__prepareMotionFrame;
      delete window.__setMotionSnapshot;
      delete window.__describeMotionFrames;
      delete window.__readCaptionTextBoxes;
    };
  }, [injectedRender]);

  useEffect(() => {
    window.__motionReady = Boolean(timeline);
  }, [timeline]);

  // Listen to Electron render progress & native menu commands
  useEffect(() => {
    if (!desktop || headlessRender) return;
    const offProgress = desktop.onRenderProgress((p) => setRenderProgress(p));
    return () => {
      offProgress();
    };
  }, [desktop, headlessRender]);

  const refreshMediaAssets = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/__motion/assets", { signal });
      if (!response.ok) return;
      const { assets } = await response.json();
      if (!signal?.aborted && Array.isArray(assets)) {
        mergeMediaAssets(assets.map(workspaceMediaAsset));
      }
    } catch {
      // Keep the current library if the workspace is unreachable.
    }
  }, [mergeMediaAssets]);

  useEffect(() => {
    if (headlessRender) return;
    const controller = new AbortController();
    void refreshMediaAssets(controller.signal);
    return () => controller.abort();
  }, [headlessRender, refreshMediaAssets]);

  // Load timeline.json + snapshots
  useEffect(() => {
    if (injectedRender) return;
    let active = true;
    async function load() {
      try {
        const res = await fetch("/__motion/timeline");
        if (res.ok) {
          const payload = await res.json();
          const parsed = TimelineSchema.safeParse(payload.timeline ?? payload);
          if (parsed.success && active) {
            setTimeline(parsed.data);
            savedTimelineRef.current = parsed.data;
            setSelectedId(parsed.data.motionTrack[0]?.id || "");
            lastMtimeRef.current = payload.mtimeMs || 0;
            setSyncStatus("synced");
            return;
          }
        }
      } catch {
        // Try the local cache if the workspace is unavailable.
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
      const parsed = TimelineSchema.parse({ title: "未命名工程", durationSec: 12 });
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
  }, [injectedRender]);

  const refreshSnapshots = useCallback(async () => {
    const request = ++snapshotRefreshRef.current;
    try {
      const res = await fetch("/__motion/snapshots");
      if (res.ok) {
        const data = await res.json();
        if (request === snapshotRefreshRef.current) {
          setSnapshots(SnapshotMetaSchema.array().parse(data.snapshots));
        }
      }
    } catch {
      // ignore in static mode
    }
  }, []);

  const auditReadRef = useRef(0);
  const refreshAuditReceipts = useCallback(async () => {
    const request = ++auditReadRef.current;
    try {
      const res = await fetch("/__motion/mep/audit", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (request !== auditReadRef.current) return;
        if (typeof data.revision === "number") setRevision(data.revision);
        if (Array.isArray(data.receipts)) setMepReceipts(data.receipts);
      }
    } catch {
      // The current project's cached records remain visible.
    }
  }, []);

  useEffect(() => {
    if (!headlessRender) void refreshAuditReceipts();
    return () => { auditReadRef.current++; };
  }, [activeDiskProjectId, headlessRender, refreshAuditReceipts]);

  useEffect(() => {
    if (headlessRender) return;
    setSnapshots([]);
    setVersionError("");
    void refreshSnapshots();
  }, [activeDiskProjectId, headlessRender, refreshSnapshots]);

  useEffect(() => {
    if (headlessRender || !activeDiskProjectId) return;
    let active = true;
    let polling = false;
    let followedTag: string | undefined;
    const timer = window.setInterval(async () => {
      if (polling || applyingProposalRef.current || saveInFlightRef.current || pendingSaveRef.current) return;
      polling = true;
      try {
        const res = await fetch("/__motion/timeline?follow=1", {
          cache: "no-store", headers: followedTag ? { "If-None-Match": followedTag } : {},
        });
        if (!res.ok || !active) return;
        const payload = await res.json();
        if (!active || applyingProposalRef.current || saveInFlightRef.current || pendingSaveRef.current ||
            payload.projectId !== activeDiskProjectId) return;
        followedTag = payload.tag;
        const receipt: MepAuditReceipt | undefined = payload.externalEdit;
        const newExternalEdit = receipt && receipt.id !== lastExternalEditRef.current;
        if (!newExternalEdit && (!lastMtimeRef.current || payload.mtimeMs <= lastMtimeRef.current)) return;
        const parsed = TimelineSchema.safeParse(payload.timeline);
        if (!parsed.success) return;
        lastMtimeRef.current = payload.mtimeMs;
        if (newExternalEdit) lastExternalEditRef.current = receipt.id;
        const previous = savedTimelineRef.current;
        if (previous && JSON.stringify(previous) === JSON.stringify(parsed.data)) return;
        timelineRef.current = parsed.data;
        savedTimelineRef.current = parsed.data;
        setTimeline(parsed.data);
        setSyncStatus("synced");
        if (newExternalEdit && receipt.externalAssistant) {
          const before = TimelineSchema.parse(receipt.beforeTimeline);
          setHistory((history) => [...history.slice(-29), before]);
          setFuture([]);
          startEditFollow(parsed.data, activeDiskProjectId, mepFollowSteps(receipt, parsed.data, []),
            receipt.externalAssistant.name);
        }
        void refreshAuditReceipts();
        void refreshSnapshots();
      } catch {
        // The next poll can retry reading saved edits.
      } finally {
        polling = false;
      }
    }, 1300);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeDiskProjectId, headlessRender, refreshAuditReceipts, refreshSnapshots, startEditFollow]);

  useEffect(() => {
    if (headlessRender) return;
    const update = () => setMonitorFullscreen(document.fullscreenElement !== null && document.fullscreenElement === monitorRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [headlessRender]);

  const handleMonitorFullscreen = async () => {
    const monitor = monitorRef.current;
    if (!monitor) return;
    try {
      if (document.fullscreenElement === monitor) await document.exitFullscreen();
      else await monitor.requestFullscreen();
    } catch {
      setTimelineEditError("当前窗口无法切换监看全屏。");
    }
  };

  // Responsive stage sizing preserving exact aspect ratio
  useEffect(() => {
    const el = stageHostRef.current;
    if (!el || !timeline || headlessRender || showProjectHome) return;
    const compute = () => {
      const availW = Math.max(1, el.clientWidth - 28);
      const availH = Math.max(1, el.clientHeight - 28);
      const ratio = timeline.width / timeline.height;
      let w = availW;
      let h = w / ratio;
      if (h > availH) {
        h = availH;
        w = h * ratio;
      }
      setStageSize({ w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) });
    };
    compute();
    const obs = new ResizeObserver(compute);
    obs.observe(el);
    return () => obs.disconnect();
  }, [timeline?.width, timeline?.height, headlessRender, showProjectHome]);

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
    (next: MotionTimeline, reason = "工作台编辑") => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = { timeline: next, reason };
      if (saveDrainRef.current) return saveDrainRef.current;
      saveInFlightRef.current = true;
      const drain = async () => {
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
            const previous = savedTimelineRef.current;
            let tag: string | undefined;
            if (previous && getDesktopBridge()) {
              const current = await readVersionResponse(await fetch("/__motion/timeline", { cache: "no-store" }),
                SavedVersionTimelineSchema, "无法读取要保存的工程。");
              if (JSON.stringify(current.timeline) !== JSON.stringify(TimelineSchema.parse(previous))) {
                pendingSaveRef.current = null;
                setTimelineEditError("工程已由其他编辑更新。请在同步后重新执行刚才的操作。");
                continue;
              }
              tag = current.tag;
            }
            const res = await fetch("/__motion/timeline", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(tag ? { "If-Match": tag } : {}) },
              body: JSON.stringify({ timeline: item.timeline, reason: item.reason }),
            });
            if (res.ok) {
              const payload = await res.json();
              lastMtimeRef.current = payload.mtimeMs || Date.now();
              const resolved = item.timeline.motionTrack.some((clip) => clip.wordAnchor);
              const saved = resolved ? TimelineSchema.parse(payload.timeline) : item.timeline;
              savedTimelineRef.current = saved;
              if (resolved && timelineRef.current === item.timeline) {
                timelineRef.current = saved;
                setTimeline(saved);
                try {
                  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(saved));
                } catch {
                  // Saved to the project even if the local cache is full.
                }
              }
              setSyncStatus("synced");
              void refreshSnapshots();
              continue;
            }
            if (res.status === 409) {
              pendingSaveRef.current = null;
              setTimelineEditError("工程已由其他编辑更新。请在同步后重新执行刚才的操作。");
              continue;
            }
          } catch {
            // ignore offline fallback
          }
          setSyncStatus("local-only");
        }
        } finally {
          saveInFlightRef.current = false;
          saveDrainRef.current = undefined;
        }
      };
      saveDrainRef.current = drain();
      return saveDrainRef.current;
    },
    [refreshSnapshots],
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

  const withSavedVersion = useCallback(async (
    action: () => Promise<void>, reportError: (message: string) => void = setVersionError,
  ) => {
    if (applyingProposalRef.current) {
      reportError("当前工程正在保存，请稍后重试。");
      return;
    }
    applyingProposalRef.current = true;
    setVersionBusy(true);
    setVersionError("");
    try {
      const queued = pendingSaveRef.current;
      if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
      else await saveDrainRef.current;
      if (!activeDiskProjectId || savedTimelineRef.current !== timelineRef.current) {
        throw new Error("等待当前工程保存后再查看版本。");
      }
      await action();
    } catch (error) {
      reportError(error instanceof Error ? error.message : "版本操作失败。");
    } finally {
      applyingProposalRef.current = false;
      setVersionBusy(false);
    }
  }, [activeDiskProjectId, flushPersistTimeline]);

  const handleCreateVersion = useCallback((reason: string, reportError?: (message: string) => void) => withSavedVersion(async () => {
    const saved = await readVersionResponse(
      await fetch("/__motion/timeline"), SavedVersionTimelineSchema, "当前工程版本无法读取。",
    );
    const current = timelineRef.current;
    if (!current || JSON.stringify(saved.timeline) !== JSON.stringify(TimelineSchema.parse(current))) {
      throw new Error("当前工程已更新，请再次检查后保存版本。");
    }
    const response = await fetch("/__motion/snapshots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, projectId: activeDiskProjectId, timelineTag: saved.tag }),
    });
    await readVersionResponse(response, SnapshotMetaSchema, "保存版本失败。");
    await refreshSnapshots();
  }, reportError), [activeDiskProjectId, refreshSnapshots, withSavedVersion]);

  const runSavedTimelineEdit = useCallback(async <T extends { timeline: MotionTimeline; mtimeMs: number; changed?: boolean }>(
    route: string, parameters: Record<string, unknown>, schema: ZodType<T>, failure: string, preservePlayhead = false,
  ) => {
    if (applyingProposalRef.current) throw new Error("请等待当前编辑保存。");
    applyingProposalRef.current = true;
    setTimelineEditSaving(true);
    setTimelineEditError("");
    try {
      const queued = pendingSaveRef.current;
      if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
      else await saveDrainRef.current;
      const current = timelineRef.current;
      if (!current || !activeDiskProjectId || savedTimelineRef.current !== current) {
        throw new Error("请先保存工程后再执行编辑。");
      }
      const saved = await readVersionResponse(await fetch("/__motion/timeline", { cache: "no-store" }),
        SavedVersionTimelineSchema, "无法读取当前工程。");
      if (JSON.stringify(saved.timeline) !== JSON.stringify(TimelineSchema.parse(current))) {
        throw new Error("工程已更新，请重新查看后执行编辑。");
      }
      const response = await fetch(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: activeDiskProjectId, timelineTag: saved.tag, ...parameters }),
      });
      const result = await readVersionResponse(response, schema, failure);
      if (result.changed === false) return result;
      timelineRef.current = result.timeline;
      savedTimelineRef.current = result.timeline;
      setTimeline(result.timeline);
      setHistory((history) => [...history.slice(-29), current]);
      setFuture([]);
      setExcludedCueIds([]);
      if (!preservePlayhead) {
        setSelectedId(result.timeline.motionTrack[0]?.id || "");
        setCurrentTime(0);
      }
      setPlaying(false);
      setSyncStatus("synced");
      lastMtimeRef.current = result.mtimeMs;
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(result.timeline));
      } catch {
        // The saved timeline remains authoritative.
      }
      void refreshSnapshots();
      return result;
    } finally {
      applyingProposalRef.current = false;
      setTimelineEditSaving(false);
    }
  }, [activeDiskProjectId, flushPersistTimeline, refreshSnapshots]);

  const handleInsertIntro = useCallback(async (durationSec = 3) => {
    setInsertingIntro(true);
    try {
      const result = await runSavedTimelineEdit("/__motion/intro", { durationSec }, InsertIntroResultSchema, "无法插入片头。");
      return result.durationSec;
    } finally {
      setInsertingIntro(false);
    }
  }, [runSavedTimelineEdit]);

  const handleCreateTalkingHead = useCallback((assetId?: string) => runSavedTimelineEdit(
    "/__motion/talking-head", { assetId }, TalkingHeadResultSchema, "无法生成口播成片。",
  ), [runSavedTimelineEdit]);

  const handleGenerateCaptions = useCallback((options: CaptionGenerationInput) => {
    setPlaying(false);
    return runSavedTimelineEdit("/__motion/captions/generate", options, CaptionGenerationResultSchema, "无法生成字幕。", true);
  }, [runSavedTimelineEdit]);

  const handleBalanceAudio = useCallback(async (apply: boolean) => {
    setPlaying(false);
    const result = await runSavedTimelineEdit("/__motion/audio/balance", { apply }, AudioBalanceResultSchema, "无法测量音轨响度。", true);
    if (result.changed) await refreshAuditReceipts();
    return result;
  }, [refreshAuditReceipts, runSavedTimelineEdit]);

  const [videoClipEdit, setVideoClipEdit] = useState<"freeze" | "speed" | null>(null);
  const handleEditVideoClip = useCallback(async (clipId: string, rate?: number) => {
    if (applyingProposalRef.current) return;
    const timeSec = currentTimeRef.current;
    const operation = rate === undefined ? "freeze" : "speed";
    const failure = operation === "freeze" ? "无法定格当前画面。" : "无法变速当前片段。";
    setVideoClipEdit(operation);
    setPlaying(false);
    try {
      const result = await runSavedTimelineEdit(`/__motion/clip/${operation}`,
        rate === undefined ? { clipId, timeSec } : { clipId, rate }, RestoredVersionTimelineSchema, failure);
      setSelectedId(clipId);
      setCurrentTime(operation === "freeze" ? timeSec : result.timeline.mediaTrack.find((clip) => clip.id === clipId)?.start ?? 0);
      void refreshMediaAssets();
    } catch (error) {
      setTimelineEditError(error instanceof Error ? error.message : failure);
    } finally {
      setVideoClipEdit(null);
    }
  }, [refreshMediaAssets, runSavedTimelineEdit]);

  const handleCompareVersion = (id: string, at?: number) => withSavedVersion(async () => {
    stopEditFollow();
    setPlaying(false);
    if (at !== undefined) setCurrentTime(at);
    setVersionSelection({ id, projectId: activeDiskProjectId });
  }, at === undefined ? setVersionError : setTimelineEditError);

  const handleRestoreVersion = async (comparison: VersionComparison, at: number) => {
    if (applyingProposalRef.current || saveInFlightRef.current || pendingSaveRef.current ||
        savedTimelineRef.current !== timelineRef.current) {
      throw new Error("当前工程正在修改，请重新打开版本对照。");
    }
    applyingProposalRef.current = true;
    try {
      const response = await fetch("/__motion/snapshots/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(comparison.restore),
      });
      const { timeline: next, mtimeMs } = await readVersionResponse(
        response, RestoredVersionTimelineSchema, "恢复版本失败。",
      );
      setHistory((h) => [...h.slice(-29), comparison.current]);
      setFuture([]);
      setExcludedCueIds([]);
      savedTimelineRef.current = next;
      timelineRef.current = next;
      lastMtimeRef.current = mtimeMs;
      setTimeline(next);
      setCurrentTime(Math.min(at, next.durationSec));
      setSelectedId(next.motionTrack[0]?.id || next.mediaTrack[0]?.id || "");
      setSyncStatus("synced");
      setVersionSelection(undefined);
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // The saved timeline remains authoritative.
      }
      void refreshSnapshots();
    } finally {
      applyingProposalRef.current = false;
    }
  };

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
      if (!current || applyingProposalRef.current) return null;
      let next: MotionTimeline | null;
      try {
        next = updater(current);
        if (!next || next === current) return null;
        assertAudioEditAllowed(current, next.audioTracks);
      } catch (error) {
        if (!(error instanceof AudioTrackLockedError)) throw error;
        setTimelineEditError(error.message);
        return null;
      }
      setTimelineEditError("");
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

  const handleChangeMediaFit = useCallback((clipId: string, fit?: ExportFit) => {
    commitTimelineUpdater((latest) => {
      const clip = latest.mediaTrack.find(({ id }) => id === clipId);
      if (latest.lockedTracks?.media || !clip || clip.aspectFitMode === fit) return null;
      return {
        ...latest,
        mediaTrack: latest.mediaTrack.map((item) => item === clip ? { ...clip, aspectFitMode: fit } : item),
      };
    }, "调整片段画布填充", true);
  }, [commitTimelineUpdater]);

  const handleReplaceImage = useCallback((clipId: string, asset: WorkspaceMediaAsset) => {
    if (asset.kind !== "image" || asset.missing) return;
    commitTimelineUpdater((latest) => {
      const clip = latest.mediaTrack.find(({ id }) => id === clipId);
      if (latest.lockedTracks?.media || clip?.type !== "image" || clip.src === asset.src) return null;
      return {
        ...latest,
        mediaTrack: latest.mediaTrack.map((item) => item === clip
          ? { ...clip, src: asset.src, label: asset.name.slice(0, 60), sourceStart: 0 } : item),
      };
    }, "替换照片素材", true);
  }, [commitTimelineUpdater]);

  const handleChangePhotoMotion = useCallback((clipId: string, photoMotion: MediaClip["photoMotion"]) => {
    commitTimelineUpdater((latest) => {
      const clip = latest.mediaTrack.find(({ id }) => id === clipId);
      if (latest.lockedTracks?.media || clip?.type !== "image" || clip.photoMotion === photoMotion) return null;
      return {
        ...latest,
        mediaTrack: latest.mediaTrack.map((item) => item === clip ? { ...clip, photoMotion } : item),
      };
    }, "调整照片动效", true);
  }, [commitTimelineUpdater]);

  const handleEditClipGain = useCallback<EditClipGain>((original, points) => {
    commitTimelineUpdater((latest) => {
      if (latest.lockedTracks?.audio) return null;
      const clip = latest.audioTracks.find(({ id }) => id === original.id);
      if (!clip || clip.src !== original.src || clip.start !== original.start || clip.end !== original.end ||
          clip.sourceStart !== original.sourceStart || clip.gainPoints !== original.gainPoints ||
          JSON.stringify(points) === JSON.stringify(clip.gainPoints ?? [])) return null;
      return {
        ...latest,
        audioTracks: latest.audioTracks.map((item) =>
          item === clip ? { ...clip, gainPoints: points.length ? points : undefined } : item),
      };
    }, "调整音量点", true);
  }, [commitTimelineUpdater]);

  const handleUndo = useCallback(() => {
    const current = timelineRef.current;
    if (!current || applyingProposalRef.current) return;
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
    if (!current || applyingProposalRef.current) return;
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

  const handleAutoEditVideo = async (file?: File) => {
    const reusable = !file && timelineRef.current?.mediaTrack.some((clip) => clip.type === "video");
    if (autoVideoBusyRef.current || applyingProposalRef.current || (!file && !desktop && !reusable)) return;
    if (!Number.isInteger(videoTarget) || videoTarget < 1 || videoTarget > 3600) {
      setAiFeedback("请输入 1–3600 秒的整数成片时长。");
      return;
    }
    autoVideoBusyRef.current = true;
    setAnalyzingVideo(true);
    setAiFeedback("");
    const post = async (route: string, body: unknown) => {
      const response = await fetch(`/__motion/${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : null;
      if (!response.ok || !data) throw new Error(data?.error || data?.summary || `工作区服务返回 ${response.status}`);
      return data;
    };
    try {
      let imported;
      let projectId = activeDiskProjectId;
      let sourceTimeline = timelineRef.current;
      if (reusable) {
        const target = await getSavedTimelineTarget();
        projectId = target.projectId;
        sourceTimeline = savedTimelineRef.current;
      } else {
        if (file) {
          if (file.size > 48 * 1024 * 1024) throw new Error("浏览器可直接处理 48 MB 内的视频，大文件请在桌面应用中选择。");
          setAiFeedback("正在保存素材副本…");
          imported = await post("upload-media", { name: file.name, dataBase64: await fileToBase64(file) });
        } else {
          const picked = await desktop!.openMediaFile();
          if (picked.canceled || !picked.filePath) return;
          setAiFeedback("正在保存素材副本…");
          imported = await post("import-media", { filePath: picked.filePath });
        }
        if (imported.asset) mergeMediaAssets([workspaceMediaAsset(imported.asset)]);
        const probe = imported.probe;
        if (!probe?.hasVideo || imported.asset?.kind !== "video" || probe.durationSec < MIN_CLIP_DURATION_SEC || !imported.url) {
          throw new Error("请选择包含有效画面和时长的视频。");
        }
        const title = String(imported.name).replace(/\.[^.]+$/, "").slice(0, 106) + " · 视频剪辑";
        const clip: MediaClip = {
          id: "source", type: "video", src: imported.url, label: imported.name.slice(0, 60),
          start: 0, end: probe.durationSec, opacity: 1,
        };
        const source = TimelineSchema.parse({
          version: "1.0",
          title,
          width: probe.width > probe.height ? 1920 : 1080,
          height: probe.height > probe.width ? 1920 : 1080,
          aspectFitMode: "contain",
          durationSec: probe.durationSec,
          theme: "midnight-cyan",
          mediaTrack: [clip],
          audioTracks: probe.hasAudio ? [createVideoOriginalAudio(clip)] : [],
        });
        if (applyingProposalRef.current) throw new Error("当前工程正在执行剪辑，请稍后再试。");
        applyingProposalRef.current = true;
        try {
          const queued = pendingSaveRef.current;
          if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
          else await saveDrainRef.current;
          if (timelineRef.current && savedTimelineRef.current !== timelineRef.current) {
            const response = await fetch("/__motion/timeline");
            const payload = response.ok ? await response.json() : null;
            const saved = TimelineSchema.safeParse(payload?.timeline);
            if (!saved.success || JSON.stringify(saved.data) !== JSON.stringify(TimelineSchema.parse(timelineRef.current))) {
              throw new Error("当前工程尚未保存，请先保存再导入视频。");
            }
          }
          setAiFeedback("正在建立原片工程…");
          const created = await post("projects", { title, timeline: source });
          const next = TimelineSchema.parse(created.timeline);
          timelineRef.current = next;
          savedTimelineRef.current = next;
          setTimeline(next);
          setHistory([]);
          setFuture([]);
          setPlaying(false);
          setSelectedId(next.mediaTrack[0]?.id || "");
          setCurrentTime(0);
          setActiveDiskProjectId(created.project.id);
          setDiskProjects(created.index.projects);
          setSyncStatus("synced");
          projectId = created.project.id;
          sourceTimeline = next;
        } finally {
          applyingProposalRef.current = false;
        }
      }
      if (!sourceTimeline || sourceTimeline !== timelineRef.current) throw new Error("当前工程已切换。请重新分析。");
      const rangeStart = videoScopeStart === "" ? 0 : Number(videoScopeStart);
      const rangeEnd = videoScopeEnd === "" ? sourceTimeline.durationSec : Number(videoScopeEnd);
      if (rangeStart < 0 || rangeEnd <= rangeStart || rangeEnd > sourceTimeline.durationSec) {
        throw new Error("分析范围必须位于原片时长以内，结束时间须大于起点。");
      }
      const whole = rangeStart === 0 && rangeEnd === sourceTimeline.durationSec;
      setAiFeedback(videoTemplate === "talking-head" ? "正在分析完整口播…" : "正在分析候选画面…");
      const data = await post("director-chat", {
        prompt: videoGoal.trim() || "按模板生成剪辑方案",
        timeline: sourceTimeline,
        scope: whole ? "whole" : "range", rangeStart, rangeEnd,
        smartEdit: {
          template: videoTemplate, prompt: videoGoal, targetSec: videoTarget,
          reorder: whole && videoReorder, transition: videoTransition,
        },
      });
      if (sourceTimeline !== timelineRef.current) throw new Error("工程在分析期间有变化，请重新生成方案。");
      if (!data.batch || !data.preview?.ok || !data.preview.nextTimeline) {
        throw new Error(data.summary || "这段素材暂无可执行的方案。");
      }
      openHighlightReview(MepBatchRequestSchema.parse(data.batch), data.preview, sourceTimeline, projectId);
      setAiFeedback("");
      setSmartEditOpen(false);
    } catch (error) {
      setAiFeedback(error instanceof Error ? error.message : "粗剪失败，请检查素材和工作区。");
    } finally {
      autoVideoBusyRef.current = false;
      setAnalyzingVideo(false);
    }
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
    const asset = data.asset ? workspaceMediaAsset(data.asset) : undefined;
    if (asset) mergeMediaAssets([asset]);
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
        const duration = Math.max(MIN_CLIP_DURATION_SEC, asset?.durationSec ?? 4);
        const clip: MediaClip = {
          id: `med_${crypto.randomUUID()}`,
          type: isImg ? "image" : "video",
          src: data.url,
          label: String(data.name || "media").slice(0, 60),
          start: insertAt,
          end: Number((insertAt + duration).toFixed(3)),
          sourceStart: 0,
          opacity: 1,
        };
        const next = {
          ...latest,
          mediaTrack: [...latest.mediaTrack, clip],
          audioTracks: clip.type === "video" && asset?.hasAudio
            ? [...latest.audioTracks, createVideoOriginalAudio(clip)]
            : latest.audioTracks,
        };
        return { ...next, durationSec: computeTimelineDurationSec(next, latest.durationSec) };
      }, `导入素材 ${data.name}`, true);
    }
  }, [desktop, commitTimelineUpdater, mergeMediaAssets]);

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

  const handleBrowserExport = async () => {
    if (browserExportAbort.current || rendering) return;
    const controller = new AbortController();
    browserExportAbort.current = controller;
    setRendering(true);
    setRenderError("");
    setRenderQuality(null);
    setBrowserDownload("");
    try {
      const target = await getSavedTimelineTarget();
      const result = await api<{ download: string; quality: RenderQualityReport }>("/motion-exports", {
        target, aspect: exportAspect, fit: exportFit, includeAudio: exportIncludeAudio,
        burnInSubtitles: exportBurnIn ?? timelineRef.current?.burnInSubtitles ?? true,
      }, undefined, controller.signal);
      setBrowserDownload(result.download);
      setRenderQuality(result.quality);
    } catch (err) {
      setRenderError(controller.signal.aborted ? "已取消导出。" : err instanceof Error ? err.message : "网页导出失败。");
    } finally {
      browserExportAbort.current = undefined;
      setRendering(false);
    }
  };

  const handleNativeExportMp4 = async () => {
    const current = timelineRef.current;
    if (!desktop || !current || exportFormat === "project" || rendering || autoExportPending.current) return;
    setRenderError("");
    setRenderOutputPath("");
    setRenderQuality(null);
    setRenderQualityError("");
    autoExportPending.current = true;
    try {
      const target = await getSavedTimelineTarget();
      if (current !== timelineRef.current) throw new Error("工程已更新，请按当前版本重新导出。");
      const settings = prepareMotionExport(current, { ...exportPresentation, format: exportFormat });
      const size = settings.format === "wav" ? "" : `_${settings.width}x${settings.height}`;
      const name = current.title.normalize("NFKC").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60) || "ClipForge";
      const picked = await desktop.chooseExportDestination(
        `${name}${size}.${exportFormat}`,
      );
      if (picked.canceled || !picked.filePath) return;
      setRendering(true);
      setRenderProgress({
        frame: 0, totalFrames: Math.ceil(current.durationSec * settings.timeline.fps),
        percent: 0, stage: `正在准备 ${exportFormat.toUpperCase()} 导出…`,
      });
      const result = await desktop.renderMp4({
        ...exportPresentation,
        outputPath: picked.filePath, target,
        format: exportFormat,
        inspect: exportFormat === "mp4",
      });
      if (result.canceled) {
        setRenderError("已取消导出并清理未完成文件");
        setRenderProgress(null);
      } else if (result.ok) {
        setRenderOutputPath(result.outputPath);
        setRenderQuality(result.quality ?? null);
        setRenderQualityError(result.qualityError ?? "");
        void fetch("/__motion/provenance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stage: "export",
            summary: [
              `导出 ${settings.format.toUpperCase()}`,
              settings.format === "mp4" && `${settings.width}×${settings.height} @ ${settings.timeline.fps} fps`,
              settings.includeAudio ? `目标 ${exportLufsTarget} LUFS` : "静音",
              result.outputPath,
            ].filter(Boolean).join(" · "),
          }),
        }).catch(() => undefined);
      }
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : String(err));
    } finally {
      autoExportPending.current = false;
      setRendering(false);
    }
  };

  useEffect(() => {
    if (!desktop || headlessRender || showProjectHome) return;
    return desktop.onMenuAction((action) => {
      const current = timelineRef.current;
      if (!current) return;
      if (action === "import-media") void handleImportMediaDesktop();
      else if (action === "import-subtitle") void handleImportSubtitleDesktop();
      else if (action === "save-snapshot")
        void handleCreateVersion("菜单快捷键保存版本");
      else if (action === "export-mp4") setShowRenderModal(true);
      else if (action === "aspect-9-16")
        commitTimeline({ ...current, width: 1080, height: 1920 }, "切换 9:16");
      else if (action === "aspect-16-9")
        commitTimeline({ ...current, width: 1920, height: 1080 }, "切换 16:9");
    });
  }, [
    desktop,
    headlessRender,
    showProjectHome,
    handleImportMediaDesktop,
    handleImportSubtitleDesktop,
    handleCreateVersion,
    commitTimeline,
  ]);

  const handleAddComponent = (type: MotionComponentType) => {
    if (!timeline) return;
    const lastEnd = timeline.motionTrack.length
      ? Math.max(...timeline.motionTrack.map((c) => c.end))
      : 0;
    const props = defaultPropsFor(type);
    const start = Number(lastEnd.toFixed(2));
    const end = Number((start + 3.5).toFixed(2));
    const newClip = {
      id: `shot_${type.toLowerCase()}_${Math.random().toString(36).slice(2, 6)}`,
      label: COMPONENT_CATALOG.find((c) => c.type === type)?.name || type,
      start,
      end,
      component: type,
      sfx: { name: "pop" as const, offsetMs: 0, volume: 0.85 },
      props: { ...props, ...preferredMotionProps(props, timeline.stylePreferences) },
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
    if (headlessRender || showProjectHome) return;
    const onKey = (e: KeyboardEvent) => {
      const current = timelineRef.current;
      if (!current) return;
      if (
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ||
        /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName || "") ||
        (e.target as HTMLElement)?.isContentEditable
      )
        return;
      if (highlightFrame !== undefined && highlightReview?.source === current) {
        if (e.key === "Escape") setHighlightFrame(undefined);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (/^(BUTTON|SUMMARY)$/.test((e.target as HTMLElement)?.tagName || "")) return;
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [headlessRender, showProjectHome, handleRedo, handleUndo, highlightFrame, highlightReview]);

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

  const handleApplyMepBatch = useCallback(
    async (batch: MepBatchRequest, preview: MepPreviewResult, sourceTimeline: MotionTimeline, expected?: VersionTarget) => {
      if (!preview.ok) {
        throw new Error("工程已更新，请重新生成并检查方案。");
      }
      if (applyingProposalRef.current) {
        throw new Error("正在保存剪辑方案。");
      }
      applyingProposalRef.current = true;
      setDirectorSaving(true);
      try {
        const queued = pendingSaveRef.current;
        if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
        else await saveDrainRef.current;
        const current = timelineRef.current;
        const source = JSON.stringify(TimelineSchema.parse(sourceTimeline));
        if (!current || JSON.stringify(TimelineSchema.parse(current)) !== source) {
          throw new Error("工程已更新，请重新生成并检查方案。");
        }
        const saved = await fetch("/__motion/timeline", { cache: "no-store" });
        const payload = saved.ok ? await saved.json() : null;
        const base = TimelineSchema.safeParse(payload?.timeline);
        if (!base.success || typeof payload?.tag !== "string" ||
            timelineRef.current !== current || JSON.stringify(base.data) !== source) {
          throw new Error("工程已变化或尚未保存，请重新下达指令。");
        }
        if (expected && (expected.projectId !== activeDiskProjectId || expected.timelineTag !== payload.tag)) {
          throw new Error("这份报告对应较早的工程版本，请重新检查。");
        }
        const response = await fetch("/__motion/mep/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json", "If-Match": payload.tag,
            ...(activeDiskProjectId ? { "X-ClipForge-Project": activeDiskProjectId } : {}) },
          body: JSON.stringify(batch),
        });
        const data = await response.json();
        if (!response.ok || !data.ok) {
          throw new Error(data.preview?.error || data.error || "无法应用剪辑方案。");
        }
        const next = TimelineSchema.parse(data.timeline);
        timelineRef.current = next;
        savedTimelineRef.current = next;
        setHistory((values) => [...values.slice(-29), current]);
        setFuture([]);
        setTimeline(next);
        auditReadRef.current++;
        setRevision(data.revision);
        const receipt: MepAuditReceipt | undefined = data.receipt;
        if (receipt) {
          setMepReceipts((previous) => [receipt, ...previous].slice(0, 40));
          startEditFollow(next, receipt.projectId ?? activeDiskProjectId, mepFollowSteps(receipt, next, batch.ops));
        }
        lastMtimeRef.current = data.mtimeMs || Date.now();
        setSyncStatus("synced");
        void refreshSnapshots();
        return { timeline: next, receipt };
      } finally {
        applyingProposalRef.current = false;
        setDirectorSaving(false);
      }
    },
    [activeDiskProjectId, flushPersistTimeline, refreshSnapshots, startEditFollow],
  );

  const openHighlightReview = useCallback((
    batch: MepBatchRequest, preview: MepPreviewResult, source: MotionTimeline, projectId: string,
  ) => {
    stopEditFollow();
    setPlaying(false);
    setHighlightFrame(undefined);
    setHighlightError("");
    setHighlightReview({ batch, preview, source, projectId });
    const deadline = autoApprove && document.visibilityState === "visible" && document.hasFocus()
      ? Date.now() + approveDelay * 1000 : undefined;
    approvalDeadlineRef.current = deadline;
    setApprovalDeadline(deadline);
    setApprovalSeconds(deadline === undefined ? undefined : approveDelay);
  }, [stopEditFollow, autoApprove, approveDelay]);

  const activeHighlightReview = highlightReview?.projectId === activeDiskProjectId &&
    highlightReview.source === timeline ? highlightReview : undefined;
  const previewHighlightTimeline = highlightFrame !== undefined
    ? activeHighlightReview?.preview.nextTimeline : undefined;
  const closeHighlightReview = () => {
    setHighlightReview(undefined);
    setHighlightFrame(undefined);
    setHighlightError("");
    approvalDeadlineRef.current = undefined;
    setApprovalDeadline(undefined);
    setApprovalSeconds(undefined);
  };

  const pauseHighlightApproval = () => {
    approvalDeadlineRef.current = undefined;
    setApprovalDeadline(undefined);
    setApprovalSeconds(undefined);
  };

  const handleHighlightNarration = async (input: NarrationInput) => {
    if (!activeHighlightReview || narrationRequest.current || applyingProposalRef.current) return;
    const review = activeHighlightReview;
    const controller = new AbortController();
    narrationRequest.current = controller;
    pauseHighlightApproval();
    setNarrationBusy(true);
    setHighlightError("");
    try {
      const target = await getSavedTimelineTarget();
      const result = await api<{ batch: MepBatchRequest; preview: MepPreviewResult }>("/motion-narration",
        { ...input, target, batch: review.batch }, undefined, controller.signal);
      if (timelineRef.current === review.source) {
        setHighlightReview({ ...review, batch: MepBatchRequestSchema.parse(result.batch), preview: result.preview });
      }
    } catch (error) {
      if (timelineRef.current === review.source && !controller.signal.aborted)
        setHighlightError(error instanceof Error ? error.message : "生成片段配音失败。");
    } finally {
      narrationRequest.current = undefined;
      setNarrationBusy(false);
    }
  };
  useEffect(() => () => narrationRequest.current?.abort(), [activeDiskProjectId]);

  const applyHighlightReview = async () => {
    if (!activeHighlightReview || narrationRequest.current || applyingProposalRef.current) return;
    const { batch, preview, source } = activeHighlightReview;
    approvalDeadlineRef.current = undefined;
    setApprovalDeadline(undefined);
    setApprovalSeconds(undefined);
    try {
      setHighlightError("");
      await handleApplyMepBatch(batch, preview, source);
      closeHighlightReview();
    } catch (error) {
      setHighlightError(error instanceof Error ? error.message : "无法保存剪辑方案。");
    }
  };

  useEffect(() => {
    if (!activeHighlightReview || approvalDeadline === undefined) return;
    const pause = pauseHighlightApproval;
    const tick = () => {
      if (approvalDeadlineRef.current !== approvalDeadline) return;
      if (!document.hasFocus() || document.visibilityState !== "visible") { pause(); return; }
      const remaining = Math.ceil((approvalDeadline - Date.now()) / 1000);
      if (remaining <= 0) void applyHighlightReview();
      else setApprovalSeconds(remaining);
    };
    tick();
    const timer = window.setInterval(tick, 100);
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", pause);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [activeHighlightReview, approvalDeadline]);

  function selectHighlight(id: string, keep: boolean) {
    if (!activeHighlightReview) return;
    const operation = activeHighlightReview.batch.ops[0];
    if (operation?.op !== "keepSemanticHighlights") return;
    const ids = new Set(operation.selectedIds ?? operation.selected.map((item) => item.id));
    if (keep) ids.add(id);
    else ids.delete(id);
    const batch: MepBatchRequest = { ...activeHighlightReview.batch, ops: [{ ...operation, selectedIds: [...ids] }] };
    const preview = previewMepBatch(activeHighlightReview.source, batch.baseRevision, batch);
    if (!preview.ok) { setHighlightError(preview.error || "当前选择无法应用。"); return; }
    setHighlightFrame(undefined);
    setHighlightError("");
    approvalDeadlineRef.current = undefined;
    setApprovalDeadline(undefined);
    setApprovalSeconds(undefined);
    setHighlightReview({ ...activeHighlightReview, batch, preview });
  }

  const handleRollbackReceipt = async (id: string) => {
    try {
      await runSavedTimelineEdit("/__motion/mep/rollback", { id }, RestoredVersionTimelineSchema, "无法撤回整批修改。");
      await refreshAuditReceipts();
    } catch (error) {
      setTimelineEditError(error instanceof Error ? error.message : "无法撤回整批修改。");
    }
  };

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
        void handleApplyMepBatch(fixBatch, applied.preview, current).catch((error: unknown) => {
          setRenderError(error instanceof Error ? error.message : "无法应用修复。");
        });
      }
    },
    [qcReport, revision, handleApplyMepBatch],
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

  const handleUndoSingleOp = async (receiptId: string, opIndex: number, reportError: (message: string) => void = setTimelineEditError) => {
    try {
      stopEditFollow();
      await runSavedTimelineEdit("/__motion/mep/undo-single", { receiptId, opIndex }, RestoredVersionTimelineSchema, "无法撤回这项修改。", true);
      await refreshAuditReceipts();
    } catch (error) {
      reportError(error instanceof Error ? error.message : "无法撤回这项修改。");
    }
  };

  const beatsSec = useMemo(() => {
    if (!timeline) return [];
    const grid = measuredGrid?.forTimeline === timeline ? measuredGrid.grid : timeline.beatGrid;
    if (!grid) return [];
    const music = timeline.audioTracks.find((clip) => clip.id === grid.audioId && clip.src === grid.src &&
      clip.role === "bgm" && !clip.muted && clip.volume > 0);
    if (!music) return [];
    return grid.beats.map((at) => music.start + at - (music.sourceStart ?? 0))
      .filter((at) => at >= music.start && at < music.end);
  }, [measuredGrid, timeline]);

  const showMeasuredBeatGrid = useCallback((grid: BeatGrid, sourceTimeline: MotionTimeline) => {
    if (timelineRef.current === sourceTimeline) setMeasuredGrid({ forTimeline: sourceTimeline, grid });
  }, []);

  const handleSnapToBeats = useCallback(async (targetClipId: string) => {
    const current = timelineRef.current;
    if (!current || beatScanRef.current) return;
    beatScanRef.current = true;
    setScanningBeats(true);
    setTimelineEditError("");
    try {
      const response = await fetch("/__motion/director-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "按音乐节拍切画面", scope: "whole", targetClipId, timeline: current }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.summary || result.error || "音乐节拍检测失败。");
      if (timelineRef.current !== current) throw new Error("检测期间工程已更新，请重新检测节拍。");
      if (result.noOp) {
        showMeasuredBeatGrid(BeatGridSchema.parse(result.beatGrid), current);
        setAiFeedback(result.summary);
      } else {
        await handleApplyMepBatch(result.batch, result.preview, current);
        setAiFeedback(result.summary);
      }
    } catch (error) {
      setTimelineEditError(error instanceof Error ? error.message : "节拍检测失败。");
    } finally {
      beatScanRef.current = false;
      setScanningBeats(false);
    }
  }, [handleApplyMepBatch, showMeasuredBeatGrid]);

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
    (type: CanvasOverlay["type"], preset?: CanvasLibraryItem, dropTime?: number) => {
      const current = timelineRef.current;
      if (!current || current.lockedTracks?.overlay) return;
      const image = type === "image" ? mediaAssets.find((asset) => asset.kind === "image" && !asset.missing) : undefined;
      if (type === "image" && !image) {
        setTimelineEditError("请先导入图片，再添加图片图层。");
        setLeftTab("media");
        return;
      }
      const start = Math.round(Math.max(0, dropTime ?? currentTimeRef.current) * current.fps) / current.fps;
      const end = Math.max(start + 0.5, Math.min(current.durationSec, start + 3.5));
      const ov: CanvasOverlay = {
        id: "ov_" + crypto.randomUUID(),
        type,
        label: preset?.label ?? (
          type === "customCode"
            ? "自定义函数动效层"
            : type === "image"
              ? "自由图片图层"
              : type === "sticker"
                ? "贴纸角标"
                : "自由文字图层"),
        start,
        end,
        x: 50,
        y: preset?.y ?? (type === "sticker" ? 16 : 24),
        scale: 1,
        animation: type === "sticker" ? "loop" : "entrance",
        text: preset?.text ?? (
          type === "customCode"
            ? "frame(t) 代码动效"
            : type === "image"
              ? "图片叠加"
              : type === "sticker"
                ? "✨ 重点标注"
                : "双击文字修改 · 拖动定位"),
        color: "#ffffff",
        bgColor: preset?.bgColor ?? (
          type === "image"
            ? "rgba(0, 0, 0, 0.16)"
            : type === "sticker"
              ? "rgba(255, 159, 10, 0.34)"
              : "rgba(10, 132, 255, 0.28)"),
        ...(image ? { imageSrc: image.src, widthPx: 260 } : {}),
        ...(type === "customCode" ? { code: DEFAULT_CUSTOM_MOTION_CODE } : {}),
      };
      const added = commitTimelineUpdater(
        (latest) => latest.lockedTracks?.overlay ? null : {
          ...latest,
          canvasOverlays: [...(latest.canvasOverlays ?? []), ov],
          durationSec: Math.max(latest.durationSec, ov.end),
        },
        `新增${ov.label}`, true,
      );
      if (added) {
        setSelectedId(ov.id);
        if (preset) {
          setPlaying(false);
          setCurrentTime(start);
        }
      }
    },
    [commitTimelineUpdater, mediaAssets],
  );

  const [customMotionDraft, setCustomMotionDraft] = useState<CustomMotionDraft>();
  const previewCustomMotion = useCallback((id: string, draft?: CustomMotionDraft) => {
    setCustomMotionDraft((previous) => draft ?? (previous?.id === id ? undefined : previous));
  }, []);
  const stageTimeline = useMemo(() => {
    if (!timeline || timeline.lockedTracks?.overlay || !customMotionDraft || !timeline.canvasOverlays) return timeline;
    const item = timeline.canvasOverlays.find((overlay) => overlay.id === customMotionDraft.id);
    if (!item || (item.code ?? "") !== customMotionDraft.base) return timeline;
    return {
      ...timeline,
      canvasOverlays: timeline.canvasOverlays.map((overlay) =>
        overlay.id === item.id ? { ...overlay, code: customMotionDraft.code } : overlay),
    };
  }, [customMotionDraft, timeline]);

  const applyCustomMotion = useCallback((draft: CustomMotionDraft) => {
    commitTimelineUpdater((latest) => {
      const overlays = latest.canvasOverlays ?? [];
      const item = overlays.find((overlay) => overlay.id === draft.id);
      if (latest.lockedTracks?.overlay || item?.type !== "customCode" || (item.code ?? "") !== draft.base) return null;
      return {
        ...latest,
        canvasOverlays: overlays.map((overlay) =>
          overlay.id === draft.id ? { ...overlay, code: draft.code } : overlay),
      };
    }, "应用自定义动效", true);
  }, [commitTimelineUpdater]);

  const handleUpdateOverlay = useCallback(
    (overlayId: string, patch: Partial<CanvasOverlay>) => {
      commitTimelineUpdater((latest) => {
        const overlays = latest.canvasOverlays ?? [];
        const overlay = overlays.find(({ id }) => id === overlayId);
        if (latest.lockedTracks?.overlay || !overlay) return null;
        const updated = { ...overlay, ...patch };
        if (JSON.stringify(overlay) === JSON.stringify(updated)) return null;
        return {
          ...latest,
          canvasOverlays: overlays.map((item) => item.id === overlayId ? updated : item),
        };
      }, "调整画布图层", true);
    },
    [commitTimelineUpdater],
  );

  const handleUpdateCaptionStyle = useCallback((patch: CaptionStyle) => {
    commitTimelineUpdater((latest) => latest.lockedTracks?.subtitle ? null : {
      ...latest,
      captionStyle: { ...latest.captionStyle, ...patch },
    }, "更新字幕样式与位置", true);
  }, [commitTimelineUpdater]);

  const handleEditCanvasOverlay = useCallback((
    overlay: Pick<CanvasOverlay, "id" | "start" | "end">, edit: CanvasOverlayEdit,
  ) => {
    const reasons = { move: "移动画布图层", trim: "裁切画布图层", split: "分割画布图层",
      duplicate: "复制画布图层", delete: "删除画布图层" };
    let picked = overlay.id;
    const saved = commitTimelineUpdater((latest) => {
      const result = applyCanvasOverlayEdit(latest, overlay, edit);
      if (result) picked = result.selectedId;
      return result?.timeline ?? null;
    }, reasons[edit.type], true);
    if (saved) setSelectedId(picked);
    return !!saved;
  }, [commitTimelineUpdater]);

  const refreshDiskProjects = useCallback(async () => {
    if (applyingProposalRef.current) return;
    const request = ++projectListRequest.current;
    try {
      const res = await fetch("/__motion/projects", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (request === projectListRequest.current && Array.isArray(data.projects)) {
        setDiskProjects(data.projects);
        setActiveDiskProjectId(String(data.activeProjectId || ""));
      }
    } catch {
      // browser static fallback uses savedProjects in localStorage
    }
  }, []);

  useEffect(() => {
    if (!headlessRender) void refreshDiskProjects();
  }, [headlessRender, refreshDiskProjects]);

  const getSavedTimelineTarget = async (): Promise<VersionTarget> => {
    if (!activeDiskProjectId || applyingProposalRef.current) throw new Error("请等待当前编辑保存。");
    const queued = pendingSaveRef.current;
    if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
    else await saveDrainRef.current;
    const saved = savedTimelineRef.current;
    if (!saved || saved !== timelineRef.current) throw new Error("请先保存工程再继续。");
    const res = await fetch("/__motion/timeline", { cache: "no-store" });
    if (!res.ok) throw new Error("无法读取已保存的工程。");
    const data = await res.json();
    if (JSON.stringify(TimelineSchema.parse(data.timeline)) !== JSON.stringify(TimelineSchema.parse(saved)) ||
        typeof data.tag !== "string" || saved !== timelineRef.current) {
      throw new Error("工程已更新，请重新载入后再继续。");
    }
    return { projectId: activeDiskProjectId, timelineTag: data.tag };
  };

  const handleExportTalkingHead = async (target?: VersionTarget): Promise<ProjectExportResult> => {
    if (!desktop?.renderProjectMp4) return { ok: false, error: "请在 ClipForge 桌面版导出 MP4。", target };
    if (rendering || autoExportPending.current) return { ok: false, error: "已有成片正在导出。", target };
    autoExportPending.current = true;
    setRendering(true);
    setRenderProgress(null);
    setRenderOutputPath("");
    setRenderQuality(null);
    setRenderQualityError("");
    setRenderError("");
    try {
      target ??= await getSavedTimelineTarget();
      const result = await desktop.renderProjectMp4(target, exportPresentation);
      if (!result.ok) throw new Error(result.canceled ? "已取消导出。" : "MP4 导出失败。");
      setRenderOutputPath(result.outputPath);
      setRenderQuality(result.quality ?? null);
      return {
        ok: true, outputPath: result.outputPath, playbackUrl: result.playbackUrl,
        findings: result.quality?.findings.length ?? 0,
      };
    } catch (error) {
      const message = error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
        : "MP4 导出失败。";
      return { ok: false, error: message, target };
    } finally {
      autoExportPending.current = false;
      setRendering(false);
    }
  };

  const handleInspectProject = async (): Promise<ProjectInspection> => {
    if (!desktop?.inspectProjectMp4) throw new Error("请在 ClipForge 桌面版试渲染。");
    if (rendering || autoExportPending.current) throw new Error("请等待当前渲染结束。");
    autoExportPending.current = true;
    setRendering(true);
    setRenderProgress(null);
    try {
      const target = await getSavedTimelineTarget();
      const saved = timelineRef.current;
      const result = await desktop.inspectProjectMp4(target, exportPresentation);
      if (result.canceled) throw new Error("已取消试渲染。");
      if (saved !== timelineRef.current) throw new Error("工程已更新，请重新试渲染。");
      if (!result.ok || !result.quality?.decodable) throw new Error("未取得可解码的试渲染报告。");
      return { target, quality: result.quality, unresolvedDucking: result.unresolvedDucking ?? 0 };
    } catch (error) {
      const message = error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
        : "试渲染自查失败。";
      throw new Error(message);
    } finally {
      autoExportPending.current = false;
      setRendering(false);
      setRenderProgress(null);
    }
  };

  const openDiskProject = useCallback(async (
    action: { id: string } | { title: string; timeline: MotionTimeline },
    surfaceError = false,
  ) => {
    if (applyingProposalRef.current) {
      if (surfaceError) throw new Error("正在保存当前工程，请稍后再试。");
      return;
    }
    applyingProposalRef.current = true;
    projectListRequest.current++;
    try {
      const queued = pendingSaveRef.current;
      if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
      else await saveDrainRef.current;
      if (savedTimelineRef.current !== timelineRef.current) {
        throw new Error("当前工程尚未保存，请先保存再切换工程。");
      }
      const endpoint = "id" in action ? "/__motion/projects/switch" : "/__motion/projects";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "工程切换失败。");
      const next = TimelineSchema.parse(data.timeline);
      savedTimelineRef.current = next;
      timelineRef.current = next;
      setTimeline(next);
      setHistory([]);
      setFuture([]);
      setExcludedCueIds([]);
      setPlaying(false);
      setCurrentTime(0);
      setSyncStatus("synced");
      setSelectedId(next.motionTrack[0]?.id || next.mediaTrack[0]?.id || "");
      setActiveDiskProjectId(data.index.activeProjectId);
      lastMtimeRef.current = data.mtimeMs || Date.now();
      if (Array.isArray(data.index?.projects)) setDiskProjects(data.index.projects);
      setShowProjectsModal(false);
    } catch (error) {
      if (surfaceError) throw error;
      setProjectError(error instanceof Error ? error.message : "工程切换失败。");
      setShowProjectsModal(true);
    } finally {
      applyingProposalRef.current = false;
    }
  }, [flushPersistTimeline]);

  const handleSwitchDiskProject = async (id: string) => {
    try {
      await openDiskProject({ id }, true);
      setShowProjectHome(false);
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : "工程切换失败。");
    }
  };

  const getBatchExportTarget = async (projectId: string) => {
    const active = projectId === activeDiskProjectId ? await getSavedTimelineTarget() : undefined;
    const saved = await readSavedProjectTimeline(projectId, active?.timelineTag);
    return { target: { projectId, timelineTag: saved.tag }, title: saved.timeline.title };
  };

  const handleRunBatchExportJob = async (job: BatchQueueJob) => {
    if (job.target.projectId === activeDiskProjectId) await getSavedTimelineTarget();
    if (job.format === "mp4") {
      if (!desktop?.renderProjectMp4) throw new Error("请在 ClipForge 桌面版导出 MP4。");
      if (rendering || autoExportPending.current) throw new Error("请等待当前渲染结束。");
      autoExportPending.current = true;
      setRendering(true);
      setRenderProgress(null);
      try {
        const result = await desktop.renderProjectMp4(job.target, {
          resolution: job.resolution, fps: job.fps, lufsTarget: job.lufsTarget, queueId: job.id,
        });
        if (!result.ok && !result.canceled) throw new Error("MP4 导出失败。");
        return;
      } catch (cause) {
        const message = cause instanceof Error
          ? cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
          : "MP4 导出失败。";
        throw new Error(message);
      } finally {
        autoExportPending.current = false;
        setRendering(false);
        setRenderProgress(null);
      }
    }
    const { timeline: current } = await readSavedProjectTimeline(job.target.projectId, job.target.timelineTag);
    const name = current.title.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "ClipForge";
    if (job.format === "srt") {
      downloadTextArtifact(exportSrtFromTimeline(current), `${name}.srt`);
    } else {
      downloadTextArtifact(exportEdlFromTimeline(current), `${name}.edl.json`, "application/json;charset=utf-8");
    }
  };

  const handleCreatePhotoStory = useCallback(async (input: PhotoStoryInput) => {
    if (applyingProposalRef.current) throw new Error("正在保存当前工程，请稍后再试。");
    applyingProposalRef.current = true;
    try {
      const queued = pendingSaveRef.current;
      if (queued) await flushPersistTimeline(queued.timeline, queued.reason);
      else await saveDrainRef.current;
      const current = timelineRef.current;
      const response = await fetch("/__motion/timeline");
      const saved = response.ok ? await response.json() : null;
      if (!current || typeof saved?.tag !== "string" ||
          JSON.stringify(TimelineSchema.parse(saved.timeline)) !== JSON.stringify(TimelineSchema.parse(current))) {
        throw new Error("当前工程尚未保存或已更新，请刷新后重试。");
      }
      const created = await fetch("/__motion/photo-story", {
        method: "POST",
        headers: { "Content-Type": "application/json", "If-Match": saved.tag },
        body: JSON.stringify(input),
      });
      const result = await created.json();
      if (!created.ok || !result.ok) throw new Error(result.error || "无法生成照片工程。");
      const next = TimelineSchema.parse(result.timeline);
      timelineRef.current = next;
      savedTimelineRef.current = next;
      setTimeline(next);
      setHistory([]);
      setFuture([]);
      setExcludedCueIds([]);
      setPlaying(false);
      setCurrentTime(0);
      setSelectedId(next.mediaTrack[0]?.id || "");
      setActiveDiskProjectId(result.project.id);
      setDiskProjects(result.index.projects);
      setSyncStatus("synced");
      setExportAspect("original");
      setExportFit(undefined);
      setExportFps(undefined);
      setAiFeedback(`已生成五镜照片短片 · ${next.durationSec.toFixed(2)} 秒 · 4 处实测音乐切换`);
    } finally {
      applyingProposalRef.current = false;
    }
  }, [flushPersistTimeline]);

  const handleApplyTemplatePreset = useCallback(
    (nextTimeline: MotionTimeline, templateName: string) => {
      setPlaying(false);
      commitTimeline(nextTimeline, `套用模板：${templateName}`, true);
      setSelectedId(nextTimeline.motionTrack[0]?.id || "");
      setCurrentTime(0);
    },
    [commitTimeline],
  );

  const handleToggleTrackLock = useCallback(
    (track: keyof LockedTracks) => {
      commitTimelineUpdater((latest) => {
        const cur = latest.lockedTracks || {
          motion: false,
          media: false,
          subtitle: false,
          audio: false,
          overlay: false,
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
    (gapStart: number, gapEnd: number, track: TimelineGapTrack) => {
      const current = timelineRef.current;
      if (!current) return;
      const res = closeGapInTimeline(current, gapStart, gapEnd, track);
      if (!res.ok) {
        setTimelineEditError(res.error);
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
    if (!current.motionTrack.some((clip) => clip.wordAnchor)) return;
    void flushPersistTimeline(current, "重新核对词锚点");
  }, [flushPersistTimeline]);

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

  const workspaceStylePreferences = {
    accentColor: workspacePrefs.defaultAccentColor,
    fontFamily: workspacePrefs.defaultFontFamily,
    animationSpeed: workspacePrefs.defaultAnimationSpeed,
    strokeWidth: workspacePrefs.defaultStrokeWidth,
    notes: workspacePrefs.notes?.trim() || undefined,
  };

  const buildBlankProject = () => TimelineSchema.parse({
    version: "1.0",
    title: `未命名工程 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 10,
    theme: workspacePrefs.defaultTheme,
    stylePreferences: workspaceStylePreferences,
  });

  const handleNewBlankProject = () => {
    const blank = buildBlankProject();
    if (showProjectHome) {
      void createFromProjectHome(blank).catch((error) => {
        setProjectError(error instanceof Error ? error.message : "无法新建工程。");
      });
    } else {
      void openDiskProject({ title: blank.title, timeline: blank });
    }
  };

  const createFromProjectHome = async (draft = buildBlankProject()) => {
    await openDiskProject({ title: draft.title, timeline: draft }, true);
    setMediaImportErrors([]);
    setLeftTab("media");
    setShowProjectHome(false);
  };

  const importFromProjectHome = async (files: File[]): Promise<BatchImportError[]> => {
    const assets: WorkspaceMediaAsset[] = [];
    const errors: BatchImportError[] = [];
    for (const file of files) {
      if (/\.(srt|vtt)$/i.test(file.name)) {
        errors.push({ fileName: file.name, reason: "请在剪辑台的「字幕」页导入字幕。" });
        continue;
      }
      const result = await tryUploadToDisk(file);
      if (result.asset) assets.push(result.asset);
      if (result.error) errors.push(result.error);
    }
    const first = assets[0];
    if (!first) return errors;
    mergeMediaAssets(assets);
    const visual = assets.find(({ kind, width, height }) => kind !== "audio" && width && height);
    const blank = buildBlankProject();
    let draft: MotionTimeline = {
      ...blank,
      title: first.name.replace(/\.[^.]+$/, "").trim().slice(0, 120) || blank.title,
      durationSec: MIN_CLIP_DURATION_SEC,
      aspectFitMode: "contain",
    };
    if (visual?.width && visual.height && visual.width >= visual.height) {
      draft.width = visual.width > visual.height ? 1920 : 1080;
      draft.height = 1080;
    }
    let end = 0;
    for (const asset of assets) {
      const placed = placeMediaAsset(draft, asset, end);
      if ("error" in placed) {
        errors.push({ fileName: asset.name, reason: placed.error });
        continue;
      }
      draft = placed.timeline;
      end = draft.durationSec;
    }
    if (end > 0) {
      await createFromProjectHome(draft);
      setMediaImportErrors(errors);
    }
    return errors;
  };

  const handleAddMediaAssetToTimeline = useCallback(
    (asset: WorkspaceMediaAsset, atSec?: number) => {
      if (asset.missing || asset.kind === "subtitle") return;
      let id = "";
      const saved = commitTimelineUpdater((latest) => {
        const placed = placeMediaAsset(latest, asset, atSec);
        if ("error" in placed) {
          setTimelineEditError(placed.error);
          return null;
        }
        id = placed.id;
        return placed.timeline;
      }, `添加素材「${asset.name}」至时间线`, true);
      if (saved && atSec !== undefined) {
        setPlaying(false);
        setCurrentTime(atSec);
        setSelectedId(id);
      }
    },
    [commitTimelineUpdater],
  );

  const handleAddSoundEffect = useCallback((name: SfxName, at = currentTimeRef.current) => {
    const preset = SFX_LIBRARY[name];
    const saved = commitTimelineUpdater((latest) => {
      if (latest.lockedTracks?.audio) {
        setTimelineEditError("音频轨已锁定，请解锁后添加音效。");
        return null;
      }
      const start = Number(Math.max(0, Math.min(at, latest.durationSec)).toFixed(3));
      const end = Number((start + preset.duration).toFixed(3));
      return {
        ...latest,
        durationSec: Math.max(latest.durationSec, end),
        audioTracks: [...latest.audioTracks, {
          id: `sfx_${crypto.randomUUID()}`, role: "sfx", label: preset.label,
          src: sfxSource(name), start, end, sourceStart: 0, volume: .65, lufsTarget: -16,
        }],
      };
    }, `添加音效「${preset.label}」`, true);
    if (saved) {
      setPlaying(false);
      setCurrentTime(Number(Math.max(0, Math.min(at, saved.durationSec)).toFixed(3)));
    }
  }, [commitTimelineUpdater]);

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

  const projectSettings = showProjectsModal && timeline && (
    <Modal
      title="项目与工作区偏好"
      onClose={() => setShowProjectsModal(false)}
      className="studio-export-dialog"
    >
      <div className="projects-modal-body">
        <div className="row between wrap" style={{ gap: 8 }}>
          <strong>工程与本地快照</strong>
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
              onClick={handleNewBlankProject}
            >
              <Plus size={12} /> 新建空白项目
            </button>
          </div>
        </div>
        <Suspense fallback={null}>
          <ProjectPackagesPanel
            getSavedTarget={getSavedTimelineTarget}
            onImported={async () => { await Promise.all([refreshDiskProjects(), refreshMediaAssets()]); }}
            onOpen={(id) => void handleSwitchDiskProject(id)}
          />
        </Suspense>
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
                  onClick={() => void handleSwitchDiskProject(dp.id)}
                >
                  {dp.id === activeDiskProjectId ? "打开中" : "切换"}
                </button>
              </div>
            ))}
          {projectError && <p className="warning" role="alert">{projectError}</p>}
          {savedProjects.map((proj) => (
            <div key={proj.id} className="project-row-card">
              <div>
                <strong>{proj.name}</strong>
                <span className="mono">
                  本地快照 · {proj.timeline.width}×{proj.timeline.height} ·{" "}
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
        <Suspense fallback={<p role="status">正在加载偏好…</p>}>
          <WorkspacePreferencesPanel
            key={activeDiskProjectId}
            project={timeline.stylePreferences}
            referenceProjects={diskProjects.filter(({ id }) => id !== activeDiskProjectId)}
            onCopyProjectPreferences={async (id) => {
              const current = timelineRef.current;
              const { timeline: reference } = await readSavedProjectTimeline(id);
              if (!reference.stylePreferences || !Object.values(reference.stylePreferences).some((value) => value !== undefined && value !== "")) {
                throw new Error("所选工程还没有保存风格偏好。");
              }
              if (current !== timelineRef.current) throw new Error("当前工程已更新，请重新选择来源。");
              if (JSON.stringify(current?.stylePreferences) === JSON.stringify(reference.stylePreferences)) return;
              const next = commitTimelineUpdater((latest) => ({
                ...latest, stylePreferences: reference.stylePreferences,
              }), `从「${reference.title}」复制工程偏好`, true);
              if (!next) throw new Error("工程正在保存，请稍后重试。");
              await saveDrainRef.current;
              if (savedTimelineRef.current !== next &&
                  JSON.stringify(savedTimelineRef.current?.stylePreferences) !== JSON.stringify(next.stylePreferences)) {
                throw new Error("无法保存工程偏好。");
              }
            }}
            workspace={workspacePrefs}
            onUpdateWorkspace={handleUpdateWorkspacePrefs}
            onUpdateProject={(patch) => commitTimelineUpdater((current) => ({
              ...current,
              stylePreferences: { ...current.stylePreferences, ...patch },
            }), "更新工程偏好")}
            onApplyWorkspace={() => commitTimelineUpdater((current) => ({
              ...current,
              theme: workspacePrefs.defaultTheme,
              stylePreferences: workspaceStylePreferences,
            }), "应用工作区偏好")}
            onPromoteProject={() => handleUpdateWorkspacePrefs({
              defaultTheme: timeline.theme,
              defaultAccentColor: timeline.stylePreferences?.accentColor ?? workspacePrefs.defaultAccentColor,
              defaultFontFamily: timeline.stylePreferences?.fontFamily ?? workspacePrefs.defaultFontFamily,
              defaultAnimationSpeed: timeline.stylePreferences?.animationSpeed ?? workspacePrefs.defaultAnimationSpeed,
              defaultStrokeWidth: timeline.stylePreferences?.strokeWidth ?? workspacePrefs.defaultStrokeWidth,
              notes: timeline.stylePreferences?.notes,
            })}
          />
        </Suspense>
      </div>
    </Modal>
  );

  const showProjectSettings = () => {
    if (!showProjectHome) handleSaveCurrentProjectToList();
    void refreshDiskProjects();
    setProjectError("");
    setShowProjectsModal(true);
  };

  if (showProjectHome) {
    return (
      <>
        <ProjectHome platform={desktop?.platform} projects={diskProjects} activeId={activeDiskProjectId}
          activeTitle={timeline?.title} ready={Boolean(timeline && activeDiskProjectId && !timelineEditSaving && !directorSaving && !versionBusy)}
          assets={mediaAssets}
          onAssetsAdded={mergeMediaAssets}
          onCreatePhotoStory={async (input) => {
            await handleCreatePhotoStory(input);
            setLeftTab("media");
            setShowProjectHome(false);
          }}
          onResume={() => setShowProjectHome(false)}
          onOpen={async (id) => {
            if (id !== activeDiskProjectId) await openDiskProject({ id }, true);
            setShowProjectHome(false);
          }}
          onCreate={createFromProjectHome}
          onImport={importFromProjectHome}
          onCommand={(text) => {
            if (applyingProposalRef.current || !activeDiskProjectId || unsentHomeCommand.current) return;
            const request = { projectId: activeDiskProjectId, text };
            unsentHomeCommand.current = request;
            setHomeCommand(request);
            setShowProjectHome(false);
          }}
          onSettings={showProjectSettings} />
        {projectSettings}
      </>
    );
  }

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
          displayWidth={injectedRender ? window.innerWidth : timeline.width}
          displayHeight={injectedRender ? window.innerHeight : timeline.height}
          captureFrames={injectedRender}
          playing={false}
          showSubtitles={timeline.burnInSubtitles !== false}
        />
      </div>
    );
  }

  const selectedClip = timeline.motionTrack.find((c) => c.id === selectedId);
  const selectedMedia = timeline.mediaTrack.find(({ id }) => id === selectedId);
  const selectedOverlay = timeline.canvasOverlays?.find((overlay) => overlay.id === selectedId);
  const canSplit =
    !!selectedClip &&
    currentTime > selectedClip.start + MIN_CLIP_DURATION_SEC &&
    currentTime < selectedClip.end - MIN_CLIP_DURATION_SEC;

  const activeBgm = timeline.audioTracks.find((a) => a.role === "bgm");
  const bgmDuckingRanges = activeBgm
    ? currentDucking?.plan?.ranges.filter((span) => span.start < activeBgm.end && span.end > activeBgm.start) ?? []
    : [];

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
          return packAllTracks(res.nextTimeline);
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


  const { timeline: exportPreview, width: exportWidth, height: exportHeight } = prepareMotionExport(
    timeline, { ...exportPresentation, format: exportFormat === "project" ? undefined : exportFormat },
  );
  const exportPreviewScale = Math.min(320 / exportWidth, 188 / exportHeight);
  const exportPreviewLastFrame = (Math.ceil(timeline.durationSec * exportPreview.fps) - 1) / exportPreview.fps;
  const exportPreviewTime = Math.min(exportPreviewAt ?? currentTime, exportPreviewLastFrame);
  const { media: previewMedia } = getMotionFrame(exportPreview, exportPreviewTime, false);
  const previewAsset = mediaAssets.find((asset) => asset.src === previewMedia?.src);
  const emptyArea = previewAsset?.width && previewAsset.height
    ? Math.max(0, 1 - containedAreaFraction(previewAsset.width, previewAsset.height, exportWidth, exportHeight))
    : 0;

  return (
    <div
      className={`app studio-workspace motion-studio-app${desktop ? "" : " motion-studio-web"}`}
      data-desktop-platform={desktop?.platform}
    >
      <header className="titlebar">
        <div className="brand">
          <button type="button" className="button subtle" aria-label="返回项目列表" title="返回项目列表"
            onClick={() => {
              stopEditFollow();
              setPlaying(false);
              stopAudioPreview();
              setPreviewAudioId("");
              void refreshDiskProjects();
              setShowProjectHome(true);
            }}>
            <ArrowLeft size={15} />
          </button>
          <span className="brand-mark">
            <Clapperboard />
          </span>
          <strong>ClipForge</strong>
          <span className="motion-project-title" title={timeline.title}>{timeline.title}</span>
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
          <span className="motion-sync-state">
            <RefreshCw size={12} />
            {syncStatus === "synced"
              ? "已保存"
              : syncStatus === "saving"
                ? "正在保存…"
                : "本地缓存模式"}
          </span>

          <button
            type="button"
            className="button subtle"
            title="管理项目列表与工作区偏好"
            onClick={showProjectSettings}
          >
            <FolderOpen size={14} />
            项目 ({Math.max(1, diskProjects.length || savedProjects.length)})
          </button>

          {desktop && (
            <WorkbenchRecording desktop={desktop} open={showWorkbenchRecording}
              onOpenChange={setShowWorkbenchRecording}
              onImported={(asset) => {
                mergeMediaAssets([asset]);
                setLeftTab("media");
              }}
              onInsert={handleAddMediaAssetToTimeline} />
          )}
          <details className="motion-project-menu" onClick={(event) => {
            if ((event.target as HTMLElement).closest("button")) event.currentTarget.open = false;
          }}>
            <summary className="button subtle">更多 <ChevronDown size={13} /></summary>
            <div className="motion-project-actions">
              <button type="button" className="button subtle" onClick={handleNewBlankProject}>
                <Plus size={14} /> 新建工程
              </button>
              <button type="button" className="button subtle" onClick={() => {
                selectLibraryTab("transcript");
                setCaptionGenerationSource("");
              }}>
                <Sparkles size={14} /> AI 字幕生成
              </button>
              <button type="button" className="button subtle" onClick={() => {
                selectLibraryTab("transcript");
                setCaptionStyleOpen(true);
              }}>
                <Type size={14} /> 字幕样式
              </button>
              <button type="button" className="button subtle"
                disabled={!selectedMedia || selectedMedia.aspectFitMode === "cover" ||
                  Boolean(videoClipEdit) || timeline.lockedTracks?.media}
                onClick={() => selectedMedia && handleChangeMediaFit(selectedMedia.id, "cover")}>
                <Maximize size={14} /> 画面铺满画布
              </button>
              <button type="button" className="button subtle" disabled={!timeline.audioTracks.some((track) => !track.muted && track.volume > 0)}
                onClick={() => setAudioBalanceOpen(true)}>
                <Volume2 size={14} /> 统一响度
              </button>
              <button type="button" className="button subtle" onClick={() => {
                setBatchModalOpened(true);
                setShowBatchModal(true);
              }}>
                <Layers size={14} /> 批量与日志
              </button>
              {desktop && <button type="button" className="button subtle" onClick={() => setShowWorkbenchRecording(true)}>
                <Film size={14} /> 录制工作台
              </button>}
              <a className="button subtle" href="?legacy=1"><Film size={14} /> 实拍剪辑工作台</a>
            </div>
          </details>
          <button
            type="button"
            data-ai-target="ai-trigger"
            className="button motion-ai-primary-btn"
            onClick={() => {
              setAiFeedback("");
              setSmartEditOpen(true);
              setCompactPanel("assistant");
            }}
          >
            <Sparkles size={14} />
            AI 智能剪辑
          </button>

          <button
            type="button"
            className="button subtle"
            disabled={versionBusy}
            onClick={() => {
              setTimelineEditError("");
              void handleCreateVersion("手动保存版本", setTimelineEditError);
            }}
          >
            <History size={14} />
            保存版本
          </button>

          <button
            type="button"
            className="button primary"
            onClick={() => setShowRenderModal(true)}
          >
            <Download size={14} />
            导出
          </button>
        </div>
      </header>

      <div className="shell">
        <main className="main editor-main motion-editor-main" data-compact-panel={compactPanel}>
          <nav className="motion-compact-navigation" aria-label="剪辑工作区">
            {([["media", "素材"], ["assistant", "方案"], ["timeline", "时间线"]] as const).map(([id, label]) => (
              <button key={id} type="button" className="button subtle"
                aria-pressed={compactPanel === id} onClick={() => setCompactPanel(id)}>{label}</button>
            ))}
          </nav>
          <div className="editor-grid">
            {/* Left Sidebar: 6 Motion Components + Transcript Rough Cut + Global Config */}
            <aside className="library motion-library" aria-label="素材与工具">
              <div className="motion-library-navigation">
                {LIBRARY_TABS.map(({ name, entries }, index) => (
                  <div key={name} className={`segments motion-left-tabs apple-segmented ${index ? "motion-tools-tabs" : ""}`}
                    role="tablist" aria-label={name}>
                    {entries.map(([tab, label]) => (
                      <button type="button" key={tab} role="tab" aria-selected={leftTab === tab}
                        className={leftTab === tab ? "active" : ""} onClick={() => selectLibraryTab(tab)}>{label}</button>
                    ))}
                  </div>
                ))}
              </div>
              {leftTab === "media" ? (
                <MediaLibraryPanel
                  timeline={timeline}
                  assets={mediaAssets}
                  importErrors={mediaImportErrors}
                  onAssetsAdded={(valid, errors) => {
                    if (valid.length) mergeMediaAssets(valid);
                    setMediaImportErrors(errors);
                  }}
                  onAssetRelinked={() => setMediaRevision((revision) => revision + 1)}
                  onRefreshAssets={refreshMediaAssets}
                  onAddAssetToTimeline={handleAddMediaAssetToTimeline}
                  onImportSrtAsset={(asset) => void handleImportSrtAsset(asset)}
                />
              ) : leftTab === "templates" ? (
                <TemplateGalleryPanel
                  timeline={timeline}
                  revision={revision}
                  onApplyTemplate={handleApplyTemplatePreset}
                  onOpenKnowledge={() => {
                    void getSavedTimelineTarget().then(() => {
                      window.location.assign("?legacy=1&knowledge=1");
                    }).catch((error: unknown) => {
                      setTimelineEditError(error instanceof Error ? error.message : "无法打开知识讲解。");
                    });
                  }}
                  onCreateTemplateProject={async (next) => {
                    await openDiskProject({ title: next.title, timeline: next }, true);
                    setLeftTab("media");
                  }}
                  assets={mediaAssets}
                  onAssetsAdded={mergeMediaAssets}
                  onCreatePhotoStory={handleCreatePhotoStory}
                  onImportBundle={(imported) => {
                    commitTimeline(imported, "导入 .motion 工程文件", true);
                    setRevision((r) => r + 1);
                    setSelectedId(imported.motionTrack[0]?.id || "");
                    setCurrentTime(0);
                  }}
                />
              ) : leftTab === "components" ? (
                <>
                  <button
                    type="button"
                    className="button primary w-full"
                    disabled={insertingIntro}
                    onClick={() => void handleInsertIntro().catch((error: unknown) =>
                      setTimelineEditError(error instanceof Error ? error.message : "无法插入片头。"))}
                  >
                    <Sparkles size={14} /> {insertingIntro ? "正在插入片头…" : "插入片头"}
                  </button>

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
                    <strong style={{ fontSize: 12 }}>画布图层</strong>
                    <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                      <button
                        type="button"
                        className="button subtle small"
                        disabled={timeline.lockedTracks?.overlay}
                        onClick={() => handleAddCanvasOverlay("text")}
                      >
                        <Type size={11} /> + 自由文字
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        disabled={timeline.lockedTracks?.overlay}
                        onClick={() => handleAddCanvasOverlay("sticker")}
                      >
                        <Sparkles size={11} /> + 贴纸角标
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        disabled={timeline.lockedTracks?.overlay}
                        onClick={() => handleAddCanvasOverlay("image")}
                      >
                        <Layers size={11} /> + 自由图片
                      </button>
                      <button
                        type="button"
                        className="button subtle small"
                        disabled={timeline.lockedTracks?.overlay}
                        onClick={() => handleAddCanvasOverlay("customCode")}
                      >
                        <Code2 size={11} /> + frame(t) 代码层
                      </button>
                    </div>
                    {timeline.canvasOverlays && timeline.canvasOverlays.length > 0 && (
                      <div className="grid gap-1 mt-2">
                        {timeline.canvasOverlays.map((overlay) => (
                          <button
                            type="button"
                            key={overlay.id}
                            className="button small"
                            aria-pressed={overlay.id === selectedId}
                            onClick={() => {
                              setSelectedId(overlay.id);
                              setPlaying(false);
                              setCurrentTime(overlay.start);
                            }}
                          >
                            <Layers size={13} />
                            <span className="truncate">{overlay.label || overlay.text || "画布图层"}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : leftTab === "stickers" || leftTab === "text" ? (
                <CanvasLibraryPanel type={leftTab === "stickers" ? "sticker" : "text"}
                  locked={timeline.lockedTracks?.overlay === true}
                  onAdd={(preset) => handleAddCanvasOverlay(preset.type, preset)} />
              ) : leftTab === "transcript" ? (
                <CaptionsPanel
                  key={activeDiskProjectId}
                  timeline={timeline}
                  segments={transcriptSegments}
                  excludedSet={excludedSet}
                  trimLongPauses={trimLongPauses}
                  roughCutPreview={roughCutPreview}
                  onToggleTrimLongPauses={setTrimLongPauses}
                  onToggleCueExclude={handleToggleCueExclude}
                  onSelectAllFillers={handleSelectAllFillers}
                  onApplyRoughCut={handleApplyRoughCut}
                  onUpdateSubtitles={(nextSubs, reason, immediate) =>
                    commitTimelineUpdater(
                      (latest) => latest.lockedTracks?.subtitle ? null : { ...latest, subtitleTrack: nextSubs },
                      reason,
                      immediate,
                    )
                  }
                  onGenerateCaptions={handleGenerateCaptions}
                  generationSourceId={captionGenerationSource}
                  onGenerationSourceChange={setCaptionGenerationSource}
                  styleOpen={captionStyleOpen}
                  onStyleOpenChange={setCaptionStyleOpen}
                  onUpdateCaptionOptions={(patch) =>
                    commitTimelineUpdater(
                      (latest) => ({ ...latest, ...patch }),
                      "更新字幕显示与术语配置",
                    )
                  }
                  onRemapWordAnchors={handleRemapWordAnchors}
                  onUpdateCaptionStyle={handleUpdateCaptionStyle}
                  getPlayheadTime={() => currentTimeRef.current}
                  onSeek={(sec) => {
                    setPlaying(false);
                    setCurrentTime(sec);
                  }}
                />
              ) : (
                <div className="motion-bgm-panel">
                  {leftTab === "sfx" ? (
                    <div className="motion-bgm-list">
                      {SfxNameSchema.options.map((name) => {
                        const preset = SFX_LIBRARY[name];
                        const previewId = `sfx:${name}`;
                        const auditioning = previewAudioId === previewId;
                        return (
                          <div className="motion-bgm-card sound-effect-card" key={name} draggable={!timeline.lockedTracks?.audio}
                            onDragStart={(event) => {
                              event.dataTransfer.setData(MEDIA_LIBRARY_DRAG.audio, previewId);
                              event.dataTransfer.effectAllowed = "copy";
                            }}>
                            <div className="row between"><strong>{preset.label}</strong><span>{preset.category} · {preset.duration}s</span></div>
                            <div className="row between">
                              <button type="button" className="button subtle small" aria-label={`${auditioning ? "停止试听" : "试听"} ${preset.label}`}
                                onClick={() => playAudioPreview(previewId, sfxSource(name))}>
                                {auditioning ? <Pause size={13} /> : <Play size={13} />}
                              </button>
                              <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.audio}
                                aria-label={`在播放头添加 ${preset.label}`} onClick={() => handleAddSoundEffect(name)}>
                                <Plus size={13} /> 添加
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (<>
                  <div className="motion-bgm-rec">
                    <div className="row between">
                      <strong>推荐配乐</strong>
                    </div>
                    <p>{bgmRec.reason}</p>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="button primary"
                        style={{ flex: 1 }}
                        disabled={timeline.lockedTracks?.audio}
                        onClick={() => handleApplyBgmPreset(bgmRec.preset)}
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
                          disabled={timeline.lockedTracks?.audio}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleImportLocalBgm(f);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="motion-bgm-list">
                    <div className="asset-filter-group" role="group" aria-label="配乐情绪">
                      {(["", "专注", "动感", "温暖"] as const).map((mood) => (
                        <button type="button" key={mood} aria-pressed={mood === musicMood} onClick={() => setMusicMood(mood)}>{mood || "全部"}</button>
                      ))}
                    </div>
                    {BGM_LIBRARY.filter((preset) => !musicMood || preset.category === musicMood).map((preset) => {
                      const isCurrent = activeBgm?.id === `bgm_${preset.id}`;
                      const isPlaying = previewAudioId === preset.id;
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
                              aria-label={`${isPlaying ? "停止试听" : "试听"} ${preset.name}`}
                              onClick={() => handleTogglePreviewBgm(preset)}
                            >
                              {isPlaying ? "停止试听" : "试听"}
                            </button>
                            <button
                              type="button"
                              className="button"
                              style={{ flex: 1 }}
                              disabled={timeline.lockedTracks?.audio}
                              onClick={() => handleApplyBgmPreset(preset)}
                            >
                              {isCurrent ? "已应用 ✓" : "自动裁剪并应用"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  </>)}
                  {audioMeasureText && (
                    <p role="status" className="motion-empty-tip mono" style={{ margin: "4px 0 0" }}>{audioMeasureText}</p>
                  )}

                  {timeline.audioTracks.length > 0 && (
                    <>
                    <AudioBalancePanel key={activeDiskProjectId} timeline={timeline} pending={directorSaving} onBalance={handleBalanceAudio} onSeek={(time) => {
                      setPlaying(false);
                      setCurrentTime(time);
                    }} />
                    <div className="audio-mixer-box">
                      <strong className="audio-mixer-title">音轨混音</strong>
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
                            {trk.role === "sfx" && (
                              <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.audio}
                                aria-label={`移除音效 ${trk.label || trk.id}`}
                                onClick={() => commitTimelineUpdater((latest) => ({
                                  ...latest, audioTracks: latest.audioTracks.filter(({ id }) => id !== trk.id),
                                }), "移除音效", true)}>移除</button>
                            )}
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
                    </div>
                    </>
                  )}

                  {!!timeline.mixGainRanges?.length && (
                    <div className="motion-bgm-active" aria-label="成片音量区间">
                      <strong>区间混音</strong>
                      {timeline.mixGainRanges.map(({ start, end, decibels }) => (
                        <div key={start} className="row between wrap">
                          <button type="button" className="button subtle small mono" onClick={() => {
                            setPlaying(false);
                            setCurrentTime(Math.min(start, timeline.durationSec));
                          }}>
                            {start}–{end} 秒 · {decibels} dB
                          </button>
                          <button type="button" className="button subtle small" disabled={timeline.lockedTracks?.audio}
                            onClick={() => commitTimelineUpdater((current) => {
                              if (current.lockedTracks?.audio) return current;
                              const ranges = current.mixGainRanges?.filter((span) => span.start !== start);
                              return { ...current, mixGainRanges: ranges?.length ? ranges : undefined };
                            }, "恢复区间混音")}>
                            恢复音量
                          </button>
                        </div>
                      ))}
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
                        音量 {Math.round(activeBgm.volume * 100)}%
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
                      <label className="motion-bgm-ducking">
                        <input
                          type="checkbox"
                          checked={timeline.audioDucking !== false}
                          disabled={timeline.lockedTracks?.audio}
                          onChange={(event) => commitTimeline(
                            { ...timeline, audioDucking: event.target.checked },
                            event.target.checked ? "开启人声避让" : "关闭人声避让",
                          )}
                        />
                        人声自动避让
                      </label>
                      {hasVoices && (
                        <details className="motion-empty-tip">
                          <summary>
                            {currentDucking?.error ?? (currentDucking?.plan
                              ? `人声避让 · ${bgmDuckingRanges.length} 处检测区间`
                              : "正在测量人声音轨…")}
                          </summary>
                          {currentDucking?.plan ? (
                            <>
                              {currentDucking.plan.unresolved > 0 && (
                                <p>有 {currentDucking.plan.unresolved} 段人声音轨无法测量，可在素材库重新导入。</p>
                              )}
                              {bgmDuckingRanges.map((span) => (
                                <button
                                  type="button"
                                  className="button small"
                                  key={span.start}
                                  title="跳转到人声避让区间"
                                  onClick={() => {
                                    setPlaying(false);
                                    setCurrentTime(Math.max(span.start, activeBgm.start));
                                  }}
                                >
                                  {Math.max(span.start, activeBgm.start).toFixed(2)}–{Math.min(span.end, activeBgm.end).toFixed(2)} s
                                </button>
                              ))}
                            </>
                          ) : null}
                        </details>
                      )}
                    </div>
                  )}

                  {leftTab === "music" && <>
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
                                  playAudioPreview(tr.id, tr.audioUrl)
                                }
                              >
                                {previewAudioId === tr.id ? "停止" : "试听"}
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

                  </>}
                </div>
              )}

              <details className="motion-global-card">
                <summary>工程设置</summary>
                {desktop && (
                  <div className="motion-desktop-actions">
                    <button
                      type="button"
                      className="button"
                      onClick={() => void handleImportMediaDesktop()}
                    >
                      <Upload size={13} />
                      导入并入轨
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
              </details>
            </aside>

            {/* Center Monitor */}
            <section className="preview-column" aria-label="画幅监看器">
              <div className="preview-player" ref={monitorRef}>
                <div className="preview-meta">
                  <div className="preview-heading">
                    <strong>实时画布</strong>
                    <input
                      key={timeline.title}
                      aria-label="工程名称"
                      title="工程名称"
                      className="preview-source motion-editable-title"
                      defaultValue={timeline.title}
                      maxLength={120}
                      onBlur={(event) => {
                        const title = event.currentTarget.value.trim();
                        if (!title) event.currentTarget.value = timeline.title;
                        else if (title !== timeline.title) {
                          commitTimelineUpdater((current) => ({ ...current, title }), "重命名工程", true);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") event.currentTarget.value = timeline.title;
                        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
                      }}
                    />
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
                      title="切换工程默认画布填充"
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
                      {`工程默认 · ${timeline.aspectFitMode === "contain" ? "完整显示" : timeline.aspectFitMode === "blur" ? "模糊背景" : "铺满画布"}`}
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
                      key={mediaRevision}
                      timeline={previewHighlightTimeline ?? stageTimeline ?? timeline}
                      currentTimeSec={previewHighlightTimeline ? (highlightFrame ?? 0) : currentTime}
                      displayWidth={stageSize.w}
                      displayHeight={stageSize.h}
                      playing={!previewHighlightTimeline && playing}
                      playbackRate={rate}
                      showSafeArea={showSafeArea}
                      selectedOverlayId={selectedId}
                      onSelectOverlay={previewHighlightTimeline ? undefined : setSelectedId}
                      onSelectMotionText={previewHighlightTimeline ? undefined : selectMotionText}
                      onUpdateOverlay={previewHighlightTimeline || timeline.lockedTracks?.overlay ? undefined : handleUpdateOverlay}
                      onMoveCaption={previewHighlightTimeline || timeline.lockedTracks?.subtitle ? undefined : handleUpdateCaptionStyle}
                    />
                  </div>

                  {!previewHighlightTimeline && <div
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
                  </div>}
                </div>

                {smartEditOpen && (
                  <section className="motion-smart-edit" aria-label="AI 智能剪辑设置">
                    <div className="row between"><strong>AI 智能剪辑</strong>
                      <button className="button subtle small" type="button" disabled={analyzingVideo}
                        onClick={() => setSmartEditOpen(false)}>关闭</button>
                    </div>
                    <div className="motion-smart-options">
                      <label>模板<select value={videoTemplate} disabled={analyzingVideo}
                        onChange={(event) => setVideoTemplate(event.target.value === "talking-head" ? "talking-head" : "highlights")}>
                        <option value="highlights">精彩剪辑</option><option value="talking-head">口播精剪</option>
                      </select></label>
                      <label>最长成片（秒）<input type="number" min={1} max={3600} value={videoTarget || ""}
                        onChange={(event) => setVideoTarget(event.target.valueAsNumber)} disabled={analyzingVideo} /></label>
                      <label>转场<select value={videoTransition} disabled={analyzingVideo}
                        onChange={(event) => setVideoTransition(event.target.value === "fade" ? "fade" : "cut")}>
                        <option value="cut">硬切</option><option value="fade">短淡入</option>
                      </select></label>
                    </div>
                    <label>剪辑指令<textarea rows={2} maxLength={1000} value={videoGoal} disabled={analyzingVideo}
                      placeholder="例如：保留 3–5 秒，把结果放在开头，删除无关开场"
                      onChange={(event) => setVideoGoal(event.target.value)} /></label>
                    <details>
                      <summary>分析范围与审批</summary>
                      <div className="row wrap">
                        <label>起点（秒）<input type="number" min={0} step={0.1} value={videoScopeStart}
                          onChange={(event) => setVideoScopeStart(event.target.value)} placeholder="0" /></label>
                        <label>终点（秒）<input type="number" min={0.1} step={0.1} value={videoScopeEnd}
                          onChange={(event) => setVideoScopeEnd(event.target.value)} placeholder="片尾" /></label>
                      </div>
                      {videoTemplate === "highlights" && <label className="row">
                        <input type="checkbox" checked={videoReorder} onChange={(event) => setVideoReorder(event.target.checked)} /> 允许重排整条视频
                      </label>}
                      <label className="row"><input type="checkbox" checked={autoApprove}
                        onChange={(event) => setAutoApprove(event.target.checked)} /> 开启自动审批</label>
                      {autoApprove && <label>否决时间（秒）<input type="number" min={1} max={60} value={approveDelay}
                        onChange={(event) => setApproveDelay(Math.max(1, Math.min(60, Number(event.target.value))))} /></label>}
                    </details>
                    {aiFeedback && <p role="status">{aiFeedback}</p>}
                    {timeline.mediaTrack.some((clip) => clip.type === "video") || desktop ? (
                      <button type="button" className="button primary" disabled={analyzingVideo}
                        onClick={() => void handleAutoEditVideo()}>
                        {analyzingVideo ? "分析中…" : timeline.mediaTrack.some((clip) => clip.type === "video") ? "分析当前视频" : "导入视频并分析"}
                      </button>
                    ) : (
                      <label className="button primary motion-smart-upload">导入视频并分析
                        <input aria-label="导入视频并分析" type="file" accept="video/*,.mkv,.avi,.m4v" disabled={analyzingVideo}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file) void handleAutoEditVideo(file);
                          }} />
                      </label>
                    )}
                  </section>
                )}
                {activeHighlightReview && (
                  <HighlightReviewPanel
                    review={activeHighlightReview}
                    frame={highlightFrame}
                    error={highlightError}
                    saving={directorSaving}
                    countdown={approvalSeconds}
                    narrationBusy={narrationBusy}
                    onNarrationOpen={pauseHighlightApproval}
                    onNarrationPrepare={(input) => void handleHighlightNarration(input)}
                    onSelect={selectHighlight}
                    onRevise={() => { closeHighlightReview(); setSmartEditOpen(true); }}
                    onOriginal={(time) => {
                      setPlaying(false);
                      setHighlightFrame(undefined);
                      setCurrentTime(time);
                    }}
                    onResult={(time) => {
                      setPlaying(false);
                      setHighlightFrame(time);
                    }}
                    onDismiss={closeHighlightReview}
                    onConfirm={() => void applyHighlightReview()}
                  />
                )}
                <div className="player-controls" style={previewHighlightTimeline ? { display: "none" } : undefined}>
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
                      {document.fullscreenEnabled && (
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={monitorFullscreen ? "退出监看全屏" : "监看全屏"}
                          title={monitorFullscreen ? "退出监看全屏（Esc）" : "监看全屏"}
                          onClick={() => void handleMonitorFullscreen()}
                        >
                          {monitorFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Right Inspector: Docked AI Chat + Properties + QC & Versions (F01) */}
            <MotionInspector
              projectId={activeDiskProjectId}
              referenceProjects={diskProjects}
              startupCommand={homeCommand}
              onTakeStartupCommand={takeHomeCommand}
              timeline={timeline}
              revision={revision}
              selectedClip={selectedClip}
              mediaAssets={mediaAssets}
              selectedClipId={selectedId}
              selectedOverlayId={selectedOverlay?.id}
              overlayTextEditRequest={overlayTextEditRequest}
              motionTextEditRequest={motionTextEditRequest}
              onInsertIntro={handleInsertIntro}
              onCreateTalkingHead={handleCreateTalkingHead}
              onEditVideoClip={handleEditVideoClip}
              onChangeMediaFit={handleChangeMediaFit}
              onReplaceImage={handleReplaceImage}
              onChangePhotoMotion={handleChangePhotoMotion}
              onGenerateClipCaptions={(sourceId) => {
                selectLibraryTab("transcript");
                setCaptionGenerationSource(sourceId);
              }}
              videoClipEdit={videoClipEdit}
              canFreezeFrame={!timeline.lockedTracks?.media && timeline.mediaTrack.some(
                (clip) => clip.id === selectedId && clip.type === "video" && currentTime >= clip.start && currentTime < clip.end,
              )}
              onExportTalkingHead={desktop ? handleExportTalkingHead : undefined}
              onPausePlayback={() => {
                stopEditFollow();
                setPlaying(false);
              }}
              onInspectProject={desktop ? handleInspectProject : undefined}
              renderProgress={renderProgress}
              overlayProperties={selectedOverlay && ((onDirector) => (
                <CanvasOverlayProperties
                  key={selectedOverlay.id}
                  overlay={selectedOverlay}
                  images={mediaAssets}
                  locked={timeline.lockedTracks?.overlay === true}
                  onUpdate={handleUpdateOverlay}
                  onEdit={handleEditCanvasOverlay}
                  onCodePreview={previewCustomMotion}
                  onCodeApply={applyCustomMotion}
                  onDirector={onDirector}
                  focusText={overlayTextEditRequest?.id === selectedOverlay.id}
                  onFocusText={() => setOverlayTextEditRequest(undefined)}
                />
              ))}
              issues={validation.issues}
              snapshots={snapshots}
              qcReport={qcReport}
              mepReceipts={mepReceipts.filter((receipt) => receipt.projectId === activeDiskProjectId)}
              onSelectClip={setSelectedId}
              onSeek={(sec) => {
                stopEditFollow();
                setPlaying(false);
                setCurrentTime(sec);
              }}
              onApplyMepBatch={handleApplyMepBatch}
              onReviewHighlights={openHighlightReview}
              onMeasuredBeatGrid={showMeasuredBeatGrid}
              onAutoFixQc={handleAutoFixQc}
              onRunDeepMediaQc={() => void handleRunDeepMediaQc()}
              deepQcBusy={deepQcBusy}
              onRollbackReceipt={(id) => void handleRollbackReceipt(id)}
              onUndoSingleOp={handleUndoSingleOp}
              onMarkIntentionalGap={handleMarkIntentionalGap}
              onUpdateClip={(updated, originalId) => {
                commitTimelineUpdater(
                  (latest) => latest.lockedTracks?.motion ? null : updateMotionClipInTimeline(latest, updated, originalId),
                  `更新 ${updated.id}`,
                );
                if (originalId && originalId !== updated.id) {
                  setSelectedId(updated.id);
                }
              }}
              onRememberStyle={(clip) => {
                const { accentColor, ...style } = motionAppearanceOf(clip.props);
                commitTimelineUpdater((current) => ({
                  ...current,
                  stylePreferences: {
                    ...current.stylePreferences, ...style,
                    ...(accentColor && /^#[a-f\d]{6}$/i.test(accentColor) ? { accentColor } : {}),
                  },
                }), "记录所选动效样式");
              }}
              onAutoAlign={() =>
                commitTimelineUpdater(
                  (latest) => autoAlignTimeline(latest),
                  "自动对齐轨道冲突",
                )
              }
              onCreateSnapshot={(reason) => void handleCreateVersion(reason)}
              onCompareSnapshot={(id, at) => void handleCompareVersion(id, at)}
              versionBusy={versionBusy}
              versionError={versionError}
            />
          </div>

          {timelineEditError && (
            <div className="motion-edit-error" role="alert">
              {timelineEditError}
              <button className="button subtle small" type="button" onClick={() => setTimelineEditError("")}>关闭</button>
            </div>
          )}
          <div className="motion-timeline-slot">
          <MotionTimelineBar
            timeline={timeline}
            currentTimeSec={currentTime}
            selectedId={selectedId}
            conflictIds={conflictIds}
            canUndo={history.length > 0}
            canRedo={future.length > 0}
            editFollow={editFollow && {
              step: editFollow.steps[editFollow.index], index: editFollow.index,
              count: editFollow.steps.length, active: editFollow.active, source: editFollow.source,
              onStop: stopEditFollow, onReplay: replayEditFollow,
            }}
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
            onDropLibraryAsset={(id, start, track) => {
              if (track === "overlay") {
                const preset = CANVAS_LIBRARY.find((item) => item.id === id);
                if (preset) handleAddCanvasOverlay(preset.type, preset, start);
                return;
              }
              const effect = SfxNameSchema.safeParse(id.startsWith("sfx:") ? id.slice(4) : null);
              if (track === "audio" && effect.success) {
                handleAddSoundEffect(effect.data, start);
                return;
              }
              const asset = mediaAssets.find((candidate) => candidate.id === id);
              if (asset && (track === "audio" ? asset.kind === "audio" : asset.kind === "image" || asset.kind === "video")) {
                handleAddMediaAssetToTimeline(asset, start);
              }
            }}
            showOverlayLane={leftTab === "stickers" || leftTab === "text"}
            onEditOverlay={handleEditCanvasOverlay}
            onEditOverlayText={(id) => setOverlayTextEditRequest({ id })}
            onEditClipGain={handleEditClipGain}
            onPackClips={handlePackClips}
            onCloseGap={handleCloseGap}
            onSnapToBeats={() => void handleSnapToBeats(selectedId)}
            scanningBeats={scanningBeats}
            beatsSec={beatsSec}
            onToggleTrackLock={handleToggleTrackLock}
            onOpenAiEdit={() => {
              setAiFeedback("");
              setSmartEditOpen(true);
              setCompactPanel("assistant");
            }}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
          </div>
        </main>
      </div>

      {audioBalanceOpen && (
        <Modal title="统一响度" onClose={() => setAudioBalanceOpen(false)}>
          <AudioBalancePanel timeline={timeline} pending={directorSaving} onBalance={handleBalanceAudio} measureOnOpen onSeek={(time) => {
            setPlaying(false);
            setCurrentTime(time);
            setAudioBalanceOpen(false);
          }} />
        </Modal>
      )}

      {showAiEditModal && (
        <Modal
          title="自动剪辑"
          onClose={() => { if (!analyzingVideo) setShowAiEditModal(false); }}
          className="studio-export-dialog"
        >
          <div className="motion-ai-modal-body">
            {aiFeedback && <div className="motion-ai-feedback" role="status">{aiFeedback}</div>}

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
                    setShowAiEditModal(false);
                    setLeftTab("templates");
                  }}
                >
                  预览科技线条模板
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
          title="导出与检查"
          onClose={() => {
            if (rendering || exportingCover) return;
            setShowRenderModal(false);
            setExportPreviewAt(undefined);
          }}
          className="studio-export-dialog"
        >
          <label className="motion-field mb-3">
            <span>导出格式</span>
            <select aria-label="导出格式" disabled={rendering || exportingCover} value={exportFormat}
              onChange={(event) => setExportFormat(event.target.value as ExportFormat | "project")}>
              <option value="mp4">MP4 (H.264/AAC)</option>
              <option value="wav" disabled={!desktop}>纯音频 WAV</option>
              <option value="gif" disabled={!desktop}>动态 GIF</option>
              <option value="project">剪辑工程包</option>
            </select>
          </label>
          {exportFormat === "project" ? (
            <Suspense fallback={<p role="status">正在加载工程包导出…</p>}>
              <ProjectPackagesPanel getSavedTarget={getSavedTimelineTarget} />
            </Suspense>
          ) : (<>
          <div className="motion-export-preview">
            <MotionStage
              timeline={exportPreview}
              currentTimeSec={exportPreviewTime}
              displayWidth={Math.round(exportPreview.width * exportPreviewScale)}
              displayHeight={Math.round(exportPreview.height * exportPreviewScale)}
              showSubtitles={exportPreview.burnInSubtitles}
            />
          </div>
          <div className="motion-export-scrub">
            <input type="range" aria-label="导出预览位置" min={0} max={exportPreviewLastFrame}
              step={1 / exportPreview.fps} value={exportPreviewTime} disabled={rendering || exportingCover}
              onChange={(event) => setExportPreviewAt(Number(event.target.value))}
            />
            <span className="mono">{formatClock(exportPreviewTime)}</span>
            {exportFormat === "mp4" && <span className="mono">{exportWidth}×{exportHeight} · {exportPreview.fps} fps</span>}
          </div>
          <div className="export-format-bar">
            <select
              aria-label="导出画幅"
              value={exportAspect}
              disabled={rendering || exportingCover}
              onChange={(e) => setExportAspect(e.target.value as ExportAspect)}
            >
              <option value="original">工程画幅</option>
              <option value="9:16">9:16 竖屏</option>
              <option value="16:9">16:9 横屏</option>
              <option value="1:1">1:1 方形</option>
              <option value="4:5">4:5 竖图</option>
            </select>
            <select
              aria-label="导出画幅填充"
              value={exportFit ?? ""}
              disabled={rendering || exportingCover}
              onChange={(e) => setExportFit(e.target.value ? e.target.value as ExportFit : undefined)}
            >
              <option value="">使用工程和片段设置</option>
              <option value="cover">裁切铺满</option>
              <option value="contain">黑边留白</option>
              <option value="blur">模糊背景</option>
            </select>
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
            <select
              aria-label="导出帧率"
              value={exportFps ?? ""}
              disabled={rendering || !desktop}
              onChange={(e) => setExportFps(e.target.value ? Number(e.target.value) : undefined)}
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value="">工程帧率 · {timeline.fps} fps</option>
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
            <select
              aria-label="导出分辨率"
              disabled={rendering || !desktop}
              value={exportResolution}
              onChange={(e) =>
                setExportResolution(e.target.value as ExportResolution)
              }
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value="original">工程清晰度</option>
              <option value="720p">720p 轻量</option>
              <option value="1080p">1080p 全高清</option>
              <option value="4k">4K 超清</option>
            </select>
            <select
              aria-label="发布响度预设"
              disabled={rendering || !desktop || exportFormat === "gif" || (exportFormat === "mp4" && !exportIncludeAudio)}
              value={exportLufsTarget}
              onChange={(e) => setExportLufsTarget(Number(e.target.value))}
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              <option value={-16}>通用成片 · −16 LUFS</option>
              <option value={-14}>短视频 · −14 LUFS</option>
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
          <div className="motion-export-options">
            <label>
              <input type="checkbox" checked={exportFormat === "wav" || (exportFormat === "mp4" && exportIncludeAudio)}
                disabled={rendering || exportFormat !== "mp4"}
                onChange={(event) => setExportIncludeAudio(event.target.checked)}
              />
              包含声音
            </label>
            <label>
              <input type="checkbox" checked={exportPreview.burnInSubtitles}
                disabled={rendering || exportFormat === "wav"}
                onChange={(event) => setExportBurnIn(event.target.checked)}
              />
              烧录字幕
            </label>
          </div>
          {exportFormat !== "wav" && mediaAspectFit(exportPreview, previewMedia) === "contain" && emptyArea >= 0.25 && (
            <p className="muted small">
              当前素材约有 {Math.round(emptyArea * 100)}% 的画幅留黑。可选择「模糊背景」保留完整画面。
            </p>
          )}
          {exportFormat === "mp4" && Math.min(exportWidth, exportHeight) > Math.min(timeline.width, timeline.height) && (
            <p className="muted small">输出规格高于工程清晰度。放大画布会增加文件体积，素材细节保持原样。</p>
          )}
          <CoverDesigner timeline={timeline} at={exportPreviewTime} width={exportWidth} height={exportHeight}
            previewTimeline={exportPreview} exportFit={exportFit}
            projectId={activeDiskProjectId} mediaRevision={mediaRevision} rendering={rendering} sequence={exportCounter}
            style={coverStyle} onStyleChange={setCoverStyle} onSeek={setExportPreviewAt} onBusyChange={setExportingCover}
            onDownload={() => setExportCounter((n) => n + 1)} getSavedTarget={getSavedTimelineTarget} />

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
                    {renderProgress.stage}
                    {!renderProgressIndeterminate && ` (${renderProgress.percent}%)`}
                  </span>
                  <progress value={renderProgressIndeterminate ? undefined : renderProgress.percent} max={100} />
                  {renderProgress.frameWork && (
                    <span className="muted small">
                      已复用 {renderProgress.frameWork.reused} 帧 · 本次绘制 {renderProgress.frameWork.captured} 帧
                    </span>
                  )}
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
              {renderQualityError && (
                <p className="warning" role="status">已保存文件，成片检查失败。{renderQualityError}</p>
              )}
              {renderQuality && (
                <details
                  className={`export-qc-gate ${renderQuality.findings.length ? "warn" : ""}`}
                  open={renderQuality.findings.length > 0}
                >
                  <summary>
                    成片已完整解码
                    {" · "}{renderQuality.width}×{renderQuality.height}
                    {" · "}{(renderQuality.durationMs / 1000).toFixed(2)} 秒
                    {" · "}{renderQuality.findings.length ? `${renderQuality.findings.length} 项待复核` : "该项检查无异常"}
                  </summary>
                  {renderQuality.audio && (
                    <p className="muted small">
                      {renderQuality.audio.integratedLufs != null && `${renderQuality.audio.integratedLufs.toFixed(1)} LUFS`}
                      {renderQuality.audio.truePeakDbtp != null && ` · 真峰值 ${renderQuality.audio.truePeakDbtp.toFixed(1)} dBTP`}
                    </p>
                  )}
                  {renderQuality.findings.length > 0 && (
                    <ul className="export-qc-list">
                      {renderQuality.findings.map((finding, index) => (
                        <li key={`${finding.code}-${index}`}>
                          {finding.startMs != null && (
                            <strong className="mono">
                              {(finding.startMs / 1000).toFixed(2)}
                              {finding.endMs != null && `–${(finding.endMs / 1000).toFixed(2)}`} s{" "}
                            </strong>
                          )}
                          {finding.message}
                        </li>
                      ))}
                    </ul>
                  )}
                  {renderQuality.findingsTruncated && <p className="muted small">报告已达到条数上限。</p>}
                  <p className="muted small">{renderQuality.scope}</p>
                </details>
              )}
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="button primary"
                  style={{ flex: 1 }}
                  disabled={rendering || directorSaving || timelineEditSaving || !qcReport.canExportSafely}
                  onClick={() => void handleNativeExportMp4()}
                >
                  <Download size={14} />
                  {!qcReport.canExportSafely
                    ? "请先修复阻断质检项后再导出"
                    : renderProgress && renderProgressIndeterminate
                      ? renderProgress.stage
                      : rendering
                        ? "正在离屏渲染与编码…"
                        : `选择文件夹并导出 ${exportFormat.toUpperCase()}`}
                </button>
                {rendering && !renderProgress?.checking && desktop.cancelRender && (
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
              <p className="muted small">网页 MP4 最长 60 秒，最长边 1280 像素。下载链接保留 10 分钟。</p>
              {renderError && <p className="warning" role="alert">{renderError}</p>}
              {rendering && <progress aria-label="正在渲染 MP4" />}
              {renderQuality && browserDownload && (
                <p role="status">成片已检查 · {renderQuality.width}×{renderQuality.height} · 质检提示 {renderQuality.findings.length} 项</p>
              )}
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {browserDownload && <a className="button primary" href={browserDownload} download><Download size={14} /> 下载 MP4</a>}
                <button type="button" className={browserDownload ? "button subtle" : "button primary"}
                  disabled={rendering || directorSaving || timelineEditSaving || !qcReport.canExportSafely}
                  onClick={() => void handleBrowserExport()}>
                  {rendering ? "正在渲染 MP4…" : directorSaving || timelineEditSaving ? "正在保存工程…" : browserDownload ? "重新导出" : "导出 MP4"}
                </button>
                {rendering && <button type="button" className="button subtle"
                  onClick={() => browserExportAbort.current?.abort()}>取消导出</button>}
              </div>
              {!qcReport.canExportSafely && <p className="warning">请先修复阻断质检项。</p>}
            </div>
          )}
          </>)}
        </Modal>
      )}

      {versionSelection && (
        <VersionComparisonDialog
          selection={versionSelection}
          initialTime={currentTime}
          onClose={() => setVersionSelection(undefined)}
          onRestore={handleRestoreVersion}
        />
      )}

      {projectSettings}

      {batchModalOpened && (
        <Suspense fallback={null}>
          <BatchWorkflowPanel
            open={showBatchModal}
            onClose={() => setShowBatchModal(false)}
            projects={diskProjects}
            projectId={activeDiskProjectId}
            lufsTarget={exportLufsTarget}
            getSavedTarget={getBatchExportTarget}
            onRunSingleExportJob={handleRunBatchExportJob}
            renderProgress={renderProgress}
          />
        </Suspense>
      )}

      <AiActionOverlay run={aiVisualRun} followStep={followVisual} />
    </div>
  );
}
