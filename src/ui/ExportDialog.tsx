import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Film } from "lucide-react";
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
    <Modal title="导出视频" onClose={onClose} className="studio-export-dialog">
      <div className="studio-export-content">
        <div className="studio-export-summary">
          <Film size={17} aria-hidden="true" />
          <strong>{project.name}</strong>
          <span>
            {project.aspect} · {(durationMs / 1000).toFixed(1)} 秒
          </span>
        </div>
        <div className="studio-export-layout">
          <section className="studio-export-preview" aria-label="导出画面预览">
            <div className="studio-export-stage" aria-busy={preview.isFetching}>
              {requested !== null && preview.data ? (
                <img src={preview.data.image} alt="实际导出画面" />
              ) : (
                <p>
                  {preview.isFetching
                    ? "正在生成导出预览…"
                    : "在导出前检查指定时间的画面。"}
                </p>
              )}
            </div>
            <div className="tool-action-bar">
              <label className="tool-inline-field">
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
                {preview.isFetching ? "正在生成…" : "预览导出画面"}
              </button>
            </div>
            {preview.error && (
              <p role="alert" className="warning tool-hint">
                {preview.error.message}
              </p>
            )}
          </section>
          <section className="studio-export-config" aria-label="输出设置">
            <dl className="studio-export-specs">
              <div>
                <dt>视频格式</dt>
                <dd>MP4 · H.264</dd>
              </div>
              <div>
                <dt>画质</dt>
                <dd>1080p · {project.fps} fps</dd>
              </div>
              <div>
                <dt>音频</dt>
                <dd>AAC · 48 kHz</dd>
              </div>
              <div>
                <dt>字幕文件</dt>
                <dd>始终附带 SRT</dd>
              </div>
            </dl>
            <label>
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
            <p className="tool-hint">
              烧录使用当前字幕的字体、颜色和位置。成片保存在工程中。
            </p>
            <a
              className="button"
              href={"/api/v1/projects/" + project.id + "/edl"}
              download
            >
              <FileText size={15} />
              下载时间线 EDL
            </a>
          </section>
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
          <Download size={16} />
          开始导出
        </button>
      </div>
    </Modal>
  );
}
