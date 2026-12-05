import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export async function evaluateInstalledWorkbench({ base, log }, operation, input) {
  const deadline = Date.now() + 15000;
  let target;
  while (!target && Date.now() < deadline) {
    const output = await fs.readFile(log, "utf8");
    const port = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    if (port) {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) })
        .then((response) => response.json()).catch(() => []);
      target = targets.find((entry) => entry.type === "page" && entry.url.startsWith(base + "/"));
    }
    if (!target) await delay(200);
  }
  assert(target?.webSocketDebuggerUrl, "Installed workbench render target is unavailable");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Installed workbench operation timed out")), 90000);
      const finish = (fn, value) => {
        clearTimeout(timeout);
        fn(value);
      };
      socket.addEventListener("error", () => finish(reject, new Error("Installed workbench debug socket failed")), { once: true });
      socket.addEventListener("open", () => socket.send(JSON.stringify({
        id: 1, method: "Runtime.evaluate", params: {
          expression: `(async () => {
            if (document.readyState === "loading") {
              await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
            }
            return (${operation.toString()})(${JSON.stringify(input)});
          })()`,
          awaitPromise: true, returnByValue: true,
        },
      })), { once: true });
      socket.addEventListener("message", (event) => {
        const data = JSON.parse(event.data);
        if (data.id !== 1) return;
        const error = data.error?.message ?? data.result?.exceptionDetails?.exception?.description;
        if (error) finish(reject, new Error(error));
        else finish(resolve, data.result?.result?.value);
      });
    });
  } finally {
    socket.close();
  }
}
