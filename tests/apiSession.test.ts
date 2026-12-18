import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
it("renews an expired session for a read without replaying writes", async () => {
  vi.resetModules();
  let sessions = 0,
    reads = 0;
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (route: string) => {
    calls.push(route);
    if (route === "/api/session")
      return Response.json({ token: "explicit-" + ++sessions });
    if (route === "/api/trends" && ++reads === 1)
      return Response.json({ code: "auth", error: "expired" }, { status: 401 });
    return Response.json({ items: [] });
  });
  const { api } = await import("../src/ui/api");
  expect(await api("/trends")).toEqual({ items: [] });
  expect(sessions).toBe(2);
  expect(reads).toBe(2);
});
it("never automatically resubmits a rejected edit and reconnects on the next explicit request", async () => {
  vi.resetModules();
  let sessions = 0,
    writes = 0;
  vi.stubGlobal("fetch", async (route: string) => {
    if (route === "/api/session")
      return Response.json({ token: "explicit-" + ++sessions });
    writes++;
    return writes === 1
      ? Response.json({ code: "auth" }, { status: 401 })
      : Response.json({ saved: true });
  });
  const { api } = await import("../src/ui/api");
  await expect(api("/projects/fixture/edit", { commands: [] })).rejects.toThrow(
    "不会自动重复提交",
  );
  expect(writes).toBe(1);
  expect(await api("/projects/fixture/edit", { commands: [] })).toEqual({
    saved: true,
  });
  expect(writes).toBe(2);
  expect(sessions).toBe(2);
});
it("reports an HTML login page instead of parsing it as saved content", async () => {
  vi.resetModules();
  let writes = 0;
  vi.stubGlobal("fetch", async (route: string) =>
    route === "/api/session"
      ? Response.json({ token: "explicit" })
      : (writes++,
        new Response("<html>login</html>", {
          headers: { "Content-Type": "text/html" },
        })),
  );
  const { api } = await import("../src/ui/api");
  await expect(
    api("/admin/trends/items", { title: "fixture" }),
  ).rejects.toThrow("登录已过期");
  expect(writes).toBe(1);
});
it("shares session initialization for simultaneous readonly panels", async () => {
  vi.resetModules();
  let sessions = 0;
  vi.stubGlobal("fetch", async (route: string) =>
    route === "/api/session"
      ? (sessions++, Response.json({ token: "explicit" }))
      : Response.json({ ok: true }),
  );
  const { api } = await import("../src/ui/api");
  await Promise.all([api("/trends"), api("/admin/trends/sources")]);
  expect(sessions).toBe(1);
});
