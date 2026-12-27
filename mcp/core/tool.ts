/** What every tool module needs to describe its arguments and answer in text. */
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { z } from "zod";

export const toolSchema = (type: z.ZodType, io: "input" | "output") => z.toJSONSchema(type, { io }) as Tool["inputSchema"];

export const say = (text: string): CallToolResult => ({ content: [{ type: "text", text }] });
/** A tool error, which the model can read and correct. */
export const refuse = (text: string): CallToolResult => ({ ...say(text), isError: true });

export const invalidArguments = (error: z.ZodError) => `Invalid arguments. ${z.prettifyError(error).slice(0, 1000)}`;
