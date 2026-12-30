import { createHash } from "node:crypto";
import { create as createTar } from "tar";
import { cpSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { directoryMarkdown, escapeHtml, renderFilePage, renderSkillPage, validateSkillName, type Download } from "./skill-page.ts";

import { digestOf, isSuperseded } from "../core/entry.ts";
import { inside, readSkillFile } from "../core/files.ts";
import { scanCatalog } from "../core/manifest.ts";

/**
 * `sourceRepository` is the repository's web URL, laid out like this one: skills
 * under `skills/`, the server under `mcp/`. Source links need `sourceSha` too.
 * `sourceDate` is the source commit's ISO date, shown in place of build time.
 */
export interface BuildOptions { root: string; out: string; baseUrl: string; sourceSha?: string; sourceRepository?: string; sourceDate?: string; strict?: boolean }
export function buildSnapshot(options: BuildOptions): void {
const templateDir = dirname(fileURLToPath(import.meta.url));
const base = new URL(options.baseUrl);
if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new Error("base-url must be an HTTP(S) origin");
const origin = base.origin;
const hosted = origin === HOSTED_ORIGIN;
const source = sourceLinks(options);
const sourceDate = snapshotDate(options.sourceDate);
const root = realpathSync(options.root);
const requestedOut = resolve(options.out);
// Canonicalize the nearest existing ancestor before creating any directories.
function canonical(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return join(canonical(parent), path.slice(parent.length));
}
const out = canonical(requestedOut);
if (inside(root, out) || inside(out, root) || inside(out, process.cwd())) throw new Error("output overlaps source or working directory");
const catalog = scanCatalog(root);
// Diagnostics and the --strict gate run before any filesystem write below
// (including the mkdirSync of dirname(out)) so a strict failure leaves no
// trace on disk, per the CLI contract: "no output directory is created".
for (const d of catalog.diagnostics) console.error(`[skills] skipped ${d.skill}: ${d.reason}`);
if (options.strict && catalog.diagnostics.length > 0) {
  throw new Error(`${catalog.diagnostics.length} scan diagnostic(s) with --strict; see stderr above`);
}
for (const skill of catalog.skills) {
  if (inside(skill.dir, out) || inside(out, skill.dir)) throw new Error("output overlaps selected skill source");
}
const marker = ".skill-server-output";
if (existsSync(requestedOut) && (lstatSync(requestedOut).isSymbolicLink() || !existsSync(join(out, marker)))) throw new Error("refusing to replace unmanaged output");
mkdirSync(dirname(out), { recursive: true });
const staging = mkdtempSync(join(dirname(out), ".skill-server-build-"));
const publicDir = join(staging, "public");
try {
  mkdirSync(join(publicDir, "skills"), { recursive: true });
  cpSync(join(templateDir, "library.css"), join(publicDir, "library.css"));
  cpSync(join(templateDir, "library.js"), join(publicDir, "library.js"));
  cpSync(join(templateDir, "fonts"), join(publicDir, "fonts"), { recursive: true });
  cpSync(join(templateDir, "..", "CHANGELOG.md"), join(publicDir, "changelog.md"));

  const portable = catalog.skills.filter((s) => s.tier === "portable");
  const excluded = catalog.skills.filter((s) => s.tier !== "portable");
  // A superseded skill keeps its page and files, for whoever has a link to it. The lists leave it out.
  const listed = portable.filter((s) => !isSuperseded(s.entry));

  const downloads: Record<string, Download> = {};
  for (const skill of portable) {
    const name = String(skill.entry.frontmatter.name);
    validateSkillName(name);
    if (skill.entry.resources === "dynamic") continue;
    for (const resource of skill.entry.resources) {
      const rel = resource.uri.slice(`skill://${name}/`.length);
      const target = join(publicDir, "skills", name, rel);
      mkdirSync(join(target, ".."), { recursive: true });
      const { bytes, mode } = readSkillFile(skill.dir, rel);
      if (bytes.length !== resource.size || digestOf(bytes) !== resource.digest) throw new Error(`source changed during build: ${name}/${rel}`);
      writeFileSync(target, bytes, { mode });
      chmodSync(target, mode);
    }
    const archiveDir = join(publicDir, "downloads", name);
    mkdirSync(archiveDir, { recursive: true });
    createTar({ sync: true, gzip: true, portable: true, mtime: new Date(0),
      file: join(archiveDir, "skill.tgz"), cwd: join(publicDir, "skills"), noDirRecurse: true,
    }, skill.entry.resources.map(r => name + "/" + r.uri.slice(("skill://" + name + "/").length)).sort());
    const bytes = readFileSync(join(archiveDir, "skill.tgz"));
    const digest = createHash("sha256").update(bytes).digest("hex");
    downloads[name] = { archive: `/downloads/${name}/${digest}.tgz`, manifest: `/downloads/${name}/${digest}.json`, digest };
    writeFileSync(join(archiveDir, `${digest}.tgz`), bytes);
    writeFileSync(join(archiveDir, `${digest}.json`), JSON.stringify({ archive: downloads[name], entry: skill.entry }, null, 2));
  }

  writeFileSync(
    join(publicDir, "manifest.json"),
    JSON.stringify(
      { skills: portable.map(({ entry, tier }) => ({ entry, tier, download: downloads[String(entry.frontmatter.name)] })) },
      null,
      2,
    ),
  );

  // Detail pages are separate from resource paths so skill files stay byte-exact.
  const detailTemplate = readFileSync(join(templateDir, "skill.html"), "utf-8");
  const fileTemplate = readFileSync(join(templateDir, "file.html"), "utf-8");
  mkdirSync(join(publicDir, "skill"), { recursive: true });
  for (const { entry } of portable) {
    const name = String(entry.frontmatter.name);
    const markdown = readFileSync(join(publicDir, "skills", name, "SKILL.md"), "utf-8");
    const paths = entry.resources === "dynamic" ? ["SKILL.md"] : entry.resources.map(r => r.uri.slice(`skill://${name}/`.length));
    const bytes = entry.resources === "dynamic" ? undefined : entry.resources.reduce((n, r) => n + r.size, 0);
    writeFileSync(join(publicDir, "skill", `${name}.md`), directoryMarkdown(name, String(entry.frontmatter.description ?? ""), paths, downloads[name], origin));
    writeFileSync(join(publicDir, "skill", `${name}.html`), renderSkillPage(
      detailTemplate, name, String(entry.frontmatter.description ?? ""), markdown,
      paths, downloads[name], origin, { bytes, source: source?.skill(name) },
    ));
    // Reading pages sit beside the bytes, under /view/, so /skills/ stays byte-exact.
    for (const path of paths) {
      const target = join(publicDir, "view", name, `${path}.html`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, renderFilePage(fileTemplate, name, path, readFileSync(join(publicDir, "skills", name, path)), paths, origin));
    }
  }

  const xml = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const lastmod = sourceDate ? `<lastmod>${sourceDate}</lastmod>` : "";
  const sitemapUrls = [`${origin}/`, ...portable.map(({ entry }) => `${origin}/skills/${encodeURIComponent(String(entry.frontmatter.name))}/`)];
  writeFileSync(join(publicDir, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map(loc => `<url><loc>${xml(loc)}</loc>${lastmod}</url>`).join("\n")}
</urlset>
`);

  const intro = libraryIntro(listed.length);
  const catalogMarkdown = `# ${intro.title}

> ${asMarkdown(intro.lead)}

${asMarkdown(intro.body)}

${hosted ? ADD_TO_CLAUDE.markdown : ""}## Connect through MCP

Endpoint: ${origin}/mcp

${source?.implementation ? `[Implementation source](${source.implementation}). ` : ""}HTTP downloads are also available without MCP setup.

Find a skill, read its SKILL.md, and follow relative file references as needed. Each directory page lists every file and a complete installable archive.

## Skills

${listed.map(({ entry }) => `- [${entry.frontmatter.name}](/skill/${encodeURIComponent(String(entry.frontmatter.name))}.md): ${String(entry.frontmatter.description).replace(/\s+/g, " ")}`).join("\n")}

## Other access

- [Catalog manifest](/manifest.json): file sizes, SHA-256 digests, and package downloads.
- MCP clients on protocol revision 2026-07-28 can connect to POST /mcp. Ordinary HTTP downloads require no MCP setup.
- [Changelog](/changelog.md): what changed in this service and package, newest first.
`;
  writeFileSync(join(publicDir, "llms.txt"), catalogMarkdown);
  writeFileSync(join(publicDir, "index.json"), JSON.stringify({
    description: "dotclaude skills over MCP and HTTP",
    mcp: "/mcp",
    manifest: "/manifest.json",
    instructions: "/llms.txt",
    changelog: "/changelog.md",
    specification: "https://github.com/modelcontextprotocol/ext-skills/blob/main/specification/beta/skills.mdx",
  }, null, 2));

  const rows = listed
    .map(({ entry }) => {
      const name = String(entry.frontmatter.name);
      const description = String(entry.frontmatter.description ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
      const cell = `<a href="/skills/${encodeURIComponent(name)}/">${escapeHtml(name)}</a>`;
      return `<li><h3>${cell}</h3><p>${escapeHtml(description)}</p></li>`;
    })
    .join("\n");
  const shortSha = options.sourceSha?.slice(0, 7);
  const template = readFileSync(join(templateDir, "index.html"), "utf-8");
  writeFileSync(
    join(publicDir, "index.html"),
    template
      .replaceAll("https://skills.cloudcompute.com", escapeHtml(origin))
      .replaceAll("{{TITLE}}", escapeHtml(intro.title))
      .replaceAll("{{LEAD}}", asHtml(intro.lead))
      .replaceAll("{{LEAD_TEXT}}", escapeHtml(asText(intro.lead)))
      .replaceAll("{{BODY}}", asHtml(intro.body))
      .replaceAll("{{PORTABLE}}", String(listed.length))
      .replaceAll("{{TOTAL}}", String(catalog.skills.length))
      .replaceAll("{{SKILL_ROWS}}", rows)
      .replaceAll("{{HOME}}", hosted ? '<a href="https://cloudcompute.com">cloudcompute.com</a> · ' : "")
      .replaceAll("{{ADD_TO_CLAUDE}}", hosted ? ADD_TO_CLAUDE.html : "")
      .replaceAll("{{FIRST_SKILLS}}", firstSkills(listed.map(({ entry }) => entry.frontmatter.name)))
      .replaceAll("{{IMPLEMENTATION}}", source?.implementation ? ` · <a href="${escapeHtml(source.implementation)}">Implementation source ↗</a>` : "")
      .replaceAll("{{BUILT_FROM}}", source ? `Built from <a href="${escapeHtml(source.repository)}">${escapeHtml(source.label)}</a>. ` : "")
      .replaceAll("{{SNAPSHOT}}", `snapshot${sourceDate ? ` ${sourceDate}` : ""}${shortSha ? ` · ${source?.commit ? `<a href="${escapeHtml(source.commit)}">${escapeHtml(shortSha)}</a>` : escapeHtml(shortSha)}` : ""}`),
  );

  writeFileSync(join(publicDir, "version.json"), JSON.stringify({ sourceSha: options.sourceSha ?? null }));
  const totalBytes = portable.reduce(
    (n, s) => n + (s.entry.resources === "dynamic" ? 0 : s.entry.resources.reduce((m, r) => m + r.size, 0)),
    0,
  );
  console.error(
    `built ${portable.length} portable skills (${(totalBytes / 1e6).toFixed(1)}MB) into ${join(out, "public")}; ` +
      `excluded machine-bound: [${excluded.map((s) => s.entry.frontmatter.name).join(", ")}]`,
  );

  writeFileSync(join(staging, marker), "skill-server snapshot\n");
  let backup: string | undefined;
  if (existsSync(out)) {
    backup = mkdtempSync(join(dirname(out), ".skill-server-old-"));
    renameSync(out, join(backup, "snapshot"));
  }
  try { renameSync(staging, out); }
  catch (error) { if (backup) renameSync(join(backup, "snapshot"), out); throw error; }
  if (backup) rmSync(backup, { recursive: true, force: true });
} finally { rmSync(staging, { recursive: true, force: true }); }

}

interface Source { repository: string; label: string; commit?: string; implementation?: string; skill(name: string): string | undefined }
function sourceLinks({ sourceRepository, sourceSha }: BuildOptions): Source | undefined {
  if (!sourceRepository) return undefined;
  const url = new URL(sourceRepository);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("source-repository must be an HTTP(S) URL");
  if (sourceSha !== undefined && !/^[0-9a-f]{7,64}$/i.test(sourceSha)) throw new Error("source-sha must be a hex commit id");
  const repository = url.href.replace(/\/+$/, "");
  // A link to a moving branch would describe files this snapshot may not hold.
  const tree = (path: string) => sourceSha ? `${repository}/tree/${sourceSha}/${path}` : undefined;
  return {
    repository, label: url.pathname.replace(/^\/+|\/+$/g, "") || url.host,
    commit: sourceSha && `${repository}/commit/${sourceSha}`, implementation: tree("mcp"),
    skill: (name) => tree(`skills/${encodeURIComponent(name)}`),
  };
}

function snapshotDate(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error("source-date must be an ISO 8601 date");
  // The calendar date as the committer wrote it, which is what `git log` shows.
  return /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? new Date(time).toISOString().slice(0, 10);
}

/** The plugin connects to this origin and no other, so a snapshot served elsewhere leaves it out. */
const HOSTED_ORIGIN = "https://skills.cloudcompute.com";
const PLUGIN_INSTALL = "/plugin install cloudcompute --marketplace fairchild/dotclaude";
const PLUGIN_README = "https://github.com/fairchild/dotclaude/blob/main/.claude-plugin/plugins/cloudcompute/README.md";
const ADD_TO_CLAUDE = {
  // The command breaks only before the flag, and Copy shows only where a script can copy.
  html: `<section class="mcp-connect" aria-labelledby="add-to-claude"><h2 id="add-to-claude">Add it to Claude Code</h2>
<div class="install-row"><pre><code id="plugin-install">${PLUGIN_INSTALL.replace(/--.*/, '<span class="nowrap">$&</span>')}</code></pre><button type="button" id="copy-plugin" aria-live="polite" hidden>Copy</button></div>
<p>Then type <code>/cloudcompute:start</code>, and Claude shows you around and finds a skill for what you are working on. You need no account.</p>
<p class="meta"><a href="${PLUGIN_README}">How it works, and how to install it on claude.ai</a></p>
<script>{
  const button = document.getElementById("copy-plugin");
  button.hidden = !navigator.clipboard;
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(document.getElementById("plugin-install").textContent); button.textContent = "Copied"; }
    catch { button.textContent = "Can't copy here"; }
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });
}</script></section>
`,
  markdown: `## Add it to Claude Code

In Claude Code, \`${PLUGIN_INSTALL}\` connects this library, and \`/cloudcompute:start\` gives a short tour and finds a skill for the work in hand. The [plugin's README](${PLUGIN_README}) says how it works and how to install it on claude.ai.

`,
};

