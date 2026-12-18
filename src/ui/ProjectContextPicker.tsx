import { useState } from "react";
import { FolderOpen, Plus } from "lucide-react";
import type { ProjectSummary } from "./api";

export function ProjectContextPicker({
  projects,
  busy,
  onChoose,
}: {
  projects: ProjectSummary[];
  busy: boolean;
  onChoose: (id: string, name: string) => void;
}) {
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("我的视频");
  return (
    <section className="project-context-picker" aria-label="选择功能所属工程">
      <h2>先选择保存这次工作的工程</h2>
      <p>
        尚未导入视频也可以先策划、配音或整理资料；结果和任务会保存在选定工程中。
      </p>
      {projects.length > 0 && (
        <div className="row wrap">
          <label className="grow">
            已有工程
            <select
              aria-label="选择已有工程"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              disabled={busy}
            >
              <option value="">请选择工程</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="button"
            disabled={busy || !selected}
            onClick={() => onChoose(selected, "")}
          >
            <FolderOpen size={15} />
            使用此工程继续
          </button>
        </div>
      )}
      <form
        className="row wrap"
        onSubmit={(e) => {
          e.preventDefault();
          onChoose("", name.trim());
        }}
      >
        <label className="grow">
          新工程名称
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </label>
        <button
          className="button primary"
          type="submit"
          disabled={busy || !name.trim()}
        >
          <Plus size={15} />
          新建工程并继续
        </button>
      </form>
    </section>
  );
}
