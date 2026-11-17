import { AppError } from "./errors.js";
import { nid } from "./ids.js";
import { clipDurationMs, formatTimecode } from "./time.js";
import type { Beat, Clip, Plan, PlanStep, Project, Shot } from "./types.js";

interface Piece {
  id: string;
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  mustKeep: boolean;
  locked: boolean;
  conflict: boolean;
  originClipId: string;
}

export interface PlanQuote {
  cost: number | null;
  basis: string;
}

export function buildEditPlan(
  project: Project,
  input: {
    goal: string;
    targetDurationMs: number;
    languages: string[];
    budgetLimit: number | null;
  },
): Plan {
  const steps: PlanStep[] = [];
  const videos = project.clips
    .filter((clip) => clip.track === "video")
    .sort((a, b) => a.timelineInMs - b.timelineInMs);
  if (videos.length === 0)
    throw new AppError(
      "empty_timeline",
      "时间线上还没有视频片段，请先导入素材",
    );
  let pieces = videos.map((clip) => pieceFromClip(project, clip));
  const pauses = (project.analysis?.beats ?? []).filter(
    (beat) => beat.kind === "pause",
  );
  for (const clip of videos) {
    const clipPauses = pauses
      .filter(
        (beat) =>
          beat.assetId === clip.assetId &&
          beat.sourceInMs >= clip.sourceInMs - 5 &&
          beat.sourceOutMs <= clip.sourceOutMs + 5,
      )
      .sort((a, b) => a.sourceInMs - b.sourceInMs);
    for (const pause of clipPauses) {
      const piece = pieces.find(
        (item) =>
          item.originClipId === clip.id &&
          item.sourceInMs <= pause.sourceInMs + 5 &&
          item.sourceOutMs >= pause.sourceOutMs - 5,
      );
      if (!piece) continue;
      if (piece.locked || piece.mustKeep) continue;
      const removal = removeRange(piece, pause);
      if (!removal) continue;
      pieces = pieces
        .filter((item) => item.id !== piece.id)
        .concat(removal.kept);
      steps.push(removal.step);
    }
  }
  const conflictBeat = (project.analysis?.beats ?? []).find(
    (beat) => beat.kind === "conflict",
  );
  if (conflictBeat) {
    const piece = pieces.find(
      (item) =>
        item.assetId === conflictBeat.assetId &&
        item.sourceInMs <= conflictBeat.sourceInMs + 5 &&
        item.sourceOutMs >= conflictBeat.sourceOutMs - 5,
    );
    const first = pieces.slice().sort((a, b) => a.sourceInMs - b.sourceInMs)[0];
    if (piece && first && piece.id !== first.id && !piece.locked) {
      steps.push(moveStep(piece, conflictBeat));
      pieces = [piece, ...pieces.filter((item) => item.id !== piece.id)];
    }
  }
  let flexible = pieces.filter(
    (piece) => !piece.mustKeep && !piece.locked && !piece.conflict,
  );
  while (sumPieces(pieces) > input.targetDurationMs && flexible.length > 0) {
    const victim = flexible[flexible.length - 1];
    const excess = sumPieces(pieces) - input.targetDurationMs;
    if (durationOf(victim) - excess >= 40) {
      steps.push({
        ...deleteStep(victim),
        action: "缩短片段尾部",
        impact: "保留片段前部，关联字幕同步裁切",
        commands: [
          {
            type: "trim",
            clipId: victim.id,
            sourceOutMs: victim.sourceOutMs - excess,
          },
        ],
      });
      victim.sourceOutMs -= excess;
      break;
    }
    steps.push(deleteStep(victim));
    pieces = pieces.filter((item) => item.id !== victim.id);
    flexible = pieces.filter(
      (piece) => !piece.mustKeep && !piece.locked && !piece.conflict,
    );
  }
  const keptMs = sumPieces(pieces);
  const conflict =
    keptMs > input.targetDurationMs
      ? {
          code: "duration_must_keep" as const,
          message: `按锁定、必留和冲突镜头保留后，成片仍有 ${formatTimecode(keptMs)}，长于目标 ${formatTimecode(input.targetDurationMs)}。需要你选择延长成片，或调整锁定后再生成方案。不会静默改动这些内容。`,
          mustKeepMs: keptMs,
          targetMs: input.targetDurationMs,
          clipIds: pieces
            .filter((piece) => piece.mustKeep || piece.locked || piece.conflict)
            .map((piece) => piece.originClipId),
          options: ["extend_duration", "keep_reviewing"] as Array<
            "extend_duration" | "keep_reviewing"
          >,
        }
      : null;
  const utterances = project.analysis?.utterances ?? [];
  let subtitleCount = 0;
  for (const utterance of utterances) {
    if (!utterance.text.trim() || utterance.text.startsWith("（未转写）"))
      continue;
    subtitleCount += 1;
    steps.push(subtitleStepReal(utterance, input.languages[0] ?? "en"));
  }
  if (subtitleCount === 0) {
    steps.push({
      id: nid("step"),
      index: 0,
      kind: "subtitle",
      targetLabel: "字幕轨",
      action: "不生成虚构对白",
      timeLabel: "整条时间线",
      purpose: "素材里没有可靠对白，不能把不存在的台词写成已有内容",
      impact: "不新增原文或译文",
      status: "pending",
      dependsOn: steps
        .filter((step) => step.kind === "edit")
        .map((step) => step.id),
      touches: [],
      commands: [],
      producesIds: [],
      costEstimate: 0,
      costBasis: "无外部调用",
    });
  }
  return finishPlan(
    project,
    input,
    steps,
    conflict,
    describeEdit(input.goal, steps, conflict),
  );
}

