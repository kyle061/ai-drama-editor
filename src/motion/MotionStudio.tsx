import {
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
} from "lucide-react";
import {
  autoAlignTimeline,
  defaultPropsFor,
  TimelineSchema,
  validateTimeline,
  type MotionClip,
  type MotionComponentType,
  type MotionTheme,
  type MotionTimeline,
} from "./schema";
import { MotionStage } from "./components/MotionStage";
import { MotionInspector, type SnapshotEntry } from "./MotionInspector";
import { MotionTimelineBar } from "./MotionTimeline";
import { Modal } from "../ui/Modal";
import { copyText } from "./clipboard";
import "./motion-studio.css";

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
  const [selectedId, setSelectedId] = useState("");
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);
  const [syncStatus, setSyncStatus] = useState<
    "synced" | "saving" | "local-only"
  >("synced");
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const stageHostRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 320, h: 568 });
  const lastMtimeRef = useRef<number>(0);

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

  useEffect(() => {
    if (!headlessRender) void refreshSnapshots();
  }, [headlessRender]);

  // Hot-reload polling when external CLI/Agent modifies timeline.json on disk
  useEffect(() => {
    if (headlessRender) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch("/__motion/timeline");
        if (!res.ok) return;
        const payload = await res.json();
        if (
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
      }
    }, 1800);
    return () => window.clearInterval(timer);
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

  // Playback loop
  useEffect(() => {
    if (!playing || !timeline) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * rate;
      last = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= timeline.durationSec) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, timeline?.durationSec]);

  const persistTimeline = async (
    next: MotionTimeline,
    reason = "工作台编辑",
  ) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setSyncStatus("saving");
    try {
      const res = await fetch("/__motion/timeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeline: next, reason }),
      });
      if (res.ok) {
        const payload = await res.json();
        lastMtimeRef.current = payload.mtimeMs || Date.now();
        setSyncStatus("synced");
        void refreshSnapshots();
        return;
      }
    } catch {
      // ignore
    }
    setSyncStatus("local-only");
  };

  const commitTimeline = (next: MotionTimeline, reason: string) => {
    if (!timeline) return;
    setHistory((h) => [...h.slice(-29), timeline]);
    setFuture([]);
    setTimeline(next);
    void persistTimeline(next, reason);
  };

  const handleUndo = () => {
    if (!timeline || !history.length) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [timeline, ...f]);
    setTimeline(prev);
    void persistTimeline(prev, "撤销修改");
  };

  const handleRedo = () => {
    if (!timeline || !future.length) return;
    const [next, ...rest] = future;
    setFuture(rest);
    setHistory((h) => [...h, timeline]);
    setTimeline(next);
    void persistTimeline(next, "重做修改");
  };

  const handleSplitAt = (clip: MotionClip, atSec: number) => {
    if (!timeline) return;
    const splitTime = Number(atSec.toFixed(3));
    if (splitTime <= clip.start + 0.15 || splitTime >= clip.end - 0.15) return;
    const left: MotionClip = { ...clip, end: splitTime };
    const right: MotionClip = {
      ...clip,
      id: `${clip.id}_r${Math.random().toString(36).slice(2, 6)}`,
      label: clip.label ? `${clip.label} (续)` : undefined,
      start: splitTime,
    };
    const nextTrack = timeline.motionTrack.flatMap((c) =>
      c.id === clip.id ? [left, right] : [c],
    );
    setSelectedId(right.id);
    commitTimeline({ ...timeline, motionTrack: nextTrack }, "分割动效镜头");
  };

  const handleDuplicate = (clip: MotionClip) => {
    if (!timeline) return;
    const dur = clip.end - clip.start;
    const lastEnd = Math.max(
      clip.end,
      ...timeline.motionTrack.map((c) => c.end),
    );
    const copy: MotionClip = {
      ...clip,
      id: `shot_${Math.random().toString(36).slice(2, 7)}`,
      label: clip.label ? `${clip.label} 副本` : undefined,
      start: Number(lastEnd.toFixed(2)),
      end: Number((lastEnd + dur).toFixed(2)),
    };
    const next: MotionTimeline = {
      ...timeline,
      durationSec: Math.max(timeline.durationSec, copy.end),
      motionTrack: [...timeline.motionTrack, copy],
    };
    setSelectedId(copy.id);
    setCurrentTime(copy.start);
    commitTimeline(next, "复制动效镜头");
  };

  const handleDelete = (clipId: string) => {
    if (!timeline) return;
    const nextTrack = timeline.motionTrack.filter((c) => c.id !== clipId);
    if (selectedId === clipId) setSelectedId(nextTrack[0]?.id || "");
    commitTimeline({ ...timeline, motionTrack: nextTrack }, "删除动效镜头");
  };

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

  // Global keyboard shortcuts
  useEffect(() => {
    if (headlessRender || !timeline) return;
    const onKey = (e: KeyboardEvent) => {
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
        setCurrentTime((t) => Math.max(0, t - 1 / timeline.fps));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPlaying(false);
        setCurrentTime((t) =>
          Math.min(timeline.durationSec, t + 1 / timeline.fps),
        );
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey) {
        const sel = timeline.motionTrack.find((c) => c.id === selectedId);
        if (sel) handleSplitAt(sel, currentTime);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [headlessRender, timeline, selectedId, currentTime, history, future]);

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

  if (!timeline) {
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
        />
      </div>
    );
  }

  const selectedClip = timeline.motionTrack.find((c) => c.id === selectedId);
  const canSplit =
    !!selectedClip &&
    currentTime > selectedClip.start + 0.15 &&
    currentTime < selectedClip.end - 0.15;

  const renderCommand = `node scripts/render_frames.mjs --fps ${timeline.fps} && node scripts/render_video.mjs`;

  return (
    <div className="app studio-workspace motion-studio-app">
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

          <span className="motion-sync-state">
            <RefreshCw size={12} />
            {syncStatus === "synced"
              ? "已同步 timeline.json"
              : syncStatus === "saving"
                ? "正在保存…"
                : "本地缓存模式"}
          </span>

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
            {/* Left Sidebar: 6 Motion Components + Global Config */}
            <aside className="library motion-library" aria-label="动效组件库">
              <div className="section-heading">
                <h2>6 类动效组件库</h2>
                <span className="library-count">6 个</span>
              </div>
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
                      onChange={(e) =>
                        commitTimeline(
                          { ...timeline, fps: Number(e.target.value) || 30 },
                          "调整帧率",
                        )
                      }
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

            {/* Right Inspector */}
            <MotionInspector
              timeline={timeline}
              selectedClip={selectedClip}
              issues={validation.issues}
              snapshots={snapshots}
              onUpdateClip={(updated) => {
                const nextTrack = timeline.motionTrack.map((c) =>
                  c.id === updated.id ? updated : c,
                );
                commitTimeline(
                  { ...timeline, motionTrack: nextTrack },
                  `更新 ${updated.id}`,
                );
              }}
              onAutoAlign={() =>
                commitTimeline(autoAlignTimeline(timeline), "自动对齐轨道冲突")
              }
              onCreateSnapshot={(reason) =>
                void persistTimeline(timeline, reason)
              }
              onRestoreSnapshot={async (id) => {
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
                      setTimeline(parsed.data);
                      lastMtimeRef.current = data.mtimeMs || Date.now();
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
            onDuplicate={handleDuplicate}
            onDelete={handleDelete}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        </main>
      </div>

      {showRenderModal && (
        <Modal
          title="导出 1080P MP4 · 无头逐帧渲染管线"
          onClose={() => setShowRenderModal(false)}
          className="studio-export-dialog"
        >
          <div className="modal-description">
            已配置单帧地址（<code>?t=秒数&amp;render=1</code>）与 `-16 LUFS`
            响度标准化合成命令。
          </div>
          <div className="motion-render-box">
            <pre className="mono">{renderCommand}</pre>
            <button
              type="button"
              className="button primary"
              onClick={async () => {
                const ok = await copyText(renderCommand);
                if (ok) {
                  setCopiedCmd(true);
                  window.setTimeout(() => setCopiedCmd(false), 1800);
                }
              }}
            >
              {copiedCmd ? "已复制命令 ✓" : "复制渲染命令"}
            </button>
          </div>
          <p className="hint">
            也可直接执行 `npm run motion:render` 一键生成 `output/final.mp4`。
          </p>
        </Modal>
      )}
    </div>
  );
}
