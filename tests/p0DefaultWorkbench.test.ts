import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveSurfaceMode } from "../src/ui/surfaceMode";
import { formatPointerTimecode } from "../src/ui/timelinePointer";

const source = (file: string) =>
  readFileSync(resolve(process.cwd(), file), "utf8");

describe("P0 default workbench entrypoint", () => {
  it("routes real locations to the expected surface", () => {
    expect(resolveSurfaceMode("/", "")).toBe("workbench");
    expect(resolveSurfaceMode("/", "?legacy=1")).toBe("workbench");
    expect(resolveSurfaceMode("/", "?home=1")).toBe("workbench");
    expect(resolveSurfaceMode("/", "?motion=1")).toBe("motion");
    expect(resolveSurfaceMode("/", "?render=1")).toBe("motion");
    expect(resolveSurfaceMode("/", "?headless=1")).toBe("motion");
    expect(resolveSurfaceMode("/admin", "?motion=1")).toBe("admin");
  });

  it("keeps desktop rendering explicit while the main window uses the workbench", () => {
    const electron = source("electron/main.cjs");
    const verifier = source("scripts/verify-desktop-package.mjs");

    expect(electron).toContain("service.url}/?t=0&render=1&snapshot=1");
    expect(electron).toContain("await window.loadURL(`${service.url}/`)");
    expect(verifier).toContain("Default Electron window did not load the primary App workbench");
    expect(verifier).toContain('`${base}/?motion=1&home=1`');
  });
});

describe("ClipForge pointer timecode", () => {
  it("formats valid pointer values and keeps invalid or idle values safe", () => {
    expect(formatPointerTimecode(Number.NaN)).toBe("--:--.--");
    expect(formatPointerTimecode(-500)).toBe("--:--.--");
    expect(formatPointerTimecode(0)).toBe("00:00.00");
    expect(formatPointerTimecode(2520)).toBe("00:02.52");
    expect(formatPointerTimecode(null)).toBe("--:--.--");
  });
});

describe("ClipForge pointer and tool state", () => {
  it("uses the App tool prop as the single timeline source of truth", () => {
    const timeline = source("src/ui/Timeline.tsx");

    expect(timeline).toContain("const tool = p.tool;");
    expect(timeline).not.toContain('useState<"select" | "blade">');
    expect(timeline).toContain('p.onTool("razor")');
    expect(timeline).toContain('className="timeline-pointer-telemetry mono"');
    expect(timeline).toContain('className="timeline-split-spark"');
  });
});
