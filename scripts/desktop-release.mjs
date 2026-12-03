// Distribution tooling only. No project data, credentials or model requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

export const packages = [
  {
    installer: "AI-Auto-Studio-Windows-x64.exe",
    report: "Windows-x64-verification.json",
    platform: "win32",
    architecture: "x64",
  },
  {
    installer: "AI-Auto-Studio-macOS-Apple-Silicon.dmg",
    report: "macOS-arm64-verification.json",
    platform: "darwin",
    architecture: "arm64",
  },
];

export function validateReport(report, target, revision) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.equal(
    report.revision,
    revision,
    "Installer must be tested at this exact SHA",
  );
  assert.equal(report.platform, target.platform);
  assert.equal(report.architecture, target.architecture);
  assert.equal(report.result, "PASS");
  assert.equal(report.noKey, true);
  assert.equal(report.realMedia, true);
  assert.equal(report.codec, "h264");
  assert.equal(report.imageFixture?.result, "PASS");
  assert.equal(report.scriptNarrationFixture?.result, "PASS");
  assert.equal(report.integratedAssistantFixture?.result, "PASS");
  assert.equal(report.adminFixture?.result, "PASS");
  assert.equal(report.editorPlanningFixture?.result, "PASS");
  assert.equal(report.editorSubtitlesFixture?.result, "PASS");
  for (const field of [
    "grantAndBudgetBlocked",
    "combinedAtomicConfirm",
    "cancelUndoRedo",
    "noReplay",
    "exported",
  ])
    assert.equal(report.editorSubtitlesFixture?.[field], true);
  assert.equal(report.editorSubtitlesFixture.asrCalls, 1);
  assert.equal(report.editorSubtitlesFixture.planCalls, 1);
  assert.equal(report.videoLayersFixture?.result, "PASS");
  assert.equal(report.videoLayersFixture.modelRequests, 0);
  assert.equal(report.videoLayersFixture.layerCount, 2);
  for (const field of [
    "atomicCancelConfirmUndoRedo",
    "canonicalEdl",
    "overlayAction",
    "mepBoxAndTrack",
    "reopened",
    "exported",
    "fullDecode",
  ])
    assert.equal(report.videoLayersFixture[field], true);
  assert(report.videoLayersFixture.measuredOverlayPixel[0] > 200);
  assert.equal(report.videoLayersFixture.layoutExecution?.result, "PASS");
  assert.equal(report.videoLayersFixture.layoutExecution?.pauseResume, true);
  assert.equal(report.videoLayersFixture.layoutExecution?.actualSteps, 2);
  assert.equal(report.batchEditingFixture?.result, "PASS");
  for (const field of [
    "atomicCancelConfirmUndoRedo",
    "staleRejected",
    "scriptRejected",
  ])
    assert.equal(report.batchEditingFixture?.[field], true);
  assert.equal(report.batchEditingFixture.modelRequests, 0);
  for (const fixture of [
    report.batchEditingFixture,
    report.editorSubtitlesFixture,
  ]) {
    assert.equal(fixture.execution?.result, "PASS");
    assert.equal(fixture.execution?.pauseResume, true);
    assert.equal(fixture.execution?.staleRejected, true);
    assert.equal(fixture.execution?.sourceUnchangedUntilSave, true);
    assert(fixture.execution.actualSteps > 1);
  }
  assert.equal(report.batchEditingFixture.execution.takeoverRolledBack, true);
  assert.equal(report.editorConversationFixture?.result, "PASS");
  for (const field of [
    "conversationHistory",
    "actualFrameEvidence",
    "readOnlyUnchanged",
    "grantAndBudgetBlocked",
    "noModelReplay",
    "cancelConfirmUndoRedo",
    "exported",
  ])
    assert.equal(report.editorConversationFixture?.[field], true);
  assert.equal(report.multiRangeAssistantFixture?.result, "PASS");
  for (const field of [
    "singleSource",
    "splitAtomicRecords",
    "automaticCaptions",
    "persistedReuse",
    "noModelReplay",
    "cancelConfirmUndoRedo",
    "exported",
  ])
    assert.equal(report.multiRangeAssistantFixture?.[field], true);
  for (const field of [
    "originalProjectUnchanged",
    "noModelReplay",
    "budgetBlocked",
    "manualProviderRetry",
    "cancelConfirmUndoRedo",
    "exported",
    "readOnlyAndTruncation",
    "pauseWithoutReplay",
  ])
    assert.equal(report.editorPlanningFixture?.[field], true);
  for (const field of [
    "credentialsUnchanged",
    "sourcePersisted",
    "citationApplied",
    "archiveRetained",
  ])
    assert.equal(report.adminFixture?.[field], true);
  assert.equal(report.integratedAssistantFixture?.fullPlanReport, true);
  assert.equal(
    report.integratedAssistantFixture?.truncatedResponseRejected,
    true,
  );
  if (target.platform === "darwin")
    assert.equal(
      report.macSignature?.integrity,
      "PASS",
      "macOS resource seal was not verified",
    );
}