function pieceFromClip(project: Project, clip: Clip): Piece {
  const beats = project.analysis?.beats ?? [];
  return {
    id: clip.id,
    assetId: clip.assetId,
    sourceInMs: clip.sourceInMs,
    sourceOutMs: clip.sourceOutMs,
    mustKeep: clip.mustKeep,
    locked: clip.locked,
    conflict: beats.some(
      (beat) =>
        beat.kind === "conflict" &&
        beat.assetId === clip.assetId &&
        rangesOverlap(beat, clip),
    ),
    originClipId: clip.id,
  };
}

function removeRange(
  piece: Piece,
  pause: Beat,
): { kept: Piece[]; step: PlanStep } | null {
  const pauseIn = Math.max(piece.sourceInMs, pause.sourceInMs);
  const pauseOut = Math.min(piece.sourceOutMs, pause.sourceOutMs);
  if (pauseOut - pauseIn < 40) return null;
  const kept: Piece[] = [];
  const commands: PlanStep["commands"] = [];
  const producesIds: string[] = [];
  const rightId = `${piece.id}_r_${Math.round(pauseOut)}`;
  if (pauseIn - piece.sourceInMs < 40 && piece.sourceOutMs - pauseOut < 40) {
    commands.push({ type: "delete", clipId: piece.id, ripple: true });
  } else if (pauseIn - piece.sourceInMs < 40) {
    commands.push({
      type: "trim",
      clipId: piece.id,
      sourceInMs: pauseOut,
      sourceOutMs: piece.sourceOutMs,
    });
    kept.push({ ...piece, sourceInMs: pauseOut });
  } else if (piece.sourceOutMs - pauseOut < 40) {
    commands.push({
      type: "trim",
      clipId: piece.id,
      sourceInMs: piece.sourceInMs,
      sourceOutMs: pauseIn,
    });
    kept.push({ ...piece, sourceOutMs: pauseIn });
  } else {
    const midId = `${piece.id}_p_${Math.round(pauseIn)}`;
    commands.push(
      { type: "split", clipId: piece.id, atSourceMs: pauseIn, rightId: midId },
      { type: "split", clipId: midId, atSourceMs: pauseOut, rightId },
      { type: "delete", clipId: midId, ripple: true },
    );
    producesIds.push(rightId, midId);
    kept.push(
      { ...piece, sourceOutMs: pauseIn },
      {
        ...piece,
        id: rightId,
        sourceInMs: pauseOut,
        originClipId: piece.originClipId,
      },
    );
  }
  return {
    kept,
    step: {
      id: nid("step"),
      index: 0,
      kind: "edit",
      targetLabel: `片段 ${piece.originClipId}`,
      action: "移除停顿",
      timeLabel: `${formatTimecode(pauseIn)} – ${formatTimecode(pauseOut)}`,
      purpose: "删掉检测到的停顿，让前后对白接上",
      impact: `删除 ${formatTimecode(pauseOut - pauseIn)} 停顿，后续片段和关联字幕一起前移`,
      status: "pending",
      dependsOn: [],
      touches: [piece.originClipId, piece.id, rightId],
      commands,
      producesIds,
      highlightId: piece.originClipId,
      costEstimate: 0,
      costBasis: "本地编辑，无外部调用",
    },
  };
}

