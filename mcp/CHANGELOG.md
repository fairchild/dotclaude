# Changelog

Changes to `skill-server`: the npm package and the hosted service at
`https://skills.cloudcompute.com`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

A change to the package ships with a new version and its section here. When it
merges, CI deploys the tarball to the hosted service and publishes that same
tarball as the `skill-server-v<version>` GitHub release, so the newest
`skill-server-v*` release is what the hosted service runs.

## [Unreleased]

## [0.1.0-rc.11] - 2026-12-30

### Added

- `https://skills-preview.cloudcompute.com`, a second copy of the hosted service
  with its own sign-in and published skills. Each release deploys and checks it
  before production.

### Changed

- The sign-in and review pages name the site they are on.
- The home page opens with a few skills for common jobs, before the whole list.
- A skill marked `metadata.status: superseded` is no longer listed or
  recommended. Its page, files and `read_skill` answer stay.
- Recommendations give "app" little weight, so "fix a bug in my app" no longer
  suggests a skill about GitHub Apps.
- The home page no longer names the skills left out of the hosted library.

## [0.1.0-rc.10] - 2026-12-30

### Changed

- A published skill is visible to its publisher alone until the library's owner
  approves it. Before, everyone signed in could see it at once. Replacing a skill
  takes its approval away. Skills published before this version start unapproved.
- An approved skill no longer carries the "nobody has reviewed it" caution.
  `REVIEWED_META_KEY` marks it for package hosts.

### Added

- `/review` on the hosted service, where the account named by `REVIEWER_SUB` reads
  published skills and approves or withdraws them. It is a page rather than a tool,
  so an agent can't approve what it published.

## [0.1.0-rc.9] - 2026-12-29

### Added

- The library's home page and `/llms.txt` say how to add it to Claude: one line
  that installs the `cloudcompute` plugin. The page also links back to
  cloudcompute.com. A snapshot built for another address leaves both out.

### Changed

- `recommend_skills` asks for a few words about the task instead of a sentence or
  two. It matches words, so a longer description scored the right skill lower and
  could find nothing.

## [0.1.0-rc.8] - 2026-12-27

### Added

- The server tells clients when to use it. `server/discover` carries short
  `instructions`: search with `recommend_skills` before a task, open what fits
  with `read_skill`, and prefer an installed copy. Where publishing is on, they
  also say to ask before following a skill nobody reviewed. Package hosts can
  pass `instructions` to `createSkillsServer` to replace the text, or `""` to
  send none.

## [0.1.0-rc.7] - 2026-12-25

### Changed

- `recommend_skills` reuses each skill's words until its name or description
  changes, so repeated calls answer faster. Its answers are the same.
- An upload refused for want of a sign-in is read without being held in memory.

## [0.1.0-rc.6] - 2026-12-23

### Changed

- Publishing is on at `https://skills.cloudcompute.com`. Anyone with a
  cloudcompute.com account can publish a skill from a connected client, and
  signed-in callers see what others published.

## [0.1.0-rc.5] - 2026-12-23

Agents can ask which skills fit a task, and open one, with ordinary tools.

### Added

- `recommend_skills` takes a description of the work and returns the skills that
  fit, best first, each with a score and, unless turned off, a reason. It
  usually returns none for a task the library doesn't cover. The answer is computed from names and
  descriptions, without a model or a network call.
- `read_skill` returns a skill's `SKILL.md`, or another of its text files, for
  clients that don't read MCP resources.
- Package hosts can pass `rankers` to `createSkillsServer` to judge with an
  embedding or a language model beside, or instead of, the built-in rankers.

### Changed

- The server always declares the `tools` capability and lists these two tools.
  Neither needs a sign-in. A signed-in caller's answers include published
  skills, with their publisher's name.

### Fixed

- Usage metrics record a skill's name only when it is a public skill. A request
  for any other name used to be recorded as typed.

## [0.1.0-rc.4] - 2026-12-23

Signed-in people can publish skills through a connected MCP client, once the
operator turns publishing on.

### Added

- Two tools, `publish_skill` and `unpublish_skill`. A skill is up to 1 MiB, its
  name belongs to whoever publishes it first, and only that person can replace
  or remove it.
- The hosted service can offer them with cloudcompute.com sign-in. Reading stays
  anonymous; a client is asked to sign in only when it publishes. Published
  skills are listed to signed-in callers over MCP, with the publisher's name in
  `_meta["com.cloudcompute.skills/publisher"]`, and never on the website.
- Package hosts can offer the same tools: `createSkillsServer(store, {
  publishing })` takes a `Publisher`, and `serve(request, env, publishing)` a
  sign-in challenge and the signed-in member.

### Changed

- `source.json`'s `identity` also covers the Worker's storage and sign-in files
  and the two dependencies they use.

## [0.1.0-rc.3] - 2026-11-28

The release now names every dependency version that serves.

### Changed

- The tarball carries `npm-shrinkwrap.json`, generated from `bun.lock`. The
  hosted Worker installs exactly that tree with `npm ci`, so it runs the
  versions the tests ran, and `identity` covers it. Changing a dependency
  therefore needs a new version. npm applies a dependency's shrinkwrap only to
  registry installs, so `npm install` of the tarball still resolves the
  declared ranges.
