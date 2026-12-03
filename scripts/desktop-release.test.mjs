import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  packages,
  prepareRelease,
  validateReport,
  verifyUploadedAssets,
  findRelease,
} from "./desktop-release.mjs";

const revision = "a".repeat(40);
const execution = {
  result: "PASS",
  actualSteps: 4,
  pauseResume: true,
  staleRejected: true,
  sourceUnchangedUntilSave: true,
  takeoverRolledBack: true,
};
const report = (target) => ({
  revision,
  platform: target.platform,
  architecture: target.architecture,
  result: "PASS",
  noKey: true,
  realMedia: true,
  codec: "h264",
  imageFixture: { result: "PASS" },
  multiRangeAssistantFixture: {
    result: "PASS",
    singleSource: true,
    splitAtomicRecords: true,
    automaticCaptions: true,
    persistedReuse: true,
    noModelReplay: true,
    cancelConfirmUndoRedo: true,
    exported: true,
  },
  editorSubtitlesFixture: {
    execution,
    result: "PASS",
    grantAndBudgetBlocked: true,
    combinedAtomicConfirm: true,
    cancelUndoRedo: true,
    noReplay: true,
    exported: true,
    asrCalls: 1,
    planCalls: 1,
  },
  videoLayersFixture: {
    layoutExecution: { ...execution, actualSteps: 2 },
    overlayAction: true,
    mepBoxAndTrack: true,
    result: "PASS",
    modelRequests: 0,
    layerCount: 2,
    atomicCancelConfirmUndoRedo: true,
    canonicalEdl: true,
    reopened: true,
    exported: true,
    fullDecode: true,
    measuredOverlayPixel: [250, 0, 0],
  },
  batchEditingFixture: {
    execution,
    result: "PASS",
    atomicCancelConfirmUndoRedo: true,
    staleRejected: true,
    scriptRejected: true,
    modelRequests: 0,
  },
  editorConversationFixture: {
    result: "PASS",
    conversationHistory: true,
    actualFrameEvidence: true,
    readOnlyUnchanged: true,
    grantAndBudgetBlocked: true,
    noModelReplay: true,
    cancelConfirmUndoRedo: true,
    exported: true,
  },
  editorPlanningFixture: {
    result: "PASS",
    originalProjectUnchanged: true,
    noModelReplay: true,
    budgetBlocked: true,
    manualProviderRetry: true,
    cancelConfirmUndoRedo: true,
    exported: true,
    readOnlyAndTruncation: true,
    pauseWithoutReplay: true,
  },
  adminFixture: {
    result: "PASS",
    credentialsUnchanged: true,
    sourcePersisted: true,
    citationApplied: true,
    archiveRetained: true,
  },
  scriptNarrationFixture: { result: "PASS" },
  integratedAssistantFixture: {
    result: "PASS",
    fullPlanReport: true,
    truncatedResponseRejected: true,
  },
  ...(target.platform === "darwin"
    ? { macSignature: { integrity: "PASS" } }
    : {}),
});

test("finds unpublished drafts without a Git tag and paginates without masking read failures", async () => {
  const draft = { tag_name: "desktop-target", draft: true, id: 12 };
  const paths = [];
  const found = await findRelease(
    "owner/repo",
    draft.tag_name,
    async (endpoint) => {
      paths.push(endpoint);
      return paths.length === 1
        ? Array.from({ length: 100 }, () => ({ tag_name: "other" }))
        : [draft];
    },
  );
  assert.equal(found, draft);
  assert.equal(paths.length, 2);
  assert(paths[1].endsWith("page=2"));
  assert.equal(
    await findRelease("owner/repo", "missing", async () => []),
    null,
  );
  await assert.rejects(
    findRelease("owner/repo", "target", async () => {
      throw new Error("read failed");
    }),
  );
});

test("rejects mixed revisions, wrong architectures and failed package acceptance", () => {
  const target = packages[0];
  validateReport(report(target), target, revision);
  for (const change of [
    { revision: "b".repeat(40) },
    { architecture: "arm64" },
    { result: "FAIL" },
    { noKey: false },
    { scriptNarrationFixture: null },
    { adminFixture: null },
    { integratedAssistantFixture: null },
    { integratedAssistantFixture: { result: "FAIL" } },
    { editorPlanningFixture: null },
    { editorSubtitlesFixture: null },
    { batchEditingFixture: { result: "PASS", modelRequests: 1 } },
    {
      videoLayersFixture: {
        result: "PASS",
        modelRequests: 0,
        layerCount: 2,
        measuredOverlayPixel: [0, 0, 0],
      },
    },
    { editorConversationFixture: null },
    {
      editorConversationFixture: {
        ...report(target).editorConversationFixture,
        actualFrameEvidence: false,
      },
    },
    { multiRangeAssistantFixture: null },
    { multiRangeAssistantFixture: { result: "FAIL" } },
    {
      multiRangeAssistantFixture: {
        ...report(target).multiRangeAssistantFixture,
        splitAtomicRecords: false,
      },
    },
    { editorPlanningFixture: { result: "FAIL" } },
    {
      editorPlanningFixture: {
        ...report(target).editorPlanningFixture,
        noModelReplay: false,
      },
    },
  ]) {
    assert.throws(() =>
      validateReport({ ...report(target), ...change }, target, revision),
    );
  }
  const mac = packages.find((p) => p.platform === "darwin");
  assert.throws(() =>
    validateReport({ ...report(mac), macSignature: undefined }, mac, revision),
  );
});

test("only explicit installers/reports enter manifest; checksums match uploaded bytes", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "desktop-distribution-"),
  );
  try {
    for (const target of packages) {
      const bytes =
        target.platform === "win32"
          ? Buffer.from("MZfixture")
          : Buffer.concat([
              Buffer.from("fixture"),
              Buffer.from("koly"),
              Buffer.alloc(508),
            ]);
      await fs.writeFile(path.join(directory, target.installer), bytes);
      await fs.writeFile(
        path.join(directory, target.report),
        JSON.stringify(report(target)),
      );
    }
    await fs.writeFile(
      path.join(directory, "must-not-upload.key"),
      "explicit fixture",
    );
    const assets = await prepareRelease(directory, revision, "0.3.0");
    assert.equal(assets.length, 6);
    assert(!assets.some((asset) => asset.name.endsWith(".key")));
    for (const asset of assets) {
      const bytes = await fs.readFile(path.join(directory, asset.name));
      assert.equal(asset.bytes, bytes.length);
      assert.equal(
        asset.sha256,
        createHash("sha256").update(bytes).digest("hex"),
      );
    }
    const remote = assets.map((asset) => ({
      ...asset,
      state: "uploaded",
      size: asset.bytes,
      digest: `sha256:${asset.sha256}`,
    }));
    verifyUploadedAssets(remote, assets);
    assert.throws(() => verifyUploadedAssets(remote.slice(1), assets));
    assert.throws(() =>
      verifyUploadedAssets([...remote, { name: "secret.key" }], assets),
    );
    assert.throws(() =>
      verifyUploadedAssets(
        remote.map((asset, i) =>
          i ? asset : { ...asset, digest: "sha256:wrong" },
        ),
        assets,
      ),
    );
    await fs.writeFile(
      path.join(directory, packages[1].installer),
      "wrong archive",
    );
    await assert.rejects(prepareRelease(directory, revision, "0.3.0"));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