async function describeFile(directory, name) {
  const filename = path.join(directory, name);
  const stat = await fs.lstat(filename);
  assert(
    stat.isFile() && stat.size > 0,
    "Expected a nonempty regular release file",
  );
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return { name, bytes: stat.size, sha256: hash.digest("hex") };
}

export async function prepareRelease(directory, revision, version) {
  const assets = [];
  for (const target of packages) {
    const report = JSON.parse(
      await fs.readFile(path.join(directory, target.report), "utf8"),
    );
    validateReport(report, target, revision);
    const handle = await fs.open(path.join(directory, target.installer), "r");
    try {
      const { size } = await handle.stat();
      const signature = Buffer.alloc(target.platform === "win32" ? 2 : 4);
      assert(size >= (target.platform === "win32" ? 2 : 512));
      await handle.read(
        signature,
        0,
        signature.length,
        target.platform === "win32" ? 0 : size - 512,
      );
      assert.equal(
        signature.toString(),
        target.platform === "win32" ? "MZ" : "koly",
        "Wrong installer format",
      );
    } finally {
      await handle.close();
    }
    assets.push(await describeFile(directory, target.installer));
    assets.push(await describeFile(directory, target.report));
  }
  await fs.writeFile(
    path.join(directory, "release-manifest.json"),
    JSON.stringify(
      {
        version,
        revision,
        signing: {
          macOS: { identity: "ad-hoc", notarized: false, integrity: "PASS" },
          windows: { signed: false },
        },
        scope:
          "Installed process/API and macOS resource seal with explicit local fixtures; not native UI, real AI quality or Apple notarization",
        assets,
      },
      null,
      2,
    ) + "\n",
  );
  assets.push(await describeFile(directory, "release-manifest.json"));
  await fs.writeFile(
    path.join(directory, "SHA256SUMS.txt"),
    assets.map((asset) => `${asset.sha256}  ${asset.name}\n`).join(""),
  );
  assets.push(await describeFile(directory, "SHA256SUMS.txt"));
  return assets;
}

