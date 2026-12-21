import { AppError } from "./errors.js";
import { nid } from "./ids.js";
import { clipDurationMs, clipSpeed, formatTimecode } from "./time.js";
import { FILTER_PRESETS } from "./filters.js";
import { analyzeQuality } from "./quality.js";
import type {
  Beat,
  Clip,
  ClipFilterPreset,
  Command,
  EditStrategy,
  Plan,
  PlanStep,
  PlanEvidence,
  Project,
  Shot,
  StyleTemplate,
} from "./types.js";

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

export function inferEditStrategy(
  goal: string,
  explicit?: EditStrategy,
): Exclude<EditStrategy, "auto"> {
  if (explicit && explicit !== "auto") return explicit;
  if (/预告|钩子|爆款|悬念|冲突前置|黄金3秒|hook|trailer/i.test(goal))
    return "trailer";
  if (/高光|混剪|快剪|卡点|集锦|montage|highlight/i.test(goal))
    return "highlight";
  if (/对白精剪|只留对白|保留对白|台词精剪|口播|dialogue/i.test(goal))
    return "dialogue";
  return "tight";
}

export function buildEditPlan(
  project: Project,
  input: {
    goal: string;
    targetDurationMs: number;
    languages: string[];
    budgetLimit: number | null;
    strategy?: EditStrategy;
    purposeOverrides?: Map<string, string>;
    styleTemplate?: StyleTemplate;
  },
): Plan {
  const videos = project.clips
    .filter((clip) => clip.track === "video")
    .sort((a, b) => a.timelineInMs - b.timelineInMs);
  if (videos.length === 0)
    throw new AppError(
      "empty_timeline",
      "时间线上还没有视频片段，请先导入素材",
    );

  const strategy = inferEditStrategy(input.goal, input.strategy);
  const canRewriteTrack = videos.every((c) => !c.locked && !c.mustKeep);
  const hasProtectedVideo = videos.some((c) => c.locked || c.mustKeep);
  const totalCurrentMs = videos.reduce((s, c) => s + clipDurationMs(c), 0);

  // Use rich multi-segment assembly for trailer / highlight / dialogue when unlocked and meaningful
  if (
    canRewriteTrack &&
    (strategy === "trailer" ||
      strategy === "highlight" ||
      (strategy === "dialogue" && (project.analysis?.utterances.length ?? 0) > 0))
  ) {
    const rich = buildSmartAssemblyPlan(project, videos, input, strategy);
    if (rich) return applyStyleTemplate(rich, project, input.styleTemplate);
  }

  const steps: PlanStep[] = [];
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
      const customPurpose =
        input.purposeOverrides?.get(
          `${pause.assetId}:${pause.sourceInMs}:${pause.sourceOutMs}`,
        ) || pause.text;
      const removal = removeRange(piece, pause, customPurpose, hasProtectedVideo);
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
    if (piece && first && piece.id !== first.id && !piece.locked && !piece.mustKeep) {
      steps.push(moveStep(piece, conflictBeat, !hasProtectedVideo));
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
            ripple: !hasProtectedVideo,
          },
        ],
      });
      victim.sourceOutMs -= excess;
      break;
    }
    steps.push(deleteStep(victim, !hasProtectedVideo));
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
  if (steps.length === 0 && totalCurrentMs <= input.targetDurationMs) {
    // If nothing needed cutting, at least check if gaps can be closed
    const hasGap = videos.some(
      (c, i) =>
        i > 0 &&
        c.timelineInMs >
          videos[i - 1].timelineInMs + clipDurationMs(videos[i - 1]) + 40,
    );
    if (hasGap && videos.every((clip) => !clip.locked && !clip.mustKeep)) {
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: "视频轨",
        action: "清理时间线空隙",
        timeLabel: "整条时间线",
        purpose: "收紧片段之间的黑屏间隙，让画面连贯衔接",
        impact: "所有视频片段无缝前移对齐",
        status: "pending",
        dependsOn: [],
        touches: videos.map((v) => v.id),
        commands: [{ type: "closeGaps", track: "video" }],
        producesIds: [],
        costEstimate: 0,
        costBasis: "本地编辑，无外部调用",
      });
    }
  }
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
  const plan = finishPlan(
    project,
    input,
    steps,
    conflict,
    describeEdit(input.goal, steps, conflict),
  );
  plan.strategy = strategy;
  return applyStyleTemplate(plan, project, input.styleTemplate);
}

function applyStyleTemplate(plan: Plan, project: Project, template?: StyleTemplate): Plan {
  if (!template) return plan;
  const transitionFor = (clip: Clip) => {
    const duration = Math.min(
      template.pace === "fast" ? 180 : 300,
      2000,
      Math.floor(clipDurationMs(clip) / 2),
    );
    return duration >= 40 ? duration : null;
  };
  const assembled = plan.steps
    .flatMap((step) => step.commands)
    .find((command) => command.type === "replaceTrackClips" && command.track === "video");
  if (assembled?.type === "replaceTrackClips") {
    for (const clip of assembled.clips) {
      if (clip.locked || clip.mustKeep) continue;
      if (template.recommendedFilter !== "none") clip.filter = { preset: template.recommendedFilter };
      if (template.recommendedTransition !== "none") {
        const duration = transitionFor(clip);
        if (duration != null) clip.transitionIn = { type: template.recommendedTransition, durationMs: duration };
      }
    }
    plan.summary = `${plan.summary} 已套用参考模版“${template.name}”，目标镜头间隔约 ${formatTimecode(template.avgCutDurationMs)}。`;
    return plan;
  }
  const clips = project.clips.filter(
    (clip) => clip.track === "video" && !clip.locked && !clip.mustKeep,
  );
  const commands: Command[] = [];
  for (const clip of clips) {
    if (template.recommendedFilter !== "none") {
      commands.push({
        type: "setFilter",
        clipId: clip.id,
        filter: { preset: template.recommendedFilter },
      });
    }
    if (template.recommendedTransition !== "none") {
      const duration = transitionFor(clip);
      if (duration != null)
        commands.push({
          type: "setTransition",
          clipId: clip.id,
          transition: { type: template.recommendedTransition, durationMs: duration },
        });
    }
  }
  if (!commands.length) return plan;
  const step: PlanStep = {
    id: nid("step"),
    index: 0,
    kind: "edit",
    targetLabel: "视频轨",
    action: "套用参考模版风格",
    timeLabel: `镜头节奏约 ${formatTimecode(template.avgCutDurationMs)}`,
    purpose: `依据 ${template.name} 的${template.pace === "fast" ? "快" : template.pace === "slow" ? "慢" : "中"}节奏套用滤镜和转场`,
    impact: `应用 ${template.recommendedFilter} 滤镜与 ${template.recommendedTransition} 转场，锁定和必留片段保持不变`,
    status: "pending",
    dependsOn: [],
    touches: clips.map((clip) => clip.id),
    commands,
    producesIds: [],
    costEstimate: 0,
    costBasis: "本地参考模版分析，无外部调用",
  };
  plan.steps = orderSteps(addPlanEvidence(project, [step, ...plan.steps]));
  plan.summary = `${plan.summary} 已套用参考模版“${template.name}”，目标镜头间隔约 ${formatTimecode(template.avgCutDurationMs)}。`;
  return plan;
}