function moveStep(piece: Piece, beat: Beat): PlanStep {
  return {
    id: nid("step"),
    index: 0,
    kind: "edit",
    targetLabel: `片段 ${piece.id}`,
    action: "调整开头",
    timeLabel: formatTimecode(beat.sourceInMs),
    purpose: "把冲突镜头放到开头，先让人物矛盾出现",
    impact: "移动片段，成片时间和关联字幕一起更新",
    status: "pending",
    dependsOn: [],
    touches: [piece.id, piece.originClipId],
    commands: [{ type: "move", clipId: piece.id, timelineInMs: 0 }],
    producesIds: [],
    highlightId: piece.id,
    costEstimate: 0,
    costBasis: "本地编辑，无外部调用",
  };
}

function deleteStep(piece: Piece): PlanStep {
  return {
    id: nid("step"),
    index: 0,
    kind: "edit",
    targetLabel: `片段 ${piece.id}`,
    action: "删去多余尾部",
    timeLabel: `${formatTimecode(piece.sourceInMs)} – ${formatTimecode(piece.sourceOutMs)}`,
    purpose: "在不碰必留和锁定内容的前提下，把成片收到目标时长内",
    impact: "删除该片段；若有关联字幕，会同步移除并在记录里列出手动字幕",
    status: "pending",
    dependsOn: [],
    touches: [piece.id],
    commands: [{ type: "delete", clipId: piece.id, ripple: true }],
    producesIds: [],
    highlightId: piece.id,
    costEstimate: 0,
    costBasis: "本地编辑，无外部调用",
  };
}

function subtitleStepReal(
  utterance: {
    id: string;
    assetId: string;
    sourceInMs: number;
    sourceOutMs: number;
    text: string;
    language: string;
    uncertain: boolean;
  },
  targetLanguage: string,
): PlanStep {
  return {
    id: nid("step"),
    index: 0,
    kind: "subtitle",
    targetLabel: "字幕轨",
    action: "绑定原文字幕",
    timeLabel: `${formatTimecode(utterance.sourceInMs)} – ${formatTimecode(utterance.sourceOutMs)}`,
    purpose: "为保留对白绑定字幕；可到字幕页单独翻译",
    impact: "字幕随片段同步；当前步骤不发起在线翻译",
    status: "pending",
    dependsOn: [],
    touches: [utterance.assetId],
    commands: [],
    producesIds: [
      `cue_${utterance.id}`,
      `cue_${utterance.id}_${targetLanguage}`,
    ],
    subtitleBind: {
      assetId: utterance.assetId,
      sourceInMs: utterance.sourceInMs,
      sourceOutMs: utterance.sourceOutMs,
      text: utterance.text,
      language: utterance.language,
      uncertain: utterance.uncertain,
      targetLanguage,
    },
    costEstimate: 0,
    costBasis: "本地字幕绑定，无外部调用",
  };
}

function rangesOverlap(
  beat: { sourceInMs: number; sourceOutMs: number },
  clip: Clip,
): boolean {
  return (
    beat.sourceInMs < clip.sourceOutMs && beat.sourceOutMs > clip.sourceInMs
  );
}

function durationOf(piece: Piece): number {
  return Math.max(0, piece.sourceOutMs - piece.sourceInMs);
}

function sumPieces(pieces: Piece[]): number {
  return pieces.reduce((total, piece) => total + durationOf(piece), 0);
}

function describeEdit(
  goal: string,
  steps: PlanStep[],
  conflict: Plan["conflict"],
): string {
  if (conflict) return `${goal}。方案存在约束冲突，确认前不会改动锁定内容。`;
  return `${goal}。共 ${steps.length} 步，确认后连续执行。`;
}

function finishPlan(
  project: Project,
  input: {
    goal: string;
    targetDurationMs: number;
    languages: string[];
    budgetLimit: number | null;
  },
  steps: PlanStep[],
  conflict: Plan["conflict"],
  summary: string,
): Plan {
  const ordered = orderSteps(steps);
  return {
    id: nid("plan"),
    version: project.plans.length + 1,
    mode: project.mode,
    goal: input.goal,
    targetDurationMs: input.targetDurationMs,
    aspect: project.aspect,
    languages: input.languages,
    approved: false,
    budgetLimit: input.budgetLimit,
    budgetSpent: 0,
    currency: "CNY",
    conflict,
    steps: ordered,
    citedTrendIds: project.trendSnapshots.map((item) => item.trendId),
    createdAt: project.updatedAt,
    invalidated: false,
    summary,
  };
}