export function verifyUploadedAssets(remoteAssets, localAssets) {
  assert.equal(
    remoteAssets.length,
    localAssets.length,
    "Release must contain exactly the allowed files",
  );
  for (const local of localAssets) {
    const remote = remoteAssets.find((asset) => asset.name === local.name);
    assert(remote, `Missing uploaded asset: ${local.name}`);
    assert.equal(remote.state, "uploaded");
    assert.equal(remote.size, local.bytes);
    assert.equal(
      remote.digest,
      `sha256:${local.sha256}`,
      "GitHub upload digest mismatch",
    );
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function gh(...args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
}
async function api(endpoint, allowMissing = false) {
  const response = await fetch(`https://api.github.com/${endpoint}`, {
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(60000),
  });
  if (allowMissing && response.status === 404) return null;
  assert(response.ok, `GitHub read failed: HTTP ${response.status}`);
  return response.json();
}

export async function findRelease(repo, tag, read = api) {
  // Drafts without a created Git tag are absent from releases/tags/:tag.
  // The authenticated list includes them; read failures must still propagate.
  for (let page = 1; ; page++) {
    const releases = await read(
      `repos/${repo}/releases?per_page=100&page=${page}`,
    );
    const release = releases.find((item) => item.tag_name === tag);
    if (release) return release;
    if (releases.length < 100) return null;
  }
}

async function waitForVerification(repo, revision, branch) {
  const deadline = Date.now() + 18 * 60 * 1000;
  while (Date.now() < deadline) {
    const { workflow_runs: runs } = await api(
      `repos/${repo}/actions/workflows/verify.yml/runs?head_sha=${revision}&branch=${encodeURIComponent(branch)}&per_page=100`,
    );
    const run = runs.find(
      (item) =>
        item.head_sha === revision &&
        item.head_branch === branch &&
        ["push", "workflow_dispatch"].includes(item.event),
    );
    if (run) {
      const { jobs } = await api(
        `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`,
      );
      const check = jobs.find((job) => job.name === "protocol-and-editor");
      if (check?.status === "completed") {
        assert.equal(
          check.conclusion,
          "success",
          "Same-SHA full verification must pass before publication",
        );
        return run.html_url;
      }
    }
    console.log("Waiting for same-SHA protocol-and-editor verification");
    await delay(15000);
  }
  throw new Error(
    "Full verification did not finish; existing downloads remain unchanged",
  );
}

async function main() {
  const {
    GITHUB_REPOSITORY: repo,
    GITHUB_SHA: revision,
    GITHUB_REF_NAME: branch,
  } = process.env;
  assert.match(repo ?? "", /^[\w.-]+\/[\w.-]+$/);
  assert.match(revision ?? "", /^[a-f0-9]{40}$/);
  assert(["main", "codex/protocol-foundation"].includes(branch));
  const directory = path.resolve(".tools/desktop-release");
  const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const assets = await prepareRelease(directory, revision, version);
  const verification = await waitForVerification(repo, revision, branch);
  const tag = `desktop-v${version}-${revision.slice(0, 12)}`;
  // Query failures propagate. A network error must never be mistaken for "not found".
  const existing = await findRelease(repo, tag);
  if (existing && !existing.draft) {
    assert.equal(existing.target_commitish, revision);
    console.log(
      `Already published; immutable assets preserved: ${existing.html_url}`,
    );
    return;
  }
  // Never let an older or divergent branch build replace a newer download entry.
  const latest = await api(`repos/${repo}/releases/latest`, true);
  let makeLatest = true;
  if (latest && latest.tag_name !== tag) {
    assert.match(latest.target_commitish, /^[a-f0-9]{40}$/);
    const comparison = await api(
      `repos/${repo}/compare/${latest.target_commitish}...${revision}`,
    );
    makeLatest = ["ahead", "identical"].includes(comparison.status);
  }
  const root = `https://github.com/${repo}/releases/download/${tag}`;
  const notes = path.join(directory, "release-notes.md");
  await fs.writeFile(
    notes,
    `AI Auto Studio ${version} 开发预览版\n\n` +
      `- [macOS Apple Silicon · DMG](${root}/${packages[1].installer})\n` +
      `- [Windows x64 · 安装程序](${root}/${packages[0].installer})\n` +
      `- [SHA-256 校验清单](${root}/SHA256SUMS.txt)\n\n` +
      `源码：${revision}\n\n[完整测试](${verification})；两个平台均在安装介质内启动，验证无 Key 编辑、字幕、声音渐变、真实 MP4 与明确的本地 AI 协议夹具。\n\n` +
      `macOS 仅 Apple Silicon，完整 ad-hoc 资源签名已校验，但尚无 Developer ID 签名与 Apple 公证，Gatekeeper 仍可能拦截；Windows 仅 x64，尚未签名。\n\n` +
      `不等于真实模型内容质量或原生窗口/物理设备验收。仓库私有，下载需登录有仓库权限的 GitHub 账号。无需安装 Go、Python 或 Node.js。\n`,
  );
  if (!existing)
    gh(
      "release",
      "create",
      tag,
      "--repo",
      repo,
      "--target",
      revision,
      "--draft",
      "--title",
      `AI Auto Studio ${version} 开发预览 · ${revision.slice(0, 7)}`,
      "--notes-file",
      notes,
    );
  else assert.equal(existing.target_commitish, revision);
  // Replacing assets is permitted only inside an unpublished draft.
  gh(
    "release",
    "upload",
    tag,
    "--repo",
    repo,
    "--clobber",
    ...assets.map((asset) => path.join(directory, asset.name)),
  );
  const uploaded = await findRelease(repo, tag);
  assert(uploaded?.draft, "Uploaded release must still be a draft");
  verifyUploadedAssets(uploaded.assets, assets);
  gh(
    "release",
    "edit",
    tag,
    "--repo",
    repo,
    "--draft=false",
    `--latest=${makeLatest}`,
    "--notes-file",
    notes,
  );
  console.log(`Published: https://github.com/${repo}/releases/tag/${tag}`);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
