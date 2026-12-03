import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function motionWorkspacePlugin(): Plugin {
  const root = process.cwd();
  const timelinePath = path.join(root, "public", "workspace", "timeline.json");
  const historyDir = path.join(root, ".motion", "history");
  let writeChain: Promise<unknown> = Promise.resolve();

  const enqueueWrite = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = writeChain.then(task, task);
    writeChain = run.catch(() => undefined);
    return run;
  };

  async function atomicWrite(dest: string, content: string) {
    const tmp = `${dest}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, content);
    await fsp.rename(tmp, dest);
  }

  async function readJsonBody(req: NodeJS.ReadableStream) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  }

  async function saveSnapshot(timeline: unknown, reason: string) {
    await fsp.mkdir(historyDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const id = `v_${ts}_${crypto.randomBytes(2).toString("hex")}`;
    const clipCount = Array.isArray((timeline as any)?.motionTrack)
      ? (timeline as any).motionTrack.length
      : 0;
    const record = {
      id,
      createdAt: new Date().toISOString(),
      reason,
      clipCount,
      timeline,
    };
    await atomicWrite(
      path.join(historyDir, `${id}.json`),
      JSON.stringify(record, null, 2),
    );
    return record;
  }

  return {
    name: "motion-workspace-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split("?")[0] || "";
        if (!url.startsWith("/__motion/")) return next();

        res.setHeader("Content-Type", "application/json; charset=utf-8");

        try {
          if (url === "/__motion/timeline" && req.method === "GET") {
            const raw = await fsp.readFile(timelinePath, "utf8");
            const stat = await fsp.stat(timelinePath);
            res.end(
              JSON.stringify({
                timeline: JSON.parse(raw),
                mtimeMs: stat.mtimeMs,
              }),
            );
            return;
          }

          if (url === "/__motion/timeline" && req.method === "POST") {
            const body = await readJsonBody(req);
            if (!body.timeline) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing timeline payload" }));
              return;
            }
            const stat = await enqueueWrite(async () => {
              if (fs.existsSync(timelinePath)) {
                const prev = JSON.parse(
                  await fsp.readFile(timelinePath, "utf8"),
                );
                await saveSnapshot(prev, body.reason || "修改前自动快照");
              }
              await fsp.mkdir(path.dirname(timelinePath), { recursive: true });
              await atomicWrite(
                timelinePath,
                JSON.stringify(body.timeline, null, 2) + "\n",
              );
              return fsp.stat(timelinePath);
            });
            res.end(JSON.stringify({ ok: true, mtimeMs: stat.mtimeMs }));
            return;
          }

          if (url === "/__motion/snapshots" && req.method === "GET") {
            await fsp.mkdir(historyDir, { recursive: true });
            const files = (await fsp.readdir(historyDir))
              .filter((f) => f.endsWith(".json"))
              .sort()
              .reverse()
              .slice(0, 30);
            const snapshots = [];
            for (const file of files) {
              const parsed = JSON.parse(
                await fsp.readFile(path.join(historyDir, file), "utf8"),
              );
              snapshots.push({
                id: parsed.id,
                createdAt: parsed.createdAt,
                reason: parsed.reason,
                clipCount: parsed.clipCount,
              });
            }
            res.end(JSON.stringify({ snapshots }));
            return;
          }

          if (url === "/__motion/snapshots/restore" && req.method === "POST") {
            const body = await readJsonBody(req);
            const targetFile = path.join(
              historyDir,
              `${String(body.id || "").replace(/[^a-zA-Z0-9_-]/g, "")}.json`,
            );
            const snap = JSON.parse(await fsp.readFile(targetFile, "utf8"));
            if (fs.existsSync(timelinePath)) {
              const prev = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
              await saveSnapshot(prev, `回滚前自动备份 (${snap.id})`);
            }
            await fsp.writeFile(
              timelinePath,
              JSON.stringify(snap.timeline, null, 2) + "\n",
            );
            const stat = await fsp.stat(timelinePath);
            res.end(
              JSON.stringify({
                ok: true,
                timeline: snap.timeline,
                mtimeMs: stat.mtimeMs,
              }),
            );
            return;
          }
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            }),
          );
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), motionWorkspacePlugin()],
  root: ".",
  publicDir: "public",
  build: {
    outDir: "dist/ui",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3789",
      "/__motion": "http://127.0.0.1:3789",
    },
  },
});
