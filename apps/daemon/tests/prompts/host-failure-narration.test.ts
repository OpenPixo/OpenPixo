import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * W84 — a CLASS guard for "host infrastructure narrated into the visible reply".
 *
 * This defect has now been fixed three times, each time as a one-off:
 *
 *   1. OPEND-2577  「图片生成服务暂时不可用」   (media)   → media-failure-user-copy.test.ts
 *   2. W81         「桌面渲染服务暂不可用」     (render)  → render-check-user-copy.test.ts
 *   3. W84         research / x-research / video-shortform / last30days
 *
 * The first two guards assert exact historical sentences. A fourth instance in
 * a fourth subsystem sails past both, because neither knows what the CLASS is.
 * That is what this file adds: a scanner over every prompt-bearing source we
 * ship, plus a frozen registry. A new line that pairs a failure condition with
 * an instruction to tell the user goes RED here on the commit that writes it,
 * instead of arriving later as a user screenshot.
 *
 * ── The product rule (not invented here) ──────────────────────────────────
 * OPEND-2577 settled it: operational detail belongs in tool output and daemon
 * logs, and must never be copied into the user-visible assistant reply.
 * The canonical correct phrasing already lives in media-contract.ts:
 *
 *   "If the command fails, retain the command's actual stderr / exit status in
 *    the tool trace and daemon logs. Do not invent a root cause or copy
 *    diagnostic text into the visible assistant reply."
 *
 * ── The distinction this file MUST hold ───────────────────────────────────
 * A keyword ban would be useless: it would flag the remediation sentences too
 * (they necessarily say "daemon logs" and "stderr"), and it would flag the
 * model reporting its own work. So the scanner does not decide — it only
 * FINDS. Every hit must carry a written verdict in REGISTRY below:
 *
 *   'suppression-rule'  the line FORBIDS narration. This is the fix, not the bug.
 *   'user-requested'    the user explicitly asked for the thing that failed, so
 *                       they are owed a next step (the OPEND-2577 carve-out).
 *   'self-report'       the model reporting on its OWN work, not on host state.
 *   'unrelated'         keyword coincidence; nothing to do with host failure.
 *   'pending-ruling'    genuinely contested — needs a product decision, and is
 *                       parked here in the open rather than silently fixed.
 *
 * There is deliberately NO verdict that means "host failure, narrated, and
 * that's fine". Waving a real leak through requires mislabelling it in a diff
 * a reviewer can see.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');

// ── Detector ────────────────────────────────────────────────────────────────
// Two arms, because the three historical leaks did not share a shape.
//
//   Arm A (directive): a failure condition + an instruction to put it in front
//     of the user. This is what W81 looked like — "if the render fails, say so
//     in your reply". Note it names no infrastructure at all, which is exactly
//     why an infra-noun detector missed it (verified in the vacuum test below).
//
//   Arm B (canned copy): localized user-facing copy that names host state.
//     This is what OPEND-2577 looked like — 「图片生成服务暂时不可用」 is a
//     sentence to SAY, not an instruction, so Arm A cannot see it.
const FAILURE = [
  'fails', 'failed', 'failure', 'failing', 'does not succeed', "doesn't succeed",
  "doesn't work", 'cannot', 'can’t', "can't", 'unable', 'error', 'unavailable',
  'not configured', 'timeout', 'timed out', 'broken', 'crash', 'denied',
  'rejected', 'refused', 'missing',
  '失败', '不可用', '未能', '无法',
];
const NARRATE = [
  'say so', 'state that', 'tell the user', 'inform the user', 'let the user know',
  'in your reply', 'in the reply', 'visible reply', 'assistant reply', 'report the', 'report that',
  'report it', 'mention that', 'mention the', 'mention tool', 'not mention',
  'never mention', 'explain why', 'explain that', 'explain the',
  'report .{0,12}verbatim', 'verbatim\\.', 'surface the', 'narrate',
  'announce(?!ment)', 'disclose',
  '告知', '告诉用户',
];
const INFRA = [
  'renderer', 'render service', 'sidecar', 'socket', '\\.sock', 'daemon',
  'dispatcher', 'upstream', 'sandbox', 'ENOENT', 'ECONNREFUSED', 'exit code',
  'exit status', 'stderr', 'error code', 'service', 'provider', 'quota',
  'rate limit',
  '服务', '渲染', '接口',
];

const failRe = new RegExp(`(${FAILURE.join('|')})`, 'i');
const narrateRe = new RegExp(`(${NARRATE.join('|')})`, 'i');
const infraRe = new RegExp(`(${INFRA.join('|')})`, 'i');
const cjkRe = /[一-鿿]/;