/** Jobs most people have, each with the skill that does it. They need no key and suit any project. */
const FIRST_SKILLS: ReadonlyArray<[job: string, skill: string]> = [
  ["Review a pull request", "review-pr"],
  ["Make a README clearer", "copy-review"],
  ["Test a web page in a real browser", "webapp-testing"],
  ["Draw a diagram", "excalidraw-diagrams"],
  ["Get the main points of a YouTube video", "youtube-content"],
];
/** Empty unless the snapshot holds a few of them, as a library of someone's own usually won't. */
function firstSkills(names: readonly string[]): string {
  const held = FIRST_SKILLS.filter(([, skill]) => names.includes(skill));
  if (held.length < 3) return "";
  return `<section class="first-skills" aria-labelledby="first-skills"><h2 id="first-skills">Good ones to start with</h2>
<ul>${held.map(([job, skill]) => `<li><a href="/skills/${skill}/">${job}</a> <code>${skill}</code></li>`).join("")}</ul></section>
`;
}

type Copy = Array<string | { text: string; href: string }>;
/** The landing page and llms.txt both open with this copy, differing only in format. */
export function libraryIntro(count: number): { title: string; lead: Copy; body: Copy } {
  return {
    title: "Agent skills to read and install",
    lead: [`A library of ${count} agent ${count === 1 ? "skill" : "skills"}: folders of instructions and supporting files that teach an AI agent a specific task.`],
    body: [
      "Read each skill here, then install it by pasting a prompt into your agent or by downloading a verified archive. ",
      "MCP (Model Context Protocol) clients can also connect and load skills through the ",
      { text: "Skills over MCP extension", href: "https://github.com/modelcontextprotocol/ext-skills" }, ".",
    ],
  };
}
const asText = (copy: Copy) => copy.map((part) => typeof part === "string" ? part : part.text).join("");
const asMarkdown = (copy: Copy) => copy.map((part) => typeof part === "string" ? part : `[${part.text}](${part.href})`).join("");
const asHtml = (copy: Copy) => copy.map((part) => typeof part === "string" ? escapeHtml(part) : `<a href="${escapeHtml(part.href)}">${escapeHtml(part.text)}</a>`).join("");
