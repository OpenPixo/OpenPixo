import { IN_FLIGHT_TOOL_INPUT_MARKER, IN_FLIGHT_TOOL_OUTPUT_KEY } from '@openpixo/contracts';

import type { AgentEvent } from '../types';

import { isSnapshotTool } from './chat/tool-kind';

/**
 * 同一次 `tool_use` 被送两遍时只留第一条 —— SSE 重放会这样。
 *
 * **快照型工具除外**(`isSnapshotTool`):它们每次调用都是把整份状态替换一遍,
 * 有的 agent 干脆把「计划」建模成一个反复改写的条目,五次推进共用同一个 tool id。
 * 按 id 去重会把除第一次以外的状态推进全部丢掉 —— 真机撞到过:一轮跑完了,
 * 四条 todo 还全是虚线圈的「未开始」,第一条同时挂着 35.1s 的耗时和「未开始」的记号。
 * 重复的快照多留一份没有代价:落块是原地更新,同一份状态应用两次结果一样。
 */
export function dedupeToolUsesById(events: AgentEvent[] | undefined): AgentEvent[] {
  if (!events || events.length === 0) return [];

  const seen = new Set<string>();
  let deduped: AgentEvent[] | null = null;
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]!;
    if (event.kind === 'tool_use' && !isSnapshotTool(event.name)) {
      if (seen.has(event.id)) {
        if (!deduped) deduped = events.slice(0, i);
        continue;
      }
      seen.add(event.id);
    }
    if (deduped) deduped.push(event);
  }

  return deduped ?? events;
}

/**
 * 一次还没落定的调用在 `input` 上带的两个记号。
 *
 * daemon 报出一次调用的早期形态(写哪个文件、写了多少行、正在跑什么),contracts 的
 * `AGENT_EVENTS` 把它翻成**同一个 id** 的 `tool_use`,于是动词、图标、文件名按钮全部复用
 * `buildToolRow` / `ToolRow`。记号放在 `input` 里,因为 `input` 是 `unknown`:早期形态
 * 因此是一个合法的 `tool_use`,而且它从来不落库。
 */
export { IN_FLIGHT_TOOL_INPUT_MARKER, IN_FLIGHT_TOOL_OUTPUT_KEY };

/** 这条 `tool_use` 是不是「入参还没传完」的早期形态。 */
export function isInFlightToolUse(event: AgentEvent): boolean {
  if (event.kind !== 'tool_use') return false;
  const input = event.input;
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as Record<string, unknown>)[IN_FLIGHT_TOOL_INPUT_MARKER] === true
  );
}

/**
 * 一次调用只留**一条**事件:真的 `tool_use` 到了就摘掉早期形态,还没到就只留
 * 最新的那一条早期形态。
 *
 * ⚠️ 两件事都必须跑在 `dedupeToolUsesById` **之前**,因为那个函数按 id 留
 * **第一条**:
 *
 *  · 真货来了不先摘早期形态,留下来的就是那份没有 `content` 的入参 —— `+N −M`
 *    永久消失,所有读 `input.content` 的下游也永远只看得到半截。
 *  · 入参还在传的这一段里,daemon 会一条接一条地报新的行数(W120)。不把旧的那
 *    几条摘掉,留下来的永远是第一条 —— **行上的数字会停在第一个值不动**,
 *    文件名还在,光看名字发现不了。
 *
 * 摘干净之后「先显示一个、后变成另一个」不可能发生:daemon 保证每一条早期形态的
 * `path` 都是最终的 `file_path`,而且一次调用只剩一条事件,也就只画一行。
 *
 * ── 计时起点跟着往前搬 ────────────────────────────────────────────────
 *
 * 早期形态带的 `startedAt` 是 daemon **第一次看见这次调用的入参**的时刻;真的
 * `tool_use` 拿到的却是入参**传完**那一刻(`emitAgentEvent` 在出口盖的)。写一个
 * 27.6KB 的页面,两者差着一百多秒。不搬的话,行上的秒数会在落定那一帧从
 * 「2m 18s」被按回 0 —— 用户看到的是计时器倒退。所以真货沿用早期形态的起点:
 * **一行的计时从这一行出现的时候开始算**,跨越交接不重来。
 */
export function dropSupersededInFlightToolUses(events: AgentEvent[] | undefined): AgentEvent[] {
  if (!events || events.length === 0) return [];

  let sawInFlight = false;
  const settledIds = new Set<string>();
  const lastInFlightAt = new Map<string, number>();
  const inFlightStartedAt = new Map<string, number>();
  events.forEach((event, index) => {
    if (event.kind !== 'tool_use') return;
    if (!isInFlightToolUse(event)) {
      settledIds.add(event.id);
      return;
    }
    sawInFlight = true;
    lastInFlightAt.set(event.id, index);
    const startedAt = (event as { startedAt?: number }).startedAt;
    if (typeof startedAt === 'number' && !inFlightStartedAt.has(event.id)) {
      inFlightStartedAt.set(event.id, startedAt);
    }
  });
  if (!sawInFlight) return events;

  const kept: AgentEvent[] = [];
  events.forEach((event, index) => {
    if (event.kind !== 'tool_use') {
      kept.push(event);
      return;
    }
    if (isInFlightToolUse(event)) {
      // 真货已经到了,或者这条不是最新的那一条早期形态 —— 都不留
      if (settledIds.has(event.id)) return;
      if (lastInFlightAt.get(event.id) !== index) return;
      kept.push(event);
      return;
    }
    const earlier = inFlightStartedAt.get(event.id);
    const own = (event as { startedAt?: number }).startedAt;
    if (earlier != null && (typeof own !== 'number' || earlier < own)) {
      kept.push({ ...event, startedAt: earlier });
      return;
    }
    kept.push(event);
  });
  return kept;
}
