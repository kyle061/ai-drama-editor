// Installed-process acceptance only; explicit manual reference fixture, no AI calls.
import assert from "node:assert/strict";
export async function verifyAdminPackage({ call, base, token }) {
  const before = await call("/bootstrap");
  const admin = await fetch(base + "/admin");
  assert.equal(admin.status, 200);
  assert.equal((await fetch(base + "/api/admin/trends")).status, 401);
  let config = await call("/admin/trends/sources");
  config = await call("/admin/trends/sources", {
    revision: config.revision,
    sources: [
      ...config.sources,
      {
        id: "native_manual_fixture",
        type: "manual",
        name: "Explicit installed admin fixture",
        enabled: true,
        url: "",
        license: "Explicit software acceptance fixture",
      },
    ],
  });
  const rejected = await fetch(base + "/api/admin/trends/sources", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      revision: config.revision,
      sources: config.sources,
      apiKey: "explicit-not-accepted",
    }),
  });
  assert(!rejected.ok, "Admin accepted AI credentials");
  let library = await call("/admin/trends");
  library = await call("/admin/trends/items", {
    revision: library.revision,
    sourceId: "native_manual_fixture",
    title: "Explicit installed reference",
    summary: "Manual reference fixture; no real hot ranking.",
    url: "https://example.com/installed-reference",
  });
  const item = library.items.find(
    (v) => v.title === "Explicit installed reference",
  );
  assert(item);
  assert.equal(item.heat.value, null);
  assert((await call("/trends")).items.some((v) => v.id === item.id));
  const project = await call("/projects", {
    name: "Installed admin citation fixture",
    mode: "edit",
    aspect: "16:9",
  });
  const route = "/projects/" + project.id;
  const preview = await call(route + "/cite", { id: item.id });
  assert.equal((await call(route)).trendSnapshots.length, 0);
  const cited = await call(route + "/confirm-operation", {
    previewId: preview.id,
  });
  assert.equal(cited.trendSnapshots[0].trendId, item.id);
  library = await call("/admin/trends/items/" + item.id + "/flags", {
    revision: library.revision,
    archived: true,
  });
  assert(!(await call("/trends")).items.some((v) => v.id === item.id));
  assert(
    (await call("/admin/trends")).items.some(
      (v) => v.id === item.id && v.archived,
    ),
  );
  assert.equal((await call(route)).trendSnapshots[0].summary, item.summary);
  const after = await call("/bootstrap");
  for (const field of [
    "providers",
    "assignments",
    "dataScope",
    "budgetLimit",
    "budgetSpent",
  ])
    assert.deepEqual(after.settings[field], before.settings[field]);
  assert.deepEqual(after.hasKeys, before.hasKeys);
  assert(
    (await call("/admin/trends/sources")).sources.some(
      (v) => v.id === "native_manual_fixture",
    ),
  );
  return {
    result: "PASS",
    adminRoute: true,
    credentialsUnchanged: true,
    sourcePersisted: true,
    citationApplied: true,
    archiveRetained: true,
    noAIRequests: true,
    scope:
      "Explicit manual source and citation fixture; no RSS provider quality or multi-user RBAC claim",
  };
}