function orderSteps(steps: PlanStep[]): PlanStep[] {
  const edits = steps.filter((step) => step.kind === "edit");
  const rest = steps.filter((step) => step.kind !== "edit");
  const ordered = [...edits, ...rest];
  const editIds = edits.map((step) => step.id);
  return ordered.map((step, index) => {
    const dependsOn =
      step.kind === "edit"
        ? edits.slice(0, index).map((item) => item.id)
        : step.dependsOn.length > 0
          ? step.dependsOn
          : editIds;
    return { ...step, index: index + 1, dependsOn };
  });
}

export function buildGeneratePlan(
  project: Project,
  input: {
    goal: string;
    budgetLimit: number | null;
    languages: string[];
    quote: (shot: Shot) => PlanQuote;
  },
): Plan {
  if (project.shots.length === 0)
    throw new AppError("no_shots", "还没有分镜，不能生成镜头方案");
  const steps: PlanStep[] = [];
  for (const shot of project.shots.slice().sort((a, b) => a.order - b.order)) {
    const quote = input.quote(shot);
    const generateId = `gen_${shot.id}`;
    const placeId = `place_${shot.id}`;
    steps.push({
      id: generateId,
      index: 0,
      kind: "generate",
      targetLabel: `镜头 ${shot.order}`,
      action: "生成镜头",
      timeLabel: formatTimecode(shot.targetDurationMs),
      purpose: shot.action || "按分镜生成画面",
      impact:
        quote.cost == null
          ? "费用未知，确认后也不会把它当成 0 继续付费"
          : `预计 ${quote.cost}（${quote.basis}）`,
      status: "pending",
      dependsOn: [],
      touches: [shot.id],
      commands: [],
      producesIds: [generateId],
      highlightId: shot.id,
      shotId: shot.id,
      costEstimate: quote.cost,
      costBasis: quote.basis,
    });
    steps.push({
      id: placeId,
      index: 0,
      kind: "place",
      targetLabel: `视频轨 / 镜头 ${shot.order}`,
      action: "镜头入轨",
      timeLabel: "等待成片",
      purpose: "把已生成的真实视频放进时间线",
      impact: "只放入检测通过的视频；失败镜头留空，不拿文字占位冒充",
      status: "pending",
      dependsOn: [generateId],
      touches: [shot.id],
      commands: [],
      producesIds: [`clip_${shot.id}`],
      highlightId: shot.id,
      shotId: shot.id,
      costEstimate: 0,
      costBasis: "使用已生成文件，不再次计费",
    });
    if (shot.dialogue.trim()) {
      steps.push({
        id: `sub_${shot.id}`,
        index: 0,
        kind: "subtitle",
        targetLabel: `字幕 / 镜头 ${shot.order}`,
        action: "添加台词字幕",
        timeLabel: "随镜头",
        purpose: "按台词添加可校对字幕，可在字幕页翻译",
        impact: "有字幕不代表已经配音。音轨状态单独显示。",
        status: "pending",
        dependsOn: [placeId],
        touches: [shot.id],
        commands: [],
        producesIds: [`cue_${shot.id}`, `cue_${shot.id}_tr`],
        highlightId: shot.id,
        shotId: shot.id,
        subtitleBind: {
          assetId: "",
          sourceInMs: 0,
          sourceOutMs: shot.targetDurationMs,
          text: shot.dialogue,
          language: project.sourceLanguage,
          uncertain: false,
          targetLanguage: input.languages[0] ?? "en",
          shotId: shot.id,
        },
        costEstimate: 0,
        costBasis: "字幕不是配音，也不重复生成视频",
      });
    }
  }
  const ordered = steps.map((step, index) => ({ ...step, index: index + 1 }));
  const unknown = ordered.filter(
    (step) => step.kind === "generate" && step.costEstimate == null,
  ).length;
  return {
    id: nid("plan"),
    version: project.plans.length + 1,
    mode: "generate",
    goal: input.goal,
    targetDurationMs: project.shots.reduce(
      (total, shot) => total + shot.targetDurationMs,
      0,
    ),
    aspect: project.aspect,
    languages: input.languages,
    approved: false,
    budgetLimit: input.budgetLimit,
    budgetSpent: 0,
    currency: "CNY",
    conflict: null,
    steps: ordered,
    citedTrendIds: project.trendSnapshots.map((item) => item.trendId),
    createdAt: project.updatedAt,
    invalidated: false,
    summary: unknown
      ? `共 ${project.shots.length} 个镜头。有 ${unknown} 个镜头费用未知，连续执行会在这些镜头前停下。`
      : `共 ${project.shots.length} 个镜头。确认后在预算内连续生成并入轨。`,
  };
}

