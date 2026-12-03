import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import type { MotionTimeline } from "../schema";

export interface WorkspaceMediaAsset {
  id: string;
  name: string;
  kind: "video" | "image" | "audio" | "subtitle";
  src: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  ext: string;
  srtText?: string;
}

export interface BatchImportError {
  fileName: string;
  reason: string;
}

const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"]);
const SUB_EXTS = new Set([".srt", ".vtt"]);

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

async function inspectMediaFile(
  file: File,
  onTrackObjectUrl: (url: string) => void,
): Promise<{ asset?: WorkspaceMediaAsset; error?: BatchImportError }> {
  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";

  if (file.size === 0) {
    return { error: { fileName: file.name, reason: "文件为空（0 字节），无法导入" } };
  }

  if (SUB_EXTS.has(ext)) {
    const text = await file.text();
    if (!text.includes("-->")) {
      return {
        error: { fileName: file.name, reason: "字幕文件缺少有效时间轴标记 (-->)" },
      };
    }
    return {
      asset: {
        id: `ast_sub_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: file.name,
        kind: "subtitle",
        src: "",
        sizeBytes: file.size,
        ext,
        srtText: text,
      },
    };
  }

  if (IMAGE_EXTS.has(ext)) {
    const url = URL.createObjectURL(file);
    onTrackObjectUrl(url);
    const dims = await new Promise<{ w: number; h: number } | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = url;
    });
    if (!dims) {
      return { error: { fileName: file.name, reason: "图片已损坏或格式不受支持" } };
    }
    return {
      asset: {
        id: `ast_img_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: file.name,
        kind: "image",
        src: url,
        sizeBytes: file.size,
        width: dims.w,
        height: dims.h,
        durationSec: 4,
        ext,
      },
    };
  }

  if (VIDEO_EXTS.has(ext)) {
    const url = URL.createObjectURL(file);
    onTrackObjectUrl(url);
    const meta = await new Promise<{
      w: number;
      h: number;
      dur: number;
    } | null>((resolve) => {
      const vid = document.createElement("video");
      vid.preload = "metadata";
      vid.onloadedmetadata = () =>
        resolve({
          w: vid.videoWidth || 1080,
          h: vid.videoHeight || 1920,
          dur: Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 8,
        });
      vid.onerror = () => resolve(null);
      vid.src = url;
    });
    if (!meta) {
      return { error: { fileName: file.name, reason: "视频解码失败，文件可能已损坏" } };
    }
    return {
      asset: {
        id: `ast_vid_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: file.name,
        kind: "video",
        src: url,
        sizeBytes: file.size,
        width: meta.w,
        height: meta.h,
        durationSec: Number(meta.dur.toFixed(2)),
        ext,
      },
    };
  }

  if (AUDIO_EXTS.has(ext)) {
    const url = URL.createObjectURL(file);
    onTrackObjectUrl(url);
    const dur = await new Promise<number | null>((resolve) => {
      const aud = new Audio();
      aud.preload = "metadata";
      aud.onloadedmetadata = () =>
        resolve(Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : 10);
      aud.onerror = () => resolve(null);
      aud.src = url;
    });
    if (dur === null) {
      return { error: { fileName: file.name, reason: "音频解码失败，文件可能已损坏" } };
    }
    return {
      asset: {
        id: `ast_aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: file.name,
        kind: "audio",
        src: url,
        sizeBytes: file.size,
        durationSec: Number(dur.toFixed(2)),
        ext,
      },
    };
  }

  return {
    error: {
      fileName: file.name,
      reason: `不支持的文件格式 (${ext || "无扩展名"})`,
    },
  };
}

