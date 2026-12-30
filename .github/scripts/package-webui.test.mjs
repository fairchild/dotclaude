// The browser job exercises the public bundle. A local scan must stop before packaging.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const packager = fileURLToPath(new URL('./package-webui.mjs', import.meta.url));
const publicData = { marketplaces: [], installedPlugins: [], mcpServers: [] };

for (const field of Object.keys(publicData)) {
  test(`rejects local ${field} without disclosing the entry`, t => {
    const cwd = mkdtempSync(join(tmpdir(), 'webui-package-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(join(cwd, 'webui'));
    const data = { ...publicData, [field]: [{ value: 'private-fixture' }] };
    writeFileSync(join(cwd, 'webui/data.json'), JSON.stringify(data));
    const run = spawnSync(process.execPath, [packager], { cwd, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`Refusing to publish local ${field}`));
    assert.doesNotMatch(run.stdout + run.stderr, /private-fixture/);
    assert(!existsSync(join(cwd, 'webui-release')));
  });
}
