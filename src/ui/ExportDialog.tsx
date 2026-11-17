import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, FileText, HardDrive } from "lucide-react";
import type { Project } from "../core/types";
import { cueRange } from "../core/subtitles";
import { api } from "./api";
import { Modal } from "./Modal";

export function ExportDialog({
  project,
  durationMs,
  blocked,
  onClose,
  onExport,
}: {
  project: Project;
  durationMs: number;
  blocked: boolean;
  onClose: () => void;
  onExport: (subtitleMode: "sidecar" | "burn-in") => Promise<void>;
}) {
  const [mode, setMode] = useState<"sidecar" | "burn-in">("sidecar");
  const first = project.cues
    .map((c) => cueRange(c, project.clips))
    .find((r) => r && r.inMs < durationMs);
  const [at, setAt] = useState(
    Math.min(
      Math.max(0, durationMs - 1),
      first ? first.inMs + Math.min(500, (first.outMs - first.inMs) / 2) : 0,
    ),
  );
  const [requested, setRequested] = useState<number | null>(null);
  const preview = useQuery({
    queryKey: [
      "export-preview",
      project.id,
      project.mutationGeneration,
      mode,
      requested,
    ],
    queryFn: () =>
      api<{ image: string; atMs: number }>(
        "/projects/" + project.id + "/export-preview",
        { atMs: requested, subtitleMode: mode },
      ),
    enabled: requested !== null && durationMs > 0,
    retry: false,
    staleTime: Infinity,
  });
  return (
    <Modal
      title="导出你的作品"
      onClose={onClose}
      className="!max-w-[720px] max-h-[calc(100dvh-32px)] overflow-hidden [&>.modal-body]:flex [&>.modal-body]:flex-col [&>.modal-body]:max-h-[calc(100dvh-32px)] [&_.modal-body>header]:shrink-0"
    >
      <div className="min-h-0 overflow-auto pr-1">
        <p className="modal-description">
          {project.name} · {project.aspect} · {(durationMs / 1000).toFixed(1)}{" "}
          秒
        </p>
        <div className="export-specs !grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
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
            <span>字幕文件</span>
            <strong>始终附带 SRT</strong>
          </div>
        </div>
        <label className="mt-4 block text-sm">
          画面字幕
          <select
            aria-label="导出字幕模式"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as typeof mode);
              setRequested(null);
            }}
          >
            <option value="sidecar">仅独立 SRT，画面不叠加字幕</option>
            <option value="burn-in">烧录到画面，同时保留独立 SRT</option>
          </select>
        </label>
        <p className="mt-2 text-xs leading-relaxed opacity-70">
          烧录使用当前字幕的字体、颜色和位置。可先在「字幕与翻译」调整样式，再查看实际导出画面。
        </p>
        <section
          className="my-4 rounded-lg border border-white/10 p-3"
          aria-label="导出画面预览"
        >
          <div className="row wrap">
            <label className="grow text-xs">
              预览时间 / 秒
              <input
                aria-label="导出预览秒数"
                type="number"
                step={0.1}
                min={0}
                max={Math.max(0, (durationMs - 1) / 1000)}
                value={+(at / 1000).toFixed(3)}
                onChange={(e) => {
                  setAt(
                    Math.min(
                      Math.max(0, durationMs - 1),
                      Math.max(0, +e.target.value * 1000),
                    ),
                  );
                  setRequested(null);
                }}
              />
            </label>
            <button
              className="button"
              disabled={preview.isFetching || durationMs <= 0}
              onClick={() =>
                requested === at ? void preview.refetch() : setRequested(at)
              }
            >
              {preview.isFetching ? "正在生成真实画面…" : "预览导出画面"}
            </button>
          </div>
          {preview.error && (
            <p role="alert" className="warning mt-3 text-xs">
              {preview.error.message}
            </p>
          )}
          {requested !== null && preview.data && (
            <img
              className="mt-3 max-h-64 w-full rounded bg-black object-contain"
              src={preview.data.image}
              alt="FFmpeg 生成的实际导出字幕与画面"
            />
          )}
          {requested === null && (
            <p className="mt-3 text-xs opacity-60">
              选择时间后生成当前画面。预览不修改工程。
            </p>
          )}
        </section>
        <div className="row wrap">
          <a
            className="button"
            href={"/api/v1/projects/" + project.id + "/edl"}
            download
          >
            <FileText size={15} />
            下载时间线 EDL
          </a>
          <span className="hint">
            <HardDrive size={15} />
            成片保存在本机工程中
          </span>
        </div>
      </div>
      <div className="modal-actions shrink-0">
        <button className="button" onClick={onClose}>
          继续编辑
        </button>
        <button
          className="button primary"
          disabled={blocked || preview.isFetching}
          onClick={() => void onExport(mode)}
        >
          <ArrowUpRight size={16} />
          开始导出
        </button>
      </div>
    </Modal>
  );
}
