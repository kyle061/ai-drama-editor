import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clock3,
  Download,
  GitBranch,
  ListChecks,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Workflow,
} from "lucide-react";
import type { Project } from "../core/types";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowDefinition,
  WorkflowState,
  PublishCopy,
  AssemblyInput,
  ArticleExportSource,
} from "../core/workflow";
import {
  PublicationReview,
  ReviewedPublication,
  publicationForReview,
} from "./PublicationReview";
import { api, apiBlob, type Bootstrap } from "./api";
import { providerPermissions } from "../core/permissions";
import { GeneratedImageReview } from "./GeneratedImageReview";
import { ScriptNarration } from "./ScriptNarration";
import { VoiceTranscription, TranscriptionResult } from "./VoiceTranscription";
import { ProductionAssembly } from "./ProductionAssembly";
import { useEditorState, emptyProductionDraft } from "./editorState";
import "./workflow-surfaces.css";

const labels: Record<WorkflowState, string> = {
  pending: "待开始",
  queued: "排队中",
  running: "执行中",
  waiting_approval: "等待审核",
  succeeded: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
  paused: "已暂停",
};
const stamp = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", { hour12: false });
function StateIcon({ state }: { state: WorkflowState }) {
  if (state === "running") return <Loader2 className="spin" size={17} />;
  if (state === "succeeded") return <CheckCircle2 size={17} />;
  if (state === "waiting_approval") return <Clock3 size={17} />;
  if (state === "paused") return <Pause size={17} />;
  return <Circle size={17} />;
}