- Until now the Worker resolved dependency ranges fresh on each deploy. On
  2026-11-28 that picked `markdown-it` 15.0.3, `tar` 7.5.24, `yaml` 2.9.1 and
  `zod` 4.6.7, while the tests used 15.0.1, 7.5.22, 2.9.0 and 4.5.4. rc.3
  serves the tested versions.
- The hosted `version.json` gains `identity`. The deploy checks that the live
  value matches the run's `source.json`, so a match with a release's
  `source.json` means the live server is that release.

## [0.1.0-rc.2] - 2026-11-26

The server now implements MCP protocol revision 2026-07-28 and nothing
earlier.

### Changed

- **Breaking:** both bindings serve only protocol revision 2026-07-28. A
  2025-era request (`initialize`, or any request whose `params._meta` lacks
  `io.modelcontextprotocol/protocolVersion`) gets `400` with `-32022` and
  `error.data.supported: ["2026-07-28"]`. Over stdio, a 2025-era opening
  message is refused the same way. Clients on the TypeScript SDK v2 connect
  with `versionNegotiation: { mode: "auto" }` or
  `{ mode: { pin: "2026-07-28" } }`.
- The base protocol layer moved to the split SDK v2 packages
  (`@modelcontextprotocol/server` and `client`, pinned at 2.4.0). The
  Skills handlers, store boundary and HTTP gates are still this package's own.
- HTTP requests must carry the `MCP-Protocol-Version` and `Mcp-Method` headers,
  plus `Mcp-Name` on `resources/read`. A missing or mismatched header gets `400`
  with `-32020`, and an unknown method gets `404` with `-32601`.
- In `resources/list`, a skill's `SKILL.md` is named after the skill.
- The package description and site copy no longer call the extension
  experimental. `index.json` points at the beta specification.
- Releases follow deploys. CI publishes the tarball it deployed as the
  version's GitHub release, and fails a change to the package or the Worker
  adapter that keeps a released version. `source.json` gains `identity`, a hash
  of every packed file plus the Worker adapter and config. The release notes
  carry the version's changelog section.

### Added

- `server/discover` reports the supported revision, the capabilities with the
  Skills extension, and the server's identity.
- Every cacheable result carries `resultType: "complete"`, `ttlMs` and
  `cacheScope` (SEP-2549): `300000`/`public` from a hosted snapshot and
  `0`/`private` from stdio. `skills/get`, the refresh path, is always
  `0`/`private`.
- Each skill entry's `_meta["com.cloudcompute.skills/portability"]` says where
  the skill can run: `portable`, or `machine-bound` for a skill that needs a
  local machine.
- An unknown resource's `-32602` error carries the requested URI in
  `error.data.uri`.
- Conformance tests validate results against the ext-skills beta JSON Schema
  (vendored at ext-skills `c0705f9`).
- This changelog, served by every snapshot at `/changelog.md` and linked from
  `index.json` and `llms.txt`.

### Removed

- The 2025-era protocol: `initialize`, sessions without an envelope, and the
  one-message-per-POST transport that answered them.
- The `@modelcontextprotocol/sdk` v1 dependency.
- The keyboard shortcut line on skill and file pages. The catalog's line under
  the filter is down to Tab, Enter and Esc.
- The "dotclaude / skill library" row at the top of every page. The catalog's
  "For agents" link duplicated its Markdown catalog link; skill and file pages
  keep their way back.

### Deployed after 0.1.0-rc.1, first packaged here

The service deployed these from `main` before releases followed deploys:

- Skill-authored files are served sandboxed, and pages refuse framing.
- The site leads with what a visitor gets and links each build to its source.
  It self-hosts its fonts and has keyboard navigation through the library.
- `robots.txt` with content signals, a sitemap, and PostHog events that record
  no person.
- Installs land where Claude Code loads skills, and there is a shell install
  command.

## [0.1.0-rc.1] - 2026-09-05

This entry was written after the fact from the history up to the tag. It is the
first release candidate. It served MCP protocol revisions up to 2025-11-25.

### Added

- A Skills over MCP (SEP-2640) server: `skills/list`, `skills/get` and
  `resources/directory/read`, plus `resources/list` and `resources/read` over
  `skill://` URIs. Each entry is a complete manifest of verbatim frontmatter,
  plus a SHA-256 digest and size for every file.
- Bindings: stdio over a live skills directory, and stateless Streamable HTTP
  over a build-time snapshot. The HTTP binding runs as a Cloudflare Worker or
  through `skill-server serve`.
- A portability split. Skills marked `metadata.portability: machine-bound` stay
  off the hosted tier.
- The hosted service at `skills.cloudcompute.com`: skill pages, raw and text
  files, per-skill archives with a pinned manifest, `llms.txt`, a JSON homepage
  and per-request usage metrics.
- Host-side materialization that verifies every digest before it writes
  anything.
- A Node CLI and importable modules, built and released through GitHub with
  attested artifacts.

[Unreleased]: https://github.com/fairchild/dotclaude/compare/skill-server-v0.1.0-rc.11...HEAD
[0.1.0-rc.11]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.11
[0.1.0-rc.10]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.10
[0.1.0-rc.9]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.9
[0.1.0-rc.8]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.8
[0.1.0-rc.7]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.7
[0.1.0-rc.6]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.6
[0.1.0-rc.5]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.5
[0.1.0-rc.4]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.4
[0.1.0-rc.3]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.3
[0.1.0-rc.2]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.2
[0.1.0-rc.1]: https://github.com/fairchild/dotclaude/releases/tag/skill-server-v0.1.0-rc.1
