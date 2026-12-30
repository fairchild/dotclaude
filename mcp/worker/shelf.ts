/**
 * Skills that signed-in people published, in one SQLite Durable Object.
 *
 * Publishing shares a skill with nobody: only its publisher sees it until the library's owner
 * approves that version, and replacing it takes the approval away.
 *
 * A name belongs to whoever publishes it first. One object handles every write
 * in turn, so two people cannot both claim a name, and a skill's files change
 * together with the entry that lists their digests.
 */
import { createHash } from "node:crypto";
import { DurableObject } from "cloudflare:workers";

import { PUBLISHER_META_KEY, REVIEWED_META_KEY, PublishRefused, SnapshotStore, type Publisher, type SkillStore, type StoredSkill, type Submission } from "../http.ts";

const MAX_SKILLS_PER_PERSON = 100;
/**
 * Every listing reads all the entries at once, and one call to a Durable Object carries at most
 * 32 MiB. These count characters of entry JSON, which take up to two bytes each on the way.
 */
export const LISTING_LIMITS = { skill: 32 * 1024, person: 256 * 1024, everyone: 8 * 1024 * 1024 };

export interface Person { sub: string; name: string }
/** A published skill as its reviewer sees it. `version` changes whenever any of its files do. */
export interface Submitted { name: string; description: string; publisher: string; paths: string[]; updatedAt: string; version: string; approved: boolean }
const versionOf = (stored: string) => createHash("sha256").update(stored).digest("hex");
/** The rows one person may see: their own, and what was approved. */
const VISIBLE = "(owner = ? OR name IN (SELECT name FROM approvals))";
type Outcome = "created" | "replaced" | "exists" | "taken" | "full" | "listing" | "crowded" | "closed";

export class Shelf extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS skills (
      name TEXT PRIMARY KEY, owner TEXT NOT NULL, stored TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS files (
      name TEXT NOT NULL, path TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (name, path))`);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS approvals (name TEXT PRIMARY KEY, approved_at TEXT NOT NULL)");
  }

  list(reader: string): StoredSkill[] {
    const rows = this.ctx.storage.sql.exec(`SELECT stored, name IN (SELECT name FROM approvals) AS approved FROM skills WHERE ${VISIBLE} ORDER BY name`, reader);
    return [...rows].map((row) => {
      const stored = JSON.parse(String(row.stored)) as StoredSkill;
      return { ...stored, entry: { ...stored.entry, _meta: { ...stored.entry._meta, [REVIEWED_META_KEY]: Boolean(row.approved) } } };
    });
  }

  read(reader: string, name: string, path: string): Uint8Array | null {
    const [seen] = [...this.ctx.storage.sql.exec(`SELECT 1 AS seen FROM skills WHERE name = ? AND ${VISIBLE}`, name, reader)];
    return seen ? this.inspect(name, path) : null;
  }

  /** Everything published, for the reviewer alone; so are the next two. */
  submitted(): Submitted[] {
    const rows = this.ctx.storage.sql.exec("SELECT stored, updated_at, name IN (SELECT name FROM approvals) AS approved FROM skills ORDER BY updated_at");
    return [...rows].map((row) => {
      const { entry } = JSON.parse(String(row.stored)) as StoredSkill;
      const { name, description } = entry.frontmatter;
      const resources = entry.resources === "dynamic" ? [] : entry.resources;
      return {
        name, description, publisher: String(entry._meta?.[PUBLISHER_META_KEY]), updatedAt: String(row.updated_at),
        // SKILL.md first: it says what the others are for.
        paths: resources.map(({ uri }) => uri.slice(`skill://${name}/`.length)).sort((a, b) => Number(b === "SKILL.md") - Number(a === "SKILL.md")), version: versionOf(String(row.stored)), approved: Boolean(row.approved),
      };
    });
  }

  /** False when the skill is no longer the version that was read. */
  decide(name: string, version: string, approve: boolean): boolean {
    const { sql } = this.ctx.storage;
    return this.ctx.storage.transactionSync(() => {
      const [row] = [...sql.exec("SELECT stored FROM skills WHERE name = ?", name)];
      if (!row || versionOf(String(row.stored)) !== version) return false;
      if (approve) sql.exec("INSERT OR REPLACE INTO approvals (name, approved_at) VALUES (?, ?)", name, new Date().toISOString());
      else sql.exec("DELETE FROM approvals WHERE name = ?", name);
      return true;
    });
  }

  inspect(name: string, path: string): Uint8Array | null {
    const [row] = [...this.ctx.storage.sql.exec("SELECT bytes FROM files WHERE name = ? AND path = ?", name, path)];
    return row ? new Uint8Array(row.bytes as ArrayBuffer) : null;
  }

  publish(owner: string, stored: StoredSkill, files: Submission["files"], replace: boolean): Outcome {
    const { sql } = this.ctx.storage;
    const name = stored.entry.frontmatter.name;
    return this.ctx.storage.transactionSync(() => {
      const holder = this.owner(name);
      if (holder !== undefined && holder !== owner) return "taken";
      if (holder !== undefined && !replace) return "exists";
      const [{ held } = { held: 0 }] = [...sql.exec("SELECT COUNT(*) AS held FROM skills WHERE owner = ?", owner)];
      if (holder === undefined && Number(held) >= MAX_SKILLS_PER_PERSON) return "full";
      const entry = JSON.stringify(stored);
      const others = (where: string, ...bindings: string[]) =>
        Number([...sql.exec(`SELECT COALESCE(SUM(LENGTH(stored)), 0) AS size FROM skills WHERE name != ?${where}`, name, ...bindings)][0]!.size);
      if (entry.length > LISTING_LIMITS.skill) return "listing";
      if (others(" AND owner = ?", owner) + entry.length > LISTING_LIMITS.person) return "crowded";
      if (others("") + entry.length > LISTING_LIMITS.everyone) return "closed";
      sql.exec("DELETE FROM files WHERE name = ?", name);
      sql.exec("DELETE FROM approvals WHERE name = ?", name);
      sql.exec("INSERT OR REPLACE INTO skills (name, owner, stored, updated_at) VALUES (?, ?, ?, ?)",
        name, owner, entry, new Date().toISOString());
      for (const { path, bytes } of files) {
        sql.exec("INSERT INTO files (name, path, bytes) VALUES (?, ?, ?)", name, path, bytes.slice().buffer);
      }
      return holder === undefined ? "created" : "replaced";
    });
  }

  /** False when this person has no skill of that name, whoever else might. */
  unpublish(owner: string, name: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      if (this.owner(name) !== owner) return false;
      this.ctx.storage.sql.exec("DELETE FROM files WHERE name = ?", name);
      this.ctx.storage.sql.exec("DELETE FROM approvals WHERE name = ?", name);
      this.ctx.storage.sql.exec("DELETE FROM skills WHERE name = ?", name);
      return true;
    });
  }

  private owner(name: string): string | undefined {
    const [row] = [...this.ctx.storage.sql.exec("SELECT owner FROM skills WHERE name = ?", name)];
    return row && String(row.owner);
  }
}

