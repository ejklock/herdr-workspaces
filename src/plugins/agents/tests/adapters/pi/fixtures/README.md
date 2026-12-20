# Pi session fixtures

`plain.jsonl`, `bash-resumed.jsonl` and `edit.jsonl` are the session files Pi 0.73.1 wrote with `--session <path>` in
the Docker harness image of `test/agents` (`herdr-chat-s0b`, built by `sh test/agents/run.sh pi`), headless and offline,
against the fake model server (`mock-llm-server` 0.2.2). They are copied as Pi wrote them: the container's working
folder (`/work`) is the only path in them, and they hold no host path, user name or key (checked with `grep`).

- `plain.jsonl`: one prompt, one text answer.
- `bash-resumed.jsonl`: three prompts, each run by `pi` again on the same `--session` file (Pi appends to it): a `bash`
  call that succeeds (`echo fake-tool-ok`) with its final text, a plain answer, and a `bash` call that fails
  (`echo partial-output; exit 3`), whose result has `isError: true` and ends with `Command exited with code 3`.
- `edit.jsonl`: a `write` that makes `/work/notes.txt`, a `read` of it, an `edit` of one line (its result holds
  `details.diff` and `details.firstChangedLine`) and a `bash` call that prints the file and its folder, then the final text.

The harness's own `replies.json` and `serve.mjs` give Pi one `bash` call and no `write`, `read` or `edit`, and match a
prompt by every user message of the conversation, so they cannot drive a resumed session or an edit. The capture uses
its own server script, in a scratch folder outside the repository, on the same image and the same Pi configuration
(`test/agents/pi/models.json`, `settings.json`). Pi writes no branch, no compaction and no reasoning block on this
server, so the tests make those lines by hand.

## How they were made

With the scratch folder `$CAP` holding `serve-pi.mjs` and `cap.sh` (below) and an empty `$CAP/out`, from the repository
root:

```sh
sh test/agents/run.sh pi   # builds the image herdr-chat-s0b when it is missing
sem --id se-heavy --fg docker run --rm --name pi-session-capture --init --network none \
  -v "$PWD/test/agents:/agents:ro" -v "$CAP:/cap:ro" -v "$CAP/out:/out" herdr-chat-s0b bash /cap/cap.sh
cp "$CAP"/out/plain.jsonl "$CAP"/out/bash-resumed.jsonl "$CAP"/out/edit.jsonl src/plugins/agents/tests/adapters/pi/fixtures/
```

`cap.sh`, which runs in the container:

```bash
#!/bin/bash
set -euo pipefail
export HOME=/root
mkdir -p /work "$HOME/.pi/agent" /out
cp /agents/pi/models.json /agents/pi/settings.json "$HOME/.pi/agent/"
cp /cap/serve-pi.mjs /opt/fake-server/serve-pi.mjs
node /opt/fake-server/serve-pi.mjs 8788 > /tmp/server-pi.log 2>&1 &
for _ in $(seq 100); do curl -sf http://127.0.0.1:8788/__mock/requests > /dev/null && break; sleep 0.1; done
cd /work
pi_turn() { timeout 180 pi -p --offline --no-context-files --session "$1" "$2"; }
pi_turn /out/plain.jsonl "Say hello."
pi_turn /out/bash-resumed.jsonl 'Run the shell command `echo fake-tool-ok` and tell me what it printed.'
pi_turn /out/bash-resumed.jsonl "Say hello again."
pi_turn /out/bash-resumed.jsonl "Run a failing command and tell me how it ended."
pi_turn /out/edit.jsonl "Write notes.txt in /work, then raise the count in it to 4."
```

`serve-pi.mjs`, the fake server: it answers by the last user message and by how many tool results follow it, so a
resumed session is answered as a new one.

```js
import { startMockLLM } from "mock-llm-server";

const port = Number(process.argv[2]);
const lastUser = (req) => {
  const index = req.messages.findLastIndex((m) => m.role === "user");
  return { text: typeof req.messages[index]?.content === "string" ? req.messages[index].content : JSON.stringify(req.messages[index]?.content), after: req.messages.slice(index + 1) };
};
const toolResults = (req) => lastUser(req).after.filter((m) => m.role === "tool").length;
const asks = (needle) => (req) => req.tools.length > 0 && lastUser(req).text.includes(needle);

const edit = [
  { name: "write", arguments: { path: "/work/notes.txt", content: "# Notes\ncount = [3]\nname = \"alpha\"\ndone = false\n" } },
  { name: "read", arguments: { path: "/work/notes.txt" } },
  { name: "edit", arguments: { path: "/work/notes.txt", edits: [{ oldText: "count = [3]", newText: "count = [4]" }] } },
  { name: "bash", arguments: { command: "cat -n /work/notes.txt && ls -la /work" } },
];

const mock = await startMockLLM({ port, fallback: "Hello. There is nothing to run." });
mock.on((req) => asks("echo fake-tool-ok")(req) && toolResults(req) === 0, { toolCalls: [{ name: "bash", arguments: { command: "echo fake-tool-ok" } }] });
mock.on((req) => asks("echo fake-tool-ok")(req) && toolResults(req) > 0, "Done: fake-tool-ok\n\nThe shell tool ran and printed what was asked:\n\n- command: `echo fake-tool-ok`\n- output: `fake-tool-ok`\n\n```sh\n$ echo fake-tool-ok\nfake-tool-ok\n```");
mock.on((req) => asks("failing command")(req) && toolResults(req) === 0, { toolCalls: [{ name: "bash", arguments: { command: "echo partial-output; exit 3" } }] });
mock.on((req) => asks("failing command")(req) && toolResults(req) > 0, "The command failed with exit code 3.");
mock.on((req) => asks("Write notes.txt")(req) && toolResults(req) < edit.length, (req) => ({ toolCalls: [edit[toolResults(req)]] }));
mock.on((req) => asks("Write notes.txt")(req) && toolResults(req) >= edit.length, "Done: notes.txt holds count = [4].");
process.stdout.write(`listening on ${mock.url}\n`);
```

## What Pi's files hold, as read from these

- Line 1 is the session header (`type: "session"`): it has an `id`, the session's UUID, but no `parentId`. Every later
  line has an `id` of 8 hex digits and a `parentId` (`null` on the first, which names no header); a resumed session
  continues the chain, so one file holds every turn.
- A message is `type: "message"` with `message.role` `user`, `assistant` or `toolResult`. An assistant message holds
  `toolCall` blocks (`id`, `name`, `arguments`) and text blocks, and `stopReason` `toolUse` or `stop`. A tool result
  has `toolCallId`, `toolName`, `content` blocks and `isError`.
- Pi's `bash` result has no exit code field: a command that fails is `isError: true` and its text ends with `Command exited
  with code N`. Its `edit` result carries `details.diff`, lines of ` N text`, `-N text` and `+N text` that name the
  line, with `...` where unchanged lines are left out.
