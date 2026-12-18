import { afterEach, expect, it, vi } from "vitest";
import { assistantPreview } from "../src/ui/api";
import type { AssistantProgress } from "../src/core/assistant";
const input = {
  autoCut: true,
  subtitles: false,
  goal: "完整方案",
  durationMs: 3000,
  language: "",
};
afterEach(() => vi.unstubAllGlobals());
function useResponse(response: Response) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (route: string) => {
    calls.push(route);
    if (route === "/api/session")
      return Response.json({ token: "explicit-test-session" });
    if (route === "/api/bootstrap") return Response.json({});
    return response;
  });
  return calls;
}
it("reads fragmented UTF-8 progress and the entire final proposal without duplicate requests", async () => {
  const payload = [
    {
      type: "progress",
      stage: "planning",
      detail: "正在生成完整方案",
      model: "fixture",
    },
    { type: "heartbeat" },
    {
      type: "result",
      preview: {
        kind: "operation-preview",
        id: "explicit-preview",
        assistantReport: { summary: "完整中文方案，一句也没有截断。" },
      },
    },
  ]
    .map((value) => JSON.stringify(value) + "\n")
    .join("");
  const bytes = new TextEncoder().encode(payload);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 2)
        controller.enqueue(bytes.slice(i, i + 2));
      controller.close();
    },
  });
  const calls = useResponse(
    new Response(stream, {
      headers: { "Content-Type": "application/x-ndjson" },
    }),
  );
  const progress: AssistantProgress[] = [];
  const result = await assistantPreview(
    "fixture-project",
    input,
    (value) => progress.push(value),
    new AbortController().signal,
  );
  expect(result.assistantReport?.summary).toBe(
    "完整中文方案，一句也没有截断。",
  );
  expect(progress.map((value) => value.stage)).toEqual(["planning"]);
  expect(calls.filter((value) => value.endsWith("/ai-edit"))).toHaveLength(1);
});
it("treats a stream ending without a final proposal as incomplete and never retries", async () => {
  const calls = useResponse(
    new Response(
      '{"type":"progress","stage":"planning","detail":"waiting"}\n',
      { headers: { "Content-Type": "application/x-ndjson" } },
    ),
  );
  await expect(
    assistantPreview("fixture", input, () => {}, new AbortController().signal),
  ).rejects.toThrow("未收到完整方案");
  expect(calls.filter((value) => value.endsWith("/ai-edit"))).toHaveLength(1);
});
it("reports an expired HTML login response without attempting to parse it as a plan", async () => {
  useResponse(
    new Response("<html>login</html>", {
      headers: { "Content-Type": "text/html" },
    }),
  );
  await expect(
    assistantPreview("fixture", input, () => {}, new AbortController().signal),
  ).rejects.toThrow("登录已失效");
});
