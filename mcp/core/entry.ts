/** What makes a SKILL.md servable, shared by the directory scan and by publishing. */
import { parse as parseYaml } from "yaml";

import { PORTABILITY_META_KEY, type Portability, type SkillEntry, type SkillResource, skillUri } from "./types.ts";

export function isSkillName(name: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(name)?.[0] === name;
}

export function parseFrontmatter(source: string): Record<string, unknown> | null {
  if (!source.startsWith("---")) return null;
  const end = source.indexOf("\n---", 3);
  if (end === -1) return null;
  let parsed: unknown;
  try {
    parsed = parseYaml(source.slice(3, end + 1));
  } catch {
    return null; // a live directory holds skills this server did not author
  }
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
}

export function checkFrontmatter(source: string): { frontmatter: SkillEntry["frontmatter"] } | { reason: string } {
  const frontmatter = parseFrontmatter(source);
  if (!frontmatter) return { reason: "SKILL.md has no YAML frontmatter" };
  if (typeof frontmatter.name !== "string" || typeof frontmatter.description !== "string") {
    return { reason: "frontmatter missing required name/description" };
  }
  if (!isSkillName(frontmatter.name)) return { reason: "unsafe skill name" };
  return { frontmatter: frontmatter as SkillEntry["frontmatter"] };
}

export function skillEntry(name: string, frontmatter: SkillEntry["frontmatter"], resources: SkillResource[]): { entry: SkillEntry; tier: Portability } {
  const metadata = (frontmatter.metadata ?? {}) as Record<string, unknown>;
  const tier = metadata.portability === "machine-bound" ? "machine-bound" : "portable";
  return { tier, entry: { uri: skillUri(name, "SKILL.md"), frontmatter, resources, _meta: { [PORTABILITY_META_KEY]: tier } } };
}
