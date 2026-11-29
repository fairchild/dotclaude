# Handoff

Handoff lets a fresh coding session continue work from an earlier session, including when the earlier account has reached its usage limit, the session is still open, and it never saved a handoff. The receiving session uses its own account. The job, source evidence, and current worktree are the things it needs to recover.

## The scenario to design for

A user is midway through a change. The source account runs out of usage and has no credits. Tracked edits and untracked files exist in the worktree, and the last actionable instruction is in the source transcript. The user launches a fresh session on another account and supplies the source session ID. The receiving session can find the relevant conversation, inspect the live files, reconstruct the next step, and continue. The source session can remain open and makes zero additional model calls. A saved checkpoint is helpful when available.

Use this scenario as the baseline for another implementation. A system that needs a final message, an exit hook, a fresh summary from the capped account, or a clean checkout depends on resources that may be unavailable at the point of failure.

## What each piece owns

| Piece | Design responsibility |
| --- | --- |
| Skill | Own the workflow. Keep one entry point with modes for inspecting, saving, and taking work over. Use mode-specific instructions and a shared meaning for the checkpoint. |
| Local helper | Own deterministic work such as finding the current worktree, comparing recorded Git metadata, replacing the checkpoint completely, and reading bounded excerpts from an explicitly selected session. These operations work without a model call. |
| Launcher | Select the account and optionally surface the existing checkpoint as context. Preserve the native command's arguments and normal behavior when the checkpoint is absent. |
| Git and the tracker | Supply live facts about files, branches, pushed commits, checks, and ownership. The note supplies the earlier session's intent and decisions. |
| Transcript | Preserve searchable evidence when a checkpoint is incomplete or absent. Consult the relevant turns on demand, including earlier turns still present on disk after compaction. |

## Checkpoint and takeover contract

Keep one current, private checkpoint per worktree, including linked Git worktrees on the same repository. Saving should replace that checkpoint as a complete operation and leave the working tree unchanged. The note should tell a new reader the goal, important decisions and constraints, actual verification, active work or blockers, and the next action. Include the source session ID and enough local Git metadata to recognize when it may be stale. A note with stale details can still explain a decision. Takeover always checks the current diff and relevant untracked files.

An explicit source reference identifies the conversation independently of the checkpoint. Resolve it in authorized session storage and verify which worktree it belongs to. Return small, attributable excerpts so the receiver can ask more targeted questions. Historical notes and transcripts are evidence, with current user instructions and live state deciding the next action. The receiver should detect another active writer before editing shared files.

For a worktree on a machine under the user's control, run recovery where the files and transcript are readable. For a Claude-hosted session, work from a pushed branch or pull request and context the user supplies. An inaccessible transcript or changes stranded in the hosted worktree are reported as gaps. A session URL by itself carries neither Git state nor authorization to read another account's private session.

## Using this version

- `/handoff` or `/handoff status` inspects the local checkpoint and Git metadata.
- `/handoff save` leaves a checkpoint when the source account still has capacity.
- `/handoff take --from <session-id>` recovers from a chosen local session, even without a checkpoint. Run `/handoff take` to use the checkpoint for the current worktree.
- `claude-as <profile> handoff [Claude arguments...]` launches the selected profile. From a worktree with an existing checkpoint, it adds instructions to consult that file on the first task. Other arguments go to Claude. With no checkpoint it behaves like an ordinary launch. Use Claude's native prompt file options to supply context explicitly.

The helper stores the checkpoint as `handoff/current.md` in the worktree's Git directory. The local commands use Git and Python 3.9 or later. The launcher only needs the existing `claude-as` prerequisites and Git for its checkpoint lookup.

## Related workflows

[Arc handoff](../arc-handoff/SKILL.md) owns the append-only state on a tracking issue and getting the work to another machine. [Compaction handoff](../compaction-handoff/SKILL.md) owns recovering inside the same session when its active context is summarized. [Chronicle](../chronicle/SKILL.md) covers longer-term project continuity. A handoff checkpoint is a short-lived guide to work in progress. Keep it and raw transcript excerpts local. Publish a curated update through the tracking workflow when authorized.

## Acceptance checks

1. With a dirty worktree, a selected source transcript and no checkpoint, the receiving profile can read the latest actionable instruction and the existing changes without a model call from the source.
2. A checkpoint survives a profile switch within a worktree and stays separate from a checkpoint in a linked worktree. Takeover notices a changed head or status and rechecks the actual diff.
3. A reader tolerates an incomplete trailing transcript record while the source is open. A missing or unrelated transcript produces a clear unavailable result.
4. The launcher forwards Claude's arguments and behaves like a regular launch when the worktree has no checkpoint.
5. For hosted work, a pushed branch and supplied context are enough to begin verification. The workflow reports which changes or history remain inaccessible.

The deterministic eval uses temporary worktrees and synthetic session records. A live run with two signed-in accounts checks the model's interpretation and the end-to-end experience.
