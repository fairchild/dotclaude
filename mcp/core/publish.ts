/**
 * Publishing a skill through MCP tools.
 *
 * Reading skills rides the Skills extension; writing one has no counterpart
 * there, so it is a pair of ordinary tools. This module turns untrusted tool
 * arguments into a complete, digest-bearing skill entry. Where it is kept, and
 * who may write it, belong to the Publisher the host supplies.
 */
import { createHash } from "node:crypto";
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { z } from "zod";

import { checkFrontmatter, skillEntry } from "./entry.ts";
import { type SkillEntry, skillUri } from "./types.ts";

/** Tool arguments are written out by a model, so this sits far below the extension's 16 MiB. */
export const MAX_PUBLISHED_BYTES = 1024 * 1024;
/** Every listing carries each skill's frontmatter and file list, so one skill can't be allowed to swell it. */
const MAX_PUBLISHED_FILES = 100;
const MAX_FRONTMATTER_CHARS = 8 * 1024;
const MAX_FRONTMATTER_DEPTH = 32;

export interface SkillFile { path: string; bytes: Uint8Array }
export interface Submission { name: string; entry: SkillEntry; files: SkillFile[] }

/** A refusal the caller can act on; its message is shown to the model. */
export class PublishRefused extends Error {}

/** Acts as one signed-in person. Both methods throw PublishRefused to decline. */
export interface Publisher {
  publish(submission: Submission, replace: boolean): Promise<"created" | "replaced">;
  unpublish(name: string): Promise<void>;
}

export interface Publishing {
  /** Who can read a published skill, completing "Published skills are visible to …". */
  audience: string;
  /** Absent until the caller signs in; the tools are still listed. */
  publisher?: Publisher;
}

const PublishArguments = z.strictObject({
  files: z.array(z.strictObject({
    path: z.string().describe("Path inside the skill, with forward slashes, such as SKILL.md or references/api.md."),
    content: z.string().describe("The complete file content."),
    encoding: z.enum(["utf-8", "base64"]).default("utf-8").describe("Use base64 for binary files."),
  })).min(1).max(MAX_PUBLISHED_FILES)
    .describe("Every file in the skill. SKILL.md is required, and its frontmatter name becomes the skill's name."),
  replace: z.boolean().default(false)
    .describe("Replace a skill you published earlier under this name. All of its files are replaced."),
});
const UnpublishArguments = z.strictObject({
  name: z.string().describe("The name of a skill you published."),
});

const inputSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input" }) as Tool["inputSchema"];

export const PUBLISH_TOOLS: ReadonlySet<string> = new Set(["publish_skill", "unpublish_skill"]);

