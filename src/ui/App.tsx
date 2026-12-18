import {
  useState,
  useEffect,
  useRef,
  useCallback,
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
  Keyboard,
  HardDrive,
  MonitorPlay,
  CheckCircle2,
  Mic,
  Zap,
  ArrowUp,
  ArrowDown,
  Send,
} from "lucide-react";
import type {
  Project,
  Clip,
  Command,
  EditStrategy,
  AppSettings,
  TrendLibrary,
  Shot,
} from "../core/types";
import { clipDurationMs, clipSpeed, formatTimecode } from "../core/time";
import { cueRange, timelineDurationMs } from "../core/subtitles";
import {
  api,
  mediaUrl,
  thumbUrl,
  type Bootstrap,
  type ProjectSummary,
} from "./api";

import { Player } from "./Player";
import { Timeline } from "./Timeline";
import { Inspector } from "./Inspector";
import { Modal } from "./Modal";

type Page =
  "projects" | "editor" | "trends" | "captions" | "settings" | "tasks";
const shortTime = (ms: number) =>
  formatTimecode(ms).replace(/^00:/, "").slice(0, -1);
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
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [page, setPage] = useState<Page>("projects");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [selected, setSelected] = useState("");
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tool, setTool] = useState<"select" | "razor">("select");
  const [rightTab, setRightTab] = useState<"ai" | "properties">("ai");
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
  const [fileDrag, setFileDrag] = useState(false);
  const [strategy, setStrategy] = useState<EditStrategy>("trailer");
  const [goal, setGoal] = useState(
    "剪成节奏紧凑的爆款竖屏预告，黄金3秒冲突钩子前置，保留核心对白与结尾悬念",
  );
  const [duration, setDuration] = useState(60);
  const [useAI, setUseAI] = useState(false);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [quickCmd, setQuickCmd] = useState("");
  const [script, setScript] = useState("");
  const [name, setName] = useState("我的短剧");
  const [newMode, setNewMode] = useState<Project["mode"]>("edit");
  const [newAspect, setNewAspect] = useState<Project["aspect"]>("9:16");
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const pRef = useRef(project);
  pRef.current = project;
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;
  const durationMs = project ? timelineDurationMs(project.clips) : 0;
  const activeClip = project?.clips.find(
    (c) =>
      c.track === "video" &&
      playhead >= c.timelineInMs &&
      playhead < c.timelineInMs + clipDurationMs(c),
  );
  const activeAsset = project?.assets.find((a) => a.id === activeClip?.assetId);
  const selectedClip = project?.clips.find((c) => c.id === selected);
  const plan = project?.plans.find((p) => p.id === project.activePlanId);
  const remoteBusy =
    project &&
    ["running", "previewing", "pausing"].includes(project.execution.phase);
  const exporting = project?.jobs.some(
    (j) => j.kind === "export" && j.state === "running",
  );
  const blocked = !!busy || !!remoteBusy || !!exporting;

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
      if (document.visibilityState === "hidden") return;
      void api<Project>("/projects/" + id)
        .then((p) => setProject((old) => (old?.id === id ? p : old)))
        .catch(() => {});
    }, 800);
    return () => clearInterval(interval);
  }, [project?.id, remoteBusy, exporting]);
  useEffect(() => {
    setPlaying(false);
    setPlayhead(0);
    setSelected("");
    setTool("select");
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
        (activeClip.sourceInMs +
          (playheadRef.current - activeClip.timelineInMs) * spd) /
        1000;
      if (Math.abs(el.currentTime - expected) > 0.12) el.currentTime = expected;
      el.volume = Math.min(1, activeClip.volume) * monitorVolume;
      el.muted = monitorMuted || activeClip.audioStatus === "none";
      el.playbackRate = Math.max(0.25, Math.min(4, previewRate * spd));
      if (playing) void el.play().catch(() => setPlaying(false));
      else el.pause();
    };
    onReady();
    el.addEventListener("loadedmetadata", onReady, { once: true });
    return () => el.removeEventListener("loadedmetadata", onReady);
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
    project?.clips
      .filter((c) => c.track === "audio")
      .forEach((c) => {
        const el = audioRefs.current.get(c.id);
        if (!el) return;
        const local = playhead - c.timelineInMs;
        const dur = clipDurationMs(c);
        if (local < 0 || local >= dur || !playing) {
          el.pause();
          return;
        }
        const spd = clipSpeed(c);
        const time = (c.sourceInMs + local * spd) / 1000;
        if (Math.abs(el.currentTime - time) > 0.3) el.currentTime = time;
        el.volume = Math.min(1, c.volume) * monitorVolume;
        el.muted = monitorMuted;
        el.playbackRate = Math.max(0.25, Math.min(4, previewRate * spd));
        void el.play().catch(() => {});
      });
  }, [
    Math.floor(playhead / 80),
    playing,
    project?.clips,
    monitorMuted,
    monitorVolume,
    previewRate,
  ]);
  const seek = (time: number) => {
    const clamped = Math.max(0, Math.min(Math.max(0, durationMs - 1), time));
    setPlayhead(clamped);
    playheadRef.current = clamped;
    const p = pRef.current;
    const clip = p?.clips.find(
      (c) =>
        c.track === "video" &&
        clamped >= c.timelineInMs &&
        clamped < c.timelineInMs + clipDurationMs(c),
    );
    if (video.current && clip && clip.id === activeClip?.id) {
      const spd = clipSpeed(clip);
      video.current.currentTime =
        (clip.sourceInMs + (clamped - clip.timelineInMs) * spd) / 1000;
    }
  };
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
  const action = async (
    route: string,
    body: unknown = {},
    label = "保存中",
  ) => {
    if (!project) return;
    return run(label, async () => {
      const p = await api<Project>(
        "/projects/" + project.id + "/" + route,
        body,
      );
      setProject(p);
      return p;
    });
  };
  const edit = (commands: Command[], label: string) =>
    action("edit", { commands, label }, label);
  async function openProject(id: string) {
    await run("打开工程", async () => {
      const p = await api<Project>("/projects/" + id);
      setProject(p);
      setPage("editor");
    });
  }
  async function createProject() {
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
  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await importMedia(files);
  }
  async function importMedia(files: File[]) {
    if (!project || !files.length) return;
    await run("导入素材", async () => {
      for (const [i, file] of files.entries()) {
        setBusy("导入 " + (i + 1) + "/" + files.length + " · " + file.name);
        const p = await api<Project>(
          "/projects/" +
            project.id +
            "/upload?name=" +
            encodeURIComponent(file.name),
          undefined,
          file,
        );
        setProject(p);
      }
      setNotice("素材已导入并保存，原文件保持不变。");
    });
  }
  function selectClip(id: string) {
    setSelected(id);
    setRightTab("properties");
    const c = project?.clips.find((c) => c.id === id);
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
        if (durationMs) setPlaying((p) => !p);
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
    { id: "trends", title: "热点", icon: <Flame /> },
    { id: "captions", title: "字幕", icon: <Captions /> },
    { id: "tasks", title: "任务", icon: <Clapperboard /> },
    { id: "settings", title: "AI 设置", icon: <SlidersHorizontal /> },
  ];

  return (
    <div className="app">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".mp4,.mov,.mkv,.webm,.m4v,.mp3,.wav,.m4a,.aac,.ogg,.png,.jpg,.jpeg,.webp,.srt"
        onChange={importFiles}
      />
      <header className="titlebar">
        <button
          className="brand"
          onClick={() => setPage("projects")}
          aria-label="镜叙首页"
        >
          <span className="brand-mark">
            <Clapperboard />
          </span>
          <strong>镜叙</strong>
          <span className="brand-en">JINGXU</span>
        </button>
        <div className="workspace-breadcrumb">
          <span>创作空间</span>
          <ChevronRight size={12} />
          <strong>
            {page === "editor"
              ? project?.name || "剪辑工作台"
              : nav.find((n) => n.id === page)?.title}
          </strong>
        </div>
        <div className="titlebar-right">
          {project && (
            <>
              <span
                className={
                  "save-dot " +
                  (project.saveState === "save_failed" ? "error-dot" : "")
                }
              />
              <span>
                {project.saveState === "saved"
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
          <span className="version-badge">PREVIEW 0.3</span>
        </div>
      </header>
      <div className="shell">
        <nav className="rail" aria-label="工作区导航">
          {nav.map((n) => (
            <button
              key={n.id}
              className={page === n.id ? "active" : ""}
              onClick={() => {
                setPage(n.id);
                setPlaying(false);
              }}
            >
              {n.icon}
              <span>{n.title}</span>
            </button>
          ))}
        </nav>
        <main
          className={"main " + (page === "editor" ? "editor-main" : "")}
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
              <p>视频、音频、图片和 SRT 字幕</p>
            </div>
          )}
          {page === "projects" && (
            <div className="projects-page">
              <div className="page-heading">
                <div>
                  <span className="eyebrow">YOUR NEXT STORY</span>
                  <h1>把灵感，剪成好故事。</h1>
                  <p className="muted">从第一段素材，到值得分享的那一帧。</p>
                </div>
                <span className="local-project-tag">
                  <HardDrive />
                  所有项目保存在本机
                </span>
              </div>
              <section className="create-project">
                <div className="create-copy">
                  <span className="eyebrow">A LITTLE IDEA. A GREAT STORY.</span>
                  <h2>
                    下一部作品，
                    <br />
                    从这里开场。
                  </h2>
                  <p>
                    剪辑素材，或用剧本创造新画面。
                    <br />
                    AI 处理繁琐，你把握故事。
                  </p>
                  <div className="creation-steps">
                    <span>
                      <b>01</b>整理素材
                    </span>
                    <i />
                    <span>
                      <b>02</b>剪辑创作
                    </span>
                    <i />
                    <span>
                      <b>03</b>分享成片
                    </span>
                  </div>
                </div>
                <div className="create-form">
                  <label>
                    项目名称
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={100}
                      placeholder="为这个故事取个名字"
                    />
                  </label>
                  <div className="mode-choices">
                    <button
                      className={newMode === "edit" ? "selected" : ""}
                      onClick={() => setNewMode("edit")}
                    >
                      <Film />
                      <strong>已有素材剪辑</strong>
                      <span>导入视频，剪辑与精修</span>
                    </button>
                    <button
                      className={newMode === "generate" ? "selected" : ""}
                      onClick={() => setNewMode("generate")}
                    >
                      <BookOpen />
                      <strong>从剧本生成</strong>
                      <span>编写分镜，生成新画面</span>
                    </button>
                  </div>
                  <div className="row between">
                    <label className="inline-label">
                      画幅
                      <select
                        value={newAspect}
                        onChange={(e) =>
                          setNewAspect(e.target.value as Project["aspect"])
                        }
                      >
                        <option>9:16</option>
                        <option>16:9</option>
                        <option>1:1</option>
                      </select>
                    </label>
                    <Button
                      primary
                      disabled={!!busy || !name.trim()}
                      onClick={createProject}
                    >
                      <Plus />
                      创建项目
                    </Button>
                  </div>
                </div>
              </section>
              <div className="section-heading">
                <h2>最近项目</h2>
                <span className="muted">{projects.length} 个工程</span>
              </div>
              {projects.length ? (
                <div className="project-list">
                  {projects.map((p) => (
                    <div className="project-card-wrap" key={p.id}>
                      <button
                        className="project-row"
                        onClick={() => void openProject(p.id)}
                      >
                        <div
                          className={
                            "project-symbol " +
                            (p.thumbnailAssetId ? "has-thumbnail" : "")
                          }
                        >
                          {p.thumbnailAssetId ? (
                            <img
                              src={thumbUrl(p.id, p.thumbnailAssetId)}
                              alt=""
                            />
                          ) : p.mode === "generate" ? (
                            <BookOpen />
                          ) : (
                            <Film />
                          )}
                          <span>{p.aspect}</span>
                        </div>
                        <div>
                          <strong>{p.name}</strong>
                          <p>
                            {p.mode === "generate" ? "剧本生成" : "素材剪辑"} ·{" "}
                            {p.assetCount || 0} 个素材
                            {p.durationMs ? " · " + shortTime(p.durationMs) : ""}
                          </p>
                        </div>
                        <time>
                          {new Date(p.updatedAt).toLocaleString("zh-CN")}
                        </time>
                        <ChevronRight />
                      </button>
                      <button
                        className="icon-button project-delete"
                        aria-label={"删除项目 " + p.name}
                        title="删除项目"
                        disabled={!!busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (
                            !window.confirm(
                              `确认删除项目「${p.name}」及其工程数据？此操作不可撤销。`,
                            )
                          )
                            return;
                          void run("删除项目", async () => {
                            await api("/projects/" + p.id + "/delete", {});
                            if (project?.id === p.id) setProject(null);
                            await refresh();
                            setNotice("已删除项目「" + p.name + "」");
                          });
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="quiet-empty">
                  还没有项目。上方创建的工程会自动保存在本机。
                </div>
              )}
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
                        key={project.id}
                        className="project-name"
                        aria-label="项目名称"
                        defaultValue={project.name}
                        disabled={blocked}
                        onBlur={(e) => {
                          if (
                            e.target.value.trim() &&
                            e.target.value !== project.name
                          )
                            void action("update", { name: e.target.value });
                        }}
                      />
                      <div className="muted small">
                        {project.mode === "generate" ? "剧本生成" : "素材剪辑"}{" "}
                        / {project.aspect} / {shortTime(durationMs)}
                      </div>
                    </div>
                  </div>
                  <div className="row wrap">
                    <div className="segments">
                      <button
                        className={project.mode === "edit" ? "active" : ""}
                        disabled={blocked}
                        onClick={() => void action("update", { mode: "edit" })}
                      >
                        素材剪辑
                      </button>
                      <button
                        className={project.mode === "generate" ? "active" : ""}
                        disabled={blocked}
                        onClick={() =>
                          void action("update", { mode: "generate" })
                        }
                      >
                        剧本生成
                      </button>
                    </div>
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
                    <Button disabled={blocked} onClick={pickMedia}>
                      <Upload />
                      导入素材
                    </Button>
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
                  <aside className="library">
                    <div className="section-heading">
                      <h2>
                        {project.mode === "edit" ? "项目素材" : "剧本与分镜"}
                      </h2>
                      <span className="muted small">
                        {project.mode === "edit"
                          ? project.assets.length
                          : project.shots.length}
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
                          <div className="media-filters">
                            {[
                              ["all", "全部"],
                              ["video", "视频"],
                              ["audio", "音频"],
                              ["image", "图片"],
                            ].map(([id, label]) => (
                              <button
                                key={id}
                                className={mediaFilter === id ? "active" : ""}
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
                          {project.assets
                            .filter(
                              (a) =>
                                (mediaFilter === "all" ||
                                  a.kind === mediaFilter) &&
                                a.name
                                  .toLowerCase()
                                  .includes(mediaQuery.toLowerCase()),
                            )
                            .map((a) => (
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
                                  title={"点击定位或拖入时间线：" + a.name}
                                  onClick={() => {
                                    const c = project.clips.find(
                                      (c) => c.assetId === a.id,
                                    );
                                    if (c) {
                                      selectClip(c.id);
                                      seek(c.timelineInMs);
                                    }
                                  }}
                                >
                                  <div className={"media-thumb " + a.kind}>
                                    {a.kind === "audio" ? (
                                      <Music2 />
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
                                            : (a.width || "") +
                                              " × " +
                                              (a.height || "")}
                                    </span>
                                  </div>
                                </button>
                                <button
                                  className="media-add"
                                  title="添加到时间线"
                                  aria-label={"添加 " + a.name + " 到时间线"}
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
                                <button
                                  className="media-del"
                                  title="从工程移除素材"
                                  aria-label={"移除素材 " + a.name}
                                  disabled={blocked}
                                  onClick={() =>
                                    void action(
                                      "delete-asset",
                                      { assetId: a.id },
                                      "移除素材",
                                    )
                                  }
                                >
                                  <Trash2 />
                                </button>
                              </div>
                            ))}
                        </div>
                        {!project.assets.length && (
                          <div className="media-empty">
                            <div className="upload-glyph">
                              <Upload />
                            </div>
                            <h3>你的故事素材库</h3>
                            <p>
                              拖入视频、音乐或图片
                              <br />
                              让创作从这里开始
                            </p>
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
                        {!!project.assets.length &&
                          !project.assets.some(
                            (a) =>
                              (mediaFilter === "all" ||
                                a.kind === mediaFilter) &&
                              a.name
                                .toLowerCase()
                                .includes(mediaQuery.toLowerCase()),
                          ) && <p className="quiet-empty">没有匹配的素材</p>}
                        <button
                          className="import-dropzone"
                          disabled={blocked}
                          onClick={pickMedia}
                        >
                          <Upload />
                          <span>点击或拖入更多素材</span>
                        </button>
                        <div className="library-help">
                          <HardDrive size={13} />
                          本地保存 · 源文件保持完整
                        </div>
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
                          project={project}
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
                          onImport={pickMedia}
                          onSeek={seek}
                          onPlay={() => {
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
                  <aside className="inspector-panel">
                    <div
                      className="panel-tabs"
                      role="tablist"
                      aria-label="右侧面板"
                    >
                      <button
                        role="tab"
                        aria-selected={rightTab === "ai"}
                        onClick={() => setRightTab("ai")}
                      >
                        <Sparkles />
                        AI 助手
                      </button>
                      <button
                        role="tab"
                        aria-selected={rightTab === "properties"}
                        onClick={() => setRightTab("properties")}
                      >
                        <SlidersHorizontal />
                        片段属性
                      </button>
                    </div>
                    {rightTab === "properties" ? (
                      <Inspector
                        clip={selectedClip}
                        asset={project.assets.find(
                          (a) => a.id === selectedClip?.assetId,
                        )}
                        disabled={blocked}
                        onSave={edit}
                      />
                    ) : (
                      <div className="ai-panel">
                        <div className="section-heading">
                          <h2 className="row">AI 自动剪辑导演</h2>
                          <span className="status-text">
                            {phaseLabels[project.execution.phase] ||
                              project.execution.phase}
                          </span>
                        </div>
                        {project.mode === "edit" && (
                          <div className="workflow-strip">
                            <span
                              className={project.clips.length ? "done" : ""}
                            >
                              1.素材
                            </span>
                            <span className={project.analysis ? "done" : ""}>
                              2.分析
                            </span>
                            <span
                              className={
                                project.cues.some((c) => c.role === "source")
                                  ? "done"
                                  : ""
                              }
                            >
                              3.字幕
                            </span>
                            <span
                              className={
                                project.execution.phase === "completed"
                                  ? "done"
                                  : ""
                              }
                            >
                              4.成片
                            </span>
                          </div>
                        )}
                        {project.mode === "edit" && (
                          <>
                            <div className="analysis-toolbar">
                              <Button
                                className="grow"
                                title="检测镜头切分、静音停顿与音频高能峰值"
                                disabled={blocked || !project.assets.length}
                                onClick={() =>
                                  void action(
                                    "analyze",
                                    {},
                                    "深度分析画面与声音",
                                  ).then(
                                    (r) =>
                                      r &&
                                      setNotice(
                                        "深度分析完成：已标记镜头、静音停顿与高能峰值。",
                                      ),
                                  )
                                }
                              >
                                <Volume2 />
                                {project.analysis ? "重新分析" : "智能分析"}
                              </Button>
                              <Button
                                className="grow"
                                title="通过 AI 语音识别自动生成时间轴字幕"
                                disabled={blocked || !project.clips.length}
                                onClick={() =>
                                  void action(
                                    "transcribe",
                                    {},
                                    "语音转写生成字幕",
                                  ).then(
                                    (r) =>
                                      r &&
                                      setNotice("语音转写完成，字幕已绑定到时间线！"),
                                  )
                                }
                              >
                                <Mic />
                                语音转字幕
                              </Button>
                            </div>
                            {project.analysis && (
                              <div className="analysis-badges">
                                <span>
                                  {project.analysis.shots.length} 镜头
                                </span>
                                <span>
                                  {
                                    project.analysis.beats.filter(
                                      (b) => b.kind === "pause",
                                    ).length
                                  }{" "}
                                  静音
                                </span>
                                <span>
                                  {
                                    project.analysis.beats.filter(
                                      (b) => b.kind === "conflict",
                                    ).length
                                  }{" "}
                                  高能峰值
                                </span>
                                <span>
                                  {project.analysis.utterances.length} 对白
                                </span>
                              </div>
                            )}
                            <div className="strategy-grid">
                              {(
                                [
                                  [
                                    "trailer",
                                    "爆款预告",
                                    "黄金3秒闪白钩子 + 起承转合",
                                    "剪成节奏紧凑的爆款竖屏预告，黄金3秒冲突钩子前置，保留核心对白与结尾悬念",
                                    45,
                                  ],
                                  [
                                    "tight",
                                    "紧凑去气口",
                                    "自动剪静音停顿，对白紧接",
                                    "移除全部静音停顿，保留完整对白，让节奏更紧凑",
                                    90,
                                  ],
                                  [
                                    "highlight",
                                    "高光快剪",
                                    "精选高能瞬间 + 空镜提速",
                                    "精选高光混剪，快节奏卡点串联最精彩镜头并自动淡入淡出",
                                    30,
                                  ],
                                  [
                                    "dialogue",
                                    "对白精剪",
                                    "只保留有效台词与呼吸缓冲",
                                    "对白精剪：只保留所有关键台词片段，剪掉无声废片",
                                    60,
                                  ],
                                ] as const
                              ).map(([id, title, desc, presetGoal, secs]) => (
                                <button
                                  key={id}
                                  className={
                                    "strategy-card " +
                                    (strategy === id ? "active" : "")
                                  }
                                  onClick={() => {
                                    setStrategy(id);
                                    setGoal(presetGoal);
                                    setDuration(secs);
                                  }}
                                >
                                  <strong>{title}</strong>
                                  <span>{desc}</span>
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                        <label className="sr-only" htmlFor="creative-goal">
                          剪辑目标
                        </label>
                        <textarea
                          id="creative-goal"
                          className="goal-input"
                          value={goal}
                          onChange={(e) => setGoal(e.target.value)}
                          placeholder="输入你想怎么剪，例如：把高潮冲突放到开头3秒，整体1.2倍速，电影质感调色..."
                          rows={2}
                        />
                        <div className="goal-options">
                          <label>
                            目标时长{" "}
                            <span>
                              <input
                                aria-label="目标时长秒数"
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
                          {project.mode === "edit" && (
                            <label className="check-label">
                              <input
                                type="checkbox"
                                checked={useAI}
                                onChange={(e) => setUseAI(e.target.checked)}
                              />
                              在线大模型导演
                            </label>
                          )}
                        </div>
                        <div className="row ai-cta-row">
                          {project.mode === "edit" && (
                            <Button
                              primary
                              className="grow"
                              disabled={blocked || !project.clips.length}
                              onClick={() =>
                                void action(
                                  "auto-edit",
                                  {
                                    goal,
                                    durationMs: duration * 1000,
                                    useAI,
                                    strategy,
                                  },
                                  "AI 一键自动剪辑",
                                ).then(
                                  (r) =>
                                    r &&
                                    setNotice(
                                      "自动剪辑已启动！随时可暂停，完成后支持一键撤销。",
                                    ),
                                )
                              }
                            >
                              <Zap />
                              一键自动剪辑
                            </Button>
                          )}
                          <Button
                            primary={project.mode === "generate"}
                            className={project.mode === "generate" ? "grow" : ""}
                            disabled={
                              blocked ||
                              (project.mode === "edit"
                                ? !project.clips.length
                                : !project.shots.length)
                            }
                            onClick={() =>
                              void action(
                                "plan",
                                {
                                  goal,
                                  durationMs: duration * 1000,
                                  useAI,
                                  strategy,
                                },
                                "生成剪辑方案",
                              )
                            }
                          >
                            <WandSparkles />
                            {project.mode === "edit" ? "先看方案" : "生成方案"}
                          </Button>
                        </div>
                        <p className="hint">
                          {project.mode === "generate"
                            ? "确认分镜、模型与预算后，连续生成视频。"
                            : useAI
                              ? "自动分析镜头、静音、高能峰值与台词后交由大模型编排（开启关键帧授权可看画面）。"
                              : "本地智能引擎自动分析场景/高能/静音并成片，无需 API Key，支持随时撤销。"}
                        </p>
                        {project.mode === "edit" && project.clips.length > 0 && (
                          <div className="quick-refine">
                            <span className="small muted">快捷微调指令</span>
                            <div className="prompt-presets">
                              {[
                                ["全体 1.2x", "整体 1.2 倍速"],
                                ["电影调色", "全部应用电影质感调色"],
                                ["悬疑高对比", "全部应用悬疑高对比调色"],
                                ["淡入淡出", "全部添加 0.35 秒淡入淡出转场"],
                                ["压低 BGM", "背景音乐音量压低到 20%"],
                                ["清理空隙", "清理空隙"],
                              ].map(([label, cmd]) => (
                                <button
                                  key={label}
                                  disabled={blocked}
                                  onClick={() =>
                                    void action(
                                      "auto-edit",
                                      {
                                        goal: cmd,
                                        durationMs: duration * 1000,
                                        useAI: false,
                                        strategy: "auto",
                                      },
                                      label,
                                    )
                                  }
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <form
                              className="quick-cmd-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!quickCmd.trim()) return;
                                const cmd = quickCmd.trim();
                                setQuickCmd("");
                                void action(
                                  "auto-edit",
                                  {
                                    goal: cmd,
                                    durationMs: duration * 1000,
                                    useAI,
                                    strategy: "auto",
                                  },
                                  "执行剪辑指令",
                                );
                              }}
                            >
                              <input
                                aria-label="输入快捷剪辑指令"
                                value={quickCmd}
                                onChange={(e) => setQuickCmd(e.target.value)}
                                placeholder="例如：第2段放开头 / 1.3倍速 / 暖色调..."
                                disabled={blocked}
                              />
                              <button
                                type="submit"
                                className="icon-button active"
                                aria-label="执行指令"
                                disabled={blocked || !quickCmd.trim()}
                              >
                                <Send />
                              </button>
                            </form>
                          </div>
                        )}
                        {plan && (
                          <div className="plan-summary">
                            <p>{plan.summary}</p>
                            {plan.invalidated && (
                              <p className="warning">
                                工程已修改，请重新生成方案。
                              </p>
                            )}
                            {plan.conflict && (
                              <p className="warning">{plan.conflict.message}</p>
                            )}
                          </div>
                        )}
                        <div className="next-heading">
                          <h3>
                            {remoteBusy
                              ? "接下来三步"
                              : showAllSteps
                                ? "全部剪辑步骤"
                                : "执行步骤预览"}
                          </h3>
                          <div className="row">
                            {plan && plan.steps.length > 3 && !remoteBusy && (
                              <button
                                className="link-btn"
                                onClick={() => setShowAllSteps(!showAllSteps)}
                              >
                                {showAllSteps
                                  ? "收起"
                                  : `展开全部(${plan.steps.length})`}
                              </button>
                            )}
                            <span className="muted small">
                              {plan
                                ? plan.steps.filter((s) => s.status === "done")
                                    .length +
                                  "/" +
                                  plan.steps.length
                                : "等待方案"}
                            </span>
                          </div>
                        </div>
                        <ol className="steps">
                          {(
                            (remoteBusy || !showAllSteps
                              ? plan?.steps
                                  .filter(
                                    (s) =>
                                      !["done", "skipped"].includes(s.status) ||
                                      (!remoteBusy && s.status === "skipped"),
                                  )
                                  .slice(0, 3)
                              : plan?.steps) || []
                          ).map((s) => (
                            <li
                              key={s.id}
                              className={
                                (s.status === "running"
                                  ? "current "
                                  : s.status === "failed"
                                    ? "failed "
                                    : s.status === "skipped"
                                      ? "skipped "
                                      : s.status === "done"
                                        ? "done "
                                        : "")
                              }
                            >
                              {!remoteBusy &&
                              (s.status === "pending" ||
                                s.status === "skipped") ? (
                                <input
                                  type="checkbox"
                                  className="step-check"
                                  aria-label={`启用步骤 ${s.action}`}
                                  checked={s.status === "pending"}
                                  disabled={blocked}
                                  onChange={() =>
                                    void action(
                                      "plan-step-toggle",
                                      { stepId: s.id },
                                      "切换步骤",
                                    )
                                  }
                                />
                              ) : (
                                <span className="step-number">
                                  {s.status === "running" ? (
                                    <Loader2 className="spin" />
                                  ) : s.status === "done" ? (
                                    <Check />
                                  ) : (
                                    s.index
                                  )}
                                </span>
                              )}
                              <div
                                className="step-body"
                                onClick={() => {
                                  if (s.highlightId) {
                                    const clip = project.clips.find(
                                      (c) => c.id === s.highlightId,
                                    );
                                    if (clip) {
                                      setSelected(clip.id);
                                      seek(clip.timelineInMs);
                                    }
                                  }
                                }}
                              >
                                <strong>{s.action}</strong>
                                <span className="small muted">
                                  {s.timeLabel}
                                </span>
                                <p>{s.purpose}</p>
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
                                project.execution.phase === "completed"
                              }
                              onClick={() =>
                                void action("start", {}, "启动执行")
                              }
                            >
                              <Play />
                              {plan?.approved
                                ? "继续未完成步骤"
                                : "确认方案并执行"}
                            </Button>
                          )}
                          <p className="hint">
                            执行前先展示操作预告，完成后记录真实结果。
                          </p>
                        </div>
                        {!!project.history.length && (
                          <details className="history">
                            <summary>
                              操作历史 · {project.history.length}
                            </summary>
                            {project.history
                              .slice(-8)
                              .reverse()
                              .map((h) => (
                                <div key={h.id}>
                                  <Check size={12} />
                                  {h.label}
                                </div>
                              ))}
                          </details>
                        )}
                      </div>
                    )}
                  </aside>
                </div>
                <Timeline
                  project={project}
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
                  onCaptions={() => setPage("captions")}
                  onAddCueAtPlayhead={() => {
                    setPlaying(false);
                    setQuickCueText("");
                    setShowQuickCue(true);
                  }}
                />
              </>
            ))}
          {page === "captions" && (
            <CaptionsPage
              project={project}
              busy={blocked}
              onAction={action}
              importSrt={pickMedia}
            />
          )}
          {page === "settings" && boot && (
            <SettingsPage
              boot={boot}
              onRefresh={refresh}
              run={run}
              busy={!!busy}
            />
          )}
          {page === "trends" && (
            <TrendsPage
              project={project}
              run={run}
              cite={(id) => action("cite", { id }, "引用热点")}
              busy={blocked}
            />
          )}
          {page === "tasks" && (
            <div className="content-page">
              <div className="page-heading">
                <div>
                  <h1>任务与导出</h1>
                  <p className="muted">真实任务进度和本机输出文件。</p>
                </div>
                {project && (
                  <a
                    className="button"
                    href={"/api/projects/" + project.id + "/project-file"}
                    download
                  >
                    <Download />
                    下载工程记录
                  </a>
                )}
              </div>
              {project?.jobs.length ? (
                <div className="job-list">
                  {project.jobs
                    .slice()
                    .reverse()
                    .map((j) => (
                      <div className="job-row" key={j.id}>
                        <div className={"job-icon " + j.state}>
                          {j.state === "running" ? (
                            <Loader2 className="spin" />
                          ) : j.state === "completed" ? (
                            <Check />
                          ) : (
                            <AlertCircle />
                          )}
                        </div>
                        <div className="grow">
                          <strong>{j.phase}</strong>
                          <p className="muted small">
                            {j.error ||
                              (j.state === "running"
                                ? "处理中"
                                : j.state === "completed"
                                  ? "已完成"
                                  : "未完成")}
                          </p>
                          {j.state === "running" && (
                            <progress
                              max={100}
                              value={j.progress ?? undefined}
                            />
                          )}
                        </div>
                        {j.state === "running" && j.kind === "export" && (
                          <Button onClick={() => void action("cancel-export")}>
                            取消
                          </Button>
                        )}
                      </div>
                    ))}
                </div>
              ) : (
                <Empty icon={<Clapperboard />} title="还没有任务">
                  素材分析、翻译和导出进度会显示在这里。
                </Empty>
              )}
              {project?.deliverables.map((d) => (
                <div className="download-row" key={d.id}>
                  <Film />
                  <div className="grow">
                    <strong>已导出成片</strong>
                    <p className="muted small">
                      {new Date(d.createdAt).toLocaleString("zh-CN")}
                    </p>
                  </div>
                  <a
                    className="button primary"
                    href={
                      "/api/projects/" + project.id + "/download?id=" + d.id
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
              ))}
            </div>
          )}
        </main>
      </div>
      <footer className="statusbar">
        <span className={"status-dot " + (busy ? "working" : "")} />
        <span>{busy || (boot ? "本地服务已连接" : "正在连接本地服务")}</span>
        <span className="status-spacer" />
        {project && (
          <span>
            {project.clips.length} 个片段 · {project.cues.length} 条字幕
          </span>
        )}
        <span>镜叙 · 本地优先</span>
      </footer>
      {error && (
        <div className="toast error-toast" role="alert">
          <AlertCircle />
          <span>{error}</span>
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
      {showExport && project && (
        <Modal title="导出你的作品" onClose={() => setShowExport(false)}>
          <p className="modal-description">最后一步，让故事被看见。</p>
          <div className="export-overview">
            <div className="export-art">
              <Film />
              <span>{project.aspect}</span>
            </div>
            <div>
              <strong>{project.name}</strong>
              <p>
                {shortTime(durationMs)} ·{" "}
                {project.clips.filter((c) => c.track === "video").length}{" "}
                个视频片段
              </p>
            </div>
          </div>
          <div className="export-specs">
            <div>
              <span>视频格式</span>
              <strong>MP4 · H.264</strong>
            </div>
            <div>
              <span>画质</span>
              <strong>1080p · {project.fps} fps</strong>
            </div>
            <div>
              <span>音频</span>
              <strong>AAC · 48 kHz</strong>
            </div>
            <div>
              <span>字幕</span>
              <strong>
                {burnSubtitles && project.cues.length
                  ? "硬字幕烧录 + SRT"
                  : "独立 SRT 文件"}
              </strong>
            </div>
          </div>
          {project.cues.length > 0 && (
            <div className="export-sub-options">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={burnSubtitles}
                  onChange={(e) => setBurnSubtitles(e.target.checked)}
                />
                烧录字幕到视频画面（适合抖音 / 短剧平台直发）
              </label>
              {burnSubtitles && (
                <label className="inline-label">
                  烧录轨道
                  <select
                    value={exportSubMode}
                    onChange={(e) => setExportSubMode(e.target.value)}
                  >
                    <option value="bilingual">中英双语</option>
                    <option value="source">仅原文</option>
                    <option value="translation">仅译文</option>
                  </select>
                </label>
              )}
            </div>
          )}
          <p className="hint">
            <HardDrive />
            导出保存在本机工程中，完成后可下载到其他位置。
          </p>
          <div className="modal-actions">
            <Button onClick={() => setShowExport(false)}>继续编辑</Button>
            <Button
              primary
              disabled={blocked}
              onClick={() =>
                void action(
                  "export",
                  {
                    burnSubtitles: burnSubtitles && project.cues.length > 0,
                    subtitleMode: exportSubMode,
                  },
                  "准备导出",
                ).then((result) => {
                  if (result) {
                    setShowExport(false);
                    setPage("tasks");
                  }
                })
              }
            >
              <ArrowUpRight />
              开始导出
            </Button>
          </div>
        </Modal>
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
      {project?.clips
        .filter((c) => c.track === "audio")
        .map((c) => (
          <audio
            key={c.id}
            ref={(el) => {
              if (el) audioRefs.current.set(c.id, el);
              else audioRefs.current.delete(c.id);
            }}
            src={mediaUrl(project.id, c.assetId)}
            preload="metadata"
          />
        ))}
    </div>
  );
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
function CaptionsPage({
  project,
  busy,
  onAction,
  importSrt,
}: {
  project: Project | null;
  busy: boolean;
  onAction: ProjectAction;
  importSrt: () => void;
}) {
  const [language, setLanguage] = useState("en");
  const [draft, setDraft] = useState("");
  const [start, setStart] = useState(0);
  const sources = project?.cues.filter((c) => c.role === "source") || [];
  return (
    <div className="content-page">
      <div className="page-heading">
        <div>
          <h1>字幕与翻译</h1>
          <p className="muted">对照校对每一句，让表达准确抵达。</p>
        </div>
        <div className="row wrap">
          <Button
            primary
            disabled={busy || !project || !project.clips.length}
            onClick={() =>
              void onAction("transcribe", {}, "AI 语音转字幕")
            }
          >
            <Mic />
            AI 语音转字幕
          </Button>
          <Button disabled={busy || !project} onClick={importSrt}>
            <Upload />
            导入 SRT
          </Button>
          {project && (
            <a
              className="button"
              href={"/api/projects/" + project.id + "/srt"}
              download
            >
              <Download />
              导出 SRT
            </a>
          )}
        </div>
      </div>
      <div className="caption-toolbar row wrap">
        <label className="inline-label">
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
          disabled={busy || !sources.length}
          onClick={() => void onAction("translate", { language }, "翻译字幕")}
        >
          <Sparkles />
          翻译未校对字幕
        </Button>
        <span className="muted small">
          需要配置在线翻译模型；保留已人工校对译文。
        </span>
      </div>
      {sources.length ? (
        <div className="caption-table">
          <div className="caption-header">
            <span>时间</span>
            <span>原文</span>
            <span>译文</span>
          </div>
          {sources.map((c) => {
            const r = cueRange(c, project!.clips);
            const translated = project!.cues.find(
              (x) =>
                x.groupId === c.groupId &&
                x.language === language &&
                x.role === "translation",
            );
            return (
              <div className="caption-row" key={c.id}>
                <time className="mono small">
                  {shortTime(r?.inMs || 0)}
                  <br />
                  <span className="muted">{shortTime(r?.outMs || 0)}</span>
                </time>
                <div>
                  <textarea
                    aria-label="字幕原文"
                    key={c.id + c.text}
                    defaultValue={c.text}
                    disabled={busy}
                    onBlur={(e) => {
                      if (e.target.value !== c.text)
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
                        });
                    }}
                  />
                  <span className="proof-label">
                    {c.manualProof ? "已人工校对" : "待校对"}
                  </span>
                </div>
                <div>
                  {translated ? (
                    <>
                      <textarea
                        aria-label="字幕译文"
                        key={translated.id + translated.text}
                        defaultValue={translated.text}
                        disabled={busy}
                        onBlur={(e) => {
                          if (e.target.value !== translated.text)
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
                            });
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
      ) : (
        <div className="quiet-empty">
          导入 SRT 或添加对白字幕。当前版本暂未接入自动语音转写。
        </div>
      )}
      {project && (
        <form
          className="add-caption"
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
          <h3>添加一句字幕</h3>
          <div className="row wrap">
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
            <label className="grow">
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
  run,
  onRefresh,
  busy,
}: {
  boot: Bootstrap;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  onRefresh: () => Promise<Bootstrap>;
  busy: boolean;
}) {
  const [settings, setSettings] = useState<AppSettings>(() =>
    structuredClone(boot.settings),
  );
  const [selected, setSelected] = useState("openai");
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const p = settings.providers.find((p) => p.id === selected)!;
  const patch = (update: Partial<typeof p>) =>
    setSettings({
      ...settings,
      providers: settings.providers.map((x) =>
        x.id === p.id ? { ...x, ...update } : x,
      ),
    });
  const save = async () => {
    const result = await api<AppSettings>("/settings", settings);
    if (key.trim()) {
      await api("/providers/" + p.id + "/key", { key: key.trim() });
      setKey("");
    }
    await onRefresh();
    setMessage("设置已保存。");
    return result;
  };
  const authorize = (allowed: boolean) =>
    setSettings({
      ...settings,
      dataScope: {
        ...settings.dataScope,
        authorizedProviderIds: allowed
          ? [...new Set([...settings.dataScope.authorizedProviderIds, p.id])]
          : settings.dataScope.authorizedProviderIds.filter(
              (id) => id !== p.id,
            ),
      },
    });
  return (
    <div className="content-page">
      <div className="page-heading">
        <div>
          <h1>AI 服务设置</h1>
          <p className="muted">让擅长的模型，负责合适的任务。</p>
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
      <div className="settings-layout">
        <nav className="provider-nav" aria-label="AI 服务">
          {settings.providers.map((x) => (
            <button
              className={x.id === selected ? "active" : ""}
              key={x.id}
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
                ? "凭据使用操作系统安全存储加密，本地工程不包含密钥。"
                : "浏览器开发模式：密钥仅保存在本地服务内存中，服务重启后需重新填写。桌面端使用系统加密存储。"}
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
                        " 个模型，请在模型输入框中选择。",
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
            <label className="check-label">
              <input
                type="checkbox"
                checked={settings.dataScope.authorizedProviderIds.includes(
                  p.id,
                )}
                onChange={(e) => authorize(e.target.checked)}
              />
              允许此服务接收本项目的文字与所选生成要求
            </label>
            {p.kind !== "video" && (
              <>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={settings.dataScope.allowAudio}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        dataScope: {
                          ...settings.dataScope,
                          allowAudio: e.target.checked,
                        },
                      })
                    }
                  />
                  允许发送音频用于 AI 语音转字幕（Whisper / Gemini）
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={settings.dataScope.allowFrames}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        dataScope: {
                          ...settings.dataScope,
                          allowFrames: e.target.checked,
                        },
                      })
                    }
                  />
                  允许发送场景关键帧辅助 AI 导演看画面剪辑
                </label>
              </>
            )}
            {p.kind === "video" && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={settings.dataScope.allowVideo}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      dataScope: {
                        ...settings.dataScope,
                        allowVideo: e.target.checked,
                      },
                    })
                  }
                />
                允许提交视频生成任务（会产生服务费用）
              </label>
            )}
            {message && (
              <p role="status" className="success-text">
                {message}
              </p>
            )}
          </div>
          <div className="divider" />
          <h2>任务分配与执行</h2>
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
        </div>
      </div>
    </div>
  );
}
function TrendsPage({
  project,
  run,
  cite,
  busy,
}: {
  project: Project | null;
  busy: boolean;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  cite: (id: string) => Promise<unknown>;
}) {
  const [library, setLibrary] = useState<TrendLibrary>({
    sources: [],
    items: [],
  });
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    void api<TrendLibrary>("/trends")
      .then(setLibrary)
      .catch(() => {});
  }, []);
  return (
    <div className="content-page">
      <div className="page-heading">
        <div>
          <h1>热点资料库</h1>
          <p className="muted">记录灵感与出处，为故事添加恰当的参考。</p>
        </div>
      </div>
      <p className="info-note">
        当前版本支持手动记录与引用。国内平台自动采集尚未接入，资料不会标记成实时热榜。
      </p>
      <form
        className="trend-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run("记录热点", async () => {
            const data = await api<TrendLibrary>("/trends", {
              title,
              summary,
              url,
            });
            setLibrary(data);
            setTitle("");
            setSummary("");
            setUrl("");
          });
        }}
      >
        <label>
          话题标题
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="输入值得参考的话题"
          />
        </label>
        <label>
          来源链接
          <input
            required
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
          />
        </label>
        <label className="full-grid">
          摘要或创作思路
          <textarea
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={2}
          />
        </label>
        <Button
          primary
          disabled={busy || !title.trim() || !url.trim()}
          type="submit"
        >
          <Plus />
          记录热点
        </Button>
      </form>
      <div className="section-heading">
        <h2>已记录话题</h2>
        <input
          className="search-field"
          aria-label="搜索热点"
          placeholder="搜索标题或摘要"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {library.items
        .filter((t) => (t.title + t.summary).includes(query))
        .map((t) => (
          <div className="trend-row" key={t.id}>
            <div className="grow">
              <h3>{t.title}</h3>
              <p>{t.summary}</p>
              <a href={t.url} target="_blank" rel="noreferrer">
                查看原始来源
                <ArrowUpRight size={13} />
              </a>
              <span className="small muted">
                手动记录 · {new Date(t.collectedAt).toLocaleString("zh-CN")}
              </span>
            </div>
            <Button
              disabled={
                !project ||
                busy ||
                project.trendSnapshots.some((s) => s.trendId === t.id)
              }
              onClick={() => void cite(t.id)}
            >
              {project?.trendSnapshots.some((s) => s.trendId === t.id) ? (
                <>
                  <Check />
                  已引用
                </>
              ) : (
                "引用到当前项目"
              )}
            </Button>
          </div>
        ))}
      {!library.items.length && (
        <div className="quiet-empty">
          还没有记录。添加链接和摘要，保留每次创作的灵感出处。
        </div>
      )}
    </div>
  );
}
