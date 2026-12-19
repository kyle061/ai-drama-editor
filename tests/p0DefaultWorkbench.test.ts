import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) =>
  readFileSync(resolve(process.cwd(), file), "utf8");

describe("P0 default workbench entrypoint", () => {
  it("routes only explicit motion query flags to MotionStudio", () => {
    const main = source("src/ui/main.tsx");

    expect(main).toContain('params.get("motion") === "1"');
    expect(main).toContain('params.get("render") === "1"');
    expect(main).toContain('params.get("headless") === "1"');
    expect(main).not.toContain('params.get("legacy") !== "1"');
    expect(main).toContain(": import(\"./App\")");
    expect(main).toContain("import(\"../motion/MotionStudio\")");
  });

  it("keeps desktop rendering explicit while the main window uses the workbench", () => {
    const electron = source("electron/main.cjs");

    expect(electron).toContain("service.url}/?t=0&render=1&snapshot=1");
    expect(electron).toContain("await window.loadURL(`${service.url}/`)");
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
