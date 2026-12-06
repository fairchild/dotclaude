---
name: pr-closeout
description: Own a pull request you opened from draft to ready to merge — CI green, every review finding given a disposition, fixed threads resolved, state verified on the current head, and before/after screenshots plus a flow recording attached when it changes anything visible. Use when opening a PR, after pushing to one, when review comments arrive on your PR, and before reporting a PR ready.
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "Replaces the respond-to-pr-review command with closeout practice from the user's other repositories; no eval yet."
---

# PR closeout

The agent that opens or updates a PR owns it until it merges or is handed off. The repository's
own instructions override anything here, especially on merging.

## Open

Fill the repo's PR template. Put evidence in the body — screenshots for UI (Visual evidence,
below), results for behavior — labelled with the commit and environment it came from. A green build
is not a UI or runtime check.
Open as a draft, and keep it a draft until an independent review has been worked through on the
head: another model's pass, or a fresh session running `/review-pr <PR url>`, never the author
(`review-pr`, Rounds). A review of a draft gives its verdict as a comment, not an approval; where
the repo needs an approval, it comes from a pass on the head after the PR is marked ready.

## Visual evidence

A reviewer judges a visible change from what they can see, so any diff that changes what a person
sees or does carries pictures: UI, styles, layout, copy on screen, a TUI, a rendered page or email.
Plain CLI output can be a fenced before/after block instead of an image. Text and docs changes
need none unless their layout is the point.

- **Before and after.** Same screen, viewport, data and state, so the pair differs only by the
  change. Before comes from the base, and the base is always reachable:
  `git worktree add --detach <scratch>/base "$(git merge-base HEAD origin/<base branch>)"`, run it
  on its own port, and capture. Quote the substitution: unquoted, a failed `merge-base` leaves
  `git worktree add` to check out the head, and the pair shows no difference. Forgetting to capture before you start costs a worktree, not the pair. A screen that
  is new has an after only; say so.
- **A recording for a flow.** When the change is a sequence — a form, a navigation, an animation,
  a state that changes on interaction — a still can't show it. Record the flow on the head, short,
  under 10 MB: `.mp4`, `.mov` or `.webm`.
- **Capture** with whatever drives the app: `webapp-testing` (screenshots, `recordVideo`),
  `ios-simulator`, or the `run` skill. Use `deviceScaleFactor: 2` for stills a person reads.

Attach with `gh` 2.99.0 or later (`gh --version`). Write the body with ordinary local paths under
a heading of its own, and pass each file to `--attach`; `gh` uploads it and rewrites the path to
the hosted URL in place. A video's reference must sit alone in its paragraph to render as a player.

```markdown
## Screenshots

| Before (`<base sha>`) | After (`<head sha>`) |
| --- | --- |
| ![settings before](shots/settings-before.png) | ![settings after](shots/settings-after.png) |

Saving a profile, at `<head sha>`:

![](shots/save-flow.webm)
```

```bash
gh pr create --draft --title "<title>" --body-file body.md \
  --attach shots/settings-before.png --attach shots/settings-after.png --attach shots/save-flow.webm
```

`gh pr edit <PR> --body-file body.md --attach <file>` does the same on an open PR. Keep captures
out of the commit: they live in the PR, not the tree.

Where `--attach` isn't available — an older `gh`, or a session that reaches GitHub only through
REST — put a line under the heading saying the captures weren't attached and why, and report the
PR blocked on them. Files in an ephemeral container don't outlive it, so whoever finishes remakes
the captures from the recipe above: a session with `gh` 2.99.0+ and the `gh pr` commands, or the
user from a local checkout. Name which in the report.

## Follow through

Watch every check, not only required ones, to completion; a passing check sends no notification,
so poll until done. Read conversation comments, reviews, inline threads, and check output and annotations —
a bot can leave findings only there. From the PR's repo, `bun <this skill>/scripts/pr-status.ts [PR]`
gathers threads, checks and comment IDs in one read (`--help`). Fix failures at the cause; rerun only on evidence of a
transient failure. Count unresolved threads even when outdated.

## Dispositions

Read all findings before touching code; they interact. Every blocking or deferrable finding gets a
disposition, as a reply in its thread:

- **Fixed now:** the change, the pushed commit, the verification and its result.
- **Follow-up:** why it belongs elsewhere, and the issue that tracks it.
- **Declined:** why, with code or test evidence.

Give each round its dispositions before asking for the next: a re-check of the delta when the same
reviewer carries its findings, a fresh round otherwise (`review-pr`, Re-checks and Rounds). A
review with no threads, such as a local pass by another model, gets one PR comment per round:

```text
Round 2 at <head sha>: 1 fixed in <sha>; 2 follow-up #<n>; 3 declined — <reason>
```

When the same class of finding comes back, change the shape that produces it rather than patching
the new instance.

Resolve a thread once its fix is pushed; leave Follow-up and Declined threads open with the reply,
unless the repo requires every conversation resolved before merge — then resolve them after the
reply.
Never bulk-resolve. A nit needs no push: fix it if small and agreed, otherwise reply in a line.
Findings with no thread (a summary, check output) get a conversation reply naming each. Resolve
base conflicts the way the repo merges.

Post replies from a file (`gh api repos/<o>/<r>/pulls/<n>/comments -F in_reply_to=<comment id> -F body=@file`;
the numeric ID, not the thread node ID), then resolve with GraphQL `resolveReviewThread` or MCP
`resolve_review_thread`.

## Ready

Make the final body edit while still a draft — an edit can restart review bots. Mark ready once
the independent review is worked through on the head, every check is green there, every
finding has a disposition, and a visible change shows its current state: a later push that changed
what's on screen gets fresh captures. After that, every push repeats the follow-through.

Before reporting, capture head and base SHAs, read checks, reviews and threads, then re-read the
PR. If either SHA moved, start over. Report one of:

- **ready to merge:** green checks on that head, required approvals, and no unresolved threads
  but Follow-up and Declined ones that carry their reply.
- **ready for review:** only a human's approval and merge remain. Out of draft.
- **blocked:** the last verified head, what remains, why, the next action and its owner.

Unavailable state is unknown, not success. Claim continued watching only when a watcher exists.

## Merge

Don't merge unless the repo's instructions or the user say to. When you merge, merge only the
verified head (`gh pr merge --match-head-commit <sha>`) and watch what the merge starts.
