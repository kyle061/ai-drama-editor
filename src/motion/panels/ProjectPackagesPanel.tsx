import { Download, FolderArchive, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MotionPackagePreview } from "../../shared/motionProjectPackage";
import { Modal } from "../../ui/Modal";
import type { VersionTarget } from "../versions";

async function packageRequest<T>(action: string, init: RequestInit): Promise<T> {
  const response = await fetch("/__motion/project-packages/" + action, {
    method: "POST", ...init,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "工程包操作失败，请重试。");
  return data as T;
}

function packageIDRequest<T>(action: string, id: string) {
  return packageRequest<T>(action, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function ProjectPackagesPanel({
  getSavedTarget, onImported, onOpen,
}: {
  getSavedTarget: () => Promise<VersionTarget>;
  onImported?: () => Promise<void>;
  onOpen?: (id: string) => void;
}) {
  const canImport = Boolean(onImported && onOpen);
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController>();
  const staged = useRef<string>();
  const [preview, setPreview] = useState<MotionPackagePreview>();
  const [imported, setImported] = useState<{ id: string; title: string }>();
  const [busy, setBusy] = useState("");
  const [includeVersions, setIncludeVersions] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => () => {
    pending.current?.abort();
    if (staged.current) void packageIDRequest("discard", staged.current).catch(() => undefined);
  }, []);

  const exportPackage = async () => {
    setError("");
    setBusy("正在生成工程包…");
    try {
      const { timelineTag, projectId } = await getSavedTarget();
      const result = await packageRequest<{ id: string; title: string }>("export", {
        headers: { "If-Match": timelineTag, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, includeVersions }),
      });
      const link = document.createElement("a");
      const query = new URLSearchParams({ title: result.title });
      link.href = `/__motion/project-packages/download/${result.id}?${query}`;
      link.download = "project.motion.zip";
      document.body.append(link);
      link.click();
      link.remove();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "工程包导出失败。");
    } finally {
      setBusy("");
    }
  };

  const selectFile = async (file: File) => {
    setError("");
    setImported(undefined);
    setBusy("正在校验文件和素材…");
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await packageRequest<MotionPackagePreview>("preview", {
        headers: { "Content-Type": "application/zip" },
        body: file, signal: controller.signal,
      });
      if (controller.signal.aborted) {
        void packageIDRequest("discard", result.id).catch(() => undefined);
        return;
      }
      staged.current = result.id;
      setPreview(result);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "工程包校验失败。");
      }
    } finally {
      pending.current = undefined;
      setBusy("");
    }
  };

  const discard = () => {
    if (busy || !preview) return;
    void packageIDRequest("discard", preview.id).catch(() => undefined);
    staged.current = undefined;
    setPreview(undefined);
    setError("");
  };

  const importPackage = async () => {
    if (!preview) return;
    setError("");
    setBusy("正在保存新工程…");
    try {
      const result = await packageIDRequest<{ project: { id: string; title: string } }>("import", preview.id);
      staged.current = undefined;
      setPreview(undefined);
      setImported(result.project);
      await onImported?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "工程包导入失败。");
    } finally {
      setBusy("");
    }
  };

  return (
    <section aria-label="可迁移工程包" className="workspace-prefs-card">
      <div className="row between wrap gap-2">
        <strong className="row gap-2"><FolderArchive size={15} /> 可迁移工程包</strong>
        <div className="row wrap gap-2">
          <button type="button" className="button small" disabled={!!busy} onClick={() => void exportPackage()}>
            <Download size={14} /> 导出带素材工程包
          </button>
          {canImport && <button type="button" className="button small" disabled={!!busy} onClick={() => fileInput.current?.click()}>
            <Upload size={14} /> 导入工程包
          </button>}
        </div>
        {canImport && <input ref={fileInput} type="file" hidden accept=".zip,application/zip" aria-label="选择工程包"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void selectFile(file);
          }}
        />}
      </div>
      <label className="row gap-2">
        <input type="checkbox" checked={includeVersions} disabled={!!busy}
          onChange={(event) => setIncludeVersions(event.target.checked)} />
        包含保存的版本
      </label>
      {!preview && busy && <p role="status">{busy}</p>}
      {!preview && error && <p className="warning" role="alert">{error}</p>}
      {imported && (
        <div className="row between wrap gap-2" role="status">
          <span>已导入「{imported.title}」</span>
          <button type="button" className="button small primary" onClick={() => onOpen?.(imported.id)}>
            打开导入工程
          </button>
        </div>
      )}
      {preview && (
        <Modal title="导入工程包" onClose={discard} className="studio-export-dialog">
          <div className="flex flex-col gap-3 text-sm">
            <strong>{preview.title}</strong>
            <p>{preview.width} × {preview.height} · {preview.fps} fps · {preview.durationSec.toFixed(2)} 秒</p>
            <h3 className="font-semibold">{preview.media.length} 项素材 · {formatSize(preview.media.reduce((sum, item) => sum + item.bytes, 0))}</h3>
            {preview.media.length > 0 && (
              <ul className="projects-list" aria-label="素材清单">
                {preview.media.map((item) => (
                  <li key={item.file} className="project-row-card">
                    <strong className="min-w-0 break-all">{item.name}</strong>
                    <span className="shrink-0">{formatSize(item.bytes)}</span>
                  </li>
                ))}
              </ul>
            )}
            {preview.versions.length > 0 && (
              <details>
                <summary className="cursor-pointer font-semibold">{preview.versions.length} 个保存的版本</summary>
                <ul className="projects-list" aria-label="版本清单">
                  {preview.versions.map((version) => (
                    <li key={version.id} className="project-row-card">
                      <strong className="min-w-0 break-all">{version.reason}</strong>
                      <time dateTime={version.createdAt} className="shrink-0">
                        {new Date(version.createdAt).toLocaleString("zh-CN")}
                      </time>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p>{preview.nameConflict ? "存在同名项目，新工程将自动编号。" : "工程包将保存到项目列表。"}</p>
            {busy && <p role="status">{busy}</p>}
            {error && <p className="warning" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="button subtle" disabled={!!busy} onClick={discard}>取消</button>
              <button type="button" className="button primary" disabled={!!busy} onClick={() => void importPackage()}>
                导入为新工程
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
