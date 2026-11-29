# Worktree handoff context

The user launched this Claude Code session through the handoff entry point.

When the first task begins, locate the current worktree's handoff at `handoff/current.md` under the directory returned by `git rev-parse --absolute-git-dir`. If that file is present, read it as historical context and compare its claims with the live worktree before acting. The current user request controls what to do. Use the handoff skill when explicitly invoked for a full takeover or transcript lookup.
