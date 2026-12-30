# Machine-wide mise config from a dotfiles repo

Read this when a dotfiles or machine-setup repo manages global tools with mise. The project rules in `SKILL.md` still
apply; this covers what differs when the config lives in `~/.config/mise/` instead of a repo root.

## Keep managed installs separate from private tools

A user's global config and its `conf.d` fragments share a writable lockfile. Copying a public lock there can
overwrite private entries, and a private install can rewrite the public tool selections. Keep each lock with
its inputs.

A bare `mise install` can leave a populated global lock unchanged while `mise install <tool>` re-resolves the
whole file, even for a tool already locked. That can move unrelated dependencies such as ffmpeg's conda builds.
Use `--locked` on every managed install and verify the committed lock stays byte-identical.

- Commit the managed tool list, `mise.lock` and any `locks/` sidecars together. Generate the lock with
  `MISE_CONFIG_DIR` pointing at that config from an empty directory using `mise lock --global`. Verify with
  `mise lock --global --check` in the same environment.
- Leave the user's `~/.config/mise/config.toml`, lockfile and sidecars alone. Expose the managed commands as a
  fallback, for example with a `path:` tool in a global `conf.d` fragment. Keep project and private selections first.
- Install the managed tools from a neutral directory with an isolated `MISE_CONFIG_DIR` and `MISE_DATA_DIR`.
  Set `MISE_LOCKED=1` inside that installer only. A shell-wide setting makes unrelated private installs require
  locks too. Keep the project's own `--locked` enforcement intact.

## On-demand tools

`lazy = true` defers installation to first use. It does not require locked mode. A bare `mise install` skips
lazy tools. Declare `lazy_bins` when command names differ from the tool name, `depends` for prerequisites, and
`os` for tools that ship on only some platforms.

For strict first-use installs, put a launcher in the fallback bin directory. Have it run the isolated installer
for the named tool in a subshell, resolve the managed executable and then run that exact file in the caller's
original environment and directory. Stop if installation fails. Never search PATH again after a failure.

Test a fresh home, an upgrade with a private lock, and both private and project overrides. Check first and repeat
use, unchanged lockfiles and a failed install. Verify that the launched command inherits no installer settings.

## Backends and what the lockfile can verify

`mise lock --check` prints, per tool and platform, what `mise lock` verified: `github-attestations`, `slsa`, `cosign`,
`minisign`, `checksum only`, or `none`. Read it after every relock.

- `aqua:` and `github:` sources record a URL and SHA-256 per platform, plus provenance when the release publishes it.
- `npm:` and `pypi:` record the version and resolve a dependency graph into `locks/`, but the lockfile holds no
  per-platform checksum (`none`). Prefer a release-artifact source when one exists. Locking a `pypi:` tool needs a recent
  uv on PATH; without it mise skips the graph and the check fails.
- A registry short name can resolve to an unrelated tool through a disabled backend (`ant` is Apache Ant through vfox,
  not the Anthropic CLI). Use the full `github:owner/repo` id when the short name is ambiguous.

## Settings for a machine

```toml
[settings]
lockfile = true
lockfile_platforms = ["macos-arm64", "linux-x64", "linux-arm64"]
minimum_release_age = "7d"          # mise's default is 24h
disable_backends = ["asdf", "vfox"]
paranoid = ["plugins", "provenance"]
locked_require_checksum = true

[settings.github]
credential_command = '"$(mise which gh)" auth token --hostname "$MISE_CREDENTIAL_HOST"'
```

- `paranoid = ["provenance"]` turns on `locked_verify_provenance`, so installs re-check attestations and spend GitHub
  API calls. Leave out the `config` category on a machine whose setup trusts configs by name: it requires approval tied
  to each file's contents and turns off scripted trust.
- `github.gh_cli_tokens` (on by default) reads only gh's `hosts.yml`. `gh auth login` on macOS keeps the token in the
  Keychain, so `mise token github` prints `(none)` while `gh auth status` succeeds. `credential_command` is global-only,
  which is why it belongs here and not in a project config. It runs with mise's shims removed from `PATH`, so a bare
  `gh` installed by mise is not found and mise falls back to anonymous requests without an error; `mise which gh`
  resolves the real binary, and `mise token github` names the source in use. On a fresh machine gh is not installed
  yet, so install it first and export `GITHUB_TOKEN="$(mise exec gh -- gh auth token)"` for the first install.
- The mise binary itself comes from the bootstrap script, pinned by version and SHA-256 per platform. Hold that pin to
  the same release age as the tools, and install it in any CI job that validates a pin bump.
