# cloudcompute

A library of skills for Claude, from [cloudcompute.com](https://cloudcompute.com). A skill is a how-to
that Claude follows for one kind of work, like reviewing a pull request or tightening a README. With
this plugin Claude can look for one that fits what you are doing and follow it, without installing
it. The library is public and needs no account. You can [browse it](https://skills.cloudcompute.com)
first.

## Install

In a Claude Code session:

```
/plugin install cloudcompute --marketplace fairchild/dotclaude
```

From a terminal, start the line with `claude plugin install`. It needs Claude Code 2.1.275 or later.

On claude.ai or in the desktop app, open **Customize > Plugins**, choose **Add > Add
marketplace**, enter `fairchild/dotclaude`, and install **cloudcompute.com skills** from it. Then open
the plugin's **Connectors** tab to connect it.

## First use

```
/cloudcompute:start improve my README
```

This is a short tour, and you need it once. Claude says what the plugin gives you, looks for a skill
that fits the job you named, says what it would do for your work, and asks before it uses it. Without
a job, it looks at the folder you are in and suggests one. After that, ask in your own words:

> Is there a skill for getting this pull request ready to merge?

## Share a skill of your own

```
/cloudcompute:share my-skill
```

Claude checks the skill for secrets and private details, shows you what would go out, and publishes it
only after you say yes. This is the one part that needs an account: the first time, it opens a
cloudcompute.com sign-in. Everyone signed in can then read the skill.

## What leaves your machine

- The library gets a short phrase describing your task, which it neither logs nor keeps. It counts
  requests by kind, country and client. When a public skill is opened, which one also goes to
  PostHog, an analytics service. No IP address is stored.
- When you publish a skill, all of its files go to the library.
- The plugin holds no credentials.
- One small hook runs when you type `/cloudcompute:start`, so that you get the tour's introduction
  once. It leaves an empty folder in the plugin's own data folder and sends nothing. Uninstalling
  removes it.

Anyone with an account can publish a skill, and nobody reviews those. They show up only once you
have signed in to the library, and each names its publisher. Read one before you let Claude follow
it.

## If something goes wrong

- **Adding the marketplace fails and mentions authentication or SSH keys:** check the spelling first.
  It is `fairchild/dotclaude`, and it is public, so it needs no sign-in to GitHub.
- **The plugin isn't found:** you added this marketplace before and have an old copy. Run
  `/plugin marketplace update dotclaude`, then install again.
- **`/mcp` shows ✘ beside `skills`:** Claude Code couldn't reach the library. If
  [skills.cloudcompute.com](https://skills.cloudcompute.com) opens in your browser, choose it in
  `/mcp` and **Reconnect**. If not, try later.
- **Anything else:** `/cloudcompute:start` can help you find out, or
  [open an issue](https://github.com/fairchild/dotclaude/issues).

If you already have the library as a connector on claude.ai, a terminal session uses the plugin's
copy in its place, so you see it once.

## Remove

```
/plugin uninstall cloudcompute@dotclaude
```
