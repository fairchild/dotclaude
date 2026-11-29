# Take over work

The source session may be open, out of quota, and unable to write a checkpoint. Do all recovery from the receiving session.

1. Identify the worktree that holds the source changes. Run the helper's `status` command and inspect staged and unstaged diffs and relevant untracked files. If the user named a pull request or tracking issue, check its live state and compare its head to the checkout.
2. Use the local checkpoint when it matches the work you are taking over. An explicit `--from <session-id>` takes precedence over the checkpoint's source session. Run `python3 <skill-dir>/scripts/handoff.py history <session-id>` for recent user and assistant text. Use `--query <text>` for earlier details. The helper requires a transcript associated with this worktree. When a requested transcript is unavailable or belongs to another checkout, say so and use the worktree and any context the user supplied.
3. Treat the note and transcript as historical evidence. Recover the last actionable user intent, decisions and tests that affect it, then check them against the live checkout and current instructions. Identify any active writer, overlapping changes or unresolved decisions before editing. Explain conflicts that prevent a safe next step.
4. State what you verified and continue with the first actionable step when the source intent and the user's request authorize it. If both a checkpoint and a source transcript are missing, use Git and any supplied context. Ask for the task only if those leave the next action ambiguous.

For a Claude-hosted session, use an accessible pushed branch or pull request and context the user supplies from the source account. Identify any gaps in transcript access or unpublished changes. For a remote machine you control, run the same worktree and transcript checks on that host. Account sign-in and session access stay with the harness.