export const MediaLibraryPanel = React.memo(function MediaLibraryPanel({
  timeline,
  assets,
  importErrors,
  onAssetsAdded,
  onAddAssetToTimeline,
  onImportSrtAsset,
  onTrackObjectUrl,
  onOpenDesktopImport,
}: {
  timeline: MotionTimeline;
  assets: WorkspaceMediaAsset[];
  importErrors: BatchImportError[];
  onAssetsAdded: (
    valid: WorkspaceMediaAsset[],
    errors: BatchImportError[],
  ) => void;
  onAddAssetToTimeline: (asset: WorkspaceMediaAsset) => void;
  onImportSrtAsset: (asset: WorkspaceMediaAsset) => void;
  onTrackObjectUrl: (url: string) => void;
  onOpenDesktopImport?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const usedSrcs = useMemo(() => {
    const set = new Set<string>();
    timeline.mediaTrack.forEach((m) => set.add(m.src));
    timeline.audioTracks.forEach((a) => set.add(a.src));
    return set;
  }, [timeline.mediaTrack, timeline.audioTracks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.kind.includes(q) ||
        a.ext.includes(q),
    );
  }, [assets, query]);

  const processBatch = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid: WorkspaceMediaAsset[] = [];
    const errors: BatchImportError[] = [];
    for (const file of Array.from(fileList)) {
      const res = await inspectMediaFile(file, onTrackObjectUrl);
      if (res.asset) valid.push(res.asset);
      if (res.error) errors.push(res.error);
    }
    onAssetsAdded(valid, errors);
  };

  return (
    <div className="media-library-panel">
      {/* Batch Drag-and-Drop Dropzone (F02) */}
      <div
        className={`apple-dropzone ${dragOver ? "active" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void processBatch(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
      >
        <Upload size={16} />
        <div>
          <strong>批量拖入视频 / 图片 / 音频 / SRT</strong>
          <span>默认副本导入，保留原文件完整与修改时间</span>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*,.srt,.vtt"
          hidden
          onChange={(e) => {
            void processBatch(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {onOpenDesktopImport && (
        <button
          type="button"
          className="button subtle small full"
          onClick={onOpenDesktopImport}
        >
          <Upload size={12} /> 桌面端落盘导入（用于 FFmpeg 编码）
        </button>
      )}

      {/* Search Assets */}
      <div className="director-locator-input">
        <Search size={13} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索素材名称、类型或后缀…"
          aria-label="搜索素材库"
        />
      </div>

      {/* Per-File Batch Import Errors */}
      {importErrors.length > 0 && (
        <div className="media-error-box" role="alert">
          {importErrors.map((err, idx) => (
            <div key={`${err.fileName}-${idx}`} className="media-error-row">
              <AlertCircle size={12} />
              <span>
                <strong>{err.fileName}</strong>：{err.reason}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Asset Cards with Thumbnails, Metadata & Usage Status */}
      <div className="media-asset-list">
        {filtered.length === 0 ? (
          <p className="motion-empty-tip">
            暂无已导入素材。拖入本地口播视频、B-roll 图片、配乐或 SRT 字幕，即可一键加入时间线。
          </p>
        ) : (
          filtered.map((asset) => {
            const inUse = asset.src ? usedSrcs.has(asset.src) : false;
            return (
              <div key={asset.id} className="media-asset-card">
                <div className="media-asset-thumb">
                  {asset.kind === "image" ? (
                    <img src={asset.src} alt={asset.name} />
                  ) : asset.kind === "video" ? (
                    <video src={asset.src} muted playsInline preload="metadata" />
                  ) : asset.kind === "audio" ? (
                    <Music size={18} />
                  ) : (
                    <FileText size={18} />
                  )}
                </div>
                <div className="media-asset-info">
                  <div className="media-asset-title">
                    <strong title={asset.name}>{asset.name}</strong>
                    <span className={`usage-pill ${inUse ? "used" : ""}`}>
                      {inUse ? (
                        <>
                          <CheckCircle2 size={10} /> 已使用
                        </>
                      ) : (
                        "未使用"
                      )}
                    </span>
                  </div>
                  <span className="mono media-asset-meta">
                    {asset.ext.replace(".", "").toUpperCase()}
                    {asset.width && asset.height
                      ? ` · ${asset.width}×${asset.height}`
                      : ""}
                    {asset.durationSec ? ` · ${asset.durationSec}s` : ""} ·{" "}
                    {formatBytes(asset.sizeBytes)}
                  </span>
                </div>
                <button
                  type="button"
                  className="button small"
                  title={
                    asset.kind === "subtitle"
                      ? "导入字幕并自动分镜"
                      : "添加到时间线"
                  }
                  onClick={() =>
                    asset.kind === "subtitle"
                      ? onImportSrtAsset(asset)
                      : onAddAssetToTimeline(asset)
                  }
                >
                  <Plus size={12} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});
