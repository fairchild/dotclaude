---
name: miser
description: Set up, tune or audit a project's mise config so every tool is pinned and locked, every workflow is a
  described task, env loads in layers with secrets redacted, and fresh worktrees, parallel agents and CI all run it the
  same way. Use when adding mise to a repo, moving a Makefile, justfile or package scripts to mise tasks, editing
  mise.toml, mise.lock or a CI step that installs mise, or reviewing a repo's mise setup.
license: Apache-2.0
inspired-by: https://github.com/sherifabdlnaby/skills
metadata:
  status: experimental
  experimental_reason: "New; no skill eval or real use across repos yet."
---

# Miser

A mise config is repo policy that runs code. Miser keeps it tight: no tool floats, nothing installs that the lockfile
didn't record, every workflow has a name and a description, and a new worktree gets from clone to green with one setup
command. The rules hold for any language. Lifecycle scripts themselves (setup, run, stop, archive) follow the
`project-scripts` skill; miser covers the mise config around them.

mise ships often and new keys land monthly. Check `mise --version`, and read the current docs or changelog for any
key below before relying on it, since `--help` and the docs win over this page.

## Start by reading what exists

1. Every mise config in the repo (`.mise.toml`, `mise.toml`, nested ones), `mise.lock`, `.gitignore`, and any `.env*`
   files and the code that reads them.
2. The command surface being replaced, if any: Makefile, justfile, `package.json` scripts, `bin/` wrappers.
3. Every caller of that surface: scripts, CI workflows, docs, agent instructions and skills inside the repo. A grep for
   the old command name finds most of them.
4. The CI steps that install tools or mise.

Keep the repo's existing file name (`.mise.toml` or `mise.toml`) unless there is a reason to move. When replacing make
or just, change every caller and doc in the same change. A shim leaves two command surfaces that drift; keep one only
for callers outside the repo.

## File layout

- Top-level order: `min_version`, then `[tools]`, `[env]`, `[vars]`, `[tasks]`, `[hooks]`, and `[settings]` last.
- `mise.lock` is committed, plus `.mise/locks/` if mise writes it. A `*.lock` ignore glob hides it, so add `!mise.lock`.
- `mise.local.toml` and `mise.local.lock` are personal overrides and stay gitignored.
- A repo with nested projects uses mise's monorepo tasks (`monorepo_root = true` and `[monorepo] config_roots`), so a
  task runs as `mise run //api:test` from anywhere. Hand-prefixed task names (`api:test` with `mise -C api`) are the
  older workaround.

## Tools: pinned and locked

- Pin every tool and never write `latest`. Pin the major for a stable tool and let the lockfile hold the exact version.
  Pin the minor for a 0.x tool, which breaks on minor bumps. Pin exactly when CI compares the tool's output, such as a
  code generator whose output is checked in, so a patch release can't change the diff.
- Turn the lockfile on and record every platform the project runs on, developer machines and CI runners both. A runner
  whose platform is missing fails a locked install even though it works on a laptop.
- Run `mise lock` after any `[tools]` change and commit the result. `mise lock --check` runs offline in milliseconds and
  fails when the lockfile is behind the config, which makes it a cheap CI step.
- Automation installs in locked mode: `MISE_LOCKED=1` for the whole job or script. `--locked` on one install step misses
  the lazy and task-scoped tools that `mise run` installs later, and those installs rewrite the lockfile.
- Prefer core and aqua backends, which verify checksums and provenance. Disable `asdf` and `vfox`, so a tool can't fall
  back to a plugin that runs arbitrary code. Re-enable `vfox` only for a tool that ships nowhere else.
- Skip releases younger than a week with `minimum_release_age = "7d"`. An exact version already in the lockfile still
  installs, so this only slows down new versions.
- Let installs use the gh CLI token and git credentials, so tool downloads don't hit GitHub's anonymous rate limit.
- Set `min_version` to the oldest mise that understands every key the file uses, and bump it in the change that adopts
  a newer key. Keep it at or above the newest release that fixed a published mise security advisory, and no higher than
  the version the team has installed. The table form
  `min_version = { hard = "<oldest that parses>", soft = "<version to be on>" }` warns instead of failing below `soft`.

```toml
[settings]
lockfile = true
lockfile_platforms = ["macos-arm64", "linux-x64"]
minimum_release_age = "7d"
disable_backends = ["asdf", "vfox"]
github.gh_cli_tokens = true
github.use_git_credentials = true
```

mise ignores the `[settings]` of a file it doesn't trust, so these protect a checkout only after `mise trust`.

## Tasks: named, described, thin

- Every task has a `description`. `mise tasks ls` is then the project's command index and `--help` explains each one.
- A task is one line that calls a script. Logic longer than a few lines lives in the script, where ShellCheck can lint
  it and `bash scripts/x` runs it without mise.
- Arguments come through a `usage` spec, with `help=` on each flag and `choices` for closed sets. That replaces make's
  `VAR=value` and catch-all target tricks, and gives `--help` and shell completion. Scripts read `$usage_<name>`.
- A value like an account or team ID resolves as flag, then environment, then a one-time prompt that saves it to the
  gitignored project `.env`. Without a terminal, the script stops and says how to set it.
- Group with colons (`test:unit`, `db:migrate`). A bare group name runs the common case.
- `hide = true` keeps helpers out of the index.
- `confirm` gates anything that publishes or is hard to undo: tagging a release, a deploy, deleting data. Dependencies
  run before the prompt, so keep side effects out of a gated task's `depends`. Unattended runs answer with
  `mise --yes run …` or `MISE_YES=1`.
