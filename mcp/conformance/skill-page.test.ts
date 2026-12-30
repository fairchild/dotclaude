import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { escapeHtml, installSafety, packagePrompt, directoryMarkdown, installPrompt, renderFilePage, renderMarkdown, renderSkillPage, shellInstall } from "../worker/skill-page.ts";
import { buildSnapshot, libraryIntro } from "../worker/snapshot.ts";

const template = readFileSync(join(import.meta.dir, "../worker/skill.html"), "utf8");
const fileTemplate = readFileSync(join(import.meta.dir, "../worker/file.html"), "utf8");
describe("skill reading and installation", () => {
  const digest = "0123456789abcdef".repeat(4);
  const pinned = { archive: `/downloads/example/${digest}.tgz`, manifest: `/downloads/example/${digest}.json`, digest };
  test("rejects unsafe skill names before generating install commands", () => {
    for (const name of ['$(touch injected)', '`touch injected`', 'name"; touch injected; "', "$HOME", "../outside", "nested/name", "a\\b", "name\n", "name\r", "name with spaces", "--checkpoint", "a--b", "trailing-", "", "Uppercase"]) {
      expect(() => installPrompt(name, "# Example\n", ["SKILL.md"])).toThrow("unsafe skill name");
    }
    for (const name of ["git-worktree", "skill-v2", "a", "123"]) {
      expect(installPrompt(name, "# Example\n", ["SKILL.md"])).toContain(`.claude/skills/${name}`);
    }
  });
  test("hosted build rejects unsafe names before copying resources or creating archives", () => {
    const root = mkdtempSync(join(tmpdir(), "unsafe-skill-"));
    try {
      const name = "$(touch injected)";
      const skillDir = join(root, "skills", name);
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), `---\nname: ${JSON.stringify(name)}\ndescription: Test skill\n---\n# Example\n`);
      const build = spawnSync("bun", [join(import.meta.dir, "../worker/build.ts"), "--root", join(root, "skills"), "--out", join(root, "dist")], { encoding: "utf8" });
      expect(build.status).toBe(0);
      expect(build.stderr).toContain("unsafe skill name");
      expect(existsSync(join(root, "dist/public/skills", name))).toBe(false);
      expect(existsSync(join(root, "dist/public/downloads", name))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("renders headings, code, tables and relative resource links without active HTML", () => {
    const rendered = renderMarkdown('# Read\n\n`a < b`\n\n```sh\ncat < input\n```\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n[Guide](references/guide.md)\n\n| A | B |\n| - | - |\n| 1 | 2 |', 'example');
    expect(rendered).toContain('<h2 id="read">Read</h2>');
    expect(rendered).toContain('<code>a &lt; b</code>');
    expect(rendered).toContain('cat &lt; input');
    expect(rendered).toContain('<table>');
    expect(rendered).toContain('https://skills.cloudcompute.com/skills/example/references/guide.md');
    expect(rendered).not.toContain('<script>');
    expect(rendered).not.toContain('href="javascript:');
    expect(rendered).not.toContain('&amp;lt;');
  });
  test("escapes page metadata and inline prompt without replacing skill placeholders", () => {
    const page = renderSkillPage(template, 'example', '\"><img src=x onerror=alert(1)>', '---\nname: example\n---\n\n</textarea><script>bad()</script>\n{{NAME}}\n', ['SKILL.md', 'references/guide.md']);
    expect(page).not.toContain('<img src=x');
    expect(page).not.toContain('<script>bad()');
    expect(page).toContain('&lt;/textarea&gt;');
    expect(page).toContain('{{NAME}}');
    expect(page).toContain('2 files');
    expect(page).toContain('<meta property="og:description" content="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">');
  });
  test("instructions come before the file list, which folds away past ten files", () => {
    const few = Array.from({ length: 10 }, (_, i) => i ? `references/${i}.md` : "SKILL.md");
    const small = renderSkillPage(template, "example", "A useful skill.", "# Example\n", few, undefined, "https://example.org", { bytes: 2_600_000, source: "https://example.org/repo/tree/abc1234/skills/example" });
    expect(small).toContain('<p class="meta">10 files · 2.6 MB · <a href="https://example.org/repo/tree/abc1234/skills/example">Source ↗</a>');
    expect(small).toContain('<meta property="og:url" content="https://example.org/skills/example/">');
    expect(small.indexOf("<article")).toBeLessThan(small.indexOf('<ul class="files" data-siblings>'));
    expect(small).not.toContain('<details class="file-list">');
    const large = renderSkillPage(template, "example", "A useful skill.", "# Example\n", [...few, "references/10.md"], undefined, undefined, { bytes: 1234 });
    expect(large).toContain('<details class="file-list"><summary>11 files · 1.2 KB</summary><ul class="files" data-siblings>');
    expect(large).not.toContain("Source ↗");
  });
  test("the landing page and llms.txt share one intro and pin source links to the commit", () => {
    const root = mkdtempSync(join(tmpdir(), "intro-"));
    try {
      const fixtures = join(import.meta.dir, "fixtures");
      const sha = "0123456789abcdef0123456789abcdef01234567";
      buildSnapshot({ root: fixtures, out: join(root, "pinned"), baseUrl: "https://example.org", sourceSha: sha, sourceRepository: "https://github.com/owner/repo/", sourceDate: "2026-10-05T09:30:00Z" });
      const index = readFileSync(join(root, "pinned/public/index.html"), "utf8");
      const llms = readFileSync(join(root, "pinned/public/llms.txt"), "utf8");
      const intro = libraryIntro(2);
      expect(llms).toStartWith(`# ${intro.title}\n\n> ${intro.lead[0]}\n\n${intro.body[0]}${intro.body[1]}[Skills over MCP extension](https://github.com/modelcontextprotocol/ext-skills).`);
      expect(index).toContain(`<p class="description">${intro.lead[0]}</p>`);
      expect(index).toContain(`${intro.body[0]}${intro.body[1]}<a href="https://github.com/modelcontextprotocol/ext-skills">`);
      expect(llms).toContain(`[Implementation source](https://github.com/owner/repo/tree/${sha}/mcp)`);
      expect(index).toContain(`href="https://github.com/owner/repo/tree/${sha}/mcp"`);
      expect(index).toContain(`<footer>dotclaude · snapshot 2026-10-05 · <a href="https://github.com/owner/repo/commit/${sha}">0123456</a></footer>`);
      expect(readFileSync(join(root, "pinned/public/skill/git-workflow.html"), "utf8")).toContain(`href="https://github.com/owner/repo/tree/${sha}/skills/git-workflow"`);

      buildSnapshot({ root: fixtures, out: join(root, "bare"), baseUrl: "https://example.org", sourceRepository: "https://github.com/owner/repo" });
      for (const path of ["index.html", "llms.txt", "skill/git-workflow.html"]) expect(readFileSync(join(root, "bare/public", path), "utf8")).not.toContain("/tree/");
      expect(readFileSync(join(root, "bare/public/index.html"), "utf8")).toContain("<footer>dotclaude · snapshot</footer>");

      buildSnapshot({ root: fixtures, out: join(root, "hosted"), baseUrl: "https://skills.cloudcompute.com" });
      for (const path of ["index.html", "llms.txt"]) {
        expect(readFileSync(join(root, "hosted/public", path), "utf8").replace(/<[^>]+>/g, "")).toContain("/plugin install cloudcompute --marketplace fairchild/dotclaude");
        expect(readFileSync(join(root, "bare/public", path), "utf8")).not.toContain("/plugin install");
      }

      expect(() => buildSnapshot({ root: fixtures, out: join(root, "bad"), baseUrl: "https://example.org", sourceDate: "yesterday" })).toThrow("source-date");
      expect(() => buildSnapshot({ root: fixtures, out: join(root, "bad"), baseUrl: "https://example.org", sourceRepository: "javascript:alert(1)" })).toThrow("source-repository");
      expect(existsSync(join(root, "bad"))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("prompt lists archive and every supporting path before the inline skill", () => {
    const markdown = "# Example\n";
    const prompt = installPrompt("example", markdown, ["SKILL.md", "scripts/install.sh", "references/a guide.md", "assets/logo.bin"]);
    expect(prompt).toContain("https://skills.cloudcompute.com/downloads/example/skill.tgz");
    for (const path of ["scripts/install.sh", "references/a guide.md", "assets/logo.bin"]) {
      expect(prompt).toContain(`- ${path}`);
      expect(prompt.indexOf(`- ${path}`)).toBeLessThan(prompt.indexOf(markdown));
    }
    expect(prompt.split("https://skills.cloudcompute.com/skills/example/")).toHaveLength(2);
    expect(prompt).toContain("URL-encode each path segment when fetching.");
    expect(prompt).not.toContain("- example/");
    expect(prompt).not.toContain("https://skills.cloudcompute.com/skills/example/references/");
    expect(installPrompt("example", markdown, ["SKILL.md"])).toContain("No supporting files.");
  });
  test("the default prompt is a pinned package instruction and the inline version stays available", () => {
    const download = { archive: "/downloads/example/abc.tgz", manifest: "/downloads/example/abc.json", digest: "abc" };
    const prompt = packagePrompt("example", download);
    expect(prompt).toContain("SHA-256: abc");
    expect(prompt).not.toContain("cat >");
    expect(prompt.replace(installSafety, "").length).toBeLessThan(800);
    expect(prompt).toContain(installSafety);
    const inline = installPrompt("example", "# Example\n", ["SKILL.md"]);
    expect(inline).toContain(installSafety);
    expect(inline.indexOf(installSafety)).toBeLessThan(inline.indexOf("# Example"));
    const directory = directoryMarkdown("example", "A useful skill", ["SKILL.md", "references/a guide.md"], pinned);
    expect(directory).toContain("/skills/example/references/a%20guide.md");
    expect(directory).toContain("## Files");
    expect(directory).toContain(packagePrompt("example", pinned));
    const page = renderSkillPage(template, "example", "A useful skill", "# Example\n", ["SKILL.md"], pinned);
    expect(page).toContain('id="copy-inline"');
    expect(page).toContain('rel="canonical" href="/skills/example/"');
    expect(page).toContain('rel="alternate" type="text/markdown"');
  });
  test("both prompts name Claude Code's skills directory and the shared .agents one", () => {
    const download = { archive: "/downloads/example/abc.tgz", manifest: "/downloads/example/abc.json", digest: "abc" };
    const inline = installPrompt("example", "# Example\n", ["SKILL.md"]);
    for (const prompt of [packagePrompt("example", download), packagePrompt("example"), inline]) {
      expect(prompt).toContain("Claude Code loads skills from ~/.claude/skills/example.");
      expect(prompt).toContain("~/.agents/skills/example");
      expect(prompt).toContain("ask the user instead of guessing");
    }
    const command = inline.split("Run this command to install SKILL.md:\n\n")[1]!;
    expect(command).toStartWith('# Claude Code reads this directory.');
    expect(command).toContain('\nSKILLS_DIR="$HOME/.claude/skills"\nmkdir -p "$SKILLS_DIR/example"\ncat > "$SKILLS_DIR/example/SKILL.md"');
    expect(command).not.toContain("$HOME/.agents/skills/example");
  });
  test("the shell command pins the archive and digest, and the page escapes it", () => {
    const command = shellInstall("example", pinned, "https://example.org");
    expect(command).toContain(`\nurl=https://example.org/downloads/example/${digest}.tgz\n`);
    expect(command).toContain(`\nsha256=${digest}\n`);
    expect(command).toContain('\nSKILLS_DIR="$HOME/.claude/skills"\n');
    expect(command.split("'")).toHaveLength(3); // one single-quoted sh -c body
    const page = renderSkillPage(template, "example", "A useful skill", "# Example\n", ["SKILL.md"], pinned, "https://example.org");
    const field = /<textarea id="shell-command"[^>]*>([^<]*)<\/textarea>/.exec(page)?.[1];
    expect(field).toBe(escapeHtml(command));
    expect(field).toContain("SKILLS_DIR=&quot;$HOME/.claude/skills&quot;");
    expect(page.indexOf('class="caution"')).toBeLessThan(page.indexOf('id="shell-command"'));
    expect(page).toContain('id="copy-shell"');
    expect(directoryMarkdown("example", "A useful skill", ["SKILL.md"], pinned, "https://example.org")).toContain("### Install from a shell\n\nRun this in a terminal.");
    expect(directoryMarkdown("example", "A useful skill", ["SKILL.md"], pinned, "https://example.org")).toContain("```sh\n" + command + "\n```");
    expect(renderSkillPage(template, "example", "A useful skill", "# Example\n", ["SKILL.md"])).not.toContain('id="shell-command"');
    expect(directoryMarkdown("example", "A useful skill", ["SKILL.md"])).not.toContain("Install from a shell");
    expect(() => shellInstall("example", { ...pinned, archive: "/downloads/example/skill.tgz" })).toThrow("unpinned");
    expect(() => shellInstall("example", { ...pinned, digest: "abc" })).toThrow("unpinned");
    expect(() => shellInstall("$(x)", pinned)).toThrow("unsafe skill name");
    expect(() => shellInstall("example", pinned, "https://example.org'; rm -rf ~; '")).toThrow("unsafe origin");
  });
  test.skipIf(process.platform === "win32")("the shell command installs a built archive once, then refuses to overwrite", async () => {
    const root = mkdtempSync(join(tmpdir(), "shell-install-"));
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: req => {
      const path = join(root, "site/public", decodeURIComponent(new URL(req.url).pathname));
      return existsSync(path) && statSync(path).isFile() ? new Response(Bun.file(path)) : new Response("not found", { status: 404 });
    } });
    const files = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(path => statSync(join(dir, path)).isFile()).sort();
    const run = async (command: string, home: string) => {
      const proc = Bun.spawn(["sh", "-c", command], { env: { ...process.env, HOME: home }, stdout: "pipe", stderr: "pipe" });
      const [status, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
      return { status, stdout, stderr };
    };
    try {
      const fixtures = join(import.meta.dir, "fixtures");
      buildSnapshot({ root: fixtures, out: join(root, "site"), baseUrl: server.url.origin });
      const command = /```sh\n([\s\S]*?)\n```/.exec(readFileSync(join(root, "site/public/skill/pdf-processing.md"), "utf8"))![1]!;
      const home = join(root, "home");
      mkdirSync(home);
      const installed = join(home, ".claude/skills/pdf-processing");
      const source = join(fixtures, "pdf-processing");

      const first = await run(command, home);
      expect(first.stderr).toBe("");
      expect(first.status).toBe(0);
      expect(first.stdout).toBe(`Installed pdf-processing in ${installed}\n`);
      expect(files(installed)).toEqual(files(source));
      for (const path of files(source)) expect(readFileSync(join(installed, path))).toEqual(readFileSync(join(source, path)));

      writeFileSync(join(installed, "SKILL.md"), "local change\n");
      const second = await run(command, home);
      expect(second.status).not.toBe(0);
      expect(second.stderr).toContain("already exists");
      expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toBe("local change\n");
      expect(files(installed)).toEqual(files(source));

      const elsewhere = join(root, "elsewhere");
      mkdirSync(elsewhere);
      const corrupt = await run(command.replace(/\nsha256=[a-f0-9]{64}\n/, `\nsha256=${"0".repeat(64)}\n`), elsewhere);
      expect(corrupt.status).not.toBe(0);
      expect(corrupt.stderr).toContain("SHA-256 mismatch");
      expect(existsSync(join(elsewhere, ".claude"))).toBe(false);

      const gone = await run(command.replace(/\/downloads\/pdf-processing\/[a-f0-9]{64}\.tgz/, `/downloads/pdf-processing/${"0".repeat(64)}.tgz`), elsewhere);
      expect(gone.status).not.toBe(0);
      expect(gone.stderr).toContain("Download failed");
      expect(existsSync(join(elsewhere, ".claude"))).toBe(false);
    } finally { server.stop(true); rmSync(root, { recursive: true, force: true }); }
  });
  for (const ending of ['\n', '']) {
    test(`copied shell command installs exact bytes ${ending ? 'with' : 'without'} final newline`, () => {
      const root = mkdtempSync(join(tmpdir(), 'skill-install-'));
      try {
        const markdown = '---\nname: example\n---\n\n# Example\n\n$HOME `echo nope` $(echo nope) "quotes" & <tags>' + ending;
        const prompt = installPrompt('example', markdown, ['SKILL.md']);
        expect(prompt).toContain('https://skills.cloudcompute.com/manifest.json');
        expect(prompt).toContain('SHA-256');
        // Substitute only the destination; never change the process HOME.
        const command = prompt.split('Run this command to install SKILL.md:\n\n')[1]!.replace('SKILLS_DIR="$HOME/.claude/skills"', `SKILLS_DIR="${root}"`);
        const result = spawnSync('sh', ['-c', command], { encoding: 'utf8' });
        expect(result.status).toBe(0);
        expect(readFileSync(join(root, 'example/SKILL.md'), 'utf8')).toBe(markdown);
      } finally { rmSync(root, { recursive: true, force: true }); }
    });
  }
});

/**
 * Adversarial rendered-HTML snapshot (issue #281).
 *
 * `conformance/fixtures/adversarial.md` is a plain file directly under
 * `fixtures/`, not a `<name>/SKILL.md` directory, so `scanCatalog` (see
 * `core/manifest.ts`) filters it out before it ever reaches `scanSkill` —
 * `readdirSync(...).filter(isDirectory)` runs before any per-entry
 * diagnostic is produced. It never becomes a skill candidate and never
 * emits a `[skills] skipped ...` line, so the other conformance and worker
 * tests that count skills against this same fixtures root are unaffected
 * (verified: adding the fixture alone changes no pass/skip count and adds no
 * `[skills] skipped` line to `bun test conformance`).
 *
 * The fixture exercises, one section per case:
 *   - a raw HTML block and raw inline HTML tags (html: false must inert them)
 *   - HTML markup inside a heading's own text
 *   - HTML kept inert inside an inline code span and a fenced code block
 *   - a plain `javascript:` link and image, and a plain `data:text/html` link
 *     — markdown-it's own core `validateLink` denylist already refuses these
 *     before this renderer's link/image rules ever run (see BAD_PROTO_RE in
 *     markdown-it's source); the fixture documents that as defense-in-depth
 *   - an `ftp:` link, a `tel:` link, and a `data:image/png;base64,...` image
 *     — `ftp:` and `tel:` are not matched by markdown-it's BAD_PROTO_RE at
 *     all, and `data:image/png` matches it but is exempted by its GOOD_DATA_RE
 *     image-MIME allowance, so all three reach real link/image tokens; only
 *     this renderer's own https:/http:/mailto: allow-list blocks them
 *   - safe targets that must keep working: mailto:, https:, and relative
 *     sibling links resolved against the skill's base URL, plus an in-page
 *     anchor
 *   - bare autolink-looking text (linkify: false must leave it as plain text)
 *   - reference-style links: an unsafe (javascript:) reference whose
 *     definition markdown-it itself refuses to register, a tel: reference
 *     that registers but is blocked by this renderer's own filter, and a
 *     safe https: reference
 *   - Unicode look-alike scheme tricks: a fullwidth colon (U+FF1A) and a
 *     Cyrillic "а" (U+0430) standing in for the Latin letter in
 *     "javascript:" — both break ASCII scheme parsing, so `new URL(value,
 *     base)` treats them as relative references and resolves them safely
 *     under the skill's own base URL rather than as an absolute javascript:
 *     target (verified against the actual URL() behavior, not assumed)
 *   - a level-6 heading, proving the heading-shift clamp (h+1, max 6) holds
 *     at the boundary instead of overflowing to h7
 */
describe("adversarial rendering snapshot", () => {
  const fixture = readFileSync(join(import.meta.dir, "fixtures/adversarial.md"), "utf8");

  // Attribute-scoped: only flags a protocol inside a real href="..."/src="..."
  // value, never a plain-text mention (the fixture's own prose and code spans
  // legitimately contain the literal strings "javascript:" and "data:").
  const unsafeAttrs = (html: string) => [...html.matchAll(/\b(?:href|src)="([^"]*)"/g)]
    .map((m) => m[1]!)
    .filter((value) => /^(javascript|data|vbscript):/i.test(value));

  // Real live attribute only: a literal (unescaped) "<" starting a tag that
  // carries an on*= attribute. Escaped mentions like "&lt;img ... onerror="
  // are inert text and must not trip this — the regex requires a raw "<".
  const liveEventHandlerAttrs = (html: string) => /<[a-z][a-z0-9]*\b[^>]*\son\w+\s*=/i.test(html);

  test("renders every adversarial case to a pinned, inert snapshot", () => {
    const rendered = renderMarkdown(fixture, "example");
    expect(rendered).toMatchSnapshot();
  });

  test("targeted invariants survive a snapshot update", () => {
    const rendered = renderMarkdown(fixture, "example");

    expect(rendered).not.toContain("<script");
    expect(rendered).not.toContain("<img"); // images always become <a> or plain text
    expect(liveEventHandlerAttrs(rendered)).toBe(false);
    expect(unsafeAttrs(rendered)).toEqual([]);

    // Plain javascript:/data: targets: markdown-it's own core refuses them
    // outright, so the source syntax never becomes a link/image at all.
    expect(rendered).toContain("[plain-js](javascript:alert('plain-js'))");
    expect(rendered).toContain("[plain-data](data:text/html,&lt;script&gt;alert('plain-data')&lt;/script&gt;)");
    expect(rendered).toContain("![plain-js-img](javascript:alert('plain-js-img'))");

    // Targets outside markdown-it's own denylist: real tokens this renderer
    // itself must block (empty href, no live target).
    expect(rendered).toContain('<a href="">ftp-scheme</a>');
    expect(rendered).toContain('<a href="">tel-scheme</a>');
    expect(rendered).toContain(">allowed-mime-data-img<"); // alt text only, no <a> wrapper
    expect(rendered).not.toContain('href="ftp:');
    expect(rendered).not.toContain('href="tel:');
    expect(rendered).not.toContain("data:image/png");

    // Safe targets keep working.
    expect(rendered).toContain('<a href="mailto:security@example.com">safe-mail</a>');
    expect(rendered).toContain('<a href="https://example.com/safe">safe-https</a>');
    expect(rendered).toContain('<a href="https://skills.cloudcompute.com/skills/example/references/guide.md">relative-sibling</a>');
    expect(rendered).toContain('<a href="https://skills.cloudcompute.com/skills/example/scripts/tool.py">relative-script</a>');
    expect(rendered).toContain('<a href="#level-6-heading-stays-clamped-at-6">anchor</a>');

    // Autolink-looking bare text: linkify is off, so it stays plain text.
    expect(rendered).toContain("Visit http://example.com/should-not-autolink or write to nobody@example.com");
    expect(rendered).not.toContain('href="http://example.com/should-not-autolink"');
    expect(rendered).not.toContain('href="mailto:nobody@example.com"');

    // Reference-style links.
    expect(rendered).toContain("[reference-unsafe][evil]"); // definition itself refused
    expect(rendered).toContain('<a href="">reference-tel</a>');
    expect(rendered).toContain('<a href="https://example.com/reference-ok">reference-safe</a>');

    // Unicode look-alike scheme tricks resolve safely under the base URL —
    // never as a literal "javascript:" target.
    expect(rendered).toContain('<a href="https://skills.cloudcompute.com/skills/example/javascript%EF%BC%9Aalert(\'fullwidth\')">fullwidth-colon</a>');
    expect(rendered).toContain('<a href="https://skills.cloudcompute.com/skills/example/j%D0%B0vascript:alert(\'cyrillic\')">cyrillic-a</a>');

    // Heading shift clamps at 6 instead of overflowing.
    expect(rendered).toContain('<h6 id="level-6-heading-stays-clamped-at-6">Level 6 heading stays clamped at 6</h6>');
    expect(rendered).not.toMatch(/<h[7-9]/);
  });

  test("composed into the full skill page, the same invariants hold", () => {
    // renderSkillPage's CONTENT value is exactly renderMarkdown's output
    // substituted once into a static template (see skill-page.ts); this
    // confirms composition doesn't reintroduce risk at the seam — e.g. the
    // outer {{TOKEN}} substitution does not re-scan and re-expand content
    // that happens to contain literal "{{...}}"-shaped text.
    const page = renderSkillPage(template, "example", "Adversarial fixture", fixture, ["SKILL.md"]);

    // The rendered article is where the fixture's content lands; the page
    // template itself legitimately carries one <script> for the copy-to-
    // clipboard button, so the "<script"/"<img" checks are scoped to the
    // article rather than the whole page.
    const article = /<article[^>]*>([\s\S]*?)<\/article>/.exec(page)?.[1];
    expect(article).toBeDefined();
    expect(article).not.toContain("<script");
    expect(article).not.toContain("<img");
    expect(article).toContain('<h6 id="level-6-heading-stays-clamped-at-6">Level 6 heading stays clamped at 6</h6>');

    // href/src allow-list and live event-handler attributes are checked
    // across the whole page: it must hold everywhere, not just the article.
    // The one exception is the template's own inline SVG favicon, so the page
    // may carry exactly the template's data: attributes and nothing more.
    expect(liveEventHandlerAttrs(page)).toBe(false);
    expect(unsafeAttrs(template)).toEqual([expect.stringMatching(/^data:image\/svg\+xml,/)]);
    expect(unsafeAttrs(page)).toEqual(unsafeAttrs(template));
  });
});

describe("file reading pages", () => {
  const paths = ["SKILL.md", "references/guide.md", "scripts/run.py", "assets/logo.png", "assets/blob.bin"];
  const text = (value: string) => new TextEncoder().encode(value);
  const page = (path: string, bytes: Uint8Array) => renderFilePage(fileTemplate, "example", path, bytes, paths, "https://example.org");
  const article = (html: string) => /<article[^>]*>([\s\S]*?)<\/article>/.exec(html)?.[1] ?? "";

  test("the skill page lists its files as reading pages, in SKILL.md-first order", () => {
    const skill = renderSkillPage(template, "example", "A useful skill.", "# Example\n", ["references/a b.md", "SKILL.md"]);
    expect(skill).toContain('<ul class="files" data-siblings><li><a href="/view/example/SKILL.md">SKILL.md</a></li><li><a href="/view/example/references/a%20b.md">references/a b.md</a></li></ul>');
  });

  test("Markdown renders with links resolved from the file's own directory", () => {
    const html = page("references/guide.md", text("# Guide\n\n[Next door](other.md) · [Up](../SKILL.md)\n"));
    expect(article(html)).toContain('<h2 id="guide">Guide</h2>');
    // other.md is not one of the skill's files, so it keeps its resolved URL.
    expect(html).toContain('href="https://example.org/skills/example/references/other.md"');
    expect(html).toContain('href="/view/example/SKILL.md"');
    expect(html).toContain('<a href="/skills/example/references/guide.md">Raw</a> · <a href="/txt/example/references/guide.md">Plain text</a>');
  });

  test("links to the skill's own files go to their reading pages, so the keyboard walk never dead-ends on raw bytes", () => {
    const markdown = "[Guide](references/guide.md#setup) [Run](./scripts/run.py?x=1) [Logo](assets/logo.png) ![Logo](assets/logo.png)"
      + " [Missing](references/missing.md) [Other skill](/skills/other/SKILL.md) [Abs](https://example.org/skills/example/scripts/run.py)"
      + " [Elsewhere](https://elsewhere.test/skills/example/SKILL.md) [Anchor](#top) [Bad](%E0%A4%A.md)\n";
    const rendered = renderMarkdown(markdown, "example", "https://example.org", "SKILL.md", paths);
    for (const href of ["/view/example/references/guide.md#setup", "/view/example/scripts/run.py?x=1", "/view/example/assets/logo.png",
      "https://example.org/skills/example/references/missing.md", "https://example.org/skills/other/SKILL.md",
      "/view/example/scripts/run.py", "https://elsewhere.test/skills/example/SKILL.md", "#top", "https://example.org/skills/example/%E0%A4%25A.md"]) {
      expect(rendered).toContain(`href="${href}"`);
    }
    expect(rendered).toContain('<a href="/view/example/assets/logo.png">Logo</a>');
    // Without the file list there is nothing to map, so links keep their resolved URLs.
    expect(renderMarkdown(markdown, "example", "https://example.org")).not.toContain("/view/");
    // The skill page's own instructions follow the same rule.
    const skill = renderSkillPage(template, "example", "A useful skill.", "See [the guide](references/a%20b.md).\n", ["SKILL.md", "references/a b.md"]);
    expect(skill).toContain('<a href="/view/example/references/a%20b.md">the guide</a>');
  });

  test("source is escaped, never run, and its neighbours are rel=prev and rel=next", () => {
    const html = page("scripts/run.py", text("print('</code><script>alert(1)</script>')\n"));
    expect(article(html)).toBe("<pre><code>print(&#39;&lt;/code&gt;&lt;script&gt;alert(1)&lt;/script&gt;&#39;)\n</code></pre>");
    expect(html).toContain('<a rel="prev" href="/view/example/references/guide.md">← references/guide.md</a>');
    expect(html).toContain('<a rel="next" href="/view/example/assets/logo.png">assets/logo.png →</a>');
    // The template's own /library.js is the only script on the page.
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/library.js" defer>']);
  });

  test("the first and last files have one neighbour; images show, other binaries link out", () => {
    const first = page("SKILL.md", text("# Example\n"));
    expect(first).not.toContain('rel="prev"');
    expect(first).toContain('rel="next" href="/view/example/references/guide.md"');
    const last = page("assets/blob.bin", new Uint8Array([0, 159, 146, 150]));
    expect(last).not.toContain('rel="next"');
    expect(article(last)).toContain("A binary file.");
    expect(last).not.toContain("Plain text");
    expect(article(page("assets/logo.png", new Uint8Array([137, 80, 78, 71])))).toBe('<p><img src="/skills/example/assets/logo.png" alt="assets/logo.png"></p>');
  });

  test("a text file too large to draw is linked instead", () => {
    expect(article(page("scripts/run.py", text("x".repeat(512 * 1024 + 1))))).toContain("Too large to show here (524.3 KB)");
  });

  test("hostile names and content stay text, and placeholders in content are not re-expanded", () => {
    const html = page("references/guide.md", text("{{NAME}} <img src=x onerror=alert(1)> [x](javascript:alert(1))\n"));
    expect(article(html)).toContain("{{NAME}}");
    expect(article(html)).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
    expect(() => renderFilePage(fileTemplate, "../outside", "SKILL.md", text(""), ["SKILL.md"])).toThrow("unsafe skill name");
  });

  test("the build writes a reading page beside every file, leaving the bytes alone", () => {
    const root = mkdtempSync(join(tmpdir(), "file-pages-"));
    try {
      buildSnapshot({ root: join(import.meta.dir, "fixtures"), out: join(root, "site"), baseUrl: "https://example.org" });
      const pub = join(root, "site/public");
      for (const path of ["SKILL.md", "references/FORMS.md", "scripts/extract.py", "templates/regional/eu-invoice.md"]) {
        expect(readFileSync(join(pub, "view/pdf-processing", `${path}.html`), "utf8")).toContain(`<h1>${path}</h1>`);
        expect(readFileSync(join(pub, "skills/pdf-processing", path))).toEqual(readFileSync(join(import.meta.dir, "fixtures/pdf-processing", path)));
      }
      expect(readFileSync(join(pub, "library.js"), "utf8")).toContain("library:came-from");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