interface ScoredCandidate {
  clip: Clip;
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  score: number;
  hasDialogue: boolean;
  label: string;
  mustKeep: boolean;
}

function buildSmartAssemblyPlan(
  project: Project,
  videos: Clip[],
  input: {
    goal: string;
    targetDurationMs: number;
    languages: string[];
    budgetLimit: number | null;
  },
  strategy: "trailer" | "highlight" | "dialogue",
): Plan | null {
  const mustKeepClips = videos.filter((c) => c.mustKeep || c.locked);
  const mustKeepMs = mustKeepClips.reduce((s, c) => s + clipDurationMs(c), 0);
  if (mustKeepMs > input.targetDurationMs) {
    const conflict = {
      code: "duration_must_keep" as const,
      message: `必留片段总时长 ${formatTimecode(mustKeepMs)} 已超过目标时长 ${formatTimecode(input.targetDurationMs)}。请延长目标时长或取消部分必留标记。`,
      mustKeepMs,
      targetMs: input.targetDurationMs,
      clipIds: mustKeepClips.map((c) => c.id),
      options: ["extend_duration", "keep_reviewing"] as Array<
        "extend_duration" | "keep_reviewing"
      >,
    };
    const plan = finishPlan(
      project,
      input,
      [],
      conflict,
      describeEdit(input.goal, [], conflict),
    );
    plan.strategy = strategy;
    return plan;
  }

  const utterances = project.analysis?.utterances ?? [];
  const pauses = (project.analysis?.beats ?? []).filter(
    (b) => b.kind === "pause",
  );
  const conflicts = (project.analysis?.beats ?? []).filter(
    (b) => b.kind === "conflict",
  );
  const shots = project.analysis?.shots ?? [];

  const steps: PlanStep[] = [];
  let assembled: Clip[] = [];
  let summaryPrefix = "";

  if (strategy === "dialogue" && utterances.length > 0) {
    // Keep all dialogue segments with 220ms breathing room + mustKeep clips
    const rawRanges: Array<{
      clip: Clip;
      inMs: number;
      outMs: number;
      text: string;
    }> = [];
    for (const clip of videos) {
      if (clip.mustKeep || clip.locked) {
        rawRanges.push({
          clip,
          inMs: clip.sourceInMs,
          outMs: clip.sourceOutMs,
          text: "必留片段",
        });
        continue;
      }
      const clipUtts = utterances
        .filter(
          (u) =>
            u.assetId === clip.assetId &&
            u.sourceOutMs > clip.sourceInMs &&
            u.sourceInMs < clip.sourceOutMs &&
            u.text.trim(),
        )
        .sort((a, b) => a.sourceInMs - b.sourceInMs);
      for (const u of clipUtts) {
        const inMs = Math.max(clip.sourceInMs, u.sourceInMs - 220);
        const outMs = Math.min(clip.sourceOutMs, u.sourceOutMs + 220);
        const prev = rawRanges[rawRanges.length - 1];
        if (prev && prev.clip.id === clip.id && inMs <= prev.outMs + 550) {
          prev.outMs = Math.max(prev.outMs, outMs);
          prev.text = prev.text + " / " + u.text.slice(0, 12);
        } else {
          rawRanges.push({ clip, inMs, outMs, text: u.text.slice(0, 20) });
        }
      }
    }
    if (rawRanges.length === 0) return null;
    let total = 0;
    for (const item of rawRanges) {
      const dur = item.outMs - item.inMs;
      if (dur < 120) continue;
      if (
        total + dur > input.targetDurationMs &&
        !item.clip.mustKeep &&
        !item.clip.locked &&
        assembled.length > 0
      )
        continue;
      assembled.push({
        ...structuredClone(item.clip),
        id: nid("clip"),
        timelineInMs: total,
        sourceInMs: item.inMs,
        sourceOutMs: item.outMs,
        transitionIn:
          assembled.length === 0 ? { type: "fade", durationMs: 250 } : null,
      });
      total += dur;
    }
    summaryPrefix = `对白精剪：保留 ${assembled.length} 段有效对白，剔除无声与冗余过场，成片约 ${formatTimecode(total)}。`;
    steps.push({
      id: nid("step"),
      index: 0,
      kind: "edit",
      targetLabel: "视频轨",
      action: `对白精剪重组（${assembled.length} 段）`,
      timeLabel: `00:00 – ${formatTimecode(total)}`,
      purpose: "只保留有台词的对白段落并留出 0.22s 呼吸缓冲，剪掉无声空镜",
      impact: `重组为 ${assembled.length} 个紧致对白片段，自动重绑字幕`,
      status: "pending",
      dependsOn: [],
      touches: videos.map((v) => v.id),
      commands: [{ type: "replaceTrackClips", track: "video", clips: assembled }],
      producesIds: assembled.map((c) => c.id),
      costEstimate: 0,
      costBasis: "本地智能分析，无外部调用",
    });
  } else {
    // Build scored candidate segments from analysis shots + clips
    const candidates: ScoredCandidate[] = [];
    for (const clip of videos) {
      const clipShots = shots
        .filter(
          (s) =>
            s.assetId === clip.assetId &&
            s.sourceOutMs > clip.sourceInMs + 200 &&
            s.sourceInMs < clip.sourceOutMs - 200,
        )
        .map((s) => ({
          inMs: Math.max(clip.sourceInMs, s.sourceInMs),
          outMs: Math.min(clip.sourceOutMs, s.sourceOutMs),
          energy: s.energy ?? 0.45,
          label: s.label,
        }));
      const rawSegs =
        clipShots.length > 0
          ? clipShots
          : splitIntoWindows(clip.sourceInMs, clip.sourceOutMs, 4500);
      for (const seg of rawSegs) {
        if (seg.outMs - seg.inMs < 600) continue;
        // Skip mostly silent segments unless mustKeep
        const silenceOverlap = pauses
          .filter((b) => b.assetId === clip.assetId)
          .reduce(
            (sum, b) =>
              sum +
              Math.max(
                0,
                Math.min(seg.outMs, b.sourceOutMs) -
                  Math.max(seg.inMs, b.sourceInMs),
              ),
            0,
          );
        const silenceRatio = silenceOverlap / (seg.outMs - seg.inMs);
        if (silenceRatio > 0.75 && !clip.mustKeep && !clip.locked) continue;

        const segUtts = utterances.filter(
          (u) =>
            u.assetId === clip.assetId &&
            u.sourceOutMs > seg.inMs &&
            u.sourceInMs < seg.outMs &&
            u.text.trim(),
        );
        const dramaticText = segUtts.some((u) =>
          /[?？!！]|凭什么|不可能|真相|离开|离婚|背叛|秘密|别走|为什么|怎么会/i.test(
            u.text,
          ),
        );
        const hitsConflict = conflicts.some(
          (b) =>
            b.assetId === clip.assetId &&
            b.sourceOutMs > seg.inMs &&
            b.sourceInMs < seg.outMs,
        );
        let score = seg.energy * 1.0;
        if (hitsConflict) score += 0.65;
        if (segUtts.length > 0) score += 0.4;
        if (dramaticText) score += 0.55;
        score -= silenceRatio * 0.5;
        if (clip.mustKeep || clip.locked) score += 1.5;

        candidates.push({
          clip,
          assetId: clip.assetId,
          sourceInMs: seg.inMs,
          sourceOutMs: seg.outMs,
          score,
          hasDialogue: segUtts.length > 0,
          label: segUtts[0]?.text.slice(0, 14) || seg.label,
          mustKeep: clip.mustKeep || clip.locked,
        });
      }
    }
    if (candidates.length === 0) return null;

    const targetMs = Math.max(3000, input.targetDurationMs);
    let cursor = 0;

    if (strategy === "trailer") {
      // 1) Golden 3-second Hook Teaser from the highest-scoring climax segment!
      const sortedByScore = [...candidates].sort((a, b) => b.score - a.score);
      const hookCand = sortedByScore[0];
      const hookDur = Math.min(
        3500,
        Math.max(1500, hookCand.sourceOutMs - hookCand.sourceInMs),
      );
      const hookClip: Clip = {
        ...structuredClone(hookCand.clip),
        id: nid("clip"),
        timelineInMs: 0,
        sourceInMs: hookCand.sourceInMs,
        sourceOutMs: hookCand.sourceInMs + hookDur,
        speed: 1,
        transitionIn: { type: "flash", durationMs: 260 },
        transitionOut: { type: "fade", durationMs: 220 },
      };
      assembled.push(hookClip);
      cursor += clipDurationMs(hookClip);

      // 2) Pick narrative arc segments across timeline (Opening -> Rising -> Climax/Cliffhanger)
      const remainingBudget = Math.max(0, targetMs - cursor);
      const pool = candidates.filter((c) => c !== hookCand || candidates.length === 1);
      const selected: ScoredCandidate[] = [];
      // Always include mustKeep first
      for (const c of pool.filter((x) => x.mustKeep)) {
        selected.push(c);
      }
      // Divide pool into 3 narrative buckets (Start / Mid / End) and pick top scored from each!
      const bucketCount = Math.min(3, pool.length);
      const bucketSize = Math.ceil(pool.length / bucketCount);
      for (let b = 0; b < bucketCount; b++) {
        const slice = pool
          .slice(b * bucketSize, (b + 1) * bucketSize)
          .filter((c) => !selected.includes(c))
          .sort((a, b2) => b2.score - a.score);
        for (const cand of slice) {
          const currentSelectedMs = selected.reduce(
            (sum, x) => sum + Math.min(5500, x.sourceOutMs - x.sourceInMs),
            0,
          );
          if (currentSelectedMs >= remainingBudget) break;
          selected.push(cand);
        }
      }
      // Restore narrative order (by original clip order and sourceInMs)
      selected.sort((a, b) => {
        const ai = videos.indexOf(a.clip);
        const bi = videos.indexOf(b.clip);
        return ai - bi || a.sourceInMs - b.sourceInMs;
      });
      for (const cand of selected) {
        const leftBudget = targetMs - cursor;
        if (leftBudget < 600 && !cand.mustKeep) break;
        const maxLen = cand.mustKeep
          ? cand.sourceOutMs - cand.sourceInMs
          : Math.min(5500, leftBudget, cand.sourceOutMs - cand.sourceInMs);
        if (maxLen < 400) continue;
        const nextClip: Clip = {
          ...structuredClone(cand.clip),
          id: nid("clip"),
          timelineInMs: cursor,
          sourceInMs: cand.sourceInMs,
          sourceOutMs: cand.sourceInMs + maxLen,
          speed: 1,
          transitionIn: { type: "fade", durationMs: 240 },
          transitionOut: null,
        };
        assembled.push(nextClip);
        cursor += clipDurationMs(nextClip);
      }
      if (assembled.length > 1) {
        assembled[assembled.length - 1].transitionOut = {
          type: "fade",
          durationMs: 450,
        };
      }
      summaryPrefix = `高能预告方案：前置「${hookCand.label}」作为黄金 ${(hookDur / 1000).toFixed(1)} 秒闪白钩子，串联 ${assembled.length - 1} 段剧情高光与悬念收尾，总时长 ${formatTimecode(cursor)}。`;
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: "视频轨（预告结构）",
        action: `黄金钩子前置 + ${assembled.length} 段高能预告重组`,
        timeLabel: `00:00 – ${formatTimecode(cursor)}`,
        purpose: `将高能片段「${hookCand.label}」提到开头抓住前3秒注意力，再按起承转合串联高光镜头并悬念收尾`,
        impact: `生成 ${assembled.length} 段高能预告，附带闪白开场与淡出收尾，关联字幕自动同步`,
        status: "pending",
        dependsOn: [],
        touches: videos.map((v) => v.id),
        commands: [
          { type: "replaceTrackClips", track: "video", clips: assembled },
        ],
        producesIds: assembled.map((c) => c.id),
        costEstimate: 0,
        costBasis: "本地智能分析，无外部调用",
      });
    } else {
      // Highlight Montage: pick top-scoring segments across ALL clips, crisp pacing!
      const perClipCount = new Map<string, number>();
      const ranked = [...candidates].sort((a, b) => b.score - a.score);
      const picked: ScoredCandidate[] = [];
      let estMs = 0;
      // Round-robin prioritize diversity across clips first
      for (const pass of [1, 2, 99]) {
        for (const cand of ranked) {
          if (picked.includes(cand)) continue;
          const cnt = perClipCount.get(cand.clip.id) ?? 0;
          if (!cand.mustKeep && cnt >= pass) continue;
          const segDur = cand.mustKeep
            ? cand.sourceOutMs - cand.sourceInMs
            : Math.min(4000, cand.sourceOutMs - cand.sourceInMs);
          if (estMs + segDur > targetMs && picked.length > 0 && !cand.mustKeep)
            continue;
          picked.push(cand);
          perClipCount.set(cand.clip.id, cnt + 1);
          estMs += segDur;
          if (estMs >= targetMs * 0.95) break;
        }
        if (estMs >= targetMs * 0.95) break;
      }
      picked.sort((a, b) => {
        const ai = videos.indexOf(a.clip);
        const bi = videos.indexOf(b.clip);
        return ai - bi || a.sourceInMs - b.sourceInMs;
      });
      for (const [idx, cand] of picked.entries()) {
        const leftBudget = targetMs - cursor;
        if (leftBudget < 500 && !cand.mustKeep) break;
        const speed = !cand.hasDialogue && !cand.mustKeep ? 1.15 : 1;
        const maxSource = cand.mustKeep
          ? cand.sourceOutMs - cand.sourceInMs
          : Math.min(
              Math.round(Math.min(4000, leftBudget) * speed),
              cand.sourceOutMs - cand.sourceInMs,
            );
        if (maxSource < 350) continue;
        const clip: Clip = {
          ...structuredClone(cand.clip),
          id: nid("clip"),
          timelineInMs: cursor,
          sourceInMs: cand.sourceInMs,
          sourceOutMs: cand.sourceInMs + maxSource,
          speed,
          transitionIn:
            idx === 0
              ? { type: "fade", durationMs: 300 }
              : { type: "fade", durationMs: 180 },
          transitionOut:
            idx === picked.length - 1
              ? { type: "fade", durationMs: 400 }
              : null,
        };
        assembled.push(clip);
        cursor += clipDurationMs(clip);
      }
      summaryPrefix = `高光快剪方案：精选 ${assembled.length} 个高能瞬间，空镜微加速 1.15x 并衔接过渡转场，总时长 ${formatTimecode(cursor)}。`;
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: "视频轨（高光混剪）",
        action: `精选 ${assembled.length} 段高光快剪`,
        timeLabel: `00:00 – ${formatTimecode(cursor)}`,
        purpose: "综合画面切换与声音能量挑选高能镜头，无对白画面适度提速增强节奏感",
        impact: `重组为 ${assembled.length} 段高光混剪，自动添加过渡淡入淡出`,
        status: "pending",
        dependsOn: [],
        touches: videos.map((v) => v.id),
        commands: [
          { type: "replaceTrackClips", track: "video", clips: assembled },
        ],
        producesIds: assembled.map((c) => c.id),
        costEstimate: 0,
        costBasis: "本地智能分析，无外部调用",
      });
    }
  }

  // If project has BGM audio clips, add smart BGM ducking step!
  const bgms = project.clips.filter(
    (c) =>
      c.track === "audio" &&
      !c.locked &&
      !c.mustKeep &&
      c.volume > 0.28,
  );
  if (bgms.length > 0 && videos.some((v) => v.audioStatus !== "none")) {
    steps.push({
      id: nid("step"),
      index: 0,
      kind: "edit",
      targetLabel: "背景音频轨",
      action: "智能压低 BGM 音量避让人声",
      timeLabel: "整条时间线",
      purpose: "视频含原生人声对白，将背景音乐压低至 22% 并加柔和淡入淡出，避免盖过台词",
      impact: `调整 ${bgms.length} 条音频片段音量为 22%`,
      status: "pending",
      dependsOn: [],
      touches: bgms.map((b) => b.id),
      commands: bgms.flatMap((b): Command[] => [
        { type: "setVolume", clipId: b.id, volume: 0.22 },
        {
          type: "setTransition",
          clipId: b.id,
          transition: { type: "fade", durationMs: 600 },
        },
        {
          type: "setTransitionOut",
          clipId: b.id,
          transition: { type: "fade", durationMs: 800 },
        },
      ]),
      producesIds: [],
      costEstimate: 0,
      costBasis: "本地音频混合，无外部调用",
    });
  }

  const plan = finishPlan(project, input, steps, null, summaryPrefix);
  plan.strategy = strategy;
  return plan;
}