/** True when a unit of prompt text is a candidate host-failure narration. */
export function flagsHostFailureNarration(unit: string): boolean {
  const armA = failRe.test(unit) && narrateRe.test(unit);
  const armB = cjkRe.test(unit) && failRe.test(unit) && infraRe.test(unit);
  return armA || armB;
}

// ── Corpus ──────────────────────────────────────────────────────────────────
// Directory globs, not a hand-listed set of render functions. A new prompt file
// or a new skill is in scope the moment it lands, which is the property that
// makes this a class guard rather than a fourth instance assertion.
const SCAN_ROOTS: ReadonlyArray<readonly [string, string]> = [
  ['apps/daemon/src/game', '.ts'],
  ['apps/daemon/src/research', '.ts'],
  ['packages/contracts/src/prompts', '.ts'],
  // `.md`, not `SKILL.md`: a skill's references/*.md is loaded into the model's
  // context the same way its SKILL.md is, and scanning only the entrypoint left
  // three files unwatched.
  ['design-templates', '.md'],
  ['skills', '.md'],
];

function walk(dir: string, suffix: string, acc: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules') walk(full, suffix, acc);
    } else if (entry.endsWith(suffix)) {
      acc.push(full);
    }
  }
  return acc;
}

interface Hit {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function scan(): Hit[] {
  const hits: Hit[] = [];
  for (const [root, suffix] of SCAN_ROOTS) {
    for (const file of walk(path.join(REPO, root), suffix)) {
      const rel = path.relative(REPO, file).split(path.sep).join('/');
      readFileSync(file, 'utf8').split('\n').forEach((raw, index) => {
        const text = raw.trim();
        if (text.length < 15) return;
        // Source comments describe the code; they are not sent to the model.
        if (text.startsWith('//') || text.startsWith('*') || text.startsWith('/*')) return;
        if (flagsHostFailureNarration(text)) hits.push({ file: rel, line: index + 1, text });
      });
    }
  }
  return hits;
}

// ── Registry ────────────────────────────────────────────────────────────────
// Keyed by a distinctive substring so it survives line drift. Every entry needs
// a verdict and a reason. Adding one is the deliberate act this guard exists to
// force; a reviewer sees it in the diff.
type Verdict = 'suppression-rule' | 'user-requested' | 'self-report' | 'unrelated' | 'pending-ruling';

interface Entry {
  readonly file: string;
  readonly match: string;
  /**
   * Sorted lengths of every trimmed line in `file` containing `match`.
   *
   * Substring matching alone has a hole, found while testing this guard: a leak
   * APPENDED to an already-excused line inherits that line's excuse. Pinning the
   * length closes it — any edit to a registered line changes this number and has
   * to be re-justified. These are the lines where the exact wording IS the
   * product rule, so that friction is the feature.
   */
  readonly chars: readonly number[];
  readonly verdict: Verdict;
  readonly why: string;
}

const REGISTRY: readonly Entry[] = [

  // ---- W84's own fix. The other three rewrites no longer trip the detector
  // at all, so they are pinned by name in the instance suite at the bottom
  // rather than carried here as registry entries. ----
  {
    file: 'apps/daemon/src/research/prompt-contract.ts',
    match: 'Do not invent a root cause and do not copy diagnostic text',
    chars: [203],
    verdict: 'suppression-rule',
    why: 'W84. Was "report the actual stderr/error"; the research command is '
      + 'an internal CLI whose stderr is host detail.',
  },

  // ---- Research provenance about a source the USER named. ----

  // ---- The user asked; they are owed a next step (OPEND-2577 carve-out). ----
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'exit 5 means failed, so report the error',
    chars: [214],
    verdict: 'user-requested',
    why: 'The recipe is the requested asset operation. Report its failed outcome '
      + 'instead of claiming a candidate was produced; this line invents no host outage.',
  },
  {
    file: 'packages/contracts/src/prompts/media-contract.ts',
    match: 'No image model can run right now',
    chars: [697, 823],
    verdict: 'user-requested',
    why: 'The game needs art and no image source is connected on this machine, or (the '
      + 'second line) the signed-in user has not set an art budget yet. Either way it is '
      + "the user's own setup, the line names no host outage, and the next step is real.",
  },
  {
    file: 'skills/publish-game/SKILL.md',
    match: 'The upload or the cloud failed',
    chars: [213],
    verdict: 'user-requested',
    why: 'The skill only runs when the creator asks to publish. They are owed the outcome, '
      + 'because their public link still shows the previous version.',
  },


