import { useEffect, useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  RefreshCw,
  Plus,
  Check,
  Rss,
  Pencil,
  Archive,
  Star,
  Files,
  History,
} from "lucide-react";
import { api } from "./api";
import "./apple-workspace.css";
import "./workflow-surfaces.css";
import type {
  TrendLibrary,
  TrendRecord,
  TrendSourceConfig,
} from "../core/types";

type Source = TrendSourceConfig & { license?: string };
type Config = { revision: number; sources: Source[] };
const when = (value?: string | null) =>
  value ? new Date(value).toLocaleString("zh-CN") : "尚无记录";
export default function AdminPage() {
  const [tab, setTab] = useState<"sources" | "records" | "audit">("sources");
  const query = useQuery({
    queryKey: ["admin-trends"],
    queryFn: async () => {
      const [library, config] = await Promise.all([
        api<TrendLibrary>("/admin/trends"),
        api<Config>("/admin/trends/sources"),
      ]);
      return { library, config };
    },
  });
  const [sources, setSources] = useState<Source[]>([]),
    [revision, setRevision] = useState(0),
    [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [search, setSearch] = useState(""),
    [showArchived, setShowArchived] = useState(false);
  const recordForm = useRef<HTMLFormElement>(null);
  const [manualSource, setManualSource] = useState("manual");
  const [editing, setEditing] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  const [title, setTitle] = useState(""),
    [summary, setSummary] = useState(""),
    [url, setUrl] = useState("");
  const focusRecordForm = () => {
    recordForm.current?.scrollIntoView({ block: "nearest" });
    recordForm.current?.querySelector("input")?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (query.data && !dirty) {
      setSources(query.data.config.sources);
      setRevision(query.data.config.revision);
    }
  }, [query.data, dirty]);
  const perform = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "操作失败，请刷新后重试",
      );
    } finally {
      await query.refetch();
      setBusy("");
    }
  };
  const patch = (index: number, value: Partial<Source>) => {
    setSources(sources.map((s, i) => (i === index ? { ...s, ...value } : s)));
    setDirty(true);
  };
  const library = query.data?.library;
  const records =
    library?.items.filter(
      (r) =>
        (showArchived || !r.archived) &&
        (r.title + " " + r.summary + " " + r.sourceName)
          .toLowerCase()
          .includes(search.toLowerCase()),
    ) || [];
  const flags = (
    record: TrendRecord,
    changes: Partial<Pick<TrendRecord, "archived" | "favorite" | "excluded">>,
  ) =>
    void perform("正在保存资料标记", async () => {
      await api("/admin/trends/items/" + record.id + "/flags", {
        revision: library?.revision || 0,
        ...changes,
      });
      setNotice("资料标记已保存，已有工程引用保持。");
    });
  return (
    <div className="admin-shell admin-workspace">
      <header className="admin-header">
        <div>
          <h1>管理后台</h1>
          <p>维护剪辑工作台的参考来源与资料</p>
        </div>
        <div className="admin-header-actions">
          <button
            className="button"
            disabled={!!busy || query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </button>
          <a className="button" href="/">
            <ArrowLeft size={15} aria-hidden="true" />
            返回 App
          </a>
        </div>
      </header>
      <main className="admin-main">
        <aside className="admin-navigation">
          <nav className="workflow-nav admin-nav" aria-label="后台管理">
            {(
              [
                ["sources", "来源配置", Rss],
                ["records", "资料维护", Files],
                ["audit", "资料操作记录", History],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                type="button"
                key={id}
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
                {id === "sources" && dirty && (
                  <span className="admin-unsaved" aria-label="未保存" />
                )}
              </button>
            ))}
          </nav>
          <p className="admin-boundary">
            模型、密钥与授权在工作台的「AI 设置」中管理
          </p>
        </aside>
        <div className="admin-content">
          {(error || query.error) && (
            <div className="admin-error" role="alert">
              {error ||
                (query.error instanceof Error
                  ? query.error.message
                  : "后台读取失败")}{" "}
              <a href="/admin">重新打开后台</a>
            </div>
          )}
          {notice && (
            <p className="admin-notice" role="status">
              {notice}
            </p>
          )}
          {busy && (
            <p role="status" className="admin-notice">
              {busy}，请等待当前请求完成。
            </p>
          )}
          {query.isPending && <p role="status">正在读取后台配置与资料…</p>}
          {query.data && tab === "sources" && (
            <section aria-label="热点来源配置">
              <div className="admin-section-heading">
                <div>
                  <h2>热点来源</h2>
                  <p>
                    支持真实 RSS／Atom
                    订阅与人工资料；每次采集最多100条、2MB，不自动重试。
                  </p>
                </div>
                <button
                  className="button"
                  disabled={!!busy || sources.length >= 20}
                  onClick={() => {
                    setSources([
                      ...sources,
                      {
                        id:
                          "src_" +
                          crypto.randomUUID().replaceAll("-", "").slice(0, 16),
                        type: "rss",
                        name: "",
                        url: "",
                        enabled: true,
                      },
                    ]);
                    setDirty(true);
                  }}
                >
                  <Plus size={15} />
                  添加来源
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void perform("正在保存来源配置", async () => {
                    const saved = await api<Config>("/admin/trends/sources", {
                      revision,
                      sources,
                    });
                    setSources(saved.sources);
                    setRevision(saved.revision);
                    setDirty(false);
                    setNotice("来源配置已保存。可选择来源立即采集。");
                  });
                }}
              >
                {!sources.length && (
                  <div className="admin-empty">
                    尚未配置来源。添加有权使用的公开 RSS／Atom
                    地址，或在「资料维护」中录入已核对的参考内容。
                  </div>
                )}
                {sources.map((source, index) => {
                  const state = library?.sources.find(
                    (s) => s.id === source.id,
                  );
                  return (
                    <fieldset
                      className="admin-source"
                      key={source.id}
                      disabled={!!busy}
                    >
                      <legend>{source.name || "新来源"}</legend>
                      <div className="admin-form-grid">
                        <label>
                          来源名称
                          <input
                            required
                            maxLength={100}
                            value={source.name}
                            onChange={(e) =>
                              patch(index, { name: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          接入方式
                          <select
                            value={source.type}
                            onChange={(e) =>
                              patch(index, {
                                type: e.target.value as Source["type"],
                              })
                            }
                          >
                            <option value="rss">RSS / Atom 订阅</option>
                            <option value="manual">人工资料</option>
                            {source.type === "bilibili" && (
                              <option value="bilibili">
                                旧平台配置（专用采集未接入）
                              </option>
                            )}
                          </select>
                        </label>
                        <label className="admin-full">
                          公开订阅地址
                          <input
                            type="url"
                            required={source.type !== "manual"}
                            placeholder="https://example.com/feed.xml"
                            value={source.url}
                            onChange={(e) =>
                              patch(index, { url: e.target.value })
                            }
                          />
                        </label>
                        <label className="admin-full">
                          来源授权说明（可选，操作者填写）
                          <input
                            maxLength={500}
                            value={source.license || ""}
                            onChange={(e) =>
                              patch(index, { license: e.target.value })
                            }
                          />
                        </label>
                      </div>
                      <div className="admin-source-actions">
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={source.enabled}
                            onChange={(e) =>
                              patch(index, { enabled: e.target.checked })
                            }
                          />
                          启用此来源
                        </label>
                        <button
                          type="button"
                          className="button"
                          disabled={
                            dirty ||
                            !source.enabled ||
                            source.type !== "rss" ||
                            !!state?.collecting
                          }
                          onClick={() =>
                            void perform(
                              "正在采集 " + source.name,
                              async () => {
                                await api(
                                  "/admin/trends/sources/" +
                                    source.id +
                                    "/collect",
                                  {},
                                );
                                setNotice(
                                  "采集已完成，真实资料已保存。可在 App 热点页刷新查看。",
                                );
                              },
                            )
                          }
                        >
                          <Rss size={15} />
                          立即采集
                        </button>
                      </div>
                      <p className="small muted">
                        {dirty
                          ? "来源有未保存的改动，请先保存再采集。"
                          : source.type === "manual"
                            ? "人工来源在资料维护页录入，不发起网络请求。"
                            : source.type !== "rss"
                              ? "该平台专用采集未接入，可改用已授权RSS／Atom地址。"
                              : state?.collecting
                                ? "正在采集"
                                : state?.status === "ok"
                                  ? "上次采集成功"
                                  : state?.status === "failed"
                                    ? "上次采集未完成"
                                    : "尚未采集"}{" "}
                        · 最后成功：{when(state?.lastSuccessAt)}
                      </p>
                      {state?.lastError && (
                        <p className="admin-source-error">{state.lastError}</p>
                      )}
                    </fieldset>
                  );
                })}
                <div className="admin-save">
                  <button
                    className="button primary"
                    disabled={!!busy || !dirty}
                    type="submit"
                  >
                    <Check size={15} />
                    保存来源配置
                  </button>
                  <span className="muted small">
                    {dirty ? "有未保存的更改" : "来源配置已保存"}
                  </span>
                </div>
              </form>
            </section>
          )}
          {query.data && tab === "records" && (
            <section aria-label="热点资料维护">
              <div className="admin-section-heading">
                <div>
                  <h2>资料维护</h2>
                  <p>
                    来源内容、人工记录分别标注；订阅更新时间不代表平台实时热度排名。
                  </p>
                </div>
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={focusRecordForm}
                >
                  {editing ? (
                    <Pencil size={15} aria-hidden="true" />
                  ) : (
                    <Plus size={15} aria-hidden="true" />
                  )}
                  {editing ? "返回当前编辑" : "新增人工资料"}
                </button>
              </div>
              <div className="admin-record-workspace">
                <div className="admin-record-directory">
                  <div className="admin-record-controls">
                    <label className="admin-search">
                      搜索资料
                      <input
                        aria-label="后台搜索资料"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="标题、摘要或来源"
                      />
                    </label>
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={showArchived}
                        onChange={(e) => setShowArchived(e.target.checked)}
                      />
                      显示已归档资料
                    </label>
                  </div>
                  {!records.length && (
                    <div className="admin-empty">
                      当前没有匹配资料。可新增人工记录，或从已配置来源采集。
                    </div>
                  )}
                  {records.map((record) => (
                    <article className="admin-record" key={record.id}>
                      <h3>{record.title}</h3>
                      <p>{record.summary || "来源未提供摘要"}</p>
                      <a href={record.url} target="_blank" rel="noreferrer">
                        查看原始来源
                      </a>
                      <p className="muted small">
                        {record.sourceName} ·{" "}
                        {record.summaryOrigin === "manual"
                          ? "人工记录／校对"
                          : "订阅原文"}{" "}
                        · 采集：{when(record.collectedAt)} · 发布：
                        {when(record.publishedAt)}
                      </p>
                      <div className="row wrap">
                        <button
                          className="button"
                          disabled={!!busy}
                          onClick={() => {
                            setEditing({
                              id: record.id,
                              revision: library?.revision || 0,
                            });
                            setTitle(record.title);
                            setSummary(record.summary);
                            setUrl(record.url);
                            focusRecordForm();
                          }}
                        >
                          <Pencil size={14} />
                          编辑
                        </button>
                        <button
                          className="button"
                          disabled={!!busy}
                          aria-pressed={record.favorite}
                          onClick={() =>
                            flags(record, { favorite: !record.favorite })
                          }
                        >
                          <Star size={14} />
                          {record.favorite ? "取消收藏" : "收藏"}
                        </button>
                        <button
                          className="button"
                          disabled={!!busy}
                          onClick={() =>
                            flags(record, { archived: !record.archived })
                          }
                        >
                          <Archive size={14} />
                          {record.archived ? "恢复展示" : "归档"}
                        </button>
                        <button
                          className="button"
                          disabled={!!busy}
                          onClick={() =>
                            flags(record, { excluded: !record.excluded })
                          }
                        >
                          {record.excluded ? "恢复推荐" : "排除推荐"}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                <form
                  ref={recordForm}
                  className="admin-record-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void perform("正在保存资料", async () => {
                      await api("/admin/trends/items", {
                        revision: editing?.revision ?? library?.revision ?? 0,
                        ...(editing
                          ? { id: editing.id }
                          : { sourceId: manualSource }),
                        title,
                        summary,
                        url,
                      });
                      setTitle("");
                      setSummary("");
                      setUrl("");
                      setEditing(null);
                      setNotice("资料已保存。App 中已有的工程引用快照保持。");
                    });
                  }}
                >
                  <h3>{editing ? "编辑资料" : "新增人工资料"}</h3>
                  {!editing && (
                    <label className="admin-search mb-4">
                      人工资料来源
                      <select
                        disabled={!!busy}
                        value={manualSource}
                        onChange={(e) => setManualSource(e.target.value)}
                      >
                        <option value="manual">人工记录</option>
                        {query.data.config.sources
                          .filter((s) => s.type === "manual" && s.enabled)
                          .map((s) => (
                            <option value={s.id} key={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <div className="admin-form-grid">
                    <label>
                      标题
                      <input
                        disabled={!!busy}
                        required
                        maxLength={300}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                      />
                    </label>
                    <label>
                      来源链接
                      <input
                        disabled={!!busy}
                        required
                        type="url"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                      />
                    </label>
                    <label className="admin-full">
                      摘要
                      <textarea
                        disabled={!!busy}
                        rows={3}
                        maxLength={3000}
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="row wrap">
                    <button
                      className="button primary"
                      disabled={!!busy || !title.trim() || !url.trim()}
                      type="submit"
                    >
                      {editing ? "保存校对" : "保存资料"}
                    </button>
                    {editing && (
                      <button
                        type="button"
                        className="button"
                        onClick={() => {
                          setEditing(null);
                          setTitle("");
                          setUrl("");
                          setSummary("");
                        }}
                      >
                        取消编辑
                      </button>
                    )}
                  </div>
                </form>
              </div>
            </section>
          )}
          {query.data && tab === "audit" && (
            <section aria-label="资料操作记录">
              <div className="admin-section-heading">
                <div>
                  <h2>资料操作记录</h2>
                  <p>保留最近 200 条采集、校对与标记记录。</p>
                </div>
              </div>
              {!library?.audit?.length ? (
                <div className="admin-empty">尚无资料操作记录。</div>
              ) : (
                <ol className="admin-audit">
                  {[...library.audit].reverse().map((event, index) => (
                    <li key={event.at + index}>
                      <time>{when(event.at)}</time>
                      <strong>
                        {(
                          {
                            collect_started: "开始采集",
                            collect_succeeded: "采集成功",
                            collect_failed: "采集失败",
                            save_record: "保存资料",
                            record_flags: "修改资料标记",
                          } as Record<string, string>
                        )[event.action] || event.action}
                      </strong>
                      <span>
                        {library.sources.find((s) => s.id === event.target)
                          ?.name ||
                          library.items.find((r) => r.id === event.target)
                            ?.title ||
                          "资料记录"}{" "}
                        · {event.count} 条
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
