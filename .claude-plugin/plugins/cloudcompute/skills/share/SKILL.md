---
name: share
description: Publish a skill to the cloudcompute.com library, update one you published, or take one down. Checks it for secrets and private details, and asks before anything goes out. Use when someone says "share this skill", "publish this skill", "update my published skill" or "unpublish".
argument-hint: "[skill name or folder]"
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "New; no eval, and no real publish through it yet."
---

# Share a skill

Put someone's skill in the library so they can use it from any app they connect to it. Finding and
reading need no account, but publishing does: the first publish opens a cloudcompute.com sign-in.

The tools are `recommend_skills`, `read_skill`, `publish_skill` and `unpublish_skill`. They may come
from this plugin or from a connector on the person's Claude account, and either works.

## Publish

1. Gather every file. `SKILL.md` is required, and its frontmatter needs a `name` (lowercase words
   joined by hyphens) and a `description` that says what the skill does and when to use it. The
   limits are 100 files and 1 MiB in all, with no hidden files.
2. Read all of it for things that shouldn't leave: passwords, keys, tokens, people's details, private
   addresses, client names, and paths that exist on one computer only. List what you find and settle
   it with them first. Don't repeat a secret's value in your reply.
3. Look for overlap with `recommend_skills`. If the library already has a skill for this, say so.
4. Show the name, the description and the file list. Say that **only they will see it at first, and
   the library's owner can read it and may approve it for everyone signed in**. Publish only after a
   clear yes to that.
5. Call `publish_skill` with the full content of every file.
6. Call `read_skill` with the name to confirm it is there, then tell them what it is called.

## Update

Pass `replace: true`. It replaces every file, so send the complete set, not only what changed. If the
skill was approved for everyone, the update makes it theirs alone until it is approved again. Use it
only when they mean to update a skill they published. If a new skill's name is taken, choose another
name with them.

## Take down

`unpublish_skill` is permanent, and copies people have already installed stay with them. Name the
skill, say both of those things, and wait for a yes.

## When something fails

- **Sign-in didn't finish:** in Claude Code, type `/mcp`, choose `skills`, then **Authenticate**. On
  claude.ai, connect it on the plugin's page. Then publish again.
- **The library refuses the skill:** pass on its reason in plain words, fix that one thing with them,
  and try once more.
- **You have no `publish_skill` tool:** say so, and leave the skill as it is.
