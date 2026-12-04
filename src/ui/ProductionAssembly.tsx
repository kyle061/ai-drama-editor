import { useState } from "react";
import { Download, Film, Loader2, RefreshCw } from "lucide-react";
import type { Job, Project } from "../core/types";
import type {
  ArticleExportSource,
  AssemblyInput,
  AssemblyOptions,
  AssemblySelection,
  ProductionTask,
} from "../core/workflow";
import { appliedArticleSource } from "../core/workflow";
import { api, thumbUrl } from "./api";

export function ProductionAssembly({
  task,
  nodeId,
  project,
  disabled,
  exportJob,
  onAssemble,
  onExport,
  onCancelExport,
}: {
  task: ProductionTask;
  nodeId: string;
  project: Project;
  disabled: boolean;
  exportJob?: Job;
  onAssemble: (input: AssemblyInput, deliver?: boolean) => Promise<boolean>;
  onExport: (source: ArticleExportSource) => Promise<void>;
  onCancelExport: () => void;
}) {
  const articleFlow = !!task.input.agent?.articleProduction;
  const source = articleFlow
    ? appliedArticleSource(project, task.id)
    : undefined;
  const output = project.deliverables.find(
    (file) => file.path === exportJob?.outputPath,
  );
  const exportRunning = exportJob?.state === "running";
  const finishedCurrentEdit =
    !!source &&
    exportJob?.state === "completed" &&
    exportJob.articleExport?.operationId === source.operationId;
  const [expanded, setExpanded] = useState(false);
  const [options, setOptions] = useState<AssemblyOptions | null>(null);
  const [shots, setShots] = useState<AssemblySelection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const images = project.assets.filter(
    (a) => a.kind === "image" && a.status === "ready",
  );
  const getOptions = () =>
    api<AssemblyOptions>(
      `/production/tasks/${task.id}/assembly?projectId=${encodeURIComponent(project.id)}&nodeId=${encodeURIComponent(nodeId)}`,
    );
  const load = async () => {
    setExpanded(true);
    setBusy(true);
    setError("");
    try {
      const value = await getOptions();
      setOptions(value);
      setShots(
        value.shots.map((s, i) => ({
          segmentId: s.segmentId,
          durationMs: s.durationMs,
          assetId:
            (articleFlow ? images[i % images.length] : images[i])?.id || "",
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取分镜，请刷新后重试");
    } finally {
      setBusy(false);
    }
  };
  const apply = async (deliver = false, useImageOrder = false) => {
    if (busy || (!options && !useImageOrder)) return;
    setBusy(true);
    setError("");
    try {
      const current = useImageOrder ? await getOptions() : options;
      if (!current) return;
      const applied = await onAssemble(
        {
          taskId: task.id,
          nodeId,
          revision: current.taskRevision,
          projectSha256: current.projectSha256,
          ...(useImageOrder ? { useImageOrder: true } : { shots }),
        },
        deliver,
      );
      if (applied) {
        setExpanded(false);
        setOptions(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法组合分镜，请刷新后重试");
    } finally {
      setBusy(false);
    }
  };
  const total = shots.reduce((sum, s) => sum + s.durationMs, 0);
  const changed =
    !!options && options.projectRevision !== project.mutationGeneration;
  const canApply =
    !disabled &&
    !busy &&
    !changed &&
    !!images.length &&
    total === options?.durationMs &&
    shots.every((shot) => shot.assetId && shot.durationMs >= 100);
  return (
    <section
      className="mt-5 border-t border-[var(--line)] pt-4"
      aria-label="组合分镜画面"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Film size={16} />
            组合分镜画面
          </h4>
          <p className="mt-1 max-w-prose text-xs leading-5 text-[var(--muted)]">
            {articleFlow
              ? "将图片、配音和字幕保存到时间线，可直接导出并检查成片。"
              : "为已审核分镜选图，将配音和字幕组合成可编辑时间线。"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {articleFlow && !source && (
            <button
              className="button primary"
              disabled={disabled || busy || exportRunning || !images.length}
              onClick={() => void apply(true, true)}
            >
              <Film size={15} />
              按素材顺序出片
            </button>
          )}
          {source && !finishedCurrentEdit && !exportRunning && (
            <button
              className="button primary"
              disabled={disabled || busy}
              onClick={() => void onExport(source)}
            >
              <Film size={15} />
              {exportJob?.state === "failed" || exportJob?.state === "cancelled"
                ? "重试导出"
                : "导出已保存时间线"}
            </button>
          )}
          {!source && (
            <button
              className="button"
              disabled={disabled || busy}
              onClick={() => void load()}
            >
              {busy ? (
                <Loader2 size={15} className="spin" />
              ) : expanded ? (
                <RefreshCw size={15} />
              ) : (
                <Film size={15} />
              )}
              {expanded ? "刷新组合设置" : "选择分镜图片"}
            </button>
          )}
        </div>
      </div>
      {exportJob && (
        <div className="mt-4 grid gap-2 text-sm" aria-label="文章成片记录">
          <p role="status">
            {exportJob.qualityError || exportJob.error || exportJob.phase}
          </p>
          {exportRunning && (
            <div className="flex flex-wrap items-center gap-2">
              <progress
                max={100}
                value={exportJob.progress ?? undefined}
                aria-label={exportJob.phase}
              />
              <button className="button" onClick={onCancelExport}>
                停止导出或检查
              </button>
            </div>
          )}
          {output && (
            <a
              className="button w-fit"
              href={`/api/projects/${project.id}/download?id=${encodeURIComponent(output.id)}`}
              download
            >
              <Download size={15} />
              下载成片
            </a>
          )}
        </div>
      )}
      {expanded && options && !source && (
        <div className="mt-4 space-y-4">
          <p className="max-w-prose text-xs leading-5 text-[var(--muted)]">
            配音实测 {(options.durationMs / 1000).toFixed(3)}{" "}
            秒。画面按分镜时长比例分配，可自行调整。
            {!articleFlow && "现有配音和已校对字幕会保留。"}
          </p>
          {images.length === 0 ? (
            <p className="text-sm leading-6 text-[var(--muted)]">
              请先在专业编辑器导入 PNG/JPEG
              图片，或审核并导入生成图片，再刷新组合设置。
            </p>
          ) : (
            <ol className="divide-y divide-[var(--line)]">
              {options.shots.map((shot, i) => {
                const selection = shots[i];
                return (
                  <li
                    key={shot.segmentId}
                    className="grid min-w-0 gap-3 py-4 sm:grid-cols-[1fr_12rem]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">镜头 {i + 1}</p>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">
                        {shot.description}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--muted)]">
                        旁白：{shot.narration}
                      </p>
                    </div>
                    <div className="min-w-0 space-y-3">
                      {selection?.assetId && (
                        <img
                          className="h-20 w-full rounded-md bg-[var(--surface)] object-contain"
                          src={thumbUrl(project.id, selection.assetId)}
                          alt={`镜头${i + 1}所选图片缩略图`}
                        />
                      )}
                      <label className="block text-xs text-[var(--muted)]">
                        画面素材
                        <select
                          className="mt-1 w-full min-w-0"
                          aria-label={`镜头${i + 1}画面素材`}
                          value={selection?.assetId || ""}
                          disabled={disabled || busy}
                          onChange={(e) =>
                            setShots((old) =>
                              old.map((s, j) =>
                                j === i ? { ...s, assetId: e.target.value } : s,
                              ),
                            )
                          }
                        >
                          <option value="">请选择图片</option>
                          {images.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs text-[var(--muted)]">
                        画面时长（秒）
                        <input
                          className="mt-1 w-full"
                          aria-label={`镜头${i + 1}时长秒`}
                          type="number"
                          min="0.1"
                          max="300"
                          step="0.001"
                          value={(selection?.durationMs || 0) / 1000}
                          disabled={disabled || busy}
                          onChange={(e) =>
                            setShots((old) =>
                              old.map((s, j) =>
                                j === i
                                  ? {
                                      ...s,
                                      durationMs: Math.round(
                                        Number(e.target.value) * 1000,
                                      ),
                                    }
                                  : s,
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="space-y-3 border-t border-[var(--line)] pt-4">
            <p className="text-sm tabular-nums" role="status">
              画面合计 {(total / 1000).toFixed(3)} 秒 / 配音{" "}
              {(options.durationMs / 1000).toFixed(3)} 秒
              {total !== options.durationMs && "，请调整至相同长度"}
            </p>
            <p className="max-w-prose text-xs leading-5 text-[var(--muted)]">
              {articleFlow
                ? "应用后可一次撤销。请在专业编辑器调整画面或导出 MP4。"
                : "预览将重排时间线上已选图片。已有视频、未选画面、锁定/必保片段或图片关联字幕会阻止执行。未导入字幕时复用已审核回执。应用后可撤销。"}
            </p>
            {changed && (
              <p className="text-sm text-[var(--danger)]" role="alert">
                工程已变化，请刷新组合设置后重新预览。
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {articleFlow && (
                <button
                  className="button primary"
                  disabled={!canApply}
                  onClick={() => void apply(true)}
                >
                  <Film size={15} />
                  应用并导出
                </button>
              )}
              <button
                className={articleFlow ? "button" : "button primary"}
                disabled={!canApply}
                onClick={() => void apply()}
              >
                {busy ? (
                  <Loader2 size={15} className="spin" />
                ) : (
                  <Film size={15} />
                )}
                {articleFlow ? "应用到时间线" : "预览组合方案"}
              </button>
            </div>
          </div>
        </div>
      )}
      {error && (
        <p className="mt-3 text-sm leading-6 text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