function splitIntoWindows(
  startMs: number,
  endMs: number,
  windowMs: number,
): Array<{ inMs: number; outMs: number; energy: number; label: string }> {
  const out: Array<{
    inMs: number;
    outMs: number;
    energy: number;
    label: string;
  }> = [];
  let idx = 1;
  for (let t = startMs; t < endMs; t += windowMs) {
    const outMs = Math.min(endMs, t + windowMs);
    if (outMs - t < 400) break;
    out.push({ inMs: t, outMs, energy: 0.5, label: `片段 ${idx++}` });
  }
  return out;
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
  customPurpose?: string,
  preserveProtected = false,
): { kept: Piece[]; step: PlanStep } | null {
  const pauseIn = Math.max(piece.sourceInMs, pause.sourceInMs);
  const pauseOut = Math.min(piece.sourceOutMs, pause.sourceOutMs);
  if (pauseOut - pauseIn < 40) return null;
  const kept: Piece[] = [];
  const commands: PlanStep["commands"] = [];
  const producesIds: string[] = [];
  const rightId = `${piece.id}_r_${Math.round(pauseOut)}`;
  if (pauseIn - piece.sourceInMs < 40 && piece.sourceOutMs - pauseOut < 40) {
      commands.push({ type: "delete", clipId: piece.id, ripple: !preserveProtected });
  } else if (pauseIn - piece.sourceInMs < 40) {
    commands.push({
      type: "trim",
      clipId: piece.id,
      sourceInMs: pauseOut,
      sourceOutMs: piece.sourceOutMs,
      ripple: !preserveProtected,
    });
    kept.push({ ...piece, sourceInMs: pauseOut });
  } else if (piece.sourceOutMs - pauseOut < 40) {
    commands.push({
      type: "trim",
      clipId: piece.id,
      sourceInMs: piece.sourceInMs,
      sourceOutMs: pauseIn,
      ripple: !preserveProtected,
    });
    kept.push({ ...piece, sourceOutMs: pauseIn });
  } else {
    const midId = `${piece.id}_p_${Math.round(pauseIn)}`;
    commands.push(
      { type: "split", clipId: piece.id, atSourceMs: pauseIn, rightId: midId },
      { type: "split", clipId: midId, atSourceMs: pauseOut, rightId },
      { type: "delete", clipId: midId, ripple: !preserveProtected },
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
      action: customPurpose ? "剪去冗余区间" : "移除停顿",
      timeLabel: `${formatTimecode(pauseIn)} – ${formatTimecode(pauseOut)}`,
      purpose: customPurpose || "删掉检测到的停顿，让前后对白接上",
      impact: `删除 ${formatTimecode(pauseOut - pauseIn)}，后续片段和关联字幕一起前移`,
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

function moveStep(piece: Piece, beat: Beat, ripple = true): PlanStep {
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
    commands: [{ type: "move", clipId: piece.id, timelineInMs: 0, ripple }],
    producesIds: [],
    highlightId: piece.id,
    costEstimate: 0,
    costBasis: "本地编辑，无外部调用",
  };
}

function deleteStep(piece: Piece, ripple = true): PlanStep {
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
    commands: [{ type: "delete", clipId: piece.id, ripple }],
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
  const ordered = orderSteps(addPlanEvidence(project, steps));
  const quality = analyzeQuality(project);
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
    quality,
  };
}

function addPlanEvidence(project: Project, steps: PlanStep[]): PlanStep[] {
  const analysis = project.analysis;
  return steps.map((step) => {
    const evidence: PlanEvidence[] = [];
    const seen = new Set<string>();
    const add = (item: PlanEvidence) => {
      const key = `${item.kind}:${item.id}`;
      if (!seen.has(key) && evidence.length < 4) {
        seen.add(key);
        evidence.push(item);
      }
    };
    const touchedClips = project.clips.filter((clip) => step.touches.includes(clip.id));
    for (const clip of touchedClips) {
      const range = {
        inMs: clip.timelineInMs,
        outMs: clip.timelineInMs + clipDurationMs(clip),
      };
      add({
        kind: "clip",
        id: clip.id,
        label: `镜头 ${clip.id}`,
        summary: `当前时间线片段 ${formatTimecode(range.inMs)} – ${formatTimecode(range.outMs)}`,
        assetId: clip.assetId,
        timeRange: range,
        timecode: `${formatTimecode(range.inMs)} – ${formatTimecode(range.outMs)}`,
      });
      if (!analysis) continue;
      const sourceIn = clip.sourceInMs;
      const sourceOut = clip.sourceOutMs;
      for (const utterance of analysis.utterances) {
        if (
          utterance.assetId !== clip.assetId ||
          utterance.sourceInMs >= sourceOut ||
          utterance.sourceOutMs <= sourceIn
        )
          continue;
        add({
          kind: "utterance",
          id: utterance.id,
          label: "对白",
          summary: utterance.uncertain ? "需要人工确认的对白" : utterance.text,
          assetId: utterance.assetId,
          timeRange: { inMs: utterance.sourceInMs, outMs: utterance.sourceOutMs },
          timecode: `${formatTimecode(utterance.sourceInMs)} – ${formatTimecode(utterance.sourceOutMs)}`,
          confidence: utterance.confidence,
          uncertain: utterance.uncertain,
        });
      }
      for (const beat of analysis.beats) {
        if (
          beat.assetId !== clip.assetId ||
          beat.sourceInMs >= sourceOut ||
          beat.sourceOutMs <= sourceIn
        )
          continue;
        add({
          kind: "beat",
          id: beat.id,
          label: beat.kind === "conflict" ? "冲突峰值" : "节奏标记",
          summary:
            beat.text?.trim() ||
            (beat.kind === "conflict" ? "检测到情绪冲突峰值" : "检测到节奏变化"),
          assetId: beat.assetId,
          timeRange: { inMs: beat.sourceInMs, outMs: beat.sourceOutMs },
          timecode: `${formatTimecode(beat.sourceInMs)} – ${formatTimecode(beat.sourceOutMs)}`,
          confidence: beat.confidence,
        });
      }
      for (const shot of analysis.shots) {
        if (
          shot.assetId !== clip.assetId ||
          shot.sourceInMs >= sourceOut ||
          shot.sourceOutMs <= sourceIn
        )
          continue;
        add({
          kind: "shot",
          id: shot.id,
          label: shot.label || "镜头",
          summary: shot.label || "分析得到的镜头范围",
          assetId: shot.assetId,
          timeRange: { inMs: shot.sourceInMs, outMs: shot.sourceOutMs },
          timecode: `${formatTimecode(shot.sourceInMs)} – ${formatTimecode(shot.sourceOutMs)}`,
          confidence: shot.energy,
        });
      }
    }
    if (step.subtitleBind) {
      add({
        kind: "utterance",
        id: step.subtitleBind.text || step.id,
        label: "对白字幕",
        summary: step.subtitleBind.uncertain
          ? "需要人工确认的对白字幕"
          : step.subtitleBind.text,
        assetId: step.subtitleBind.assetId || undefined,
        timeRange: {
          inMs: step.subtitleBind.sourceInMs,
          outMs: step.subtitleBind.sourceOutMs,
        },
        timecode: `${formatTimecode(step.subtitleBind.sourceInMs)} – ${formatTimecode(step.subtitleBind.sourceOutMs)}`,
        uncertain: step.subtitleBind.uncertain,
      });
    }
    const reliableEvidence =
      !!analysis &&
      !analysis.uncertain &&
      evidence.some(
        (item) =>
          item.kind !== "clip" &&
          !item.uncertain &&
          (item.confidence === undefined || item.confidence >= 0.5),
      );
    return {
      ...step,
      evidence,
      evidenceSummary:
        reliableEvidence
          ? evidence.map((item) => item.summary).join(" · ")
          : "需要人工确认",
    };
  });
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

export interface AiAssembleSegment {
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  speed?: number;
  transitionIn?: { type: "fade" | "flash"; durationMs: number } | null;
  transitionOut?: { type: "fade"; durationMs: number } | null;
  filter?: ClipFilterPreset;
  volume?: number;
  purpose?: string;
}

export interface AiEditOperation {
  action:
    | "assemble_segments"
    | "delete_range"
    | "trim_clip"
    | "move_to_start"
    | "reorder_clip"
    | "set_speed"
    | "set_transition"
    | "set_filter"
    | "set_volume"
    | "close_gaps"
    | "add_subtitles"
    | "add_event";
  assetId?: string;
  clipId?: string;
  target?: "all" | "video" | "audio";
  sourceInMs?: number;
  sourceOutMs?: number;
  timelineInMs?: number;
  speed?: number;
  volume?: number;
  transitionType?: "fade" | "flash" | "none";
  transitionSide?: "in" | "out" | "both";
  durationMs?: number;
  filterPreset?: ClipFilterPreset;
  segments?: AiAssembleSegment[];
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
    if (operation.action === "assemble_segments") {
      if (!operation.segments || operation.segments.length === 0) {
        throw new AppError("invented_event", "方案中的重组片段列表为空");
      }
      for (const seg of operation.segments) {
        const asset = project.assets.find((item) => item.id === seg.assetId);
        if (!asset)
          throw new AppError("invented_event", "方案引用了素材库里没有的画面");
        if (
          seg.sourceOutMs <= seg.sourceInMs + 39 ||
          seg.sourceInMs < 0 ||
          (asset.kind !== "image" && seg.sourceOutMs > asset.durationMs + 50)
        ) {
          throw new AppError("invented_event", "方案中的时间范围不在素材之内");
        }
      }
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
      if (end <= start || end > asset.durationMs + 50) {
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
    strategy?: EditStrategy;
  },
): Plan {
  assertAiOperationsLegal(project, operations);

  const steps: PlanStep[] = [];
  const assembleOp = operations.find(
    (op) => op.action === "assemble_segments" && op.segments?.length,
  );
  const directOps = operations.filter((op) =>
    [
      "trim_clip",
      "reorder_clip",
      "set_speed",
      "set_transition",
      "set_filter",
      "set_volume",
      "close_gaps",
    ].includes(op.action),
  );
  const rangeOps = operations.filter(
    (op) => op.action === "delete_range" || op.action === "move_to_start",
  );

  // 1. If AI chose full sequence assembly (best for trailers, highlights, re-cuts!)
  const protectedVideos = project.clips.filter(
    (clip) => clip.track === "video" && (clip.locked || clip.mustKeep),
  );
  if (assembleOp && assembleOp.segments?.length && protectedVideos.length > 0) {
    steps.push({
      id: nid("step"),
      index: 0,
      kind: "edit",
      targetLabel: "视频轨（受保护片段）",
      action: "保留锁定与必保片段",
      timeLabel: "整条时间线",
      purpose:
        "AI 重组请求包含锁定或必保片段，已保留这些片段的原始 ID、源范围和属性，避免自动删除、裁切或移动。",
      impact: "未对受保护视频发送重组命令，请先解除保护后再重新生成。",
      status: "pending",
      dependsOn: [],
      touches: protectedVideos.map((clip) => clip.id),
      commands: [],
      producesIds: [],
      costEstimate: 0,
      costBasis: "本地保护规则",
    });
  } else if (assembleOp && assembleOp.segments?.length) {
    let cursor = 0;
    const newClips: Clip[] = [];
    for (const seg of assembleOp.segments) {
      const asset = project.assets.find((a) => a.id === seg.assetId)!;
      const existingClip = project.clips.find(
        (c) => c.assetId === seg.assetId && c.track === "video",
      );
      const speed =
        seg.speed && seg.speed >= 0.25 && seg.speed <= 4 ? seg.speed : 1;
      const clampedOut =
        asset.kind === "image"
          ? seg.sourceOutMs
          : Math.min(asset.durationMs, seg.sourceOutMs);
      const clampedIn = Math.max(0, Math.min(clampedOut - 40, seg.sourceInMs));
      const clip: Clip = {
        id: nid("clip"),
        assetId: asset.id,
        track: "video",
        timelineInMs: cursor,
        sourceInMs: Math.round(clampedIn),
        sourceOutMs: Math.round(clampedOut),
        speed,
        locked: false,
        mustKeep: false,
        volume:
          seg.volume != null && seg.volume >= 0 && seg.volume <= 2
            ? seg.volume
            : existingClip?.volume ?? 1,
        transitionIn: seg.transitionIn ?? null,
        transitionOut: seg.transitionOut ?? null,
        filter:
          seg.filter && seg.filter !== "none"
            ? { preset: seg.filter }
            : existingClip?.filter ?? null,
        cropX: existingClip?.cropX ?? 0.5,
        cropY: existingClip?.cropY ?? 0.5,
        audioStatus: asset.hasAudio ? "native" : "none",
      };
      newClips.push(clip);
      cursor += clipDurationMs(clip);
    }
    const segSummary = assembleOp.segments
      .slice(0, 4)
      .map((s, i) => `${i + 1}.${s.purpose || formatTimecode(s.sourceInMs)}`)
      .join(" → ");
    steps.push({
      id: nid("step"),
      index: 0,
      kind: "edit",
      targetLabel: `视频轨（${newClips.length} 段精选）`,
      action: `AI 导演成片重组（${newClips.length} 段）`,
      timeLabel: `00:00 – ${formatTimecode(cursor)}`,
      purpose: assembleOp.purpose || segSummary || "按导演叙事节奏精选并重排素材片段",
      impact: `重组为 ${newClips.length} 个片段，成片总长 ${formatTimecode(cursor)}，关联字幕自动重绑`,
      status: "pending",
      dependsOn: [],
      touches: project.clips
        .filter((c) => c.track === "video")
        .map((c) => c.id),
      commands: [
        { type: "replaceTrackClips", track: "video", clips: newClips },
      ],
      producesIds: newClips.map((c) => c.id),
      costEstimate: 0,
      costBasis: "本地执行 AI 剪辑指令",
    });
  } else if (rangeOps.length > 0) {
    // 2. Range deletions & conflict fronting (preserve AI's real purpose!)
    const purposeOverrides = new Map<string, string>();
    const syntheticBeats: Beat[] = rangeOps
      .filter((item) => item.action === "delete_range" && item.assetId)
      .map((item) => {
        const sIn = item.sourceInMs ?? 0;
        const sOut = item.sourceOutMs ?? 0;
        if (item.purpose)
          purposeOverrides.set(`${item.assetId}:${sIn}:${sOut}`, item.purpose);
        return {
          id: nid("beat"),
          kind: "pause" as const,
          assetId: item.assetId!,
          sourceInMs: sIn,
          sourceOutMs: sOut,
          text: item.purpose,
          confidence: 1,
        };
      });
    const conflict = rangeOps.find(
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
                text: conflict.purpose,
                confidence: 1,
              },
            ]
          : []),
      ],
    };
    const basePlan = buildEditPlan(
      { ...project, analysis },
      { ...input, strategy: "tight", purposeOverrides },
    );
    steps.push(...basePlan.steps.filter((s) => s.kind === "edit"));
  }

  // 3. Apply direct clip-level / global polishing operations (speed, transitions, filters, volume, trim, reorder)
  const resolveTargets = (op: AiEditOperation): Clip[] => {
    if (op.clipId) {
      const c = project.clips.find(
        (x) => x.id === op.clipId && !x.locked && !x.mustKeep,
      );
      return c ? [c] : [];
    }
    const trackFilter =
      op.target === "audio"
        ? (c: Clip) => c.track === "audio"
        : op.target === "all"
          ? () => true
          : (c: Clip) => c.track === "video";
    return project.clips.filter(
      (c) => !c.locked && !c.mustKeep && trackFilter(c),
    );
  };

  for (const op of directOps) {
    if (
      ["set_speed", "trim_clip", "reorder_clip"].includes(op.action) &&
      project.clips.some(
        (clip) => clip.track === "video" && (clip.locked || clip.mustKeep),
      )
    ) {
      const protectedClips = project.clips.filter(
        (clip) => clip.track === "video" && (clip.locked || clip.mustKeep),
      );
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: "视频轨（受保护片段）",
        action: "跳过会移动受保护片段的操作",
        timeLabel: "整条时间线",
        purpose: "锁定或必保片段不会因倍速、裁切或重排而移动。",
        impact: "未发送可能连带移动受保护片段的命令。",
        status: "pending",
        dependsOn: [],
        touches: protectedClips.map((clip) => clip.id),
        commands: [],
        producesIds: [],
        costEstimate: 0,
        costBasis: "本地保护规则",
      });
      continue;
    }
    if (op.action === "close_gaps") {
      if (project.clips.some((clip) => clip.track === "video" && (clip.locked || clip.mustKeep))) {
        steps.push({
          id: nid("step"),
          index: 0,
          kind: "edit",
          targetLabel: "视频轨（受保护片段）",
          action: "跳过受保护片段的清隙",
          timeLabel: "整条时间线",
          purpose: "锁定或必保片段不会因 AI 清隙而移动。",
          impact: "未发送会移动受保护片段的清隙命令。",
          status: "pending",
          dependsOn: [],
          touches: project.clips
            .filter((clip) => clip.track === "video" && (clip.locked || clip.mustKeep))
            .map((clip) => clip.id),
          commands: [],
          producesIds: [],
          costEstimate: 0,
          costBasis: "本地保护规则",
        });
        continue;
      }
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: "视频轨",
        action: "清理时间线空隙",
        timeLabel: "整条时间线",
        purpose: op.purpose || "移除片段间黑屏空隙",
        impact: "所有片段紧致前移衔接",
        status: "pending",
        dependsOn: [],
        touches: [],
        commands: [{ type: "closeGaps", track: "video" }],
        producesIds: [],
        costEstimate: 0,
        costBasis: "本地编辑",
      });
      continue;
    }
    const targets = resolveTargets(op);
    if (!targets.length) continue;

    if (op.action === "set_speed" && op.speed != null) {
      const spd = Math.max(0.25, Math.min(4, op.speed));
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: op.clipId ? `片段 ${op.clipId}` : `全部 ${targets.length} 个视频片段`,
        action: `调整倍速为 ${spd}x`,
        timeLabel: "节奏控制",
        purpose: op.purpose || (spd > 1 ? "加快节奏，增强短剧爽感" : "放慢节奏，突出戏剧情绪"),
        impact: `更新 ${targets.length} 个片段倍速，后续片段与字幕自动对齐`,
        status: "pending",
        dependsOn: [],
        touches: targets.map((c) => c.id),
        commands: targets.map((c) => ({
          type: "setSpeed",
          clipId: c.id,
          speed: spd,
        })),
        producesIds: [],
        highlightId: targets[0]?.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    } else if (op.action === "set_transition") {
      const tType = op.transitionType || "fade";
      const dur = Math.max(80, Math.min(2000, op.durationMs || 350));
      const side = op.transitionSide || "in";
      const cmds: Command[] = [];
      for (const c of targets) {
        if (side === "in" || side === "both") {
          cmds.push({
            type: "setTransition",
            clipId: c.id,
            transition:
              tType === "none" ? null : { type: tType, durationMs: dur },
          });
        }
        if (side === "out" || side === "both") {
          cmds.push({
            type: "setTransitionOut",
            clipId: c.id,
            transition:
              tType === "none" ? null : { type: "fade", durationMs: dur },
          });
        }
      }
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: op.clipId ? `片段 ${op.clipId}` : `全部 ${targets.length} 个片段`,
        action:
          tType === "none"
            ? "移除转场"
            : `添加${tType === "flash" ? "闪白" : "淡入/淡出"}转场 (${(dur / 1000).toFixed(2)}s)`,
        timeLabel: "转场衔接",
        purpose: op.purpose || "让镜头切换更流畅自然",
        impact: `为 ${targets.length} 个片段设置转场效果`,
        status: "pending",
        dependsOn: [],
        touches: targets.map((c) => c.id),
        commands: cmds,
        producesIds: [],
        highlightId: targets[0]?.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    } else if (op.action === "set_filter" && op.filterPreset) {
      const preset = op.filterPreset;
      const label = FILTER_PRESETS[preset]?.label || preset;
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: op.clipId ? `片段 ${op.clipId}` : `全部 ${targets.length} 个视频片段`,
        action: `应用「${label}」调色滤镜`,
        timeLabel: "画面风格",
        purpose: op.purpose || `统一短剧画面为${label}风格`,
        impact: `更新 ${targets.length} 个片段调色，预览与导出同步生效`,
        status: "pending",
        dependsOn: [],
        touches: targets.map((c) => c.id),
        commands: targets.map((c) => ({
          type: "setFilter",
          clipId: c.id,
          filter: preset === "none" ? null : { preset },
        })),
        producesIds: [],
        highlightId: targets[0]?.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    } else if (op.action === "set_volume" && op.volume != null) {
      const vol = Math.max(0, Math.min(2, op.volume));
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel:
          op.clipId
            ? `片段 ${op.clipId}`
            : op.target === "audio"
              ? "背景音频轨"
              : "视频原声轨",
        action: `调整音量为 ${Math.round(vol * 100)}%`,
        timeLabel: "声音平衡",
        purpose: op.purpose || "平衡人声与背景音乐层次",
        impact: `调整 ${targets.length} 个片段音量`,
        status: "pending",
        dependsOn: [],
        touches: targets.map((c) => c.id),
        commands: targets.map((c) => ({
          type: "setVolume",
          clipId: c.id,
          volume: vol,
        })),
        producesIds: [],
        highlightId: targets[0]?.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    } else if (op.action === "trim_clip" && op.clipId) {
      const c = targets[0];
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: `片段 ${c.id}`,
        action: "精确裁切片段",
        timeLabel: `${formatTimecode(op.sourceInMs ?? c.sourceInMs)} – ${formatTimecode(op.sourceOutMs ?? c.sourceOutMs)}`,
        purpose: op.purpose || "收紧画面入出点",
        impact: "裁切片段并同步后续位置与字幕",
        status: "pending",
        dependsOn: [],
        touches: [c.id],
        commands: [
          {
            type: "trim",
            clipId: c.id,
            sourceInMs: op.sourceInMs,
            sourceOutMs: op.sourceOutMs,
          },
        ],
        producesIds: [],
        highlightId: c.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    } else if (op.action === "reorder_clip" && op.clipId) {
      const c = targets[0];
      const pos = Math.max(0, op.timelineInMs ?? 0);
      steps.push({
        id: nid("step"),
        index: 0,
        kind: "edit",
        targetLabel: `片段 ${c.id}`,
        action: pos === 0 ? "移至开头" : "调整片段顺序",
        timeLabel: formatTimecode(pos),
        purpose: op.purpose || "优化叙事顺序",
        impact: "移动片段位置并重排时间线",
        status: "pending",
        dependsOn: [],
        touches: [c.id],
        commands: [{ type: "move", clipId: c.id, timelineInMs: pos }],
        producesIds: [],
        highlightId: c.id,
        costEstimate: 0,
        costBasis: "本地编辑",
      });
    }
  }

  if (steps.length > 0) {
    return finishPlan(
      project,
      input,
      steps,
      null,
      `AI 剪辑方案：共 ${steps.length} 步操作，可勾选审阅后一键执行。`,
    );
  }
  return buildEditPlan(project, input);
}

