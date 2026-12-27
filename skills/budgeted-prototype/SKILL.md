---
name: budgeted-prototype
description: Prototype a new idea inside a small token budget, then recommend stopping or continuing and lay out how a larger budget would be spent, so the user can choose. Use when the user names a token budget ("something you can do in 200k tokens"), asks what a much bigger budget would buy, or wants a usable first version before committing to a build.
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: "Written alongside one prototype run this way by hand; the skill itself has not been run and has no eval."
---

# Budgeted prototype

A forecast written after building is better informed than a plan written before, and it is easier to
judge with the working thing in hand. So spend a small budget on something usable, then recommend
stopping or continuing, and say how you would continue either way. The user decides, and stopping
there still leaves something worth having.

To answer one design question with code that gets deleted, use a throwaway prototype (the
`prototype` skill where installed). To explore how something should look before any code, use
`brainstorm-to-brief`.

## 1. Set the budget

- Take the user's numbers. With none given, use 200k tokens for the prototype and forecast 20M.
- The small budget is a target, not a cutoff: going somewhat over to leave the thing usable beats
  stopping on time with nothing that runs.
- Count new tokens, including subagents': uncached input, cache writes and output. Cache reads
  repeat the same context every turn and would swamp the number. If you can't measure it, say the
  figure is an estimate.
- Say in one sentence what the user will be able to run, open or watch at the end. Defer whatever
  that sentence doesn't need.

## 2. Build to usable

Build one path through the whole idea on real input, rather than one finished layer of it. Stop
adding at about three quarters of the budget; the rest is for running it end to end, fixing what
breaks, and the wrap-up. If it won't be usable by then, cut scope.

Note as you go what took longer than expected, what you faked, and what you tried and dropped. The
forecast is made from these.

## 3. Write the wrap-up

Write it while the context is still loaded, for a reader who has none of it: the user months from
now, or a later and possibly stronger model. Keep it to about a page. Put it where the repo records
experiments; failing that, in the tracking issue or backlog item, or in a file beside the prototype.

```markdown
# <Idea>: wrap-up

**Recommendation:** stop | continue, and the reason in one sentence. For stop, say which kind: didn't
work, not worth the cost, or needs use first.
**Open question:** what only use can answer. Worth building further if <something countable>; look
on <date>.
**Try it:** the command or link, and what you should see.
**Spent:** tokens used against the target, measured or estimated.
**Works / faked / missing:** what is real, what is stubbed, what isn't there.
**Learned:** what building it showed that the idea alone didn't, dead ends included.
**If we continue:** how to spend <larger budget>, in stages, starting with the one to do first. For
each: rough tokens, what the user would notice, and what has to be true to go on to the next. Keep a
share for reviews and wrong turns, and say these are guesses.
**A stronger model:** what to hand it, and which choices here it should question.
**Resume:** the branch or commit, setup, and the first action.
```

Fill in **If we continue** whichever way you recommend: a user who reads "stop" may still want to go
on, and needs your best plan for it. Order the stages so that stopping after any of them leaves
something better than the one before. If the idea is worth less than the larger budget, say so and
name the size it is worth.

## 4. Recommend and finish

Recommend **stop** unless all of these hold:

- The prototype did the job the idea was for, on real input.
- The next stage gives the user something they would notice, beyond polish.
- What is still unknown can be settled by building more, rather than by waiting for use.

When you recommend stop, the reason says which kind it is: the idea didn't work, it isn't worth the
cost, or it needs use before anyone can tell.

Then finish the same way for either recommendation. Push the work, land it or close its pull
request, stop its processes, and open no follow-up issues; the wrap-up holds the ideas. If use is
what's unproven, one short trial may keep running, provided it ends by itself on a date the wrap-up
names.

Spending more waits for the user's yes, unless they already gave it. A yes covers the next stage
only, with its own budget and the same four steps.

Reply with the thing to try first, then the recommendation and its reason, then how you would
continue in a sentence or two, then a link to the wrap-up.
