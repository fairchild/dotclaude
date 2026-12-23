/**
 * The store boundary that keeps the method handlers transport-agnostic: the
 * stdio binding reads a live filesystem and can rescan; the Worker binding
 * serves a prebuilt snapshot where refresh is identity. Handlers never touch
 * the filesystem directly.
 */
import type { Portability, SkillEntry } from "./types.ts";

export interface StoredSkill {
  entry: SkillEntry;
  tier: Portability;
}

export interface SkillStore {
  skills(): StoredSkill[];
  /** Bytes of one skill file, or null when it does not exist. */
  read(name: string, rel: string): Promise<Uint8Array | null> | Uint8Array | null;
  /** Point-in-time re-observation of one skill; a snapshot store returns the entry unchanged. */
  refresh(name: string): SkillEntry | { error: string };
}

/**
 * A prebuilt snapshot: entries from a build-time manifest, content through an
 * asset fetcher (Workers static assets, or anything else addressable by
 * skill-relative path). A deployed snapshot cannot drift from its manifest,
 * so refresh returns the entry as built.
 */
export class SnapshotStore implements SkillStore {
  constructor(
    private entries: StoredSkill[],
    private fetchAsset: (name: string, rel: string) => Promise<Uint8Array | null>,
  ) {}

  skills(): StoredSkill[] {
    return this.entries;
  }

  read(name: string, rel: string): Promise<Uint8Array | null> {
    if (!this.entries.some((s) => s.entry.frontmatter.name === name)) return Promise.resolve(null);
    return this.fetchAsset(name, rel);
  }

  refresh(name: string): SkillEntry | { error: string } {
    const skill = this.entries.find((s) => s.entry.frontmatter.name === name);
    return skill ? skill.entry : { error: "unknown skill" };
  }
}

/** Several stores as one catalog. Where two hold the same name, the earlier store's skill is the one served. */
export class LayeredStore implements SkillStore {
  constructor(private layers: SkillStore[]) {}

  private owner(name: string): SkillStore | undefined {
    return this.layers.find((layer) => layer.skills().some((s) => s.entry.frontmatter.name === name));
  }

  skills(): StoredSkill[] {
    const seen = new Set<string>();
    return this.layers.flatMap((layer) => layer.skills()).filter(({ entry }) =>
      !seen.has(entry.frontmatter.name) && seen.add(entry.frontmatter.name));
  }

  read(name: string, rel: string): Promise<Uint8Array | null> | Uint8Array | null {
    return this.owner(name)?.read(name, rel) ?? null;
  }

  refresh(name: string): SkillEntry | { error: string } {
    return this.owner(name)?.refresh(name) ?? { error: "unknown skill" };
  }
}
