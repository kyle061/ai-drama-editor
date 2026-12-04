import { useMemo, useState } from "react";
import {
  BookOpen,
  Clapperboard,
  FolderKanban,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Upload,
} from "lucide-react";
import { MOTION_TEMPLATES, type MotionTemplatePreset } from "../../shared/motionTemplates";
import {
  buildTemplateConfirmCard,
  type TemplateConfirmCard,
} from "../../shared/aduDirectorP0";

export interface HomeProjectSummary {
  id: string;
  title: string;
  updatedAt: string;
  clipCount: number;
  durationSec: number;
}

const TUTORIAL_SEASONS = [
  {
    season: "S1 认识与上手",
    lessons: [
      "01 开学第一课",
      "02 认识工作台",
      "03 第一条片",
      "04 会提意见",
      "05 导出与发布",
    ],
  },
  {
    season: "S2 素材与剪辑台",
    lessons: [
      "06 素材导入整理",
      "07 时间线基本功",
      "08 字幕双语",
      "09 声音与配乐",
      "10 画面包装",
      "11 让 ClipForge 助手接手",
    ],
  },
  {
    season: "S3 模板体系",
    lessons: [
      "12 .motion 是什么",
      "13 口播模板",
      "14 知识讲解",
      "15 视觉创意",
      "16 让模板变成你的",
    ],
  },
  {
    season: "S4 代码式剪辑",
    lessons: [
      "17 打开工程看代码",
      "18 线索点卡点",
      "19 请外援助手",
      "20 从零写动效",
      "21 出片前自查",
    ],
  },
  {
    season: "S5 进阶与生态",
    lessons: [
      "22 工作区偏好记忆",
      "23 全流程复盘",
      "24 AI 剪辑的下一站",
    ],
  },
];

const CATEGORY_TABS: Array<{ id: string; label: string }> = [
  { id: "口播", label: "口播" },
  { id: "知识讲解", label: "知识讲解" },
  { id: "视觉创意", label: "视觉创意" },
  { id: "产品宣传", label: "产品宣传" },
];

