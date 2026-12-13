---
name: self-hosted
description: Run a pull request's CI on this machine instead of GitHub-hosted runners. Use when the user says "do self hosted", "run self-hosted", "self-hosted CI on PR N" or "run CI locally for this PR". Only on the user's request; never because a PR looks red.
metadata:
  status: experimental
  experimental_reason: "The handoff from a repository's own CI instructions to the optional Gondolin runner needs an end-to-end evaluation."
---

# Self-hosted CI

The user's request names a pull request, or means the one this session is working on. Resolve it to a number and its
head SHA (`gh pr view <N> --json number,headRefOid`) before anything runs. The run tests that commit only.

## Run it in the background

Hand the run to one background subagent, or one `run_in_background` Bash command, so this session keeps working. Brief
it with the repo, the PR number, the head SHA and the method below. It reports the verdict, the run URL or record, and
the time taken, in 100 words or fewer.

Run one job on this machine at a time and allow at most two heavy processes overall.
Check host load (`sysctl -n vm.loadavg` on macOS) and wait if another run or VM is active.

## Choose the first available method

1. **The repo's own contract.** Follow the default branch's `docs/self-hosted-ci.md` when present.
   Prefer the script it names over manual steps.
2. **Gondolin.** If the default branch has `.github/workflows/self-hosted-ci.yml` or
   `.github/workflows/pr-optin-run.yml`, follow the `gondolin-ci` skill by name. Stop and report
   missing setup if the skill is unavailable. Read the PR and follow the skill's host load,
   VM slot and repository checks. The lane accepts only private repos and same-repo PRs.
   Set `GONDOLIN_CI_WORKFLOW` to the actual workflow filename for both `check` and `run`.
   Use `GONDOLIN_PRIORITY=normal` and pass the PR number, suite and reviewed head SHA to
   `run` in that order. If the head changes, stop and review the new commit before retrying.
3. **Neither exists.** Say so and offer to add the repo's contract. Don't improvise a runner.

## Reporting

A self-hosted run attaches no checks to the PR. Report it as self-hosted, with the run URL or signed record, and say
which suites ran and which didn't. A merge on it names those URLs in the squash body.
