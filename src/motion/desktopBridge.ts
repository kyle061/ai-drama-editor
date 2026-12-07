export interface RenderProgressPayload {
  frame: number;
  totalFrames: number;
  percent: number;
  stage: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  openMediaFile: () => Promise<{
    canceled: boolean;
    filePath?: string;
    name?: string;
  }>;
  openSubtitleFile: () => Promise<{
    canceled: boolean;
    filePath?: string;
    name?: string;
    content?: string;
  }>;
  saveExportPath: (defaultName?: string) => Promise<{
    canceled: boolean;
    filePath?: string;
  }>;
  renderMp4: (options: {
    outputPath: string;
    resolution?: "720p" | "1080p" | "4k";
    fps?: 24 | 30 | 60;
    format?: "mp4" | "wav" | "gif";
    lufsTarget?: number;
  }) => Promise<{
    ok: boolean;
    canceled?: boolean;
    outputPath: string;
    frames: number;
    durationSec: number;
  }>;
  cancelRender?: () => Promise<{ canceled: boolean }>;
  revealInFolder: (filePath: string) => Promise<void>;
  getMusicAggregatorUrl?: () => Promise<{ url: string; managed: boolean }>;
  onRenderProgress: (cb: (p: RenderProgressPayload) => void) => () => void;
  onMenuAction: (cb: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    autoStudioDesktop?: DesktopBridge;
    __setMotionTime?: (sec: number) => void;
    __motionReady?: boolean;
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.autoStudioDesktop || null;
}