- `lock` serializes tasks that share a resource each worktree can't have its own copy of: a simulator, a plugged-in
  device, a fixed port, a shared remote database. `lock = true` covers every worktree of the repo; a string name is
  shared across the whole machine. Without it, two worktrees driving one simulator fail in ways that look like flaky
  tests.
- Leave out `sources` and `outputs` where the tool already skips unchanged work (compilers, xcodebuild, bundlers).
  mise's freshness check is per clone and by mtime, and a wrongly skipped step ships a stale build.
- Tasks that run many times a day (build, test, lint) stay fast, offline-safe and non-interactive, and never depend on
  setup. Setup is the slow path: it may download, prompt and check prerequisites.

## Setup and worktrees

mise trusts a config by its path. Every new clone or worktree is a new path, so it starts untrusted, and an untrusted
file with `[env]`, hooks or templates refuses to load. The setup script therefore:

1. Runs as plain bash (`scripts/setup`), so it works before mise trusts anything.
2. Trusts the repo's known config files by name with `mise trust <file>`, plus the checkout's own `mise.local.toml`
   when it has one. It fails on a committed mise config it doesn't know, so a new one gets reviewed before it gains
   trust.
3. Installs tools with `MISE_LOCKED=1 mise install`, then project dependencies.
4. Exits fast when everything is already in place.

The `setup` task calls that script. Whatever creates worktrees (an agent harness, a workspace tool, a hook) calls it
too. README and agent instructions name `mise trust` for anyone setting up by hand.

## Env: layered and redacted

The layers run from general to specific, and the most specific wins:

1. `~/.env` holds machine-wide defaults. The machine loads it (shell profile or the global mise config); a project
   config that reads from `~` ties the repo to one machine.
2. The project config loads project files with `_.file`, general first: `_.file = [".env", ".env.local"]`. A missing
   file is skipped, so optional layers cost nothing.
3. A per-agent or per-worktree override is a gitignored file in that checkout, such as `mise.local.toml` with its own
   `_.file`. Each agent then carries credentials minted for it, and no other checkout sees them.

Values from `[env]` and `_.file` replace variables already exported in the shell. A project value that should defer to
the caller uses `{ default = "…" }`, which keeps a non-empty existing value. A variable a task can't run without uses
`{ required = "how to set it" }`, which fails with that hint.

Name a shared value the same way in every repo, so one line in `~/.env` serves all of them.

Secrets stay out of git and out of task output:

- `.env` files are gitignored. Only an `.env.example` with placeholder values is committed.
- Mark secret values for redaction: `_.file = { path = ".env", redact = true }`, or a top-level
  `redactions = ["*_TOKEN", "*_SECRET", "*_PASSWORD"]`.
- Redaction scrubs task output only. `mise env` still prints plaintext, and a task with `raw` or `interactive` set
  bypasses redaction, so env-bearing tasks use neither.

Env directives are what make a config need trust. Some repos ban `[env]` from mise config and load env in scripts
instead, trading the layers for a smaller trust surface. When the layers matter, keep `_.file` and let setup do the
trust step.

## CI

- CI runs the same tasks as a laptop (`mise run ci`, `mise run test`) and re-encodes no commands in YAML.
- Pin `jdx/mise-action` by commit SHA with the version in a comment, and pin mise through its `version:` input.
  Unpinned, the action installs the newest mise release, which drifts from what `min_version` and the lockfile were
  tested with.
- Set `MISE_LOCKED: "1"` on the job and run `mise lock --check`, which checks every platform in the lockfile, not
  just the runner's.
- Cache mise's downloads, keyed on the lockfile, rather than its installed tools. A locked install re-checks a cached
  download against the lockfile checksum but trusts a tool that is already installed. That means `cache: false` on the
  action and an `actions/cache` step on the download cache before it.
- `permissions: {}` at the workflow level and the minimum on each job, usually `contents: read`.
  `persist-credentials: false` on checkout unless a later step pushes. Pass `GITHUB_TOKEN` to the mise step for rate
  limits.
- A workflow filtered by paths includes every mise config and `mise.lock`, since they change what the tasks do.

[references/github-actions.md](references/github-actions.md) has a job that puts these together.

## Left out on purpose

Git hook managers (hk, prek), mise `[daemons]` for local services, `enter` hooks that run setup, and CI jobs that push
fixes are each useful in some repos. None is part of the baseline; add one when the repo asks for it.

## Checking the result

- `mise tasks ls` loads every config and shows a description on every task.
- `mise run <task> --help` prints each usage spec as intended.
- `mise lock --check` passes.
- In a fresh worktree: `scripts/setup`, then the fast tasks, then `git status` shows no rewritten `mise.lock`.
- ShellCheck passes on the scripts the tasks call.

## Audit checklist

- [ ] No `latest`; pins follow the precision rules; lockfile on, committed, and covering every platform.
- [ ] Locked installs in CI and setup; `mise lock --check` in CI.
- [ ] `minimum_release_age`, `disable_backends` and the GitHub token settings present; `min_version` set.
- [ ] Every task described; tasks call scripts; arguments through `usage`.
- [ ] `confirm` on publish and destructive tasks; `lock` on tasks sharing a device or simulator.
- [ ] Setup trusts known configs by name, installs locked, and is idempotent.
- [ ] `.env` and `mise.local.toml` gitignored; secrets redacted; no env-bearing `raw` tasks.
- [ ] CI pins the action and mise, caches downloads by lockfile, and grants minimal permissions.
- [ ] No caller or doc still names the old command surface.
