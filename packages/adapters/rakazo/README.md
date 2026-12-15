# Rakazo adapter (Kandoo)

A Paperclip agent whose work is done by a **Rakazo bot**. Paperclip is Kandoo's control plane
(issues, org chart, budgets, approvals, heartbeats); Rakazo is the brain (chat, one Space per brand,
tools/MCP, bot execution). This adapter is the bridge.

## What a run does

1. Signs in to Rakazo with the owner login (`RAKAZO_OWNER_EMAIL` / `RAKAZO_OWNER_PASSWORD`, the same
   one Kandoo's `rakazo-link` uses) and finds the configured Space and bot by name or id.
2. Reads the issue the wake is about (title, description, last 20 comments) with the run's agent JWT.
3. Sends it to the bot in Persian, with one rule: end the reply with `STATUS: done | in_review | blocked | in_progress`.
4. Polls the bot's thread until its Rakazo run ends, streaming the bot's messages into the run transcript.
5. Writes the answer back on the issue:
   - `done` / `blocked`: comment + status.
   - `in_review`: comment + a confirmation card for the board (Paperclip requires a review path);
     rejecting it wakes the agent again. No status line counts as `in_review`.
   - `in_progress`: comment only; the issue stays with the agent.
   A failed or cancelled Rakazo run fails the Paperclip run and leaves the issue alone.

The bot never gets a Paperclip token. Rakazo-side tools (Kandoo MCP, brand MCPs like Mayava's) are
whatever is installed in the bot's Space.

## Agent config

| key | default | |
|---|---|---|
| `space` | required | Rakazo Space name or id (one per brand, e.g. `Mayava`) |
| `bot` | required | bot name or id in that Space |
| `instructions` | | extra text added to every task |
| `timeoutSec` | 900 | the Rakazo run is stopped after this |
| `writeBack` | true | write the answer back on the issue |
| `rakazoUrl` | `RAKAZO_URL` or `http://api:3100` | |
| `rakazoOrigin` | `RAKAZO_ORIGIN` or `http://localhost:5173` | |
| `email`, `passwordEnv` | `RAKAZO_OWNER_EMAIL`, `RAKAZO_OWNER_PASSWORD` | the password is only read from the server env |
| `paperclipApiUrl` | `PAPERCLIP_API_URL` | where replies are written back |

## Build and test

No runtime dependencies (Node's `fetch` only), so Paperclip loads it from any directory as an
external adapter. `dist/` is committed so the compose file can mount it without a build step.

```sh
cd packages/adapters/rakazo
tsc -p tsconfig.json        # needs @types/node
node --test test/*.test.mjs # end-to-end against a fake Rakazo and a fake Paperclip API
```