  {
    file: 'design-templates/hyperframes/references/transcript-guide.md',
    match: 'tell the user the audio is too noisy for local transcription',
    chars: [144],
    verdict: 'user-requested',
    why: "About the user's own input file, not our infrastructure, and it ends "
      + 'in a suggestion.',
  },

  // ---- The model reporting on its own work. Must survive. ----
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'say which step did not run and why',
    chars: [218],
    verdict: 'self-report',
    why: 'Game verification must distinguish checks actually run from unavailable '
      + 'steps and project scripts. This reports the work performed, not host health.',
  },

  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'Verify and playtest CLI exit 1 means failed and exit 2 means unavailable',
    chars: [409],
    verdict: 'self-report',
    why: 'These exit codes describe verification work performed by the model. '
      + 'The line distinguishes capture completion from gameplay correctness and '
      + 'preserves the engine-specific success code; it does not narrate host health.',
  },
  {
    file: 'skills/playtest-bug-triage/SKILL.md',
    match: 'Report the unavailable check separately',
    chars: [113],
    verdict: 'self-report',
    why: 'A missing tool or export preset means the check did not run. Reporting '
      + 'that coverage gap avoids claiming a gameplay pass or failure; the line '
      + 'does not ask for host diagnostics or an invented outage explanation.',
  },
  {
    file: 'packages/contracts/src/prompts/media-contract.ts',
    match: 'The first time you make an image, tell the user once',
    chars: [323],
    verdict: 'user-requested',
    why: 'The user selected a model. Explain the necessary substitution once so the choice of generator and potential charges remain clear.',
  },
  {
    file: 'packages/contracts/src/prompts/media-contract.ts',
    match: 'Your Codex plan image limit has been reached',
    chars: [260],
    verdict: 'user-requested',
    why: "The pictures the user asked for ran into the user's own Codex plan. The line gives the real way on: wait for the reset or pick another image model.",
  },
  {
    file: 'packages/contracts/src/prompts/media-contract.ts',
    match: 'Never resubmit a pending or uncertain charge',
    chars: [229],
    verdict: 'self-report',
    why: 'A failed sample cannot be shown as finished. The agent accounts for missing work without disclosing provider details or retrying a possible charge.',
  },
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'You cannot order one.',
    chars: [148],
    verdict: 'user-requested',
    why: 'Users alone can order a character. Directing them to their priced suggestion is the handoff for that choice.',
  },
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'You cannot make or order one.',
    chars: [136],
    verdict: 'user-requested',
    why: 'Only users can purchase a moving character. The instruction identifies where they can review a suggestion.',
  },
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'Difficulty, balance, pacing and win rates',
    chars: [776],
    verdict: 'self-report',
    why: 'The agent explains which gameplay behavior it measured with its own script to support the reported verification.',
  },
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: '1. **Gameplay** (玩法), as many turns as it takes',
    chars: [1688],
    verdict: 'unrelated',
    why: 'Design talk about what a losing or a small version of the game means. No host state is involved.',
  },
  {
    file: 'packages/contracts/src/prompts/game-plan-progress.ts',
    match: 'Begun earlier and not finished:',
    chars: [249],
    verdict: 'self-report',
    why: 'Stages of the user\'s own plan that were begun and still miss a reply, a build or an approval.',
  },
  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'already chosen: ${engineName}, so do not ask which engine again',
    chars: [714],
    verdict: 'user-requested',
    why: 'The selected engine is unavailable. The user decides whether to install it or choose another engine before work continues.',
  },
  {
    file: 'packages/contracts/src/prompts/lean-game.ts',
    match: 'hold it against the plan, item by item',
    chars: [679],
    verdict: 'self-report',
    why: 'The agent says which promised parts of its own stage are missing or smaller. No host state is involved.',
  },
  {
    file: 'packages/contracts/src/prompts/lean-game.ts',
    match: 'say in plain words what you tried and what happened',
    chars: [317],
    verdict: 'self-report',
    why: 'The lean form of the playtest report: which checks the agent ran, and that a stage it could not play is not called playable.',
  },
  {
    file: 'packages/contracts/src/prompts/lean-media.ts',
    match: 'Never reference a file that does not exist or drop in a stand-in',
    chars: [926],
    verdict: 'user-requested',
    why: 'The user asked for the picture that could not be made. The line gives the real way on for each cause and keeps '
      + 'diagnostic text, model names and provider names out of the reply.',
  },
  {
    file: 'packages/contracts/src/prompts/game-worker-guides.ts',
    match: 'order nothing more and report it',
    chars: [104],
    verdict: 'self-report',
    why: 'A worker reports to the main agent, never to the user. Unsaid, the main agent would wire in pictures nobody made; what the user hears follows the media contract.',
  },
  {
    file: 'packages/contracts/src/prompts/game-picture.ts',
    match: 'A passing command proves neither visual fidelity nor user approval',
    chars: [266],
    verdict: 'self-report',
    why: 'A visual comparison and explicit acceptance are required before proceeding. The agent identifies missing verification evidence.',
  },
  {
    file: 'apps/daemon/src/game/instant-server.ts',
    match: 'reload = setTimeout(() => announce(\'changed\')',
    chars: [64],
    verdict: 'unrelated',
    why: 'The preview reload timer emits a file-change notification. This code supplies no instructions to the agent.',
  },
  {
    file: 'skills/enemy-ai-state-machines/references/enemy-telegraphs.md',
    match: 'a `WindUp` state that starts the tell',
    chars: [456],
    verdict: 'unrelated',
    why: 'The timeout is a game timer. A tell is an enemy attack cue in a state machine.',
  },
  {
    file: 'skills/game-design-doc/SKILL.md',
    match: '**Scope review** compares proposed work',
    chars: [222],
    verdict: 'self-report',
    why: 'The requested review covers gaps between gameplay and screen flows and reports its findings.',
  },

  {
    file: 'packages/contracts/src/prompts/openpixo-game.ts',
    match: 'is not available for Unity (',
    chars: [411],
    verdict: 'self-report',
    why: 'A fixed limit of what the agent can check in a Unity game, not a host outage. '
      + 'The user is told what to try in the editor, and to close it when it holds the project.',
  },
  {
    file: 'skills/game-ui-hud/references/fonts.md',
    match: 'signing in gives the game free fonts',
    chars: [271],
    verdict: 'user-requested',
    why: "The game needs a font and the user is not signed in. It is the user's own setup, not an outage, and the next step is "
      + 'real. The sound library says the same. "Cannot" is about a download command the user could not judge.',
  },
  {
    file: 'skills/game-feel-review/SKILL.md',
    match: 'Frames cannot tell you about sound, vibration, smoothness',
    chars: [165],
    verdict: 'self-report',
    why: 'The agent says what its own review could not judge and which moment to play.',
  },

  // ---- Keyword coincidence. ----
  {
    file: 'design-templates/audio-jingle/SKILL.md',
    match: 'Branch by known values and use them verbatim',
    chars: [78],
    verdict: 'unrelated',
    why: '"verbatim" is about copying metadata values, not error text.',
  },
];

