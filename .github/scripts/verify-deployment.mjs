import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const [origin, service, evidence] = process.argv.slice(2);
async function get(path, options = {}) {
  const response = await fetch(`${origin}${path}`, { ...options, signal: AbortSignal.timeout(10_000) });
  assert(response.ok, `${path}: HTTP ${response.status}`);
  return response;
}
let version;
// Three minutes, because a new custom domain waits for its certificate.
for (let attempt = 0; attempt < 36; attempt++) {
  try { version = await (await get(`/version.json?commit=${process.env.GITHUB_SHA}`)).json(); if (version.sourceSha === process.env.GITHUB_SHA) break; } catch {}
  await new Promise(resolve => setTimeout(resolve, 5000));
}
assert.equal(version?.sourceSha, process.env.GITHUB_SHA, 'deployed commit mismatch');
if (evidence) assert.equal(version.identity, JSON.parse(readFileSync(evidence, 'utf8')).identity, 'deployed code identity mismatch');
const home = await get('/');
if (service.startsWith('skills')) {
  assert.equal(home.headers.get('strict-transport-security'), 'max-age=31536000', '/: HSTS');
  assert.match(home.headers.get('content-security-policy') ?? '', /^frame-ancestors 'none'$/, '/: framing policy');
  await get('/llms.txt');
  assert.match(await (await get('/robots.txt')).text(), /^Content-Signal:/m, '/robots.txt: Content-Signal (zone-managed robots.txt may be overriding the Worker)');
  const catalog = await (await get('/manifest.json')).json();
  const skill = catalog.skills[0];
  assert(skill?.download);
  const uris = catalog.skills.flatMap(({ entry }) => entry.resources.map(r => r.uri));
  const file = (uris.find(uri => !uri.endsWith('/SKILL.md')) ?? skill.entry.uri).slice('skill://'.length);
  const raw = await get(`/skills/${file.split('/').map(encodeURIComponent).join('/')}`);
  assert.equal(raw.headers.get('content-security-policy'), "sandbox; frame-ancestors 'none'", `${file}: sandbox policy`);
  await get(`/skill/${skill.entry.frontmatter.name}.html`);
  const bytes = await (await get(skill.download.archive)).arrayBuffer();
  assert.equal(createHash('sha256').update(new Uint8Array(bytes)).digest('hex'), skill.download.digest);
  const mcp = async (id, method) => (await get('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'verify-deployment', version: '0.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } } }),
  })).json();
  assert((await mcp(1, 'skills/list')).result?.skills.length > 0, '/mcp: skills/list');
  assert.equal((await mcp(2, 'server/discover')).result?._meta?.['io.modelcontextprotocol/serverInfo']?.name, service === 'skills-preview' ? 'dotclaude-skills-preview' : 'dotclaude-skills-hosted', '/mcp: server/discover');
} else {
  const catalog = await (await get('/data.json')).json();
  assert(catalog.skills.length > 0);
}
const report = `Verified ${origin} at ${version.sourceSha}\n\n${JSON.stringify(version)}\n`;
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
