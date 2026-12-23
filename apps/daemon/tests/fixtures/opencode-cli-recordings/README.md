# Recorded OpenCode CLI output (verbatim)

Every `.jsonl` here is byte-for-byte stdout from a real `opencode run --format json --auto`, the
binary bundled with the app, talking to a local fake model. No account or credits are involved.

| file | what it contains |
| --- | --- |
| `repeated-successful-bash.jsonl` | The fake model repeats one identical `bash` call 7 times, one per reply, and every call succeeds. |
| `opencode-1.18.35-auto-compaction.jsonl` | One `glob` call reports 190,010 tokens against a 200,000 / 16,384 limit, so OpenCode compacts. Local paths are replaced with `project`; nothing else is changed. |
| `opencode-1.18.35-output-limit.jsonl` | One `glob` call, then a reply that is all thinking and stops with `length`: the turn ends with no text. |
| `opencode-1.18.35-length-then-continue.jsonl` | A step ends with `length` but holds a finished tool call, so OpenCode goes on and the next step answers. |
| `opencode-1.18.35-step-limit.jsonl` | `agent.build.steps` is 4 and the fake model calls a tool on every step until OpenCode asks it to stop. |
| `opencode-1.18.35-step-limit-requests.json` | The last two messages of the third and fourth request of that run, as the fake model received them. |

What this recording showed: `permission.doom_loop` does not catch this, set to `deny` or left unset.
OpenCode only counts identical calls inside one reply, and a stuck agent repeats across replies. That
is why the credits agent relies on the daemon's tool-loop guard instead.

What the compaction recording showed: the summary arrives as ordinary `text` ("reply 2"), and only the
synthetic `compaction_continue` text after that step shows what it was, so a parser has to hold a
turn-ending step's text to keep the summary out of the chat. Measured with the same setup, 183,500 tokens
do not compact and 183,700 do, which fits OpenCode's rule of context limit minus output limit (183,616).

What the limit recordings showed: only the last step's `reason` says whether the reply ran out of room, because
a `length` step with a finished tool call goes on. Nothing on stdout says that the step limit was reached. The
sign is in the request: OpenCode adds an assistant message that starts with "CRITICAL - MAXIMUM STEPS REACHED".
Counting steps would miss it after a compaction, which uses up steps of its own.