export interface AiEditOperation {
  action: "delete_range" | "move_to_start" | "add_subtitles" | "add_event";
  assetId?: string;
  sourceInMs?: number;
  sourceOutMs?: number;
  purpose?: string;
  impact?: string;
  text?: string;
}

export function assertAiOperationsLegal(
  project: Project,
  operations: AiEditOperation[],
): void {
  for (const operation of operations) {
    if (operation.action === "add_event") {
      throw new AppError(
        "invented_event",
        "方案包含素材中不存在的事件，已拒绝执行",
        { operation },
      );
    }
    if (
      (operation.action === "delete_range" ||
        operation.action === "move_to_start") &&
      operation.assetId
    ) {
      const asset = project.assets.find(
        (item) => item.id === operation.assetId,
      );
      if (!asset)
        throw new AppError("invented_event", "方案引用了素材库里没有的画面");
      const start = operation.sourceInMs ?? 0;
      const end = operation.sourceOutMs ?? 0;
      if (end <= start || end > asset.durationMs + 30) {
        throw new AppError("invented_event", "方案中的时间范围不在素材之内");
      }
      if (operation.text && project.analysis) {
        const known = project.analysis.utterances.some((item) =>
          item.text.includes(operation.text!),
        );
        if (!known)
          throw new AppError(
            "invented_event",
            "方案把素材里没有的对白当成了已有内容",
          );
      }
    }
  }
}

export function planFromAiOperations(
  project: Project,
  operations: AiEditOperation[],
  input: {
    goal: string;
    targetDurationMs: number;
    languages: string[];
    budgetLimit: number | null;
  },
): Plan {
  assertAiOperationsLegal(project, operations);
  if (
    operations.some(
      (item) =>
        item.action === "delete_range" || item.action === "move_to_start",
    )
  ) {
    const syntheticBeats: Beat[] = operations
      .filter((item) => item.action === "delete_range" && item.assetId)
      .map((item) => ({
        id: nid("beat"),
        kind: "pause" as const,
        assetId: item.assetId!,
        sourceInMs: item.sourceInMs ?? 0,
        sourceOutMs: item.sourceOutMs ?? 0,
        confidence: 1,
      }));
    const conflict = operations.find(
      (item) => item.action === "move_to_start" && item.assetId,
    );
    const analysis = {
      updatedAt: project.updatedAt,
      method: project.analysis?.method ?? "ai-plan",
      limitation:
        project.analysis?.limitation ?? "只采用落在现有素材时间里的操作",
      language: project.analysis?.language ?? project.sourceLanguage,
      uncertain: project.analysis?.uncertain ?? false,
      utterances: project.analysis?.utterances ?? [],
      shots: project.analysis?.shots ?? [],
      beats: [
        ...(project.analysis?.beats ?? []).filter(
          (beat) => beat.kind !== "pause",
        ),
        ...syntheticBeats,
        ...(conflict
          ? [
              {
                id: nid("beat"),
                kind: "conflict" as const,
                assetId: conflict.assetId!,
                sourceInMs: conflict.sourceInMs ?? 0,
                sourceOutMs: conflict.sourceOutMs ?? 0,
                confidence: 1,
              },
            ]
          : []),
      ],
    };
    return buildEditPlan({ ...project, analysis }, input);
  }
  return buildEditPlan(project, input);
}

export function rebuildSubtitleStep(
  utterance: {
    id: string;
    assetId: string;
    sourceInMs: number;
    sourceOutMs: number;
    text: string;
    language: string;
    uncertain: boolean;
  },
  targetLanguage: string,
): PlanStep {
  return subtitleStepReal(utterance, targetLanguage);
}
