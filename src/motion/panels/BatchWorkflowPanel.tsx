import { useCallback, useEffect, useRef, useState } from "react";
import { getDesktopBridge, type RenderProgressPayload } from "../desktopBridge";
import type { BatchQueueAction, BatchQueueJob } from "../exportQueue";
import type { VersionTarget } from "../versions";
import { Modal } from "../../ui/Modal";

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
  onRunSingleExportJob: (job: BatchQueueJob) => Promise<void>;
  renderProgress: RenderProgressPayload | null;
}) {
  const desktop = getDesktopBridge();
  const [downloadJobs, setDownloadJobs] = useState<BatchQueueJob[]>([]);
  const [mp4Jobs, setMp4Jobs] = useState<BatchQueueJob[]>([]);
  const jobs = [...mp4Jobs, ...downloadJobs].sort((a, b) => a.queuedAt - b.queuedAt);
  const queuedJob = jobs.find((job) => job.status === "queued");
  const running = jobs.some((job) => job.status === "running");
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
  const queueRequest = useRef(0);
  const queueResponse = useRef(0);
  const changeQueue = useCallback(async (input: BatchQueueAction) => {
    if (!desktop) return [];
    const request = ++queueRequest.current;
    const saved = await desktop.changeBatchExportQueue(input);
    if (request > queueResponse.current) {
      queueResponse.current = request;
      setMp4Jobs(saved);
    }
    return saved;
  }, [desktop]);

  useEffect(() => {
    if (!open || !desktop) return;
    void changeQueue({ action: "list" }).catch(() => setError("无法读取已保存的导出队列。"));
  }, [open, desktop, changeQueue]);

  useEffect(() => {
    if (!running || active.current || !desktop) return;
    const timer = window.setInterval(() => {
      void changeQueue({ action: "list" }).then((saved) => {
        if (!saved.some((job) => job.status === "running")) setLogRefresh((value) => value + 1);
      }).catch(() => setError("无法刷新导出队列。"));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, desktop, changeQueue]);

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
    if (!enabled || active.current || running) return;
    if (!queuedJob) {
      setEnabled(false);
      return;
    }
    active.current = queuedJob.id;
    const updateDownload = (patch: Partial<BatchQueueJob>) => setDownloadJobs((previous) =>
      previous.map((item) => item.id === queuedJob.id ? { ...item, ...patch } : item));
    const run = async () => {
      try {
        if (queuedJob.format === "mp4") {
          try {
            await onRunSingleExportJob(queuedJob);
          } catch (cause) {
            const saved = await changeQueue({ action: "list" });
            const status = saved.find(({ id }) => id === queuedJob.id)?.status;
            if (status !== "failed" && status !== "done" && status !== "canceled") throw cause;
            return;
          }
          await changeQueue({ action: "list" });
        } else {
          updateDownload({ status: "running", error: undefined });
          try {
            await onRunSingleExportJob(queuedJob);
            updateDownload({ status: "done" });
          } catch (cause) {
            updateDownload({ status: "failed", error: cause instanceof Error ? cause.message : "导出失败。" });
          }
        }
      } catch (cause) {
        setEnabled(false);
        setError(cause instanceof Error ? cause.message : "无法更新导出队列。");
      } finally {
        active.current = null;
        setLogRefresh((previous) => previous + 1);
      }
    };
    void run();
  }, [enabled, queuedJob, running, onRunSingleExportJob, changeQueue]);

  const addJob = async () => {
    if (adding) return;
    setAdding(true);
    setError("");
    try {
      const { target, title: projectTitle } = await getSavedTarget(selectedProjectId);
      const title = format === "mp4" ? `${projectTitle} · ${resolution} · ${fps} fps` : projectTitle;
      const settings = { title, target, resolution, fps, lufsTarget };
      if (format === "mp4") {
        await changeQueue({ action: "add", ...settings });
      } else {
        setDownloadJobs((previous) => [...previous, {
          id: `job_${crypto.randomUUID()}`, ...settings, format, queuedAt: Date.now(), status: "queued",
        }]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法锁定要导出的工程版本。");
    } finally {
      setAdding(false);
    }
  };

  const changeJob = async (job: BatchQueueJob, action: "cancel" | "retry") => {
    setError("");
    try {
      if (job.format === "mp4") {
        await changeQueue({ action, id: job.id });
      } else {
        setDownloadJobs((previous) => previous.map((item) => item.id === job.id
          ? { ...item, status: action === "cancel" ? "canceled" : "queued", error: undefined } : item));
      }
      if (action === "retry") setEnabled(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法更新导出任务。");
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
            <button type="button" className="button primary small" disabled={enabled || running || !queuedJob}
              onClick={() => { setError(""); setEnabled(true); }}>启动队列</button>
          </div>
          <ul className="qc-finding-list">
            {jobs.map((job) => {
              const status = job.status === "queued" && active.current === job.id ? "running" : job.status;
              return (
                <li key={job.id} className={`qc-finding ${status === "failed" ? "blocker" : status === "done" ? "pass" : "warning"}`}>
                  <div className="row between wrap">
                    <strong>{job.title} · {job.format.toUpperCase()}</strong>
                    <span>{{
                      queued: "排队中", running: job.format === "mp4" ? renderProgress?.stage ?? "正在准备导出…" : "正在导出…",
                      done: "已完成", failed: "失败", canceled: "已取消",
                    }[status]}</span>
                    {status === "queued" && (
                      <button type="button" className="button subtle small"
                        onClick={() => void changeJob(job, "cancel")}>取消</button>
                    )}
                    {status === "running" && job.format === "mp4" && renderProgress && desktop?.cancelRender && (
                      <button type="button" className="button subtle small" onClick={() => void desktop.cancelRender?.()}>取消</button>
                    )}
                    {(status === "failed" || status === "canceled") && (
                      <button type="button" className="button subtle small"
                        onClick={() => void changeJob(job, "retry")}>重试此版本</button>
                    )}
                    {job.outputPath && <button type="button" className="button subtle small" onClick={() =>
                      void desktop?.revealInFolder(job.outputPath!)
                    }>打开所在位置</button>}
                  </div>
                  {job.error && <p role="alert">{job.error}</p>}
                </li>
              );
            })}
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
