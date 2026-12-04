import { useState } from "react";
import { Film, Loader2, RefreshCw } from "lucide-react";
import type { Project } from "../core/types";
import type {
  AssemblyInput,
  AssemblyOptions,
  AssemblySelection,
  ProductionTask,
} from "../core/workflow";
import { api, thumbUrl } from "./api";

export function ProductionAssembly({
  task,
  nodeId,
  project,
  disabled,
  onAssemble,
}: {
  task: ProductionTask;
  nodeId: string;
  project: Project;
  disabled: boolean;
  onAssemble: (input: AssemblyInput) => Promise<boolean>;
}) {
  const articleFlow = !!task.input.agent?.articleProduction;
  const [expanded, setExpanded] = useState(false);
  const [options, setOptions] = useState<AssemblyOptions | null>(null);
  const [shots, setShots] = useState<AssemblySelection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const images = project.assets.filter(
    (a) => a.kind === "image" && a.status === "ready",
  );
  const load = async () => {
    setExpanded(true);
    setBusy(true);
    setError("");
    try {
      const value = await api<AssemblyOptions>(
        `/production/tasks/${task.id}/assembly?projectId=${encodeURIComponent(project.id)}&nodeId=${encodeURIComponent(nodeId)}`,
      );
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
  const preview = async () => {
    if (!options || busy) return;
    setBusy(true);
    setError("");
    try {
      const applied = await onAssemble({
        taskId: task.id,
        nodeId,
        revision: options.taskRevision,
        projectSha256: options.projectSha256,
        shots,
      });
      if (applied) {
        setExpanded(false);
        setOptions(null);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "无法创建预览，请刷新组合设置后重试",
      );
    } finally {
      setBusy(false);
    }
  };
  const total = shots.reduce((sum, s) => sum + s.durationMs, 0);
  const changed =
    !!options && options.projectRevision !== project.mutationGeneration;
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
              ? "选图后一次加入画面、配音和字幕，可在时间线继续编辑。"
              : "为已审核分镜选图，将配音和字幕组合成可编辑时间线。"}
          </p>
        </div>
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
      </div>
      {expanded && options && (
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
            <button
              className="button primary"
              disabled={
                disabled ||
                busy ||
                changed ||
                !images.length ||
                total !== options.durationMs ||
                shots.some((s) => !s.assetId || s.durationMs < 100)
              }
              onClick={() => void preview()}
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
      )}
      {error && (
        <p className="mt-3 text-sm leading-6 text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
