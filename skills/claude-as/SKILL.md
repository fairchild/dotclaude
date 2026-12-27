---
name: claude-as
description: Run Claude Code under a different account with claude-as profiles. Use to launch a side agent on another account to spread usage, to find out which profile or account a session runs as, or to add, rename, repair or remove a profile. Triggers on claude-as, profile, account, login, CLAUDE_CONFIG_DIR, CLAUDE_AS_PROFILE.
argument-hint: "install | [profile] <task for a side agent>"
license: Apache-2.0
metadata:
  portability: machine-bound
  status: experimental
  experimental_reason: "New in this form: the profile layering has run on one machine with two accounts; side-agent launches are tested headless only."
---

# claude-as

`claude-as <name>` runs Claude Code signed in to the account of profile `<name>`. Each profile has its own login and usage budget. Skills, settings, hooks, memory and transcripts are shared with every other profile. Arguments after the name go to `claude` unchanged.

Paths below are relative to this skill's base directory.

When invoked as `/claude-as install`, or asked to set claude-as up on this machine, follow Setup
and report each step's result. When invoked with a task, run it as a side agent (see below). Use
the named profile, or `$CLAUDE_AS_PROFILE` when none is named; the first word is a profile only if
`claude-as --list` shows it. Report the result after checking it.

## Setup

Needs `bash`, `jq` and `claude` on PATH. Built and used on macOS. Profiles and side agents also run on Linux; the browser mapping is macOS-only.

1. Link the script onto PATH from this skill's base directory. It exits 1 and says what's missing when `jq`, `claude` or the link directory isn't on PATH, and refuses to replace a real file at the link:

   ```bash
   scripts/claude-as --install            # or --install <dir>; default ~/.local/bin
   ```

2. Profile layers are per machine and live outside this skill, in `$CLAUDE_PROFILES` (default `~/.config/claude-profiles/`). On a new machine, ask the user where to copy them from; without them a profile runs with the shared layers only. Drop browser settings (`env.CLAUDE_CHROME_PROFILE`, `env.CLAUDE_SAFARI_PROFILE`) on Linux, where an override with no Chrome to resolve it warns on every launch.
3. Build each profile with `claude-as <name> --link-only` and check `claude-as --list` shows it.
4. A new profile needs one interactive sign-in: run `claude-as <name>` in a terminal, then `/login`. An agent can't do this step. Ask the user, and hand over the exact command (over ssh: `ssh -t <host> 'bash -lc "claude-as <name>"'`).

## Which profile is this?

- `echo $CLAUDE_PROFILE` prints the current profile. Empty means plain `claude`.
- `claude-as --list` prints each profile's signed-in account, and plain `claude`'s. `*` marks the default; `⚠ expected <account>` marks a login that isn't the declared one.
- `echo $CLAUDE_AS_ACCOUNT` prints the account this session should be signed in to. Empty means none is declared.

## Declare each profile's account

A login can change without anyone noticing: a `/login` in the wrong profile, or plain `claude` signed in to another account. Declaring the intended account makes the change visible. A profile declares it as `env.CLAUDE_AS_ACCOUNT` in `$CLAUDE_PROFILES/<name>/settings.json`. Plain `claude` declares it in `~/.claude/settings.json`, the live file that is never committed; Claude reads `~/.claude/settings.local.json` only for a session started in `~`. The value is an address or its local part. `alice` also matches a login `alice.work@…`.

```json
{ "env": { "CLAUDE_AS_ACCOUNT": "alice" } }
```

- `claude-as --list` flags a profile whose login differs.
- `claude-as <name>` warns on stderr before it starts, and starts anyway.
- Inside a session, the status line shows `⚠ <login>` and the `whoami` mod flags its first transcript line.

A profile that declares no account gets an empty `CLAUDE_AS_ACCOUNT`, so plain `claude`'s declaration never reaches it.

## Launch a side agent on another account

A side agent on another profile spends that account's usage instead of this one's. Launch it headless, in the background, from the directory it should work in:

```bash
claude-as <name> -p "<task>" --allowedTools "Read,Grep,Glob" > side.out 2> side.err
```

- Run it with the Bash tool's `run_in_background`. You are notified when it exits.
- Nobody is there to answer permission prompts. Grant only what the task needs: `--allowedTools` for named tools, or `--permission-mode acceptEdits` for edits. Give an editing agent its own worktree.
- `--output-format json` adds the session id and cost to the result. The output is one object, or a list of messages when the profile has `verbose` on. This reads both shapes:
  `jq 'if type == "array" then .[] | select(.type == "result") else . end | {session_id, total_cost_usd, result}'`
- If the profile isn't signed in, the run fails. Ask the user to sign in (see Setup).
- What the side agent reports is a claim. Check its work before you rely on it.

For an interactive side agent, start `claude-as <name>` instead of `claude` in whatever terminal it gets: a tmux pane, a new tab, or a terminal-managing skill.

## Remote Control

Remote Control drives a session on this machine from claude.ai/code or the Claude mobile app. Sign in there to the profile's account; another account doesn't see the session.

```bash
claude-as <name> --remote-control   # one session, in this terminal and remotely
claude-as <name> remote-control     # a server: start sessions in this directory remotely
```

- In a session that is already running, `/remote-control` does the same as the flag.
- Keep the terminal open while you use it.
- The server reads the profile's settings once. After the profile's settings change, restart it.
- For the default profile or plain `claude`, use `claude-as -- remote-control`. Without the `--`, `remote-control` is read as a profile name.
- The profile's env is exported as well as passed in `--settings`, so the sessions the server starts run as the profile. The server gets `--settings` only when the profile has settings beyond env, since with it Remote Control's sessions lose the auto-compact and auto mode it otherwise turns on.

## Plain `claude` as a profile

To make a shell a profile and then use plain `claude` there, run `eval "$(claude-as <name> --env)"`. That shell's `claude` gets the profile's login, the shared layers and the profile's env, but not its other settings, such as permissions. `eval "$(CLAUDE_AS_PROFILE= claude-as --env)"` switches the shell back.

## Default profile

With no name, `claude-as` uses `$CLAUDE_AS_PROFILE`. If that variable is unset or empty, it runs plain `claude`. A first argument that starts with `-` means no name was given. Use `--` when the first argument for `claude` isn't a flag:

```bash
claude-as -p "<task>"                    # $CLAUDE_AS_PROFILE, or plain claude
claude-as -- "<task>"                    # same, with a prompt as the first argument
CLAUDE_AS_PROFILE= claude-as -p "<task>" # plain claude, whatever the default is
```

Every launch clears the profile variables it inherited. A side agent started from inside a profile session gets only the profile it was asked for.

Plain `claude` started from inside a profile session inherits `CLAUDE_CONFIG_DIR` and runs as that profile. To reach the plain account from a profile session, use `CLAUDE_AS_PROFILE= claude-as`.

## Manage profiles

`claude-as --help` documents adding, renaming, removing and repairing profiles (`--link-only`). `claude-as --guide` opens the illustrated version. Read one of them before you change a profile folder.

## Where things live

- This skill is the tooling: `scripts/claude-as`, `profile.md` and `guide.html`. It contains nothing specific to one person.
- Each person's layers live in `$CLAUDE_PROFILES` (default `~/.config/claude-profiles/`), outside this repo. That folder holds an optional `profile.md` and a `<name>/` folder per profile with `CLAUDE.md` and `settings.json` (browser overrides, the declared account).
- `profile.md` reaches Claude two ways, both on purpose. Its browser rules must hold in every profile session, so each profile's built `CLAUDE.md` imports it. This skill loads only when triggered. Keep both routes.
