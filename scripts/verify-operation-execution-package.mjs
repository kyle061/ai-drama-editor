// Acceptance tooling only. Exercises real installed Go execution, not a model.
import assert from "node:assert/strict";

export async function verifyOperationExecution({
  call,
  route,
  preview,
  cancel = false,
}) {
  assert.equal(preview.executionAvailable, true);
  const baseline = JSON.stringify(await call(route));
  const control = (action, version) =>
    call(route + "/operation-execution", {
      previewId: preview.id,
      action,
      version,
    });
  let state = await control("start");
  assert.equal(state.cursor, 0);
  assert.equal(state.state, "running");
  state = await control("advance", state.version);
  assert.equal(state.cursor, 1);
  assert.equal(state.last.operationId, preview.operations[0].operationId);
  assert.deepEqual(state.last.before, preview.operations[0].before);
  assert.deepEqual(state.last.after, preview.operations[0].after);
  assert.equal(
    JSON.stringify(await call(route)),
    baseline,
    "staged changes saved early",
  );
  if (cancel) {
    state = await control("takeover", state.version);
    assert.equal(state.state, "cancelled");
    await assert.rejects(
      call(route + "/confirm-operation", { previewId: preview.id }),
      /未完成|不能保存/,
    );
    assert.equal(JSON.stringify(await call(route)), baseline);
    await call(route + "/discard-operation", { previewId: preview.id });
    return { actualSteps: 1, takeoverRolledBack: true };
  }
  assert(state.total > 1);
  await assert.rejects(
    call(route + "/confirm-operation", { previewId: preview.id }),
    /未完成|不能保存/,
  );
  const prior = state.version;
  state = await control("pause", state.version);
  assert.equal(state.state, "paused");
  await assert.rejects(control("advance", state.version), /未运行|不能推进/);
  await assert.rejects(control("resume", prior), /进度已变化/);
  const actual = await call(
    route + "/operation-execution?previewId=" + encodeURIComponent(preview.id),
  );
  assert.equal(actual.cursor, 1);
  assert.equal(actual.version, state.version);
  state = await control("resume", state.version);
  while (state.state === "running") {
    const previous = state.cursor;
    state = await control("advance", state.version);
    assert.equal(state.cursor, previous + 1, state.error);
    assert.equal(
      state.last.operationId,
      preview.operations[previous].operationId,
    );
    assert.equal(JSON.stringify(await call(route)), baseline);
  }
  assert.equal(state.state, "ready", state.error);
  assert.deepEqual(state.timeline.clips, preview.after.clips);
  assert.deepEqual(state.timeline.cues, preview.after.cues);
  return {
    result: "PASS",
    actualSteps: state.cursor,
    pauseResume: true,
    staleRejected: true,
    sourceUnchangedUntilSave: true,
  };
}
