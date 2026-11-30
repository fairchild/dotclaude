# Save a handoff

1. Inspect the current Git worktree, its staged and unstaged changes, and its untracked files. If the task has a pull request or tracking issue, record the link. Verify checks and running jobs only when they affect what comes next.
2. Write a short Markdown note with the user's goal, decisions and constraints that the files do not explain, verification actually performed, blockers or work still running, and the first next action. Include relevant file or issue pointers. Keep credentials and transcript excerpts out of the note.
3. Inside a Git worktree, run `python3 <skill-dir>/scripts/handoff.py save --session <current-session-id>` with the note on standard input. The helper adds the source session, timestamp, and Git metadata and writes `<git-dir>/handoff/current.md` so the working tree stays clean. Outside a Git worktree (or if no session ID is available), write the note to `handoff.md` in the current directory and tell the user where it lives.
4. Run `status` to verify the saved handoff is visible. Tell the user the next action and where it is recorded.

Keep the checkpoint local. Use `arc-handoff` when publishing state to a tracking issue.
