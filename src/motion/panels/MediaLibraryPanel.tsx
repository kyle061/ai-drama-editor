import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  FolderOpen,
  Grid2X2,
  Link2,
  List,
  Music,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { getDesktopBridge } from "../desktopBridge";
import type { MotionTimeline } from "../schema";
import type { MotionAssetRecord } from "../../server/motionWorkspace";

export interface WorkspaceMediaAsset {
  id: string;
  name: string;
  kind: "video" | "image" | "audio" | "subtitle";
  src: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  hasAudio?: boolean;
  mode?: "copy" | "linked";
  deduplicated?: boolean;
  missing?: boolean;
  ext: string;
  srtText?: string;
}

export function workspaceMediaAsset(record: MotionAssetRecord): WorkspaceMediaAsset {
  const { probe } = record;
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    src: record.url,
    sizeBytes: probe.sizeBytes,
    durationSec: record.kind === "image" ? 4 : probe.durationSec || undefined,
    width: probe.width || undefined,
    height: probe.height || undefined,
    fps: probe.fps || undefined,
    codec: [probe.videoCodec, probe.audioCodec].filter(Boolean).join("/") || undefined,
    hasAudio: probe.hasAudio,
    mode: record.mode,
    missing: record.missing,
    ext: /\.[^.]+$/.exec(record.name.toLowerCase())?.[0] || "",
  };
}

export interface BatchImportError {
  fileName: string;
  reason: string;
}

const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"]);
const SUB_EXTS = new Set([".srt", ".vtt"]);
const LIBRARY_FILTERS = [
  ["all", "全部"],
  ["video", "视频"],
  ["image", "图片"],
  ["audio", "音频"],
  ["subtitle", "字幕"],
] as const;

export const MEDIA_LIBRARY_DRAG = {
  media: "application/x-clipforge-visual-asset",
  audio: "application/x-clipforge-audio-asset",
  overlay: "application/x-clipforge-overlay-preset",
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export async function uploadMotionFile(file: File) {
  const response = await fetch("/__motion/upload-media", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Motion-File-Name": encodeURIComponent(file.name),
    },
    body: file,
  });
  const data = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : null;
  if (!response.ok || !data?.asset) {
    throw new Error(data?.error || `工作区未能保存素材（HTTP ${response.status}）`);
  }
  return data;
}

