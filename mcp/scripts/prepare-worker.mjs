import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { x } from 'tar';
import { adapterDependencies, adapterFiles } from './worker-adapter.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv.length !== 3) throw new Error('Usage: node scripts/prepare-worker.mjs <tarball>; with several tarballs in out/, remove the old ones');
const archive = resolve(process.argv[2]);
const output = join(root, '.worker-package');
const scratch = mkdtempSync(join(tmpdir(), 'skill-worker-consumer-'));
try {
  writeFileSync(join(scratch, 'package.json'), '{"private":true,"type":"module"}');
  // npm applies a package's shrinkwrap only to registry installs, so the Worker installs the
  // tarball's dependency tree itself: npm ci against the packaged npm-shrinkwrap.json.
  const installed = join(scratch, 'node_modules/skill-server');
  mkdirSync(installed, { recursive: true });
  x({ file: archive, cwd: installed, strip: 1, sync: true });
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  delete manifest.devDependencies;
  writeFileSync(join(installed, 'package.json'), JSON.stringify(manifest));
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: installed, stdio: 'inherit' });
  const { buildSnapshot } = await import(pathToFileURL(join(scratch, 'node_modules/skill-server/dist/http.js')));
  // Telemetry, sign-in and storage stay in this deployment adapter, outside the reusable package.
  for (const file of adapterFiles) {
    writeFileSync(join(scratch, file), readFileSync(join(root, 'worker', file), 'utf8').replace('"../http.ts"', '"skill-server/http"'));
  }
  for (const { name, path } of adapterDependencies) cpSync(path, join(scratch, 'node_modules', name), { recursive: true, dereference: true });
  const config = readFileSync(join(root, 'worker/wrangler.toml'), 'utf8');
  writeFileSync(join(scratch, 'wrangler.toml'), config);
  const { GITHUB_SHA, GITHUB_REPOSITORY, GITHUB_SERVER_URL = 'https://github.com' } = process.env;
  // The commit's own date keeps two builds of one commit identical; a depth-1 checkout has it.
  const sourceDate = execFileSync('git', ['log', '-1', '--format=%cI', GITHUB_SHA ?? 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() || undefined;
  buildSnapshot({
    root: join(root, '../skills'), out: join(scratch, 'dist'), baseUrl: 'https://skills.cloudcompute.com',
    sourceSha: GITHUB_SHA, sourceRepository: GITHUB_REPOSITORY && `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}`, sourceDate,
  });
  const packageDigest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  const { version } = JSON.parse(readFileSync(join(scratch, 'node_modules/skill-server/package.json')));
  // release-evidence.mjs writes source.json beside the tarball; its identity is what the release
  // names. A source.json left from another tarball does not describe this one.
  const evidence = join(dirname(archive), 'source.json');
  const record = existsSync(evidence) ? JSON.parse(readFileSync(evidence, 'utf8')) : {};
  const identity = record.digest === packageDigest ? record.identity : null;
  writeFileSync(join(scratch, 'dist/public/version.json'), JSON.stringify({ sourceSha: process.env.GITHUB_SHA ?? null, packageVersion: version, packageDigest, identity }));
  execFileSync(join(root, 'node_modules/.bin/wrangler'), ['deploy', '--env', '', '--dry-run', '--outdir', 'bundle'], { cwd: scratch, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output);
  cpSync(join(scratch, 'dist'), join(output, 'dist'), { recursive: true });
  cpSync(join(scratch, 'bundle'), join(output, 'bundle'), { recursive: true });
  writeFileSync(join(output, 'wrangler.toml'), config.replace('main = "worker.ts"', 'main = "bundle/worker.js"\nno_bundle = true'));
  execFileSync(join(root, 'node_modules/.bin/wrangler'), ['deploy', '--env', 'preview', '--dry-run'], { cwd: output, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  console.log(`Prepared Worker from skill-server ${version}, sha256:${packageDigest}`);
} finally { rmSync(scratch, { recursive: true, force: true }); }
