---
name: cloudflare-workers-deploy
description: Set up a new app's first Cloudflare Worker deployment. Use when choosing a local build, preview and release path for a new project.
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "The bootstrap workflow still needs validation across project types and Cloudflare accounts."
---

# Set up a new Worker

Build the smallest path from a local request to a verifiable first release.
By default, finish with a working local build and a release plan. Publishing,
provisioning resources, granting access and changing DNS need explicit scope.

## Find the app

Read the project instructions, package scripts, lockfile and CI workflows.
In a monorepo, follow the build's working directory to the app. Look for
`cloudflare.config.ts`, `wrangler*.toml`, `wrangler*.json*` and framework
plugins there. A missing root config tells you little about a package.

If the app already ships a Worker, use its runbook for deploys, debugging
and upgrades. Preserve existing hosts, routes and release jobs. If this is
a new app in a repo that already ships Workers, start with its nearest
sibling's conventions and give the new Worker its own identity and data.

## Get one request working

1. Follow the framework's supported adapter and the project's package
   manager. For a fresh project without a convention, consult
   [Cloudflare's CLI guidance](https://developers.cloudflare.com/cf/agents/).
   For a Wrangler project, use the package's pinned binary. Avoid a second
   toolchain or a global install just to run a template.
2. Identify the entry point, static assets and one representative request.
   Keep the framework's build output separate from hand-edited source.
   Record the compatibility date and enable only the flags the app needs.
3. Define each target's Worker name, triggers or routes, bindings and secret
   **names**. Use local test data and keep preview storage separate from
   production. Check for remote bindings before making local requests.
   For stateful coordination, read [Durable Objects](references/durable-objects.md).
4. Add package scripts for local development, typechecking where applicable,
   tests and a build that cannot publish. Use the same locked tools in CI.
   Build from a clean install, start the local runtime and exercise the
   representative request plus a failure case. For example, verify that a
   valid key returns its fixture and an unknown key returns 404.

## Prepare the first release

Use [GitHub Actions](references/github-actions.md) when the project uses it.
Use one checked release path per target. Local shortcuts can start that
workflow. Keep authenticated release steps separate from untrusted builds.
Promote the tested artifact when possible. If an environment needs a
different build, record its inputs and test that build before upload. Identify
the intended account, what will become reachable, any billable resources
and how to withdraw the first release before enabling a deploy trigger.

Report the commands run, observed responses, and any unverified target.
After an authorized release, match the deployed revision to the build and
repeat the request on the intended route. For a background Worker, use a
test event and verify its effect instead.

For current API details, consult [Cloudflare's documentation](https://developers.cloudflare.com/)
or the relevant [Cloudflare skill](https://github.com/cloudflare/skills)
if available. Neither account access nor a plugin is needed to read the docs.