export async function tryUploadToDisk(file: File): Promise<{ asset?: WorkspaceMediaAsset; error?: BatchImportError }> {
  try {
    const filePath = getDesktopBridge()?.getMediaFilePath?.(file);
    if (!filePath && file.size > 48 * 1024 * 1024) {
      throw new Error("浏览器导入上限为 48 MB，请用 ClipForge 桌面应用导入该文件。");
    }
    const route = filePath ? "import-media" : "upload-media";
    const response = filePath
      ? await fetch(`/__motion/${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filePath }),
        })
      : undefined;
    const data = filePath
      ? response && response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : null
      : await uploadMotionFile(file);
    if ((filePath && (!response || !response.ok)) || !data?.asset) {
      throw new Error(data?.error || `工作区未能保存素材（HTTP ${response?.status ?? 0}）`);
    }
    return {
      asset: { ...workspaceMediaAsset(data.asset), deduplicated: Boolean(data.deduplicated) },
    };
  } catch (error) {
    return {
      error: {
        fileName: file.name,
        reason: error instanceof Error ? error.message : "媒体解析或落盘失败",
      },
    };
  }
}

async function importBatchFile(file: File): Promise<{ asset?: WorkspaceMediaAsset; error?: BatchImportError }> {
  const ext = /\.[^.]+$/.exec(file.name.toLowerCase())?.[0] ?? "";
  if (!file.size) return { error: { fileName: file.name, reason: "文件为空，无法导入" } };

  if (SUB_EXTS.has(ext)) {
    const text = await file.text();
    if (!text.includes("-->")) {
      return { error: { fileName: file.name, reason: "字幕文件缺少有效时间轴标记" } };
    }
    return {
      asset: {
        id: `ast_sub_${crypto.randomUUID()}`,
        name: file.name,
        kind: "subtitle",
        src: "",
        sizeBytes: file.size,
        ext,
        srtText: text,
      },
    };
  }

  if (VIDEO_EXTS.has(ext) || IMAGE_EXTS.has(ext) || AUDIO_EXTS.has(ext)) {
    return tryUploadToDisk(file);
  }

  return { error: { fileName: file.name, reason: `不支持的文件格式（${ext || "无扩展名"}）` } };
}

export const MediaLibraryPanel = React.memo(function MediaLibraryPanel({
  timeline,
  assets,
  importErrors,
  onAssetsAdded,
  onAssetRelinked,
  onRefreshAssets,
  onAddAssetToTimeline,
  onImportSrtAsset,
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
  onAssetRelinked: () => void;
  onRefreshAssets: () => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof LIBRARY_FILTERS)[number][0]>("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [importing, setImporting] = useState("");
  const importingRef = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [folderAction, setFolderAction] = useState<"link" | "relink" | null>(null);
  const [restoredCount, setRestoredCount] = useState(0);
  const [relinkId, setRelinkId] = useState<string | null>(null);
  const [relinkPath, setRelinkPath] = useState("");
  const [relinking, setRelinking] = useState(false);
  const desktop = getDesktopBridge();
  const inputRef = useRef<HTMLInputElement>(null);
  const missingReferences = assets.filter((asset) => asset.missing && asset.mode === "linked");

  const usedSrcs = useMemo(() => {
    const set = new Set<string>();
    timeline.mediaTrack.forEach((m) => set.add(m.src));
    timeline.audioTracks.forEach((a) => set.add(a.src));
    timeline.canvasOverlays?.forEach(({ imageSrc }) => {
      if (imageSrc) set.add(imageSrc);
    });
    timeline.motionTrack.forEach((clip) => {
      if (clip.sfx?.src) set.add(clip.sfx.src);
      if (clip.component === "PipOverlay") set.add(clip.props.mediaSrc);
    });
    return set;
  }, [timeline.mediaTrack, timeline.audioTracks, timeline.canvasOverlays, timeline.motionTrack]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((asset) =>
      (filter === "all" || asset.kind === filter) && (!q ||
        asset.name.toLowerCase().includes(q) ||
        asset.kind.includes(q) ||
        asset.ext.includes(q) ||
        (asset.codec || "").toLowerCase().includes(q)),
    );
  }, [assets, filter, query]);

  const processBatch = async (files: File[]) => {
    if (!files.length || importingRef.current) return;
    importingRef.current = true;
    const valid = new Map<string, WorkspaceMediaAsset>();
    const errors: BatchImportError[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setImporting(`正在导入 ${index + 1}/${files.length}`);
        try {
          const outcome = await importBatchFile(file);
          if (outcome.asset) valid.set(outcome.asset.id, outcome.asset);
          if (outcome.error) errors.push(outcome.error);
        } catch {
          errors.push({ fileName: file.name, reason: "无法读取文件" });
        }
      }
      onAssetsAdded([...valid.values()], errors);
      if (valid.size > 0) {
        setFilter("all");
        setQuery("");
      }
    } finally {
      setImporting("");
      importingRef.current = false;
    }
  };

  const handleFolder = async (action: "link" | "relink") => {
    if (folderAction || relinking) return;
    setFolderAction(action);
    setRestoredCount(0);
    let selectedPath = folderPath.trim();
    try {
      if (desktop?.openMediaFolder) selectedPath = await desktop.openMediaFolder() ?? "";
      if (!selectedPath) return;
      const repairing = action === "relink";
      const res = await fetch(repairing ? "/__motion/assets/relink-folder" : "/__motion/link-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(repairing
          ? { source: selectedPath, ids: missingReferences.map((asset) => asset.id) }
          : { folderPath: selectedPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        onAssetsAdded([], [{ fileName: selectedPath || "引用文件夹", reason: data.error || "文件夹链接失败" }]);
      } else {
        const linked: WorkspaceMediaAsset[] = (data.linked || []).map(workspaceMediaAsset);
        const errs: BatchImportError[] = (data.errors || []).map((e: { file: string; error: string }) => ({
          fileName: e.file,
          reason: e.error,
        }));
        onAssetsAdded(linked, errs);
        setFolderPath("");
        if (repairing && linked.length) {
          setRestoredCount(linked.length);
          onAssetRelinked();
        } else if (linked.length) {
          setFilter("all");
          setQuery("");
        }
      }
    } catch {
      onAssetsAdded([], [{ fileName: selectedPath || "引用文件夹", reason: "无法读取此文件夹，请检查路径和访问权限。" }]);
    } finally {
      setFolderAction(null);
    }
  };

  const handleRelink = async (asset: WorkspaceMediaAsset, source?: string) => {
    if (relinking || folderAction) return;
    setRelinking(true);
    try {
      const filePath = source?.trim() || (await desktop?.openMediaFile())?.filePath;
      if (!filePath) return;
      const res = await fetch("/__motion/assets/relink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetId: asset.id, filePath }),
      });
      const data = await res.json();
      if (!res.ok || !data.asset) throw new Error(data.error || "素材恢复失败。");
      onAssetsAdded([workspaceMediaAsset(data.asset)], []);
      onAssetRelinked();
      setRelinkId(null);
      setRelinkPath("");
    } catch (error) {
      onAssetsAdded([], [{ fileName: asset.name, reason: error instanceof Error ? error.message : "素材恢复失败。" }]);
    } finally {
      setRelinking(false);
    }
  };

  return (
    <div
      className="media-library-panel"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = importingRef.current ? "none" : "copy";
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragOver(false);
        void processBatch(Array.from(event.dataTransfer.files));
      }}
    >
      <button
        type="button"
        className={`apple-dropzone ${dragOver ? "active" : ""}`}
        disabled={Boolean(importing)}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={16} />
        <span>
          <strong>{importing || "导入素材"}</strong>
          <span>可拖入多个文件</span>
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        aria-label="选择要导入的素材"
        multiple
        accept="video/*,image/*,audio/*,.srt,.vtt"
        hidden
        onChange={(event) => {
          void processBatch(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />

      <div className="media-library-toolbar">
        <div className="asset-filter-group" role="group" aria-label="素材类型">
          {LIBRARY_FILTERS.map(([value, label]) => (
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="asset-filter-group" role="group" aria-label="素材显示方式">
          <button type="button" aria-label="缩略图" title="缩略图" aria-pressed={view === "grid"} onClick={() => setView("grid")}>
            <Grid2X2 size={13} />
          </button>
          <button
            type="button"
            aria-label="刷新素材状态"
            title="刷新素材状态"
            disabled={Boolean(folderAction) || relinking}
            onClick={() => void onRefreshAssets()}
          >
            <RefreshCw size={13} />
          </button>
          <button type="button" aria-label="列表" title="列表" aria-pressed={view === "list"} onClick={() => setView("list")}>
            <List size={13} />
          </button>
        </div>
      </div>

      <div className="director-locator-input">
        <Search size={13} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索素材"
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

      <div className={`media-asset-list ${view === "grid" ? "is-grid" : ""}`}>
        {filtered.length === 0 ? (
          <p className="motion-empty-tip">
            {assets.length ? "没有符合条件的素材。" : "将素材拖到这里开始整理。"}
          </p>
        ) : (
          filtered.map((asset) => {
            const inUse = asset.src ? usedSrcs.has(asset.src) : false;
            return (
              <div
                key={asset.id}
                className="media-asset-card"
                draggable={asset.kind !== "subtitle" && !asset.missing}
                onDragStart={(event) => {
                  const type = MEDIA_LIBRARY_DRAG[asset.kind === "audio" ? "audio" : "media"];
                  event.dataTransfer.setData(type, asset.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
              >
                <div className="media-asset-thumb">
                  {asset.missing ? (
                    <Link2 size={18} />
                  ) : asset.kind === "image" ? (
                    <img src={asset.src} alt="" loading="lazy" draggable={false} />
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
                    {asset.codec || asset.ext.replace(".", "").toUpperCase()}
                    {asset.width && asset.height
                      ? ` · ${asset.width}×${asset.height}`
                      : ""}
                    {asset.durationSec ? ` · ${asset.durationSec}s` : ""} ·{" "}
                    {formatBytes(asset.sizeBytes)}
                    {asset.mode === "linked" ? " · 只读链接" : asset.mode === "copy" ? " · 已落盘" : ""}
                    {asset.deduplicated ? " · 指纹去重" : ""}
                  </span>
                  {asset.missing && (
                    <div className="row" style={{ gap: 4, marginTop: 4 }}>
                      {desktop ? (
                        <button
                          type="button"
                          className="button subtle small"
                          disabled={relinking || Boolean(folderAction)}
                          onClick={() => void handleRelink(asset)}
                        >
                          <Link2 size={12} /> {asset.mode === "copy" ? "选择原文件恢复" : "定位原素材"}
                        </button>
                      ) : relinkId === asset.id ? (
                        <>
                          <input
                            type="text"
                            className="captions-term-input"
                            value={relinkPath}
                            onChange={(e) => setRelinkPath(e.target.value)}
                            placeholder={asset.mode === "copy" ? "输入原文件的完整路径" : "输入新路径重新链接…"}
                          />
                          <button
                            type="button"
                            className="button primary small"
                            disabled={relinking || Boolean(folderAction) || !relinkPath.trim()}
                            onClick={() => void handleRelink(asset, relinkPath)}
                          >
                            确认
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="button subtle small"
                          onClick={() => {
                            setRelinkPath("");
                            setRelinkId(asset.id);
                          }}
                        >
                          <Link2 size={12} /> {asset.mode === "copy" ? "恢复原素材" : "离线 · 重新链接"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="button small media-add-button"
                  disabled={asset.missing}
                  aria-label={`${asset.kind === "subtitle" ? "导入字幕" : "添加到时间线"} ${asset.name}`}
                  title={asset.kind === "subtitle" ? "导入字幕并自动分镜" : "添加到时间线"}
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
      <div className="media-folder-tools">
        {!desktop?.openMediaFolder && (
          <input
            type="text"
            className="captions-term-input"
            value={folderPath}
            onChange={(event) => setFolderPath(event.target.value)}
            placeholder="本机素材文件夹路径"
            aria-label="链接本地只读素材文件夹路径"
          />
        )}
        <button
          type="button"
          className="button subtle small"
          disabled={Boolean(folderAction) || relinking || (!desktop?.openMediaFolder && !folderPath.trim())}
          onClick={() => void handleFolder("link")}
          title="素材保留在原文件夹，以只读方式加入工作区"
        >
          <FolderOpen size={13} /> {folderAction === "link" ? "正在读取文件夹…" : "引用文件夹"}
        </button>
        {missingReferences.length > 0 && (
          <button
            type="button"
            className="button subtle small"
            disabled={Boolean(folderAction) || relinking || (!desktop?.openMediaFolder && !folderPath.trim())}
            onClick={() => void handleFolder("relink")}
            title="选择搬移后的目录，恢复内容相同的离线引用"
          >
            <Link2 size={13} /> {folderAction === "relink" ? "正在核对素材…" : "恢复离线引用"}
          </button>
        )}
        {restoredCount > 0 && <span className="text-xs text-[var(--muted)]" role="status">已恢复 {restoredCount} 项只读引用</span>}
      </div>
    </div>
  );
});