/**
 * Local natural-language instruction parser so conversational editing works
 * instantly even without an online API key!
 */
export function parseLocalInstruction(
  project: Project,
  instruction: string,
): { operations: AiEditOperation[]; summary: string } | null {
  const text = instruction.trim();
  const videos = project.clips
    .filter((c) => c.track === "video")
    .sort((a, b) => a.timelineInMs - b.timelineInMs);
  if (!videos.length) return null;

  const ops: AiEditOperation[] = [];

  // 1. Speed instructions: e.g. "整体1.25倍速", "第2段加快到1.5倍", "慢动作0.5x"
  const speedMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:倍速|倍|x)/i);
  const clipIdxMatch = text.match(/第\s*(\d+)\s*(?:段|个|镜)/);
  const specificClip = clipIdxMatch
    ? videos[Number(clipIdxMatch[1]) - 1]
    : undefined;

  if (speedMatch || /加速|快放|慢动作|慢放|恢复原速/.test(text)) {
    const speed = /恢复原速/.test(text)
      ? 1
      : speedMatch
        ? Math.max(0.25, Math.min(4, Number(speedMatch[1])))
        : /慢动作|慢放/.test(text)
          ? 0.6
          : 1.25;
    ops.push({
      action: "set_speed",
      clipId: specificClip?.id,
      target: specificClip ? undefined : "video",
      speed,
      purpose: `按指令将${specificClip ? `第 ${clipIdxMatch![1]} 段` : "全部视频"}调整为 ${speed}x 倍速`,
    });
  }

  // 2. Filter / Color grade instructions
  const filterRules: Array<[RegExp, ClipFilterPreset, string]> = [
    [/电影|胶片|质感|cinema/i, "cinema", "电影质感"],
    [/悬疑|暗黑|高对比|紧张|suspense/i, "suspense", "悬疑高对比"],
    [/暖调|温暖|暖色|情感|回忆暖|warm/i, "warm", "暖调情感"],
    [/冷调|冷色|都市|清冷|cool/i, "cool", "冷峻都市"],
    [/黑白|复古|往事|bw/i, "bw", "黑白回忆"],
    [/原片|取消滤镜|清除滤镜|还原色彩/, "none", "原片"],
  ];
  for (const [re, preset, name] of filterRules) {
    if (re.test(text)) {
      ops.push({
        action: "set_filter",
        clipId: specificClip?.id,
        target: specificClip ? undefined : "video",
        filterPreset: preset,
        purpose: `按指令切换为「${name}」画面色调`,
      });
      break;
    }
  }

  // 3. Transition instructions
  if (/淡入|淡出|转场|闪白|黑屏过渡/.test(text)) {
    const durMatch = text.match(/(\d+(?:\.\d+)?)\s*秒/);
    const durationMs = durMatch
      ? Math.max(100, Math.min(2000, Math.round(Number(durMatch[1]) * 1000)))
      : 350;
    const isCancel = /取消转场|去掉转场|无转场/.test(text);
    const transitionType = isCancel
      ? "none"
      : /闪白/.test(text)
        ? "flash"
        : "fade";
    const transitionSide =
      /淡入淡出|首尾/.test(text)
        ? "both"
        : /淡出/.test(text)
          ? "out"
          : "in";
    ops.push({
      action: "set_transition",
      clipId: specificClip?.id,
      target: specificClip ? undefined : "video",
      transitionType,
      transitionSide,
      durationMs,
      purpose: `按指令设置${isCancel ? "无转场" : transitionType === "flash" ? "闪白转场" : "淡入/淡出转场"}`,
    });
  }

  // 4. Volume / BGM instructions
  if (/音量|小声|大声|静音|bgm|背景音乐|配乐/i.test(text)) {
    const isBgm = /bgm|背景音乐|配乐|背景音/i.test(text);
    const pctMatch = text.match(/(\d+)\s*%/);
    const volume = /静音/.test(text)
      ? 0
      : pctMatch
        ? Math.max(0, Math.min(2, Number(pctMatch[1]) / 100))
        : /小声|压低|降低/.test(text)
          ? isBgm
            ? 0.2
            : 0.5
          : /大声|提高|增强/.test(text)
            ? 1.4
            : 0.25;
    ops.push({
      action: "set_volume",
      clipId: specificClip?.id,
      target: specificClip ? undefined : isBgm ? "audio" : "video",
      volume,
      purpose: `按指令调整${isBgm ? "背景音乐" : "视频原声"}音量为 ${Math.round(volume * 100)}%`,
    });
  }

  // 5. Reorder clip to start: "把第2段放到开头"
  if (specificClip && /放到开头|移到开头|放最前|做开头|当开头/.test(text)) {
    ops.push({
      action: "reorder_clip",
      clipId: specificClip.id,
      timelineInMs: 0,
      purpose: `将第 ${clipIdxMatch![1]} 段移到开头作为开场`,
    });
  }

  // 6. Close gaps
  if (/清理空隙|消除黑屏|收紧空隙|对齐片段/.test(text)) {
    ops.push({
      action: "close_gaps",
      purpose: "收紧时间线黑屏间隙",
    });
  }

  if (ops.length > 0) {
    return {
      operations: ops,
      summary: `已解析本地剪辑指令，生成 ${ops.length} 项精确编辑操作。`,
    };
  }
  return null;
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
