// Migration transport only. Go validates snapshots, resolves owned assets,
// executes FFmpeg and owns cancellation/cleanup. Never fall back to Node.
import { setTimeout as delay } from "node:timers/promises";
import type { Edl } from "@auto-studio/edl";
import type { Job, MediaAsset } from "../core/types.js";
import type { ArticleExportSource } from "../core/workflow.js";
import { AppError } from "../core/errors.js";

interface RenderReceipt {
  id: string;
  state: "running" | "completed" | "failed" | "cancelled";
  progress: number;
  phase: string;
  outputPath?: string;
  error?: string;
  quality?: Job["quality"];
  qualityError?: string;
}

type RenderResult = Pick<
  RenderReceipt,
  "phase" | "quality" | "qualityError"
> & {
  outputPath: string;
};

export type EdlRenderer = (
  id: string,
  edl: Edl,
  assets: MediaAsset[],
  signal: AbortSignal,
  progress: (value: number, phase: string) => void,
  article?: ArticleExportSource,
) => Promise<RenderResult>;

export function createEdlRenderer(
  request: <T>(route: string, body?: unknown) => Promise<T>,
): EdlRenderer {
  return async (id, edl, assets, signal, progress, article) => {
    signal.throwIfAborted();
    const route = "/render-jobs/" + encodeURIComponent(id);
    let terminal = false;
    try {
      // Submit once with a stable ID. A lost response never replays FFmpeg.
      let job = await request<RenderReceipt>("/render-jobs", {
        id,
        edl,
        assets,
        article,
      });
      while (true) {
        if (signal.aborted && job.state === "running")
          job = await request<RenderReceipt>(route + "/cancel", {});
        terminal = job.state !== "running";
        progress(job.progress, job.phase);
        if (job.state === "completed" && job.outputPath)
          return { ...job, outputPath: job.outputPath };
        if (terminal)
          throw new AppError(
            "render_" + job.state,
            job.error || "媒体任务已停止",
          );
        await delay(150, undefined, { signal }).catch((error: unknown) => {
          if (!signal.aborted) throw error;
        });
        if (!signal.aborted) job = await request<RenderReceipt>(route);
      }
    } catch (error) {
      if (!terminal) {
        // A cancellation reserves the ID in Go, preventing a delayed submit
        // after a lost response from leaving an orphan render behind.
        let receipt: RenderReceipt;
        try {
          receipt = await request<RenderReceipt>(route + "/cancel", {});
        } catch {
          throw new AppError(
            "render_status_unknown",
            "无法核实 Go 导出状态，请重启应用后检查导出记录",
          );
        }
        if (receipt.state === "completed" && receipt.outputPath)
          return { ...receipt, outputPath: receipt.outputPath };
      }
      throw error;
    }
  };
}
