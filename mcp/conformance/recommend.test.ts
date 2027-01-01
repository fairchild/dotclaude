/** Which skills a task gets, over the library as the hosted service serves it, and what the two reading tools answer. */
import { describe, expect, jest, test } from "bun:test";
import { join } from "node:path";

import { FsStore } from "../core/fs-store.ts";
import { READING_TOOLS, callReadingTool, type Library } from "../core/reading-tools.ts";
import { deterministicRankers, recommend, type Ranker } from "../core/recommend.ts";
import { PUBLISHER_META_KEY, REVIEWED_META_KEY } from "../core/types.ts";
import { CASES } from "./recommend-cases.ts";

const store = new FsStore(join(import.meta.dir, "../../skills"), () => {});
const skills = store.skills().filter(({ tier }) => tier === "portable");
const library: Library = { skills, read: (name, path) => store.read(name, path) };
const names = async (task: string, limit = 3, rankers?: readonly Ranker[]) => (await recommend(task, skills, limit, rankers)).map(({ name }) => name);
const call = async (tool: string, input: unknown, from = library) => {
  const { content, isError, structuredContent } = await callReadingTool(tool, input, from);
  return { texts: content.map((c) => (c as { text: string }).text), refused: isError === true, found: (structuredContent as any)?.skills };
};

describe("ranking", () => {
  test("the right skill comes first for most tasks, and unrelated ones rarely get an answer", async () => {
    const answers = await Promise.all(CASES.map(async ({ task, want }) => ({ task, want, got: await names(task) })));
    const fitting = answers.filter(({ want }) => want.length);
    const first = fitting.filter(({ want, got }) => want.includes(got[0]!));
    const missed = fitting.filter(({ want, got }) => !got.some((name) => want.includes(name)));
    const unrelated = answers.filter(({ want }) => !want.length);
    const noisy = unrelated.filter(({ got }) => got.length);
    if (process.env.RANKING) console.log({ tasks: fitting.length, first: first.length, missed, unrelated: unrelated.length, noisy });
    // Limits a little looser than what the rankers reach. Tighten them with a better ranker.
    expect(first.length / fitting.length).toBeGreaterThanOrEqual(0.75);
    expect(missed.length / fitting.length).toBeLessThanOrEqual(0.1);
    expect(noisy.length / unrelated.length).toBeLessThanOrEqual(0.35);
  });

  test("the same task always gets the same answer", async () => {
    const task = "review this pull request";
    expect(await recommend(task, skills, 10)).toEqual(await recommend(task, skills, 10));
  });

  test("a store can update an entry's description or name in place", async () => {
    const entry = { uri: "skill://studio/SKILL.md", frontmatter: { name: "studio", description: "Edit an image." }, resources: [] };
    const find = (task: string) => recommend(task, [{ tier: "portable", entry }], 1);
    expect(await find("picture")).toHaveLength(1);

    entry.frontmatter.description = "Edit audio.";
    expect(await find("image")).toEqual([]);
    expect(await find("speech")).toHaveLength(1);

    entry.frontmatter.name = "recorder";
    entry.uri = "skill://recorder/SKILL.md";
    expect(await find("studio")).toEqual([]);
    expect(await find("recorder")).toMatchObject([{ name: "recorder" }]);
  });

  test("what a skill says it is not for doesn't attract the task", async () => {
    const skill = (name: string, description: string) => ({ tier: "portable" as const, entry: { uri: `skill://${name}/SKILL.md`, frontmatter: { name, description }, resources: [] } });
    const found = await recommend("translate a novel", [skill("prose", "Edits essays. Not for translating a novel."), skill("polyglot", "Translates a novel.")], 5);
    expect(found.map(({ name }) => name)).toEqual(["polyglot"]);
  });
});

test("a superseded skill isn't suggested, but can still be read", async () => {
  const old = skills.filter(({ entry }) => (entry.frontmatter.metadata as any)?.status === "superseded").map(({ entry }) => entry.frontmatter.name);
  expect(old.length).toBeGreaterThan(0);
  for (const name of old) {
    expect(await names(name, 10)).not.toContain(name);
    expect((await call("read_skill", { name })).refused).toBe(false);
  }
});

