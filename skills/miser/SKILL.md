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
didn't record, every workflow is a described task, and a new worktree gets from clone to green with one setup command.
`project-scripts` owns the scripts the tasks call; miser covers the mise config around them. mise adds keys monthly, so
check `mise --version` and the current docs for any key below before relying on it.

When replacing make or just, grep for the old command and change every caller (scripts, CI, docs, agent instructions)
in the same change. A shim leaves two command surfaces that drift; keep one only for callers outside the repo. Keep the
repo's existing file name (`.mise.toml` or `mise.toml`).

## Files

- `mise.lock` is committed (plus `.mise/locks/` if mise writes it); a `*.lock` ignore glob hides it, so add `!mise.lock`.
  `mise.local.toml` and `mise.local.lock` stay gitignored.
- Nested projects use monorepo tasks (`monorepo_root = true`, `[monorepo] config_roots`) so `mise run //api:test`
  works from anywhere.

## Tools: pinned and locked

- Never `latest`. Pin the major for a stable tool, the minor for a 0.x tool, and exactly when CI diffs the tool's
  output (a checked-in code generator). The lockfile holds the exact version.
- List every platform developers and CI run on: a runner missing from the lockfile fails a locked install.
- Run `mise lock` after any `[tools]` change. `mise lock --check` is offline and fast, so CI runs it.
- Automation sets `MISE_LOCKED=1` for the whole job. `--locked` on one step misses the lazy tools `mise run` installs
  later, and those rewrite the lockfile, as does any unlocked `mise install <tool>`.
- Prefer core, aqua and github backends (checksums, provenance). `npm:` and `pypi:` lock the version and dependency
  graph but no checksum; `mise lock --check` prints what each entry verified, so read it after a relock. Disabling
  `asdf` and `vfox` stops a fallback to plugins that run arbitrary code; re-enable `vfox` only for a tool that ships
  nowhere else.
- `minimum_release_age` skips fresh releases (mise's default is 24h); a version already locked still installs.
- `locked_require_checksum` refuses a locked artifact that has no checksum in the lockfile.
- `min_version`: the oldest mise that parses every key used, at or above the latest security-advisory fix, no higher
  than what the team runs. `{ hard = "…", soft = "…" }` warns below `soft`.

```toml
[settings]
lockfile = true
lockfile_platforms = ["macos-arm64", "linux-x64"]
minimum_release_age = "7d"
disable_backends = ["asdf", "vfox"]
locked_require_checksum = true
github.gh_cli_tokens = true        # avoid GitHub's anonymous rate limit
github.use_git_credentials = true
```

mise ignores `[settings]` in an untrusted file, so these protect a checkout only after `mise trust`.

`gh_cli_tokens` reads only gh's `hosts.yml`; `gh auth login` on macOS keeps the token in the Keychain, so mise finds
none. The fix, `github.credential_command`, is global-only: set it in the machine config
([references/global-config.md](references/global-config.md)), resolving gh with `mise which gh` because the command runs
without shims on `PATH`, and pass `GITHUB_TOKEN` in CI.

## Tasks: described and thin

- Every task has a `description`, which makes `mise tasks ls` the command index.
- A task is one line calling a script, so ShellCheck lints the logic and `bash scripts/x` runs without mise.
- Arguments come through `usage` (`help=` per flag, `choices` for closed sets), replacing make's `VAR=value` tricks.
  Scripts read `$usage_<name>`.
- `confirm` gates publish, deploy and delete. `depends` runs before the prompt, so keep side effects out of it.
  Unattended runs use `mise --yes run` or `MISE_YES=1`.
- `lock` serializes tasks sharing a simulator, device, fixed port or shared database: `true` per repo, a string name
  machine-wide. Without it, two worktrees on one simulator fail like flaky tests.
- Skip `sources`/`outputs` where the tool already skips unchanged work; mise's check is per clone and by mtime, and a
  wrong skip ships a stale build.
- Build, test and lint stay fast, offline and non-interactive, and never depend on setup.

## Setup and worktrees

mise trusts a config by path, so every new worktree starts untrusted and a file with `[env]`, hooks or templates won't
load. `scripts/setup` is therefore plain bash that trusts the repo's known configs by name (plus the checkout's own
`mise.local.toml`), fails on an unknown committed config so it gets reviewed first, then runs
`mise install --locked` with the project tool names so a developer's private tools stay out of the install.
The `setup` task and whatever creates worktrees both call it.

## Env: layered and redacted

General to specific, most specific wins:

1. `~/.env` for machine defaults, loaded by the machine (shell profile or global mise config), never by a project
   config.
2. Project files via `_.file = [".env", ".env.local"]`; missing files are skipped.
3. A gitignored per-checkout `mise.local.toml` with its own `_.file`, so each agent carries credentials minted for it.

`[env]` values override the shell; use `{ default = "…" }` to defer to it and `{ required = "how to set it" }` for a
hard dependency. Name shared values identically across repos so one `~/.env` line serves all.

Only `.env.example` is committed. Redact with `_.file = { path = ".env", redact = true }` or
`redactions = ["*_TOKEN", "*_SECRET", "*_PASSWORD"]`. Redaction covers task output only: `mise env` prints plaintext,
and `raw` or `interactive` tasks bypass it, so env-bearing tasks use neither.

## CI

CI runs the same tasks as a laptop (`mise run ci`) with `MISE_LOCKED=1` and `mise lock --check`, the action and mise
pinned, the download cache keyed on the lockfile, and minimal permissions.
[references/github-actions.md](references/github-actions.md) has the job and the reason for each choice; read it before
touching a workflow.

## Machine-wide config

Keep the public tool list and lock separate from private global configuration. A lazy tool installs on demand.
Use an isolated locked installer to enforce the public lock on first use without affecting private tools.
Read [references/global-config.md](references/global-config.md) before changing global mise config.

## Left out on purpose

hk/prek, `[daemons]`, `enter` hooks that run setup, and CI jobs that push fixes. Add one when the repo asks.

## Audit checklist

- [ ] No `latest`; lockfile committed for every platform; `mise lock --check` in CI, and its per-entry verification
      read after each relock.
- [ ] The `[settings]` block above and `min_version` present.
- [ ] Every task described, calling a script, arguments through `usage`; `confirm` and `lock` where they apply.
- [ ] Setup trusts known configs by name and installs locked; a fresh worktree leaves `mise.lock` unchanged.
- [ ] `.env` and `mise.local.toml` gitignored; secrets redacted; no env-bearing `raw` tasks.
- [ ] CI matches the reference job.
- [ ] No caller or doc still names the old command surface.
