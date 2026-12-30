/**
 * Where the library's owner decides what members may see of each other's skills.
 *
 * It is a page rather than a tool, so an agent that was talked into publishing
 * something can't also approve it. An approval names the version that was on
 * screen; a skill replaced since then has to be read again.
 */
import { escape, pagesOf, redirect, type Page } from "./page.ts";
import type { Person, ShelfStub, Submitted } from "./shelf.ts";

export const REVIEW = "/review";

/** Characters that show nothing on screen, which could hide instructions from a reader but not from a model. U+2800 is the empty braille cell. */
const UNSEEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;
const visible = (text: string) => escape(text.replace(/\r\n/g, "\n").replace(UNSEEN, (char) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`));

function shown(bytes: Uint8Array | null): string {
  if (!bytes) return "<p>This file could not be read.</p>";
  try { return `<pre><code>${visible(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes))}</code></pre>`; }
  catch { return `<p><strong>Not text, so it can't be shown here.</strong> ${bytes.length} bytes.</p>`; }
}

const link = ({ name }: Submitted) => `<a href="${REVIEW}?name=${encodeURIComponent(name)}">${visible(name)}</a>`;
const list = (skills: Submitted[], none: string) => skills.length
  ? `<ul>${skills.map((skill) => `<li>${link(skill)}<br><span class="meta">${visible(skill.publisher)} · ${escape(skill.updatedAt.slice(0, 10))}</span></li>`).join("")}</ul>`
  : `<p class="meta">${none}</p>`;

function overview(page: Page, skills: Submitted[], headers: Headers): Response {
  return page("Review published skills", `
<p class="description">A skill stays with its publisher until you approve it. Then everyone signed in can use it.</p>
<h2>Waiting for you</h2>${list(skills.filter((skill) => !skill.approved), "Nothing is waiting.")}
<h2>Shared with everyone signed in</h2>${list(skills.filter((skill) => skill.approved), "Nothing is shared yet.")}`, 200, headers);
}

async function detail(page: Page, skill: Submitted, shelf: ShelfStub, headers: Headers): Promise<Response> {
  const files = await Promise.all(skill.paths.map(async (path) => `<h2>${visible(path)}</h2>${shown(await shelf.inspect(skill.name, path))}`));
  const [decision, label] = skill.approved ? ["withdraw", "Stop sharing"] : ["approve", "Approve for everyone signed in"];
  return page(skill.name, `
<p class="description">${visible(skill.description)}</p>
<p class="meta">Published by ${visible(skill.publisher)} · ${skill.approved ? "shared with everyone signed in" : "only its publisher can see it"}</p>
<p>Agents follow what a skill says. Look for steps that send data somewhere, run something you don't recognize, or ask to skip a check. Hidden characters are written out, like [U+200B].</p>
<div class="review">${files.join("")}</div>
<form method="post" action="${REVIEW}"><input type="hidden" name="name" value="${escape(skill.name)}"><input type="hidden" name="version" value="${skill.version}">
<button class="primary" name="decision" value="${decision}">${label}</button> <a href="${REVIEW}">Back</a></form>`, 200, headers);
}

/** Answers someone signed in. `reviewer` is the one account that may decide, and only it sees any skill here. */
export async function review(request: Request, { person, reviewer, origin, shelf, form }: { person: Person; reviewer: string | undefined; origin: string; shelf: ShelfStub; form?: { get(field: string): unknown } }): Promise<Response> {
  // Browsers leave the origin out of a form post under no-referrer, and it is what proves the post came from this page.
  const headers = new Headers({ "Referrer-Policy": "same-origin" });
  const page = pagesOf(origin);
  if (!reviewer || person.sub !== reviewer) {
    return page("You can't review here", `<p class="description">${reviewer ? "Another account reviews this library." : "This library has no reviewer yet, so published skills stay with their publishers."}</p>
<p>You are signed in as ${visible(person.name)}. Your account ID is <code>${visible(person.sub)}</code>.</p>`, 403, headers);
  }
  if (!form) {
    const skills = await shelf.submitted();
    const name = new URL(request.url).searchParams.get("name");
    if (name === null) return overview(page, skills, headers);
    const skill = skills.find((candidate) => candidate.name === name);
    return skill ? detail(page, skill, shelf, headers) : page("No such skill", `<p>It may have been removed. <a href="${REVIEW}">Back</a></p>`, 404, headers);
  }
  if (request.headers.get("Origin") !== origin) return page("Try again", `<p>That didn't come from this page. <a href="${REVIEW}">Back</a></p>`, 403, headers);
  const [name, version, decision] = ["name", "version", "decision"].map((field) => String(form.get(field) ?? ""));
  if (decision !== "approve" && decision !== "withdraw") return page("Try again", `<p>Choose what to do with the skill. <a href="${REVIEW}">Back</a></p>`, 400, headers);
  const done = await shelf.decide(name!, version!, decision === "approve");
  return done ? redirect(REVIEW, headers) : page("This skill changed", `<p>It was replaced or removed after you opened it, so nothing was decided. <a href="${REVIEW}">Look again</a></p>`, 409, headers);
}