export function ProductionPage({
  project,
  knowledgeMode = false,
  onImportVoice,
  onImportImage,
  onImportCaptions,
  onAssemble,
  onExportArticle,
  onCancelExport,
  onConfigureAI,
  onSeek,
}: {
  project: Project | null;
  knowledgeMode?: boolean;
  onImportVoice: (audio: Blob, name: string) => Promise<void>;
  onImportImage: (image: Blob, name: string) => Promise<void>;
  onImportCaptions: (taskId: string, nodeId: string) => Promise<void>;
  onAssemble: (input: AssemblyInput, deliver?: boolean) => Promise<boolean>;
  onExportArticle: (source: ArticleExportSource) => Promise<void>;
  onCancelExport: () => void;
  onConfigureAI: (providerId?: string) => void;
  onSeek?: (atMs: number) => void;
}) {
  const draftKey = project?.id || "unassigned";
  const draft = useEditorState(
    (s) => s.productionDrafts[draftKey] || emptyProductionDraft,
  );
  const setDraft = useEditorState((s) => s.setProductionDraft);
  const {
    article,
    goal,
    mode,
    provider,
    seconds,
    voice,
    speed,
    templateKey,
    voiceProvider,
    asrProvider,
    productionLanguage,
    openingEffect,
  } = draft;
  const setArticle = (article: string) => setDraft(draftKey, { article });
  const setGoal = (goal: string) => setDraft(draftKey, { goal });
  const setMode = (mode: string) => setDraft(draftKey, { mode });
  const setProvider = (provider: string) => setDraft(draftKey, { provider });
  const setSeconds = (seconds: number) => setDraft(draftKey, { seconds });
  const setVoice = (voice: string) => setDraft(draftKey, { voice });
  const setSpeed = (speed: number) => setDraft(draftKey, { speed });
  const setTemplateKey = (templateKey: string) =>
    setDraft(draftKey, { templateKey });
  const bootstrap = useQuery({
    queryKey: ["production-provider-status"],
    queryFn: () => api<Bootstrap>("/bootstrap"),
    refetchInterval: 5000,
  });
  const [selected, setSelected] = useState("");
  const [view, setView] = useState<"setup" | "tasks" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [definitionText, setDefinitionText] = useState("");
  const query = useQuery({
    queryKey: ["production", project?.id],
    queryFn: () =>
      api<ProductionOverview>(
        "/production" +
          (project ? "?projectId=" + encodeURIComponent(project.id) : ""),
      ),
    refetchInterval: 1500,
  });
  const data = query.data;
  const activeTask = data?.tasks.find((item) =>
    ["running", "queued", "waiting_approval", "paused"].includes(item.state),
  );
  const activeTaskId = activeTask?.id;
  const currentArticle = project && data?.currentArticle?.projectRevision === project.mutationGeneration
    ? data.currentArticle
    : undefined;
  const currentTask = data?.tasks.find((item) => item.id === currentArticle?.taskId);
  const recoveredTaskId = currentArticle && project?.history.at(-1)?.id !== currentArticle.operationId
    ? currentTask?.id
    : undefined;
  const activeView = view ?? (activeTask || (knowledgeMode && currentTask) ? "tasks" : "setup");
  useEffect(() => {
    if (view !== null || !activeTaskId) return;
    setView("tasks");
    setSelected(activeTaskId);
  }, [activeTaskId, view]);
  useEffect(() => {
    if (recoveredTaskId && activeView === "tasks" && !activeTaskId) {
      setSelected(recoveredTaskId);
    }
  }, [recoveredTaskId, project?.mutationGeneration, activeView, activeTaskId]);
  const creatableTemplates = data?.templates.filter(
    (d) =>
      d.id === "article-production" ||
      !d.nodes.some((n) => n.toolId === "transcribe_audio"),
  );
  const preferredTemplate = templateKey || (knowledgeMode ? "article-production:2" : "");
  const template =
    creatableTemplates?.find((d) => d.id + ":" + d.version === preferredTemplate) ||
    creatableTemplates?.find((d) => d.id === "project-readiness") ||
    creatableTemplates?.[0];
  const task =
    data?.tasks.find((t) => t.id === selected) || activeTask || currentTask || data?.tasks[0];
  const [retryProvider, setRetryProvider] = useState("");
  useEffect(() => setRetryProvider(""), [task?.id]);
  const articleTask = task?.input.agent?.articleProduction;
  const articleExport = articleTask
    ? project?.jobs
        .slice()
        .reverse()
        .find((job) => job.articleExport?.taskId === task?.id)
    : undefined;
  const articleFlow = template?.id === "article-production";
  const autoDeliver = articleFlow && template.version >= 2;
  const matchImages = articleFlow && template.version === 3;
  const useSourceNarration = articleFlow && (draft.sourceNarration ?? knowledgeMode);
  const useBackgroundMusic = autoDeliver && (draft.backgroundMusic ?? knowledgeMode);
  const imagesReady = project?.assets.some(
    (asset) => asset.kind === "image" && asset.status === "ready",
  );
  const articleIsRunning =
    task?.state === "running" || task?.state === "queued";
  const retryTool = task?.workflow.nodes.find(
    (node, index) =>
      node.kind === "tool" &&
      (task.steps[index].requiresRetry || task.steps[index].state === "failed"),
  )?.toolId;
  const transcribesVoice = !!task?.input.agent?.voiceSource;
  const retryProviders =
    bootstrap.data?.settings.providers.filter((p) => {
      if (!p.enabled || !p.model || !bootstrap.data) return false;
      const grants = providerPermissions(
        bootstrap.data.settings.dataScope,
        p.id,
      );
      if (transcribesVoice || (articleTask && retryTool === "transcribe_audio"))
        return (
          grants.audio && ["openai", "compatible", "local"].includes(p.kind)
        );
      if (!grants.text) return false;
      if (retryTool === "match_article_images")
        return grants.frames && p.kind !== "video" && p.kind !== "deepseek";
      if (
        articleTask
          ? retryTool === "generate_voice"
          : task?.workflow.nodes.some((n) => n.toolId === "generate_voice")
      )
        return p.supportsSpeech;
      if (task?.workflow.nodes.some((n) => n.toolId === "generate_image"))
        return p.supportsImageGeneration;
      return p.kind !== "video";
    }) || [];
  const usesModels = !!template?.nodes.some((n) => n.kind === "tool");
  const usesPublication = !!template?.nodes.some(
    (n) => n.toolId === "generate_publish_copy",
  );
  const publicationTask = !!task?.workflow.nodes.some(
    (n) => n.toolId === "generate_publish_copy",
  );
  const usesVoice =
    !articleFlow &&
    !!template?.nodes.some((n) => n.toolId === "generate_voice");
  const usesImage = !!template?.nodes.some(
    (n) => n.toolId === "generate_image",
  );
  const imageTask = !!task?.workflow.nodes.some(
    (n) => n.toolId === "generate_image",
  );
  const checksExport = !!template?.nodes.some(
    (n) => n.kind === "inspect_export",
  );
  const checksScenes = !!template?.nodes.some(
    (n) => n.kind === "detect_scenes",
  );
  const selectedProvider =
    provider || bootstrap.data?.settings.assignments.script || "";
  const providerConfig = bootstrap.data?.settings.providers.find(
    (p) => p.id === selectedProvider,
  );
  const modelReady = !!(
    providerConfig?.enabled &&
    (usesImage || providerConfig.model) &&
    bootstrap.data &&
    (bootstrap.data.hasKeys[selectedProvider] ||
      /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(
        providerConfig.baseUrl,
      )) &&
    providerPermissions(bootstrap.data.settings.dataScope, selectedProvider)
      .text &&
    (!usesVoice || providerConfig.supportsSpeech) &&
    (!usesImage ||
      (providerConfig.supportsImageGeneration &&
        ["openai", "compatible", "local"].includes(providerConfig.kind)))
  );
  const visualReady =
    !matchImages ||
    !!(
      bootstrap.data &&
      providerConfig &&
      providerConfig.kind !== "deepseek" &&
      providerConfig.kind !== "video" &&
      providerPermissions(bootstrap.data.settings.dataScope, selectedProvider)
        .frames
    );
  const speechProviders = (bootstrap.data?.settings.providers || []).filter(
    (p) =>
      p.enabled &&
      p.model &&
      ["openai", "compatible", "local"].includes(p.kind),
  );
  const canSend = (id: string, category: "text" | "audio") => {
    const config = speechProviders.find((p) => p.id === id);
    const settings = bootstrap.data;
    return !!(
      config &&
      settings &&
      (settings.hasKeys[id] ||
        /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(config.baseUrl)) &&
      providerPermissions(settings.settings.dataScope, id)[category]
    );
  };
  const requiresRetry = task?.steps.some((s) => s.requiresRetry);
  const baselineIssue = query.isPending
    ? "正在读取可用流程，请稍候。"
    : !project
      ? "请先在上方选择或新建工程，保存本次任务。"
      : !template
        ? "没有可用流程，请刷新工作流列表。"
        : query.error
          ? "工作流读取失败，请先刷新状态。"
          : usesModels && !article.trim()
            ? usesImage
              ? "请填写图像描述。"
              : usesVoice
                ? "请填写配音正文。"
                : "请填写文章或视频内容说明。"
            : usesModels && !modelReady
              ? "所选模型服务尚未就绪，请在 App 的 AI 设置中核对模型、API Key、授权及所需能力。"
              : usesVoice && !voice.trim()
                ? "请填写语音服务实际支持的音色 ID。"
                : "";
  const selectedASR =
    asrProvider || bootstrap.data?.settings.assignments.transcribe || "";
  const startIssue =
    baselineIssue ||
    (autoDeliver && !imagesReady ? "请先导入用于成片的 PNG/JPEG 图片。" : "") ||
    (!visualReady
      ? "请在 AI 设置中选择支持图片输入的模型，并开启画面发送授权。"
      : "") ||
    (articleFlow
      ? !canSend(voiceProvider, "text") ||
        !speechProviders.find((p) => p.id === voiceProvider)?.supportsSpeech
        ? "请选择已开启语音合成与文字发送授权的配音服务。"
        : !canSend(selectedASR, "audio")
          ? "请选择已开启音频发送授权、支持时间戳的转写服务。"
          : !voice.trim()
            ? "请填写配音服务支持的音色 ID。"
            : ""
      : "");
  const perform = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "请求失败，请刷新任务状态后重试",
      );
    } finally {
      await query.refetch();
      setBusy(false);
    }
  };
  const create = () =>
    perform(async () => {
      if (!project || !template) return;
      const saved = await api<ProductionTask>(
        usesModels ? "/production/agents" : "/production/tasks",
        {
          projectId: project.id,
          workflowId: template.id,
          version: template.version,
          requestId: crypto.randomUUID(),
          ...(usesModels
            ? {
                article,
                goal: usesVoice ? "将正文合成为配音" : goal,
                mode: articleFlow || usesVoice || usesImage ? "auto" : mode,
                providerId: selectedProvider,
                targetSeconds: usesVoice || usesImage ? 10 : seconds,
                ...(usesVoice || articleFlow ? { voice, speed } : {}),
                ...(articleFlow
                  ? {
                      voiceProviderId: voiceProvider,
                      asrProviderId: selectedASR,
                      language: productionLanguage.trim().toLowerCase(),
                      ...(useSourceNarration ? { sourceNarration: true } : {}),
                      ...(useBackgroundMusic ? { backgroundMusic: true } : {}),
                      ...(autoDeliver && openingEffect === "tech-line"
                        ? { techTitle: true }
                        : {}),
                      ...(autoDeliver && openingEffect === "tech-flow"
                        ? { techFlow: true }
                        : {}),
                    }
                  : {}),
              }
            : {}),
        },
      );
      setSelected(saved.id);
      setView("tasks");
      if (saved.state === "pending")
        await api("/production/tasks/" + saved.id + "/control", {
          action: "start",
          revision: saved.revision,
        });
    });
  const control = (
    action: string,
    nodeId?: string,
    publishCopy?: PublishCopy,
  ) =>
    perform(async () => {
      if (!task) return;
      await api("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        ...(nodeId ? { nodeId } : {}),
        ...(publishCopy ? { publishCopy } : {}),
        ...(action === "retry" && task.input.agent && retryProvider
          ? { providerId: retryProvider }
          : {}),
      });
    });
  const saveTemplate = () =>
    perform(async () => {
      const parsed: unknown = JSON.parse(definitionText);
      const saved = await api<WorkflowDefinition>(
        "/production/templates",
        parsed,
      );
      setTemplateKey(saved.id + ":" + saved.version);
      setEditing(false);
    });
  const editTemplate = (copy: boolean) => {
    if (!template) return;
    const latest = Math.max(
      ...(data?.templates
        .filter((d) => d.id === template.id)
        .map((d) => d.version) || [template.version]),
    );
    setDefinitionText(
      JSON.stringify(
        {
          ...template,
          id: copy ? "" : template.id,
          version: copy ? 1 : latest + 1,
          name: copy ? template.name + "（副本）" : template.name,
        },
        null,
        2,
      ),
    );
    setEditing(true);
    setError("");
  };
  const report = task?.steps.find(
    (s) =>
      task.workflow.nodes.find((n) => n.id === s.nodeId)?.kind === "report" &&
      s.state === "succeeded",
  );
  const download = () => {
    if (!task) return;
    const file = new Blob([JSON.stringify(task, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = task.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="content-page production-page">
      <header className="page-heading production-page-heading">
        <div>
          <h1>自动化生产中心</h1>
          {project && <p title={project.name}>{project.name}</p>}
        </div>
      </header>
      <div className="production-toolbar">
        <nav className="workflow-nav" aria-label="生产中心">
          <button
            type="button"
            aria-pressed={activeView === "setup"}
            onClick={() => setView("setup")}
          >
            <Plus size={16} aria-hidden="true" />
            新建任务
          </button>
          <button
            type="button"
            aria-pressed={activeView === "tasks"}
            onClick={() => setView("tasks")}
          >
            <ListChecks size={16} aria-hidden="true" />
            执行记录
            {data && <span>{data.tasks.length}</span>}
          </button>
        </nav>
        <button
          className="button"
          onClick={() => void query.refetch()}
          disabled={busy || query.isFetching}
        >
          <RefreshCw size={15} aria-hidden="true" />
          刷新
        </button>
      </div>
      {(error || query.error) && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-400/30 bg-red-400/5 p-4 text-sm text-red-200"
        >
          {error ||
            (query.error instanceof Error
              ? query.error.message
              : "无法读取工作流")}
        </div>
      )}
      <section
        className="production-setup"
        aria-label="新建生产任务"
        hidden={activeView !== "setup"}
      >
        <div className="production-setup-intro">
          <div>
            <h2 className="mb-1 text-base font-semibold">
              {useSourceNarration
                ? "知识讲解 · 按原稿配音"
                : articleFlow
                ? template.name
                : usesImage
                  ? "生成图像素材"
                  : usesVoice
                    ? "文字配音"
                    : usesPublication
                      ? "制作发布文案"
                      : usesModels
                        ? "文章策划"
                        : checksExport
                          ? "成片检查"
                          : checksScenes
                            ? "检测场景切换"
                            : "工程检查"}
            </h2>
            <p className="text-sm text-[var(--muted)]">
              {articleFlow
                ? matchImages
                  ? "脚本 → 分镜 → AI 选图 → 配音与字幕 → MP4 与检查报告"
                  : autoDeliver
                    ? "脚本 → 分镜 → 配音与字幕 → 可编辑时间线 → MP4 与检查报告"
                    : "脚本 → 分镜 → 配音 → 时间戳字幕"
                : usesImage
                  ? "描述 → 可用模型核对 → 生成 PNG → 解码校验 → 保存素材"
                  : usesVoice
                    ? "正文 → 语音合成 → 完整解码 → 保存可试听配音"
                    : usesPublication
                      ? "脚本或内容说明 → 标题与简介 → 标签与封面文字 → 校对 → 下载"
                      : usesModels
                        ? "文章 → 视频脚本 → 分镜 → 保存策划报告"
                        : checksExport
                          ? "读取最近成片 → 画面与音频实测 → 人工复核 → 保存报告"
                          : checksScenes
                            ? "读取源视频 → 逐帧检测 → 复核源时间 → 保存报告"
                            : "读取工程 → 并行检查 EDL 与素材 → 人工审核 → 保存报告"}
            </p>
          </div>
          <span className="production-tag">
            {usesVoice
              ? "使用已授权语音服务 · 费用以服务方账单为准"
              : usesModels
                ? "使用已授权模型 · 记录实际 Token"
                : "本地执行 · 不调用模型 · 费用 ¥0"}
          </span>
        </div>
        <div className="production-setup-inputs">
          <label className="grid gap-2 text-xs text-[var(--muted)]">
            工作流模板
            <select
              aria-label="工作流模板"
              value={template ? template.id + ":" + template.version : ""}
              disabled={busy || !data}
              onChange={(e) => setTemplateKey(e.target.value)}
            >
              {creatableTemplates?.map((d) => (
                <option
                  key={d.id + ":" + d.version}
                  value={d.id + ":" + d.version}
                >
                  {d.name} · v{d.version}
                </option>
              ))}
            </select>
          </label>
        </div>
        {usesModels && (
          <div className="mt-5 grid gap-4 border-t border-[var(--line)] pt-5">
            {articleFlow && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={useSourceNarration} disabled={busy}
                  onChange={(e) => setDraft(draftKey, { sourceNarration: e.target.checked })} />
                按原稿配音
              </label>
            )}
            {autoDeliver && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={useBackgroundMusic} disabled={busy}
                  onChange={(e) => setDraft(draftKey, { backgroundMusic: e.target.checked })} />
                添加背景音乐
              </label>
            )}
            <label className="grid gap-2 text-sm">
              {useSourceNarration ? "讲解原稿" : usesImage
                ? "图像描述"
                : usesVoice
                  ? "配音正文"
                  : usesPublication
                    ? "视频脚本或内容说明"
                    : "文章内容"}
              <textarea
                className="min-h-40 w-full"
                maxLength={usesImage ? 5900 : usesVoice || useSourceNarration ? 3000 : 50000}
                value={article}
                onChange={(e) => setArticle(e.target.value)}
                placeholder={
                  useSourceNarration ? "每行一段讲解，配音使用原文。" :
                  usesImage
                    ? "描述画面主体、场景、构图和风格。不会发送工程视频、音频或其他文件。"
                    : usesVoice
                      ? "输入要朗读的正文，最多3000字。已审核脚本也可在其结果节点直接创建配音任务。"
                      : usesPublication
                        ? "粘贴最终脚本或准确的内容说明。模型仅使用这些文字；不会读取或观看工程视频。"
                        : articleFlow
                          ? "粘贴文章，或填写视频主题和已有事实。"
                          : "粘贴需要改编的文章。模型只会使用此内容和你的制作要求。"
                }
                disabled={busy}
              />
            </label>
            {!usesVoice && (
              <label className="grid gap-2 text-sm">
                {usesPublication
                  ? "发布要求（受众、平台、语气等）"
                  : "制作要求"}
                <input
                  value={goal}
                  maxLength={2000}
                  onChange={(e) => setGoal(e.target.value)}
                  disabled={busy}
                />
              </label>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="grid gap-2 text-xs">
                模型服务
                <select
                  aria-label="生产模型服务"
                  value={selectedProvider}
                  onChange={(e) => setProvider(e.target.value)}
                  disabled={busy}
                >
                  {bootstrap.data?.settings.providers
                    .filter(
                      (p) =>
                        p.kind !== "video" &&
                        (!(usesVoice || usesImage) ||
                          ["openai", "compatible", "local"].includes(p.kind)),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ·{" "}
                        {usesImage
                          ? p.imageModel || "自动核对GPT图像模型"
                          : p.model || "未选择模型"}
                      </option>
                    ))}
                </select>
              </label>
              {usesImage ? (
                <p className="text-xs text-[var(--muted)]">
                  Auto · 校验后保存图像
                </p>
              ) : usesVoice ? (
                <label className="grid gap-2 text-xs">
                  音色ID
                  <input
                    aria-label="配音音色ID"
                    value={voice}
                    maxLength={100}
                    onChange={(e) => setVoice(e.target.value)}
                    placeholder="填写服务方提供的音色ID"
                    disabled={busy}
                  />
                </label>
              ) : articleFlow ? (
                <p className="text-xs text-[var(--muted)]">
                  自动执行 · 逐步保存结果
                </p>
              ) : (
                <label className="grid gap-2 text-xs">
                  执行模式
                  <select
                    aria-label="执行模式"
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    disabled={busy}
                  >
                    <option value="assistant">Assistant · 只生成方案</option>
                    <option value="copilot">Copilot · 关键步骤审核</option>
                    <option value="auto">Auto · 授权内连续执行</option>
                  </select>
                </label>
              )}
              {usesImage ? (
                <p className="text-xs text-[var(--muted)]">
                  输出：1024 × 1024 PNG · 每次1张
                </p>
              ) : usesVoice ? (
                <label className="grid gap-2 text-xs">
                  语速
                  <input
                    aria-label="配音语速"
                    type="number"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    disabled={busy}
                  />
                </label>
              ) : (
                !usesPublication && (
                  <label className="grid gap-2 text-xs">
                    目标时长（秒）
                    <input
                      aria-label="生产目标时长"
                      type="number"
                      min={10}
                      max={300}
                      value={seconds}
                      onChange={(e) => setSeconds(Number(e.target.value))}
                      disabled={busy}
                    />
                  </label>
                )
              )}
            </div>
            {articleFlow && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-2 text-xs">
                  配音服务
                  <select
                    aria-label="配音服务"
                    value={voiceProvider}
                    disabled={busy}
                    onChange={(e) =>
                      setDraft(draftKey, { voiceProvider: e.target.value })
                    }
                  >
                    <option value="">选择配音服务</option>
                    {speechProviders
                      .filter((p) => p.supportsSpeech)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="grid gap-2 text-xs">
                  转写服务
                  <select
                    aria-label="转写服务"
                    value={selectedASR}
                    disabled={busy}
                    onChange={(e) =>
                      setDraft(draftKey, { asrProvider: e.target.value })
                    }
                  >
                    <option value="">选择转写服务</option>
                    {speechProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-2 text-xs">
                  音色 ID
                  <input
                    value={voice}
                    maxLength={100}
                    onChange={(e) => setVoice(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <label className="grid gap-2 text-xs">
                  配音语速
                  <input
                    type="number"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    disabled={busy}
                  />
                </label>
                <label className="grid gap-2 text-xs">
                  转写语言
                  <input
                    value={productionLanguage}
                    maxLength={12}
                    onChange={(e) =>
                      setDraft(draftKey, { productionLanguage: e.target.value })
                    }
                    placeholder="留空自动识别，或填 zh、en"
                    disabled={busy}
                  />
                </label>
              </div>
            )}
            {autoDeliver && (
              <label className="grid gap-2 text-xs">
                画面动效
                <select
                  aria-label="画面动效"
                  value={openingEffect}
                  onChange={(event) => {
                    const effect = event.target.value;
                    setDraft(draftKey, {
                      openingEffect:
                        effect === "tech-line" || effect === "tech-flow"
                          ? effect
                          : "none",
                    });
                  }}
                  disabled={busy}
                >
                  <option value="none">无</option>
                  <option value="tech-line">科技线条片头</option>
                  <option value="tech-flow">科技流程图 · 分镜节点</option>
                </select>
              </label>
            )}
            <p className="text-xs text-[var(--muted)]">
              {articleFlow
                ? matchImages
                  ? "最多向策划模型发送 8 张工程图片的压缩预览。模型按可见内容为每段分镜选图，未选图片保留在素材库。"
                  : autoDeliver
                    ? "按工程图片顺序编排。配音、字幕、入轨、导出和检查会依次执行。"
                    : "配音使用已校验的脚本。任务完成后可用工程里的图片组合时间线。"
                : usesImage
                  ? "在AI设置启用图像生成及文字授权。生成前核对当前Key可用模型，优先gpt-image-2.5、gpt-image-2；列表没有图像模型则暂停。费用未知且存在预算上限时不发送生成请求。"
                  : usesVoice
                    ? "请选择支持语音合成的服务，并在 AI 设置中勾选语音合成能力和文字授权。生成后可试听、下载，并直接加入音频轨。实际时长由音频测量；不生成逐词字幕，费用未知时不虚记为零，有预算上限则暂停。"
                    : usesPublication && modelReady
                      ? "依据提供的文字生成发布文案，校验通过后可下载文案。"
                      : modelReady
                        ? "脚本和分镜依次生成。Auto 模式通过校验后直接保存策划报告。"
                        : "请先在 AI 设置中保存有效密钥、模型和文字授权；本地工程检查与专业编辑仍可使用。"}
            </p>
          </div>
        )}
        <div className="production-setup-footer">
          {startIssue && (
            <div className="production-start-help">
              <p role="status">{startIssue}</p>
              {usesModels && (!modelReady || !visualReady) && (
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => onConfigureAI(selectedProvider)}
                >
                  在 App 配置 AI 服务
                </button>
              )}
            </div>
          )}
          <button
            className="button primary"
            disabled={busy || !!startIssue}
            onClick={() => void create()}
          >
            {busy ? <Loader2 className="spin" /> : <Play />}
            新建并运行
          </button>
        </div>
        <details className="production-template-options">
          <summary>模板维护</summary>
          <div className="flex flex-wrap items-center gap-2">
            {template?.description && (
              <p className="w-full text-xs text-[var(--muted)]">
                {template.description}
              </p>
            )}
            <button
              className="button"
              disabled={!template || busy}
              onClick={() => editTemplate(true)}
            >
              复制模板
            </button>
            <button
              className="button"
              disabled={!template || busy}
              onClick={() => editTemplate(false)}
            >
              编辑新版本
            </button>
          </div>
        </details>
        {editing && (
          <div className="mt-5 border-t border-[var(--line)] pt-4">
            <label
              className="mb-2 block text-sm font-semibold"
              htmlFor="workflow-definition"
            >
              模板定义
            </label>
            <p className="mb-3 text-xs text-[var(--muted)]">
              可修改名称、节点、依赖与超时。保存会校验 DAG
              和可用能力；已有任务始终使用创建时的版本。
            </p>
            <textarea
              id="workflow-definition"
              className="min-h-64 w-full font-mono text-xs"
              value={definitionText}
              onChange={(e) => setDefinitionText(e.target.value)}
              disabled={busy}
              spellCheck={false}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                className="button"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void saveTemplate()}
              >
                保存模板
              </button>
            </div>
          </div>
        )}
      </section>
      <div
        className={
          "production-layout" + (task ? "" : " production-layout-empty")
        }
        hidden={activeView !== "tasks"}
      >
        {!!data?.tasks.length && (
          <aside className="production-history" aria-label="生产任务列表">
            <div className="border-b border-[var(--line)] p-4">
              <h2 className="text-sm font-semibold">生产任务</h2>
            </div>
            {data.tasks.map((t) => (
              <button
                key={t.id}
                className={
                  "production-task " + (task?.id === t.id ? "selected" : "")
                }
                aria-pressed={task?.id === t.id}
                onClick={() => setSelected(t.id)}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <strong className="text-sm">{t.workflow.name}</strong>
                  <span className={"production-state " + t.state}>
                    {labels[t.state]}
                  </span>
                </div>
                <p className="text-xs text-[var(--muted)]">
                  {new Date(t.createdAt).toLocaleString("zh-CN")} · v
                  {t.workflow.version}
                </p>
              </button>
            ))}
          </aside>
        )}
        <section className="production-task-detail" aria-label="任务详情">
          {!task ? (
            <div className="flex min-h-80 flex-col items-center justify-center gap-3 p-6 text-center text-[var(--muted)]">
              <GitBranch size={32} />
              <h2 className="text-base font-semibold text-[var(--text)]">
                {query.isPending ? "正在读取任务" : "还没有生产任务"}
              </h2>
              {!query.isPending && (
                <button className="button" onClick={() => setView("setup")}>
                  <Plus size={15} aria-hidden="true" />
                  新建任务
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-5">
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-base font-semibold">
                      {task.workflow.name}
                    </h2>
                    <span className={"production-state " + task.state}>
                      {labels[task.state]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-[var(--muted)]">
                    工程版本 {task.input.projectRevision} · 已完成{" "}
                    {task.steps.filter((s) => s.state === "succeeded").length}/
                    {task.steps.length} 步 ·{" "}
                    {task.input.agent ? "模型用量见节点记录" : "本地检查 ¥0"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {task.state === "pending" && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void control("start")}
                    >
                      <Play />
                      开始
                    </button>
                  )}
                  {["running", "queued", "waiting_approval"].includes(
                    task.state,
                  ) && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void control("pause")}
                    >
                      <Pause />
                      暂停
                    </button>
                  )}
                  {task.state === "paused" && !requiresRetry && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void control("resume")}
                    >
                      <Play />
                      恢复
                    </button>
                  )}
                  {(task.state === "failed" ||
                    (task.state === "paused" && requiresRetry)) &&
                    task.retryCount < 3 && (
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() => void control("retry")}
                      >
                        <RefreshCw />
                        {requiresRetry ? "确认重试模型请求" : "重试失败节点"}
                      </button>
                    )}
                  {!["succeeded", "cancelled"].includes(task.state) && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void control("cancel")}
                    >
                      <Square />
                      取消
                    </button>
                  )}
                  <button className="button" onClick={download}>
                    <Download />
                    下载记录
                  </button>
                </div>
              </div>
              {task.error && (
                <div
                  role="status"
                  className="m-5 rounded-lg border border-amber-300/25 p-4 text-sm text-amber-200"
                >
                  {task.error}
                </div>
              )}
              <div className="production-nodes p-5" aria-label="工作流节点">
                {articleTask?.backgroundMusic && (
                  <p className="text-xs text-[var(--muted)]">
                    背景音乐 · 轻柔脉冲 · 独立配乐轨
                  </p>
                )}
                {articleTask?.sourceNarration && task.input.agent && (
                  <details className="tool-disclosure">
                    <summary>{articleTask.paragraph ? "本次重配正文" : "已保存的讲解原稿"}</summary>
                    <p className="whitespace-pre-wrap text-sm">{task.input.agent.article}</p>
                  </details>
                )}
                {task.input.agent && (
                  <div className="text-xs text-[var(--muted)]">
                    <p>
                      任务目标：{task.input.agent.goal} ·{" "}
                      {task.input.agent.voice
                        ? `${task.input.agent.voice} · ${task.input.agent.speed}倍语速`
                        : transcribesVoice
                          ? "配音时间戳转写"
                          : imageTask
                            ? "1024×1024 PNG"
                            : task.workflow.nodes.some(
                                  (node) =>
                                    node.toolId === "generate_publish_copy",
                                )
                              ? "发布文案"
                              : `${task.input.agent.targetSeconds} 秒`}{" "}
                      · {task.input.agent.mode}
                    </p>
                    <p className="mt-2 break-all">
                      服务：{task.input.agent.providerId} · 当前模型：
                      {bootstrap.data?.settings.providers.find(
                        (p) => p.id === task.input.agent?.providerId,
                      )?.model || "未配置"}
                    </p>
                    {task.input.agent.scriptSource && (
                      <p className="mt-2 break-all">
                        来自已审核脚本 · {task.input.agent.scriptSource.nodeId}{" "}
                        · 来源版本 {task.input.agent.scriptSource.revision}
                        <button
                          className="button ml-2"
                          onClick={() =>
                            setSelected(task.input.agent!.scriptSource!.taskId)
                          }
                        >
                          查看来源策划
                        </button>
                      </p>
                    )}
                    {task.input.agent.voiceSource && (
                      <p className="mt-2 break-all">
                        来自已审核配音 · 来源版本{" "}
                        {task.input.agent.voiceSource.revision}
                        <button
                          className="button ml-2"
                          onClick={() =>
                            setSelected(task.input.agent!.voiceSource!.taskId)
                          }
                        >
                          查看来源配音
                        </button>
                      </p>
                    )}
                    {task.state === "paused" && requiresRetry && (
                      <div className="mt-3 space-y-2">
                        <p>
                          模型调用已停止，已完成结果保留。请选择保留当前服务或更换服务，再明确重试，也可取消任务。
                        </p>
                        <label className="grid max-w-lg gap-2 text-xs">
                          本任务重试服务
                          <select
                            aria-label="任务重试服务"
                            value={retryProvider}
                            disabled={busy}
                            onChange={(e) => setRetryProvider(e.target.value)}
                          >
                            <option value="">
                              保留当前服务 · {task.input.agent.providerId}
                            </option>
                            {retryProviders.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} · {p.model}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}
                {task.workflow.nodes.map((n, i) => {
                  const s = task.steps[i];
                  const publication =
                    n.kind === "approval"
                      ? publicationForReview(task, n.id)
                      : null;
                  return (
                    <div className={"production-node " + s.state} key={n.id}>
                      <div className="flex items-center gap-3">
                        <span className="production-node-icon">
                          <StateIcon state={s.state} />
                        </span>
                        <div className="grow">
                          <h3 className="text-sm font-semibold">{n.label}</h3>
                          {n.toolId && (
                            <p className="mt-1 text-xs text-[var(--muted)]">
                              工具：{n.toolId}
                            </p>
                          )}
                          <p className="mt-1 text-xs text-[var(--muted)]">
                            {n.needs.length
                              ? "依赖：" +
                                n.needs
                                  .map(
                                    (id) =>
                                      task.workflow.nodes.find(
                                        (v) => v.id === id,
                                      )?.label || id,
                                  )
                                  .join("、")
                              : "起始节点"}{" "}
                            ·{" "}
                            {n.kind === "approval"
                              ? task.input.agent?.mode === "auto"
                                ? "自动校验"
                                : "人工审核"
                              : `${n.timeoutMs / 1000} 秒执行超时`}
                          </p>
                        </div>
                        <span className={"production-state " + s.state}>
                          {labels[s.state]}
                        </span>
                      </div>
                      {s.output !== undefined &&
                        n.toolId === "generate_voice" && (
                          <VoiceResult
                            task={task}
                            nodeId={n.id}
                            output={s.output}
                            onImport={articleTask ? undefined : onImportVoice}
                            canImport={
                              !articleTask &&
                              project?.id === task.projectId &&
                              task.state === "succeeded"
                            }
                          />
                        )}
                      {!articleTask &&
                        s.output !== undefined &&
                        n.toolId === "generate_voice" &&
                        task.state === "succeeded" &&
                        data?.templates.some(
                          (d) => d.id === "voice-transcription",
                        ) && (
                          <VoiceTranscription
                            key={task.id + n.id}
                            task={task}
                            nodeId={n.id}
                            sha256={
                              (s.output as { result?: { sha256?: string } })
                                .result?.sha256 || ""
                            }
                            project={project}
                            bootstrap={bootstrap.data}
                            disabled={busy || project?.id !== task.projectId}
                            onCreated={async (next) => {
                              await query.refetch();
                              setSelected(next.id);
                            }}
                          />
                        )}
                      {s.output !== undefined &&
                        n.toolId === "transcribe_audio" && (
                          <TranscriptionResult
                            key={task.id + n.id}
                            output={s.output}
                            canImport={
                              project?.id === task.projectId &&
                              task.state === "succeeded" &&
                              !articleTask &&
                              !busy
                            }
                            onImport={articleTask ? undefined : () => onImportCaptions(task.id, n.id)}
                          />
                        )}
                      {n.toolId === "transcribe_audio" &&
                        (task.state === "succeeded" ||
                          (articleTask?.autoDeliver && articleExport)) &&
                        project?.id === task.projectId && (
                          <>
                            <ProductionAssembly
                              key={task.id + n.id + ":assembly"}
                              task={task}
                              nodeId={n.id}
                              project={project}
                              disabled={busy || articleIsRunning}
                              exportJob={articleExport}
                              currentArticle={currentArticle}
                              onAssemble={onAssemble}
                              onExport={onExportArticle}
                              onCancelExport={onCancelExport}
                              onSeek={onSeek}
                              onParagraphCreated={async (next) => {
                                await query.refetch();
                                setSelected(next.id);
                              }}
                            />
                            {articleExport?.quality && (
                              <QualityResult output={articleExport.quality} />
                            )}
                          </>
                        )}
                      {s.output !== undefined &&
                        n.toolId === "generate_image" && (
                          <GeneratedImageReview
                            task={task}
                            nodeId={n.id}
                            output={s.output}
                            onImport={onImportImage}
                            canImport={
                              project?.id === task.projectId &&
                              task.state === "succeeded"
                            }
                          />
                        )}
                      {s.output !== undefined &&
                        n.toolId === "match_article_images" && (
                          <ArticleImageMatches
                            output={s.output}
                            project={project}
                          />
                        )}
                      {s.output !== undefined &&
                        n.kind === "tool" &&
                        n.toolId !== "match_article_images" &&
                        n.toolId !== "generate_voice" &&
                        n.toolId !== "transcribe_audio" &&
                        n.toolId !== "generate_image" && (
                          <>
                            <PlanningResult output={s.output} />
                            {!articleTask &&
                              n.toolId === "generate_script" &&
                              task.state === "succeeded" && (
                                <ScriptNarration
                                  key={task.id + n.id}
                                  task={task}
                                  nodeId={n.id}
                                  bootstrap={bootstrap.data}
                                  disabled={
                                    busy || project?.id !== task.projectId
                                  }
                                  onCreated={async (next) => {
                                    await query.refetch();
                                    setSelected(next.id);
                                  }}
                                />
                              )}
                          </>
                        )}
                      {s.output !== undefined &&
                        n.kind === "inspect_export" && (
                          <QualityResult output={s.output} />
                        )}
                      {s.output !== undefined && n.kind === "detect_scenes" && (
                        <SceneResult
                          output={s.output}
                          project={
                            project?.id === task.projectId ? project : null
                          }
                        />
                      )}
                      {s.output !== undefined && n.kind === "approval" && (
                        <ReviewedPublication
                          output={s.output}
                          canDownload={task.state === "succeeded"}
                          taskId={task.id}
                          revision={task.revision}
                        />
                      )}
                      {(s.output !== undefined ||
                        s.error ||
                        s.attempts.length > 0) && (
                        <details className="mt-3 pl-10">
                          <summary className="cursor-pointer text-xs text-[var(--muted)]">
                            执行记录
                            {s.attempts.length > 0
                              ? " · " + s.attempts.length + " 次尝试"
                              : ""}
                          </summary>
                          {s.error && (
                            <p className="mt-2 text-xs text-red-200">
                              {s.error}
                            </p>
                          )}
                          {s.output !== undefined && (
                            <pre className="production-json mt-3 rounded-md p-3 text-xs">
                              {JSON.stringify(s.output, null, 2)}
                            </pre>
                          )}
                        </details>
                      )}
                      {s.state === "waiting_approval" &&
                        task.state === "waiting_approval" && (
                          <div className="mt-4 rounded-lg border border-[var(--mint)]/25 bg-[var(--mint)]/5 p-4">
                            <p className="mb-3 text-sm">
                              {task.input.agent?.voice
                                ? "请试听完整配音并核对正文。批准后保存报告，可直接将配音加入音频轨。"
                                : transcribesVoice
                                  ? "请对照配音核对逐句正文和源时间戳。批准后保存字幕报告，可直接将字幕加入时间线。"
                                  : imageTask
                                    ? "请核对已生成图像。批准后保存图像报告，可直接将图像加入视频轨。"
                                    : publication
                                      ? "请核对事实、标题与标签，可以直接修改后批准。原始模型回执保持完整，批准后才能下载审核版文案。"
                                      : task.input.agent
                                        ? "请审核已生成的脚本与分镜。批准后保存策划报告，尚不会修改时间线或渲染视频。"
                                        : task.input.inspectExport
                                          ? "请复核成片检查结果及候选时间范围。确认仅保存已复核报告，不代表全部质量合格，也不会修改成片。"
                                          : task.input.detectScenes
                                            ? "请核对画面切换候选及源时间。批准仅保存检测报告，不切割时间线，也不代表剧情或高光分析已经完成。"
                                            : "请展开前置节点检查结果，审核后继续。批准只保存本次工程检查报告，不修改工程。"}
                            </p>
                            {publication && (
                              <PublicationReview
                                key={task.id + n.id}
                                initial={publication}
                                disabled={busy}
                                onApprove={(copy) =>
                                  control("approve", n.id, copy)
                                }
                              />
                            )}
                            <div className="flex flex-wrap gap-2">
                              <button
                                className="button"
                                disabled={busy}
                                onClick={() => void control("reject", n.id)}
                              >
                                拒绝并结束
                              </button>
                              {!publication && (
                                <button
                                  className="button primary"
                                  disabled={busy}
                                  onClick={() => void control("approve", n.id)}
                                >
                                  <Check />
                                  批准并继续
                                  <ArrowRight size={15} />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
              {report && (
                <div className="mx-5 mb-5 rounded-lg border border-[var(--mint)]/25 p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--mint)]">
                    <CheckCircle2 size={17} />
                    {articleTask
                      ? "讲解制作报告已保存"
                      : task.input.agent?.voice
                      ? "配音报告已保存"
                      : transcribesVoice
                        ? "字幕报告已保存"
                        : imageTask
                          ? "图像报告已保存"
                          : publicationTask
                            ? "已审核发布文案已保存"
                            : task.input.agent
                              ? "策划报告已保存"
                              : task.input.inspectExport
                                ? "成片检查报告已保存"
                                : task.input.detectScenes
                                  ? "场景切换报告已保存"
                                  : "检查报告已保存"}
                  </div>
                  <p className="text-sm leading-6 text-[var(--muted)]">
                    {articleTask
                      ? "分镜、配音和字幕的校验结果已保存。可在组合分镜画面中查看成片状态。"
                      : task.input.agent?.voice
                      ? "配音已保存，可试听、下载或预览加入音频轨；确认导入后可继续制作时间戳字幕。已有视频可在专业编辑器继续调整和导出。"
                      : transcribesVoice
                        ? "真实时间戳、配音来源和审核记录已保存。可在识别节点预览加入字幕轨，随后在字幕页校对、翻译并导出；确认不会重新请求转写。"
                        : imageTask
                          ? "图像已保存，可在生成节点预览、下载PNG或预览加入视频轨。模型回执、实际用量和审核记录保留；此报告不代表已生成视频。"
                          : publicationTask
                            ? "在校对节点下载最终文案；完整记录包含模型原稿、实际用量、人工校对内容与审批。不代表已生成封面图片或发布到外部平台。"
                            : task.input.agent
                              ? "包含文章任务、脚本、分镜、实际模型回执和审核记录。可继续创建配音和字幕任务；完整自动成片编排仍待接入。"
                              : task.input.inspectExport
                                ? "包含成片 SHA-256、执行时的实际测量和复核记录；具体检查范围见节点输出。没有自动修复视频，字幕同步和内容准确性仍需人工核对。"
                                : task.input.detectScenes
                                  ? "包含源素材ID、内容SHA-256、实测切换时间和审核记录。可下载记录继续制作方案；没有自动修改时间线或生成成片。"
                                  : "包含当前工程版本、EDL 校验、素材检查和审核记录。检查完成不代表已生成视频或通过成片质量验收。"}
                  </p>
                </div>
              )}
              <div className="border-t border-[var(--line)] p-5">
                <h3 className="mb-3 text-sm font-semibold">执行日志</h3>
                <ol
                  className="max-h-64 space-y-2 overflow-y-auto"
                  aria-label="执行日志"
                >
                  {task.logs.map((l) => (
                    <li
                      key={l.sequence}
                      className="flex gap-3 text-xs leading-6"
                    >
                      <time className="shrink-0 font-mono text-[var(--muted)]">
                        {stamp(l.at)}
                      </time>
                      <span>{l.message}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function SceneResult({
  output,
  project,
}: {
  output: unknown;
  project: Project | null;
}) {
  if (!output || typeof output !== "object") return null;
  const report = output as Record<string, unknown>;
  if (report.type !== "source-scenes" || !Array.isArray(report.sources))
    return null;
  return (
    <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-4 text-sm">
      <p className="font-semibold">
        已检测 {report.sources.length} 份源视频 · 画面切换候选
      </p>
      {report.sources.map((value: unknown, index: number) => {
        if (!value || typeof value !== "object") return null;
        const source = value as Record<string, unknown>;
        const cuts = Array.isArray(source.cuts) ? source.cuts : [];
        const name =
          project?.assets.find((a) => a.id === source.assetId)?.name ||
          String(source.assetId || "源视频");
        return (
          <details
            key={index}
            className="rounded-lg border border-[var(--line)] p-3"
          >
            <summary className="cursor-pointer break-all font-medium">
              {name} · {cuts.length} 个候选
              {source.truncated === true ? "（已截断）" : ""}
            </summary>
            <p className="mt-3 text-xs text-[var(--muted)]">
              源时长{" "}
              {typeof source.durationMs === "number"
                ? (source.durationMs / 1000).toFixed(3)
                : "未知"}{" "}
              秒 · 分数反映画面变化，不代表精彩程度
            </p>
            {cuts.length === 0 ? (
              <p className="mt-3">
                未发现超过阈值的切换；这不代表视频只有一个叙事场景。
              </p>
            ) : (
              <ol className="mt-3 max-h-60 space-y-2 overflow-auto">
                {cuts.map((value: unknown, cutIndex: number) => {
                  if (!value || typeof value !== "object") return null;
                  const cut = value as Record<string, unknown>;
                  return (
                    <li
                      key={cutIndex}
                      className="flex flex-wrap justify-between gap-2 font-mono text-xs"
                    >
                      <span>
                        源时间{" "}
                        {typeof cut.sourceMs === "number"
                          ? (cut.sourceMs / 1000).toFixed(3)
                          : "未知"}{" "}
                        秒
                      </span>
                      <span className="text-[var(--muted)]">
                        变化分数{" "}
                        {typeof cut.score === "number"
                          ? cut.score.toFixed(3)
                          : "未知"}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="mt-3 break-all font-mono text-xs text-[var(--muted)]">
              SHA-256:{" "}
              {typeof source.sha256 === "string" ? source.sha256 : "未知"}
            </p>
          </details>
        );
      })}
      <p className="text-xs leading-6 text-[var(--muted)]">
        {typeof report.scope === "string" ? report.scope : ""}
      </p>
    </div>
  );
}

function ArticleImageMatches({
  output,
  project,
}: {
  output: unknown;
  project: Project | null;
}) {
  const receipt = output as {
    model?: string;
    result?: {
      matches?: { segmentId: string; assetId: string; reason: string }[];
    };
    evidence?: { frames?: unknown[] };
  };
  if (!Array.isArray(receipt?.result?.matches)) return null;
  return (
    <div className="mt-4 space-y-2 border-t border-[var(--line)] pt-4 text-sm">
      <p className="font-semibold">
        已比较 {receipt.evidence?.frames?.length || 0} 张图片 · {receipt.model}
      </p>
      <ol className="space-y-2">
        {receipt.result.matches.map((match, index) => (
          <li key={match.segmentId}>
            <strong>
              分镜 {index + 1} ·{" "}
              {project?.assets.find((asset) => asset.id === match.assetId)
                ?.name || match.assetId}
            </strong>
            <p className="mt-1 break-words text-xs text-[var(--muted)]">
              {match.reason}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function QualityResult({ output }: { output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const report = output as Record<string, unknown>;
  if (report.type !== "export-quality") return null;
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const audio =
    report.audio && typeof report.audio === "object"
      ? (report.audio as Record<string, unknown>)
      : undefined;
  const level = (value: unknown, unit: string) =>
    typeof value === "number" && Number.isFinite(value)
      ? value.toFixed(1) + " " + unit
      : "未测得";
  const seconds = (value: unknown) =>
    typeof value === "number" ? (value / 1000).toFixed(2) + " 秒" : "未知";
  return (
    <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-4 text-sm">
      <p className="font-semibold">
        完整解码完成 · {findings.length} 项待复核
        {report.findingsTruncated === true ? "（仅保留前 100 项）" : ""}
      </p>
      <p className="text-xs text-[var(--muted)]">
        {typeof report.file === "string" ? report.file : ""} ·{" "}
        {seconds(report.durationMs)} ·{" "}
        {typeof report.width === "number" ? report.width : "?"} ×{" "}
        {typeof report.height === "number" ? report.height : "?"} ·{" "}
        {report.hasAudio === true ? "含音轨" : "无音轨"}
      </p>
      {audio && (
        <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
          <p className="mb-3 text-xs text-[var(--muted)]">
            音频实测 ·{" "}
            {typeof audio.channels === "number" ? audio.channels : "?"} 声道 ·{" "}
            {typeof audio.sampleRate === "number"
              ? audio.sampleRate + " Hz"
              : "采样率未知"}
            {audio.silent === true ? " · 接近静音" : ""}
          </p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["综合响度", level(audio.integratedLufs, "LUFS")],
              ["真峰值", level(audio.truePeakDbtp, "dBTP")],
              ["样本峰值", level(audio.peakDbfs, "dBFS")],
              ["均方根电平", level(audio.rmsDbfs, "dBFS")],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-[var(--muted)]">{label}</dt>
                <dd className="mt-1 font-mono text-sm">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs leading-6 text-[var(--muted)]">
            综合响度采用 EBU
            R128；静音或低于门限时不显示数值。削波候选需试听确认，检查不会修改声音。
          </p>
        </div>
      )}
      {findings.length === 0 && (
        <p>本轮检查未发现候选问题；请继续检查字幕、声音和内容。</p>
      )}
      <ol className="space-y-3">
        {findings.map((value: unknown, index: number) => {
          if (!value || typeof value !== "object") return null;
          const finding = value as Record<string, unknown>;
          return (
            <li key={index} className="text-amber-200">
              {typeof finding.startMs === "number" && (
                <p className="mb-1 font-mono text-xs">
                  {seconds(finding.startMs)} → {seconds(finding.endMs)}
                </p>
              )}
              {typeof finding.message === "string" ? finding.message : ""}
            </li>
          );
        })}
      </ol>
      <p className="text-xs leading-6 text-[var(--muted)]">
        {typeof report.scope === "string" ? report.scope : ""}
      </p>
    </div>
  );
}

function VoiceResult({
  task,
  nodeId,
  output,
  onImport,
  canImport,
}: {
  task: ProductionTask;
  nodeId: string;
  output: unknown;
  onImport?: (audio: Blob, name: string) => Promise<void>;
  canImport: boolean;
}) {
  const [audio, setAudio] = useState<{ blob: Blob; url: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectURL = "";
    setAudio(undefined);
    setError("");
    void apiBlob(
      "/production/tasks/" + task.id + "/audio/" + nodeId,
      controller.signal,
    )
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectURL = URL.createObjectURL(blob);
        setAudio({ blob, url: objectURL });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "音频读取失败");
      });
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [task.id, nodeId, reload]);
  const receipt = output as {
    result?: { durationMs?: number; sha256?: string };
    model?: string;
  };
  const filename = "配音-" + task.id + ".wav";
  return (
    <div className="mt-4 grid gap-3 text-sm">
      <p>
        实际时长 {((receipt.result?.durationMs || 0) / 1000).toFixed(2)} 秒 ·{" "}
        {receipt.model} · 费用及Token未提供
      </p>
      {error && (
        <div role="alert">
          <p>{error}</p>
          {!audio && (
            <button
              className="button mt-2"
              onClick={() => setReload((n) => n + 1)}
            >
              重新读取已保存音频
            </button>
          )}
        </div>
      )}
      {!audio && !error && (
        <p className="text-[var(--muted)]">正在读取已保存配音…</p>
      )}
      {audio && (
        <>
          <audio
            className="w-full"
            controls
            preload="metadata"
            src={audio.url}
            aria-label="生成配音试听"
          />
          <div className="flex flex-wrap gap-3">
            <a className="button" href={audio.url} download={filename}>
              <Download size={16} />
              下载WAV
            </a>
            {onImport && (
              <button
                className="button primary"
                disabled={!canImport || busy}
                onClick={() => {
                  setBusy(true);
                  setError("");
                  void onImport(audio.blob, filename)
                    .catch((e: unknown) =>
                      setError(
                        e instanceof Error ? e.message : "无法准备编辑预览",
                      ),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? "正在处理…" : "预览加入音频轨"}
              </button>
            )}
          </div>
          {onImport && !canImport && (
            <p className="text-xs text-[var(--muted)]">
              试听核对并批准报告后，可预览加入当前工程音频轨。
            </p>
          )}
        </>
      )}
    </div>
  );
}

function PlanningResult({ output }: { output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const receipt = output as Record<string, unknown>;
  if (!receipt.result || typeof receipt.result !== "object") return null;
  const result = receipt.result as Record<string, unknown>;
  const rows = Array.isArray(result.shots)
    ? result.shots
    : Array.isArray(result.segments)
      ? result.segments
      : [];
  const usage =
    receipt.usage && typeof receipt.usage === "object"
      ? (receipt.usage as Record<string, unknown>)
      : {};
  return (
    <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-4 text-sm">
      {typeof result.title === "string" && (
        <h4 className="font-semibold">{result.title}</h4>
      )}
      {typeof result.summary === "string" && <p>{result.summary}</p>}
      {Array.isArray(result.hashtags) && (
        <>
          <p className="text-xs text-[var(--muted)]">
            模型原稿 · 请在校对节点核对
          </p>
          {typeof result.description === "string" && (
            <p className="whitespace-pre-wrap break-words">
              {result.description}
            </p>
          )}
          <p className="break-words text-[var(--muted)]">
            {result.hashtags
              .filter((tag: unknown) => typeof tag === "string")
              .map((tag) => "#" + tag)
              .join(" ")}
          </p>
          {typeof result.coverText === "string" && (
            <p>封面文字：{result.coverText}</p>
          )}
        </>
      )}
      <ol className="space-y-4">
        {rows.map((value: unknown, index: number) => {
          if (!value || typeof value !== "object") return null;
          const row = value as Record<string, unknown>;
          return (
            <li key={index}>
              <p className="text-xs text-[var(--muted)]">
                {index + 1} ·{" "}
                {typeof row.durationMs === "number"
                  ? row.durationMs / 1000 + " 秒策划时长"
                  : ""}
              </p>
              <p className="mt-1 whitespace-pre-wrap">
                {typeof row.text === "string"
                  ? row.text
                  : typeof row.narration === "string"
                    ? row.narration
                    : ""}
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {typeof row.visual === "string"
                  ? row.visual
                  : typeof row.description === "string"
                    ? row.description
                    : ""}
              </p>
            </li>
          );
        })}
      </ol>
      {receipt.model === "本地原稿" && receipt.providerId === "" ? (
        <p className="text-xs text-[var(--muted)]">按原稿分段 · 本机处理</p>
      ) : (
        <p className="text-xs text-[var(--muted)]">
          {typeof receipt.providerId === "string" ? receipt.providerId : ""} ·{" "}
          {typeof receipt.model === "string" ? receipt.model : ""} · 输入{" "}
          {typeof usage.inputTokens === "number" ? usage.inputTokens : "未知"} /
          输出{" "}
          {typeof usage.outputTokens === "number" ? usage.outputTokens : "未知"}{" "}
          Token · 费用以服务商账单为准
        </p>
      )}
    </div>
  );
}
