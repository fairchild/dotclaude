# Inspect a handoff

Run the helper's `status` command in the current Git worktree. Report the current branch and commit, whether local edits exist, and whether a checkpoint is present. A checkpoint with missing metadata can still be read as a note. Say when its provenance cannot be verified.

If there is a checkpoint, read it for its goal, next action, and source-session ID. Report fields that changed since it was saved. The Git status comparison measures path and index state, so inspect the actual diff before relying on any claim about a file's contents.

Keep this mode read-only.
