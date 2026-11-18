import { useEffect, useState } from "react";
import type {
  DeliveryRecord,
  PublicationEvent,
  PublicationRecord,
} from "../core/workflow";
import { api } from "./api";

const platforms: Record<string, string> = {
  douyin: "抖音",
  kuaishou: "快手",
  bilibili: "哔哩哔哩",
  xiaohongshu: "小红书",
  wechat: "视频号",
  youtube: "YouTube",
  tiktok: "TikTok",
  other: "其他平台",
};
const statuses = {
  prepared: "准备发布",
  published: "已手动发布",
  failed: "发布失败",
  withdrawn: "已手动撤回",
};
export function PublicationJournal({
  taskId,
  bundle,
}: {
  taskId: string;
  bundle: DeliveryRecord;
}) {
  const [saved, setSaved] = useState<PublicationRecord>();
  const [platform, setPlatform] = useState("douyin");
  const [status, setStatus] = useState<PublicationEvent["status"]>("prepared");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const route =
    "/production/tasks/" + taskId + "/packages/" + bundle.id + "/publications";
  useEffect(() => {
    const controller = new AbortController();
    setSaved(undefined);
    setError("");
    void api<PublicationRecord>(route, undefined, undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSaved(value);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error ? failure.message : "发布记录读取失败",
          );
      });
    return () => controller.abort();
  }, [route, reload]);
  const latest = new Map<string, PublicationEvent>();
  for (const event of saved?.events ?? []) latest.set(event.platform, event);
  return (
    <section
      className="grid gap-3 border-t border-[var(--line)] pt-4"
      aria-label="人工发布记录"
    >
      <h4 className="text-sm font-semibold">人工发布记录</h4>
      <p className="text-xs leading-6 text-[var(--muted)]">
        下载资料包后在平台手动发布，再在这里记录状态与链接。状态由操作者填写，未经平台核验；保存记录不会登录账号或执行发布。
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-2 text-xs">
          发布平台
          <select
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            disabled={busy}
          >
            {Object.entries(platforms).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-xs">
          记录状态
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as PublicationEvent["status"])
            }
            disabled={busy}
          >
            {Object.entries(statuses).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="grid gap-2 text-xs">
        发布链接（选填，HTTPS）
        <input
          value={url}
          maxLength={2000}
          onChange={(event) => setUrl(event.target.value)}
          disabled={busy}
          placeholder="https://…"
        />
      </label>
      <label className="grid gap-2 text-xs">
        发布备注
        <textarea
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
          disabled={busy}
          rows={2}
          placeholder="记录账号名称、发布结果或失败原因，勿填写密码与密钥"
        />
      </label>
      {error && (
        <p role="alert" className="text-xs text-red-200">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="button"
          disabled={busy || !saved || saved.revision >= 64}
          onClick={async () => {
            if (!saved || busy) return;
            setBusy(true);
            setError("");
            try {
              setSaved(
                await api<PublicationRecord>(route, {
                  requestId: crypto.randomUUID(),
                  revision: saved.revision,
                  platform,
                  status,
                  url,
                  note,
                }),
              );
              setNote("");
            } catch (failure) {
              setError(
                (failure instanceof Error
                  ? failure.message
                  : "无法确认保存结果") + "；请重新读取记录后再决定是否提交。",
              );
              setSaved(undefined);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "正在保存记录…" : "保存人工发布记录"}
        </button>
        <button
          className="button"
          disabled={busy}
          onClick={() => setReload((value) => value + 1)}
        >
          重新读取记录
        </button>
        {saved && (
          <button
            className="button"
            onClick={() => {
              const download = URL.createObjectURL(
                new Blob([JSON.stringify(saved, null, 2)], {
                  type: "application/json",
                }),
              );
              const link = document.createElement("a");
              link.href = download;
              link.download = bundle.id + "-publications.json";
              link.click();
              setTimeout(() => URL.revokeObjectURL(download), 1000);
            }}
          >
            下载发布记录
          </button>
        )}
      </div>
      {saved && (
        <>
          <p className="text-xs text-[var(--muted)]">
            已保存 {saved.revision}/64 条审计记录 ·
            关联此资料包SHA-256；不改视频与ZIP
          </p>
          {latest.size === 0 ? (
            <p className="text-xs text-[var(--muted)]">尚未记录发布状态。</p>
          ) : (
            <ul className="grid gap-3" aria-label="各平台人工发布状态">
              {Array.from(latest.values()).map((event) => (
                <li key={event.platform} className="grid gap-1 text-xs">
                  <strong>
                    {platforms[event.platform]} · {statuses[event.status]}
                  </strong>
                  <span className="text-[var(--muted)]">
                    操作者记录 · {new Date(event.recordedAt).toLocaleString()}
                  </span>
                  {event.url && (
                    <a
                      className="break-all text-[var(--mint)]"
                      href={event.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {event.url}
                    </a>
                  )}
                  {event.note && (
                    <p className="whitespace-pre-wrap break-words">
                      {event.note}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {saved.events.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs">
                完整发布审计 · {saved.events.length}
              </summary>
              <ol className="mt-3 grid max-h-64 gap-2 overflow-auto text-xs">
                {saved.events.map((event) => (
                  <li key={event.requestId} className="break-words">
                    {event.revision + 1}.{" "}
                    {new Date(event.recordedAt).toLocaleString()} ·{" "}
                    {platforms[event.platform]} · {statuses[event.status]}
                    {event.note && " · " + event.note}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {saved.revision >= 64 && (
            <p role="status" className="text-xs text-amber-200">
              此资料包已达记录上限，已有记录保留，可下载存档。
            </p>
          )}
        </>
      )}
    </section>
  );
}