/** The Durable Object's methods as its stub exposes them. */
export type ShelfStub = {
  [Method in "list" | "read" | "submitted" | "decide" | "inspect" | "publish" | "unpublish"]: (...args: Parameters<Shelf[Method]>) => Promise<ReturnType<Shelf[Method]>>;
};

export async function shelfStore(shelf: ShelfStub, { sub }: Person): Promise<SkillStore> {
  return new SnapshotStore(await shelf.list(sub), (name, path) => shelf.read(sub, name, path));
}

const REFUSALS: Record<Exclude<Outcome, "created" | "replaced">, (name: string) => string> = {
  taken: (name) => `Someone else published a skill named ${name}. Choose another name.`,
  exists: (name) => `You already published ${name}. Confirm with the user, then publish again with replace set to true.`,
  full: () => `You have ${MAX_SKILLS_PER_PERSON} published skills, the most allowed. Unpublish one first.`,
  listing: () => "The skill's frontmatter and file paths take up too much room in the listing. Use fewer files or shorter paths.",
  crowded: () => "Your skills take up all the listing room one person can have. Unpublish one first, or use fewer files.",
  closed: () => "The library has no room for more published skills right now.",
};

/** Publishes as one person. `reserved` names belong to the reviewed library. */
export function shelfPublisher(shelf: ShelfStub, person: Person, reserved: (name: string) => boolean): Publisher {
  return {
    async publish({ name, entry, files }, replace) {
      if (reserved(name)) throw new PublishRefused(`The library already has a skill named ${name}. Choose another name.`);
      const stored: StoredSkill = { tier: "portable", entry: { ...entry, _meta: { ...entry._meta, [PUBLISHER_META_KEY]: person.name } } };
      const outcome = await shelf.publish(person.sub, stored, files, replace);
      if (outcome !== "created" && outcome !== "replaced") throw new PublishRefused(REFUSALS[outcome](name));
      return outcome;
    },
    async unpublish(name) {
      if (!await shelf.unpublish(person.sub, name)) throw new PublishRefused(`You have no published skill named ${JSON.stringify(name.slice(0, 64))}.`);
    },
  };
}
