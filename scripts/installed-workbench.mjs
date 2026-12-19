import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

async function findInstalledWorkbenchTarget({ base, log }) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const output = await fs.readFile(log, "utf8");
    const port = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    if (port) {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1500),
      })
        .then((response) => response.json())
        .catch(() => []);
      const target = targets.find(
        (entry) => entry.type === "page" && entry.url.startsWith(base + "/"),
      );
      if (target?.webSocketDebuggerUrl) return target;
    }
    await delay(200);
  }
  return undefined;
}

export async function navigateInstalledWorkbench(context, url) {
  const target = await findInstalledWorkbenchTarget(context);
  assert(target?.webSocketDebuggerUrl, "Installed workbench render target is unavailable");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Installed workbench navigation timed out")), 15000);
      const finish = (fn, value) => {
        clearTimeout(timeout);
        fn(value);
      };
      socket.addEventListener("error", () => finish(reject, new Error("Installed workbench debug socket failed")), { once: true });
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ id: 1, method: "Page.navigate", params: { url } }));
      }, { once: true });
      socket.addEventListener("message", (event) => {
        const data = JSON.parse(event.data);
        if (data.id !== 1) return;
        if (data.error) finish(reject, new Error(data.error.message));
        else finish(resolve, data.result);
      });
    });
  } finally {
    socket.close();
  }
}

export async function evaluateInstalledWorkbench({ base, log }, operation, input, { viewport, userGesture = false } = {}) {
  const target = await findInstalledWorkbenchTarget({ base, log });
  assert(target?.webSocketDebuggerUrl, "Installed workbench render target is unavailable");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Installed workbench operation timed out")), 90000);
      const finish = (fn, value) => {
        clearTimeout(timeout);
        fn(value);
      };
      const send = (id, method, params) => socket.send(JSON.stringify({ id, method, params }));
      const evaluate = () => send(2, "Runtime.evaluate", {
        expression: `(async () => {
          if (document.readyState === "loading") {
            await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
          }
          return (${operation.toString()})(${JSON.stringify(input)});
        })()`,
        awaitPromise: true, returnByValue: true, userGesture,
      });
      let evaluation;
      socket.addEventListener("error", () => finish(reject, new Error("Installed workbench debug socket failed")), { once: true });
      socket.addEventListener("open", () => {
        if (viewport) send(1, "Emulation.setDeviceMetricsOverride", { ...viewport, mobile: false });
        else evaluate();
      }, { once: true });
      socket.addEventListener("message", (event) => {
        const data = JSON.parse(event.data);
        if (data.id === 1) {
          if (data.error) finish(reject, new Error(data.error.message));
          else evaluate();
          return;
        }
        if (data.id === 2) {
          evaluation = data;
          if (viewport) {
            send(3, "Emulation.clearDeviceMetricsOverride");
            return;
          }
        } else if (data.id !== 3) {
          return;
        }
        const error = data.error?.message ?? evaluation?.error?.message ??
          evaluation?.result?.exceptionDetails?.exception?.description ?? evaluation?.result?.exceptionDetails?.text;
        if (error) finish(reject, new Error(error));
        else finish(resolve, evaluation?.result?.result?.value);
      });
    });
  } finally {
    socket.close();
  }
}
