# Antigravity (`agy`) CLI recordings

Recorded on Windows with agy 1.5.20 on 2026-11-30, model
`gemini-3.8-flash-low`, prompt as plain text on stdin (or one stream-json
`user` frame for `reply-only`). The run folder is rewritten to `C:\work\game`,
the home folder to `C:\Users\player`, and the `init.tools` list is shortened.

| File | Command (besides `--output-format stream-json`) | What it proves |
| --- | --- | --- |
| `reply-only.stdout.ndjson` | `--input-format stream-json` | init → agent_response text deltas → SUCCESS result with usage |
| `write-and-denied-command.stdout.ndjson` / `.stderr.txt` | `--mode accept-edits` | `write_file` tool step; headless agy refuses `run_command` itself when nothing allows it (`denied_actions`) |
| `resumed-conversation.stdout.ndjson` | `--conversation <id of the run above>` | the same `conversation_id` continues with its memory |
| `write-denied-by-rule.stdout.ndjson` | `--mode accept-edits --settings '{"permissions":{"deny":["write_file(*)"]}}'` | the read-only deny rule stops a new file |
| `edit-denied-by-rule.stdout.ndjson` | `--settings '{"permissions":{"deny":["write_file(*)"]}}'` | the same rule stops `edit_file` on an existing file. agy split the run folder across text deltas, so after redaction each response step's deltas were re-cut into the same number of pieces; their joined text still equals `result.response` |
| `v1.3.1-*.ndjson` / `.txt` | upstream Open Design recordings from agy 1.3.1 (2026-10-08) | quota-exhausted and signed-out results. 1.5.20 keeps its sign-in outside the home folder, so a signed-out run could not be recorded here |

Recorded with agy 1.6.5 on 2026-12-30 against a scripted model server on this
PC (`GOOGLE_GEMINI_BASE_URL`), which broke the connection on purpose. No model
was called. The texts are the script's.

| File | What the server did | What it proves |
| --- | --- | --- |
| `v1.6.5-connection-lost-mid-card.stdout.ndjson` | closed the connection inside the JSON of a question card, then answered the retry | the broken reply ends as `agent_response` with `state: "ERROR"`, one `error_message` step follows, and the whole reply comes again as a new step |
| `v1.6.5-connection-lost-after-card.stdout.ndjson` | closed it after a complete card, before the end of the reply | the same, although nothing was missing: without the marker the chat holds two cards |
| `v1.6.5-connection-lost-and-refused.stdout.ndjson` | also refused the next two attempts | one `error_message` step per failed attempt |
| `v1.6.5-connection-never-back.stdout.ndjson` | refused every attempt after the first | agy gives up after eight retries (about two minutes) with an ERROR result |

`--mode plan` was also tried: the model wrote its plan into agy's own
`~/.gemini/antigravity-cli/brain/` folder and left the project alone, but that
was the model's choice, not a block, so read-only turns use the deny rule.
