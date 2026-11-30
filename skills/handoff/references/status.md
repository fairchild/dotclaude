# Inspect a handoff

Run `python3 <skill-dir>/scripts/handoff.py status --exclude-session "${CLAUDE_SESSION_ID}"` in the current directory. Report:

- the current branch, commit, and whether local edits exist (or note that this directory is not a Git worktree),
- whether a private checkpoint (`<git-dir>/handoff/current.md`) is present, its goal, next action, source-session ID, and any `changed_fields` since it was saved (a checkpoint with missing metadata can still be read as a note; say when its provenance cannot be verified),
- any conventional worktree handoff files found (`handoff.md`, `HANDOFF.md`, `tmp/handoff.md`, `.context/handoff.md`), and
- recent prior local sessions found for this worktree, noting any that ended with an API error.

The Git status comparison measures path and index state, so inspect the actual diff before relying on any claim about a file's contents.

Keep this mode read-only.
