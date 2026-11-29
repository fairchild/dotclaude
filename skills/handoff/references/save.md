# Save a handoff

1. Inspect the current Git worktree, its staged and unstaged changes, and its untracked files. If the task has a pull request or tracking issue, record the link. Verify checks and running jobs only when they affect what comes next.
2. Write a short Markdown note with the user's goal, decisions and constraints that the files do not explain, verification actually performed, blockers or work still running, and the first next action. Include relevant file or issue pointers. Keep credentials and transcript excerpts out of the note.
3. Run `python3 <skill-dir>/scripts/handoff.py save --session <current-session-id>` with the note on standard input. The helper adds the source session, timestamp, and Git metadata. The file represents the latest checkpoint for this worktree.
4. Verify that `status` reports the checkpoint and its source session. Tell the user the next action and where it is recorded.

Keep the checkpoint local. Use the arc-handoff workflow for publication to a tracking issue.
