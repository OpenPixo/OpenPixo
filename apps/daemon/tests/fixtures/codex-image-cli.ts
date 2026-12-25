// Node 24 executes this TypeScript fixture directly. It never calls a provider.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] !== 'exec') {
  if (args[0] === 'login') process.stdout.write('Logged in using ChatGPT\n');
  else if (args[0] === '--version') process.stdout.write('codex-cli 0.153.0\n');
  else process.stdout.write('[]\n');
  process.exit(0);
}
let input = '';
for await (const chunk of process.stdin) input += chunk;
const mode = process.env.T6_CODEX_MODE;
const generated = path.join(process.env.CODEX_HOME!, 'generated_images');
let childPid: number | undefined;
if (mode === 'hang') {
  childPid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore', windowsHide: true,
  }).pid;
}
const calls = 1 + await readFile(process.env.T6_CODEX_RECORD!, 'utf8').then(text => JSON.parse(text).calls ?? 0, () => 0);
await writeFile(process.env.T6_CODEX_RECORD!, JSON.stringify({
  calls, args, input, cwd: process.cwd(), entries: await readdir(process.cwd()),
  references: await Promise.all((await readdir(process.cwd())).filter(name => /^reference-\d+\.png$/u.test(name))
    .sort().map(async name => (await readFile(name)).toString('base64'))),
  pid: process.pid, childPid, dataRoot: process.env.PIXO_DATA_DIR,
}));
const event = JSON.stringify({ type: 'thread.started', thread_id: 't6-thread' }) + '\n';
// A real JSON line can arrive across several writes.
process.stdout.write(event.slice(0, 12));
process.stdout.write(event.slice(12));
// Draws only once the test allows it.
while (mode === 'gated' && !existsSync(process.env.T6_CODEX_RECORD! + '.go')) await new Promise(resolve => setTimeout(resolve, 50));
if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else if (mode === 'auth' || mode === 'quota' || mode === 'quota-time' || mode === 'rate') {
  const message = mode === 'auth' ? 'Not logged in. Run codex login.'
    : mode === 'quota' ? 'You have hit your usage limit. Try again after reset.'
    // Codex's wording as its source builds it, not a recording.
    : mode === 'quota-time' ? "You've hit your usage limit. Upgrade to Pro (https://openai.com/chatgpt/pricing), or try again at Dec 28th, 2026 3:45 PM."
    : 'Rate limit reached: too many requests (429).';
  // A log line of one of the user's own tool servers.
  if (mode === 'quota') process.stderr.write('2026-12-25T10:39:03.401 WARN rmcp: tool server answered 401\n');
  process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message } }) + '\n');
  process.exitCode = 1;
} else if (mode === 'stderr-noise') {
  process.stderr.write('tool server: HTTP 401 unauthorized\n');
  process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected before completion' } }) + '\n');
  process.exitCode = 1;
} else if (mode === 'stderr-only') {
  process.stderr.write('Error: HTTP 401\n');
  process.exitCode = 1;
} else if (mode === 'model' || (mode === 'model-default' && !args.includes('-m'))) {
  // Recorded 2026-11-19 (Codex CLI, ChatGPT login, config.toml default `gpt-6.2-sol`): the turn fails
  // before image_gen runs, with the API's error body as a JSON string inside `error.message`.
  process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.2-sol\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}' } }) + '\n');
  process.exitCode = 1;
} else if (mode === 'safety') {
  // Recorded 2026-11-14 (Codex CLI, ChatGPT Plus): image_gen got `moderation_blocked` at the output
  // stage, the thread exits 0 with no image and says so in its last agent message.
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message',
    text: 'Image generation was blocked by the safety system. No image was created.' } }) + '\n');
  process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }) + '\n');
} else if (mode === 'quota-words') {
  // ChatGPT's own wording for its image limit, passed on by the model. Not a recording.
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message',
    text: 'You have hit the plan limit for image generation. The limit resets in 14 hours and 32 minutes.' } }) + '\n');
  process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }) + '\n');
} else if (mode === 'asks' || mode === 'asks-noise' || (mode === 'asks-once' && calls === 1)) {
  if (mode === 'asks-noise') process.stderr.write('tool server: HTTP 401 unauthorized\n');
  // Recorded 2026-12-23 (codex-cli 0.177.4): the user's global AGENTS.md told Codex to read a
  // preferences file before making images. It asked for the file and exited 0 without image_gen.
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message',
    text: 'I’ll check whether I can read the media preferences without shell commands.' } }) + '\n');
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message',
    text: 'Please paste the **Media preferences** section from `~/.claude/CLAUDE.md`. I can’t read it without shell commands.' } }) + '\n');
  process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }) + '\n');
} else {
  const count = Number(/exactly (\d+) image/.exec(input)?.[1] ?? '1');
  if (mode !== 'none') {
    const root = path.join(generated, mode === 'foreign' ? 'another-thread' : 't6-thread');
    await mkdir(root, { recursive: true });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
    for (let i = 0; i < count; i++) {
      await writeFile(path.join(root, String(i + 1) + '.png'), mode === 'half-hang' ? png.subarray(0, 50) : png);
    }
  }
  if (mode === 'drawn-hang' || mode === 'half-hang') {
    // Seen 2026-12-15: the picture is saved, then the process goes silent and never ends the turn.
    setInterval(() => {}, 1000);
  } else if (mode === 'drawn-fail') {
    process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected before completion' } }) + '\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'DONE' } }) + '\n');
    process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }) + '\n');
  }
}
