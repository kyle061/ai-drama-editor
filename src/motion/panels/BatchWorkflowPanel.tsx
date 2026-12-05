import { useEffect, useRef, useState } from "react";
import { getDesktopBridge, type RenderProgressPayload } from "../desktopBridge";
import type { VersionTarget } from "../versions";
import { Modal } from "../../ui/Modal";

export interface BatchQueueJob {
  id: string;
  title: string;
  target: VersionTarget;
  format: "mp4" | "srt" | "edl";
  resolution: "720p" | "1080p" | "4k";
  fps: 24 | 30 | 60;
  lufsTarget: number;
  status: "queued" | "running" | "done" | "failed" | "canceled";
  error?: string;
  outputPath?: string;
}

interface ProvenanceRecord {
  id: string;
  timestamp: string;
  projectId: string;
  summary: string;
  durationMs?: number;
  meta?: {
    state?: string;
    file?: string;
    error?: string;
    findings?: number;
  };
}

export function BatchWorkflowPanel({
  open, onClose, projects, projectId, lufsTarget, getSavedTarget, onRunSingleExportJob, renderProgress,
}: {
  open: boolean;
  onClose: () => void;
  projects: ReadonlyArray<{ id: string; title: string }>;
  projectId: string;
  lufsTarget: number;
  getSavedTarget: (id: string) => Promise<{ target: VersionTarget; title: string }>;
  onRunSingleExportJob: (job: BatchQueueJob) => Promise<{ canceled?: boolean; outputPath?: string }>;
  renderProgress: RenderProgressPayload | null;
}) {
  const desktop = getDesktopBridge();
  const [jobs, setJobs] = useState<BatchQueueJob[]>([]);
  const [logs, setLogs] = useState<ProvenanceRecord[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [adding, setAdding] = useState(false);
  const [projectSelection, setProjectSelection] = useState("");
  const selectedProject = projects.find((project) => project.id === projectSelection);
  const selectedProjectId = selectedProject?.id ?? projectId;
  const logTitle = selectedProject && selectedProject.id !== projectId
    ? `${selectedProject.title} · 制作记录` : "当前工程制作记录";
  const [error, setError] = useState("");
  const [logRefresh, setLogRefresh] = useState(0);
  const [format, setFormat] = useState<BatchQueueJob["format"]>(desktop ? "mp4" : "srt");
  const [resolution, setResolution] = useState<BatchQueueJob["resolution"]>("1080p");
  const [fps, setFps] = useState<BatchQueueJob["fps"]>(30);
  const active = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch("/__motion/provenance", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("无法读取生产记录。");
        const data = await res.json();
        if (!controller.signal.aborted) setLogs(Array.isArray(data.logs) ? data.logs : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("无法读取生产记录。");
      });
    return () => controller.abort();
  }, [open, logRefresh]);

  useEffect(() => {
    if (!enabled || active.current) return;
    const job = jobs.find((item) => item.status === "queued");
    if (!job) {
      setEnabled(false);
      return;
    }
    active.current = job.id;
    const update = (patch: Partial<BatchQueueJob>) => setJobs((previous) =>
      previous.map((item) => item.id === job.id ? { ...item, ...patch } : item));
    update({ status: "running", error: undefined });
    const finish = (patch: Partial<BatchQueueJob>) => {
      active.current = null;
      update(patch);
      setLogRefresh((previous) => previous + 1);
    };
    void onRunSingleExportJob(job).then((result) => {
      finish({ status: result.canceled ? "canceled" : "done", outputPath: result.outputPath });
    }).catch((cause: unknown) => {
      finish({ status: "failed", error: cause instanceof Error ? cause.message : "导出失败。" });
    });
  }, [enabled, jobs, onRunSingleExportJob]);

  const addJob = async () => {
    if (adding) return;
    setAdding(true);
    setError("");
    try {
      const { target, title: projectTitle } = await getSavedTarget(selectedProjectId);
      const title = format === "mp4" ? `${projectTitle} · ${resolution} · ${fps} fps` : projectTitle;
      setJobs((previous) => [...previous, {
        id: `job_${crypto.randomUUID()}`, title, target, format, resolution, fps, lufsTarget, status: "queued",
      }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法锁定要导出的工程版本。");
    } finally {
      setAdding(false);
    }
  };

  if (!open) return null;
  return (
    <Modal title="批量导出与制作记录" onClose={onClose} className="studio-export-dialog">
      <div className="projects-modal-body">
        {error && <p role="alert" className="warning">{error}</p>}
        <section className="captions-options-box" aria-label="导出队列">
          <div className="row wrap" style={{ gap: 8 }}>
            <select className="apple-select small" aria-label="要导出的工程" value={selectedProjectId}
              onChange={(event) => setProjectSelection(event.target.value)}>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.title}{project.id === projectId ? "（当前）" : ""}</option>
              ))}
            </select>
            <select className="apple-select small" aria-label="批量导出格式" value={format}
              onChange={(event) => setFormat(event.target.value as BatchQueueJob["format"])}>
              {desktop && <option value="mp4">MP4 成片</option>}
              <option value="srt">SRT 字幕</option>
              <option value="edl">EDL 2.0 工程</option>
            </select>
            {format === "mp4" && (
              <>
                <select className="apple-select small" aria-label="批量导出分辨率" value={resolution}
                  onChange={(event) => setResolution(event.target.value as BatchQueueJob["resolution"])}>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                  <option value="4k">4K</option>
                </select>
                <select className="apple-select small" aria-label="批量导出帧率" value={fps}
                  onChange={(event) => setFps(Number(event.target.value) as BatchQueueJob["fps"])}>
                  <option value={24}>24 fps</option>
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
              </>
            )}
            <button type="button" className="button small" disabled={adding || !selectedProjectId} onClick={() => void addJob()}>加入队列</button>
            <button type="button" className="button primary small" disabled={enabled || !jobs.some((job) => job.status === "queued")}
              onClick={() => setEnabled(true)}>启动队列</button>
          </div>
          <ul className="qc-finding-list">
            {jobs.map((job) => (
              <li key={job.id} className={`qc-finding ${job.status === "failed" ? "blocker" : job.status === "done" ? "pass" : "warning"}`}>
                <div className="row between wrap">
                  <strong>{job.title} · {job.format.toUpperCase()}</strong>
                  <span>{{
                    queued: "排队中", running: job.format === "mp4" ? renderProgress?.stage ?? "正在准备导出…" : "正在导出…",
                    done: "已完成", failed: "失败", canceled: "已取消",
                  }[job.status]}</span>
                  {job.status === "queued" && (
                    <button type="button" className="button subtle small" onClick={() =>
                      setJobs((previous) => previous.map((item) => item.id === job.id && item.status === "queued"
                        ? { ...item, status: "canceled" } : item))
                    }>取消</button>
                  )}
                  {job.status === "running" && job.format === "mp4" && renderProgress && desktop?.cancelRender && (
                    <button type="button" className="button subtle small" onClick={() => void desktop.cancelRender?.()}>取消</button>
                  )}
                  {(job.status === "failed" || job.status === "canceled") && (
                    <button type="button" className="button subtle small" onClick={() => {
                      setJobs((previous) => previous.map((item) => item.id === job.id ? { ...item, status: "queued", error: undefined } : item));
                      setEnabled(true);
                    }}>重试此版本</button>
                  )}
                  {job.outputPath && <button type="button" className="button subtle small" onClick={() =>
                    void desktop?.revealInFolder(job.outputPath!)
                  }>打开所在位置</button>}
                </div>
                {job.error && <p role="alert">{job.error}</p>}
              </li>
            ))}
          </ul>
        </section>
        <section className="captions-options-box" aria-label={logTitle}>
          <div className="row between">
            <strong>{logTitle}</strong>
            <button type="button" className="button subtle small" onClick={() => setLogRefresh((value) => value + 1)}>刷新</button>
          </div>
          <ul className="qc-finding-list" style={{ maxHeight: 260, overflowY: "auto" }}>
            {logs.filter((log) => log.projectId === selectedProjectId).map((log) => (
              <li key={log.id} className={`qc-finding ${log.meta?.state === "failed" ? "blocker" : "pass"}`}>
                <div className="row between wrap">
                  <span>{log.summary}</span>
                  <span className="mono">
                    {log.durationMs !== undefined && `${(log.durationMs / 1000).toFixed(1)} 秒 · `}
                    {new Date(log.timestamp).toLocaleTimeString("zh-CN")}
                  </span>
                </div>
                {(log.meta?.file || log.meta?.findings !== undefined) && (
                  <p>{[log.meta.file, log.meta.findings !== undefined && `${log.meta.findings} 项质检提醒`].filter(Boolean).join(" · ")}</p>
                )}
                {log.meta?.error && <p>{log.meta.error}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Modal>
  );
}
