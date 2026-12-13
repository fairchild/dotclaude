# Machine-wide mise config from a dotfiles repo

Read this when a dotfiles or machine-setup repo manages global tools with mise. The project rules in `SKILL.md` still
apply; this covers what differs when the config lives in `~/.config/mise/` instead of a repo root.

## Layout

```text
dotfiles/home/.config/mise/
  conf.d/dotfiles.toml   public toolset and [settings]; linked read-only into ~/.config/mise/conf.d/
  mise.lock              committed lockfile; copied, never linked, into ~/.config/mise/
  locks/                 npm and pypi dependency graphs that mise writes beside the lock; copied with it
~/.config/mise/config.toml   private to the machine; `mise use -g` writes here
```

- mise reads every `conf.d/*.toml` but never writes one, so the public toolset can be a symlink into the repo without
  a later `mise use -g` writing through it into tracked source.
- All global config files share one lockfile, `~/.config/mise/mise.lock`. mise rewrites it, so it is a generated copy:
  replace it while it still matches what the installer last placed (record a hash), and back it up first when
  something else changed it.
- `mise install <tool>` re-resolves and rewrites the whole global lockfile, even for a tool already locked; conda
  dependencies of other tools (ffmpeg's) move to their newest builds. A bare `mise install` leaves it as placed.
  Installers pass `--locked` on every install step, so the lockfile reads back byte-identical to the committed one.
- Generate the committed lock against the repo, not the machine:
  `MISE_CONFIG_DIR=<repo>/home/.config/mise mise lock --global`, run from an empty directory so no project config
  (the dotfiles repo's own `.mise.toml` included) joins the resolution. `--check` is the offline CI form.
- The private `config.toml` never goes in the repo. Machine-only tools belong there.

## Tiers with `lazy`

`lazy = true` keeps a tool pinned and locked but uninstalled: mise places a bootstrap shim for each command and installs
the locked version on first run. A bare `mise install` skips lazy tools; `mise install --include-lazy` installs them
all. Name the commands with `lazy_bins` when they differ from the tool name, and give tools that need another tool
`depends`. This turns "vetted but rarely used" into config instead of a README list.

`os = ["macos", "linux/x64"]` limits a tool to the platforms it ships for. Without it, a platform in
`lockfile_platforms` that the tool has no build for fails `mise lock --check`.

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
