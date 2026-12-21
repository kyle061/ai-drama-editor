import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type ReactNode,
  type ChangeEvent,
} from "react";
import {
  Clapperboard,
  PanelsTopLeft,
  Flame,
  Captions,
  SlidersHorizontal,
  FolderOpen,
  Plus,
  Upload,
  Film,
  Music2,
  Image as ImageIcon,
  Scissors,
  Trash2,
  Undo2,
  Redo2,
  Play,
  Pause,
  ArrowUpRight,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  LockKeyhole,
  LockKeyholeOpen,
  Check,
  Loader2,
  X,
  AlertCircle,
  Download,
  BookOpen,
  FileText,
  WandSparkles,
  Volume2,
  CircleHelp,
  Search,
  LayoutGrid,
  List,
  ChevronDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Keyboard,
  MonitorPlay,
  PictureInPicture2,
  CheckCircle2,
  Settings2,
  History,
  SquareSplitHorizontal,
} from "lucide-react";
import type {
  Project,
  Clip,
  Command,
  EditStrategy,
  AppSettings,
  TrendLibrary,
  Shot,
  AtomicOperationRecord,
} from "../core/types";
import { ExportDialog } from "./ExportDialog";
import { PreviewAudioMixer } from "./previewAudio";
import { WorkbenchToolBoundary } from "./WorkbenchToolBoundary";
import { ProjectContextPicker } from "./ProjectContextPicker";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AssistantReportView } from "./AssistantReportView";
import { EditorConversation } from "./EditorConversation";
import { EditActivity } from "./EditActivity";
import { EditorPlanningTasks } from "./EditorPlanningTasks";
import type { ProductionTask } from "../core/workflow";
import { assistantPreview } from "./api";
import type { AssistantProgress, RoughCutOptions } from "../core/assistant";
import { CaptionStyleEditor } from "./CaptionStyleEditor";
import { TechFlowEditor } from "./TechFlowEditor";
import { clipDurationMs, clipSpeed, formatTimecode } from "../core/time";
import {
  CUE_FADE_IN_MS,
  cueRange,
  timelineDurationMs,
} from "../core/subtitles";
import {
  api,
  mediaUrl,
  thumbUrl,
  type Bootstrap,
  type ProjectSummary,
} from "./api";

import { Player } from "./Player";
import { RoughCutSettings } from "./RoughCutSettings";
import { Timeline } from "./Timeline";
import { Inspector } from "./Inspector";
import { Modal } from "./Modal";
import { useEditorState } from "./editorState";
import { OperationPreviewDialog } from "./OperationPreviewDialog";
import { OperationExecutionPanel } from "./OperationExecutionPanel";
import { OperationConnector } from "./OperationConnector";
import {
  CanvasOperationHint,
  OperationCanvasReview,
  openingTitlePreviewCue,
  type StepApprovalOptions,
} from "./OperationCanvasReview";
import { operationTarget } from "./OperationTrace";
import type {
  OperationExecution,
  PendingOperation,
} from "../core/operationExecution";
import type { OperationPreview } from "../core/edl";
import { needsOperationReview, resolveOperationResult } from "./operationFlow";
import {
  providerPermissions,
  withProviderPermissions,
} from "../core/permissions";
import type { ProviderDataKind } from "../core/types";
import "./project-hub.css";
import "./editor-navigation.css";
import { MusicDock } from "./MusicDock";
import {
  activeWorkflowStep,
  WorkflowStepper,
  type WorkflowStep,
} from "./WorkflowStepper";
import { AiEngineLogPanel } from "./AiEngineLogPanel";

const ProductionPage = lazy(() =>
  import("./ProductionPage").then((module) => ({
    default: module.ProductionPage,
  })),
);

type Page =
  | "projects"
  | "editor"
  | "music"
  | "trends"
  | "captions"
  | "settings"
  | "tasks"
  | "production";
const editorToolNames: Partial<Record<Page, string>> = {
  music: "音乐",
  captions: "字幕与翻译",
  production: "创作与配音",
  tasks: "任务与导出",
  trends: "参考素材",
  settings: "AI 设置",
};
const shortTime = (ms: number) =>
  formatTimecode(ms).replace(/^00:/, "").slice(0, -1);