export function publishTools({ audience }: Publishing): Tool[] {
  return [
    {
      name: "publish_skill",
      title: "Publish a skill",
      description: `Publish an agent skill to this library, or update one you published. Published skills are visible to ${audience}. ` +
        "Send every file with its full content, and leave out secrets and private data. Confirm with the user before publishing.",
      inputSchema: inputSchema(PublishArguments),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    {
      name: "unpublish_skill",
      title: "Unpublish a skill",
      description: "Permanently remove a skill you published from this library. Copies people installed are not affected.",
      inputSchema: inputSchema(UnpublishArguments),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
  ];
}

function checkPath(path: string): void {
  const parts = path.split("/");
  if (path.length > 256 || parts.some((part) => !part || part.startsWith(".") || !part.isWellFormed() || /[\\%\p{Cc}\p{Cf}]/u.test(part))) {
    throw new PublishRefused(`Unsafe or hidden path: ${JSON.stringify(path.slice(0, 200))}. Use a relative path with forward slashes.`);
  }
}

function decode(path: string, content: string, encoding: "utf-8" | "base64"): Uint8Array {
  if (encoding === "utf-8") return new TextEncoder().encode(content);
  const bytes = Buffer.from(content, "base64");
  // Buffer skips characters it does not know; a round trip catches what it dropped.
  if (bytes.toString("base64").replace(/=+$/, "") !== content.replace(/\s/g, "").replace(/=+$/, "")) {
    throw new PublishRefused(`${path} is not valid base64.`);
  }
  return new Uint8Array(bytes);
}

const shallow = (value: unknown, depth = MAX_FRONTMATTER_DEPTH): boolean =>
  typeof value !== "object" || value === null || (depth > 0 && Object.values(value).every((item) => shallow(item, depth - 1)));

/**
 * YAML aliases can make a short document expand enormously, or contain itself. Its escapes can spell
 * half a character, and it can nest very deeply; strict JSON parsers reject a whole listing over either.
 */
function plainData(value: unknown): boolean {
  const wellFormed = (key: string, item: unknown) => {
    if (!key.isWellFormed() || (typeof item === "string" && !item.isWellFormed())) throw new Error("lone surrogate");
    return item;
  };
  try { return JSON.stringify(value, wellFormed).length <= 2 * MAX_FRONTMATTER_CHARS && shallow(value); } catch { return false; }
}

export function readSubmission(files: z.infer<typeof PublishArguments>["files"]): Submission {
  const seen = new Set<string>();
  let total = 0;
  const decoded = files.map(({ path, content, encoding }) => {
    checkPath(path);
    // Case-insensitive filesystems would merge two such files on install.
    const key = path.normalize("NFC").toLowerCase();
    if (seen.has(key)) throw new PublishRefused(`${path} appears twice, or differs from another path only by case.`);
    seen.add(key);
    const bytes = decode(path, content, encoding);
    total += bytes.length;
    if (total > MAX_PUBLISHED_BYTES) throw new PublishRefused(`The skill is larger than ${MAX_PUBLISHED_BYTES / 1024} KiB.`);
    return { path, bytes };
  }).sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const key of seen) {
    const parts = key.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const parent = parts.slice(0, depth).join("/");
      if (seen.has(parent)) throw new PublishRefused(`${parent} is both a file and a directory.`);
    }
  }

  const main = decoded.find((file) => file.path === "SKILL.md");
  if (!main) throw new PublishRefused("SKILL.md is missing. It must be at the top level of the skill.");
  const source = new TextDecoder().decode(main.bytes);
  if (source.indexOf("\n---", 3) > MAX_FRONTMATTER_CHARS) throw new PublishRefused("The SKILL.md frontmatter is larger than 8 KiB.");
  const checked = checkFrontmatter(source);
  if ("reason" in checked) throw new PublishRefused(`${checked.reason}.`);
  if (!plainData(checked.frontmatter)) throw new PublishRefused("The SKILL.md frontmatter has invalid characters, nests too deeply, or uses YAML aliases that expand too far.");
  const { name, description } = checked.frontmatter;
  if (name.length > 64) throw new PublishRefused("The skill name is longer than 64 characters.");
  if (!description.trim() || description.length > 1024) throw new PublishRefused("The description must be 1 to 1024 characters.");

  const { entry, tier } = skillEntry(name, checked.frontmatter, decoded.map(({ path, bytes }) => ({
    uri: skillUri(name, path),
    digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    size: bytes.length,
  })));
  if (tier !== "portable") throw new PublishRefused("This skill is marked machine-bound, so it can't be shared from here.");
  return { name, entry, files: decoded };
}

const say = (text: string, isError = false): CallToolResult => ({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new PublishRefused(`Invalid arguments. ${z.prettifyError(result.error).slice(0, 1000)}`);
  return result.data;
}

/** Refusals come back as tool errors the model can read and correct; anything else is a server fault. */
export async function callPublishTool(tool: string, input: unknown, { audience, publisher }: Publishing): Promise<CallToolResult> {
  if (!publisher) return say("Sign in to publish skills.", true);
  try {
    if (tool === "unpublish_skill") {
      const { name } = parse(UnpublishArguments, input ?? {});
      await publisher.unpublish(name);
      return say(`Removed ${name.slice(0, 64)}.`);
    }
    const { files, replace } = parse(PublishArguments, input ?? {});
    const submission = readSubmission(files);
    const outcome = await publisher.publish(submission, replace);
    return say(`${outcome === "created" ? "Published" : "Replaced"} ${submission.name} (${files.length} ${files.length === 1 ? "file" : "files"}) at ${submission.entry.uri}. It is visible to ${audience}.`);
  } catch (error) {
    if (error instanceof PublishRefused) return say(error.message, true);
    throw error;
  }
}
