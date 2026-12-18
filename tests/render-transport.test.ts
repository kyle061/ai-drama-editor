import { describe, it, expect } from "vitest";
import type { Edl } from "@auto-studio/edl";
import { createEdlRenderer } from "../src/server/renderEdl.js";
import fixture from "../packages/edl/fixtures/example.edl.json";

const edl = fixture as Edl;
describe("Go 导出传输的不确定状态处理", () => {
  it("提交响应丢失后只核实和取消同一 ID，绝不重新提交", async () => {
    const calls: string[] = [];
    const render = createEdlRenderer(async <T>(route: string): Promise<T> => {
      calls.push(route);
      if (route === "/render-jobs") throw new Error("submission response lost");
      return {
        id: "job_lost",
        state: "cancelled",
        phase: "已取消",
        progress: 0,
      } as T;
    });
    await expect(
      render("job_lost", edl, [], new AbortController().signal, () => {}),
    ).rejects.toThrow("submission response lost");
    expect(calls).toEqual(["/render-jobs", "/render-jobs/job_lost/cancel"]);
  });
  it("取消与完成竞争时采用 Go 已核实的完成结果", async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const render = createEdlRenderer(async <T>(route: string): Promise<T> => {
      calls.push(route);
      if (route === "/render-jobs") {
        controller.abort();
        return {
          id: "job_race",
          state: "running",
          progress: 0,
          phase: "渲染",
        } as T;
      }
      return {
        id: "job_race",
        state: "completed",
        progress: 100,
        phase: "完成",
        outputPath: "/verified/output.mp4",
      } as T;
    });
    await expect(
      render("job_race", edl, [], controller.signal, () => {}),
    ).resolves.toMatchObject({ outputPath: "/verified/output.mp4" });
    expect(calls).toEqual(["/render-jobs", "/render-jobs/job_race/cancel"]);
  });
  it("Go 状态无法核实时明确报错，不假报成功或回退 Node 渲染", async () => {
    const calls: string[] = [];
    const render = createEdlRenderer(async <T>(route: string): Promise<T> => {
      calls.push(route);
      throw new Error("backend stopped");
    });
    await expect(
      render("job_unknown", edl, [], new AbortController().signal, () => {}),
    ).rejects.toMatchObject({ code: "render_status_unknown" });
    expect(calls).toEqual(["/render-jobs", "/render-jobs/job_unknown/cancel"]);
  });
});
