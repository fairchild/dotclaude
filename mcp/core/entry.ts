/** What makes a SKILL.md servable, shared by the directory scan and by publishing. */
import { createHash } from "node:crypto";
import { parse as parseYaml } from "yaml";

import { PORTABILITY_META_KEY, type Portability, type SkillEntry, type SkillResource, skillUri } from "./types.ts";

export function isSkillName(name: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(name)?.[0] === name;
}

function parseFrontmatter(source: string): Record<string, unknown> | null {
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
  return { frontmatter: frontmatter as SkillEntry["frontmatter"] };
}

/** A file's digest as entries carry it. */
export const digestOf = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export const skillResource = (name: string, path: string, bytes: Uint8Array): SkillResource =>
  ({ uri: skillUri(name, path), digest: digestOf(bytes), size: bytes.length });

export function skillEntry(frontmatter: SkillEntry["frontmatter"], resources: SkillResource[]): { entry: SkillEntry; tier: Portability } {
  const metadata = (frontmatter.metadata ?? {}) as Record<string, unknown>;
  const tier = metadata.portability === "machine-bound" ? "machine-bound" : "portable";
  return { tier, entry: { uri: skillUri(frontmatter.name, "SKILL.md"), frontmatter, resources, _meta: { [PORTABILITY_META_KEY]: tier } } };
}

/** Another skill does this one's job now. It can still be read by name, but nothing should suggest it. */
export const isSuperseded = ({ frontmatter }: Pick<SkillEntry, "frontmatter">): boolean =>
  (frontmatter.metadata as Record<string, unknown> | undefined)?.status === "superseded";
