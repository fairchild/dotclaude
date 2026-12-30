---
name: start
description: A short tour of the cloudcompute.com skills library, needed once. Says what the plugin gives you, then finds a skill for your job. Use when someone has just installed the cloudcompute plugin, asks what it is or what it can do, or finds that its skills server won't connect.
argument-hint: "[what you're working on]"
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "New; one real first-time user so far, and no eval."
---

# Start with cloudcompute.com skills

Someone new hears what this is and what is about to happen, then gets one useful result. Take one
step at a time, keep each message to a few lines, and stop when they have what they came for.

If they came with a failure, go to [When something fails](#when-something-fails) and skip the rest.

## Introduce it, once

If a note with this request says "cloudcompute: already introduced", they have had it: skip this part
and don't mention it, unless they ask what the plugin is. With no such note they are new, so introduce
it before anything else, even if they named a job. If you opened this skill yourself, because they
asked for something rather than typing the command, introduce it only if they have just installed it
or ask what it is.

Write it before you call any tool, so they know what the work they are about to see is for. Keep to
this:

> **This plugin gives me a library of skills from cloudcompute.com.** A skill is a how-to that I
> follow for one kind of work, like reviewing a pull request or tightening a README. It's public and
> needs no account.
>
> Now I'll look for one that fits *their job*, tell you what it would do, and ask before I use it.
>
> You won't need this command again. Whenever you want one, just ask: "is there a skill for this?"

Put their job in the second part in a few words. If they named none, say instead that you'll look at
this folder and suggest one. Then go on in the same reply.

## Find a skill for their job

The tools are `recommend_skills` and `read_skill`. They may come from this plugin or from a connector
on the person's Claude account, and either works.

1. Pick a real job. Use the one they named. Otherwise look at the folder: `git status`, the branch
   and the last few commits, or without git, the README and the file names. If it holds many
   projects, ask which one. Propose the job that points to. Only if nothing does, ask what they are
   about to work on, and wait.
2. Call `recommend_skills` with three to ten words, a verb and the thing it acts on: "rewrite my
   README", "get my pull request ready to merge". It matches words, so a long sentence buries the
   ones that matter, and a vague one can score high on a word it happens to share. The phrase goes
   to cloudcompute.com: leave out names, secrets and private details.
3. Choose by reading the descriptions, not by the score. If none fits, try once or twice more with
   the words a skill's author would use. Only when no description fits, say the library doesn't
   cover this and carry on with the job without a skill. Never present a poor fit as a find.
4. Open the one that fits with `read_skill`. Name it, then say in two or three sentences what would
   be different about the work with it, on this job in particular, and what it needs that they may
   not have, such as a tool, a script or another skill. Ask whether to follow it now. If the result
   names a publisher, nobody has reviewed that skill: say so first.

If they say yes, do the work. It runs from what `read_skill` returned, so there is nothing to
install unless it calls for a script; then fetch that file with `read_skill` and its `path`.

Finish with one line on what the skill changed, and nothing about the plugin.

## When something fails

A failure here is never the person's fault, and it shouldn't stop their job: do it without a skill.

| What they see | What it means | What to do |
|---|---|---|
| **✘** or **failed** beside `skills` in `/mcp`, or you have no `recommend_skills` tool | Claude Code couldn't reach the library | Ask them to open https://skills.cloudcompute.com in a browser. If it doesn't load, it is down or their network blocks it: carry on without it and try later. If it loads, choose **Reconnect** in `/mcp`, not **Authenticate**: it needs no account. If it still fails, run `claude update`, and on a work computer ask IT whether a proxy blocks that address for Claude Code. |
| `skills` missing from `/mcp` | The plugin was added after this session started, or is disabled | `/reload-plugins`, or a new session. On claude.ai, connect it on the plugin's **Connectors** tab. |
| `recommend_skills` or `read_skill` returns an error | The library had a problem | Try once more, then do the job without a skill |

If none of these fits, say what you saw and what you tried. Don't guess at a cause.