test("accents don't change what a task matches", async () => {
  const polish = { tier: "portable" as const, entry: { uri: "skill://polish/SKILL.md", frontmatter: { name: "polish", description: "Improves a resume before applying." }, resources: [] } };
  expect(await recommend("improve my résumé", [polish], 5)).toEqual(await recommend("improve my resume", [polish], 5));
  expect(await recommend("résumé", [polish], 5)).toHaveLength(1);
});

describe("adding a ranker", () => {
  const meaning: Ranker = { name: "meaning", trust: 0.9, rank: async () => [{ name: "macos-agent-pressure", score: 0.9, reason: "It frees up a busy Mac." }, { name: "invented", score: 1 }] };

  test("one that understands more finds what words miss, and one that fails changes nothing", async () => {
    const task = "everything has ground to a halt";
    expect(await names(task)).not.toContain("macos-agent-pressure");
    const [best, ...rest] = await recommend(task, skills, 5, [...deterministicRankers, meaning]);
    expect(best).toMatchObject({ name: "macos-agent-pressure", reason: "It frees up a busy Mac." });
    expect(rest.map(({ name }) => name)).not.toContain("invented");

    const down: Ranker = { name: "down", trust: 1, rank: () => { throw new Error("offline"); } };
    expect(await names("review this pull request", 5, [down, ...deterministicRankers])).toEqual(await names("review this pull request", 5));
  });

  test("one that answers badly or never is skipped", async () => {
    const task = "review this pull request";
    const alone = await recommend(task, skills, 5);
    for (const answer of [undefined, {}, [null], new Promise(() => {})]) {
      const bad = { name: "bad", trust: 1, rank: () => answer } as unknown as Ranker;
      expect(await recommend(task, skills, 5, [bad, ...deterministicRankers])).toEqual(alone);
    }
  });

  test("a ranker's three seconds include work before its first await", async () => {
    jest.useFakeTimers();
    try {
      const slow: Ranker = {
        name: "slow", trust: 1,
        async rank() {
          jest.advanceTimersByTime(500);
          await new Promise((resolve) => setTimeout(resolve, 2700));
          return [{ name: "release", score: 1 }];
        },
      };
      const result = names("x", 1, [slow]);
      jest.advanceTimersByTime(2700);
      expect(await result).toEqual([]);
    } finally { jest.useRealTimers(); }
  });

  test("trust caps a ranker, even one that repeats itself or states no usable trust", async () => {
    const eager = (trust: number): Ranker => ({ name: "eager", trust, rank: () => Array(10).fill({ name: "release", score: 1 }) });
    expect((await recommend("x", skills, 5, [eager(0.5)]))).toEqual([{ name: "release", score: 0.5 }]);
    expect(await recommend("x", skills, 5, [eager(Number.NaN)])).toEqual([]);
  });

  test("a score outside 0 to 1 can't break the others", async () => {
    const wild: Ranker = { name: "wild", trust: 1, rank: () => [{ name: "release", score: 40 }, { name: "copy-review", score: Number.NaN }] };
    const task = "review the copy on a page";
    const found = await recommend(task, skills, 10, [...deterministicRankers, wild]);
    expect(found[0]).toMatchObject({ name: "release", score: 1 });
    expect(found.slice(1)).toEqual((await recommend(task, skills, 9)));
  });
});

