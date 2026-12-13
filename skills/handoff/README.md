# Handoff

Handoff lets a fresh coding session continue work from an earlier session, including when the earlier account has reached its usage limit, the session is still open, and it never saved a handoff. The receiving session uses its own account. The job, source evidence, and current worktree are the things it needs to recover.

## The scenario to design for

A user is midway through a change. The source account runs out of usage and has no credits. Tracked edits and untracked files exist in the worktree, and the last actionable instruction is in the source transcript. The user opens a fresh session on another account (for example with `claude-as <profile>`) and runs `/handoff takeover`, with or without a handoff note or source session ID. The receiving session checks the saved checkpoint, common handoff file locations, recent local transcripts for this worktree, and the live checkout, reconstructs the next step, and continues. The source session can remain open and makes zero additional model calls. A saved checkpoint or `handoff.md` is helpful when available, never required.

Use this scenario as the baseline for another implementation. A system that needs a final message, an exit hook, a fresh summary from the capped account, a special launcher subcommand, or a clean checkout depends on resources that may be unavailable at the point of failure.

## What each piece owns

| Piece | Design responsibility |
| --- | --- |
| Skill | Own the workflow. Keep one entry point with modes for inspecting (`status`), saving (`save`), and taking work over (`takeover`). Walk the recovery ladder from explicit input down to live checkout state. |
| Local helper | Own deterministic work: finding the current worktree, comparing recorded Git metadata, atomically replacing the private checkpoint, discovering default handoff files, listing recent local sessions for this worktree, and reading bounded excerpts without a model call. |
| Launcher (`claude-as`) | Select the destination account and pass normal Claude arguments unchanged. Launch either with a direct prompt (`claude-as <profile> "read handoff.md ..."`) or interactively and run `/handoff takeover`. |
| Git and the tracker | Supply live facts about files, branches, pushed commits, checks, and ownership. Notes supply the earlier session's intent and decisions. |
| Transcript | Preserve searchable evidence when a checkpoint or `handoff.md` is incomplete or absent. Consult the relevant turns on demand, including earlier turns still present on disk after compaction. |

## Checkpoint and takeover contract

Keep one current, private checkpoint per worktree, including linked Git worktrees on the same repository. Saving should replace that checkpoint as a complete operation and leave the working tree unchanged. The note should tell a new reader the goal, important decisions and constraints, actual verification, active work or blockers, and the next action. Include the source session ID and enough local Git metadata to recognize when it may be stale. A note with stale details can still explain a decision. Takeover always checks the current diff and relevant untracked files.

Takeover tries default patterns in order and stays resilient when pieces are missing: an explicit `--from <session-id>` or note path, the worktree's private checkpoint (`<git-dir>/handoff/current.md`), conventional worktree notes (`handoff.md`, `HANDOFF.md`, `tmp/handoff.md`, `.context/handoff.md`), the newest prior local transcript associated with this worktree (excluding the receiving session), and finally the live Git diff and log alone. Historical notes and transcripts are evidence, with current user instructions and live state deciding the next action. The receiver should detect another active writer before editing shared files.

For a worktree on a machine under the user's control, run recovery where the files and transcript are readable. For a Claude-hosted session, work from a pushed branch or pull request and context the user supplies. An inaccessible transcript or changes stranded in the hosted worktree are reported as gaps. A session URL by itself carries neither Git state nor authorization to read another account's private session.

## Using this version

- `/handoff` or `/handoff status` inspects the local checkpoint, worktree handoff files, recent local transcripts, and Git metadata.
- `/handoff save` writes a private checkpoint to `<git-dir>/handoff/current.md` when the source account still has capacity (or `handoff.md` outside a Git worktree).
- `/handoff takeover` (alias `/handoff take`) recovers work in a fresh session—start the destination profile with plain `claude-as <profile>`, then run `/handoff takeover` (optionally with `--from <session-id>` or a file path). If you already wrote `handoff.md`, you can also skip the skill and start `claude-as <profile> "Read handoff.md and continue from there"`.

The helper is a stdlib-only `uv` single-file script (`scripts/handoff.py`) that stores private checkpoints as `handoff/current.md` in the worktree's Git directory and requires Git and `uv` (Python 3.11+). Outside a Git repository, `status` and `takeover` still inspect local handoff files and matching transcripts.

## Related workflows

`arc-handoff` owns append-only state on a tracking issue and moving work to another machine. `compaction-handoff` owns recovering inside the same session when its active context is summarized. `chronicle` covers longer-term project continuity. `fork` writes `.context/handoff.md`, which `/handoff takeover` picks up automatically. A handoff checkpoint is a short-lived guide to work in progress: keep it and raw transcript excerpts local, and publish curated updates through the tracking workflow when authorized.

## Acceptance checks

1. With a dirty worktree, an open capped source session, and no checkpoint or `handoff.md`, the receiving profile discovers the prior local transcript (excluding itself), reads the latest actionable instruction, and inspects the live changes without a model call from the source.
2. A checkpoint survives a profile switch within a worktree and stays separate from a checkpoint in a linked worktree. Takeover notices a changed head or status and rechecks the actual diff.
3. Conventional worktree notes (`handoff.md`, `tmp/handoff.md`, `.context/handoff.md`) are discovered automatically, and a non-Git directory still degrades cleanly instead of failing.
4. A reader tolerates an incomplete trailing transcript record while the source is open. A missing or unrelated transcript produces a clear unavailable result.
5. For hosted work, a pushed branch and supplied context are enough to begin verification. The workflow reports which changes or history remain inaccessible.

The deterministic tests use temporary worktrees and synthetic session records. A live run with two signed-in accounts checks the model's interpretation and the end-to-end experience.
