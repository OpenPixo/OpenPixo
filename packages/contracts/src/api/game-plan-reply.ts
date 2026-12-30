// Finding the written plan inside an agent's reply. The check before the user approves it
// (`gamePlanProposalCheck`) and the text that becomes the plan file (`gamePlanDocument`) both
// start here, so they cannot count different stages in the same reply.

/** The app's own markers in a stored reply, with the text between a pair. One can stand on the same line as the text: `<pixo-done key="…"/>Step 4 of 5: Plan`. */
const HOST_MARKER = /<pixo-(title|next)\b[^>]*(?<!\/)>[\s\S]*?<\/pixo-\1\s*>|<\/?pixo-[a-z-]+\b[^>]*>/giu;
export const withoutHostMarkers = (text: string) => text.replace(HOST_MARKER, '');

/** Not a passage in backticks on a line of its own, such as ```npm run dev```. */
export const FENCE = /^\s{0,3}(?:```[^`]*$|~~~)/u;
export const HEADING = /^(#{1,6})\s+(.*)$/u;
export const STAGE_ID = /<!--\s*(s\d{1,4})\s*-->/iu;
/** A stage as the plan proposal writes it: its number, the total when it names one, and the title. */
export const PROPOSED_STAGE = /^(?:stage\s+|阶段\s*)(\d+)(?:\s*(?:of\s+|[/／]\s*(?:共\s*)?)(\d+))?\s*[:：]\s*(\S.*)$/iu;
/** How plans opened up to 1.1.4, when planning was five numbered steps. */
const STEP_4 = /^(?:step\s+4\s+of\s+5\b|第\s*4\s*步\s*[/／]\s*共\s*5\s*步)/iu;
/** How they open now, with the name of the game: `Game plan: Tide`. */
const PLAN_TITLE = /^(?:game\s+plan|游戏计划)\s*(?:[*_]*\s*(?:[:：]|[-–—]+)|$)/iu;
/** The part of a plan only its builder needs. The user reads what stands above it. */
export const GAME_PLAN_NOTES_HEADINGS = { en: 'Notes for the builder', 'zh-CN': '制作备注' } as const;
const NOTES_HEADING = /^(?:notes\s+for\s+the\s+builder|制作备注)\s*[:：]?$/iu;
/** A stage heading without the colon form above, such as `Stage 2 – …` or `Stage 2 (optional): …`; not a sentence about a stage. */
const LOOSE_STAGE = /^(?:stage\s+|阶段\s*)(\d+)\s*(?:[-–—.、|(（)）]|$)/iu;
/** A table row about a stage. Under a head such as `| Stage | What you can try |` the number alone names it. */
const STAGE_ROW = /^\|[\s*]*((?:stage\s+|阶段\s*)(\d+)[^|]*)/iu;
const STAGE_COLUMN = /^\|[\s*]*(?:stage|阶段)[\s*]*\|/iu;
const NUMBER_ROW = /^\|[\s*]*(\d+)\s*(?:[.．、|:：*])/u;
const LIST_MARK = /^\s*(?:[-*]\s+|\d{1,2}[.)、]\s*)/u;
/** A line that heads what follows it: a heading, or words in bold on a line of their own. */
const HEADS = /^\s*(?:#{1,6}\s|\*\*[^*]+\*\*\s*[:：]?\s*$)/u;

/** A line without its list, heading or emphasis marks. */
export function plain(line: string): string {
  return line.trim().replace(/^(?:#{1,6}\s*|[-*]\s+)?(?:\*\*)?/u, '').replace(/\*\*$/u, '').trim();
}

/** Marks which lines sit inside a fenced block, where nothing is a heading. A block nobody closed hides nothing: the next stage's mark ends it. */
export function fencedLines(lines: readonly string[]): boolean[] {
  const inside = lines.map(() => false);
  let from = -1;
  lines.forEach((line, at) => {
    if (HEADING.test(line) && STAGE_ID.test(line)) from = -1;
    if (!FENCE.test(line)) return;
    if (from >= 0) inside.fill(true, from, at + 1);
    from = from < 0 ? at : -1;
  });
  return inside;
}

/** The line a plan opens with, in the form of this version or an earlier one. */
export const isPlanLabel = (line: string) => STEP_4.test(plain(line)) || PLAN_TITLE.test(plain(line));

/** Where the builder's notes begin, or -1. A plan that has a stage only below them has no such part: no stage may get lost in it. */
export function planNotesStart(lines: readonly string[]): number {
  const fenced = fencedLines(lines);
  const notes = lines.findIndex((line, at) => !fenced[at] && NOTES_HEADING.test(plain(line)));
  const stagesIn = (part: readonly string[], from = 0) => part.flatMap((line, at) => fenced[from + at] ? [] : PROPOSED_STAGE.exec(plain(line))?.[1] ?? []);
  const above = new Set(notes < 0 ? [] : stagesIn(lines.slice(0, notes)));
  return above.size && stagesIn(lines.slice(notes), notes).every(number => above.has(number)) ? notes : -1;
}

export interface PlanStageLine {
  /** Its place in `PlanInReply.lines`. */
  at: number;
  number: number;
  total?: number;
  title: string;
  zh: boolean;
}

export interface PlanInReply {
  /** The reply has the line a plan opens with. */
  labelled: boolean;
  /** The game's name, when that line gives it. */
  title?: string;
  /** What follows that label, or the whole reply without one. */
  lines: string[];
  /** The stages in the order they are written, whatever their numbers. */
  stages: PlanStageLine[];
  /**
   * Lines that name a stage in a form that is not counted. Rows of a table are among them only without `stages`: beside
   * those a table has the levels of the game or the phases of a boss. `line` is empty for a row that has only the number.
   */
  loose: Array<{ number: number; line: string }>;
}

/** The stage lines that are the plan's stages, without an overview of them or a list of art per stage. */
function realStages(found: ReadonlyArray<PlanStageLine & { listed: boolean }>, lines: readonly string[]): PlanStageLine[] {
  // The plan asks for each stage on a plain line of its own. Where all have one, a list names them once more.
  const own = found.filter(stage => !stage.listed);
  const stages = found.every(stage => own.some(other => other.number === stage.number)) ? own : found;
  // Counting from one again under a heading of its own is another list. It is the stages written out when it repeats the
  // titles, or says what happens in stages that had only a line each. A title such as `5 pictures` is a list of art.
  const again = stages.findIndex((stage, i) => i > 1 && stage.number === 1 && lines.slice(stages[i - 1]!.at + 1, stage.at).some(line => HEADS.test(line)));
  const first = stages.slice(0, again), second = stages.slice(again);
  if (again < 0 || second.some(stage => stage.number > first.length)) return [...stages];
  const told = (list: readonly PlanStageLine[]) => list.some((stage, i) => i > 0 && lines.slice(list[i - 1]!.at + 1, stage.at).some(line => line.trim()));
  const writtenOut = second.every((stage, i) => stage.title === first[i]!.title) || (!told(first) && told(second) && !second.some(stage => /^\d/u.test(stage.title)));
  return second.length === first.length && writtenOut ? second : first;
}

function stageLines(lines: readonly string[]): Pick<PlanInReply, 'stages' | 'loose'> {
  const fenced = fencedLines(lines), found: Array<PlanStageLine & { listed: boolean }> = [], loose: PlanInReply['loose'] = [], rows: PlanInReply['loose'] = [];
  let column = false;
  lines.forEach((raw, at) => {
    if (fenced[at]) return;
    const row = raw.trim();
    column = STAGE_COLUMN.test(row) || (column && row.startsWith('|'));
    if (row.startsWith('|')) {
      const named = STAGE_ROW.exec(row), number = named?.[2] ?? (column ? NUMBER_ROW.exec(row)?.[1] : undefined);
      if (number) rows.push({ number: Number(number), line: named ? plain(named[1]!) : '' });
      return;
    }
    const line = plain(raw.replace(/^\s*\d{1,2}[.)、]\s*/u, '')), stage = PROPOSED_STAGE.exec(line), named = stage ? null : LOOSE_STAGE.exec(line);
    if (stage) found.push({ at, number: Number(stage[1]), ...(stage[2] ? { total: Number(stage[2]) } : {}), title: stage[3]!, zh: line.startsWith('阶段'), listed: LIST_MARK.test(raw) });
    else if (named) loose.push({ number: Number(named[1]), line });
  });
  return { stages: realStages(found, lines), loose: found.length ? loose : [...loose, ...rows] };
}

/**
 * Some runtimes stream notes on their work first or open the plan twice, and a reply can repeat
 * the label at its end. The plan follows the last label that still has a stage behind it.
 */
export function planInReply(text: string): PlanInReply {
  const all = withoutHostMarkers(text).split(/\r?\n/u);
  const at = (label: RegExp) => all.flatMap((line, i) => label.test(plain(line)) ? [i] : []);
  // Under a step label, "Game plan: …" is a line of the plan itself.
  const steps = at(STEP_4), labels = (steps.length ? steps : at(PLAN_TITLE)).reverse();
  const from = (label: number) => {
    const lines = all.slice(label + 1), notes = planNotesStart(lines);
    const title = label >= 0 && !steps.length ? plain(all[label]!).replace(PLAN_TITLE, '').replace(/[*_]+/gu, '').trim() : '';
    // The builder's notes can go through the art stage by stage.
    return { labelled: label >= 0, ...(title ? { title } : {}), lines, ...stageLines(notes < 0 ? lines : lines.slice(0, notes)) };
  };
  const plans = [...labels, -1].map(from);
  return plans.find(plan => plan.stages.length) ?? plans.find(plan => plan.loose.length) ?? plans[0]!;
}
