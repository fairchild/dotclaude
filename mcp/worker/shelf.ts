/**
 * Skills that signed-in people published, in one SQLite Durable Object.
 *
 * A name belongs to whoever publishes it first. One object handles every write
 * in turn, so two people cannot both claim a name, and a skill's files change
 * together with the entry that lists their digests.
 */
import { DurableObject } from "cloudflare:workers";

import { PublishRefused, SnapshotStore, type Publisher, type SkillStore, type StoredSkill, type Submission } from "../http.ts";

const MAX_SKILLS_PER_PERSON = 100;
/**
 * Every listing reads all the entries at once, and one call to a Durable Object carries at most
 * 32 MiB. These count characters of entry JSON, which take up to two bytes each on the way.
 */
export const LISTING_LIMITS = { skill: 32 * 1024, person: 256 * 1024, everyone: 8 * 1024 * 1024 };
export const PUBLISHER_META_KEY = "com.cloudcompute.skills/publisher";

export interface Person { sub: string; name: string }
type Outcome = "created" | "replaced" | "exists" | "taken" | "full" | "listing" | "crowded" | "closed";

export class Shelf extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS skills (
      name TEXT PRIMARY KEY, owner TEXT NOT NULL, stored TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS files (
      name TEXT NOT NULL, path TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (name, path))`);
  }

  list(): StoredSkill[] {
    return [...this.ctx.storage.sql.exec("SELECT stored FROM skills ORDER BY name")].map((row) => JSON.parse(String(row.stored)));
  }

  read(name: string, path: string): Uint8Array | null {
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
  [Method in "list" | "read" | "publish" | "unpublish"]: (...args: Parameters<Shelf[Method]>) => Promise<ReturnType<Shelf[Method]>>;
};

export async function shelfStore(shelf: ShelfStub): Promise<SkillStore> {
  return new SnapshotStore(await shelf.list(), (name, path) => shelf.read(name, path));
}

/** Publishes as one person. `reserved` names belong to the reviewed library. */
export function shelfPublisher(shelf: ShelfStub, person: Person, reserved: (name: string) => boolean): Publisher {
  return {
    async publish({ name, entry, files }, replace) {
      if (reserved(name)) throw new PublishRefused(`The library already has a skill named ${name}. Choose another name.`);
      const stored: StoredSkill = { tier: "portable", entry: { ...entry, _meta: { ...entry._meta, [PUBLISHER_META_KEY]: person.name } } };
      const outcome = await shelf.publish(person.sub, stored, files, replace);
      if (outcome === "taken") throw new PublishRefused(`Someone else published a skill named ${name}. Choose another name.`);
      if (outcome === "exists") throw new PublishRefused(`You already published ${name}. Confirm with the user, then publish again with replace set to true.`);
      if (outcome === "full") throw new PublishRefused(`You have ${MAX_SKILLS_PER_PERSON} published skills, the most allowed. Unpublish one first.`);
      if (outcome === "listing") throw new PublishRefused("The skill's frontmatter and file paths take up too much room in the listing. Use fewer files or shorter paths.");
      if (outcome === "crowded") throw new PublishRefused("Your skills take up all the listing room one person can have. Unpublish one first, or use fewer files.");
      if (outcome === "closed") throw new PublishRefused("The library has no room for more published skills right now.");
      return outcome;
    },
    async unpublish(name) {
      if (!await shelf.unpublish(person.sub, name)) throw new PublishRefused(`You have no published skill named ${JSON.stringify(name.slice(0, 64))}.`);
    },
  };
}
