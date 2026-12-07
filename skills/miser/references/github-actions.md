# GitHub Actions job for a mise project

Read this when adding or changing a workflow that installs mise. It puts the CI rules from `SKILL.md` into one job.
Replace each `<sha>` with the commit of the release you pin, and `<mise-version>` with the mise release the team runs.

```yaml
permissions: {}

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      MISE_LOCKED: "1" # every install honors mise.lock, including tools `mise run` installs later
    steps:
      - uses: actions/checkout@<sha> # vN
        with:
          persist-credentials: false

      # One cache path on every OS: mise's default cache dir differs between Linux and macOS.
      - name: Point mise at a fixed cache dir
        run: echo "MISE_CACHE_DIR=$HOME/.cache/mise" >> "$GITHUB_ENV"

      # Cache downloads, not installed tools. A locked install re-checks a cached download against
      # the lockfile checksum; it does not re-check a tool that is already installed.
      - name: Cache mise downloads
        uses: actions/cache@<sha> # vN
        with:
          path: ~/.cache/mise/downloads-cas
          key: mise-${{ runner.os }}-${{ hashFiles('**/mise.lock') }}
          restore-keys: mise-${{ runner.os }}-

      - uses: jdx/mise-action@<sha> # vN
        with:
          version: <mise-version>
          install: true
          cache: false
        env:
          GITHUB_TOKEN: ${{ github.token }}

      - run: mise lock --check
      - run: mise run ci
```

Notes:

- Unpinned, `jdx/mise-action` installs the newest mise, which drifts from what `min_version` and the lockfile were
  tested with. Pin the action by SHA and mise through `version:`.
- `permissions: {}` at the top and the minimum per job; `persist-credentials: false` unless a later step pushes.
- `downloads-cas` is the download store in current mise releases. If a release moves it, `ls "$MISE_CACHE_DIR"` on a
  runner shows the new name; a wrong path costs only cache hits.
- A task gated with `confirm` needs `mise --yes run <task>` here, or the prompt fails the step.
- A task that installs a tool lazily needs a token in its own step's `env`, since the action keeps `GITHUB_TOKEN` to its
  own step.
- Pass event values such as branch names to scripts through `env:`, never as `${{ … }}` inside `run:`, where shell
  metacharacters in the value would run.
- On a `paths:` filter, list every mise config and `mise.lock` beside the source paths.
