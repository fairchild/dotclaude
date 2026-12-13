---
name: handoff
description: Save or take over work in a fresh Claude Code session, including after another account hits its usage cap before saving a handoff.
argument-hint: "[status|save|takeover] [--from session-id] [file]"
disable-model-invocation: true
license: Apache-2.0
metadata:
  portability: machine-bound
  status: experimental
  experimental_reason: "The local recovery path has fixture coverage and needs a live trial across two signed-in profiles."
---

# Handoff

Arguments: $ARGUMENTS
Current session: ${CLAUDE_SESSION_ID}

Use the first argument as the mode (`status`, `save`, or `takeover`; treat `take` as `takeover`). With no argument, use `status`.
Read the selected reference and follow it. Show the three modes for an unknown argument.

- [status](references/status.md) inspects the current worktree, checkpoints, handoff files, and recent sessions.
- [save](references/save.md) records a checkpoint and the current session ID.
- [takeover](references/takeover.md) takes over work using an explicit source, saved checkpoint, default handoff file, recent local transcript, or live Git state.

Run this skill's `scripts/handoff.py` directly by its absolute path (it is an executable `uv` single-file script). Keep the shell in the user's worktree. When running `status` or `history --latest`, pass `--exclude-session "${CLAUDE_SESSION_ID}"` so the receiving session does not pick its own transcript.
