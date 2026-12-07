import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Square,
  XCircle,
} from "lucide-react";
import {
  buildSealedProAssistantCommand,
  createProducerBatchQueue,
  extractTemplateFromReferenceVideo,
  getMobileMonitorSnapshot,
  type ProducerWorkbenchState,
} from "../../shared/aduDirectorP3";

export interface BatchQueueJob {
  id: string;
  title: string;
  format: "mp4" | "srt" | "edl";
  resolution: "720p" | "1080p" | "4k";
  fps: 24 | 30 | 60;
  status: "queued" | "running" | "done" | "failed" | "canceled";
  progress: number;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface ProvenanceRecord {
  id: string;
  timestamp: string;
  projectId: string;
  stage: string;
  summary: string;
  durationMs?: number;
}

export const BatchWorkflowPanel = React.memo(function BatchWorkflowPanel({
  projectTitle,
  onRunSingleExportJob,
}: {
  projectTitle: string;
  onRunSingleExportJob: (job: BatchQueueJob) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [concurrency, setConcurrency] = useState<number>(2);
  const [jobs, setJobs] = useState<BatchQueueJob[]>([]);
  const [logs, setLogs] = useState<ProvenanceRecord[]>([]);
  const [newFormat, setNewFormat] = useState<BatchQueueJob["format"]>("mp4");
  const [newRes, setNewRes] = useState<BatchQueueJob["resolution"]>("1080p");
  const [newFps, setNewFps] = useState<BatchQueueJob["fps"]>(30);
  const [producerCsv, setProducerCsv] = useState(
    "静安店,上海,开业8折\n徐汇店,上海,买一送一\n朝阳店,北京,新品上市",
  );
  const [producerState, setProducerState] = useState<ProducerWorkbenchState | null>(null);
  const [sealedCmd, setSealedCmd] = useState<string | null>(null);
  const canceledRef = useRef<Set<string>>(new Set());
  const activeCountRef = useRef(0);

  const loadProvenance = async () => {
    try {
      const res = await fetch("/__motion/provenance");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.logs)) setLogs(data.logs);
    } catch {
      // offline mode
    }
  };

  useEffect(() => {
    void loadProvenance();
  }, []);

  const addJob = () => {
    const job: BatchQueueJob = {
      id: `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`,
      title: `${projectTitle} (${newRes} · ${newFps}fps · ${newFormat.toUpperCase()})`,
      format: newFormat,
      resolution: newRes,
      fps: newFps,
      status: "queued",
      progress: 0,
    };
    setJobs((prev) => [job, ...prev]);
  };

  const pumpQueue = (currentJobs: BatchQueueJob[]) => {
    const limit = Math.max(1, Math.min(4, concurrency));
    const queued = currentJobs.filter((j) => j.status === "queued");
    for (const job of queued) {
      if (activeCountRef.current >= limit) break;
      activeCountRef.current++;
      canceledRef.current.delete(job.id);
      setJobs((prev) =>
        prev.map((x) =>
          x.id === job.id
            ? {
                ...x,
                status: "running",
                progress: 25,
                error: undefined,
                startedAt: new Date().toISOString(),
              }
            : x,
        ),
      );

      void (async () => {
        try {
          const result = await onRunSingleExportJob(job);
          if (canceledRef.current.has(job.id)) {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === job.id ? { ...x, status: "canceled", progress: 0 } : x,
              ),
            );
          } else if (result.ok) {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === job.id
                  ? {
                      ...x,
                      status: "done",
                      progress: 100,
                      finishedAt: new Date().toISOString(),
                    }
                  : x,
              ),
            );
            void loadProvenance();
          } else {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === job.id
                  ? {
                      ...x,
                      status: "failed",
                      error: result.error || "导出任务执行失败",
                    }
                  : x,
              ),
            );
          }
        } catch (err) {
          setJobs((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: "failed",
                    error: err instanceof Error ? err.message : "任务异常",
                  }
                : x,
            ),
          );
        } finally {
          activeCountRef.current = Math.max(0, activeCountRef.current - 1);
          setJobs((latest) => {
            setTimeout(() => pumpQueue(latest), 0);
            return latest;
          });
        }
      })();
    }
  };

  const cancelJob = (id: string) => {
    canceledRef.current.add(id);
    setJobs((prev) =>
      prev.map((j) =>
        j.id === id && (j.status === "queued" || j.status === "running")
          ? { ...j, status: "canceled", progress: 0 }
          : j,
      ),
    );
  };

  const retryJob = (id: string) => {
    setJobs((prev) => {
      const next = prev.map((j) =>
        j.id === id
          ? { ...j, status: "queued" as const, progress: 0, error: undefined }
          : j,
      );
      setTimeout(() => pumpQueue(next), 0);
      return next;
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Batch Queue Section (F12 P2) */}
      <div className="captions-options-box">
        <div className="row between" style={{ marginBottom: 6 }}>
          <strong style={{ fontSize: 13 }}>
            <Layers size={13} style={{ verticalAlign: -2 }} /> 批量渲染与导出队列
          </strong>
          <label className="row" style={{ gap: 6, fontSize: 12 }}>
            <span>并发上限</span>
            <select
              className="apple-select small"
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value) || 1)}
            >
              <option value={1}>1 路并发</option>
              <option value={2}>2 路并发</option>
              <option value={3}>3 路并发</option>
              <option value={4}>4 路并发</option>
            </select>
          </label>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <select
            className="apple-select small"
            value={newFormat}
            onChange={(e) => setNewFormat(e.target.value as BatchQueueJob["format"])}
          >
            <option value="mp4">MP4 成片</option>
            <option value="srt">SRT 字幕</option>
            <option value="edl">EDL 2.0 工程</option>
          </select>
          <select
            className="apple-select small"
            value={newRes}
            onChange={(e) => setNewRes(e.target.value as BatchQueueJob["resolution"])}
          >
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
            <option value="4k">4K</option>
          </select>
          <select
            className="apple-select small"
            value={newFps}
            onChange={(e) => setNewFps(Number(e.target.value) as BatchQueueJob["fps"])}
          >
            <option value={24}>24 fps</option>
            <option value={30}>30 fps</option>
            <option value={60}>60 fps</option>
          </select>
          <button type="button" className="button small" onClick={addJob}>
            <Plus size={12} /> 加入队列
          </button>
          <button
            type="button"
            className="button primary small"
            disabled={!jobs.some((j) => j.status === "queued")}
            onClick={() => pumpQueue(jobs)}
          >
            <Play size={12} /> 启动队列
          </button>
        </div>

        {jobs.length === 0 ? (
          <p className="motion-empty-tip" style={{ marginTop: 8 }}>
            暂无批量任务。可添加多组分辨率/格式导出任务并按并发上限自动调度，支持单独取消与失败重试。
          </p>
        ) : (
          <ul className="qc-finding-list" style={{ marginTop: 8 }}>
            {jobs.map((job) => (
              <li
                key={job.id}
                className={`qc-finding ${
                  job.status === "failed"
                    ? "blocker"
                    : job.status === "done"
                      ? "pass"
                      : "warning"
                }`}
              >
                <div className="row between">
                  <strong style={{ fontSize: 12 }}>{job.title}</strong>
                  <div className="row" style={{ gap: 4 }}>
                    <span className="mono" style={{ fontSize: 11 }}>
                      {job.status === "queued" && "排队中"}
                      {job.status === "running" && `执行中 ${job.progress}%`}
                      {job.status === "done" && (
                        <>
                          <CheckCircle2 size={11} /> 已完成
                        </>
                      )}
                      {job.status === "failed" && (
                        <>
                          <XCircle size={11} /> 失败
                        </>
                      )}
                      {job.status === "canceled" && "已取消"}
                    </span>
                    {(job.status === "queued" || job.status === "running") && (
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => cancelJob(job.id)}
                      >
                        <Square size={10} /> 取消
                      </button>
                    )}
                    {(job.status === "failed" || job.status === "canceled") && (
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => retryJob(job.id)}
                      >
                        <RotateCcw size={10} /> 重试
                      </button>
                    )}
                  </div>
                </div>
                {job.error && (
                  <p style={{ margin: "4px 0 0", fontSize: 11 }}>{job.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Production Provenance Run Log (F12 P1) */}
      <div className="captions-options-box">
        <div className="row between" style={{ marginBottom: 6 }}>
          <strong style={{ fontSize: 13 }}>
            <Clock size={13} style={{ verticalAlign: -2 }} /> 生产溯源日志（导入 / 转写 / 编辑 / 质检 / 导出）
          </strong>
          <button
            type="button"
            className="button subtle small"
            onClick={() => void loadProvenance()}
          >
            刷新
          </button>
        </div>
        {logs.length === 0 ? (
          <p className="motion-empty-tip">暂无服务端溯源记录，执行导入、转写、质检或导出后将自动记账。</p>
        ) : (
          <ul className="qc-finding-list" style={{ maxHeight: 210, overflowY: "auto" }}>
            {logs.slice(0, 30).map((log) => (
              <li key={log.id} className="qc-finding pass">
                <div className="row between" style={{ fontSize: 11 }}>
                  <span>
                    <code>{log.stage}</code> {log.summary}
                  </span>
                  <span className="mono" style={{ opacity: 0.7 }}>
                    {log.durationMs ? `${log.durationMs}ms · ` : ""}
                    {new Date(log.timestamp).toLocaleTimeString("zh-CN")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* FR-37 Producer Batch Workbench & Mobile Monitor */}
      <div className="captions-options-box" data-testid="producer-workbench-box" style={{ marginTop: 10 }}>
        <div className="row between wrap" style={{ gap: 6, marginBottom: 6 }}>
          <strong style={{ fontSize: 13 }}>Producer 批量工作台 & 手机监工（FR-37）</strong>
          <button
            type="button"
            className="button subtle small"
            onClick={() => {
              const pkg = extractTemplateFromReferenceVideo({
                id: "pro_tpl_01",
                title: projectTitle || "专业模板",
                durationSec: 20,
                aspect: "9:16",
              });
              setSealedCmd(buildSealedProAssistantCommand(pkg, "proj_current").command);
            }}
          >
            生成专业模板封存交接命令
          </button>
        </div>
        <textarea
          rows={3}
          style={{ width: "100%", fontSize: 12, marginBottom: 6 }}
          placeholder="每行一条门店数据（店名,城市,活动），支持直接粘贴 12 行表格…"
          value={producerCsv}
          onChange={(e) => setProducerCsv(e.target.value)}
        />
        <div className="row between wrap" style={{ gap: 6 }}>
          <button
            type="button"
            className="button primary small"
            onClick={() => {
              const rows = producerCsv
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((line, i) => {
                  const [storeName, city, promo] = line.split(/[,，\t]+/);
                  return {
                    storeName: storeName || `门店 ${i + 1}`,
                    city: city || "上海",
                    promo: promo || "限时活动",
                  };
                });
              if (rows.length > 0) {
                setProducerState(createProducerBatchQueue("pro_store_tpl", rows));
              }
            }}
          >
            提交批量排队生成
          </button>
          {producerState && (() => {
            const snap = getMobileMonitorSnapshot(producerState);
            return (
              <span className="mono small">
                手机监工：共 {snap.total} 条 · 渲染中 {snap.rendering} · 排队 {snap.queued} · 总进度 {snap.overallPct}%
              </span>
            );
          })()}
        </div>
        {sealedCmd && (
          <div className="mono small" style={{ marginTop: 6, opacity: 0.85, wordBreak: "break-all" }}>
            封存交接命令（源码不外漏）：<code>{sealedCmd}</code>
          </div>
        )}
      </div>
    </div>
  );
});
