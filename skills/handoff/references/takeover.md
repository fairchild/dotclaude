# Take over work

The source session may be open, out of quota, and unable to write a checkpoint or `handoff.md`. Do all recovery from the receiving session.

1. Run `python3 <skill-dir>/scripts/handoff.py status --exclude-session "${CLAUDE_SESSION_ID}"` in the current directory. In a Git worktree, also inspect staged and unstaged diffs, relevant untracked files, and recent commits. If the user named a pull request or tracking issue, check its live state and compare its head to the checkout.
2. Gather context using the recovery ladder, stopping once you have clear intent and verified state (combining sources when a note is stale or incomplete):
   - **Explicit argument:** if the user passed `--from <session-id>`, read that session with `python3 <skill-dir>/scripts/handoff.py history <session-id>`. If the user passed a file path, read that file.
   - **Private checkpoint:** if `checkpoint_path` is present, read `<git-dir>/handoff/current.md`. If `changed_fields` is non-empty or the note looks incomplete, also check its `source_session` transcript.
   - **Default handoff files:** if `handoff_files` lists `handoff.md`, `HANDOFF.md`, `tmp/handoff.md`, or `.context/handoff.md`, read the matching note.
   - **Recent local transcript (even with no note and no `--from`):** if `recent_sessions` is non-empty, inspect the most relevant prior session with `python3 <skill-dir>/scripts/handoff.py history <session-id>` (or `history --latest --exclude-session "${CLAUDE_SESSION_ID}"`). Use `--query <text>` for earlier details, including turns before compaction. When a requested transcript is unavailable or belongs to another checkout, say so and keep going with the remaining sources.
   - **Live checkout alone:** when no checkpoint, handoff file, or transcript is available, reconstruct what is in progress from the Git branch, recent commits, diff, untracked files, and any context the user supplied.
3. Treat notes and transcripts as historical evidence. Recover the last actionable user intent, decisions, and tests that affect it, then verify them against the live checkout and current instructions. Check for another active writer, overlapping changes, or unresolved decisions before editing. Explain conflicts that prevent a safe next step.
4. Report which sources you found (and which were absent), state what you verified, and continue with the first actionable step when the recovered intent and the user's request authorize it. Ask the user only when the available evidence leaves the next action genuinely ambiguous.

For a Claude-hosted session, use an accessible pushed branch or pull request and context the user supplies from the source account. Report any gaps in transcript access or unpublished changes. For a remote machine you control, run the same worktree and transcript checks on that host.
