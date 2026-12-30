# skill-server

skill-server is an independent implementation of the
[Skills over MCP extension](https://github.com/modelcontextprotocol/ext-skills),
which lets an MCP (Model Context Protocol) server offer agent skills to hosts.
A skill — a directory with a `SKILL.md`, per the
[Agent Skills spec](https://agentskills.io/specification) — is exposed as one
resource per file under `skill://<name>/<path>`, listed with a manifest of every
file's SHA-256 digest and size. skill-server serves a skills directory over stdio,
or builds it into a static snapshot that it serves over stateless HTTP.

GitHub candidates contain a Node CLI, importable modules, and snapshot templates.
This is not an official MCP specification implementation endorsement. The source
checkout also includes the Cloudflare adapter for skills.cloudcompute.com.

## Connect

The hosted binding is live at `https://skills.cloudcompute.com/mcp`
(portable tier, public). It is a Cloudflare Worker serving a build-time snapshot
of the portable tier over stateless Streamable HTTP. Both bindings speak MCP
protocol revision 2026-07-28 only (see [Protocol revision](#protocol-revision)).
Claude Code or any MCP host on that revision connects to either the hosted
binding or the local stdio binding:

```json
{
  "mcpServers": {
    "dotclaude-skills-local": { "command": "bun", "args": ["<repo>/mcp/stdio.ts"] },
    "dotclaude-skills": {
      "type": "http",
      "url": "https://skills.cloudcompute.com/mcp",
      "headers": { "x-skills-client": "<your-label>" }
    }
  }
}
```

`x-skills-client` is optional; it labels your traffic in the usage metrics.

The root of that domain is a landing page built from the snapshot
(`worker/index.html` + build.ts). The homepage links to canonical skill
directories at `/skills/<name>/`, with file lists and a short copyable install
prompt. A filter above the list narrows it as you type — Tab reaches the best
match, Enter opens it, and Enter again copies that skill's install prompt; the
field hides itself when scripting is unavailable, leaving the plain list.
`/llms.txt` supplies the Markdown catalog; Markdown directory pages retain
navigation and install information. Raw files remain under
`/skills/<name>/<path>`.

The default prompt pins a complete archive and its manifest by the archive
SHA-256. A separate full inline prompt carries SKILL.md for offline use. Both
prompts name `~/.claude/skills/<name>` for Claude Code and `~/.agents/skills/<name>`
for Codex and other agents that follow that convention. Skill pages and Markdown
directories also carry a shell command that downloads the pinned archive, checks
its SHA-256, refuses to replace an existing install, and extracts into
`~/.claude/skills`. Archives preserve paths, bytes, and file permissions;
historical package retention is not provided.

For HTTP download routes, supported formats, and `Accept` negotiation, see
[Skill HTTP downloads](worker/HTTP.md).

## Finding a skill

Two tools, open to anyone, put the library within reach of clients that show
their model tools but not skills or resources.

`recommend_skills` takes a `task`, a few words about the work, and
returns up to `limit` skills (5 by default), best first:

```json
{ "skills": [{
  "name": "pr-closeout",
  "score": 0.75,
  "reason": "Matches “pull”, “request”, “ready” and “merge”.",
  "description": "…",
  "uri": "skill://pr-closeout/SKILL.md"
}] }
```

A `score` runs from 0 to 1 and compares the skills in one answer; it isn't a
probability. Weak matches are dropped, so a task the library doesn't cover usually gets an
empty list, and sometimes one low-scoring skill that shares a word.
Set `reasons` to `false` to leave the reasons out. The task's text isn't logged
or kept.

`read_skill` returns a skill's `SKILL.md` and names its other files, which it
reads when given a `path`. It returns text files up to 256 KiB.

### When clients search

The server sends its own `instructions`, which tell a client's model to search
before a task and to prefer a skill that is already installed. Where publishing
is on, they also say to ask before following a skill nobody reviewed. Clients
decide whether to show them, and may cut long ones. Pass `instructions` to
replace all of that text, or `""` to send none:

```ts
createSkillsServer(store, { instructions: "Search here before writing a runbook." });
```

### How skills are ranked

[`core/recommend.ts`](core/recommend.ts) runs a list of rankers and combines
their scores as independent evidence. Each ranker has a `trust` from 0 to 1 that
caps what it can add. Two run today, both deterministic: one weighs the words a
task shares with a skill's name and description by how rare they are, and one,
at half trust, does the same through a short list of related words. Verbs that
fit any task, such as "make" and "check", count half. Both read English.

An embedding or a language model joins as another `Ranker`. One that
throws, answers in the wrong shape or takes over 3 seconds is skipped, and the
others still answer. Synchronous work can't be cut short, so slow rankers must be
async.

```ts
createSkillsServer(store, { rankers: [...deterministicRankers, embeddings] });
```

`conformance/recommend-cases.ts` holds tasks and the skills that should come
back. `bun test conformance/recommend.test.ts` measures against them, which is
how to tell whether a new ranker helps. When a real task gets a poor answer, add
it there.

## Publishing

Someone connected to the hosted server can publish a skill by asking their
agent to. The server offers two more tools:

- `publish_skill` takes every file in the skill. The `name` in SKILL.md's
  frontmatter becomes the skill's name, which belongs to whoever publishes it
  first. Updating a skill needs `replace: true`, and replaces all of its files.
- `unpublish_skill` removes a skill you published, permanently.

Reading stays anonymous. The first call to either tool answers `401`, which a
client such as Claude turns into a cloudcompute.com sign-in, and then retries.
From then on that client also lists that person's own skills, and the ones the
library's owner has approved. Those are served over MCP to signed-in callers
only, and never on the website, in `manifest.json` or as downloads. Each names
its publisher in `_meta["com.cloudcompute.skills/publisher"]`, and says in
`_meta["com.cloudcompute.skills/reviewed"]` whether it was approved.

### Reviewing what people publish

A skill is instructions that other people's agents follow, so publishing one
shares it with nobody. Only its publisher can see it until the owner approves it
at `https://skills.cloudcompute.com/review`. An approval covers the version that
was on screen. Replacing the skill makes it private again.

The page shows every file as text and writes out invisible characters, which could
otherwise carry instructions a reader doesn't see. It is a page rather than a tool
so that an agent talked into publishing something can't approve it too.

The reviewer is one account, named by the Worker secret `REVIEWER_SUB`. Without it
nothing published is shared. To set it, open `/review` and sign in, copy the
account ID it shows, and paste it when this asks:

```sh
cd mcp && ./node_modules/.bin/wrangler secret put REVIEWER_SUB -c worker/wrangler.toml --env ''
```

Preview has a reviewer of its own. Take the ID from
`https://skills-preview.cloudcompute.com/review` and use `--env preview`; an account
has a different ID there.

A skill can have 100 files and 1 MiB in total, and a person 100 skills. Every
signed-in listing carries each skill's frontmatter and file paths, so those have
limits of their own, per skill, per person and overall. Hidden
files, unsafe paths, machine-bound skills and names the reviewed library already
uses are refused.

### Preview

`https://skills-preview.cloudcompute.com` is the same code and library with its own
sign-in at auth-preview.cloudcompute.com, its own published skills and its own usage
dataset, `skills_mcp_usage_preview`. CI deploys each release there first, and
production waits until preview answers its checks. Its settings are under `[env.preview]` in `worker/wrangler.toml`.
Its library pages still give the production address, since both serve the same build.
To connect to it, use `https://skills-preview.cloudcompute.com/mcp`.

### Turning it on

It is on at `skills.cloudcompute.com`. A fork, or a server without these two
values, is read-only, with no publishing tools and no sign-in.

1. Register an OAuth client at auth.cloudcompute.com: public, using PKCE, with
   the callback `https://skills.cloudcompute.com/oauth/callback` and no API
   resources. It needs only the `openid` and `profile` scopes, and has no secret.

2. Create the store for sign-in grants, which prints its ID:

   ```sh
   cd mcp && ./node_modules/.bin/wrangler kv namespace create skills-oauth
   ```

3. In `worker/wrangler.toml`, set `AUTH_CLIENT_ID` and add the namespace, then
   raise the package version and merge:

   ```toml
   [[kv_namespaces]]
   binding = "OAUTH_KV"
   id = "<namespace id>"
   ```

To turn it off again, empty `AUTH_CLIENT_ID`; published skills are kept. To
stop sharing someone's skill, withdraw it at `/review`. To delete it, delete
its rows from the `skills`, `approvals` and `files`
tables of the `Shelf` Durable Object in Cloudflare's Data Studio. A sign-in lasts
30 days, so closing a cloudcompute.com account ends its publishing within that
time, not at once.

How the pieces fit: `core/publish.ts` checks what was submitted,
`worker/shelf.ts` keeps it, and `worker/signin.ts` is the OAuth server that
clients talk to, which sends people to auth.cloudcompute.com to sign in.

## Install a GitHub candidate

Download the `.tgz` from a published `skill-server-v<VERSION>` GitHub prerelease,
then install it in a fresh project directory. Installing into an empty directory
also creates `package.json` and `package-lock.json` there, since `npm install`
scaffolds a project when none exists yet. `stdio` and `build` serve a skills
directory, so create `./my-skills/<name>/SKILL.md` first, with frontmatter
`name` matching the directory name and a `description` set, per the
[Agent Skills spec](https://agentskills.io/specification). The smallest
valid `./my-skills/hello/SKILL.md`:

```markdown
---
name: hello
description: Reply with a one-line greeting; a smoke test for skill-server.
---

When asked to say hello, answer with a single friendly sentence.
```

Then, in the project directory:

```sh
npm install ./skill-server-<version>.tgz
npx --no-install skill-server --help
npx --no-install skill-server stdio --root ./my-skills
npx --no-install skill-server build --root ./my-skills --out ./snapshot --base-url http://127.0.0.1:3000
npx --no-install skill-server serve --snapshot ./snapshot --port 3000
```

`<version>` is the release you downloaded. Requires Node 22.14+; CI checks Node
22.14.0 and current Node 22/24. PRs qualify Linux/macOS; main and releases also
qualify Windows. Dependencies download from npm within the declared ranges (the
hosted service runs the versions in the packaged `npm-shrinkwrap.json`), but this
package is distributed through GitHub only. No Bun, TypeScript
compiler, system tar, or consumer installation script is required. `stdio` and
`build` require `--root`; `serve` requires `--snapshot` and defaults to
`127.0.0.1:3000`, overridable with `--host`/`--port`. HTTP listens on loopback
by default; authentication and reverse proxy configuration are the operator's
responsibility for external exposure. On startup, `serve` writes one JSON line
to stderr — `Listening on {"address":"127.0.0.1","family":"IPv4","port":3000}`
— and stdout stays empty, which a wrapper can use as the readiness signal.
`build`'s output `index.json` carries a `specification` field pointing at the
[ext-skills repository](https://github.com/modelcontextprotocol/ext-skills), the
MCP wire protocol for this extension — a different document from the Agent
Skills spec linked above, which is the skill-directory format.

Imports do not scan a directory, listen on a port, or send telemetry:

```js
import { createSkillsServer } from 'skill-server';
import { FsStore } from 'skill-server/fs';
import { buildSnapshot, handleRequest } from 'skill-server/http';
```

`createSkillsServer(store)` returns an MCP SDK server for a transport supplied by
the caller. `buildSnapshot({root, out, baseUrl})` creates a portable snapshot.
`handleRequest(request, {ASSETS})` accepts a Fetch-compatible asset provider for
the stateless HTTP binding. The hosting adapter alone supplies usage telemetry.

Build output must be a fresh directory or a previously managed snapshot.

Symlink policy, as implemented: a top-level skill directory may itself be a
symlink — it is resolved to its real path at scan time and served normally
from there (`core/manifest.ts` `scanSkill`, via `realpathSync`). A symlink
found anywhere nested inside a skill's directory tree is rejected outright
during the scan walk, so the walk never follows one and a symlink loop cannot
be traversed through it (`core/manifest.ts` `walkFiles`); directory recursion
is additionally capped at depth 64 and 1,024 entries as a backstop against
pathological trees. A file that is swapped for a symlink after scanning fails
closed on the next read: reads reject a symlinked path segment and also open
the file with `O_NOFOLLOW` (`core/files.ts` `checkedPath`, `readSkillFile`).
Build output is checked against the resolved, real path of every skill root —
not just its symlinked entry point — so output cannot overlap a linked root
either (`worker/snapshot.ts` `buildSnapshot`).

Imports and scans never execute skill scripts. Archives preserve file modes
with fixed timestamps and sorted members. Operators must retain old snapshots
themselves if historical digest URLs need to remain available.

The GitHub release includes a SHA-256 checksum, source record and build
attestation. Verify a downloaded artifact with:

```sh
gh attestation verify skill-server-<version>.tgz --repo fairchild/dotclaude
```

## CLI contract

`skill-server` has three commands. `--help` and `--version` print and exit 0
without touching the filesystem; a missing required flag exits 1 naming it.

- `stdio --root <dir> [--strict]` — serve `<dir>` over stdio.
- `build --root <dir> --out <output> --base-url <origin> [--strict]` — write
  a portable snapshot.
- `serve --snapshot <output> [--host 127.0.0.1] [--port 3000]` — serve a
  built snapshot over HTTP.

Scanning a directory under `--root` never executes a skill's scripts: only
`SKILL.md` is parsed and files are read to compute digests.

A non-hidden directory under `--root` that is not a valid skill — no
readable `SKILL.md`, no YAML frontmatter, a missing `name`/`description`, a
frontmatter `name` that does not match the directory name, an unsafe
directory name, or a skill that exceeds the SEP's per-skill limits — prints
one diagnostic line to stderr:

```
[skills] skipped <dir>: <reason>
```

Hidden (dot-prefixed) directories and the fixed exclusion set
(`node_modules`, `__pycache__`, `.git`, `.venv`) are never scanned and never
produce a diagnostic; they are not candidate skills at all.

Without `--strict`, a diagnostic is informational: `stdio` still serves
every valid skill it found, and `build` still writes the snapshot; both
exit 0. With `--strict`, any diagnostic is fatal: `stdio` exits 1 before
opening its transport, and `build` exits 1 before writing anything to
`--out` (no output directory is created). Diagnostics are printed to
stderr the same way either way.

## Run

From a source checkout, the Bun entry points serve without a package build:

```bash
bun stdio.ts                  # serve ~/.claude/skills
bun stdio.ts --root ../skills # serve the repo corpus
bun run test                  # conformance + corpus + worker integration
```

`stdio.ts` serves the live skills directory (default `~/.claude/skills`) —
first-party, local, and ecosystem skills alike; `--portable-only` narrows to the
portable tier.

For a local source snapshot without deployment, run `bun worker/build.ts`.
To see the full site output on a small corpus, build the conformance fixtures:
`bun worker/build.ts --root conformance/fixtures --out /tmp/skills-demo`.
The build skips `bad-name` with a diagnostic and excludes the machine-bound
`bound-skill`, so the snapshot holds the two portable fixtures.

## Serving tiers

`scripts/portability.py` (repo root) gates what may be served where:
portable skills (the default tier, verified by lint) are meaningful on any
machine with their stated prerequisites; skills declaring
`metadata.portability: machine-bound` are served only by this local binding.
See `docs/skill-portability.md`.

Every skill entry states its tier in `_meta`, so a host can tell what runs
anywhere, a cloud sandbox included, from what assumes the author's machine:

```json
{ "uri": "skill://claude-as/SKILL.md", "_meta": { "com.cloudcompute.skills/portability": "machine-bound" }, … }
```

The value is `portable` or `machine-bound`, this server's statement derived
from frontmatter `metadata.portability`. The key carries this project's own
prefix; `io.modelcontextprotocol.skills/` is reserved for keys the extension
defines. The hosted binding lists only `portable` entries; stdio lists both
unless started with `--portable-only`.

## Developing in this repository

Source development uses Bun 1.4 or newer; archive creation uses the installed
`tar` package, not a system executable.

```sh
cd mcp
bun install --frozen-lockfile
bun run typecheck
bun test conformance
bun run build:package
PACKAGE_OUTPUT_DIR=out bun run test:package
node scripts/prepare-worker.mjs out/*.tgz
node scripts/check-worker.mjs
```

The last two commands install the package into an isolated Worker consumer,
bundle the deployment adapter, and verify the real local Cloudflare runtime.
They replace source-only verification as the hosted release acceptance check.

Run `bun run typecheck`, `bun run build`, and `bun run test` to verify source
changes, `bun run test` in `mcp/e2e` for the browser flow, and the package
verification commands above before deployment. `mcp/e2e/` records the
homepage filter flow in Chromium against a real Worker.

Production deploys automatically from main through CI, using the package-backed
Worker artifact that passed verification. For recovery, manually run CI on main;
see [GitHub Actions and releases](../docs/github-actions.md#recovery).

## Protocol and source layout

Reference server for the MCP Skills Extension
([SEP-2640](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2640),
extension id `io.modelcontextprotocol/skills`), serving this repo's skills as
the corpus. Built on the TypeScript SDK v2 (`@modelcontextprotocol/server`
2.4.0): the extension's three methods are custom request handlers on the
SDK's `Server`, and everything else rides the base Resources primitive.

**Upstream pin** (recheck and bump at each release candidate): checked
against the extension specification
[`specification/beta/skills.mdx`](https://github.com/modelcontextprotocol/ext-skills/blob/c0705f9071caa539eeb2c9f5f2f77ac16b048ca6/specification/beta/skills.mdx)
at ext-skills commit
[`c0705f9`](https://github.com/modelcontextprotocol/ext-skills/commit/c0705f9071caa539eeb2c9f5f2f77ac16b048ca6)
(the repository carries no tags or releases), with its JSON Schema vendored in
[`conformance/schema/`](conformance/schema/), and
[SEP-2640](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2640)
as merged Final at
[`1eb5bbe`](https://github.com/modelcontextprotocol/modelcontextprotocol/commit/1eb5bbe8).
Skills served here are Agent Skills directories; any frontmatter field the
author wrote passes through `frontmatter` unchanged.

`skills/get` also answers for a skill that never appears in a listing, and it
is the refresh path after a digest mismatch. Reading a file is plain
`resources/read`; reading a `SKILL.md` does not activate anything — activation,
approval, and origin-tagging are host concerns, and the SEP's security section
makes them explicit.

See the [architecture walkthrough](../docs/skill-server-architecture.md) for
how the store boundary, transports, and build pipeline fit together, and
[SECURITY.md](../SECURITY.md) to report a vulnerability.

### Protocol revision

The server implements MCP revision 2026-07-28 and nothing earlier. There is no
`initialize` and no session: `server/discover` reports the supported revision
and capabilities, and every request carries its own `params._meta` envelope
(`io.modelcontextprotocol/protocolVersion`, `clientInfo`,
`clientCapabilities`).

Over HTTP, the server's own gates run first: an `Origin` outside the
allow-list is `403`, a non-POST is `405`, a body over 64 KiB is `413`, a
non-JSON `Content-Type` is `415`, and an `Accept` without `application/json`
is `406`. The `415`, `406` and parse-error replies echo the request's JSON-RPC
`id` when it is a number or a string of at most 200 characters; the others
answer before the body is read. The SDK's `createMcpHandler` answers the rest. It requires the
`MCP-Protocol-Version` and `Mcp-Method` headers to match the body (plus
`Mcp-Name` on `resources/read`): a missing or mismatched header is `400`
with `-32020`, a malformed envelope `400` with `-32602`, and an unknown
method `404` with `-32601`. Every result carries `resultType: "complete"`,
the server's identity in `_meta["io.modelcontextprotocol/serverInfo"]`, and
the cache fields below.

A 2025-era request (`initialize`, or any request without the envelope claim)
gets `400` with `-32022` and `error.data.supported: ["2026-07-28"]`, so a
client learns which revision to speak. Over stdio, `serveStdio` refuses a
2025-era opening message the same way. Clients built on the TypeScript SDK v2
reach the server with `versionNegotiation: { mode: "auto" }` or
`{ mode: { pin: "2026-07-28" } }`; the SDK's default `legacy` mode cannot.
[CHANGELOG.md](CHANGELOG.md) records when the 2025 era was removed.

Cache fields (`ttlMs`, `cacheScope`, SEP-2549) on every cacheable result:

| Binding | `ttlMs` | `cacheScope` | Why |
| --- | --- | --- | --- |
| Hosted snapshot (Worker, `cli.ts serve`) | `300000` | `public` | A snapshot is immutable per deployment and the same for every client |
| Hosted, signed-in caller | `0` | `private` | The list includes what members published |
| stdio (live directory) | `0` | `private` | Files can change between calls |

`skills/get` always answers `0`/`private` on both bindings: it is the refresh
path after a digest mismatch, so a cached answer would defeat it. `public`
assumes the deployment serves every client the same skills; an operator who
puts per-user authentication in front of it should not use the hosted snapshot
binding as is.

### Supported methods and limitations

| Method | Capability flag | Transports | Pagination | Per-skill limits | Notes |
| --- | --- | --- | --- | --- | --- |
| `skills/list` | `io.modelcontextprotocol/skills` (required) | stdio, stateless HTTP | Cursor (base64url index), 50/page; an entry is never split across a page | 512 resources, 16 MiB total | `resultType: "complete"`; cache fields; portability in each entry's `_meta` |
| `skills/get` | `io.modelcontextprotocol/skills` (required) | stdio, stateless HTTP | None | Same | stdio rescans the one skill on every call; the HTTP snapshot's refresh is identity (a deploy is the refresh point); `-32602` for an unknown URI; cache fields |
| `resources/directory/read` | `directoryRead: true` (optional) | stdio, stateless HTTP | Cursor, 200 children/page | Manifest-derived only, no live `readdir` | `-32602` for an unknown or non-directory URI; cache fields |
| `resources/list` | base `resources` capability | stdio, stateless HTTP | Cursor, 200 entries/page | Same per-skill limits | Flattened across every served skill; a `SKILL.md` is named for its skill |
| `resources/read` | base `resources` capability | stdio, stateless HTTP | None | 16 MiB per skill (scan time) | Text/blob split by extension; `-32602` for an unknown resource (requested URI in `error.data.uri`) or a directory read attempted here |
| `tools/list`, `tools/call` | `tools` | stdio, stateless HTTP | None | 256 KiB per file read | `recommend_skills` and `read_skill` |
| the same, where [publishing](#publishing) is on | `tools` | stateless HTTP | None | 100 files, 1 MiB total | `publish_skill` and `unpublish_skill`; `401` without a sign-in |
| `server/discover` | none | stdio, stateless HTTP | None | None | Answered by the SDK from the declared capabilities, with the server's [`instructions`](#when-clients-search) |

Every method over the stateless HTTP binding shares one 64 KiB cap on the
streamed POST body, or 3 MiB for a signed-in caller; oversized requests receive 413 before dispatch.

Not implemented: `subscriptions/listen` and resource change notifications
(the server declares a bare `resources: {}` capability; a deploy or restart
is the change point), `resources/templates/list`, `resources: "dynamic"`
skills (the wire type is defined but no store here produces one), nested
skills as separate `skills/list` entries (a nested `SKILL.md` is served as an
ordinary supporting file of its enclosing skill), `_meta` on individual
skill resources, and any URI scheme other than `skill://`. The stateless HTTP
binding also has no SSE stream and no sessions, and only
[publishing](#publishing) is authenticated: a non-`POST` request to `/mcp` gets a plain `405` with `Allow: POST`.

**Upstream conformance.** The
[MCP conformance suite](https://github.com/modelcontextprotocol/conformance)
(checked at `96a6f947`, before the server had tools) runs against `cli.ts serve` with
`--spec-version 2026-07-28`; the Skills scenarios are opt-in and need
`--force`. `sep-2640-skills-enumeration`, `-manifest` and `-directory` pass
with no warnings, as do `sep-2164-resource-not-found`, `resources-list` and
`dns-rebinding-protection`. The checks that fail in `server-stateless`,
`caching`, `resources-read-text` and `http-header-validation` call the
suite's fixture tools and resources (`test_*` tools, `test://` resources,
`tools/list`, `prompts/list`, `resources/templates/list`), which a
resources-only skills server does not serve.

**MCPJam.** Against the same local snapshot, the
[MCPJam CLI](https://www.npmjs.com/package/@mcpjam/cli) 6.4.4 connects over
2026-07-28 and `skills get` fetches all 46 skills. Two of its checks still
send 2025-era requests and get `-32022`. The first is the `initialize` probe in
`server doctor`, so the report reads `partial` even though its connection step
succeeds. The second is the `skills/list` call in the OpenAI readiness profile
(`readiness check openai --submission-mode mcp-imported-skills`), so that
profile reports the listing as unanswered. Before the 2025 era was removed,
the profile accepted the listing. Its only other findings were the importer's
caps: at most 5 skills, and at most 10 supporting files per skill.

### Source layout

- `core/manifest.ts` — scan a skills directory into entries: frontmatter
  (name must equal the directory name), SHA-256 digests, SEP limits;
  malformed or oversize skills become diagnostics, not malformed entries.
- `core/server.ts` — the SDK server: the three methods plus
  `resources/list`/`resources/read`, pagination, `-32602` semantics, and the
  2026-07-28 cache fields.
- `worker/handler.ts` — the HTTP binding: the server's own gates, then the
  SDK's `createMcpHandler`, which serves 2026-07-28 and refuses anything older.
- `stdio.ts` — local binding over the live skills directory; see [Run](#run).
- `conformance/` — the suite doubles as an executable reading of the SEP:
  entry completeness, digest/frontmatter identity, pagination atomicity,
  directory semantics, error codes, end-to-end stdio, the 2026-07-28 wire
  and the refusal of 2025-era clients (`protocol.test.ts`), and the beta
  JSON Schema (`schema.test.ts`).

## Usage metrics

Every request the worker serves writes one datapoint to the
`skills_mcp_usage` Analytics Engine dataset: method, skill, outcome,
client label, user agent, country, colo, latency, and response bytes — no
raw IPs. `bun metrics.ts` renders a summary (needs
`CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` with Account
Analytics read; the script header has details). Worker-level request and
error metrics also appear in the Cloudflare dashboard under the
`dotclaude-skills` worker, and `./node_modules/.bin/wrangler tail -c worker/wrangler.toml --env ''`
streams live invocations.

## Verified materialization example

From `mcp/`, fetch a local server's manifest-listed files into a new directory:

```sh
bun materialize.ts --root ./conformance/fixtures --out ./reviewed-skills
```

The output must not exist. Its parent must already exist, contain no symlink
ancestors, and be owned by the operator with no concurrent writers. On macOS,
use a physical path such as `/private/tmp` rather than the `/tmp` symlink.
Replacement and merging are deliberately unsupported. A failed read or verification
removes the staging directory and leaves the requested output absent.

The example validates skill namespaces and portable relative paths before fetching.
It rejects traversal, encoded paths, duplicate or colliding files, Windows device
names, dynamic manifests, and manifests missing `SKILL.md`. It checks response URIs,
byte lengths, and SHA-256 digests before writing each file into private staging.
Only the complete batch becomes the output directory. Files have mode `0600` and
directories `0700`; reviewing and enabling executable scripts is a separate action.

Limits are 256 catalog pages, 256 skills total, the per-skill limits in the
[supported-methods table](#supported-methods-and-limitations) above (512
files, 16 MiB), and 256 MiB per selected batch. These checks bound accepted
content, not the SDK's allocation of an incoming stdio message. The example
starts a local server and is not a general-purpose transport for hostile
remote servers.

Digest verification proves that bytes match a manifest, not that either is safe.
Inspect files for prompt injection, credential access, telemetry, unexpected
outbound data, and destructive commands before allowing an agent to use them.
Scanning, downloading, and writing files never executes their scripts.
