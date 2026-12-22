/** Offline review of two workflows under the same brief. Each attempt records
 * incremental effort and the state of the entire set after that attempt. */
const tasks = ['inventory', 'character', 'environment', 'ui', 'isometric', 'screen'];
const workflows = ['baseline', 'candidate'] as const;
type Attempt = {
  accepted?: number | null;
  usable?: boolean | null;
  credits?: number | null;
  elapsedMs?: number | null;
};
type Pair = {
  task: string;
  brief: string;
  style: string;
  required: number;
  repeat?: number;
  baseline: Attempt[];
  candidate: Attempt[];
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

function validate(pair: unknown, row: number): asserts pair is Pair {
  if (!record(pair) || typeof pair.task !== 'string' || !tasks.includes(pair.task)
    || typeof pair.brief !== 'string' || !pair.brief.trim() || typeof pair.style !== 'string' || !pair.style.trim()
    || !count(pair.required) || !pair.required || (pair.repeat !== undefined && !count(pair.repeat))) {
    throw Error(`Invalid task, brief, style, required count or repeat in pair ${row}`);
  }
  for (const workflow of workflows) {
    const attempts = pair[workflow];
    if (!Array.isArray(attempts) || !attempts.length) throw Error(`Missing ${workflow} attempts in pair ${row}`);
    for (const [i, attempt] of attempts.entries()) {
      if (!record(attempt) || (attempt.credits != null && !count(attempt.credits))
        || (attempt.elapsedMs != null && !count(attempt.elapsedMs))
        || (attempt.accepted != null && (!count(attempt.accepted) || attempt.accepted > pair.required))
        || (attempt.usable != null && typeof attempt.usable !== 'boolean')
        || (attempt.usable === true && attempt.accepted !== pair.required)) {
        throw Error(`Invalid ${workflow} attempt ${i + 1} in pair ${row}`);
      }
    }
  }
}

// An unreviewed attempt is never a zero, a pass, or a reason to shrink a denominator.
function total(values: (number | null | undefined)[]) {
  let result = 0;
  for (const value of values) {
    if (value == null) return null;
    result += value;
    if (!Number.isSafeInteger(result)) throw Error('Asset benchmark total exceeds safe integer range');
  }
  return result;
}

function reviewed(attempt: Attempt) {
  return attempt.usable == null ? null : Number(attempt.usable);
}

export function assessAssets(input: unknown) {
  if (!Array.isArray(input) || !input.length) throw Error('Expected a nonempty array of paired asset reviews');
  const groups = new Map<string, Pair[]>();
  const seen = new Set<string>();
  for (const [i, pair] of input.entries()) {
    validate(pair, i + 1);
    const group = JSON.stringify([pair.task, pair.style.trim()]);
    const key = JSON.stringify([group, pair.brief.trim(), pair.repeat ?? 0]);
    if (seen.has(key)) throw Error(`Duplicate pair ${i + 1}. Give independent repeats distinct repeat numbers.`);
    seen.add(key);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(pair);
  }
  return [...groups.values()].flatMap(pairs => workflows.map(workflow => {
    const first = total(pairs.map(pair => reviewed(pair[workflow][0]!)));
    const final = pairs.map(pair => pair[workflow].at(-1)!);
    const acceptedSets = total(final.map(reviewed));
    const attempts = pairs.flatMap(pair => pair[workflow]);
    const credits = total(attempts.map(attempt => attempt.credits));
    const elapsedMs = total(attempts.map(attempt => attempt.elapsedMs));
    return {
      task: pairs[0]!.task, style: pairs[0]!.style.trim(), workflow, pairs: pairs.length,
      firstPassRate: first === null ? null : first / pairs.length,
      accepted: total(final.map(attempt => attempt.accepted)), required: total(pairs.map(pair => pair.required)),
      acceptedSets, credits, elapsedMs,
      creditsPerAcceptedSet: acceptedSets && credits !== null ? credits / acceptedSets : null,
      elapsedMsPerAcceptedSet: acceptedSets && elapsedMs !== null ? elapsedMs / acceptedSets : null,
    };
  }));
}