const sceneDetectionLabel = "正在检测镜头切换…";
const phaseLabels: Record<string, string> = {
  idle: "尚无方案",
  ready: "待确认方案",
  previewing: "操作预告",
  running: "正在执行",
  paused: "已暂停",
  pausing: "正在暂停",
  failed: "执行失败",
  completed: "执行完成",
  cancelled: "已取消",
  blocked: "等待处理",
};
function Button({
  children,
  onClick,
  disabled,
  primary,
  title,
  className = "",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  primary?: boolean;
  title?: string;
  className?: string;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={"button " + (primary ? "primary " : "") + className}
      disabled={disabled}
      onClick={onClick}
      title={title}
    >
      {children}
    </button>
  );
}
function Empty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      <div className="muted">{children}</div>
    </div>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [knowledgeMode] = useState(() => new URLSearchParams(window.location.search).get("knowledge") === "1");
  const [page, setPage] = useState<Page>(knowledgeMode ? "production" : "projects");
  const [settingsProvider, setSettingsProvider] = useState<
    string | undefined
  >();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [requestedEditorTasks, setRequestedEditorTasks] = useState<Record<string, string>>({});
  const requestedEditorTask = project ? requestedEditorTasks[project.id] || "" : "";
  function setRequestedEditorTask(taskId: string, projectId = project?.id) {
    if (!projectId) return;
    setRequestedEditorTasks((all) => ({ ...all, [projectId]: taskId }));
    try {
      const key = "auto-studio-editor-task:" + projectId;
      if (taskId) sessionStorage.setItem(key, taskId);
      else sessionStorage.removeItem(key);
    } catch { /* The current window can still execute the task. */ }
  }
  const [savedTaskBusy, setSavedTaskBusy] = useState(false);
  const requestedTask = useQuery({
    queryKey: ["auto-apply-editor-task", project?.id, requestedEditorTask],
    queryFn: () => api<ProductionTask>("/production/tasks/" + requestedEditorTask),
    enabled: !!project && !!requestedEditorTask,
    refetchInterval: 1000,
  });
  const editorTaskCapability = useQuery({
    queryKey: ["editor-planning-availability"],
    queryFn: () =>
      api<{ enabled: boolean; transcription?: boolean }>(
        "/production/editor-planning",
      ),
    enabled: !!boot,
    staleTime: 30000,
  });
  const { selected, setSelected, playhead, setPlayhead, playing, setPlaying } =
    useEditorState();
  const [tool, setTool] = useState<"select" | "razor">("select");
  const [advancedAssistant, setAdvancedAssistant] = useState(false);
  const [rightTab, setRightTab] = useState<"ai" | "properties" | "activity">(
    "ai",
  );
  const [mediaFilter, setMediaFilter] = useState("all");
  const [mediaQuery, setMediaQuery] = useState("");
  const [mediaView, setMediaView] = useState<"grid" | "list">("grid");
  const [previewLoop, setPreviewLoop] = useState(false);
  const [monitorMuted, setMonitorMuted] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(1);
  const [previewRate, setPreviewRate] = useState(1);
  const [showExport, setShowExport] = useState(false);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [exportSubMode, setExportSubMode] = useState("bilingual");
  const [showHelp, setShowHelp] = useState(false);
  const [showQuickCue, setShowQuickCue] = useState(false);
  const [quickCueText, setQuickCueText] = useState("");
  const [quickCueDur, setQuickCueDur] = useState(2.5);
  const [operation, setOperation] = useState<OperationPreview | null>(null);
  const [roughCutOpen, setRoughCutOpen] = useState(false);
  const [roughCutDetecting, setRoughCutDetecting] = useState(false);
  const [roughCutUpdate, setRoughCutUpdate] = useState<{
    status: "pending" | "retry";
    excludedIds: string[];
  } | null>(null);
  const [auditioningResult, setAuditioningResult] = useState(false);
  const [executionActive, setExecutionActive] = useState(false);
  const [executionView, setExecutionView] = useState<OperationExecution | null>(
    null,
  );
  const [completedOperation, setCompletedOperation] =
    useState<AtomicOperationRecord>();
  const [showingReceipt, setShowingReceipt] = useState(false);
  const [replayVersion, setReplayVersion] = useState(0);
  const editorRoot = useRef<HTMLElement>(null);
  const [restoredExecution, setRestoredExecution] =
    useState<OperationExecution | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [stepApproval, setStepApproval] = useState<StepApprovalOptions>({
    automatic: false,
    seconds: 5,
  });
  const [completedCanvas, setCompletedCanvas] = useState<{
    projectId: string;
    generation: number;
    last: AtomicOperationRecord;
    total: number;
  } | null>(null);
  const [revisionTask, setRevisionTask] = useState<{
    id: string;
    projectId: string;
  } | null>(null);
  const revisionSending = useRef(false);
  const [canvasDetailsHost, setCanvasDetailsHost] =
    useState<HTMLDivElement | null>(null);
  const [operationBusy, setOperationBusy] = useState(false);
  const [operationError, setOperationError] = useState("");
  const [operationInvalid, setOperationInvalid] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [inputEpoch, setInputEpoch] = useState(0);
  const requesting = useRef(false);
  const pending = useRef<{
    preview: OperationPreview;
    resolve: (p: Project | undefined) => void;
  } | null>(null);
  const [fileDrag, setFileDrag] = useState(false);
  const [strategy, setStrategy] = useState<EditStrategy>("trailer");
  const [goal, setGoal] = useState(
    "剪成节奏紧凑的竖屏视频预告，保留完整对白和结尾悬念",
  );
  const [duration, setDuration] = useState(90);
  const [editorTool, setEditorTool] = useState<Page | "">("");
  const openingTool = useRef<{ projectId: string; tool: Page } | null>(null);
  const [pendingTrendId, setPendingTrendId] = useState("");
  const [loadedEditorId, setLoadedEditorId] = useState("");
  const [assistantProgress, setAssistantProgress] = useState<
    AssistantProgress[]
  >([]);
  const [assistantError, setAssistantError] = useState("");
  const [assistantProposal, setAssistantProposal] =
    useState<OperationPreview | null>(null);
  const assistantAbort = useRef<AbortController | null>(null);
  const toolDock = useRef<HTMLElement | null>(null);
  const [useAI, setUseAI] = useState(false);
  const [aiAutoCut, setAiAutoCut] = useState(true);
  const [aiSubtitles, setAiSubtitles] = useState(false);
  const [aiSourceLanguage, setAiSourceLanguage] = useState("");
  useEffect(() => {
    assistantAbort.current?.abort();
    if (project) {
      try {
        const taskId = sessionStorage.getItem("auto-studio-editor-task:" + project.id);
        if (taskId) setRequestedEditorTasks((all) => ({ ...all, [project.id]: taskId }));
      } catch { /* The current window can still execute new tasks. */ }
    }
    setSavedTaskBusy(false);
    setAssistantProgress([]);
    setAssistantError("");
    setAssistantProposal(null);
    const requestedTool = openingTool.current;
    setEditorTool(
      requestedTool && requestedTool.projectId === project?.id
        ? requestedTool.tool
        : "",
    );
    openingTool.current = null;
    if (!project) {
      setLoadedEditorId("");
      return;
    }
    let pref: Record<string, unknown> = {};
    try {
      pref = JSON.parse(
        localStorage.getItem("auto-studio-editor:" + project.id) || "{}",
      );
    } catch {
      /* Invalid local form cache is ignored. */
    }
    setUseAI(
      typeof pref.useAI === "boolean"
        ? pref.useAI
        : !!boot?.aiTextTasks.plan.ready,
    );
    setAiAutoCut(typeof pref.autoCut === "boolean" ? pref.autoCut : true);
    setAiSubtitles(
      typeof pref.subtitles === "boolean" ? pref.subtitles : false,
    );
    setAiSourceLanguage(
      typeof pref.language === "string" && /^[a-z-]{0,12}$/.test(pref.language)
        ? pref.language
        : "",
    );
    setGoal(
      typeof pref.goal === "string"
        ? pref.goal
        : "精简内容，保持完整表达，按目标时长整理视频",
    );
    setDuration(
      typeof pref.duration === "number" &&
        pref.duration >= 1 &&
        pref.duration <= 3600
        ? pref.duration
        : 90,
    );
    setLoadedEditorId(project.id);
  }, [project?.id]);
  useEffect(() => {
    if (!project || loadedEditorId !== project.id) return;
    try {
      localStorage.setItem(
        "auto-studio-editor:" + project.id,
        JSON.stringify({
          useAI,
          autoCut: aiAutoCut,
          subtitles: aiSubtitles,
          language: aiSourceLanguage,
          goal,
          duration,
        }),
      );
    } catch {
      /* Editing remains available when local storage is full. */
    }
  }, [
    project?.id,
    loadedEditorId,
    useAI,
    aiAutoCut,
    aiSubtitles,
    aiSourceLanguage,
    goal,
    duration,
  ]);
  useEffect(() => () => assistantAbort.current?.abort(), []);
  useEffect(() => {
    if (editorTool) toolDock.current?.focus({ preventScroll: true });
  }, [editorTool]);
  const [script, setScript] = useState("");
  const [name, setName] = useState("我的视频");
  const [newMode, setNewMode] = useState<Project["mode"]>("edit");
  const [newAspect, setNewAspect] = useState<Project["aspect"]>("9:16");
  const input = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const navigationMenu = useRef<HTMLDetailsElement>(null);
  const edlInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const audioMixer = useRef<PreviewAudioMixer>();
  const mixer = () => (audioMixer.current ||= new PreviewAudioMixer());
  const resumePreviewAudio = () => {
    void mixer()
      .resume()
      .catch(() => {
        setPlaying(false);
        setError("无法启用音频预览，请重新打开工程后再试。");
      });
  };
  useEffect(
    () => () => {
      audioMixer.current?.close();
      audioMixer.current = undefined;
    },
    [],
  );
  useEffect(() => {
    setPlaying(false);
  }, [page]);
  const pRef = useRef(project);
  pRef.current = project;
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;
  const localReview =
    operation?.action === "rough-cut" ||
    operation?.action === "opening-title" ||
    operation?.action === "fit-music"
      ? operation
      : null;
  const localResult =
    localReview && auditioningResult ? localReview.after : null;
  // Audition and execution use detached timelines; all edits use the saved project.
  const monitorProject =
    project && localResult
      ? { ...project, clips: localResult.clips, cues: localResult.cues }
      : project && executionActive && executionView
        ? { ...project, ...executionView.timeline }
        : project;
  const monitorRef = useRef(monitorProject);
  monitorRef.current = monitorProject;
  const durationMs = monitorProject
    ? timelineDurationMs(monitorProject.clips)
    : 0;
  const activeClip = monitorProject?.clips
    .filter((c) => c.track === "video")
    .sort((a, b) => (a.videoLayer ?? 0) - (b.videoLayer ?? 0))
    .find(
      (c) =>
        c.track === "video" &&
        playhead >= c.timelineInMs &&
        playhead < c.timelineInMs + clipDurationMs(c),
    );
  const activeAsset = project?.assets.find((a) => a.id === activeClip?.assetId);
  const visibleAssets =
    project?.assets.filter(
      (asset) =>
        (mediaFilter === "all" || asset.kind === mediaFilter) &&
        asset.name.toLowerCase().includes(mediaQuery.trim().toLowerCase()),
    ) || [];
  const selectedClip = monitorProject?.clips.find((c) => c.id === selected);
  const plan = project?.plans.find((p) => p.id === project.activePlanId);
  const planModel = boot?.aiTextTasks.plan;
  const chatEnabled =
    project?.mode === "edit" &&
    useAI &&
    !!editorTaskCapability.data?.enabled &&
    !!boot;
  const remoteBusy =
    project &&
    ["running", "previewing", "pausing"].includes(project.execution.phase);
  const exporting = project?.jobs.some(
    (j) => j.kind === "export" && j.state === "running",
  );
  const pendingOperation = useQuery({
    queryKey: ["pending-operation", project?.id, project?.mutationGeneration],
    queryFn: () =>
      api<PendingOperation | null>(
        "/projects/" + project!.id + "/pending-operation",
      ),
    enabled:
      !!project &&
      page === "editor" &&
      !operation &&
      !busy &&
      !requesting.current,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const recoveryVisible = !!project && page === "editor" && !operation && !busy;
  const blocked =
    !!busy ||
    !!remoteBusy ||
    !!exporting ||
    !!operation ||
    recoveryBusy ||
    (recoveryVisible &&
      (!!pendingOperation.data ||
        pendingOperation.isPending ||
        !!pendingOperation.error));
  const inlineReview =
    page === "editor" &&
    !!operation &&
    (operation.action === "scene-split" ||
      !!operation.executionAvailable ||
      !!operation.assistantReport ||
      !!localReview);
  const completedHint =
    completedCanvas?.projectId === project?.id &&
    completedCanvas?.generation === project?.mutationGeneration
      ? completedCanvas
      : null;
  const canvasOperation = operation
    ? localReview
      ? undefined
      : (showingReceipt ? completedOperation : undefined) ||
        operation.operations[executionView?.cursor || 0] ||
        executionView?.last
    : completedHint?.last;
  const canvasApplied =
    !operation ||
    canvasOperation === completedOperation ||
    executionView?.state === "ready";
  const motionReceipt =
    executionActive || completedHint ? completedOperation : undefined;
  const operationKey = canvasOperation?.operationId;
  const upcomingCanvasOperations =
    operation && !localReview && inlineReview
      ? operation.operations
          .slice(executionView?.cursor || 0, (executionView?.cursor || 0) + 3)
          .filter((step) => step.operationId !== operationKey)
          .slice(0, 2)
      : [];

  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label);
      setError("");
      try {
        return await fn();
      } catch (e) {
        setError(e instanceof Error ? e.message : "操作失败");
      } finally {
        setBusy("");
      }
    },
    [],
  );
  const refresh = async () => {
    const b = await api<Bootstrap>("/bootstrap");
    setBoot(b);
    setProjects(
      b.projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    );
    return b;
  };
  useEffect(() => {
    void run("连接本地服务", refresh);
  }, [run]);
  // Only poll server while background execution or export is actively running (avoids jitter during editing!)
  useEffect(() => {
    if (!project || (!remoteBusy && !exporting)) return;
    const id = project.id;
    const interval = window.setInterval(() => {
      if (
        document.visibilityState === "hidden" ||
        pending.current ||
        requesting.current
      )
        return;
      void api<Project>("/projects/" + id)
        .then((p) => {
          if (!pending.current && !requesting.current)
            setProject((old) =>
              old?.id === id && old.mutationGeneration <= p.mutationGeneration
                ? p
                : old,
            );
        })
        .catch(() => {});
    }, 800);
    return () => clearInterval(interval);
  }, [project?.id, remoteBusy, exporting]);
  useEffect(() => {
    setPlaying(false);
    setPlayhead(0);
    setSelected("");
    setCompletedOperation(undefined);
    setShowingReceipt(false);
    setAdvancedAssistant(false);
    setRightTab("ai");
    setRoughCutOpen(false);
    setAuditioningResult(false);
    setScript(project?.script?.body || "");
  }, [project?.id]);
  useEffect(() => {
    if (
      !video.current ||
      !activeClip ||
      !activeAsset ||
      activeAsset.kind === "image"
    )
      return;
    const el = video.current;
    const spd = clipSpeed(activeClip);
    const onReady = () => {
      const expected =
        (activeClip.sourceInMs + playhead - activeClip.timelineInMs) / 1000;
      if (Math.abs(el.currentTime - expected) > 0.35) el.currentTime = expected;
      try {
        mixer().level(el, activeClip.volume * monitorVolume, {
          localMs: el.currentTime * 1000 - activeClip.sourceInMs,
          durationMs: clipDurationMs(activeClip),
          fadeInMs: activeClip.audioFadeInMs || 0,
          fadeOutMs: activeClip.audioFadeOutMs || 0,
          playing,
          rate: previewRate,
        });
      } catch {
        setPlaying(false);
        setError("无法初始化音频预览，请重新打开工程后再试。");
        return;
      }
      el.muted = monitorMuted || activeClip.audioStatus !== "native";
      el.playbackRate = previewRate;
      if (playing) void el.play().catch(() => setPlaying(false));
      else el.pause();
    };
    onReady();
    el.addEventListener("loadedmetadata", onReady, { once: true });
    return () => {
      el.removeEventListener("loadedmetadata", onReady);
      if (!el.isConnected) audioMixer.current?.detach(el);
    };
  }, [
    activeClip?.id,
    activeAsset?.id,
    playing,
    activeClip?.sourceInMs,
    activeClip?.speed,
    activeClip?.volume,
    activeClip?.audioStatus,
    monitorMuted,
    monitorVolume,
    previewRate,
    page,
  ]);
  // 60fps requestAnimationFrame playback loop for frame-accurate clip switching (including split clips of same asset!)
  useEffect(() => {
    if (!playing || durationMs <= 0) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const p = pRef.current;
      if (!p) return;
      const cur = playheadRef.current;
      const clip = p.clips.find(
        (c) =>
          c.track === "video" &&
          cur >= c.timelineInMs &&
          cur < c.timelineInMs + clipDurationMs(c),
      );
      const asset = clip
        ? p.assets.find((a) => a.id === clip.assetId)
        : undefined;
      let nextTime = cur + dt * previewRate;
      if (
        clip &&
        asset &&
        asset.kind !== "image" &&
        video.current &&
        !video.current.paused &&
        video.current.readyState >= 2
      ) {
        const spd = clipSpeed(clip);
        const videoTimelineMs =
          clip.timelineInMs +
          (video.current.currentTime * 1000 - clip.sourceInMs) / spd;
        const clipEnd = clip.timelineInMs + clipDurationMs(clip);
        if (videoTimelineMs >= clipEnd - 18) {
          // Immediately jump across split/trimmed boundary!
          nextTime = clipEnd + 1;
        } else if (videoTimelineMs >= clip.timelineInMs - 50) {
          nextTime = Math.max(clip.timelineInMs, videoTimelineMs);
        }
      }
      if (nextTime >= durationMs - 12) {
        if (previewLoop) {
          setPlayhead(0);
          playheadRef.current = 0;
        } else {
          setPlaying(false);
          setPlayhead(Math.max(0, durationMs - 1));
          playheadRef.current = Math.max(0, durationMs - 1);
          return;
        }
      } else {
        setPlayhead(nextTime);
        playheadRef.current = nextTime;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs, previewRate, previewLoop]);
  useEffect(() => {
    const el = video.current;
    if (!el || !activeClip || activeAsset?.kind === "image") return;
    try {
      mixer().level(el, activeClip.volume * monitorVolume, {
        localMs: el.currentTime * 1000 - activeClip.sourceInMs,
        durationMs: clipDurationMs(activeClip),
        fadeInMs: activeClip.audioFadeInMs || 0,
        fadeOutMs: activeClip.audioFadeOutMs || 0,
        playing,
        rate: previewRate,
      });
    } catch {
      setPlaying(false);
      setError("无法初始化音频预览，请重新打开工程后再试。");
    }
  }, [
    activeClip,
    activeAsset?.kind,
    playhead,
    playing,
    monitorVolume,
    previewRate,
    page,
  ]);
  useEffect(() => {
    monitorProject?.clips
      .filter(
        (c) =>
          c.track === "audio" ||
          c.audioStatus === "imported" ||
          (c.track === "video" &&
            c.audioStatus === "native" &&
            c.id !== activeClip?.id),
      )
      .forEach((c) => {
        const el = audioRefs.current.get(c.id);
        if (!el) return;
        const spd = clipSpeed(c);
        const local = playhead - c.timelineInMs;
        const dur = clipDurationMs(c);
        if (local < 0 || local >= dur || !playing) {
          el.pause();
          return;
        }
        const time = (c.sourceInMs + local) / 1000;
        if (Math.abs(el.currentTime - time) > 0.4) el.currentTime = time;
        try {
          mixer().level(el, c.volume * monitorVolume, {
            localMs: el.currentTime * 1000 - c.sourceInMs,
            durationMs: clipDurationMs(c),
            fadeInMs: c.audioFadeInMs || 0,
            fadeOutMs: c.audioFadeOutMs || 0,
            playing,
            rate: previewRate,
          });
        } catch {
          setPlaying(false);
          setError("无法初始化音频预览，请重新打开工程后再试。");
          return;
        }
        el.muted = monitorMuted;
        el.playbackRate = Math.max(0.25, Math.min(4, previewRate * spd));
        void el.play().catch(() => {});
      });
  }, [
    Math.floor(playhead / 80),
    playing,
    monitorProject?.clips,
    monitorMuted,
    monitorVolume,
    previewRate,
  ]);
  const seek = (time: number, p = monitorRef.current) => {
    const duration = p ? timelineDurationMs(p.clips) : 0;
    const at = Math.max(0, Math.min(Math.max(0, duration - 1), time));
    setPlayhead(at);
    const clip = p?.clips
      .filter((c) => c.track === "video")
      .sort((a, b) => (a.videoLayer ?? 0) - (b.videoLayer ?? 0))
      .find(
        (c) => at >= c.timelineInMs && at < c.timelineInMs + clipDurationMs(c),
      );
    if (video.current && clip && clip.assetId === activeClip?.assetId)
      video.current.currentTime =
        (clip.sourceInMs + at - clip.timelineInMs) / 1000;
  };
  function showLocalResult(result: boolean, at = 0, selectedId = "") {
    if (!project || !localReview) return;
    const timeline = result ? localReview.after : localReview.before;
    setPlaying(false);
    setAuditioningResult(result);
    setSelected(selectedId);
    seek(at, { ...project, clips: timeline.clips, cues: timeline.cues });
  }
  function auditionMusicFit(preview: OperationPreview, result: boolean) {
    const id = preview.operations.find(
      (op) => op.operationType === "trim",
    )?.targetId;
    const clip = preview.after.clips.find((item) => item.id === id);
    if (!clip) return;
    const at = clip.timelineInMs + Math.max(0, clipDurationMs(clip) - 3000);
    showLocalResult(result, at, clip.id);
    resumePreviewAudio();
    setPlaying(true);
  }
  function focusOperation(
    op: AtomicOperationRecord,
    p: Project,
    applied = false,
  ) {
    const target = operationTarget(op, p.clips, applied);
    const clip = p.clips.find((item) => item.id === target.clip?.id);
    setSelected(clip?.id || "");
    if (target.at !== undefined) seek(target.at, p);
  }
  useEffect(() => {
    if (canvasOperation && monitorRef.current)
      focusOperation(canvasOperation, monitorRef.current, canvasApplied);
  }, [operationKey, canvasApplied, replayVersion]);
  useEffect(() => {
    if (!completedOperation || !showingReceipt) return;
    const holdMs =
      executionActive && stepApproval.automatic
        ? Math.min(1200, Math.max(800, stepApproval.seconds * 1000 - 180))
        : 1200;
    const timer = window.setTimeout(() => setShowingReceipt(false), holdMs);
    return () => window.clearTimeout(timer);
  }, [
    completedOperation,
    showingReceipt,
    replayVersion,
    executionActive,
    stepApproval,
  ]);

  function replayOperation(receipt: AtomicOperationRecord) {
    setPlaying(false);
    setCompletedOperation(receipt);
    setShowingReceipt(true);
    setReplayVersion((version) => version + 1);
  }

  function acceptExecutionProgress(
    view: OperationExecution,
    receipt?: AtomicOperationRecord,
  ) {
    setExecutionView(view);
    if (receipt) {
      setCompletedOperation(receipt);
      setShowingReceipt(
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      );
    }
  }
  useEffect(() => {
    if (!project || project.execution.phase !== "previewing") return;
    const step = plan?.steps.find(
      (s) => s.id === project.execution.previewStepIds[0],
    );
    if (step?.highlightId) {
      setSelected(step.highlightId);
      const clip = project.clips.find((c) => c.id === step.highlightId);
      if (clip) seek(clip.timelineInMs);
    }
  }, [project?.execution.phase, project?.execution.previewStepIds.join(",")]);
  async function receive(
    result: Project | OperationPreview | undefined,
    review: boolean,
  ): Promise<Project | undefined> {
    const next = await resolveOperationResult(result, {
      confirm: async (preview) => {
        setPlaying(false);
        setSavingEdit(true);
        try {
          return await api<Project>(
            "/projects/" + preview.projectId + "/confirm-operation",
            { previewId: preview.id },
          );
        } finally {
          setSavingEdit(false);
        }
      },
      discard: async (preview) => {
        await api("/projects/" + preview.projectId + "/discard-operation", { previewId: preview.id });
        setNotice(preview.assistantReport?.summary || "当前时间线无需调整。");
      },
      review: review
        ? (preview) => {
            setPlaying(false);
            setOperationError("");
            setOperationInvalid(false);
            setRoughCutUpdate(null);
            const result = new Promise<Project | undefined>((resolve) => {
              pending.current = { preview, resolve };
              setRestoredExecution(null);
              setCompletedCanvas(null);
              setCompletedOperation(undefined);
              setShowingReceipt(false);
              const openingTitle =
                preview.action === "opening-title" && !preview.readOnly;
              setAuditioningResult(openingTitle);
              if (openingTitle) {
                const title = openingTitlePreviewCue(preview);
                seek(
                  title?.style?.animation
                    ? Math.min(CUE_FADE_IN_MS, title.durationMs / 2)
                    : 0,
                );
              }
              if (
                preview.action === "rough-cut" ||
                preview.action === "opening-title"
              )
                setRightTab("ai");
              setOperation(preview);
            });
            // The pending gate is installed before enabling the review buttons.
            requesting.current = false;
            return result;
          }
        : undefined,
    });
    if (next) {
      setProject(next);
      if (result && "kind" in result && result.kind === "operation-preview" && !review) {
        const changes = next.history.find((entry) => entry.id === result.id)?.operations;
        const last = changes?.at(-1);
        if (last && changes && result.executionAvailable) {
          setCompletedCanvas({ projectId: next.id, generation: next.mutationGeneration, last, total: changes.length });
          replayOperation(last);
        }
      }
    }
    return next;
  }
  async function selectRoughCut(excludedIds: string[]) {
    const current = pending.current;
    const original = current?.preview.roughCut;
    if (!current || !original || requesting.current || operationInvalid) return;

    const route = "/projects/" + current.preview.projectId;
    requesting.current = true;
    setPlaying(false);
    setOperationBusy(true);
    setOperationError("");
    setRoughCutUpdate({ status: "pending", excludedIds });
    try {
      let replacement: OperationPreview | undefined;
      try {
        replacement = await api<OperationPreview>(
          route + "/rough-cut-selection",
          {
            previewId: current.preview.id,
            excludedIds,
          },
        );
        setRoughCutUpdate(null);
      } catch (cause) {
        // A response can be lost after the server replaces a staged preview.
        // Read its current state before offering a retry.
        const staged = await api<PendingOperation | null>(
          route + "/pending-operation",
        ).catch(() => undefined);
        if (pending.current !== current) return;
        const candidates = staged?.preview.roughCut?.candidates;
        if (
          staged?.preview.action === "rough-cut" &&
          staged.preview.baseRevision === current.preview.baseRevision &&
          candidates?.length === original.candidates.length &&
          candidates.every(
            ({ id }, index) => id === original.candidates[index].id,
          )
        )
          replacement = staged.preview;

        const confirmedIds = replacement?.roughCut?.excludedIds;
        const selectionReceived =
          confirmedIds?.length === excludedIds.length &&
          excludedIds.every((id) => confirmedIds.includes(id));
        if (staged === null || staged?.conflict || (staged && !replacement)) {
          setOperationInvalid(true);
          setOperationError(
            staged?.conflict || "此预览已失效，请关闭后重新检测停顿。",
          );
          setRoughCutUpdate(null);
        } else if (!selectionReceived || staged?.committing) {
          setOperationError(
            cause instanceof Error ? cause.message : "无法更新预览，请重试。",
          );
          setRoughCutUpdate({ status: "retry", excludedIds });
        } else {
          setRoughCutUpdate(null);
        }
      }
      const saved = pRef.current;
      if (
        replacement &&
        pending.current === current &&
        saved?.id === replacement.projectId
      ) {
        pending.current = { ...current, preview: replacement };
        setOperation(replacement);
        const reviewingResult = auditioningResult && !replacement.readOnly;
        const timeline = reviewingResult
          ? replacement.after
          : replacement.before;
        const position = useEditorState.getState().playhead;
        setPlaying(false);
        setAuditioningResult(reviewingResult);
        setSelected("");
        seek(position, {
          ...saved,
          clips: timeline.clips,
          cues: timeline.cues,
        });
      }
    } finally {
      requesting.current = false;
      setOperationBusy(false);
    }
  }
  async function finishOperation(confirm: boolean, executionReady = false) {
    const value = pending.current;
    if (!value || requesting.current) return;
    if (
      confirm &&
      (value.preview.readOnly ||
        operationInvalid ||
        (value.preview.action === "rough-cut" && roughCutUpdate))
    )
      return;
    if (confirm && value.preview.executionAvailable && !executionReady) {
      setPlaying(false);
      setRightTab("ai");
      setExecutionView(null);
      setExecutionActive(true);
      return;
    }
    requesting.current = true;
    setOperationBusy(true);
    setOperationError("");
    try {
      let next: Project | undefined;
      const route = "/projects/" + value.preview.projectId;
      if (confirm) {
        next = await api<Project>(route + "/confirm-operation", {
          previewId: value.preview.id,
        });
        setProject(next);
        setNotice(value.preview.label + "已应用并保存，可通过撤销恢复。");
      } else {
        await api(route + "/discard-operation", {
          previewId: value.preview.id,
        });
        setCompletedOperation(undefined);
        setShowingReceipt(false);
        setInputEpoch((n) => n + 1);
      }
      if (
        value.preview.action === "rough-cut" ||
        value.preview.action === "opening-title" ||
        value.preview.action === "fit-music"
      ) {
        setPlaying(false);
        setAuditioningResult(false);
        if (value.preview.action !== "fit-music") setSelected("");
        seek(playhead, next || pRef.current);
        if (value.preview.action === "rough-cut") setRoughCutOpen(!confirm);
      }
      if (next) {
        const saved = next.history.find(
          (entry) => entry.id === value.preview.id,
        );
        const last = executionView?.last || saved?.operations?.at(-1);
        if (last && (executionView || inlineReview)) {
          setCompletedCanvas({
            projectId: next.id,
            generation: next.mutationGeneration,
            last,
            total: executionView?.total || saved?.operations?.length || 1,
          });
          if (!executionView) setCompletedOperation(last);
          setRightTab("activity");
        }
      }
      pending.current = null;
      setRoughCutUpdate(null);
      queryClient.setQueryData(
        [
          "pending-operation",
          value.preview.projectId,
          value.preview.projectRevision,
        ],
        null,
      );
      setOperation(null);
      setExecutionActive(false);
      setExecutionView(null);
      setRestoredExecution(null);
      value.resolve(next);
    } catch (e) {
      setOperationError(e instanceof Error ? e.message : "操作失败");
      if (
        typeof e === "object" &&
        e &&
        "code" in e &&
        /^preview_(stale|expired|missing)$/.test(String(e.code))
      )
        setOperationInvalid(true);
    } finally {
      requesting.current = false;
      setOperationBusy(false);
    }
  }
  async function discardExecution(takeover: boolean) {
    await finishOperation(false);
    if (!pending.current) {
      setSelected("");
      setPlayhead(0);
      if (takeover) setRightTab("properties");
      setNotice(
        takeover
          ? "已放弃未提交步骤，返回原工程手动编辑。"
          : "已取消执行，原工程保持不变。",
      );
    }
  }
  async function restorePendingOperation() {
    if (!project || recoveryBusy || pending.current) return;
    const id = project.id;
    setRecoveryBusy(true);
    try {
      const response = await pendingOperation.refetch();
      if (response.error) throw response.error;
      const value = response.data;
      if (!value || pRef.current?.id !== id) return;
      if (value.committing || value.conflict || value.executionError)
        throw new Error(
          value.conflict ||
            value.executionError ||
            "此批次正在保存，请重新读取状态。",
        );
      void receive(value.preview, true).catch((cause) =>
        setOperationError(
          cause instanceof Error ? cause.message : "无法恢复预览",
        ),
      );
      setPlaying(false);
      setRightTab("ai");
      setStepApproval((v) => ({ ...v, automatic: false }));
      if (value.execution) {
        setRestoredExecution(value.execution);
        setExecutionView(value.execution);
        setExecutionActive(true);
      }
      setNotice(
        "已找回未保存批次。保持停止，请审阅后手动继续或放弃；未请求模型。",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法恢复未保存批次");
    } finally {
      setRecoveryBusy(false);
    }
  }
  async function discardPendingOperation() {
    const value = pendingOperation.data;
    if (!value || recoveryBusy || value.committing) return;
    setRecoveryBusy(true);
    try {
      await api("/projects/" + value.preview.projectId + "/discard-operation", {
        previewId: value.preview.id,
      });
      queryClient.setQueryData(
        [
          "pending-operation",
          value.preview.projectId,
          value.preview.projectRevision,
        ],
        null,
      );
      await pendingOperation.refetch();
      setNotice("已放弃未保存批次，原工程未修改。");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "无法放弃批次，请重新读取状态",
      );
    } finally {
      setRecoveryBusy(false);
    }
  }
  async function reviseCanvasPlan(goal: string) {
    if (revisionSending.current) return;
    if (!project || !operation || !boot?.aiTextTasks.plan.ready)
      throw new Error("请先配置可用的剪辑规划模型；当前批次保持暂停。");
    revisionSending.current = true;
    setOperationBusy(true);
    try {
      const status = boot.aiTextTasks.plan;
      const task = await api<ProductionTask>(
        "/production/editor-conversation",
        {
          projectId: project.id,
          requestId: "revision_" + crypto.randomUUID(),
          providerId: status.providerId,
          providerModel: status.model,
          inspectFrames: false,
          input: {
            autoCut: true,
            subtitles: false,
            durationMs: Math.max(1000, operation.after.durationMs),
            language: "",
            goal:
              "修订上一份尚未保存的剪辑方案。原方案：" +
              (operation.assistantReport?.summary || operation.label) +
              "\n修改要求：" +
              goal +
              "\n以当前已保存的原工程为基线重新规划。不要假定暂存步骤已经保存，不新增字幕。",
          },
        },
      );
      // Saving a pending task is not permission to replay a model request. Only
      // this explicit revision action starts it, after the old preview is closed.
      await finishOperation(false);
      if (pending.current)
        throw new Error(
          "修订任务已保存，但旧预览未能关闭；请核对任务记录，未请求模型。",
        );
      setStepApproval((v) => ({ ...v, automatic: false }));
      setUseAI(true);
      setAdvancedAssistant(false);
      setRightTab("ai");
      setRevisionTask({ id: task.id, projectId: project.id });
      await api("/production/tasks/" + task.id + "/control", {
        action: "start",
        revision: task.revision,
      });
      setNotice("正在生成修订方案，校验成功后将自动保存。");
    } catch (cause) {
      setRevisionTask(null);
      setError(
        (cause instanceof Error ? cause.message : "修订请求失败") +
          "；请检查已保存对话，未自动重发。",
      );
      throw cause;
    } finally {
      revisionSending.current = false;
      setOperationBusy(false);
    }
  }
  useEffect(() => {
    if (!revisionTask || revisionTask.projectId !== project?.id) return;
    let active = true;
    async function read() {
      try {
        const task = await api<ProductionTask>(
          "/production/tasks/" + revisionTask!.id,
        );
        if (
          !active ||
          !["succeeded", "paused", "failed", "cancelled"].includes(task.state)
        )
          return;
        active = false;
        setRevisionTask(null);
        if (task.state === "succeeded") setRequestedEditorTask(task.id);
        else setNotice("修订任务已停止，请在对话中查看原因并选择下一步。");
      } catch {
        /* Read-only polling may resume; it never starts or retries work. */
      }
    }
    void read();
    const timer = window.setInterval(() => void read(), 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [revisionTask?.id, project?.id]);
  async function performProjectAction(
    label: string,
    request: () => Promise<Project | OperationPreview>,
    review = false,
  ): Promise<Project | undefined> {
    if (!project || pending.current || requesting.current) return;
    requesting.current = true;
    try {
      return await run(label, async () => {
        try {
          return await receive(await request(), review);
        } catch (cause) {
          // A lost commit response may still have saved. Read the authority;
          // never replay the edit or prepare a replacement on uncertainty.
          setInputEpoch((n) => n + 1);
          const message = cause instanceof Error ? cause.message : "操作失败";
          try {
            setProject(await api<Project>("/projects/" + project.id));
          } catch {
            throw new Error(message + "；无法读取保存状态，请重新打开工程。");
          }
          throw cause;
        }
      });
    } finally {
      requesting.current = false;
    }
  }
  const action = (
    route: string,
    body: unknown = {},
    label = "保存编辑",
  ): Promise<Project | undefined> => {
    if (!project) return Promise.resolve(undefined);
    const id = project.id;
    return performProjectAction(
      label,
      () =>
        api<Project | OperationPreview>("/projects/" + id + "/" + route, body),
      needsOperationReview(route),
    );
  };
  async function prepareRoughCut(options: RoughCutOptions) {
    if (blocked) return;
    setRoughCutDetecting(true);
    try {
      await action("rough-cut", options, "检测原声停顿");
    } finally {
      setRoughCutDetecting(false);
    }
  }
  function prepareSceneSplit() {
    if (blocked || requesting.current || !project) return;
    const clip = project.clips.find((item) => item.id === selected);
    const asset = project.assets.find((item) => item.id === clip?.assetId);
    if (clip?.track !== "video" || asset?.kind !== "video") {
      setNotice("请先在时间线上选中要分割的视频片段。");
      return;
    }
    if (asset.status !== "ready" || clip.locked || clip.mustKeep) {
      setNotice("请选择素材可用、未锁定且未标记为必保的视频片段。");
      return;
    }
    if (clip.transitionIn || clip.audioStatus === "imported") {
      setNotice("请选择未加淡入转场、未替换音频的视频片段。");
      return;
    }
    setNotice("");
    setRoughCutOpen(false);
    setPlaying(false);
    void action("scene-split", { clipId: clip.id }, sceneDetectionLabel);
  }
  async function generateAssistant() {
    if (!project || blocked || savedTaskBusy || requestedEditorTask) return;
    setAssistantError("");
    setAssistantProgress([]);
    setAssistantProposal(null);
    if (editorTaskCapability.data?.enabled && aiAutoCut && !aiSubtitles) {
      await run("保存AI剪辑任务", async () => {
        const task = await api<ProductionTask>("/production/editor-planning", {
          projectId: project.id,
          requestId: "editor_" + crypto.randomUUID(),
          providerId: boot!.aiTextTasks.plan.providerId,
          providerModel: boot!.aiTextTasks.plan.model,
          input: {
            autoCut: aiAutoCut,
            subtitles: false,
            goal,
            durationMs: duration * 1000,
            language: aiSourceLanguage,
          },
        });
        await api("/production/tasks/" + task.id + "/control", {
          action: "start",
          revision: task.revision,
        });
        setRequestedEditorTask(task.id);
      });
      return;
    }
    const controller = new AbortController();
    assistantAbort.current = controller;
    let prepared: OperationPreview | undefined;
    try {
      const next = await performProjectAction(
        "AI 正在准备完整剪辑方案",
        async () => {
          try {
            const preview = await assistantPreview(
              project.id,
              {
                goal,
                durationMs: duration * 1000,
                autoCut: aiAutoCut,
                subtitles: aiSubtitles,
                language: aiSourceLanguage,
              },
              (value) => setAssistantProgress((old) => [...old, value]),
              controller.signal,
            );
            prepared = preview;
            setAssistantProposal(preview);
            return preview;
          } catch (cause) {
            const message = controller.signal.aborted
              ? "已停止准备，工程未修改。已发送的模型请求与费用无法撤回。"
              : cause instanceof Error
                ? cause.message
                : "AI 处理失败";
            setAssistantError(message);
            throw new Error(message);
          }
        },
        false,
      );
      if (prepared)
        setAssistantProgress((old) => [
          ...old,
          {
            stage: "ready",
            detail: next
              ? "已执行并保存到当前时间线"
              : prepared!.readOnly
                ? "完整方案已查看，时间线无需调整"
                : "剪辑未保存，请查看错误和工程状态",
          },
        ]);
      if (next && aiSubtitles) setEditorTool("captions");
    } finally {
      if (assistantAbort.current === controller) assistantAbort.current = null;
    }
  }
  function openEditorTool(tool: Page) {
    if (project) {
      setPage("editor");
      setEditorTool(tool);
    } else setPage(tool);
  }
  async function executeSavedEditorTask(taskId: string) {
    if (!project) return;
    const next = await action("saved-ai-edit", { taskId, execute: true }, "执行 AI 剪辑方案");
    if (!next) return;
    const receipt = next.history.find((entry) => entry.assistantTaskId === taskId);
    const last = receipt?.operations?.at(-1);
    if (last) {
      setCompletedCanvas({ projectId: next.id, generation: next.mutationGeneration, last, total: receipt!.operations!.length });
      replayOperation(last);
      setNotice("已自动保存，可在编辑记录查看或撤销改动。");
    } else {
      setNotice(receipt ? "该方案已有保存记录。" : "当前时间线无需调整。");
    }
  }
  useEffect(() => {
    const task = requestedTask.data;
    if (!task || task.id !== requestedEditorTask || task.projectId !== project?.id) return;
    if (task.state === "succeeded") {
      if (blocked || requesting.current || pending.current) return;
      if (project.history.some((entry) => entry.assistantTaskId === task.id)) {
        setRequestedEditorTask("");
        return;
      }
      void executeSavedEditorTask(task.id).finally(() => setRequestedEditorTask("", task.projectId));
    } else if (["paused", "failed", "cancelled"].includes(task.state)) {
      setRequestedEditorTask("");
    }
  }, [requestedTask.data, requestedEditorTask, project?.id, blocked]);
  const edit = (commands: Command[], label: string) =>
    action("edit", { commands, label }, label);
  useEffect(() => {
    if (!project || !pendingTrendId || blocked) return;
    const id = pendingTrendId;
    setPendingTrendId("");
    void action("cite", { id }, "引用参考资料");
  }, [project?.id, pendingTrendId, blocked]);
  const projectPicker = (tool: Page) => (
    <ProjectContextPicker
      projects={projects}
      busy={!!busy}
      onChoose={(id, name) =>
        void run("准备功能工程", async () => {
          const next = id
            ? await api<Project>("/projects/" + id)
            : await api<Project>("/projects", {
                name,
                mode: "edit",
                aspect: "16:9",
              });
          openingTool.current = { projectId: next.id, tool };
          setProject(next);
          setPage("editor");
          setEditorTool(tool);
          if (tool === "production")
            useEditorState.getState().adoptProductionDraft(next.id);
          await refresh();
        })
      }
    />
  );
  async function openProject(id: string) {
    setPendingTrendId("");
    await run("打开工程", async () => {
      const p = await api<Project>("/projects/" + id);
      setProject(p);
      setPage("editor");
    });
  }
  async function createProject() {
    setPendingTrendId("");
    await run("创建工程", async () => {
      const p = await api<Project>("/projects", {
        name,
        mode: newMode,
        aspect: newAspect,
      });
      setProject(p);
      setPage("editor");
      await refresh();
    });
  }
  async function restoreEdlFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const content = await run("读取 EDL", async () => {
      if (file.size > 2 * 1024 * 1024) throw new Error("EDL 文件超过 2MB");
      return JSON.parse(await file.text()) as unknown;
    });
    if (content !== undefined)
      await action("restore-edl", { edl: content }, "准备 EDL 恢复预览");
  }
  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await importMedia(files);
  }
  async function importMedia(files: File[]) {
    if (
      !project ||
      !files.length ||
      pending.current ||
      requesting.current ||
      blocked
    )
      return;
    for (const [i, file] of files.entries()) {
      const result = await performProjectAction(
        "探测素材 " + (i + 1) + "/" + files.length + " · " + file.name,
        () =>
          api<OperationPreview>(
            "/projects/" +
              project.id +
              "/upload?name=" +
              encodeURIComponent(file.name),
            undefined,
            file,
          ),
      );
      if (!result) break;
    }
  }
  function selectClip(id: string) {
    setSelected(id);
    if (!localReview) setRightTab("properties");
    const c = monitorProject?.clips.find((c) => c.id === id);
    if (
      c &&
      (playhead < c.timelineInMs ||
        playhead >= c.timelineInMs + clipDurationMs(c))
    )
      seek(c.timelineInMs);
  }
  function finishPlayback() {
    if (previewLoop) {
      seek(0);
      setPlaying(true);
    } else {
      setPlaying(false);
      seek(Math.max(0, durationMs - 1));
    }
  }
  function getClipAtPlayhead() {
    if (
      selectedClip &&
      !selectedClip.locked &&
      playhead > selectedClip.timelineInMs + 40 &&
      playhead < selectedClip.timelineInMs + clipDurationMs(selectedClip) - 40
    ) {
      return selectedClip;
    }
    return project?.clips.find(
      (c) =>
        c.track === "video" &&
        !c.locked &&
        playhead > c.timelineInMs + 40 &&
        playhead < c.timelineInMs + clipDurationMs(c) - 40,
    );
  }
  function split() {
    const target = getClipAtPlayhead();
    if (!target) return;
    void edit(
      [
        {
          type: "split",
          clipId: target.id,
          atMs: Math.round(playhead),
          rightId: "clip_" + crypto.randomUUID(),
        },
      ],
      "分割片段",
    );
  }
  function trimToPlayhead(side: "left" | "right") {
    const target = getClipAtPlayhead();
    if (!target) return;
    const spd = clipSpeed(target);
    const sourceAt = Math.round(
      target.sourceInMs + (playhead - target.timelineInMs) * spd,
    );
    if (side === "left") {
      if (target.sourceOutMs - sourceAt < 80) return;
      void edit(
        [{ type: "trim", clipId: target.id, sourceInMs: sourceAt }],
        "裁去左侧至播放头",
      );
      seek(target.timelineInMs);
    } else {
      if (sourceAt - target.sourceInMs < 80) return;
      void edit(
        [{ type: "trim", clipId: target.id, sourceOutMs: sourceAt }],
        "裁去右侧至播放头",
      );
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        /INPUT|TEXTAREA|SELECT|BUTTON/.test(
          (e.target as HTMLElement).tagName,
        ) ||
        (e.target as HTMLElement).isContentEditable ||
        showHelp ||
        showExport ||
        showQuickCue ||
        blocked ||
        page !== "editor"
      )
        return;
      const lower = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        if (durationMs) {
          resumePreviewAudio();
          setPlaying((p) => !p);
        }
      }
      if ((e.metaKey || e.ctrlKey) && lower === "z") {
        e.preventDefault();
        void action(e.shiftKey ? "redo" : "undo");
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (lower === "v") setTool("select");
        if (lower === "c") setTool((t) => (t === "razor" ? "select" : "razor"));
        if (lower === "s") {
          e.preventDefault();
          split();
        }
        if (lower === "q") {
          e.preventDefault();
          trimToPlayhead("left");
        }
        if (lower === "w") {
          e.preventDefault();
          trimToPlayhead("right");
        }
      }
      if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        setPlaying(false);
        seek(
          playhead +
            ((e.key === "ArrowRight" ? 1 : -1) * 1000) / (project?.fps || 30),
        );
      }
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        selectedClip &&
        !selectedClip.locked &&
        !selectedClip.mustKeep
      ) {
        e.preventDefault();
        void edit(
          [{ type: "delete", clipId: selectedClip.id, ripple: true }],
          "删除片段",
        );
      }
      if (e.key === "?") setShowHelp(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    blocked,
    page,
    selectedClip?.id,
    playhead,
    durationMs,
    project?.id,
    showHelp,
    showExport,
    showQuickCue,
  ]);
  const pickMedia = () => input.current?.click();
  const nav: { id: Page; title: string; icon: ReactNode }[] = [
    { id: "projects", title: "项目", icon: <FolderOpen /> },
    { id: "editor", title: "剪辑", icon: <PanelsTopLeft /> },
    { id: "music", title: "音乐", icon: <Music2 /> },
    { id: "captions", title: "字幕", icon: <Captions /> },
    { id: "production", title: "创作", icon: <WandSparkles /> },
    { id: "trends", title: "参考", icon: <Flame /> },
    { id: "tasks", title: "任务", icon: <Clapperboard /> },
    { id: "settings", title: "AI 设置", icon: <SlidersHorizontal /> },
  ];
  const activeNavigation = page === "editor" ? editorTool || "editor" : page;
  function navigate(id: Page) {
    if (busy || operation) return;
    if (navigationMenu.current) navigationMenu.current.open = false;
    if (id !== "trends") setPendingTrendId("");
    if (id === "projects") void run("刷新项目", refresh);
    if (project && id !== "projects" && id !== "editor") openEditorTool(id);
    else {
      setPage(id);
      setEditorTool("");
    }
    setPlaying(false);
  }
  function navigateWorkflowStep(step: WorkflowStep) {
    if (step.target === "editor") {
      navigate("editor");
      setRightTab("ai");
      setEditorTool("");
      return;
    }
    navigate(step.target);
  }
  function focusAiPlanning() {
    setPage("editor");
    setEditorTool("");
    setRightTab("ai");
    setUseAI(true);
    setAdvancedAssistant(false);
    setPlaying(false);
  }
  function navigationButton({ id, title, icon }: (typeof nav)[number]) {
    return (
      <button
        key={id}
        type="button"
        aria-current={activeNavigation === id ? "page" : undefined}
        disabled={!!busy || !!operation}
        onClick={() => navigate(id)}
      >
        {icon}
        <span>{title}</span>
      </button>
    );
  }

  const assistantControls = project ? (
    <div className="row">
      <Button
        className="grow"
        disabled={blocked || savedTaskBusy || !!requestedEditorTask}
        onClick={() => {
          if (project.mode === "edit" && !project.clips.length) {
            setNotice("请先导入视频、图片或音频，再生成当前时间线的方案。");
            pickMedia();
            return;
          }
          if (project.mode === "edit" && useAI) {
            if (!aiAutoCut && !aiSubtitles) {
              setAssistantError("请选择自动剪辑或自动字幕后开始。");
              return;
            }
            const missing =
              aiAutoCut && !planModel?.ready
                ? planModel
                : aiSubtitles && !boot?.aiSpeechTask?.ready
                  ? boot?.aiSpeechTask
                  : undefined;
            if (
              (aiAutoCut && !planModel?.ready) ||
              (aiSubtitles && !boot?.aiSpeechTask?.ready)
            ) {
              setAssistantError(
                missing?.message || "请在App中配置此任务需要的AI服务。",
              );
              setSettingsProvider(missing?.providerId);
              openEditorTool("settings");
              return;
            }
            void generateAssistant();
            return;
          }
          if (project.mode === "generate" && !project.shots.length) {
            setNotice("请先输入剧本并生成分镜，或使用本地按段落拆分。");
            return;
          }
          void action(
            "plan",
            project.mode === "edit" && useAI
              ? {
                  goal,
                  durationMs: duration * 1000,
                  autoCut: aiAutoCut,
                  subtitles: aiSubtitles,
                  language: aiSourceLanguage,
                }
              : {
                  goal,
                  durationMs: duration * 1000,
                  useAI,
                },
            project.mode === "edit" && useAI
              ? "正在分析素材，准备剪辑与字幕预览"
              : "生成剪辑方案",
          );
        }}
      >
        <WandSparkles />
        {project.mode === "edit" && useAI ? "生成整体预览" : "生成方案"}
      </Button>
      {project.mode === "edit" && (
        <Button
          title="本地静音检测"
          disabled={blocked || !project.assets.length}
          onClick={() => void action("analyze", {}, "检测静音")}
        >
          <Volume2 />
          <span className="sr-only">检测静音</span>
        </Button>
      )}
    </div>
  ) : null;
  const toolContent = (
    <>
      {!project &&
        ["production", "captions", "tasks", "music"].includes(page) &&
        projectPicker(page)}
      {page === "editor" && editorTool === "music" && project && (
        <MusicDock
          project={project}
          selectedId={selected}
          disabled={blocked}
          playing={playing}
          onImport={() => {
            setPlaying(false);
            musicInput.current?.click();
          }}
          onSelect={selectClip}
          onAdd={(assetId) => action("append", { assetId }, "加入音轨")}
          onFit={(clipId) =>
            void action("fit-music", { clipId }, "预览对齐视频结尾")
          }
        />
      )}
      {(page === "captions" ||
        (page === "editor" && editorTool === "captions")) && (
        <CaptionsPage
          project={project}
          busy={blocked}
          onAction={action}
          importSrt={pickMedia}
          embedded={page === "editor"}
          onSeek={seek}
          playhead={playhead}
        />
      )}
      {(page === "settings" ||
        (page === "editor" && editorTool === "settings")) &&
        boot && (
          <SettingsPage
            boot={boot}
            initialProviderId={settingsProvider}
            onRefresh={refresh}
            run={run}
            busy={!!busy}
            embedded={page === "editor"}
          />
        )}
      {(page === "trends" ||
        (page === "editor" && editorTool === "trends")) && (
        <TrendsPage
          project={project}
          run={run}
          cite={(id) => action("cite", { id }, "引用热点")}
          busy={blocked}
          onRequireProject={setPendingTrendId}
          embedded={page === "editor"}
          projectPicker={
            !project && pendingTrendId ? projectPicker("trends") : null
          }
        />
      )}
      {(page === "production" ||
        (page === "editor" && editorTool === "production")) && (
        <Suspense fallback={<p role="status">正在打开生产中心…</p>}>
          <ProductionPage
            project={project}
            knowledgeMode={knowledgeMode}
            onSeek={page === "editor" ? seek : undefined}
            onConfigureAI={(providerId) => {
              setSettingsProvider(providerId);
              openEditorTool("settings");
            }}
            onAssemble={async (input, deliver) => {
              if (!project) return false;
              const applied = await performProjectAction(
                deliver ? "编排并导出" : "组合分镜",
                () =>
                  api<Project | OperationPreview>(
                    "/projects/" + project.id + "/production-assembly" +
                      (deliver ? "?deliver=mp4" : ""),
                    input,
                  ),
              );
              if (applied && !deliver)
                setNotice("画面、配音和字幕已组合，可一次撤销。");
              return !!applied;
            }}
            onExportArticle={async (article) => {
              await action("export", { article, subtitleMode: "burn-in" }, "导出文章成片");
            }}
            onCancelExport={() => void action("cancel-export")}
            onImportCaptions={async (taskId, nodeId) => {
              if (!project) return;
              await performProjectAction(
                "加入配音字幕",
                () =>
                  api<Project | OperationPreview>(
                    "/projects/" + project.id + "/production-captions",
                    { taskId, nodeId },
                  ),
              );
            }}
            onImportVoice={async (audio, name) => {
              if (!project) return;
              await performProjectAction(
                "加入配音",
                () =>
                  api<Project | OperationPreview>(
                    "/projects/" +
                      project.id +
                      "/upload?audioRole=narration&name=" +
                      encodeURIComponent(name),
                    undefined,
                    audio,
                  ),
              );
            }}
            onImportImage={async (image, name) => {
              if (!project) return;
              await performProjectAction(
                "加入生成图像",
                () =>
                  api<Project | OperationPreview>(
                    "/projects/" +
                      project.id +
                      "/upload?name=" +
                      encodeURIComponent(name),
                    undefined,
                    image,
                  ),
              );
            }}
          />
        </Suspense>
      )}
      {(page === "tasks" || (page === "editor" && editorTool === "tasks")) && (
        <TasksPage
          project={project}
          embedded={page === "editor"}
          onCancel={() => void action("cancel-export")}
        />
      )}
    </>
  );
  return (
    <div className="app studio-workspace" data-page={page}>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".mp4,.mov,.mkv,.webm,.m4v,.avi,.mp3,.wav,.m4a,.aac,.ogg,.flac,.png,.jpg,.jpeg,.webp,.srt,.vtt"
        onChange={importFiles}
      />
      <input
        ref={musicInput}
        type="file"
        aria-label="选择本地音乐文件"
        multiple
        hidden
        accept=".mp3,.wav,.m4a,.aac,.ogg,.flac"
        onChange={importFiles}
      />
      <header className="titlebar">
        <button
          className="brand"
          onClick={() => navigate("projects")}
          disabled={!!busy || !!operation}
          aria-label="ClipForge 首页"
        >
          <span className="brand-mark">
            <Clapperboard />
          </span>
          <strong>ClipForge</strong>
        </button>
        <nav className="editor-navigation" aria-label="工作区导航">
          {nav.slice(0, 4).map(navigationButton)}
          <details
            className="editor-navigation-more"
            ref={navigationMenu}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                !event.currentTarget.contains(event.relatedTarget)
              )
                event.currentTarget.open = false;
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary
              data-current={nav.slice(4).some((n) => n.id === activeNavigation)}
            >
              {nav.slice(4).find((n) => n.id === activeNavigation)?.title ||
                "更多"}
              <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <div>{nav.slice(4).map(navigationButton)}</div>
          </details>
        </nav>
        <WorkflowStepper
          activeStep={activeWorkflowStep(page, editorTool)}
          disabled={!!busy || !!operation}
          onNavigate={navigateWorkflowStep}
          onAutoEdit={focusAiPlanning}
        />
        <div className="titlebar-right">
          {project && page === "editor" && (
            <>
              <span
                className={
                  "save-dot " +
                  (project.saveState === "save_failed"
                    ? "error-dot"
                    : operation
                      ? "staged-dot"
                      : "")
                }
              />
              <span aria-live="polite">
                {savingEdit
                  ? "正在保存…"
                  : executionActive
                    ? "暂存执行 · 尚未保存"
                    : operation
                      ? "预览暂存 · 未保存"
                      : project.saveState === "saved"
                        ? "工程已保存"
                        : project.saveState === "save_failed"
                          ? "保存失败"
                          : "等待保存"}
              </span>
            </>
          )}
          <button
            className="icon-button help-button"
            aria-label="使用帮助和快捷键"
            onClick={() => setShowHelp(true)}
          >
            <CircleHelp />
          </button>
          {page === "projects" && (
            <a
              className="button subtle"
              href="/admin"
              target="_blank"
              rel="noreferrer"
            >
              管理后台
            </a>
          )}
        </div>
      </header>
      <div className="shell">
        <main
          ref={editorRoot}
          className={
            "main " +
            (page === "editor"
              ? "editor-main" +
                (editorTool ? " tool-open" : "") +
                (chatEnabled ? " conversation-open" : "") +
                ((inlineReview && !localReview) || completedHint
                  ? " action-review"
                  : "")
              : "")
          }
          onDragOver={(e) => {
            if (project && e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setFileDrag(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node))
              setFileDrag(false);
          }}
          onDrop={(e) => {
            if (e.dataTransfer.files.length && project) {
              e.preventDefault();
              setFileDrag(false);
              void importMedia(Array.from(e.dataTransfer.files));
            }
          }}
        >
          {fileDrag && (
            <div className="file-drop-overlay">
              <Upload />
              <h2>松开，导入到当前项目</h2>
              <p>视频、音频、图片和 SRT / VTT 字幕</p>
            </div>
          )}
          {page === "projects" && (
            <div className="project-hub">
              <h1>我的项目</h1>
              <section
                className="project-hub-create"
                aria-labelledby="create-project-heading"
              >
                <h2 id="create-project-heading">新建项目</h2>
                <form
                  className="project-hub-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!busy && name.trim()) void createProject();
                  }}
                >
                  <label className="project-hub-name">
                    <span>项目名称</span>
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      maxLength={100}
                      placeholder="输入项目名称"
                      disabled={!!busy}
                      required
                    />
                  </label>
                  <fieldset className="project-hub-modes" disabled={!!busy}>
                    <legend>创作方式</legend>
                    <div>
                      <button
                        type="button"
                        aria-pressed={newMode === "edit"}
                        onClick={() => setNewMode("edit")}
                      >
                        <Film size={16} aria-hidden="true" />
                        已有素材剪辑
                      </button>
                      <button
                        type="button"
                        aria-pressed={newMode === "generate"}
                        onClick={() => setNewMode("generate")}
                      >
                        <BookOpen size={16} aria-hidden="true" />
                        从剧本生成
                      </button>
                    </div>
                  </fieldset>
                  <label className="project-hub-aspect">
                    <span>画幅</span>
                    <select
                      value={newAspect}
                      disabled={!!busy}
                      onChange={(event) =>
                        setNewAspect(event.target.value as Project["aspect"])
                      }
                    >
                      <option>9:16</option>
                      <option>16:9</option>
                      <option>1:1</option>
                    </select>
                  </label>
                  <Button
                    type="submit"
                    primary
                    disabled={!!busy || !name.trim()}
                  >
                    <Plus aria-hidden="true" />
                    创建项目
                  </Button>
                </form>
              </section>
              <section
                className="project-hub-index"
                aria-labelledby="recent-projects-heading"
              >
                <div className="project-hub-index-head">
                  <h2 id="recent-projects-heading">最近项目</h2>
                  {!!projects.length && <span>{projects.length} 个项目</span>}
                </div>
                {projects.length ? (
                  <ul className="project-hub-list">
                    {projects.map((p, index) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          className="project-hub-row"
                          onClick={() => void openProject(p.id)}
                          disabled={!!busy}
                        >
                          <span className="project-hub-thumbnail">
                            {p.mode === "generate" ? (
                              <BookOpen size={20} aria-hidden="true" />
                            ) : (
                              <Film size={20} aria-hidden="true" />
                            )}
                            {p.thumbnailAssetId && (
                              <img
                                key={p.thumbnailAssetId}
                                src={thumbUrl(p.id, p.thumbnailAssetId)}
                                alt=""
                                loading={index < 3 ? "eager" : "lazy"}
                                onError={(event) => {
                                  event.currentTarget.hidden = true;
                                }}
                              />
                            )}
                          </span>
                          <span className="project-hub-project">
                            <strong title={p.name}>{p.name}</strong>
                            <span className="project-hub-meta">
                              <span>
                                {p.mode === "generate"
                                  ? "剧本生成"
                                  : "素材剪辑"}
                              </span>
                              <span>{p.aspect}</span>
                              {p.assetCount !== undefined && (
                                <span>{p.assetCount} 个素材</span>
                              )}
                              {!!p.durationMs && (
                                <span>{shortTime(p.durationMs)}</span>
                              )}
                            </span>
                          </span>
                          <time dateTime={p.updatedAt}>
                            {new Date(p.updatedAt).toLocaleString("zh-CN", {
                              year: "numeric",
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </time>
                          <span className="project-hub-open">
                            {index === 0 && <span>继续编辑</span>}
                            {index === 0 ? (
                              <ArrowRight size={16} aria-hidden="true" />
                            ) : (
                              <ChevronRight size={16} aria-hidden="true" />
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="project-hub-empty" role="status">
                    <FolderOpen size={22} aria-hidden="true" />
                    <div>
                      <strong>
                        {boot
                          ? "还没有项目"
                          : error && !busy
                            ? "项目列表暂不可用"
                            : "正在读取项目…"}
                      </strong>
                      {boot && <p>创建项目后，可在这里继续编辑。</p>}
                      {!boot && error && !busy && (
                        <Button onClick={() => void run("刷新项目", refresh)}>
                          重新读取
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {page === "editor" &&
            (!project ? (
              <Empty icon={<FolderOpen />} title="先创建或打开一个项目">
                <Button primary onClick={() => setPage("projects")}>
                  前往项目
                </Button>
              </Empty>
            ) : (
              <>
                {recoveryVisible &&
                  (pendingOperation.isPending ||
                    pendingOperation.error ||
                    pendingOperation.data) && (
                    <section
                      className="operation-recovery-notice"
                      aria-label="未保存批次恢复"
                    >
                      <div>
                        <strong>
                          {pendingOperation.isPending
                            ? "正在检查未保存批次…"
                            : pendingOperation.error
                              ? "未能读取暂存状态"
                              : pendingOperation.data?.committing
                                ? "此批次正在保存"
                                : "发现未保存的编辑批次"}
                        </strong>
                        <p>
                          {pendingOperation.error?.message ||
                            pendingOperation.data?.conflict ||
                            pendingOperation.data?.executionError ||
                            (pendingOperation.data?.execution
                              ? `已实际暂存 ${pendingOperation.data.execution.cursor}/${pendingOperation.data.execution.total} 步；恢复后不自动执行或保存。`
                              : pendingOperation.data
                                ? "找回原方案继续审阅，或明确放弃；不重发模型请求。"
                                : "只读取状态，不执行编辑。")}
                        </p>
                      </div>
                      {pendingOperation.data && (
                        <>
                          <button
                            className="button primary"
                            disabled={
                              recoveryBusy ||
                              pendingOperation.data.committing ||
                              !!pendingOperation.data.conflict ||
                              !!pendingOperation.data.executionError
                            }
                            onClick={() => void restorePendingOperation()}
                          >
                            恢复审阅
                          </button>
                          <button
                            className="button"
                            disabled={
                              recoveryBusy || pendingOperation.data.committing
                            }
                            onClick={() => void discardPendingOperation()}
                          >
                            放弃未保存批次
                          </button>
                        </>
                      )}
                      <button
                        className="button"
                        disabled={recoveryBusy || pendingOperation.isFetching}
                        onClick={() => void pendingOperation.refetch()}
                      >
                        重新读取状态
                      </button>
                    </section>
                  )}
                <div className="projectbar">
                  <div className="project-heading">
                    <button
                      className="icon-button"
                      aria-label="返回项目列表"
                      onClick={() => {
                        void refresh();
                        setPage("projects");
                      }}
                    >
                      <ChevronLeft />
                    </button>
                    <div>
                      <input
                        key={project.id + inputEpoch + project.name}
                        className="project-name"
                        aria-label="项目名称"
                        defaultValue={project.name}
                        disabled={blocked}
                        onBlur={(e) => {
                          if (
                            e.target.value.trim() &&
                            e.target.value !== project.name
                          ) {
                            const el = e.currentTarget;
                            void action("update", { name: el.value }).then(
                              (result) => {
                                if (!result) el.value = project.name;
                              },
                            );
                          }
                        }}
                      />
                      <div className="muted small">
                        {project.mode === "generate" ? "剧本生成" : "素材剪辑"}{" "}
                        / {project.aspect} / {shortTime(durationMs)}
                      </div>
                    </div>
                  </div>
                  <div className="row wrap project-actions">
                    <select
                      aria-label="画幅"
                      value={project.aspect}
                      disabled={blocked}
                      onChange={(e) =>
                        void action("update", { aspect: e.target.value })
                      }
                    >
                      <option>9:16</option>
                      <option>16:9</option>
                      <option>1:1</option>
                    </select>
                    <details
                      className="project-options"
                      onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node))
                          e.currentTarget.open = false;
                      }}
                    >
                      <summary className="button" aria-label="工程选项">
                        <Settings2 size={15} /> 工程
                      </summary>
                      <div>
                        <p>编辑模式</p>
                        <div className="segments">
                          <button
                            className={project.mode === "edit" ? "active" : ""}
                            disabled={blocked}
                            onClick={() =>
                              void action("update", { mode: "edit" })
                            }
                          >
                            素材剪辑
                          </button>
                          <button
                            className={
                              project.mode === "generate" ? "active" : ""
                            }
                            disabled={blocked}
                            onClick={() =>
                              void action("update", { mode: "generate" })
                            }
                          >
                            剧本生成
                          </button>
                        </div>
                        <Button
                          disabled={blocked}
                          onClick={() => edlInput.current?.click()}
                        >
                          <FileText />
                          恢复 EDL
                        </Button>
                      </div>
                    </details>
                    <Button disabled={blocked} onClick={pickMedia}>
                      <Upload />
                      导入素材
                    </Button>
                    {project.mode === "edit" && (
                      <>
                        <div className="rough-cut-tool">
                          <button
                            className="button"
                            aria-expanded={roughCutOpen && !operation}
                            aria-controls="rough-cut-settings"
                            disabled={blocked}
                            onClick={() => setRoughCutOpen((open) => !open)}
                          >
                            <Scissors size={15} />
                            去掉长停顿
                          </button>
                        </div>
                        <div>
                          <button
                            type="button"
                            className="button"
                            title="检测所选视频片段的镜头切换并预览分割"
                            disabled={blocked}
                            aria-busy={
                              busy === sceneDetectionLabel && !operation
                            }
                            aria-label="按镜头分割"
                            onClick={prepareSceneSplit}
                          >
                            <SquareSplitHorizontal
                              size={15}
                              aria-hidden="true"
                            />
                            {busy === sceneDetectionLabel && !operation
                              ? "检测镜头中…"
                              : "按镜头分割"}
                          </button>
                        </div>
                      </>
                    )}
                    <Button
                      primary
                      disabled={
                        blocked ||
                        !project.clips.some((c) => c.track === "video")
                      }
                      onClick={() => setShowExport(true)}
                    >
                      <ArrowUpRight />
                      导出
                    </Button>
                  </div>
                </div>
                <div className="editor-grid">
                  {editorTool && (
                    <section
                      ref={toolDock}
                      className="workspace-tool-panel"
                      tabIndex={-1}
                      aria-labelledby="workspace-tool-heading"
                    >
                      <div className="workspace-tool-heading">
                        <h2 id="workspace-tool-heading">
                          {editorToolNames[editorTool]}
                        </h2>
                        <button
                          className="button subtle"
                          onClick={() => setEditorTool("")}
                        >
                          <ChevronLeft size={15} />
                          返回素材
                        </button>
                      </div>
                      <div className="workspace-tool-content" key={editorTool}>
                        <WorkbenchToolBoundary key={editorTool}>
                          {toolContent}
                        </WorkbenchToolBoundary>
                      </div>
                    </section>
                  )}
                  <aside
                    className="library"
                    hidden={!!editorTool}
                    aria-label={
                      project.mode === "edit" ? "项目素材" : "剧本与分镜"
                    }
                  >
                    <div className="section-heading">
                      <h2>
                        {project.mode === "edit" ? "项目素材" : "剧本与分镜"}
                      </h2>
                      <span className="library-count">
                        {project.mode === "edit"
                          ? `${project.assets.length} 个素材`
                          : `${project.shots.length} 个分镜`}
                      </span>
                    </div>
                    {project.mode === "edit" ? (
                      <>
                        <div className="media-search">
                          <Search />
                          <input
                            aria-label="搜索项目素材"
                            placeholder="搜索素材"
                            value={mediaQuery}
                            onChange={(e) => setMediaQuery(e.target.value)}
                          />
                        </div>
                        <div className="media-filterbar">
                          <div
                            className="media-filters"
                            role="group"
                            aria-label="素材类型"
                          >
                            {[
                              ["all", "全部"],
                              ["video", "视频"],
                              ["audio", "音频"],
                              ["image", "图片"],
                              ["subtitle", "字幕"],
                            ].map(([id, label]) => (
                              <button
                                key={id}
                                className={mediaFilter === id ? "active" : ""}
                                aria-pressed={mediaFilter === id}
                                onClick={() => setMediaFilter(id)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <button
                            className="icon-button"
                            title={
                              mediaView === "grid" ? "列表视图" : "网格视图"
                            }
                            aria-label="切换素材显示方式"
                            onClick={() =>
                              setMediaView(
                                mediaView === "grid" ? "list" : "grid",
                              )
                            }
                          >
                            {mediaView === "grid" ? <List /> : <LayoutGrid />}
                          </button>
                        </div>
                        <div className={"media-list " + mediaView}>
                          {visibleAssets.map((a) => {
                            const clip = project.clips.find(
                              (item) => item.assetId === a.id,
                            );
                            return (
                              <div
                                key={a.id}
                                draggable={!blocked && a.status === "ready"}
                                onDragStart={(e) => {
                                  e.dataTransfer.setData(
                                    "text/jingxu-asset",
                                    a.id,
                                  );
                                  e.dataTransfer.effectAllowed = "copy";
                                }}
                                className={
                                  "media-card " +
                                  (selectedClip?.assetId === a.id
                                    ? "selected"
                                    : "")
                                }
                              >
                                <button
                                  className="media-card-main"
                                  title={
                                    clip ? "在时间线定位 " + a.name : a.name
                                  }
                                  disabled={!clip}
                                  onClick={() => {
                                    if (clip) {
                                      selectClip(clip.id);
                                      seek(clip.timelineInMs);
                                    }
                                  }}
                                >
                                  <div className={"media-thumb " + a.kind}>
                                    {a.kind === "audio" ? (
                                      <Music2 />
                                    ) : a.kind === "subtitle" ? (
                                      <Captions />
                                    ) : (
                                      <img
                                        alt=""
                                        src={thumbUrl(project.id, a.id)}
                                        onError={(e) => {
                                          e.currentTarget.style.display =
                                            "none";
                                        }}
                                      />
                                    )}
                                    <span className="media-duration mono">
                                      {shortTime(a.durationMs).split(".")[0]}
                                    </span>
                                  </div>
                                  <div className="media-meta">
                                    <strong>{a.name}</strong>
                                    <span>
                                      {a.status !== "ready"
                                        ? "素材缺失"
                                        : a.kind === "audio"
                                          ? "音频"
                                          : a.kind === "image"
                                            ? "图片"
                                            : a.kind === "subtitle"
                                              ? "字幕文件"
                                              : a.width && a.height
                                                ? `${a.width} × ${a.height}`
                                                : "视频"}
                                    </span>
                                  </div>
                                </button>
                                <div className="media-card-actions">
                                  {a.kind !== "subtitle" && (
                                    <button
                                      className="media-add"
                                      title="添加到时间线"
                                      aria-label={
                                        "添加 " + a.name + " 到时间线"
                                      }
                                      disabled={blocked || a.status !== "ready"}
                                      onClick={() =>
                                        void action(
                                          "append",
                                          { assetId: a.id },
                                          "添加到时间线",
                                        )
                                      }
                                    >
                                      <Plus />
                                    </button>
                                  )}
                                  {(a.kind === "video" ||
                                    a.kind === "image") && (
                                    <button
                                      className="media-overlay"
                                      title="添加为画中画"
                                      aria-label={
                                        "将 " + a.name + " 添加为画中画"
                                      }
                                      disabled={blocked || a.status !== "ready"}
                                      onClick={() =>
                                        void action(
                                          "overlay",
                                          {
                                            assetId: a.id,
                                            atMs: Math.round(playhead),
                                          },
                                          "添加画中画",
                                        ).then((next) => {
                                          const added = next?.clips.find(
                                            (c) =>
                                              !project.clips.some(
                                                (old) => old.id === c.id,
                                              ),
                                          );
                                          if (added) {
                                            setSelected(added.id);
                                            setRightTab("properties");
                                          }
                                        })
                                      }
                                    >
                                      <PictureInPicture2 size={14} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {!project.assets.length && (
                          <div className="media-empty">
                            <div className="upload-glyph">
                              <Upload />
                            </div>
                            <h3>素材库为空</h3>
                            <p>拖入视频、音频、图片或字幕。</p>
                            <Button
                              primary
                              disabled={blocked}
                              onClick={pickMedia}
                            >
                              <Plus />
                              导入素材
                            </Button>
                          </div>
                        )}
                        {project.assets.length > 0 && !visibleAssets.length && (
                          <p className="quiet-empty">没有匹配的素材</p>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="row between library-subhead">
                          <span>分镜可编辑，逐镜生成</span>
                          <button
                            className="icon-button"
                            title="新增一个分镜"
                            aria-label="新增分镜"
                            disabled={blocked}
                            onClick={() =>
                              void action(
                                "shots-manage",
                                { op: "add" },
                                "新增分镜",
                              )
                            }
                          >
                            <Plus />
                          </button>
                        </div>
                        {project.shots.map((s, idx) => (
                          <div
                            className={
                              "shot-item-wrap " +
                              (selected === s.id ? "selected" : "")
                            }
                            key={s.id}
                          >
                            <button
                              className={
                                "shot-item " +
                                (selected === s.id ? "selected" : "")
                              }
                              onClick={() => setSelected(s.id)}
                            >
                              <span className="shot-order">{s.order}</span>
                              <div>
                                <strong>{s.action.slice(0, 35)}</strong>
                                <span>
                                  {s.shotSize} · {s.targetDurationMs / 1000} 秒 ·{" "}
                                  {s.mediaAssetId ? "已生成" : "待生成"}
                                </span>
                              </div>
                            </button>
                            <div className="shot-actions">
                              <button
                                className="icon-button"
                                aria-label="上移镜头"
                                disabled={blocked || idx === 0}
                                onClick={() =>
                                  void action(
                                    "shots-manage",
                                    { op: "move", shotId: s.id, direction: "up" },
                                    "调整分镜顺序",
                                  )
                                }
                              >
                                <ArrowUp />
                              </button>
                              <button
                                className="icon-button"
                                aria-label="下移镜头"
                                disabled={
                                  blocked || idx === project.shots.length - 1
                                }
                                onClick={() =>
                                  void action(
                                    "shots-manage",
                                    {
                                      op: "move",
                                      shotId: s.id,
                                      direction: "down",
                                    },
                                    "调整分镜顺序",
                                  )
                                }
                              >
                                <ArrowDown />
                              </button>
                              <button
                                className="icon-button"
                                aria-label="删除镜头"
                                disabled={blocked}
                                onClick={() =>
                                  void action(
                                    "shots-manage",
                                    { op: "delete", shotId: s.id },
                                    "删除分镜",
                                  )
                                }
                              >
                                <Trash2 />
                              </button>
                            </div>
                          </div>
                        ))}
                        {!project.shots.length && (
                          <p className="quiet-empty">
                            在中间输入剧本，先生成可编辑分镜。
                          </p>
                        )}
                        <div className="divider" />
                        <h3>角色设定</h3>
                        {project.characters.map((c) => (
                          <div className="character" key={c.id}>
                            <strong>{c.name}</strong>
                            <p>{c.appearance}</p>
                          </div>
                        ))}
                        <CharacterForm
                          disabled={blocked}
                          onAdd={(body) =>
                            action("characters", body, "保存角色")
                          }
                        />
                        <div className="divider" />
                        <h3>场景设定</h3>
                        {project.scenes.map((sc) => (
                          <div className="character" key={sc.id}>
                            <strong>{sc.name}</strong>
                            <p>{sc.description}</p>
                          </div>
                        ))}
                        <SceneForm
                          disabled={blocked}
                          onAdd={(body) => action("scenes", body, "保存场景")}
                        />
                      </>
                    )}
                  </aside>
                  <section className="preview-column">
                    {project.mode === "edit" && roughCutOpen && (
                      <div hidden={!!operation}>
                        <RoughCutSettings
                          key={project.id}
                          available={project.clips.some(
                            (clip) =>
                              clip.track === "video" &&
                              clip.audioStatus === "native" &&
                              project.assets.some(
                                (asset) =>
                                  asset.id === clip.assetId &&
                                  asset.kind === "video" &&
                                  asset.status === "ready" &&
                                  asset.hasAudio,
                              ),
                          )}
                          disabled={blocked}
                          detecting={roughCutDetecting}
                          onImport={pickMedia}
                          onPreview={(options) => void prepareRoughCut(options)}
                        />
                      </div>
                    )}
                    {operation && inlineReview && !executionActive && (
                      <OperationCanvasReview
                        detailsHost={canvasDetailsHost}
                        preview={operation}
                        busy={operationBusy}
                        error={operationError}
                        invalid={operationInvalid}
                        updatingRoughCut={roughCutUpdate?.status === "pending"}
                        onRoughCutSelection={selectRoughCut}
                        onRetryRoughCut={
                          roughCutUpdate?.status === "retry"
                            ? () =>
                                void selectRoughCut(roughCutUpdate.excludedIds)
                            : undefined
                        }
                        options={stepApproval}
                        localResult={auditioningResult}
                        onLocalResult={(result) => {
                          if (operation.action === "fit-music") {
                            auditionMusicFit(operation, result);
                            return;
                          }
                          const title =
                            operation.action === "opening-title"
                              ? openingTitlePreviewCue(operation)
                              : undefined;
                          showLocalResult(
                            result,
                            title?.style?.animation
                              ? Math.min(CUE_FADE_IN_MS, title.durationMs / 2)
                              : 0,
                          );
                        }}
                        onReplayOpening={() => {
                          showLocalResult(true);
                          resumePreviewAudio();
                          setPlaying(true);
                        }}
                        onOptions={setStepApproval}
                        onCancel={() => void finishOperation(false)}
                        onConfirm={() => void finishOperation(true)}
                        onLocate={(id, at) => {
                          if (localReview) {
                            showLocalResult(false, at, id);
                            return;
                          }
                          setSelected(id);
                          seek(at);
                        }}
                      />
                    )}
                    {project.mode === "generate" &&
                    (!project.shots.length || selected.startsWith("shot_")) ? (
                      <div className="script-workspace">
                        {project.shots.find((s) => s.id === selected) ? (
                          <ShotEditor
                            key={selected}
                            shot={project.shots.find((s) => s.id === selected)!}
                            disabled={blocked}
                            onSave={(body) => action("shot", body, "保存分镜")}
                          />
                        ) : (
                          <>
                            <div className="section-heading">
                              <h2>把故事写下来</h2>
                              <BookOpen size={18} />
                            </div>
                            <p className="muted small">
                              描述场景、人物和对白，AI 会将它整理成分镜。
                            </p>
                            <label className="sr-only" htmlFor="script-body">
                              剧本内容
                            </label>
                            <textarea
                              id="script-body"
                              className="script-input"
                              value={script}
                              onChange={(e) => setScript(e.target.value)}
                              placeholder={
                                "清晨，旧书店。\n林夏推开门，在书架前停下。\n周言抬头，认出了她。\n林夏：这封信，我一直留着。"
                              }
                            />
                            <div className="row wrap">
                              <Button
                                primary
                                disabled={blocked || !script.trim()}
                                onClick={() =>
                                  void action(
                                    "storyboard",
                                    { body: script, useAI: true },
                                    "AI 生成分镜",
                                  )
                                }
                              >
                                <Sparkles />
                                AI 生成分镜
                              </Button>
                              <Button
                                disabled={blocked || !script.trim()}
                                onClick={() =>
                                  void action(
                                    "storyboard",
                                    { body: script, useAI: false },
                                    "按段落拆分",
                                  )
                                }
                              >
                                按段落拆分
                              </Button>
                            </div>
                            <p className="hint">
                              AI
                              分镜需先配置模型；按段落拆分为本地操作，每段一个镜头。
                            </p>
                          </>
                        )}
                      </div>
                    ) : (
                      <>
                        <Player
                          canvasHint={
                            canvasOperation && !executionActive ? (
                              <CanvasOperationHint
                                compact
                                operation={canvasOperation}
                                clips={(monitorProject || project).clips}
                                applied={canvasApplied}
                                count={
                                  executionView?.cursor
                                    ? Math.min(
                                        executionView.cursor +
                                          (canvasApplied ? 0 : 1),
                                        operation?.operations.length || 1,
                                      )
                                    : completedHint?.total || 1
                                }
                                total={
                                  operation?.operations.length ||
                                  completedHint?.total ||
                                  1
                                }
                              />
                            ) : undefined
                          }
                          operation={canvasOperation}
                          operationApplied={canvasApplied}
                          project={monitorProject || project}
                          rate={previewRate}
                          clip={activeClip}
                          asset={activeAsset}
                          videoRef={video}
                          playhead={playhead}
                          duration={durationMs}
                          playing={playing}
                          loop={previewLoop}
                          muted={monitorMuted}
                          volume={monitorVolume}
                          disabled={blocked}
                          canSplit={
                            !!selectedClip &&
                            !selectedClip.locked &&
                            playhead > selectedClip.timelineInMs + 40 &&
                            playhead <
                              selectedClip.timelineInMs +
                                clipDurationMs(selectedClip) -
                                40
                          }
                          onSplit={split}
                          onImport={pickMedia}
                          onSeek={seek}
                          onPlay={() => {
                            resumePreviewAudio();
                            if (playhead >= durationMs - 2) seek(0);
                            setPlaying(!playing);
                          }}
                          onFrame={(direction) => {
                            setPlaying(false);
                            seek(playhead + (direction * 1000) / project.fps);
                          }}
                          onLoop={() => setPreviewLoop(!previewLoop)}
                          onMute={() => setMonitorMuted(!monitorMuted)}
                          onVolume={setMonitorVolume}
                          onRate={setPreviewRate}
                          onError={() =>
                            setNotice(
                              "当前编码无法在播放器直接预览，可先导出为 H.264 MP4。",
                            )
                          }
                          onTick={() => {
                            if (!playing || !video.current || !activeClip)
                              return;
                            const t =
                              activeClip.timelineInMs +
                              video.current.currentTime * 1000 -
                              activeClip.sourceInMs;
                            if (t >= durationMs - 20) finishPlayback();
                            else
                              setPlayhead(
                                Math.min(
                                  t,
                                  activeClip.timelineInMs +
                                    clipDurationMs(activeClip),
                                ),
                              );
                          }}
                          onEnded={() => {
                            const next =
                              activeClip!.timelineInMs +
                              clipDurationMs(activeClip!);
                            if (next < durationMs - 20) seek(next);
                            else finishPlayback();
                          }}
                        />
                        {executionActive && operation && (
                          <OperationExecutionPanel
                            initialView={restoredExecution}
                            detailsHost={canvasDetailsHost}
                            key={operation.id}
                            preview={operation}
                            busy={operationBusy}
                            saveError={operationError}
                            options={stepApproval}
                            onOptions={setStepApproval}
                            onProgress={acceptExecutionProgress}
                            onReplay={replayOperation}
                            onCommit={() => void finishOperation(true, true)}
                            onRevise={
                              operation.action === "scene-split"
                                ? undefined
                                : reviseCanvasPlan
                            }
                            onDiscard={(takeover) =>
                              void discardExecution(takeover)
                            }
                            onLocate={(id, at) => {
                              setSelected(id);
                              seek(at);
                            }}
                          />
                        )}
                        {completedHint && !operation && (
                          <div
                            className="canvas-saved-result"
                            role="status"
                            data-execution-result={
                              completedHint.last.operationId
                            }
                          >
                            <Check size={16} /> {completedHint.total}{" "}
                            步已执行并原子保存，可整批撤销。
                            <button
                              className="button"
                              onClick={() =>
                                replayOperation(completedHint.last)
                              }
                            >
                              重播最后一步
                            </button>
                            <button
                              className="icon-button"
                              aria-label="关闭执行效果标注"
                              onClick={() => setCompletedCanvas(null)}
                            >
                              <X size={15} />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {project.mode === "generate" &&
                      project.shots.length > 0 && (
                        <div className="row wrap workspace-switch">
                          <Button
                            onClick={() =>
                              setSelected(
                                selected.startsWith("shot_")
                                  ? ""
                                  : project.shots[0].id,
                              )
                            }
                          >
                            <BookOpen />
                            {selected.startsWith("shot_")
                              ? "查看成片"
                              : "编辑分镜"}
                          </Button>
                          <Button
                            onClick={() => {
                              setSelected("");
                              setScript(project.script?.body || "");
                            }}
                            disabled={!project.clips.length}
                          >
                            预览时间线
                          </Button>
                        </div>
                      )}
                  </section>
                  <aside
                    className="inspector-panel"
                    aria-label={inlineReview ? "剪辑审阅" : "剪辑面板"}
                  >
                    {inlineReview && operation ? (
                      <div className="review-panel-heading">
                        <h2>
                          {operation.action === "rough-cut"
                            ? "停顿审阅"
                            : operation.action === "opening-title"
                              ? "片头审阅"
                              : operation.action === "scene-split"
                                ? "镜头分割审阅"
                                : "剪辑审阅"}
                        </h2>
                        {(operation.executionAvailable ||
                          (operation.action === "scene-split" &&
                            !operation.readOnly)) && (
                          <span>
                            {executionView
                              ? `${executionView.cursor} / ${executionView.total} 已暂存`
                              : `${operation.operations.length} 项操作`}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div
                        className="panel-tabs"
                        role="group"
                        aria-label="剪辑面板视图"
                      >
                        <button
                          aria-pressed={rightTab === "ai"}
                          onClick={() => setRightTab("ai")}
                        >
                          <Sparkles />
                          AI 助手
                        </button>
                        <button
                          aria-pressed={rightTab === "properties"}
                          onClick={() => setRightTab("properties")}
                        >
                          <SlidersHorizontal />
                          片段属性
                        </button>
                        <button
                          aria-pressed={rightTab === "activity"}
                          onClick={() => setRightTab("activity")}
                        >
                          <History />
                          编辑记录
                        </button>
                      </div>
                    )}
                    {!inlineReview && project && (
                      <AiEngineLogPanel
                        project={project}
                        operation={operation}
                        execution={executionView}
                        completedOperation={completedOperation}
                        assistantProgress={assistantProgress}
                        assistantError={assistantError}
                      />
                    )}
                    {inlineReview && operation && (
                      <div
                        ref={setCanvasDetailsHost}
                        className="canvas-details-host"
                      />
                    )}
                    {rightTab === "activity" && !inlineReview && (
                      <EditActivity
                        key={project.id}
                        project={project}
                        onLocate={(clipId, atMs) => {
                          setPlaying(false);
                          setSelected(clipId);
                          seek(atMs);
                        }}
                      />
                    )}
                    {rightTab === "properties" && !inlineReview ? (
                      <Inspector
                        key={selected + inputEpoch}
                        clip={selectedClip}
                        aspect={project.aspect}
                        asset={project.assets.find(
                          (a) => a.id === selectedClip?.assetId,
                        )}
                        disabled={blocked}
                        onSave={edit}
                      />
                    ) : rightTab === "ai" ? (
                      <div
                        hidden={inlineReview && !!operation}
                        style={
                          inlineReview && operation
                            ? { display: "none" }
                            : undefined
                        }
                        className={
                          "ai-panel" +
                          (chatEnabled && !advancedAssistant
                            ? " conversation-active"
                            : "")
                        }
                      >
                        <div className="section-heading">
                          <h2 className="row">
                            {useAI ? "AI 剪辑" : "手动剪辑"}
                          </h2>
                          {project.mode === "edit" && (
                            <label className="editor-ai-enable">
                              <input
                                type="checkbox"
                                disabled={blocked}
                                checked={useAI}
                                onChange={(e) => setUseAI(e.target.checked)}
                              />
                              启用 AI
                            </label>
                          )}
                        </div>
                        {chatEnabled && boot && (
                          <>
                            <EditorConversation
                              key={project.id}
                              project={project}
                              busy={blocked}
                              status={boot.aiTextTasks.plan}
                              speechStatus={boot.aiSpeechTask}
                              transcriptionEnabled={
                                !!editorTaskCapability.data?.transcription
                              }
                              providers={boot.settings.providers}
                              framesAllowed={
                                providerPermissions(
                                  boot.settings.dataScope,
                                  boot.aiTextTasks.plan.providerId,
                                ).frames
                              }
                              onExecute={executeSavedEditorTask}
                              onStarted={(taskId) => setRequestedEditorTask(taskId)}
                              onBatch={(request) =>
                                action("batch-edit", request, "执行批量指令")
                              }
                              onLocate={(clipId, atMs) => {
                                setSelected(clipId);
                                seek(atMs);
                              }}
                              onSettings={(providerId) => {
                                setSettingsProvider(
                                  providerId || planModel?.providerId,
                                );
                                openEditorTool("settings");
                              }}
                              onImport={pickMedia}
                              advanced={advancedAssistant}
                              onCaptions={() => openEditorTool("captions")}
                              onSeek={(assetId, sourceMs) => {
                                const clip = project.clips.find(
                                  (c) =>
                                    c.track === "video" &&
                                    c.assetId === assetId &&
                                    sourceMs >= c.sourceInMs &&
                                    sourceMs < c.sourceOutMs,
                                );
                                if (clip)
                                  seek(
                                    clip.timelineInMs +
                                      sourceMs -
                                      clip.sourceInMs,
                                  );
                                else
                                  setError(
                                    "该源时间已不在当前时间线中；分析记录仍保留。",
                                  );
                              }}
                            />
                          </>
                        )}
                        {project.mode === "edit" && !chatEnabled && (
                          <div className="manual-edit-help">
                            <Scissors size={24} />
                            <p>
                              选中片段即可分割、裁切或调节声音。修改自动保存，可随时撤销。
                            </p>
                            <button
                              className="button"
                              disabled={blocked}
                              onClick={() => openEditorTool("captions")}
                            >
                              <Captions size={15} /> 校对字幕
                            </button>
                            {!useAI && <p>启用 AI 后可在这里输入剪辑要求。</p>}
                            {useAI && (
                              <p>
                                对话入口尚未就绪，可在下方专业工具中查看已有任务和生成方案。
                              </p>
                            )}
                          </div>
                        )}
                        {project.mode === "edit" && (
                          <button
                            className="assistant-advanced-toggle"
                            aria-expanded={advancedAssistant}
                            onClick={() => setAdvancedAssistant((v) => !v)}
                          >
                            <ChevronDown size={14} />
                            {advancedAssistant
                              ? "收起专业工具"
                              : "专业工具与历史方案"}
                          </button>
                        )}
                        <div
                          hidden={project.mode === "edit" && !advancedAssistant}
                        >
                          {project.mode === "edit" &&
                            editorTaskCapability.data?.enabled && (
                              <EditorPlanningTasks
                                key={project.id}
                                project={project}
                                requestedTaskId={requestedEditorTask}
                                busy={blocked}
                                providers={boot?.settings.providers || []}
                                onWorkingChange={setSavedTaskBusy}
                                onExecute={executeSavedEditorTask}
                                onStarted={(taskId) => setRequestedEditorTask(taskId)}
                                onRestore={(input) => {
                                  setGoal(input.goal);
                                  setDuration(input.durationMs / 1000);
                                  setAiAutoCut(input.autoCut);
                                  setAiSubtitles(input.subtitles);
                                  setAiSourceLanguage(input.language);
                                  setUseAI(true);
                                }}
                              />
                            )}
                          <p className="assistant-intro">
                            勾选功能，生成当前时间线的完整方案。
                          </p>
                          {project.mode === "edit" && useAI && (
                            <fieldset
                              className="editor-ai-options"
                              disabled={blocked}
                            >
                              <legend className="sr-only">AI处理功能</legend>
                              <label className="flex items-start gap-2 text-sm">
                                <input
                                  className="mt-1"
                                  type="checkbox"
                                  checked={aiAutoCut}
                                  onChange={(e) =>
                                    setAiAutoCut(e.target.checked)
                                  }
                                />
                                <span>
                                  <strong className="block">AI 自动剪辑</strong>
                                </span>
                              </label>
                              <label className="flex items-start gap-2 text-sm">
                                <input
                                  className="mt-1"
                                  type="checkbox"
                                  checked={aiSubtitles}
                                  onChange={(e) =>
                                    setAiSubtitles(e.target.checked)
                                  }
                                />
                                <span>
                                  <strong className="block">自动字幕</strong>
                                </span>
                              </label>
                              {aiSubtitles && (
                                <label className="flex items-center justify-between gap-3 text-xs">
                                  原声语言
                                  <select
                                    aria-label="AI剪辑原声语言"
                                    value={aiSourceLanguage}
                                    onChange={(e) =>
                                      setAiSourceLanguage(e.target.value)
                                    }
                                  >
                                    <option value="">自动识别</option>
                                    <option value="zh">中文</option>
                                    <option value="en">英语</option>
                                    <option value="ja">日语</option>
                                    <option value="ko">韩语</option>
                                  </select>
                                </label>
                              )}
                            </fieldset>
                          )}
                          <label className="sr-only" htmlFor="creative-goal">
                            剪辑目标
                          </label>
                          <textarea
                            id="creative-goal"
                            disabled={blocked}
                            className="goal-input"
                            value={goal}
                            onChange={(e) => setGoal(e.target.value)}
                            rows={3}
                          />
                          <div className="prompt-presets">
                            <button
                              disabled={blocked}
                              onClick={() => {
                                setGoal(
                                  "剪成 60 秒预告，突出人物冲突，保留结尾悬念",
                                );
                                setDuration(60);
                              }}
                            >
                              60 秒预告
                            </button>
                            <button
                              disabled={blocked}
                              onClick={() => {
                                setGoal(
                                  "移除静音停顿，保留完整对白，让节奏更紧凑",
                                );
                              }}
                            >
                              精简停顿
                            </button>
                            <button
                              disabled={blocked}
                              onClick={() => {
                                setGoal("保留所有关键对白，整理成 90 秒视频");
                                setDuration(90);
                              }}
                            >
                              对白精剪
                            </button>
                          </div>
                          <div className="goal-options">
                            <label>
                              目标时长{" "}
                              <span>
                                <input
                                  aria-label="目标时长秒数"
                                  disabled={blocked}
                                  type="number"
                                  min={1}
                                  max={3600}
                                  value={duration}
                                  onChange={(e) =>
                                    setDuration(Number(e.target.value))
                                  }
                                />{" "}
                                秒
                              </span>
                            </label>
                          </div>
                          {project.mode === "edit" && useAI && (
                            <div className="ai-model-status" role="status">
                              {aiAutoCut && planModel && (
                                <p>
                                  {planModel.ready
                                    ? "剪辑 · " +
                                      planModel.providerName +
                                      " · " +
                                      planModel.model
                                    : "剪辑 · " + planModel.message}
                                </p>
                              )}
                              {aiSubtitles && (
                                <p>
                                  {boot?.aiSpeechTask?.ready
                                    ? "字幕 · " +
                                      boot.aiSpeechTask.providerName +
                                      " · " +
                                      boot.aiSpeechTask.model
                                    : "字幕 · " +
                                      (boot?.aiSpeechTask?.message ||
                                        "请配置语音识别服务")}
                                </p>
                              )}
                              <div className="row wrap">
                                <Button
                                  disabled={blocked}
                                  onClick={() => {
                                    setSettingsProvider(
                                      aiSubtitles && !boot?.aiSpeechTask?.ready
                                        ? boot?.aiSpeechTask?.providerId
                                        : planModel?.providerId,
                                    );
                                    openEditorTool("settings");
                                  }}
                                >
                                  AI 服务设置
                                </Button>
                                {!planModel?.ready && (
                                  <Button
                                    disabled={blocked}
                                    onClick={() => setUseAI(false)}
                                  >
                                    使用本地规则
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                          <p className="hint">
                            {project.mode === "generate"
                              ? "确认分镜、模型与预算后，连续生成视频。"
                              : useAI
                                ? "使用当前时间线的素材。授权服务处理后直接保存剪辑结果。未启用字幕时依据已有字幕与素材信息。"
                                : "本地规则按时长与静音粗剪，不理解剧情。"}
                          </p>
                          {useAI &&
                            project.mode === "edit" &&
                            plan &&
                            !assistantProposal && (
                              <details className="assistant-report">
                                <summary>
                                  上次已保存方案 · {plan.steps.length} 步
                                </summary>
                                <p>{plan.summary}</p>
                                {plan.quality && (
                                  <div className="plan-quality-summary" aria-label="方案质量报告">
                                    <strong>质量与证据</strong>
                                    <p className={plan.quality.canConfirm ? "" : "warning"}>
                                      {plan.quality.summary}
                                    </p>
                                    <ul>
                                      {plan.quality.issues.map((item) => (
                                        <li key={item.id} className={item.severity}>
                                          <span>{item.title}</span>
                                          <div className="plan-quality-copy">
                                            <small>{item.message}</small>
                                            <small className="plan-quality-suggestion">{item.suggestion}</small>
                                          </div>
                                          {(item.clipId || item.timeRange) && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                if (item.clipId) setSelected(item.clipId);
                                                if (item.timeRange) seek(item.timeRange.inMs);
                                              }}
                                            >
                                              定位
                                            </button>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {plan.conflict && (
                                  <p className="warning">
                                    {plan.conflict.message}
                                  </p>
                                )}
                                <ol>
                                  {plan.steps.map((step) => (
                                    <li key={step.id}>
                                      <strong>{step.action}</strong>
                                      <p>{step.timeLabel}</p>
                                      <p>{step.purpose}</p>
                                      <p>{step.impact}</p>
                                      {step.evidenceSummary && (
                                        <p className="plan-step-evidence">
                                          证据 · {step.evidenceSummary}
                                        </p>
                                      )}
                                      {step.error && (
                                        <p className="warning">{step.error}</p>
                                      )}
                                    </li>
                                  ))}
                                </ol>
                              </details>
                            )}
                          {(!useAI || project.mode !== "edit") && (
                            <>
                              {plan && (
                                <div className="plan-summary">
                                  <strong>已保存方案</strong>
                                  <p>{plan.summary}</p>
                                  {plan.quality && (
                                    <div className="plan-quality-summary" aria-label="方案质量报告">
                                      <strong>质量与证据</strong>
                                      <p className={plan.quality.canConfirm ? "" : "warning"}>
                                        {plan.quality.summary}
                                      </p>
                                      <ul>
                                        {plan.quality.issues.map((item) => (
                                          <li key={item.id} className={item.severity}>
                                            <span>{item.title}</span>
                                            <div className="plan-quality-copy">
                                              <small>{item.message}</small>
                                              <small className="plan-quality-suggestion">{item.suggestion}</small>
                                            </div>
                                            {(item.clipId || item.timeRange) && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  if (item.clipId) setSelected(item.clipId);
                                                  if (item.timeRange) seek(item.timeRange.inMs);
                                                }}
                                              >
                                                定位
                                              </button>
                                            )}
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}
                                  {plan.invalidated && (
                                    <p className="warning">
                                      工程已修改，请重新生成方案。
                                    </p>
                                  )}
                                  {plan.conflict && (
                                    <p className="warning">
                                      {plan.conflict.message}
                                    </p>
                                  )}
                                </div>
                              )}
                              <div className="next-heading">
                                <h3>接下来三步</h3>
                                <span className="muted small">
                                  {plan
                                    ? plan.steps.filter(
                                        (s) => s.status === "done",
                                      ).length +
                                      "/" +
                                      plan.steps.length
                                    : "等待方案"}
                                </span>
                              </div>
                              <ol className="steps">
                                {(
                                  plan?.steps
                                    .filter(
                                      (s) =>
                                        !["done", "skipped"].includes(s.status),
                                    )
                                    .slice(0, 3) || []
                                ).map((s) => (
                                  <li
                                    key={s.id}
                                    className={
                                      s.status === "running"
                                        ? "current"
                                        : s.status === "failed"
                                          ? "failed"
                                          : ""
                                    }
                                  >
                                    <span className="step-number">
                                      {s.status === "running" ? (
                                        <Loader2 className="spin" />
                                      ) : (
                                        s.index
                                      )}
                                    </span>
                                    <div>
                                      <strong>{s.action}</strong>
                                      <span className="small muted">
                                        {s.timeLabel}
                                      </span>
                                      <p>{s.purpose}</p>
                                      {s.evidenceSummary && (
                                        <p className="plan-step-evidence">
                                          证据 · {s.evidenceSummary}
                                        </p>
                                      )}
                                      {s.error && (
                                        <p className="warning">{s.error}</p>
                                      )}
                                    </div>
                                  </li>
                                ))}
                              </ol>
                              {!plan && (
                                <div className="plan-empty">
                                  <div className="step-ghost-stack">
                                    <span>1</span>
                                    <span>2</span>
                                    <span>3</span>
                                  </div>
                                  <strong>每一步，都心中有数</strong>
                                  <p>
                                    操作位置、剪辑目的、影响范围
                                    <br />
                                    执行前先看到，随时可暂停。
                                  </p>
                                </div>
                              )}
                              {project.execution.lastError && (
                                <p className="warning">
                                  {project.execution.lastError}
                                </p>
                              )}
                              <div className="ai-bottom">
                                {remoteBusy ? (
                                  <Button
                                    className="full"
                                    onClick={() =>
                                      void action("pause", {}, "暂停执行")
                                    }
                                  >
                                    <Pause />
                                    暂停并接管
                                  </Button>
                                ) : (
                                  <Button
                                    className="full"
                                    primary
                                    disabled={
                                      blocked ||
                                      !plan ||
                                      plan.invalidated ||
                                      !!plan.conflict ||
                                      (!!plan.quality && !plan.quality.canConfirm) ||
                                      project.execution.phase === "completed"
                                    }
                                    onClick={() =>
                                      void action("start", {}, "启动执行")
                                    }
                                  >
                                    <Play />
                                    {plan?.quality && !plan.quality.canConfirm
                                      ? "修复质量错误后执行"
                                      : plan?.approved
                                      ? "继续未完成步骤"
                                      : "确认方案并执行"}
                                  </Button>
                                )}
                                <p className="hint">
                                  执行前先展示操作预告，完成后记录真实结果。
                                </p>
                              </div>
                            </>
                          )}
                          {useAI && project.mode === "edit" && (
                            <p className="mt-4 text-xs leading-5 text-[var(--muted)]">
                              {editorTaskCapability.data?.enabled && (
                                <span className="block">
                                  自动剪辑方案会保存为任务，可暂停和重开；勾选自动字幕时使用当前整体预览流程。
                                </span>
                              )}
                              确认后可直接播放、手动修改或导出成片。
                              <button
                                className="ml-1 underline underline-offset-4"
                                onClick={() => openEditorTool("captions")}
                              >
                                校对与翻译字幕
                              </button>
                            </p>
                          )}
                          {useAI && project.mode === "edit" && (
                            <section
                              className="assistant-run"
                              aria-label="AI 处理进度"
                              aria-live="polite"
                            >
                              {!!assistantProgress.length && (
                                <ol>
                                  {assistantProgress.map((item, index) => (
                                    <li key={index}>
                                      <strong>{item.detail}</strong>
                                      {item.model && (
                                        <span>
                                          {item.provider} · {item.model}
                                        </span>
                                      )}
                                    </li>
                                  ))}
                                </ol>
                              )}

                              {assistantError && (
                                <p className="warning" role="alert">
                                  {assistantError}
                                </p>
                              )}
                              {assistantError && (
                                <p className="muted small">
                                  已保留目标和功能选择。调整后点击生成可手动重试。
                                </p>
                              )}
                            </section>
                          )}
                          {(assistantProposal?.assistantReport ||
                            project.history
                              .slice()
                              .reverse()
                              .find((h) => h.assistantReport)
                              ?.assistantReport) && (
                            <div>
                              {!assistantProposal && (
                                <p className="hint">
                                  上次已确认的方案记录；后续编辑以当前时间线为准。
                                </p>
                              )}
                              <AssistantReportView
                                compact
                                report={
                                  (assistantProposal?.assistantReport ||
                                    project.history
                                      .slice()
                                      .reverse()
                                      .find((h) => h.assistantReport)
                                      ?.assistantReport)!
                                }
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    ) : null}
                    {!executionActive &&
                      !inlineReview &&
                      rightTab === "ai" &&
                      (project.mode !== "edit" || advancedAssistant) && (
                        <div className="assistant-primary-action">
                          {project.mode === "edit" && !project.clips.length && (
                            <p className="assistant-action-hint">
                              尚无时间线素材。点击开始可直接导入。
                            </p>
                          )}
                          {project.mode === "edit" &&
                            useAI &&
                            project.clips.length > 0 &&
                            ((aiAutoCut && !planModel?.ready) ||
                              (aiSubtitles && !boot?.aiSpeechTask?.ready)) && (
                              <p className="assistant-action-hint">
                                所选任务还需配置模型或授权。点击开始可打开 App
                                的 AI 设置。
                              </p>
                            )}
                          {assistantControls}
                          {assistantAbort.current && busy && !operation && (
                            <Button
                              onClick={() => assistantAbort.current?.abort()}
                            >
                              停止准备
                            </Button>
                          )}
                        </div>
                      )}
                  </aside>
                </div>
                <Timeline
                  operation={canvasOperation}
                  operationApplied={canvasApplied}
                  completedOperation={motionReceipt}
                  replayVersion={replayVersion}
                  upcomingOperations={upcomingCanvasOperations}
                  project={monitorProject || project}
                  temporary={executionActive || !!localResult}
                  playhead={playhead}
                  selected={selected}
                  tool={tool}
                  disabled={blocked}
                  onTool={setTool}
                  onSeek={seek}
                  onSelect={selectClip}
                  onEdit={edit}
                  onAction={action}
                  onImport={pickMedia}
                  onCaptions={() => openEditorTool("captions")}
                  onAddCueAtPlayhead={() => setShowQuickCue(true)}
                />
                {upcomingCanvasOperations.map((step) => (
                  <OperationConnector
                    key={step.operationId}
                    root={editorRoot}
                    operationId={step.operationId}
                    applied={false}
                    secondary
                  />
                ))}
                {operationKey && (
                  <OperationConnector
                    key={`${operationKey}:${canvasApplied}:${replayVersion}`}
                    root={editorRoot}
                    operationId={operationKey}
                    applied={canvasApplied}
                  />
                )}
              </>
            ))}
          {page !== "editor" && (
            <WorkbenchToolBoundary key={page}>
              {toolContent}
            </WorkbenchToolBoundary>
          )}
        </main>
      </div>
      <footer className="statusbar">
        <span className={"status-dot " + (busy ? "working" : "")} />
        <span role="status">
          {busy === sceneDetectionLabel && operation?.action === "scene-split"
            ? "镜头分割审阅中"
            : busy || (boot ? "本地服务已连接" : "正在连接本地服务")}
        </span>
        <span className="status-spacer" />
      </footer>
      {error && (
        <div className="toast error-toast" role="alert">
          <AlertCircle />
          <span>{error}</span>
          {/登录|会话/.test(error) && <a href="/">重新登录</a>}
          <button aria-label="关闭错误" onClick={() => setError("")}>
            <X />
          </button>
        </div>
      )}
      {notice && (
        <div className="toast" role="status">
          <CircleHelp />
          <span>{notice}</span>
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            <X />
          </button>
        </div>
      )}
      <input
        ref={edlInput}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => void restoreEdlFile(e)}
        aria-label="恢复 EDL 文件"
      />
      {operation && !executionActive && !inlineReview && (
        <OperationPreviewDialog
          preview={operation}
          busy={operationBusy}
          error={operationError}
          invalid={operationInvalid}
          onCancel={() => void finishOperation(false)}
          onLocate={(clipId, atMs) => {
            setSelected(clipId);
            seek(atMs);
          }}
          onConfirm={() => void finishOperation(true)}
        />
      )}
      {showExport && project && (
        <ExportDialog
          project={project}
          durationMs={durationMs}
          blocked={blocked}
          onClose={() => setShowExport(false)}
          onExport={async (subtitleMode) => {
            const result = await action("export", { subtitleMode }, "准备导出");
            if (result) {
              setShowExport(false);
              openEditorTool("tasks");
            }
          }}
        />
      )}
      {showQuickCue && project && (
        <Modal
          title="在当前播放头添加字幕"
          onClose={() => setShowQuickCue(false)}
        >
          <p className="modal-description">
            位置：<span className="mono">{shortTime(playhead)}</span>
          </p>
          <form
            className="quick-cue-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!quickCueText.trim()) return;
              void action(
                "add-cue",
                {
                  text: quickCueText.trim(),
                  startMs: Math.round(playhead),
                  durationMs: Math.max(300, Math.round(quickCueDur * 1000)),
                },
                "添加字幕",
              ).then((r) => {
                if (r) {
                  setShowQuickCue(false);
                  setQuickCueText("");
                }
              });
            }}
          >
            <label>
              台词内容
              <input
                autoFocus
                value={quickCueText}
                onChange={(e) => setQuickCueText(e.target.value)}
                placeholder="输入这句对白..."
              />
            </label>
            <label>
              显示时长 / 秒
              <input
                type="number"
                min={0.3}
                max={30}
                step={0.1}
                value={quickCueDur}
                onChange={(e) => setQuickCueDur(Number(e.target.value))}
              />
            </label>
            <div className="modal-actions">
              <Button onClick={() => setShowQuickCue(false)}>取消</Button>
              <Button primary type="submit" disabled={blocked || !quickCueText.trim()}>
                <Check />
                添加到时间线
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {showHelp && (
        <Modal title="快速上手" onClose={() => setShowHelp(false)}>
          <p className="modal-description">三个步骤，把灵感变成作品。</p>
          <div className="quickstart">
            <div>
              <span>01</span>
              <div>
                <h3>准备你的故事</h3>
                <p>导入视频、图片和音乐，或切换「剧本生成」编辑分镜。</p>
              </div>
            </div>
            <div>
              <span>02</span>
              <div>
                <h3>剪出想要的节奏</h3>
                <p>选中时间线片段即可调节属性，也可以让 AI 先生成方案。</p>
              </div>
            </div>
            <div>
              <span>03</span>
              <div>
                <h3>预览，然后分享</h3>
                <p>校对字幕，检查画面和声音，导出 MP4 与 SRT。</p>
              </div>
            </div>
          </div>
          <h3 className="shortcut-heading">
            <Keyboard />
            常用快捷键
          </h3>
          <div className="shortcut-grid">
            {[
              ["空格", "播放 / 暂停"],
              ["V / C", "选择 / 剃刀切分工具"],
              ["S", "在播放头处分割片段"],
              ["Q / W", "裁去左 / 右至播放头"],
              ["← / →", "上一帧 / 下一帧"],
              ["Delete", "波纹删除片段"],
              ["⌘ / Ctrl Z", "撤销"],
              ["⌘ / Ctrl ⇧ Z", "重做"],
            ].map(([key, label]) => (
              <div key={key}>
                <span>{label}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
          </div>
          <p className="hint">
            本地剪辑无需配置 AI；在线规划、翻译和视频生成需要先到「AI
            设置」选择服务。
          </p>
          <Button primary className="full" onClick={() => setShowHelp(false)}>
            开始创作
          </Button>
        </Modal>
      )}
      {monitorProject?.clips
        .filter(
          (c) =>
            c.track === "audio" ||
            c.audioStatus === "imported" ||
            (c.track === "video" &&
              c.audioStatus === "native" &&
              c.id !== activeClip?.id),
        )
        .map((c) => (
          <TimelineAudio
            key={c.id}
            clipId={c.id}
            elements={audioRefs.current}
            mixer={audioMixer}
            src={mediaUrl(
              monitorProject.id,
              c.audioStatus === "imported" && c.importedAudioAssetId
                ? c.importedAudioAssetId
                : c.assetId,
            )}
          />
        ))}
    </div>
  );
}

function TimelineAudio({
  clipId,
  src,
  elements,
  mixer,
}: {
  clipId: string;
  src: string;
  elements: Map<string, HTMLAudioElement>;
  mixer: React.MutableRefObject<PreviewAudioMixer | undefined>;
}) {
  const element = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const media = element.current!;
    elements.set(clipId, media);
    return () => {
      mixer.current?.detach(media);
      elements.delete(clipId);
    };
  }, [clipId, elements, mixer]);
  return <audio ref={element} src={src} preload="metadata" />;
}

function CharacterForm({
  onAdd,
  disabled,
}: {
  onAdd: (body: unknown) => Promise<unknown>;
  disabled: boolean;
}) {
  const [show, setShow] = useState(false);
  const [name, setName] = useState("");
  const [appearance, setAppearance] = useState("");
  return (
    <div className="character-form">
      {show ? (
        <>
          <input
            aria-label="角色名称"
            placeholder="角色名"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            aria-label="角色外观"
            placeholder="外观、年龄、服装等固定特征"
            value={appearance}
            onChange={(e) => setAppearance(e.target.value)}
          />
          <Button
            disabled={disabled || !name.trim()}
            onClick={() =>
              void onAdd({ name, appearance, costume: "" }).then((result) => {
                if (result) {
                  setName("");
                  setAppearance("");
                  setShow(false);
                }
              })
            }
          >
            <Check />
            添加角色
          </Button>
        </>
      ) : (
        <Button
          className="full"
          disabled={disabled}
          onClick={() => setShow(true)}
        >
          <Plus />
          添加角色
        </Button>
      )}
    </div>
  );
}
function SceneForm({
  onAdd,
  disabled,
}: {
  onAdd: (body: unknown) => Promise<unknown>;
  disabled: boolean;
}) {
  const [show, setShow] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  return (
    <div className="character-form">
      {show ? (
        <>
          <input
            aria-label="场景名称"
            placeholder="场景名（如：雨夜旧书店）"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            aria-label="场景描述"
            placeholder="光影、环境氛围、布景细节"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Button
            disabled={disabled || !name.trim()}
            onClick={() =>
              void onAdd({ name, description }).then((result) => {
                if (result) {
                  setName("");
                  setDescription("");
                  setShow(false);
                }
              })
            }
          >
            <Check />
            添加场景
          </Button>
        </>
      ) : (
        <Button
          className="full"
          disabled={disabled}
          onClick={() => setShow(true)}
        >
          <Plus />
          添加场景
        </Button>
      )}
    </div>
  );
}
function ShotEditor({
  shot,
  disabled,
  onSave,
}: {
  shot: Shot;
  disabled: boolean;
  onSave: (body: unknown) => unknown;
}) {
  const [action, setAction] = useState(shot.action);
  const [dialogue, setDialogue] = useState(shot.dialogue);
  const [seconds, setSeconds] = useState(shot.targetDurationMs / 1000);
  return (
    <div className="shot-editor">
      <h2>镜头 {shot.order}</h2>
      <p className="muted">
        {shot.shotSize} · {shot.cameraMove}
      </p>
      <label>
        画面与动作
        <textarea
          rows={6}
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
      </label>
      <label>
        原语台词
        <textarea
          rows={3}
          value={dialogue}
          onChange={(e) => setDialogue(e.target.value)}
        />
      </label>
      <label>
        镜头时长 / 秒
        <input
          type="number"
          min={2}
          max={20}
          value={seconds}
          onChange={(e) => setSeconds(+e.target.value)}
        />
      </label>
      <Button
        primary
        disabled={disabled || !action.trim()}
        onClick={() => onSave({ id: shot.id, action, dialogue, seconds })}
      >
        <Check />
        保存分镜
      </Button>
      <p className="hint">
        实际生成能力与时长取决于配置的模型。这里的台词会创建字幕，不代表已生成配音。
      </p>
    </div>
  );
}
type ProjectAction = (
  route: string,
  body?: unknown,
  label?: string,
) => Promise<unknown>;
function OpeningTitleForm({
  project,
  busy,
  onAction,
}: {
  project: Project;
  busy: boolean;
  onAction: ProjectAction;
}) {
  const first = project.clips.find(
    (clip) =>
      clip.track === "video" && !clip.videoLayer && clip.timelineInMs === 0,
  );
  const limit = first ? Math.min(8000, Math.floor(clipDurationMs(first))) : 0;
  const title =
    first &&
    project.cues.find(
      (cue) =>
        cue.clipId === first.id &&
        cue.offsetInClipMs === 0 &&
        cue.absoluteInMs === undefined &&
        cue.style?.position === "top" && cue.style.animation !== "tech-flow",
    );
  const titleId = title?.id;
  const titleText = title?.text || "";
  const titleSeconds = title
    ? String(title.durationMs / 1000)
    : String(Math.min(2, Math.max(1, limit / 1000)));
  const savedAnimation = title?.style?.animation;
  const titleAnimation = !title
    ? "fade-in"
    : savedAnimation === "tech-flow"
      ? undefined
      : savedAnimation;
  const [text, setText] = useState(titleText);
  const [seconds, setSeconds] = useState(titleSeconds);
  const [animation, setAnimation] = useState<"fade-in" | "tech-line" | undefined>(
    titleAnimation,
  );
  useEffect(() => {
    setText(titleText);
    setSeconds(titleSeconds);
    setAnimation(titleAnimation);
  }, [titleId, titleText, titleSeconds, titleAnimation]);
  const minimumTitleMs = animation === "tech-line" ? 100 : 1000;
  const durationMs = Math.round(Number(seconds) * 1000);
  const count = Array.from(text.trim()).length;
  const canPreview =
    !busy &&
    count >= 1 &&
    count <= 60 &&
    durationMs >= minimumTitleMs &&
    durationMs <= limit &&
    (!title ||
      text.trim() !== titleText ||
      durationMs !== title.durationMs ||
      animation !== titleAnimation);
  return (
    <details className="caption-extra-options tool-disclosure">
      <summary>片头标题</summary>
      <form
        className="opening-title-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canPreview) return;
          void onAction(
            "opening-title",
            { text: text.trim(), durationMs, animation, cueId: titleId },
            titleId ? "准备更新片头标题" : "准备片头标题",
          );
        }}
      >
        <p className="muted small">
          {limit < 100
            ? "请在时间线起点放置主画面。"
            : animation === "tech-line"
              ? "科技线条与标题会写入成片。"
              : "从画面顶部显示。导出时选择烧录字幕，将标题写入视频。"}
        </p>
        <label>
          标题
          <input
            type="text"
            placeholder="输入片头标题"
            value={text}
            disabled={busy}
            aria-invalid={count > 60 || undefined}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        {count > 60 && (
          <p className="warning" role="alert">
            标题最多 60 个字符。
          </p>
        )}
        <div className="opening-title-controls">
          <label>
            动效
            <select
              value={animation || "static"}
              disabled={busy || limit < 100}
              onChange={(event) => {
                const value = event.target.value;
                setAnimation(value === "fade-in" || value === "tech-line" ? value : undefined);
              }}
            >
              <option value="fade-in">淡入 · 0.3 秒</option>
              <option value="tech-line">科技线条</option>
              <option value="static">静态</option>
            </select>
          </label>
          <label>
            显示秒数
            <input
              type="number"
              min={minimumTitleMs / 1000}
              max={Math.max(minimumTitleMs, limit) / 1000}
              step="any"
              value={seconds}
              disabled={busy || limit < minimumTitleMs}
              onChange={(event) => setSeconds(event.target.value)}
            />
          </label>
        </div>
        <button
          type="submit"
          className="button opening-title-preview"
          disabled={!canPreview}
        >
          <Play size={14} />
          预览片头标题
        </button>
      </form>
    </details>
  );
}

function CaptionsPage({
  project,
  busy,
  onAction,
  importSrt,
  embedded = false,
  onSeek,
  playhead = 0,
}: {
  embedded?: boolean;
  onSeek?: (atMs: number) => void;
  playhead?: number;
  project: Project | null;
  busy: boolean;
  onAction: ProjectAction;
  importSrt: () => void;
}) {
  const [language, setLanguage] = useState("en");
  const [draft, setDraft] = useState("");
  const [start, setStart] = useState(0);
  const [speechAssetId, setSpeechAssetId] = useState("");
  const [speechLanguage, setSpeechLanguage] = useState("");
  const [followPlayback, setFollowPlayback] = useState(true);
  const captionsRoot = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const speechAssets =
    project?.assets.filter(
      (a) =>
        a.hasAudio &&
        a.status === "ready" &&
        project.clips.some((c) => c.assetId === a.id),
    ) || [];
  const speechAsset =
    speechAssets.find((a) => a.id === speechAssetId) || speechAssets[0];
  const timedSources = useMemo(
    () =>
      (project?.cues || [])
        .filter((c) => c.role === "source" && c.style?.animation !== "tech-flow")
        .map((cue) => ({ cue, range: cueRange(cue, project?.clips || []) }))
        .sort((a, b) => (a.range?.inMs || 0) - (b.range?.inMs || 0)),
    [project?.cues, project?.clips],
  );
  const activeCueId = timedSources.find(
    ({ range }) => range && playhead >= range.inMs && playhead < range.outMs,
  )?.cue.id;
  useEffect(() => {
    if (!embedded || !followPlayback || !activeCueId) return;
    const root = captionsRoot.current;
    const row = activeRow.current;
    const scroller = root?.closest<HTMLElement>(".workspace-tool-content");
    if (!root || !row || !scroller) return;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      root.contains(focused) &&
      (focused.matches("input, textarea, select") || focused.isContentEditable)
    )
      return;
    const bounds = scroller.getBoundingClientRect();
    const target = row.getBoundingClientRect();
    const toolbarHeight =
      root.querySelector(".caption-follow-toolbar")?.getBoundingClientRect()
        .height || 0;
    const visibleTop = bounds.top + toolbarHeight + 8;
    if (
      target.top < visibleTop ||
      target.height > bounds.bottom - 12 - visibleTop
    )
      scroller.scrollTop += target.top - visibleTop;
    else if (target.bottom > bounds.bottom - 12)
      scroller.scrollTop += target.bottom - bounds.bottom + 12;
  }, [activeCueId, embedded, followPlayback]);
  const speechControls = (
    <section className="tool-form-section">
      {!embedded && <h2>从声音生成字幕</h2>}
      <p className="tool-hint">
        使用 AI 设置中已授权的语音识别模型。识别成功后自动加入字幕轨。
      </p>
      <div className="tool-field-grid">
        <label>
          音频来源
          <select
            aria-label="转写素材"
            disabled={busy || !speechAssets.length}
            value={speechAsset?.id || ""}
            onChange={(e) => setSpeechAssetId(e.target.value)}
          >
            {!speechAssets.length && (
              <option value="">先导入带音轨的素材</option>
            )}
            {speechAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          原声语言
          <select
            aria-label="转写原声语言"
            value={speechLanguage}
            disabled={busy}
            onChange={(e) => setSpeechLanguage(e.target.value)}
          >
            <option value="">自动识别</option>
            <option value="zh">中文</option>
            <option value="en">英语</option>
            <option value="ja">日语</option>
            <option value="ko">韩语</option>
            <option value="es">西班牙语</option>
            <option value="fr">法语</option>
          </select>
        </label>
      </div>
      <div className="tool-action-bar">
        <Button
          primary
          disabled={busy || !speechAsset}
          onClick={() =>
            speechAsset &&
            void onAction(
              "transcribe",
              { assetId: speechAsset.id, language: speechLanguage },
              "正在转写音频，完成后预览字幕",
            )
          }
        >
          <Sparkles />
          生成字幕并预览
        </Button>
      </div>
      <p className="tool-hint">
        已有字幕会保留。失败会停止并说明原因，由你选择重试或在设置中更换模型；重试会复用已完成分段。
      </p>
    </section>
  );
  const translateControls = (
    <section className="tool-form-section">
      <div className="tool-action-bar">
        <label className="tool-inline-field">
          目标语言
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="en">英语</option>
            <option value="zh">中文</option>
            <option value="ja">日语</option>
            <option value="ko">韩语</option>
            <option value="es">西班牙语</option>
            <option value="fr">法语</option>
          </select>
        </label>
        <Button
          primary
          disabled={busy || !timedSources.length}
          onClick={() => void onAction("translate", { language }, "翻译字幕")}
        >
          <Sparkles />
          翻译未校对字幕
        </Button>
      </div>
      <p className="tool-hint">
        需要配置在线翻译模型，已人工校对的译文会保留。
      </p>
    </section>
  );
  return (
    <div
      ref={captionsRoot}
      className={
        "content-page studio-tool studio-caption-tool" +
        (embedded ? " embedded-captions" : "")
      }
    >
      {!embedded && <h1 className="tool-page-title">字幕与翻译</h1>}
      {project && (
        <div className="tool-action-bar">
          <Button disabled={busy} onClick={importSrt}>
            <Upload />
            导入 SRT / VTT
          </Button>
          <a
            className="button"
            href={"/api/projects/" + project.id + "/srt"}
            download
          >
            <Download />
            导出 SRT
          </a>
        </div>
      )}
      {project && (
        <div className="tool-disclosures">
          {embedded && (
            <OpeningTitleForm
              key={"title:" + project.id}
              project={project}
              busy={busy}
              onAction={onAction}
            />
          )}
          {embedded ? (
            <details className="tool-disclosure embedded-speech-options">
              <summary>从声音生成字幕</summary>
              {speechControls}
            </details>
          ) : (
            speechControls
          )}
          <TechFlowEditor
            project={project}
            busy={busy}
            onAction={onAction}
            onSeek={onSeek}
          />
          <CaptionStyleEditor
            key={"style:" + project.id}
            project={project}
            busy={busy}
            onApply={(style) =>
              onAction("caption-style", { style }, "统一字幕样式")
            }
          />
          <details className="tool-disclosure">
            <summary>字幕翻译</summary>
            {translateControls}
          </details>
        </div>
      )}
      {embedded && timedSources.length > 0 && (
        <div className="caption-follow-toolbar">
          <span className="muted small">
            {activeCueId
              ? `当前第 ${timedSources.findIndex(({ cue }) => cue.id === activeCueId) + 1} / ${timedSources.length} 句`
              : `${timedSources.length} 句字幕`}
          </span>
          <button
            className="button subtle"
            aria-pressed={followPlayback}
            onClick={() => setFollowPlayback(!followPlayback)}
          >
            <MonitorPlay size={15} />
            跟随播放
          </button>
        </div>
      )}
      {timedSources.length ? (
        <div className="caption-table">
          <div className="caption-header">
            <span>时间</span>
            <span>原文</span>
            <span>译文</span>
          </div>
          {timedSources.map(({ cue: c, range: r }) => {
            const translated = project!.cues.find(
              (x) =>
                x.groupId === c.groupId &&
                x.language === language &&
                x.role === "translation",
            );
            return (
              <div
                className="caption-row"
                key={c.id}
                ref={activeCueId === c.id ? activeRow : undefined}
                aria-current={
                  embedded && activeCueId === c.id ? "true" : undefined
                }
              >
                <time className="mono small">
                  {onSeek && r && (
                    <button
                      className="caption-seek"
                      onClick={() => onSeek(r.inMs)}
                    >
                      定位画面
                    </button>
                  )}
                  {r ? (
                    <>
                      {shortTime(r.inMs)}
                      <br />
                      <span className="muted">{shortTime(r.outMs)}</span>
                    </>
                  ) : (
                    <span className="muted">未定位</span>
                  )}
                </time>
                <div>
                  {embedded && (
                    <span className="caption-field-label">原文</span>
                  )}
                  <textarea
                    aria-label="字幕原文"
                    key={c.id + c.text}
                    defaultValue={c.text}
                    disabled={busy}
                    onBlur={(e) => {
                      if (e.target.value !== c.text) {
                        const el = e.currentTarget;
                        void onAction("edit", {
                          commands: [
                            {
                              type: "updateCue",
                              cueId: c.id,
                              text: e.target.value,
                              manualProof: true,
                            },
                          ],
                          label: "校对原文",
                        }).then((result) => {
                          if (!result) el.value = c.text;
                        });
                      }
                    }}
                  />
                  <span className="proof-label">
                    {c.manualProof ? "已人工校对" : "待校对"}
                  </span>
                </div>
                <div>
                  {translated ? (
                    <>
                      {embedded && (
                        <span className="caption-field-label">译文</span>
                      )}
                      <textarea
                        aria-label="字幕译文"
                        key={translated.id + translated.text}
                        defaultValue={translated.text}
                        disabled={busy}
                        onBlur={(e) => {
                          if (e.target.value !== translated.text) {
                            const el = e.currentTarget;
                            void onAction("edit", {
                              commands: [
                                {
                                  type: "updateCue",
                                  cueId: translated.id,
                                  text: e.target.value,
                                  manualProof: true,
                                },
                              ],
                              label: "校对译文",
                            }).then((result) => {
                              if (!result) el.value = translated.text;
                            });
                          }
                        }}
                      />
                      <span
                        className={
                          translated.stale ? "warning small" : "proof-label"
                        }
                      >
                        {translated.stale
                          ? "原文已修改，译文待更新"
                          : translated.manualProof
                            ? "已人工校对"
                            : "待校对"}
                      </span>
                    </>
                  ) : (
                    <span className="muted small">尚无译文</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : project ? (
        <p className="tool-empty">还没有字幕。导入字幕文件，或添加一句对白。</p>
      ) : null}
      {project && (
        <form
          className="add-caption tool-list-section"
          onSubmit={(e) => {
            e.preventDefault();
            void onAction("add-cue", {
              text: draft,
              startMs: start * 1000,
              durationMs: 2500,
            }).then((result) => {
              if (result) setDraft("");
            });
          }}
        >
          <h3>添加字幕</h3>
          <div className="tool-add-caption">
            <label>
              开始 / 秒
              <input
                type="number"
                min={0}
                step={0.1}
                value={start}
                onChange={(e) => setStart(+e.target.value)}
              />
            </label>
            <label>
              字幕内容
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="输入原文对白"
              />
            </label>
            <Button type="submit" disabled={busy || !draft.trim()}>
              <Plus />
              添加
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
function SettingsPage({
  boot,
  initialProviderId,
  run,
  onRefresh,
  busy,
  embedded,
}: {
  boot: Bootstrap;
  initialProviderId?: string;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  onRefresh: () => Promise<Bootstrap>;
  busy: boolean;
  embedded: boolean;
}) {
  const [settings, setSettings] = useState<AppSettings>(() =>
    structuredClone(boot.settings),
  );
  const [selected, setSelected] = useState(
    () =>
      (
        boot.settings.providers.find((p) => p.id === initialProviderId) ||
        boot.settings.providers.find(
          (p) => p.id === boot.settings.assignments.plan,
        ) ||
        boot.settings.providers[0]
      )?.id || "openai",
  );
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [section, setSection] = useState<"connection" | "assignments">(
    "connection",
  );
  const p = settings.providers.find((p) => p.id === selected)!;
  const patch = (update: Partial<typeof p>) =>
    setSettings({
      ...settings,
      providers: settings.providers.map((x) =>
        x.id === p.id ? { ...x, ...update } : x,
      ),
    });
  const save = async (next = settings) => {
    await api<AppSettings>("/settings", next);
    if (key.trim()) {
      await api("/providers/" + p.id + "/key", { key: key.trim() });
      setKey("");
    }
    const latest = await onRefresh();
    setMessage("设置已保存。");
    return latest;
  };
  const permissions = providerPermissions(settings.dataScope, p.id);
  const authorize = (kind: ProviderDataKind, allowed: boolean) =>
    setSettings((current) => {
      const grants = Object.fromEntries(
        current.providers.map((provider) => [
          provider.id,
          providerPermissions(current.dataScope, provider.id),
        ]),
      );
      grants[p.id] = { ...grants[p.id], [kind]: allowed };
      return {
        ...current,
        dataScope: withProviderPermissions(current.dataScope, grants),
      };
    });
  return (
    <div className="content-page studio-tool studio-settings-tool">
      {!embedded && <h1 className="tool-page-title">AI 服务设置</h1>}
      <div className="settings-toolbar">
        <div className="tool-switch" role="group" aria-label="AI 设置分类">
          <button
            type="button"
            aria-pressed={section === "connection"}
            onClick={() => setSection("connection")}
          >
            服务连接
          </button>
          <button
            type="button"
            aria-pressed={section === "assignments"}
            onClick={() => setSection("assignments")}
          >
            任务分配
          </button>
        </div>
        <Button
          primary
          disabled={busy}
          onClick={() => void run("保存设置", save)}
        >
          <Check />
          保存设置
        </Button>
      </div>
      {message && (
        <p role="status" className="tool-success">
          {message}
        </p>
      )}
      {section === "connection" ? (
        <div className="settings-layout">
          <nav className="provider-nav" aria-label="AI 服务">
            {settings.providers.map((x) => (
              <button
                className={x.id === selected ? "active" : ""}
                key={x.id}
                aria-pressed={x.id === selected}
                onClick={() => {
                  setSelected(x.id);
                  setKey("");
                  setModels([]);
                  setMessage("");
                }}
              >
                <span>{x.name}</span>
                <span
                  className={
                    "connection-dot " + (boot.hasKeys[x.id] ? "configured" : "")
                  }
                />
              </button>
            ))}
          </nav>
          <div className="settings-main">
            <div className="section-heading">
              <h2>{p.name}</h2>
              <span className="outlined-tag">
                {boot.hasKeys[p.id] ? "已保存凭据" : "未配置凭据"}
              </span>
            </div>
            <div className="settings-form">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={p.enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />
                启用此服务
              </label>
              <label>
                API 地址
                <input
                  type="url"
                  value={p.baseUrl}
                  onChange={(e) => patch({ baseUrl: e.target.value })}
                  placeholder="https://服务地址/v1"
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={
                    boot.hasKeys[p.id]
                      ? "已保存，留空保持原密钥"
                      : "输入服务提供的 API Key"
                  }
                />
              </label>
              <p className="hint">
                {boot.encryptedStorage
                  ? "凭据使用加密存储，保存成功后可在服务重启时恢复；工程和导出文件不包含密钥。"
                  : "当前没有可用的加密凭据存储。临时密钥在服务重启后需重新填写；若保存失败，请检查服务存储配置。"}
              </p>
              <label>
                模型
                <input
                  list="model-list"
                  value={p.model}
                  onChange={(e) => patch({ model: e.target.value })}
                  placeholder="先获取可用模型，或填写准确的模型名"
                />
                <datalist id="model-list">
                  {models.map((m) => (
                    <option value={m} key={m} />
                  ))}
                </datalist>
              </label>
              {["openai", "compatible", "local"].includes(p.kind) && (
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={!!p.supportsSpeech}
                    onChange={(e) =>
                      patch({ supportsSpeech: e.target.checked })
                    }
                  />
                  此服务及模型支持语音合成（audio/speech）
                </label>
              )}
              {p.supportsSpeech && (
                <p className="hint">
                  请依据服务方文档确认语音模型和音色ID，并授权发送文字。此勾选为能力声明，实际合成后才验证结果；不会将普通文字模型自动视为配音模型。
                </p>
              )}
              {["openai", "compatible", "local"].includes(p.kind) && (
                <>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={!!p.supportsImageGeneration}
                      onChange={(e) =>
                        patch({ supportsImageGeneration: e.target.checked })
                      }
                    />
                    此服务支持GPT图像生成（images/generations）
                  </label>
                  {p.supportsImageGeneration && (
                    <label>
                      图像模型（独立于文字模型）
                      <select
                        aria-label="GPT图像模型"
                        value={p.imageModel || ""}
                        onChange={(e) => patch({ imageModel: e.target.value })}
                      >
                        <option value="">从当前可用列表自动选择</option>
                        {p.imageModel && !models.includes(p.imageModel) && (
                          <option value={p.imageModel}>
                            {p.imageModel}（尚未重新核对）
                          </option>
                        )}
                        {models
                          .filter((m) => m.startsWith("gpt-image-"))
                          .map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                      </select>
                      <span className="hint">
                        生成前会重新获取模型列表；未找到GPT图像模型则暂停。只发送图像描述，结果审核后通过操作预览入轨。
                      </span>
                      {models.length > 0 &&
                        !models.some((m) => m.startsWith("gpt-image-")) && (
                          <span className="hint" role="status">
                            此次返回的模型列表未包含GPT图像模型。请先在服务方开通相应能力；当前不会向文字模型发送图像生成请求。
                          </span>
                        )}
                    </label>
                  )}
                </>
              )}
              {models.length > 0 && (
                <label>
                  从服务返回的模型中选择
                  <select
                    aria-label="可用模型"
                    value={models.includes(p.model) ? p.model : ""}
                    onChange={(e) => {
                      patch({ model: e.target.value });
                      setMessage(
                        "已选择模型，请保存设置；如用于剪辑，请同时检查下方任务分配。",
                      );
                    }}
                  >
                    <option value="" disabled>
                      选择此账号实际可用的模型
                    </option>
                    {models.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="row wrap">
                <Button
                  disabled={busy || !p.baseUrl}
                  onClick={() =>
                    void run("获取模型", async () => {
                      await save();
                      const data = await api<{ models: string[] }>(
                        "/providers/" + p.id + "/models",
                      );
                      setModels(data.models);
                      setMessage(
                        "获得 " +
                          data.models.length +
                          " 个模型，请从下拉列表选择后保存。",
                      );
                    })
                  }
                >
                  获取可用模型
                </Button>
                <Button
                  disabled={busy || !p.baseUrl}
                  onClick={() =>
                    void run("测试连接", async () => {
                      await save();
                      const data = await api<{ message: string }>(
                        "/providers/" + p.id + "/test",
                        {},
                      );
                      setMessage(data.message);
                    })
                  }
                >
                  测试连接
                </Button>
                {boot.hasKeys[p.id] && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run("移除密钥", async () => {
                        await api("/providers/" + p.id + "/key", { key: "" });
                        await onRefresh();
                        setMessage("已移除此服务的密钥。");
                      })
                    }
                  >
                    移除密钥
                  </Button>
                )}
              </div>
              {p.kind === "video" && (
                <>
                  <p className="info-note">
                    当前适配 OpenAI 风格 Videos 接口：POST /videos、GET
                    /videos/任务、GET
                    /videos/任务/content。其他视频服务需匹配此协议或增加适配器。暂不上传角色参考图。
                  </p>
                  <label>
                    预计每秒单价（与预算使用相同币种）
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      value={p.pricePerSecond ?? ""}
                      onChange={(e) =>
                        patch({
                          pricePerSecond: e.target.value
                            ? +e.target.value
                            : undefined,
                        })
                      }
                    />
                  </label>
                </>
              )}
              <fieldset className="provider-permissions" disabled={busy}>
                <legend>此服务的发送授权</legend>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={permissions.text}
                    onChange={(e) => authorize("text", e.target.checked)}
                  />
                  允许发送文字、字幕与生成要求
                </label>
                {p.kind !== "video" && (
                  <>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={permissions.audio}
                        onChange={(e) => authorize("audio", e.target.checked)}
                      />
                      允许发送必要的音频片段
                    </label>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={permissions.frames}
                        onChange={(e) => authorize("frames", e.target.checked)}
                      />
                      允许发送必要的视频关键帧
                    </label>
                  </>
                )}
                {p.kind === "video" && (
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={permissions.video}
                      onChange={(e) => authorize("video", e.target.checked)}
                    />
                    允许提交视频生成任务
                  </label>
                )}
                <p className="hint">
                  保存后仅在此服务的授权范围内调用，不再逐次询问。保存授权不会立即上传素材，可随时取消勾选并保存以停止后续发送。
                </p>
                {p.kind !== "video" && (
                  <p className="hint">
                    音频授权用于语音转写；请选择支持时间戳的语音模型。关键帧分析仅为抽样，不代表完整检查视频。已发送内容的保存与删除由服务方规则决定。
                  </p>
                )}
              </fieldset>
              {p.kind !== "video" && (
                <div className="ai-model-status">
                  <p>
                    剪辑规划当前使用：
                    {settings.providers.find(
                      (item) => item.id === settings.assignments.plan,
                    )?.name || "未分配"}
                    。在其他服务中填写模型不会自动更换任务分配。
                  </p>
                  <Button
                    disabled={busy || !p.model.trim() || !p.enabled}
                    onClick={() =>
                      void run("保存剪辑规划设置", async () => {
                        const next = {
                          ...settings,
                          assignments: { ...settings.assignments, plan: p.id },
                        };
                        setSettings(next);
                        const latest = await save(next);
                        setMessage(
                          "剪辑规划已分配给 " +
                            p.name +
                            " · " +
                            p.model +
                            (latest.aiTextTasks.plan.ready
                              ? "。可返回剪辑页生成在线方案。"
                              : "。" + latest.aiTextTasks.plan.message),
                        );
                      })
                    }
                  >
                    保存并用于剪辑规划
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <section className="tool-list-section" aria-label="模型分配与执行">
          <h2>模型分配与执行</h2>
          <div className="assignment-grid">
            {(
              [
                ["plan", "剪辑规划"],
                ["transcribe", "语音转字幕"],
                ["script", "剧本分镜"],
                ["translate", "字幕翻译"],
                ["video", "视频生成"],
              ] as const
            ).map(([id, title]) => (
              <label key={id}>
                {title}
                <select
                  value={settings.assignments[id]}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      assignments: {
                        ...settings.assignments,
                        [id]: e.target.value,
                      },
                    })
                  }
                >
                  {settings.providers
                    .filter((p) =>
                      id === "video" ? p.kind === "video" : p.kind !== "video",
                    )
                    .map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                        {p.model ? " · " + p.model : "（未选择模型）"}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            <label>
              每个生成方案的预算上限
              <input
                type="number"
                min={0.01}
                step={0.01}
                placeholder="未设置则不提交生成任务"
                value={settings.budgetLimit ?? ""}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    budgetLimit: e.target.value ? +e.target.value : null,
                  })
                }
              />
            </label>
            <label>
              操作预告 / 毫秒
              <input
                type="number"
                min={0}
                max={3000}
                step={100}
                value={settings.animationMs}
                onChange={(e) =>
                  setSettings({ ...settings, animationMs: +e.target.value })
                }
              />
            </label>
          </div>
          <p className="hint">
            默认整体确认后连续执行。费用由服务方收取，应用中的单价与消耗仅为估算。
          </p>
        </section>
      )}
    </div>
  );
}
function TrendsPage({
  project,
  cite,
  busy,
  onRequireProject,
  projectPicker,
  embedded,
}: {
  project: Project | null;
  busy: boolean;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  cite: (id: string) => Promise<unknown>;
  onRequireProject: (id: string) => void;
  projectPicker: ReactNode;
  embedded: boolean;
}) {
  const [search, setSearch] = useState("");
  const picker = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ["trends-library"],
    queryFn: () => api<TrendLibrary>("/trends"),
    refetchInterval: 15000,
  });
  const library = query.data;
  const items =
    library?.items.filter(
      (t) =>
        !t.archived &&
        !t.excluded &&
        (t.title + " " + t.summary + " " + t.sourceName)
          .toLowerCase()
          .includes(search.toLowerCase()),
    ) || [];
  return (
    <div className="content-page studio-tool studio-reference-tool">
      {!embedded && <h1 className="tool-page-title">热点与参考</h1>}
      <div className="tool-action-bar">
        <label className="tool-search">
          <span className="sr-only">搜索热点</span>
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题、摘要或来源"
          />
        </label>
        <button
          className="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? "正在刷新…" : "刷新资料"}
        </button>
      </div>
      <div ref={picker}>{projectPicker}</div>
      <div className="tool-reference-meta">
        <span className="tool-hint">
          {library ? `${items.length} 条参考资料` : "平台订阅与人工资料"}
        </span>
        <a href="/admin" target="_blank" rel="noreferrer">
          管理来源与资料
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
      {query.error && (
        <p role="alert" className="admin-error">
          {query.error instanceof Error ? query.error.message : "资料读取失败"}{" "}
          <a href="/">重新连接 App</a>
        </p>
      )}
      {query.isPending && <p role="status">正在读取热点资料…</p>}
      {!!library?.sources.length && (
        <details className="reference-sources tool-disclosure">
          <summary>来源状态 · {library.sources.length}</summary>
          {library.sources.map((source) => (
            <p key={source.id}>
              <strong>{source.name}</strong> ·{" "}
              {source.collecting
                ? "采集中"
                : source.status === "ok"
                  ? "最近采集成功"
                  : source.status === "failed"
                    ? "采集失败"
                    : "尚未采集"}{" "}
              ·{" "}
              {source.lastSuccessAt
                ? new Date(source.lastSuccessAt).toLocaleString("zh-CN")
                : "暂无成功记录"}
              {source.lastError && (
                <span className="admin-source-error">
                  {" "}
                  · {source.lastError}
                </span>
              )}
            </p>
          ))}
        </details>
      )}
      <div className="tool-reference-list">
        {items.map((item) => (
          <article className="trend-row" key={item.id}>
            <div className="grow">
              <h3>{item.title}</h3>
              <p>{item.summary || "来源未提供摘要"}</p>
              <a href={item.url} target="_blank" rel="noreferrer">
                查看原始来源
                <ArrowUpRight size={13} />
              </a>
              <p className="small muted">
                {item.sourceName} ·{" "}
                {item.summaryOrigin === "source"
                  ? "订阅资料"
                  : item.summaryOrigin === "ai"
                    ? "AI摘要"
                    : "人工记录／校对"}{" "}
                · 采集于 {new Date(item.collectedAt).toLocaleString("zh-CN")}
                {item.publishedAt
                  ? " · 发布于 " +
                    new Date(item.publishedAt).toLocaleString("zh-CN")
                  : ""}
              </p>
              {item.license && (
                <p className="small muted">来源授权说明：{item.license}</p>
              )}
            </div>
            <Button
              disabled={
                busy ||
                !!project?.trendSnapshots.some((s) => s.trendId === item.id)
              }
              onClick={() => {
                if (project) void cite(item.id);
                else {
                  onRequireProject(item.id);
                  picker.current?.scrollIntoView({ block: "start" });
                }
              }}
            >
              {project?.trendSnapshots.some((s) => s.trendId === item.id) ? (
                <>
                  <Check />
                  已引用
                </>
              ) : project ? (
                "引用到当前工程"
              ) : (
                "选择工程并引用"
              )}
            </Button>
          </article>
        ))}
      </div>
      {library && !items.length && (
        <p className="tool-empty">
          {search
            ? "没有匹配的资料。"
            : "尚无可用资料。请在管理后台配置来源并采集，或维护人工参考记录。"}
        </p>
      )}
    </div>
  );
}

const jobStateLabels = {
  queued: "排队中",
  running: "处理中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

function TasksPage({
  project,
  embedded,
  onCancel,
}: {
  project: Project | null;
  embedded: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="content-page studio-tool studio-task-tool">
      {!embedded && <h1 className="tool-page-title">任务与导出</h1>}
      {project && (
        <>
          <div className="tool-action-bar">
            <a
              className="button"
              href={"/api/projects/" + project.id + "/project-file"}
              download
            >
              <Download />
              下载工程记录
            </a>
          </div>
          <section className="tool-list-section" aria-label="导出文件">
            <h3>导出文件</h3>
            {project.deliverables.length ? (
              <ul className="tool-record-list">
                {project.deliverables
                  .slice()
                  .reverse()
                  .map((file) => (
                    <li className="tool-delivery" key={file.id}>
                      <Film size={17} aria-hidden="true" />
                      <div className="tool-record-body">
                        <strong>已导出成片</strong>
                        <time dateTime={file.createdAt}>
                          {new Date(file.createdAt).toLocaleString("zh-CN")}
                        </time>
                      </div>
                      <div className="tool-action-bar">
                        <a
                          className="button primary"
                          href={
                            "/api/projects/" +
                            project.id +
                            "/download?id=" +
                            file.id
                          }
                          download
                        >
                          <Download />
                          保存 MP4
                        </a>
                        <a
                          className="button"
                          href={"/api/projects/" + project.id + "/srt"}
                          download
                        >
                          SRT
                        </a>
                      </div>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="tool-empty">请从剪辑页右上角导出视频。</p>
            )}
          </section>
          <section className="tool-list-section" aria-label="任务记录">
            <h3>任务记录</h3>
            {project.jobs.length ? (
              <ul className="tool-record-list">
                {project.jobs
                  .slice()
                  .reverse()
                  .map((job) => (
                    <li className="tool-job" key={job.id}>
                      <div
                        className={"job-icon " + job.state}
                        aria-hidden="true"
                      >
                        {job.state === "running" ? (
                          <Loader2 className="spin" />
                        ) : job.state === "completed" ? (
                          <Check />
                        ) : (
                          <AlertCircle />
                        )}
                      </div>
                      <div className="tool-record-body">
                        <strong>{job.phase}</strong>
                        <span>{job.error || jobStateLabels[job.state]}</span>
                        {job.state === "running" && (
                          <progress
                            aria-label={job.phase}
                            max={100}
                            value={job.progress ?? undefined}
                          />
                        )}
                      </div>
                      {job.state === "running" && job.kind === "export" && (
                        <Button onClick={onCancel}>取消导出</Button>
                      )}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="tool-empty">分析、字幕和导出任务会在这里更新。</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
