# First release with GitHub Actions

Choose the project's existing release mechanism first. For a new pipeline,
start with PR checks and a manual release from a protected branch. Enable
automatic publication only when requested.

## Pull requests

Run the locked install, tests, build and local smoke check with read-only
repository permissions and no deploy credentials. Set the app's working
directory explicitly. With Wrangler, a package script can run
the pinned `./node_modules/.bin/wrangler deploy --dry-run --outdir dist-worker`
after building assets.
Verify the bundle contains the intended entry point and assets.

A hosted preview runs code supplied by the PR. If previews are needed, use
an isolated target with disposable data. A trusted workflow should verify
the source run, head SHA and artifact contents, then upload the prebuilt
bundle using trusted config and tooling. Never check out or execute PR
scripts with deployment credentials. Keep secrets and privileged service
bindings out of the preview Worker itself. If the build cannot be separated
from deployment, keep PR checks local until it can.

## Release

- Restrict the deployment environment to trusted refs. Pin actions to
  reviewed commit SHAs and grant only the permissions each job uses.
- Bind the selected environment to its account, Worker, routes and storage.
  Supply scoped credentials only to the deploy step through the project's
  secret store. Serialize releases to the same target.
- While holding the target lock, check release order before the first write,
  including migrations. Verify the candidate belongs to the protected branch.
  Compare it with the revision serving this target. Skip a superseded release
  with a notice. An unrelated merge may leave this service unchanged.
  Stop if the comparison fails. Make initial provisioning explicit and
  require separate approval for a deliberate rollback.
- Test with two simulated releases followed by a rerun of the older one.
  Confirm the rerun skips all writes and leaves the newer version live.
- Record the source SHA and deployed version. Check a real route or trigger
  against that version. A successful upload alone leaves runtime behavior
  unverified.
- For the first release, document how to disable the new route or trigger.
  For later releases, record the last known good version and check that it
  can still read current data before rolling back.

See [GitHub's secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use)
and [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/).