function findEntry(hit: Hit): Entry | undefined {
  return REGISTRY.find((e) => e.file === hit.file && hit.text.includes(e.match));
}

describe('host-failure narration — class guard', () => {
  it('the detector can actually see all three historical leaks', () => {
    // Anti-vacuum. A green reading from a detector that has never been shown a
    // real defect is not evidence. These are the exact sentences that shipped.
    //
    // The first two name NO infrastructure — which is why an "infra noun +
    // tell the user" detector scored zero on them during development, and why
    // Arm A keys on the failure CONDITION instead.
    const HISTORICAL: ReadonlyArray<readonly [string, string]> = [
      [
        'W81 classic core',
        "If the first wrapper render doesn't work, say so in your reply and move on"
        + ' — a working artifact you reasoned about statically beats three failed'
        + ' screenshot attempts.',
      ],
      [
        'W81 slim core',
        'If rendering still does not succeed, state that clearly and deliver based'
        + ' on the static verification.',
      ],
      // Canned copy, not a directive: only Arm B sees this one.
      ['OPEND-2577 media', '图片生成服务暂时不可用，请稍后重试。'],
      // The W84 instances, in their pre-fix form.
      [
        'W84 research',
        'If the command fails, report the actual stderr/error instead of inventing a cause.',
      ],
      [
        'W84 video-shortform',
        'When the underlying model fails (NSFW filter, content policy, timeout),'
        + ' report the error verbatim.',
      ],
      [
        'W84 last30days',
        'If Python, credentials, or source access are missing, report the real'
        + ' missing requirement.',
      ],
    ];
    for (const [label, sentence] of HISTORICAL) {
      expect(flagsHostFailureNarration(sentence), `${label} must be visible to the detector`).toBe(true);
    }
  });

  it('the detector does NOT fire on the model reporting its own work', () => {
    // Reverse control. The whole risk of a class guard is that it bullies the
    // next author into deleting legitimate self-reporting to get to green.
    const LEGITIMATE = [
      '静态检查已通过，未发现结构性问题。',
      'Static self-check (always, free). Re-read the file you wrote in your own context.',
      'I could not understand which of the two screens you meant.',
      'That function is not present in this file.',
      'Report the static checks you ran; that is your own work.',
      'Ask 1–3 questions in most cases, with a maximum of 5.',
    ];
    for (const sentence of LEGITIMATE) {
      expect(flagsHostFailureNarration(sentence), sentence).toBe(false);
    }
  });

  it('every flagged line carries a written verdict', () => {
    const hits = scan();
    const unregistered = hits.filter((h) => !findEntry(h));
    const report = unregistered
      .map((h) => `\n  ${h.file}:${h.line}\n    ${h.text.slice(0, 200)}`)
      .join('');
    expect(
      unregistered,
      'Unregistered host-failure narration. Each line below pairs a failure '
      + 'condition with an instruction to put it in front of the user.\n\n'
      + 'If it is host/infrastructure state the user never asked about, DELETE '
      + 'it — see media-contract.ts for the correct phrasing. If it is one of '
      + 'the legitimate cases (the user asked for the thing that failed, or the '
      + 'model is reporting its own work), add it to REGISTRY in this file with '
      + 'a verdict and a reason.\n'
      + report,
    ).toEqual([]);
  });

  it('no registered line has been edited since it was excused', () => {
    // Closes the append-a-leak-to-an-excused-line hole. Verified by reintroducing
    // W81's slim-core sentence INTO its own suppression rule: substring matching
    // waved it through, this does not.
    const drifted: string[] = [];
    for (const entry of REGISTRY) {
      const actual = readFileSync(path.join(REPO, entry.file), 'utf8')
        .split('\n')
        .map((raw) => raw.trim())
        .filter((text) => text.includes(entry.match))
        .map((text) => text.length)
        .sort((a, b) => a - b);
      if (JSON.stringify(actual) !== JSON.stringify([...entry.chars])) {
        drifted.push(`${entry.file} :: ${entry.match}\n    was ${JSON.stringify(entry.chars)}, now ${JSON.stringify(actual)}`);
      }
    }
    expect(
      drifted,
      'A line carrying a written verdict changed. Re-read it: if it still earns '
      + 'its verdict, update `chars`. If the edit added narration, remove it.\n  '
      + drifted.join('\n  '),
    ).toEqual([]);
  });

  it('the registry has no stale entries', () => {
    // A registry that outlives the line it excuses is how a guard rots into a
    // rubber stamp: the next leak lands on a substring some dead entry matches.
    const hits = scan();
    const stale = REGISTRY.filter(
      (e) => !hits.some((h) => h.file === e.file && h.text.includes(e.match)),
    );
    expect(
      stale.map((e) => `${e.file} :: ${e.match}`),
      'REGISTRY entries that no longer match any line. Delete them.',
    ).toEqual([]);
  });

  it('pins the shipped W84 rewrites the detector can no longer see', () => {
    // Once a leak is rewritten correctly it stops matching the scanner, so the
    // registry cannot hold it. Without these, someone could restore the old
    // wording in a form the scanner also misses. Each negative is paired with a
    // positive: a bare "does not contain" passes just as happily against a file
    // that lost the whole rule.
    const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');

    const research = read('apps/daemon/src/research/prompt-contract.ts');
    expect(research).not.toContain('report the actual stderr/error');
    expect(research).toContain('tool trace and daemon logs');
    // The user asked for a search, so the fallback disclosure is still owed.
    expect(research).toContain('Label the fallback clearly');

    const video = read('design-templates/video-shortform/SKILL.md');
    expect(video).not.toContain('report the error verbatim');
    expect(video).toContain('Never\n  paste upstream error text into the reply');
    // The anti-retry rule shares those lines and must survive the rewrite.
    expect(video).toContain("Don't silently retry");


  });

  it('parks contested cases in the open instead of silently fixing them', () => {
    // W84 deliberately did not rule on these. Keeping the count asserted means
    // the list cannot quietly grow into a dumping ground.
    const pending = REGISTRY.filter((e) => e.verdict === 'pending-ruling');
    expect(pending).toHaveLength(0);
    for (const entry of pending) {
      expect(entry.why.length, `${entry.match} needs a real reason`).toBeGreaterThan(80);
    }
  });
});
