/**
 * Finding and opening skills through MCP tools.
 *
 * The Skills extension leaves discovery to the host. A client that doesn't
 * know the extension, or doesn't let its model read resources, sees only
 * tools, so these two put the library within reach of every client.
 */
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { z } from "zod";

import { type Ranker, recommend } from "./recommend.ts";
import type { SkillStore, StoredSkill } from "./store.ts";
import { invalidArguments, refuse, toolSchema } from "./tool.ts";
import { PUBLISHER_META_KEY, REVIEWED_META_KEY, skillUri } from "./types.ts";

/** A tool result lands in the model's context, so this sits far below what a skill file may be. */
const MAX_READ_BYTES = 256 * 1024;

const RecommendArguments = z.strictObject({
  task: z.string().trim().min(1).max(2000)
    .describe("What you are about to do, in three to ten plain English words: the verb and the thing it acts on, such as \"get my pull request ready to merge\". Extra detail dilutes the match. If nothing fits, try once more in other words. Leave out names, secrets and private data."),
  limit: z.number().int().min(1).max(20).default(5).describe("The most skills to return."),
  reasons: z.boolean().default(true).describe("Say why each skill was suggested."),
});
const RecommendResult = z.object({
  skills: z.array(z.object({
    name: z.string(),
    score: z.number().describe("0 to 1. Compares the skills in this answer; it is not a probability."),
    reason: z.string().optional(),
    description: z.string(),
    uri: z.string(),
    publisher: z.string().optional().describe("Set when a member published this skill and nobody reviewed it."),
  })).describe("Best first. Can be empty. A low score usually means nothing in the library fits."),
});
const ReadArguments = z.strictObject({
  name: z.string().describe("The skill's name, as recommend_skills gives it."),
  path: z.string().default("SKILL.md").describe("A file inside the skill. Start with SKILL.md, which says when to read the others."),
});

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Apps show the description beside the title and cut it near 35 characters, so detail goes on the arguments. */
export const READING_TOOLS: Tool[] = [
  {
    name: "recommend_skills",
    title: "Recommend skills",
    description: "Find skills for what you're doing.",
    inputSchema: toolSchema(RecommendArguments, "input"),
    outputSchema: toolSchema(RecommendResult, "output"),
    annotations,
  },
  {
    name: "read_skill",
    title: "Read skill",
    description: "Open one skill and its files.",
    inputSchema: toolSchema(ReadArguments, "input"),
    annotations,
  },
];

export interface Library { skills: StoredSkill[]; read: SkillStore["read"]; rankers?: readonly Ranker[] }

async function recommendSkills(input: unknown, { skills, rankers }: Library): Promise<CallToolResult> {
  const parsed = RecommendArguments.safeParse(input ?? {});
  if (!parsed.success) return refuse(invalidArguments(parsed.error));
  const { task, limit, reasons } = parsed.data;
  const byName = new Map(skills.map(({ entry }) => [entry.frontmatter.name, entry]));
  const found = (await recommend(task, skills, limit, rankers)).map(({ name, score, reason }) => {
    const { frontmatter, uri, _meta } = byName.get(name)!;
    const publisher = _meta?.[PUBLISHER_META_KEY];
    return {
      name, score,
      ...(reasons && reason ? { reason } : {}),
      description: frontmatter.description, uri,
      ...(typeof publisher === "string" && _meta?.[REVIEWED_META_KEY] !== true ? { publisher } : {}),
    };
  });
  const structuredContent: z.infer<typeof RecommendResult> = { skills: found };
  return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent };
}

async function readSkill(input: unknown, { skills, read }: Library): Promise<CallToolResult> {
  const parsed = ReadArguments.safeParse(input ?? {});
  if (!parsed.success) return refuse(invalidArguments(parsed.error));
  const { name, path } = parsed.data;
  const entry = skills.find((skill) => skill.entry.frontmatter.name === name)?.entry;
  if (!entry) return refuse("No skill has that name. Use recommend_skills to find one.");
  const root = `${skillUri(name)}/`;
  const resources = entry.resources === "dynamic" ? [] : entry.resources;
  const files = resources.map(({ uri }) => uri.slice(root.length));
  const uri = skillUri(name, path);
  const listed = resources.find((resource) => resource.uri === uri);
  if (!listed) return refuse(`${name} has no such file. Its files: ${files.join(", ")}`);
  if (listed.size > MAX_READ_BYTES) return refuse(`That file is ${listed.size} bytes, too large to return here. It is the resource ${uri}.`);
  const bytes = await read(name, path);
  if (!bytes) return refuse("That file can't be read right now.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return refuse(`That file isn't text. It is the resource ${uri}.`); }
  const publisher = entry._meta?.[PUBLISHER_META_KEY];
  const others = files.filter((file) => file !== path);
  return {
    content: [
      ...(typeof publisher === "string" ? [{ type: "text" as const, text: `${publisher} published this skill. ${entry._meta?.[REVIEWED_META_KEY] === true ? "The library's owner approved it." : "Nobody has reviewed it."}` }] : []),
      { type: "text", text },
      ...(path === "SKILL.md" && others.length ? [{ type: "text" as const, text: `Other files in ${name}: ${others.join(", ")}` }] : []),
    ],
  };
}

export function callReadingTool(tool: string, input: unknown, library: Library): Promise<CallToolResult> {
  return tool === "read_skill" ? readSkill(input, library) : recommendSkills(input, library);
}
