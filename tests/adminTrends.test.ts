import { expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import type { Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";
import type { TrendLibrary } from "../src/core/types";

it("keeps admin sources separate from AI settings and uses persisted Go records for atomic project citations", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "auto-admin-fixture-"),
  );
  // HTTP routing fixture only; the built UI is exercised separately in browser
  // and installed-package acceptance. npm test runs before Vite in a clean CI.
  const uiDir = path.join(directory, "explicit-routing-fixture");
  const index = "<!doctype html><main>Explicit admin route fixture</main>";
  await fs.mkdir(uiDir);
  await fs.writeFile(path.join(uiDir, "index.html"), index);
  let service = await startServer({ port: 0, directory, uiDir });
  const session = async () => {
    const response = await fetch(service.url + "/api/session", {
      headers: { "X-Jingxu-Client": "desktop-v1" },
    });
    return (await response.json()).token as string;
  };
  let token = await session();
  const request = async (route: string, body?: unknown, auth = true) => {
    const response = await fetch(service.url + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(auth ? { Authorization: "Bearer " + token } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, value: await response.json() };
  };
  const call = async <T>(route: string, body?: unknown): Promise<T> => {
    const { response, value } = await request("/api" + route, body);
    if (!response.ok) throw Error(value.error);
    return value;
  };
  try {
    const page = await fetch(service.url + "/admin");
    expect(page.status).toBe(200);
    expect(await page.text()).toBe(index);
    expect(
      (await request("/api/admin/trends", undefined, false)).response.status,
    ).toBe(401);
    const before = await call<{ settings: unknown; hasKeys: unknown }>(
      "/bootstrap",
    );
    const p = await call<Project>("/projects", {
      name: "Explicit admin integration fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const projectFile = path.join(p.directory, "project.json");
    const original = await fs.readFile(projectFile);
    const config = await call<{ revision: number; sources: unknown[] }>(
      "/admin/trends/sources",
    );
    const changed = await call<{ revision: number }>("/admin/trends/sources", {
      revision: config.revision,
      sources: [
        {
          id: "manual_reference",
          type: "manual",
          name: "明确人工来源",
          enabled: true,
          url: "",
          license: "Explicit fixture permission note",
        },
      ],
    });
    expect(changed.revision).toBe(config.revision + 1);
    const configResponse = JSON.stringify(await call("/admin/trends/sources"));
    expect(configResponse).not.toContain("providers");
    expect(configResponse).not.toContain("apiKey");
    expect(
      (
        await request("/api/admin/trends/sources", {
          revision: changed.revision,
          sources: [],
          apiKey: "explicit-rejected-fixture",
        })
      ).response.ok,
    ).toBe(false);
    let library = await call<TrendLibrary>("/admin/trends");
    library = await call<TrendLibrary>("/admin/trends/items", {
      revision: library.revision,
      sourceId: "manual_reference",
      title: "明确参考资料",
      summary: "Only explicit reference content.",
      url: "https://example.com/reference",
    });
    const record = library.items[0];
    expect(record.sourceName).toBe("明确人工来源");
    expect(record.heat.value).toBeNull();
    expect(await fs.readFile(projectFile)).toEqual(original);
    const visible = await call<TrendLibrary>("/trends");
    expect(visible.items[0].id).toBe(record.id);
    let preview = await call<OperationPreview>("/projects/" + p.id + "/cite", {
      id: record.id,
    });
    expect(await fs.readFile(projectFile)).toEqual(original);
    await call("/projects/" + p.id + "/discard-operation", {
      previewId: preview.id,
    });
    expect(await fs.readFile(projectFile)).toEqual(original);
    preview = await call<OperationPreview>("/projects/" + p.id + "/cite", {
      id: record.id,
    });
    const cited = await call<Project>(
      "/projects/" + p.id + "/confirm-operation",
      { previewId: preview.id },
    );
    expect(cited.trendSnapshots[0].summary).toBe(record.summary);
    let history = await call<OperationPreview>(
      "/projects/" + p.id + "/undo",
      {},
    );
    expect(
      (
        await call<Project>("/projects/" + p.id + "/confirm-operation", {
          previewId: history.id,
        })
      ).trendSnapshots,
    ).toHaveLength(0);
    history = await call<OperationPreview>("/projects/" + p.id + "/redo", {});
    expect(
      (
        await call<Project>("/projects/" + p.id + "/confirm-operation", {
          previewId: history.id,
        })
      ).trendSnapshots[0].trendId,
    ).toBe(record.id);
    const citedBytes = await fs.readFile(projectFile);
    library = await call<TrendLibrary>(
      "/admin/trends/items/" + record.id + "/flags",
      { revision: library.revision, archived: true },
    );
    expect((await call<TrendLibrary>("/trends")).items).toHaveLength(0);
    expect(await fs.readFile(projectFile)).toEqual(citedBytes);
    expect(
      (
        await request("/api/admin/trends/items/" + record.id + "/flags", {
          revision: (library.revision || 0) - 1,
          archived: false,
        })
      ).response.status,
    ).toBe(409);
    const after = await call<typeof before>("/bootstrap");
    for (const key of [
      "providers",
      "assignments",
      "dataScope",
      "budgetLimit",
      "budgetSpent",
    ])
      expect((after.settings as Record<string, unknown>)[key]).toEqual(
        (before.settings as Record<string, unknown>)[key],
      );
    expect(after.hasKeys).toEqual(before.hasKeys);
    service.engine.shutdown();
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
    service = await startServer({ port: 0, directory, uiDir });
    token = await session();
    expect((await call<TrendLibrary>("/admin/trends")).items[0].archived).toBe(
      true,
    );
    expect(
      (await call<Project>("/projects/" + p.id)).trendSnapshots[0].title,
    ).toBe(record.title);
    await call("/trends", {
      title: "Legacy manual client",
      summary: "Explicit old API fixture",
      url: "https://example.com/legacy",
    });
    expect((await call<TrendLibrary>("/trends")).items).toHaveLength(1);
  } finally {
    service.engine.shutdown();
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 30000);
