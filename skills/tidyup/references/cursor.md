# Cursor sessions

Cursor splits agent history across two surfaces: **Cloud Agents** (synced to `cursor.com/agents` and the desktop sidebar, manageable via the Cloud Agents REST API v1) and **local desktop chats** (stored in Cursor's SQLite `state.vscdb`, cleaned through the desktop UI).

`scripts/cursor_sessions.py` audits cloud agents account-wide (or scoped with `--repo owner/name`), classifies each as `KEEP` or `ARCHIVE`, prints local chat counts, and only archives when `--apply` is passed.

## Proof tiers for cloud agents

**KEEP — protected unconditionally**

- **active** — agent `status` is `ACTIVE`.
- **pinned** — agent ID is present in `cloudAgentRepository.serverPinnedBcIds.*` in local `state.vscdb`. Pinning a session in Cursor is the canonical "keep this thread" signal.
- **project** — agent ID is a `coordinatorAgentId` returned by `GET /v1/projects` (overrideable with `--include-projects`).
- **open-pr** — any linked PR reports `OPEN` from live `gh pr view`.
- **pr-unverified** — a linked PR could not be checked (transient `gh` error or missing access). Failed lookups keep the session instead of guessing.
- **recent** — unpinned non-PR session idle for less than `--min-age-days` (default `14`).
- **keep-flag** — explicitly protected via `--keep <id>`.

**ARCHIVE — provably done or stale**

- **pr-done** — every linked PR is `MERGED` or `CLOSED` according to live `gh pr view`.
- **idle** — unpinned, non-Project, no linked PR, and idle for at least `--min-age-days` (default `14`).
- **explicit** — explicitly named via `--archive-id <id>`.

## Why live `gh` and local `state.vscdb` are both needed

Cursor's cached agent list (`cloudAgentRepository.agents.*` in `state.vscdb`) leaves `prStatus` stuck on `OPEN` long after a PR merges or closes. Live `gh pr view <n> -R <owner/repo> --json state` is the ground truth. When `/v1/agents` omits a session's `prUrl`, `GET /v1/agents/{id}/runs/{latestRunId}` exposes `git.branches[].prUrl`.

Conversely, `/v1/agents` and `/v1/agents/{id}` do not currently expose pin state, while Cursor desktop mirrors server-side pins into `ItemTable` key `cloudAgentRepository.serverPinnedBcIds.<user>` inside `state.vscdb`. The script opens `state.vscdb` read-only (`?mode=ro`) to honor pins. On a host where `state.vscdb` is absent, pin protection cannot be verified, so `--apply` refuses to run unless `--allow-unverified-pins` is passed explicitly. Similarly, if `GET /v1/projects` fails, `--apply` refuses unless `--include-projects` is passed.

## Usage

Auth uses a Cursor User API key (Basic Auth against `https://api.cursor.com`), resolved in order: `--api-key`, `CURSOR_API_KEY` env var, or `$XDG_CONFIG_HOME/cursor/api-key` (`~/.config/cursor/api-key`, `chmod 600`).

```bash
# Dry-run across all repos (live API + local pin state + live gh PR checks)
uv run --script scripts/cursor_sessions.py

# Dry-run scoped to one repo, writing full JSON
uv run --script scripts/cursor_sessions.py --repo owner/repo --json cursor-audit.json

# Offline dry-run from local Cursor cache (no API key needed)
uv run --script scripts/cursor_sessions.py --from-cache

# Archive all classified ARCHIVE sessions (soft, reversible)
uv run --script scripts/cursor_sessions.py --apply

# Reverse an archive
uv run --script scripts/cursor_sessions.py --unarchive-id bc-...
```

`POST /v1/agents/{id}/archive` is soft and reversible via `POST /v1/agents/{id}/unarchive`, rate-limited at 100/min. The script paces batches automatically.

## Local desktop chats

Never mutate `state.vscdb` directly while Cursor is running — SQLite locks and Cursor flushes its in-memory state back on quit. Use the script's read-only local summary (`--local-summary`, also shown when `state.vscdb` is present) to gauge bloat, then clean up inside Cursor:

1. Command Palette → **Developer: Delete Old Chats** to bulk-remove old local chats.
2. Command Palette → **Developer: Rewrite Now** to compact SQLite storage afterward.
3. In the Agents sidebar, right-click stragglers for **Remove from Sidebar** / **Archive**, or use **Customize Sidebar** to hide finished threads.
