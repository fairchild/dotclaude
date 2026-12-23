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
export const PUBLISHER_META_KEY = "com.cloudcompute.skills/publisher";

export interface Person { sub: string; name: string }
type Outcome = "created" | "replaced" | "exists" | "taken" | "full";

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
      sql.exec("DELETE FROM files WHERE name = ?", name);
      sql.exec("INSERT OR REPLACE INTO skills (name, owner, stored, updated_at) VALUES (?, ?, ?, ?)",
        name, owner, JSON.stringify(stored), new Date().toISOString());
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
      return outcome;
    },
    async unpublish(name) {
      if (!await shelf.unpublish(person.sub, name)) throw new PublishRefused(`You have no published skill named ${JSON.stringify(name.slice(0, 64))}.`);
    },
  };
}
