/**
 * Which skills fit a task.
 *
 * Several rankers each judge the whole catalog and their scores are combined,
 * so a better one can join later without replacing what works. The two here are
 * deterministic and need no network: the task's words, and words related to
 * them. An embedding or a language model joins as another Ranker, through
 * `createSkillsServer`'s `rankers`.
 */
import { isSuperseded } from "./entry.ts";
import type { StoredSkill } from "./store.ts";
import { withTimeout } from "./timeout.ts";
import type { SkillEntry } from "./types.ts";

export interface Match {
  name: string;
  /** 0 to 1: how much of the task this ranker thinks the skill covers. */
  score: number;
  /** One short sentence. The strongest ranker's reason is the one shown. */
  reason?: string;
}

export interface Ranker {
  name: string;
  /** 0 to 1. Scales this ranker's scores, so it caps what the ranker can contribute alone. */
  trust: number;
  /** Skills left out score 0. A ranker that throws, answers badly or takes too long is skipped, so one outage can't take recommendations down. */
  rank(task: string, skills: readonly StoredSkill[]): Match[] | Promise<Match[]>;
}

const STOP = new Set(("a about after all am an and any are as at be been before being but by can could did do does doing done for from get " +
  "go going had has have having he help her here him his how i if in into is it its just let like ll me more my need no not now of off " +
  "on once one only or other our out over own please re s she should so some such t than that the their them then there these they thing " +
  "this those through to too up us use used user using ve very via want was we were what when where which while who why will with would you your").split(" "));

/** Folds the common English endings together: "merging", "merged" and "merges" become one word. */
function stem(word: string): string {
  if (word.length <= 3) return word;
  let w = word.replace(/ies$/, "y").replace(/(ss|sh|ch|x)es$/, "$1").replace(/([^su])s$/, "$1");
  const cut = w.replace(/(?:ing|ed|er|ers|ment|ation|ion)$/, "");
  if (cut !== w && cut.length >= 3 && /[aeiouy]/.test(cut)) w = cut.replace(/([^aeiouls])\1$/, "$1");
  return w.length > 3 ? w.replace(/e$/, "") : w;
}

/** Different words for one thing in this field, whichever side uses which. */
const SAME = new Map(Object.entries({
  pr: "pull request", prs: "pull request", ci: "continuous integration", repo: "repository", repos: "repository",
  docs: "documentation", deps: "dependencies", config: "configuration", app: "application", apps: "application",
}));