export function HomeHub({
  projects,
  onStartFromIdea,
  onNewBlankProject,
  onOpenProject,
  onApplyTemplate,
  onImportFiles,
  onEnterEditor,
}: {
  projects: HomeProjectSummary[];
  onStartFromIdea: (idea: string) => void;
  onNewBlankProject: () => void;
  onOpenProject: (id: string) => void;
  onApplyTemplate: (tpl: MotionTemplatePreset) => void;
  onImportFiles: (files: FileList) => void;
  onEnterEditor: () => void;
}) {
  const [nav, setNav] = useState<"create" | "active" | "tutorials">("create");
  const [category, setCategory] = useState("口播");
  const [batchOffset, setBatchOffset] = useState(0);
  const [ideaInput, setIdeaInput] = useState("");
  const [pendingIdea, setPendingIdea] = useState<string | null>(null);
  const [confirmTemplate, setConfirmTemplate] = useState<{
    preset: MotionTemplatePreset;
    card: TemplateConfirmCard;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const visibleTemplates = useMemo(() => {
    const all = MOTION_TEMPLATES;
    const matched = all.filter(
      (t) =>
        t.category.includes(category) ||
        t.tags.some((tag) => tag.includes(category)),
    );
    const pool = matched.length > 0 ? matched : all;
    const rotated = [
      ...pool.slice(batchOffset % pool.length),
      ...pool.slice(0, batchOffset % pool.length),
    ];
    return rotated.slice(0, 4);
  }, [category, batchOffset]);

  return (
    <div className="adudir-home" data-fr="FR-01 FR-02 FR-03 FR-04">
      {/* Left Navigation: 新创作 / 进行中 / 新手教程 + 项目列表 */}
      <aside className="adudir-home-nav" aria-label="首页三入口">
        <div className="brand" style={{ marginBottom: 16 }}>
          <span className="brand-mark">
            <Clapperboard size={16} />
          </span>
          <strong>ClipForge</strong>
          <span className="version-badge">LOCAL</span>
        </div>

        <nav className="adudir-home-menu">
          <button
            type="button"
            className={nav === "create" ? "active" : ""}
            onClick={() => setNav("create")}
          >
            <Sparkles size={15} />
            新创作
          </button>
          <button
            type="button"
            className={nav === "active" ? "active" : ""}
            onClick={() => setNav("active")}
          >
            <FolderKanban size={15} />
            进行中 ({projects.length})
          </button>
          <button
            type="button"
            className={nav === "tutorials" ? "active" : ""}
            onClick={() => setNav("tutorials")}
          >
            <BookOpen size={15} />
            新手教程 (24 课)
          </button>
        </nav>

        <div className="adudir-home-projects">
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="muted small">最近项目</span>
            <button
              type="button"
              className="button subtle small"
              onClick={onNewBlankProject}
            >
              <Plus size={12} /> 空白工程
            </button>
          </div>
          {projects.slice(0, 8).map((p) => (
            <button
              key={p.id}
              type="button"
              className="adudir-home-project-item"
              onClick={() => onOpenProject(p.id)}
            >
              <strong>{p.title}</strong>
              <span className="mono">
                {p.clipCount} 镜 · {p.durationSec.toFixed(1)}s
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="button primary full"
          style={{ marginTop: "auto" }}
          onClick={onEnterEditor}
        >
          进入当前剪辑台 →
        </button>
      </aside>

      {/* Main Content Area */}
      <main className="adudir-home-main">
        {nav === "create" && (
          <>
            {/* Three-step Onboarding Guide (FR-01) */}
            <section className="adudir-steps-banner">
              <h1>说出你想拍的视频，AI 与你共同剪辑</h1>
              <div className="adudir-steps-grid">
                <div className="adudir-step-card">
                  <span>01</span>
                  <strong>挑模板</strong>
                  <p>按口播、知识讲解、视觉创意或产品宣传选择 .motion 模板</p>
                </div>
                <div className="adudir-step-card">
                  <span>02</span>
                  <strong>放入口播与素材</strong>
                  <p>原片只读留在本地，拖入素材或粘贴文案即可开工</p>
                </div>
                <div className="adudir-step-card">
                  <span>03</span>
                  <strong>AI 或助手来剪</strong>
                  <p>方案先行、跟随点亮、代码 diff 可查、随时单步撤销</p>
                </div>
              </div>
            </section>

            {/* Recommended Templates with Category Tabs + 换一批 + 更多模板 */}
            <section className="adudir-tpl-section">
              <div className="row between wrap" style={{ gap: 8 }}>
                <div className="segments">
                  {CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={category === tab.id ? "active" : ""}
                      onClick={() => {
                        setCategory(tab.id);
                        setBatchOffset(0);
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="button subtle"
                    onClick={() => setBatchOffset((n) => n + 1)}
                  >
                    <RefreshCw size={13} /> 换一批
                  </button>
                  <button
                    type="button"
                    className="button subtle"
                    onClick={onEnterEditor}
                  >
                    更多模板 →
                  </button>
                </div>
              </div>

              <div className="adudir-tpl-grid">
                {visibleTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="adudir-tpl-card"
                    onClick={() =>
                      setConfirmTemplate({
                        preset: tpl,
                        card: buildTemplateConfirmCard(tpl),
                      })
                    }
                  >
                    <div className="row between">
                      <span className="badge">{tpl.category}</span>
                      <span className="mono small">
                        {tpl.aspect}
                      </span>
                    </div>
                    <strong>{tpl.name}</strong>
                    <p>{tpl.description}</p>
                    <span className="adudir-tpl-cta">以此模板新建工程 →</span>
                  </button>
                ))}
              </div>
            </section>

            {/* Bottom One-Sentence Idea Input + Asset Drop Zone (FR-01 / FR-02) */}
            <section
              className={
                "adudir-idea-composer" + (dragActive ? " drag-active" : "")
              }
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                  onImportFiles(e.dataTransfer.files);
                }
              }}
            >
              {pendingIdea && (
                <div
                  className="row between wrap"
                  data-testid="idea-prep-prompt"
                  style={{
                    gap: 8,
                    padding: "10px 12px",
                    marginBottom: 8,
                    borderRadius: 10,
                    background: "rgba(99, 102, 241, 0.14)",
                    border: "1px solid rgba(99, 102, 241, 0.35)",
                  }}
                >
                  <span className="small">
                    <strong>已收到想法：</strong>「{pendingIdea}」— 请选择模板或新建空白工程进入剪辑台
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="button subtle small"
                      onClick={() => {
                        const idea = pendingIdea;
                        setPendingIdea(null);
                        onNewBlankProject();
                        onStartFromIdea(idea);
                      }}
                    >
                      新建空白工程
                    </button>
                    <button
                      type="button"
                      className="button primary small"
                      onClick={() => {
                        const topTpl = visibleTemplates[0] ?? MOTION_TEMPLATES[0];
                        setConfirmTemplate({
                          preset: topTpl,
                          card: buildTemplateConfirmCard(topTpl),
                        });
                      }}
                    >
                      用推荐模板开工
                    </button>
                  </div>
                </div>
              )}

              {confirmTemplate && (
                <div
                  data-testid="template-confirm-card"
                  style={{
                    padding: "12px 14px",
                    marginBottom: 8,
                    borderRadius: 10,
                    background: "rgba(16, 185, 129, 0.10)",
                    border: "1px solid rgba(16, 185, 129, 0.35)",
                  }}
                >
                  <div className="row between wrap" style={{ gap: 8, marginBottom: 6 }}>
                    <strong>.motion 模板确认卡 · {confirmTemplate.card.templateName}</strong>
                    <span className="mono small">
                      原模板只读哈希: {confirmTemplate.card.sourceHash}
                    </span>
                  </div>
                  <div className="row wrap" style={{ gap: 12, fontSize: 12, marginBottom: 8 }}>
                    <span>类型：{confirmTemplate.card.category}</span>
                    <span>编号：{confirmTemplate.card.templateId}</span>
                    <span>尺寸：{confirmTemplate.card.dimensions}</span>
                    <span>来源：{confirmTemplate.card.source}</span>
                    {confirmTemplate.card.needsUpdate && (
                      <span>
                        将先自动更新至 v{confirmTemplate.card.latestVersion}（约 {confirmTemplate.card.estimatedUpdateSec}s）
                      </span>
                    )}
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="button primary small"
                      onClick={() => {
                        const { preset } = confirmTemplate;
                        const idea = pendingIdea;
                        setConfirmTemplate(null);
                        setPendingIdea(null);
                        onApplyTemplate(preset);
                        if (idea) onStartFromIdea(idea);
                      }}
                    >
                      确认并新建工程（不修改原模板）
                    </button>
                    <button
                      type="button"
                      className="button subtle small"
                      onClick={() => setConfirmTemplate(null)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

              <div className="row" style={{ gap: 8 }}>
                <input
                  type="text"
                  placeholder="一句话开工：例如「用 1 分钟介绍我开的咖啡店，节奏明快配轻律 BGM」…"
                  value={ideaInput}
                  onChange={(e) => setIdeaInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && ideaInput.trim()) {
                      setPendingIdea(ideaInput.trim());
                      setIdeaInput("");
                    }
                  }}
                />
                <label className="button subtle" style={{ cursor: "pointer" }}>
                  <Upload size={14} /> 拖入/选择素材
                  <input
                    type="file"
                    multiple
                    accept="video/*,audio/*,image/*"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        onImportFiles(e.target.files);
                      }
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="button primary"
                  disabled={!ideaInput.trim()}
                  onClick={() => {
                    if (!ideaInput.trim()) return;
                    setPendingIdea(ideaInput.trim());
                    setIdeaInput("");
                  }}
                >
                  <Send size={14} /> 开始创作
                </button>
              </div>
              <span className="muted small">
                无需注册登录 · 原片始终留在本地 · 自动保存且每步可撤销
              </span>
            </section>
          </>
        )}

        {nav === "active" && (
          <section className="adudir-tpl-section">
            <div className="row between">
              <h2>进行中的项目 ({projects.length})</h2>
              <button
                type="button"
                className="button primary"
                onClick={onNewBlankProject}
              >
                <Plus size={14} /> 新建空白工程
              </button>
            </div>
            <div className="adudir-tpl-grid">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="adudir-tpl-card"
                  onClick={() => onOpenProject(p.id)}
                >
                  <strong>{p.title}</strong>
                  <p className="mono">
                    {p.clipCount} 个镜头 · 总时长 {p.durationSec.toFixed(1)}s
                  </p>
                  <span className="adudir-tpl-cta">继续编辑 →</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {nav === "tutorials" && (
          <section className="adudir-tpl-section">
            <div className="row between">
              <h2>官方 24 节新手教程路线（S1–S5）</h2>
              <button
                type="button"
                className="button primary"
                onClick={onEnterEditor}
              >
                边学边练 · 打开剪辑台
              </button>
            </div>
            <div className="adudir-tutorial-grid">
              {TUTORIAL_SEASONS.map((group) => (
                <div key={group.season} className="adudir-tutorial-card">
                  <strong>{group.season}</strong>
                  <ul>
                    {group.lessons.map((lesson) => (
                      <li key={lesson}>{lesson}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
