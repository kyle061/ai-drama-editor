import { useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { ArrowRight, Clapperboard, FolderOpen, Plus, Settings2, Sparkles, Upload } from "lucide-react";
import { MOTION_TEMPLATES, previewTemplate, type MotionTemplatePreset } from "../../shared/motionTemplates";
import { PHOTO_STORY_TEMPLATE, type PhotoStoryInput } from "../../shared/photoStory";
import { MotionStage } from "../components/MotionStage";
import type { MotionTimeline } from "../schema";
import { readMotionBundleFile } from "../templateFiles";
import type { BatchImportError, WorkspaceMediaAsset } from "./MediaLibraryPanel";
import { PhotoStoryComposer } from "./PhotoStoryComposer";
import { TemplateProjectDialog, type TemplateProjectSource } from "./TemplateProjectDialog";

export interface DiskProjectEntry {
  id: string;
  title: string;
  width: number;
  height: number;
  durationSec: number;
  updatedAt: string;
}

function TemplateStill({ preset }: { preset: MotionTemplatePreset }) {
  const timeline = useMemo(() => previewTemplate(preset.id), [preset.id]);
  const shot = timeline.motionTrack[0];
  const height = 114;
  return (
    <div aria-hidden="true" className="pointer-events-none grid h-[120px] place-items-center overflow-hidden rounded-lg border border-[var(--line)]"
      style={{ background: `radial-gradient(ellipse, ${preset.accentColor}29, var(--studio-stage) 72%)` }}>
      <MotionStage timeline={timeline} currentTimeSec={shot ? shot.start + Math.min(1.25, (shot.end - shot.start) / 2) : 0}
        playing={false} showSubtitles={false} displayWidth={height * timeline.width / timeline.height} displayHeight={height} />
    </div>
  );
}

export function ProjectHome({
  platform, projects, activeId, activeTitle, ready, assets, onResume, onOpen, onCreate, onImport, onCommand, onSettings,
  onAssetsAdded, onCreatePhotoStory,
}: {
  platform?: string;
  projects: readonly DiskProjectEntry[];
  activeId: string;
  activeTitle?: string;
  ready: boolean;
  assets: WorkspaceMediaAsset[];
  onResume: () => void;
  onOpen: (id: string) => Promise<void>;
  onCreate: (timeline?: MotionTimeline) => Promise<void>;
  onImport: (files: File[]) => Promise<BatchImportError[]>;
  onCommand: (text: string) => void;
  onSettings: () => void;
  onAssetsAdded: (assets: WorkspaceMediaAsset[]) => void;
  onCreatePhotoStory: (input: PhotoStoryInput) => Promise<void>;
}) {
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateProjectSource>();
  const [photoStoryOpen, setPhotoStoryOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [importErrors, setImportErrors] = useState<BatchImportError[]>([]);
  const [dragging, setDragging] = useState(false);
  const operation = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const recent = useMemo(() => [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [projects]);
  const disabled = !ready || Boolean(busy);

  const run = async (label: string, action: () => Promise<void>) => {
    if (!ready || operation.current) return;
    operation.current = true;
    setBusy(label);
    setError("");
    setImportErrors([]);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开工程。");
    } finally {
      operation.current = false;
      setBusy("");
    }
  };
  const importFiles = (files: File[]) => {
    if (!files.length || selectedTemplate || photoStoryOpen) return;
    const template = files.find((file) => /\.json$/i.test(file.name) || file.type === "application/json");
    if (template) {
      void run("正在读取模板…", async () => {
        if (files.length !== 1) throw new Error("请单独放入一份模板。创建工程后，再到素材库导入视频、图片或音频。");
        const parsed = await readMotionBundleFile(template);
        if (parsed.kind !== "style") throw new Error("请选择 ClipForge 导出的样式模板（.template.motion.json）。工程 JSON 可在剪辑台的「模板」页导入。");
        setSelectedTemplate({ style: parsed.timeline, fileName: template.name });
      });
      return;
    }
    void run("正在导入素材…", async () => {
      setImportErrors(await onImport(files));
    });
  };
  const isFileDrag = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  return (
    <div className="app studio-workspace motion-studio-app motion-project-home" data-desktop-platform={platform}
      onDragEnter={(event) => {
        if (!isFileDrag(event)) return;
        dragDepth.current++;
        if (!disabled && !selectedTemplate && !photoStoryOpen) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!isFileDrag(event)) return;
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled || selectedTemplate || photoStoryOpen ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        importFiles(Array.from(event.dataTransfer.files));
      }}>
      <header className="titlebar">
        <div className="brand"><span className="brand-mark"><Clapperboard /></span><strong>ClipForge</strong></div>
        <div className="ml-auto flex items-center gap-2">
          {!platform && <a className="button subtle" href="/?legacy=1">素材剪辑工程</a>}
          <button type="button" className="button subtle" onClick={onSettings} disabled={disabled}>
            <Settings2 size={15} /> 工作区偏好
          </button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(160px,216px)_minmax(0,1fr)]">
        <aside className="min-h-0 overflow-y-auto border-b border-[var(--line)] px-4 py-3 md:border-r md:border-b-0 md:px-3 md:py-6">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-semibold text-[var(--muted)]">最近项目</h2>
            {activeTitle && <button type="button" className="button subtle small" disabled={disabled} onClick={onResume}>继续编辑</button>}
          </div>
          <ul className="m-0 flex list-none gap-2 overflow-x-auto p-0 md:flex-col md:overflow-visible">
            {recent.map((project) => (
              <li key={project.id} className="min-w-0 shrink-0 max-md:max-w-44">
                <button type="button" title={project.title} aria-current={project.id === activeId ? "true" : undefined}
                  disabled={disabled} onClick={() => void run("正在打开工程…", () => onOpen(project.id))}
                  className="motion-home-recent flex w-full items-center gap-2 rounded-lg border border-transparent px-2 py-2 text-start">
                  <FolderOpen size={16} className="shrink-0 text-[var(--muted)]" />
                  <span className="min-w-0">
                    <strong className="block truncate text-sm font-medium">{project.id === activeId ? activeTitle ?? project.title : project.title}</strong>
                    <span className="block text-xs text-[var(--muted)]">{project.width} × {project.height} · {project.durationSec.toFixed(1)} 秒</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <main className="min-h-0 min-w-0 overflow-y-auto px-4 py-5 sm:px-7 sm:py-7">
          <div className="mx-auto grid max-w-5xl gap-6">
            <section aria-labelledby="project-home-title"
              className="motion-home-creation relative grid gap-4 overflow-hidden rounded-2xl border border-[var(--line)] p-4 sm:p-6">
              <div className="relative grid justify-items-start gap-3">
                <h1 id="project-home-title" className="text-3xl font-semibold tracking-tight">开始创作</h1>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="button primary" disabled={disabled}
                    onClick={() => void run("正在新建工程…", () => onCreate())}>
                    <Plus size={17} /> 新建空白工程
                  </button>
                  <button type="button" className="button subtle" disabled={disabled} onClick={() => fileInput.current?.click()}>
                    <Upload size={16} /> 导入文件
                  </button>
                </div>
              </div>
              <input ref={fileInput} type="file" multiple accept="video/*,image/*,audio/*,.json" aria-label="选择素材或模板"
                className="hidden" onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  importFiles(files);
                }} />
              <p className={`relative m-0 rounded-lg border border-dashed px-3 py-2 text-sm ${dragging ? "border-[var(--accent)] text-[var(--text)]" : "border-[var(--line-strong)] text-[var(--muted)]"}`}
                data-project-drop-target>
                {dragging ? "松开即可打开文件" : "拖入媒体开始剪辑，或拖入一份样式模板"}
              </p>
              {busy && <p role="status" className="relative m-0 text-sm">{busy}</p>}
              {error && <p role="alert" className="relative m-0 text-sm text-red-300">{error}</p>}
              {importErrors.length > 0 && (
                <ul role="alert" className="relative m-0 grid gap-1 pl-5 text-sm text-red-300">
                  {importErrors.map(({ fileName, reason }, index) => <li key={index}>{fileName} · {reason}</li>)}
                </ul>
              )}
            </section>
            <section aria-labelledby="project-home-templates">
              <h2 id="project-home-templates" className="mb-3 text-lg font-semibold">从模板开始</h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,205px),1fr))] gap-3">
                {MOTION_TEMPLATES.map((preset) => (
                  <button type="button" key={preset.id} disabled={disabled} onClick={() => setSelectedTemplate({ preset })}
                    aria-label={`预览模板 ${preset.name}`}
                    className="motion-home-template grid min-w-0 gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-2.5 text-start"
                    style={{ "--template-accent": preset.accentColor } as CSSProperties}>
                    <TemplateStill preset={preset} />
                    <span className="flex items-center justify-between gap-2 px-0.5 text-xs text-[var(--muted)]">
                      {preset.category} · {preset.aspect}<ArrowRight size={14} />
                    </span>
                    <strong className="px-0.5 pb-0.5 text-sm font-medium">{preset.name}</strong>
                  </button>
                ))}
              </div>
            </section>
            <form className="grid gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!disabled && activeId && prompt.trim()) onCommand(prompt.trim());
              }}>
              <label htmlFor="project-home-command" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                <Sparkles size={16} className="text-[var(--accent)]" /> 导演指令
                {activeTitle && <span className="min-w-0 break-all text-xs font-normal text-[var(--muted)]">当前工程 · {activeTitle}</span>}
              </label>
              <div className="flex flex-wrap gap-2">
                <input id="project-home-command" type="text" disabled={disabled || !activeId} maxLength={1000} value={prompt}
                  onChange={(event) => setPrompt(event.target.value)} placeholder="例如，在开头插入 2 秒科技片头"
                  className="min-w-0 flex-[1_1_180px] rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 py-2 text-sm" />
                <button type="submit" className="button primary" disabled={disabled || !activeId || !prompt.trim()}>发送并打开工程</button>
              </div>
            </form>
          </div>
        </main>
      </div>
      {selectedTemplate && (
        <TemplateProjectDialog source={selectedTemplate} initialTitle=""
          onClose={() => setSelectedTemplate(undefined)} onCreate={onCreate}
          onUsePhotoStory={"preset" in selectedTemplate && selectedTemplate.preset.id === PHOTO_STORY_TEMPLATE
            ? () => {
              setSelectedTemplate(undefined);
              setPhotoStoryOpen(true);
            } : undefined} />
      )}
      {photoStoryOpen && (
        <PhotoStoryComposer assets={assets} initialTitle=""
          onAssetsAdded={onAssetsAdded} onClose={() => setPhotoStoryOpen(false)} onCreate={onCreatePhotoStory} />
      )}
    </div>
  );
}