interface Word { stem: string; said: string }
function words(text: string): Word[] {
  return (text.toLowerCase().normalize("NFKD").replace(/\p{Script=Latin}\p{M}+/gu, (letter) => letter[0]!).replace(/['’]s\b/g, "").match(/[\p{L}\p{N}]+/gu) ?? [])
    .flatMap((said) => (SAME.get(said) ?? said).split(" ").map((word) => ({ stem: stem(word), said: word })))
    .filter(({ said }) => said.length > 1 && !STOP.has(said));
}

/** Sentences like "Not for X" and "Do not use when Y" name what a skill is wrong for, so they must not attract X and Y. */
const positive = (description: string) =>
  description.split(/(?<=[.!?;])\s+/).filter((s) => !/^(?:not\b|do not\b|don't\b|never\b|skip\b)/i.test(s)).join(" ");

interface EntryWords { name: Word[]; body: Word[] }

/** Rankers share an entry's words until the store changes either source string, even in place. */
const tokenised = new WeakMap<SkillEntry, { name: string; description: string; tokens: EntryWords }>();
function wordsOf(entry: SkillEntry): EntryWords {
  const { name, description } = entry.frontmatter;
  const cached = tokenised.get(entry);
  if (cached && cached.name === name && cached.description === description) return cached.tokens;
  const tokens = { name: words(name), body: words(positive(description)) };
  tokenised.set(entry, { name, description, tokens });
  return tokens;
}

/** Words that fit any task. "Fix" alone doesn't make a bike repair a job for a skill that fixes builds, nor "app" a job for one about GitHub Apps. */
const GENERIC = new Set("add application build change check clean create draw find fix generate look make move plan run set start test work write".split(" ").map(stem));

/** How telling a word is: high when few skills hold it, highest when none does, and halved for a generic verb. */
const telling = (word: string, holding: number, skills: number) =>
  Math.log(1 + (skills - holding + 0.5) / (holding + 0.5)) * (GENERIC.has(word) ? 0.5 : 1);

const distinct = (task: string) => [...new Map(words(task).map((w) => [w.stem, w])).values()];

const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** BM25F over name and description, turned into the share of the task's meaning that a skill covers. */
const wordRanker: Ranker = {
  name: "words",
  trust: 1,
  rank(task, skills) {
    const asked = distinct(task);
    const docs = skills.map(({ entry }) => {
      const { name, body } = wordsOf(entry);
      const counts = new Map<string, number>();
      const add = (list: Word[], weight: number) => list.forEach((w) => counts.set(w.stem, (counts.get(w.stem) ?? 0) + weight));
      add(name, 3);
      add(body, 1);
      return { name: entry.frontmatter.name, counts, length: 3 * name.length + body.length };
    });
    const average = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
    const weight = new Map(asked.map((w) => [w.stem, telling(w.stem, docs.filter((d) => d.counts.has(w.stem)).length, docs.length)]));
    const total = [...weight.values()].reduce((a, b) => a + b, 0) || 1;
    return docs.flatMap((doc) => {
      const hits = asked.filter((w) => doc.counts.has(w.stem));
      if (!hits.length) return [];
      const score = hits.reduce((sum, w) => {
        const count = doc.counts.get(w.stem)!;
        return sum + weight.get(w.stem)! * (count / (count + 0.6 * (0.4 + 0.6 * doc.length / average)));
      }, 0) / total;
      return [{ name: doc.name, score, reason: `Matches ${list(hits.map((w) => `“${w.said}”`))}.` }];
    });
  },
};

/** Everyday words beside the ones skill authors tend to write. General vocabulary, not per-skill tuning. */
const RELATED = [
  "laptop computer mac macos machine", "slow sluggish hang stall lag pressure memory cpu load",
  "picture image photo illustration drawing", "diagram flowchart chart visual", "write writing draft prose paragraph text wording",
  "article document documentation doc page", "loud aloud speak voice audio speech listen", "transcribe dictation transcript",
  "delete remove clean cleanup prune sweep retire", "checkout worktree branch", "bump upgrade update outdated",
  "deploy ship publish launch host", "bug error failure broken crash", "test check verify validate", "review inspect audit look",
  "spend spent usage cost activity statistics", "resume continue catchup", "handoff hand transfer pass",
  "tomorrow later next", "message mail email notify", "phone iphone ios mobile", "website web site browser",
  "decision adr record", "lesson mistake retrospective postmortem", "idea concept brainstorm", "setting configuration preference permission",
  "summarise summarize summary extract", "make create build generate", "pin lock",
].map((group) => new Set(group.split(" ").map(stem)));

/** The word ranker's idea again, counting a word as present when the skill uses a related one. */
const relatedRanker: Ranker = {
  name: "related words",
  trust: 0.5,
  rank(task, skills) {
    const docs = skills.map(({ entry }) => {
      const { name, body } = wordsOf(entry);
      return { name: entry.frontmatter.name, stems: new Map([...name, ...body].map((w) => [w.stem, w.said])) };
    });
    const asked = distinct(task).map((w) => {
      const group = [w.stem, ...(RELATED.find((g) => g.has(w.stem)) ?? [])];
      return { ...w, group, weight: telling(w.stem, docs.filter(({ stems }) => group.some((s) => stems.has(s))).length, docs.length) };
    });
    const total = asked.reduce((sum, { weight }) => sum + weight, 0) || 1;
    return docs.flatMap(({ name, stems }) => {
      const hits = asked.flatMap((w) => {
        const found = w.group.find((s) => stems.has(s));
        return found ? [{ ...w, direct: found === w.stem, found: stems.get(found)! }] : [];
      });
      const indirect = hits.filter(({ direct }) => !direct);
      if (!indirect.length) return [];
      const score = hits.reduce((sum, { weight }) => sum + weight, 0) / total;
      return [{ name, score, reason: `Related: ${list(indirect.map(({ said, found }) => `“${said}” and “${found}”`))}.` }];
    });
  },
};

export const deterministicRankers: readonly Ranker[] = [wordRanker, relatedRanker];

/** Below this, a match is usually one incidental word. Set by measuring against recommend-cases.ts. */
const FLOOR = 0.17;

const RANKER_DEADLINE_MS = 3000;
const share = (n: unknown) => typeof n === "number" ? Math.min(1, Math.max(0, n || 0)) : 0;

/** One ranker's best match for each skill, scaled by its trust. Rejects if the ranker fails, answers badly or is late. */
async function judge(ranker: Ranker, task: string, skills: readonly StoredSkill[]): Promise<Map<string, Match>> {
  const best = new Map<string, Match>();
  const matches = await withTimeout(() => ranker.rank(task, skills), RANKER_DEADLINE_MS, "too slow");
  for (const { name, score, reason } of matches) {
    const scaled = share(ranker.trust) * share(score);
    if (scaled > (best.get(name)?.score ?? 0)) best.set(name, { name, score: scaled, ...(reason ? { reason } : {}) });
  }
  return best;
}

/**
 * Best first; empty when nothing scores high enough. Scores combine as independent evidence,
 * 1 - (1 - a)(1 - b): agreement raises a skill, and a ranker with nothing to
 * say lowers none. Ties go to catalog order, so the same task and catalog
 * always give the same answer while every ranker is deterministic.
 */
export async function recommend(task: string, skills: readonly StoredSkill[], limit: number, rankers = deterministicRankers): Promise<Match[]> {
  const judged = (await Promise.allSettled(rankers.map((ranker) => judge(ranker, task, skills))))
    .flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  // From the catalog, not the rankers: a model can name a skill that isn't here.
  return skills.filter(({ entry }) => !isSuperseded(entry)).map(({ entry: { frontmatter: { name } } }) => {
    const matches = judged.flatMap((best) => best.get(name) ?? []);
    const score = 1 - matches.reduce((missed, match) => missed * (1 - match.score), 1);
    const reason = matches.filter((match) => match.reason).sort((a, b) => b.score - a.score)[0]?.reason;
    return { name, score, ...(reason ? { reason } : {}) };
  })
    .filter(({ score }) => score >= FLOOR)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((match) => ({ ...match, score: Math.round(match.score * 100) / 100 }));
}
