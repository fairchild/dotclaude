/**
 * Tasks in the words a person would use, with the skills that would be right.
 * An empty list means nothing in the library fits. Measured by recommend.test.ts;
 * add a case whenever a real task gets a wrong answer.
 */
export interface Case { task: string; want: string[] }

export const CASES: Case[] = [
  { task: "get my pull request ready to merge", want: ["pr-closeout"] },
  { task: "my laptop is running slow and hot", want: ["macos-agent-pressure"] },
  { task: "make a flowchart of our architecture", want: ["excalidraw-diagrams"] },
  { task: "clean up old branches and checkouts", want: ["tidyup", "git-worktree"] },
  { task: "this paragraph sounds like AI wrote it", want: ["plain-writing", "copy-review"] },
  { task: "hand this work off to tomorrow's session", want: ["arc-handoff", "compaction-handoff"] },
  { task: "deploy a worker to cloudflare", want: ["cloudflare-workers-deploy"] },
  { task: "cut a new version with a changelog", want: ["release"] },
  { task: "take screenshots of the app in the iPhone simulator", want: ["ios-simulator"] },
  { task: "bump outdated npm packages", want: ["update-dependencies"] },
  { task: "summarise a youtube talk", want: ["youtube-content"] },
  { task: "read this article out loud", want: ["vocal"] },
  { task: "write a new skill for my team", want: ["skill-building"] },
  { task: "look over a teammate's PR", want: ["review-pr"] },
  { task: "set up a github app with a webhook", want: ["gh-apps"] },
  { task: "pin the tool versions in this project", want: ["miser"] },
  { task: "what did I spend my claude time on last week", want: ["analyze-usage"] },
  { task: "improve our README for newcomers", want: ["copy-review"] },
  { task: "book a flight to Lisbon", want: [] },
  { task: "write a haiku about autumn", want: [] },
  { task: "plan a birthday dinner for eight", want: [] },
  { task: "generate a hero image for the landing page", want: ["image-gen"] },
  { task: "test the login form in a real browser", want: ["webapp-testing"] },
  { task: "turn a rough UI idea into a design brief", want: ["brainstorm-to-brief"] },
  { task: "refactor a SwiftUI view that re-renders too often", want: ["swiftui-expert"] },
  { task: "write up an architecture decision", want: ["tight-docs"] },
  { task: "add a task to the project backlog", want: ["backlog"] },
  { task: "get a second opinion on this diff from codex", want: ["codex-cli"] },
  { task: "spin up a cloud dev environment on github", want: ["codespaces"] },
  { task: "what went wrong this milestone and how do we stop repeating it", want: ["retrospective"] },
  { task: "check my dotfiles are in sync", want: ["dotfiles-checkup"] },
  { task: "run CI on my own machine because hosted runners are down", want: ["self-hosted", "runner-optin", "gondolin-ci"] },
  { task: "convert a docs site into a skill", want: ["skill-seeker"] },
  { task: "transcribe a voice memo", want: ["vocal"] },
  { task: "send a message to another agent", want: ["agent-inbox"] },
  { task: "pick up where I left off yesterday", want: ["chronicle", "arc-handoff"] },
  { task: "change claude code permissions for this repo", want: ["dotclaude-config"] },
  { task: "translate this letter into French", want: [] },
  { task: "find a recipe for sourdough bread", want: [] },
];
