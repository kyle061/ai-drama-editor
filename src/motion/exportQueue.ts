import type { VersionTarget } from "./versions.js";

export interface BatchQueueJob {
  id: string;
  title: string;
  target: VersionTarget;
  format: "mp4" | "srt" | "edl";
  resolution: "720p" | "1080p" | "4k";
  fps: 24 | 30 | 60;
  lufsTarget: number;
  queuedAt: number;
  status: "queued" | "running" | "done" | "failed" | "canceled";
  error?: string;
  outputPath?: string;
}

type ExportSettings = Pick<BatchQueueJob, "title" | "target" | "resolution" | "fps" | "lufsTarget">;

export type BatchQueueAction =
  | { action: "list" }
  | ({ action: "add" } & ExportSettings)
  | { action: "cancel" | "retry"; id: string };

export type ExportQueueRequest = BatchQueueAction
  | { action: "start"; id: string }
  | { action: "publish"; id: string; file: string; sha256: string }
  | { action: "finish"; id: string; status: "done" | "failed" | "canceled"; error?: string };

type ExportQueueJob = Omit<BatchQueueJob, "format" | "outputPath"> & { file?: string; sha256?: string };
export type ExportQueueResult = { jobs: ExportQueueJob[]; job?: ExportQueueJob };
