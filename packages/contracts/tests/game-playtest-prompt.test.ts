import { expect, it } from 'vitest';
import { renderGameVerificationBlock } from '../src/prompts/openpixo-game.js';
it('teaches the bounded playtest command while retaining evidence and screenshot honesty', () => {
  const block = renderGameVerificationBlock();
  expect(block.split('\n').filter(line => line.startsWith('"$PIXO_NODE_BIN"') && line.includes('game playtest'))).toEqual([
    '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --script playtest.json --duration 8 --json',
    '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --preset <id> [--seed <n>] --json',
    '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --fast --duration 480 --player checks/player.js --json',
    '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --walk --json',
    '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --list-presets --json',
  ]);
  expect(block).toContain('Never say the game builds, runs, or is verified unless a step in this run exited 0 for it.');
  expect(block).toContain('playtest.console');
  expect(block).toContain('playtest.fps');
  expect(block).toContain('playtest.frames');
  expect(block).toContain('--assert-genre <id>');
  expect(block).toContain('--assertions-file <path|->');
  expect(block).toContain('window.openpixoState()');
  expect(block).toContain('current_scene.openpixo_state() -> Dictionary');
  expect(block).toContain('synchronous');
  expect(block).toContain('Missing state');
  expect(block).toContain('30 fps');
  expect(block).toContain('playtest.fps` is null');
  expect(block).not.toContain('without an input script');
  // A whole round used to be out of reach: a playtest ended after 30 real seconds.
  expect(block).toMatch(/`--fast` plays a whole round of a web or Godot game.*`playtest\.states\[\]`.*`--player <file in the project>`.*export default \(state, ms, seen\) => .*func play\(state: Dictionary, ms: int, seen: RefCounted\) -> Dictionary/);
  expect(block).toMatchSnapshot();
});

// 2026-12-02: capture was fixed at 1280x720, so a portrait game's agent hand-rolled a headless-Chrome
// harness for 540x960 and 1600x900 shots (about 37 minutes over 57 calls).
it('names the --viewport flag once: phone size for portrait games, one wide size for desktop games', () => {
  const block = renderGameVerificationBlock();
  const lines = block.split('\n').filter(line => line.includes('--viewport <WIDTHxHEIGHT>'));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('a portrait or mobile game checks its phone size (`--viewport 540x960`)');
  expect(lines[0]).toContain('a desktop game that supports wide screens checks one wide size');
  expect(block).toContain('Pointer coordinates use the chosen viewport (default 1280x720)');
  expect(block).not.toContain('Pointer coordinates use a 1280x720 viewport');
});

// "Open every frame" put 182 full-size frames into one Codex conversation (about 158 MB
// per request) until OpenAI refused every turn; the overview shows the run in one image.
it('opens one overview per playtest and a single frame only for a detail', () => {
  const block = renderGameVerificationBlock();
  expect(block).not.toContain('Open every `playtest.frames[].path`');
  expect(block).toContain('Open `playtest.overview.path`');
  expect(block).toMatch(/Open a single `playtest\.frames\[\]\.path` only/);
  expect(block).toContain('stays in this conversation');
});

// Startup or a still screenshot used to count as done; a stage now ends with its loop driven by input.
it('requires real player input and evidence of the outcome even when capture succeeds', () => {
  const block = renderGameVerificationBlock();
  expect(block).toContain('### What "playable" means');
  expect(block).toContain('drove its core loop with real input and the game answered');
  expect(block).toContain('Startup, a menu, a title screen or a still screenshot is not playable.');
  expect(block).toContain('End every build stage with that playtest');
  expect(block).toContain('A passing capture alone');
  expect(block).toContain('the stage is not playtested yet');
  expect(block).toContain('say in plain words what you tried and what happened');
  expect(block).toContain('Never call it playable.');
});

it('checks the promised first minute and tests only outcomes the game actually has', () => {
  const block = renderGameVerificationBlock();
  expect(block).toContain('confirmed first minute');
  expect(block).toContain('move, win and lose');
  expect(block).toContain('Never invent a win or loss');
  expect(block).toContain('different choices lead to different branches');
  expect(block).toContain('save and reload');
  expect(block).not.toContain('script inputs that move, win and lose.');
});

it('sizes the checking to the request: one verify and one look for a small change, then reply', () => {
  const block = renderGameVerificationBlock();
  // A one-line menu request ran 18 minutes polishing what nobody asked for (2026-11-15).
  expect(block).toContain('Size the checking to the request.');
  expect(block).toContain('Do not hunt for more to polish: put further ideas in the reply and let the user choose.');
  // Small requests stop early; a build stage keeps its playtest.
  expect(block).toContain('A build stage still ends with the playtest below.');
});

it('tests only the changed part and keeps one-off scripts and screenshots out of the game folder', () => {
  const block = renderGameVerificationBlock();
  // A menu redo replayed battle and pause and saved scripts and screenshots into the project (2026-11-16).
  expect(block).toContain('Test the part you changed (for a menu, open the menu and use it), not the rest of the game unless your change can affect it.');
  expect(block).toContain('Give a one-off playtest script on stdin (`--script -`) instead of saving it');
  expect(block).toContain('do not copy screenshots into the project unless the user asks');
});

it('says what a playtest costs, confirms changes with it and diagnoses from the code', () => {
  const block = renderGameVerificationBlock();
  // Flash ran three 50-second playtests to measure enemy speed before changing anything (2026-11-16).
  expect(block).toContain('60 to 90 seconds total');
  expect(block).toContain('one short input replay');
  expect(block).toContain('no comparison was reviewed');
  expect(block).toContain('isolated local browser');
  expect(block).not.toContain('require the desktop capture host');
  expect(block).toContain('A playtest confirms a change; it is not how you find out what the code does.');
  expect(block).toContain('do not playtest before you have changed anything unless only running the game can tell');
  expect(block).toContain('Keep `--duration` as short as the script needs.');
  // Only a stage or a game must drive the whole loop; a fix playtests what it changed.
  expect(block).toContain('A stage or a game is playable only when');
  expect(block).toContain('A fix or a change to one part needs only the playtest of the part it changed, not this whole loop.');
});

it('measures balance and pacing with a rules-only simulation, not by replaying the game in real time', () => {
  const block = renderGameVerificationBlock();
  // A ricochet roguelite build spent 105 of its 165 checking minutes on 17 real-time three-chapter
  // replays (about 6 minutes each) to judge difficulty; its own seeded rules simulation took 11 s (2026-12-02).
  expect(block).toContain('Difficulty, balance, pacing and win rates over many runs or seeds are measured with a rules-only simulation');
  expect(block).toContain('Never play the whole game in real time to measure them');
  expect(block).toContain('one real run at the end of a stage');
  expect(block).toContain('A script of your own that plays the game is only for what the playtest command cannot do');
});

it('runs every check as one plain command and saves its JSON with --report, never through a shell wrapper', () => {
  const block = renderGameVerificationBlock();
  // Codex chained, piped, redirected and assigned each check (`| Out-File`, `> x.json; $LASTEXITCODE`,
  // `$r=...`), so no approval rule matched and the user approved about 45 of them in one session (C20, 2026-11-21).
  expect(block).toContain('Run each check as its own plain command, as written above: do not chain it with other commands, pipe or redirect its output, or assign it to a variable.');
  expect(block).toContain('To keep the JSON in a file, add `--report <file>`');
});
