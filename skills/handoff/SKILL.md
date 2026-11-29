---
name: handoff
description: Save or recover work in a fresh Claude Code session, including after the source account hits its usage cap before saving a handoff.
argument-hint: "[status|save|take] [--from session-id]"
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

Use the first argument as the mode. With no argument, use `status`.
Read the selected reference and follow it. Show the three modes for an unknown argument.

- [status](references/status.md) inspects the current worktree and checkpoint.
- [save](references/save.md) records a checkpoint and the current session ID.
- [take](references/take.md) takes over work using a checkpoint, an explicit source session, or supplied remote context.

Run this skill's `scripts/handoff.py` with `python3` and its absolute path. Keep the shell in the user's worktree.
