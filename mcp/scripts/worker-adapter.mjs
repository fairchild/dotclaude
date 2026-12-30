// The hosted Worker is the package tarball plus these files and their two dependencies, which the
// package itself does not need. prepare-worker.mjs assembles them; release-evidence.mjs hashes them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export const adapterFiles = ['worker.ts', 'shelf.ts', 'signin.ts', 'review.ts', 'page.ts'];
export const adapterDependencies = ['@cloudflare/workers-oauth-provider', 'jose'].map(name => {
  const path = join(root, 'node_modules', name);
  const { version, dependencies = {} } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
  if (Object.keys(dependencies).length) throw new Error(`${name} now has dependencies of its own; prepare-worker.mjs copies it alone`);
  return { name, version, path };
});
