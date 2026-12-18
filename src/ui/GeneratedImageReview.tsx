import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import type { ProductionTask } from "../core/workflow";
import { apiBlob } from "./api";

export function GeneratedImageReview({
  task,
  nodeId,
  output,
  onImport,
  canImport,
}: {
  task: ProductionTask;
  nodeId: string;
  output: unknown;
  onImport: (image: Blob, name: string) => Promise<void>;
  canImport: boolean;
}) {
  const [image, setImage] = useState<{ blob: Blob; url: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    setImage(undefined);
    setError("");
    void apiBlob(
      "/production/tasks/" + task.id + "/image/" + nodeId,
      controller.signal,
    )
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImage({ blob, url });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "图像读取失败");
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [task.id, nodeId, reload]);
  const receipt = output as {
    result?: { width?: number; height?: number; sha256?: string };
    model?: string;
    usage?: { inputTokens?: number; outputTokens?: number };
  };
  const filename = "图像-" + task.id + ".png";
  return (
    <div className="mt-4 grid gap-3 text-sm">
      <p>
        {receipt.result?.width} × {receipt.result?.height} · PNG ·{" "}
        {receipt.model}
      </p>
      <p className="text-xs text-[var(--muted)]">
        输入Token {receipt.usage?.inputTokens ?? "未提供"} / 输出Token{" "}
        {receipt.usage?.outputTokens ?? "未提供"} · 价格未知，以服务方账单为准
      </p>
      {error && (
        <div role="alert">
          <p>{error}</p>
          {!image && (
            <button
              className="button mt-2"
              onClick={() => setReload((n) => n + 1)}
            >
              重新读取已保存图像
            </button>
          )}
        </div>
      )}
      {!image && !error && <p>正在读取已保存图像…</p>}
      {image && (
        <>
          <img
            className="max-h-96 w-full rounded-lg border border-[var(--line)] object-contain"
            src={image.url}
            alt="生成图像审核预览"
          />
          <div className="flex flex-wrap gap-3">
            <a className="button" href={image.url} download={filename}>
              <Download size={16} />
              下载PNG
            </a>
            <button
              className="button primary"
              disabled={!canImport || busy}
              onClick={() => {
                setBusy(true);
                setError("");
                void onImport(image.blob, filename)
                  .catch((e: unknown) =>
                    setError(
                      e instanceof Error ? e.message : "无法准备图像导入预览",
                    ),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "正在准备…" : "预览加入视频轨"}
            </button>
          </div>
          {!canImport && (
            <p className="text-xs text-[var(--muted)]">
              核对图像并批准报告后，可预览加入当前工程。生成完成不会自动改变时间线。
            </p>
          )}
        </>
      )}
    </div>
  );
}
