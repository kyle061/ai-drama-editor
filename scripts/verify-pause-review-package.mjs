import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

export async function seedPauseReviewFixture({ base, directory, ffmpeg, token }) {
  const source = path.join(directory, "pause-review.mp4");
  execFileSync(ffmpeg, [
    "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=royalblue:s=640x360:r=24:d=7",
    "-f", "lavfi", "-i",
    "aevalsrc=if(lt(t\\,0.6)+between(t\\,2\\,2.65)+gte(t\\,6.74)\\,0\\,0.45*sin(2*PI*440*t)):s=48000:d=7",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", source,
  ]);
  const read = async (route) => {
    const response = await fetch(base + "/__motion/" + route, {
      headers: { Authorization: "Bearer " + token },
    });
    assert(response.ok, route);
    return response.json();
  };
  const post = async (route, body, headers = {}) => {
    if (route === "upload-media" && body?.dataBase64) {
      const response = await fetch(base + "/__motion/upload-media", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/octet-stream",
          "X-Motion-File-Name": encodeURIComponent(String(body.name || "upload.bin")),
        },
        body: Buffer.from(String(body.dataBase64), "base64"),
      });
      const data = await response.json();
      return { status: response.status, ...data };
    }
    const response = await fetch(base + "/__motion/" + route, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    const data = await response.json();
    return { status: response.status, ...data };
  };
  const previous = (await read("timeline")).timeline;
  const asset = await post("upload-media", {
    name: "pause-review.mp4", dataBase64: (await fs.readFile(source)).toString("base64"),
  });
  assert(asset.ok, asset.error);
  const clip = { id: "pause-fixture-shot", type: "video", label: "停顿检测样片", src: asset.url, start: 0, end: 7 };
  assert((await post("timeline", { timeline: {
    ...previous, title: "停顿检测样片", width: 1280, height: 720, fps: 24, durationSec: 7, canvasOverlays: [],
    mediaTrack: [clip],
    motionTrack: [{
      id: "transition", component: "HighlightQuote", start: 6.68, end: 7,
      props: { quote: "转场" }, sfx: { name: "ding", volume: 0.8, offsetMs: 100 },
    }],
    subtitleTrack: [{ id: "after-pause", text: "后续对白", start: 5.05, end: 5.65 }],
    audioTracks: [
      { id: "voice-fixture", linkedMediaId: clip.id, src: asset.url, role: "voice", start: 0, end: 7 },
      { id: "music-fixture", src: "/__motion/bgm/warm-story?duration=2", role: "bgm", volume: 0.3, start: 5, end: 6.5 },
    ],
    lockedTracks: { motion: false, media: false, audio: false, subtitle: false, overlay: false },
  } })).ok, "Could not load pause review fixture");
  return { read, post, previous, clip };
}

export async function verifyPauseReviewPackage(options) {
  const { read, post, previous, clip } = await seedPauseReviewFixture(options);
  try {
    const baseline = await read("timeline");
    const auditBefore = await read("mep/audit");
    const inspect = () => post("director-chat", { prompt: "查找选中片段内的停顿", scope: "clip", targetClipId: clip.id });
    const review = await inspect();
    assert(review.ok && review.noOp, review.summary);
    assert.equal(baseline.tag, (await read("timeline")).tag);
    assert.equal(auditBefore.revision, (await read("mep/audit")).revision);
    const { batch, kept, target } = review.pauseReview;
    const [op] = batch.ops;
    const [head, middle] = op.cuts;
    assert.equal(op.cuts.length, 2);
    assert.equal(head.start, 0);
    assert(Math.abs(head.end - 0.54) < 0.03);
    assert(Math.abs(middle.start - 2.06) < 0.03 && Math.abs(middle.end - 2.59) < 0.03);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].reason, "与音效重叠");
    assert(Math.abs(kept[0].start - 6.74) < 0.03 && Math.abs(kept[0].end - 7) < 0.03);

    const headers = { "If-Match": target.timelineTag, "X-ClipForge-Project": target.projectId };
    const select = (indices) => ({ ...batch, ops: [{ ...op, selected: indices }] });
    assert.equal((await post("mep/apply", select([2, 2]), headers)).ok, false);
    assert.equal((await post("mep/apply", select([3]), headers)).ok, false);
    const changed = { ...op, cuts: [head, { ...middle, end: middle.end - 0.03 }], selected: [2] };
    assert.equal((await post("mep/apply", { ...batch, ops: [changed] }, headers)).status, 409);
    const result = await post("mep/apply", select([2]), headers);
    assert(result.ok, result.preview?.error);
    const removed = middle.end - middle.start;
    const timeline = result.timeline;
    assert.equal(timeline.mediaTrack.length, 2);
    assert.equal(timeline.mediaTrack[0].end, middle.start);
    assert.equal(timeline.mediaTrack[1].sourceStart, middle.end);
    assert(Math.abs(timeline.durationSec - (7 - removed)) < 0.001);
    assert(Math.abs(timeline.motionTrack[0].start - (6.68 - removed)) < 0.001);
    assert(Math.abs(timeline.subtitleTrack[0].start - (5.05 - removed)) < 0.001);
    assert(Math.abs(timeline.audioTracks.find((track) => track.role === "bgm").start - (5 - removed)) < 0.001);
    assert.deepEqual(timeline.audioTracks.filter((track) => track.role === "voice").map((track) => track.linkedMediaId),
      timeline.mediaTrack.map((item) => item.id));
    assert.equal((await post("mep/apply", select([1]), headers)).status, 409);
    assert((await post("mep/rollback", {
      id: result.receipt.id, projectId: target.projectId, timelineTag: (await read("timeline")).tag,
    })).ok);
    assert.equal((await read("timeline")).tag, baseline.tag);
    const next = (await inspect()).pauseReview.batch;
    const combined = await post("mep/apply", { ...next, ops: [{ ...next.ops[0], selected: [1, 2] }] }, headers);
    assert(combined.ok, combined.preview?.error);
    assert.equal(combined.timeline.mediaTrack[0].sourceStart, head.end);
    assert.equal(combined.timeline.mediaTrack[1].sourceStart, middle.end);
    assert((await post("mep/rollback", {
      id: combined.receipt.id, projectId: target.projectId, timelineTag: (await read("timeline")).tag,
    })).ok);
    assert.equal((await read("timeline")).tag, baseline.tag);
    return {
      candidates: 2, protectedSoundEffects: 1, selected: [2], removedSec: Number(removed.toFixed(3)),
      combined: [1, 2], restored: true,
    };
  } finally {
    assert((await post("timeline", { timeline: previous })).ok);
  }
}
