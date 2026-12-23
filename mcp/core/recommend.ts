/**
 * Which skills fit a task.
 *
 * Several rankers each judge the whole catalog and their scores are combined,
 * so a better one can join later without replacing what works. The two here are
 * deterministic and need no network: the task's words, and words related to
 * them. An embedding or a language model joins as another Ranker, through
 * `createSkillsServer`'s `rankers`.
 */
import type { StoredSkill } from "./store.ts";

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
  /** Skills left out score 0. A ranker that throws is skipped, so one outage can't take recommendations down. */
  rank(task: string, skills: StoredSkill[]): Match[] | Promise<Match[]>;
}

const STOP = new Set(("a about after all am an and any are as at be been before being but by can could did do does doing done for from get " +
  "go going had has have having he help her here him his how i if in into is it its just let like ll me more my need no not now of off " +
  "on once one only or other our out over own please re s she should so some such t than that the their them then there these they thing " +
  "this those through to too up us use used user using ve very via want was we were what when where which while who why will with would you your").split(" "));

/** Folds the common English endings together: "merging", "merged" and "merges" become one word. */
export function stem(word: string): string {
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
  return (text.toLowerCase().normalize("NFKD").replace(/['’]s\b/g, "").match(/[\p{L}\p{N}]+/gu) ?? [])
    .flatMap((said) => (SAME.get(said) ?? said).split(" ").map((word) => ({ stem: stem(word), said: word })))
    .filter(({ said }) => said.length > 1 && !STOP.has(said));
}

/** "Not for X" and "Do not use when Y" name what a skill is wrong for, so they must not attract X and Y. */
const positive = (description: string) =>
  description.split(/(?<=[.!?;])\s+/).filter((s) => !/^(?:not\b|do not\b|don't\b|never\b|skip\b)/i.test(s)).join(" ");

const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** BM25F over name and description, turned into the share of the task's meaning that a skill covers. */
export const wordRanker: Ranker = {
  name: "words",
  trust: 1,
  rank(task, skills) {
    const asked = [...new Map(words(task).map((w) => [w.stem, w])).values()];
    const docs = skills.map(({ entry }) => {
      const name = words(entry.frontmatter.name.replaceAll("-", " "));
      const body = words(positive(entry.frontmatter.description));
      const counts = new Map<string, number>();
      const add = (list: Word[], weight: number) => list.forEach((w) => counts.set(w.stem, (counts.get(w.stem) ?? 0) + weight));
      add(name, 3);
      add(body, 1);
      return { name: entry.frontmatter.name, counts, length: 3 * name.length + body.length };
    });
    const average = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
    const rarity = new Map(asked.map((w) => {
      const holding = docs.filter((d) => d.counts.has(w.stem)).length;
      return [w.stem, Math.log(1 + (docs.length - holding + 0.5) / (holding + 0.5))];
    }));
    const total = [...rarity.values()].reduce((a, b) => a + b, 0) || 1;
    return docs.flatMap((doc) => {
      const hits = asked.filter((w) => doc.counts.has(w.stem));
      if (!hits.length) return [];
      const score = hits.reduce((sum, w) => {
        const count = doc.counts.get(w.stem)!;
        return sum + rarity.get(w.stem)! * (count / (count + 0.6 * (0.4 + 0.6 * doc.length / average)));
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

/** The word ranker again, asked in the words the task could have used instead. */
export const relatedRanker: Ranker = {
  name: "related words",
  trust: 0.5,
  rank(task, skills) {
    const asked = [...new Map(words(task).map((w) => [w.stem, w])).values()];
    const docs = skills.map(({ entry }) => ({
      name: entry.frontmatter.name,
      stems: new Map(words(`${entry.frontmatter.name.replaceAll("-", " ")} ${positive(entry.frontmatter.description)}`).map((w) => [w.stem, w.said])),
    }));
    return docs.flatMap(({ name, stems }) => {
      const pairs = asked.flatMap((w) => {
        if (stems.has(w.stem)) return [{ w, found: w.said, direct: true }];
        const group = RELATED.find((g) => g.has(w.stem));
        const other = group && [...group].find((s) => stems.has(s));
        return other ? [{ w, found: stems.get(other)!, direct: false }] : [];
      });
      const indirect = pairs.filter((p) => !p.direct);
      if (!indirect.length) return [];
      return [{ name, score: pairs.length / asked.length, reason: `Related: ${list(indirect.map((p) => `“${p.w.said}” and “${p.found}”`))}.` }];
    });
  },
};

export const deterministicRankers: readonly Ranker[] = [wordRanker, relatedRanker];

/** Below this, a match is usually one incidental word. */
const FLOOR = 0.2;

/**
 * Best first; empty when nothing fits. Scores combine as independent evidence,
 * 1 - (1 - a)(1 - b): agreement raises a skill, and a ranker with nothing to
 * say lowers none. Ties go to catalog order, so the same task and catalog
 * always give the same answer while every ranker is deterministic.
 */
export async function recommend(task: string, skills: StoredSkill[], limit: number, rankers = deterministicRankers): Promise<Match[]> {
  const judged = await Promise.allSettled(rankers.map(async (ranker) => ({ trust: ranker.trust, matches: await ranker.rank(task, skills) })));
  const combined = new Map(skills.map(({ entry }) => [entry.frontmatter.name, { score: 0, strongest: 0, reason: undefined as string | undefined }]));
  for (const result of judged) {
    if (result.status === "rejected") continue;
    for (const { name, score, reason } of result.value.matches) {
      const skill = combined.get(name);
      if (!skill) continue; // a model can name a skill that isn't here
      const share = result.value.trust * Math.min(1, Math.max(0, score || 0));
      skill.score = 1 - (1 - skill.score) * (1 - share);
      if (reason && share > skill.strongest) Object.assign(skill, { strongest: share, reason });
    }
  }
  return [...combined]
    .filter(([, { score }]) => score >= FLOOR)
    .sort(([, a], [, b]) => b.score - a.score)
    .slice(0, limit)
    .map(([name, { score, reason }]) => ({ name, score: Math.round(score * 100) / 100, ...(reason ? { reason } : {}) }));
}