describe("recommend_skills", () => {
  test("answers with what a client needs to choose and open a skill, as text and as structure", async () => {
    const { texts, found } = await call("recommend_skills", { task: "get my pull request ready to merge", limit: 2 });
    expect(found.length).toBeLessThanOrEqual(2);
    expect(found[0]).toEqual({ name: "pr-closeout", score: expect.any(Number), reason: expect.any(String), description: expect.any(String), uri: "skill://pr-closeout/SKILL.md" });
    expect(JSON.parse(texts[0]!)).toEqual({ skills: found });
    expect((await call("recommend_skills", { task: "get my pull request ready to merge", reasons: false })).found[0]).not.toHaveProperty("reason");
  });

  test("says who published a skill nobody reviewed", async () => {
    const published = { tier: "portable" as const, entry: { uri: "skill://sourdough/SKILL.md", frontmatter: { name: "sourdough", description: "Bakes sourdough bread." }, resources: [], _meta: { [PUBLISHER_META_KEY]: "Ada" } } };
    const { found } = await call("recommend_skills", { task: "bake sourdough bread" }, { ...library, skills: [...skills, published] });
    expect(found[0]).toMatchObject({ name: "sourdough", publisher: "Ada" });
    const approved = { ...published, entry: { ...published.entry, _meta: { ...published.entry._meta, [REVIEWED_META_KEY]: true } } };
    expect((await call("recommend_skills", { task: "bake sourdough bread" }, { ...library, skills: [approved] })).found[0]).not.toHaveProperty("publisher");
  });

  test("refuses a missing, blank or oversized task and an unknown argument", async () => {
    for (const input of [undefined, { task: "  " }, { task: "x".repeat(2001) }, { task: "x", limit: 0 }, { task: "x", extra: 1 }]) {
      expect((await call("recommend_skills", input)).refused).toBe(true);
    }
  });
});

describe("read_skill", () => {
  const large = skills.find(({ entry }) => entry.resources !== "dynamic" && entry.resources.length > 1)!;
  const name = large.entry.frontmatter.name;

  test("opens SKILL.md, names the other files, and reads one of them", async () => {
    const { texts } = await call("read_skill", { name });
    expect(texts[0]).toBe(new TextDecoder().decode((await store.read(name, "SKILL.md"))!));
    const path = texts[1]!.slice(`Other files in ${name}: `.length).split(", ").find((file) => file.endsWith(".md"))!;
    expect((await call("read_skill", { name, path })).texts).toEqual([new TextDecoder().decode((await store.read(name, path))!)]);
  });

  test("says a member's skill is unreviewed before showing its text", async () => {
    const entry = { ...large.entry, _meta: { [PUBLISHER_META_KEY]: "Ada" } };
    const { texts } = await call("read_skill", { name }, { ...library, skills: [{ ...large, entry }] });
    expect(texts[0]).toBe("Ada published this skill. Nobody has reviewed it.");
    const approved = { ...entry, _meta: { ...entry._meta, [REVIEWED_META_KEY]: true } };
    expect((await call("read_skill", { name }, { ...library, skills: [{ ...large, entry: approved }] })).texts[0]).toBe("Ada published this skill. The library's owner approved it.");
  });

  test("refuses unknown skills and any path the manifest doesn't list", async () => {
    expect((await call("read_skill", { name: "no-such-skill" })).refused).toBe(true);
    for (const path of ["../../README.md", "/etc/passwd", "nope.md", "."]) expect((await call("read_skill", { name, path })).refused).toBe(true);
  });

  test("a binary or very large file is pointed to, not returned", async () => {
    const file = (path: string, size: number) => ({ uri: `skill://blob/${path}`, digest: `sha256:${"0".repeat(64)}`, size });
    const blob = { tier: "portable" as const, entry: { uri: "skill://blob/SKILL.md", frontmatter: { name: "blob", description: "" }, resources: [file("a.bin", 2), file("b.txt", 1 << 20)] } };
    const from: Library = { skills: [blob], read: () => new Uint8Array([0xff, 0xfe]) };
    expect(await call("read_skill", { name: "blob", path: "a.bin" }, from)).toMatchObject({ refused: true, texts: [expect.stringContaining("isn't text")] });
    expect(await call("read_skill", { name: "blob", path: "b.txt" }, from)).toMatchObject({ refused: true, texts: [expect.stringContaining("too large")] });
  });
});

test("the tools read well where an app cuts their descriptions short", () => {
  for (const { title, description } of READING_TOOLS) {
    expect(title).toMatch(/^[A-Z][a-z]+ [a-z]+$/);
    expect(description!.length).toBeLessThanOrEqual(36);
  }
});
