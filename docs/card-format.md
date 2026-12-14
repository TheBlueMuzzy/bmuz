# The card format (F247) — how a `· box` line in plugin/script.md reads

BMUZ asks every question in its own card, drawn above the chat box; the chat box is where the creative answers.
Claude never copies a box any more: the engine draws the card from the script line itself. The rule (Muzzy
2026-12-14, ROADMAP F247): every question can be answered by typing, says clearly what to type, and a choice is
never a step. `engine.js cardLineProblems` checks every rule below; `node plugin/scripts/check-pipeline.mjs --card`
lists each line that breaks one (listed only, until `CARD_RULES_ON` is switched on when script.md is rewritten).

## A line

```
## define.loop.ok · box
done: …                    (optional: the step card's parts, before the question, as today)
? **The Core Loop**         (the question; may run several lines until the next keyword line)
Is this the loop? What a player does over and over: {loop}
show: {lines}               (optional: what the card checks, as today; above the question when written before "?")
header: Core loop           (the card's name in its step row: 24 characters at most)
why: The loop is what a player does again and again; every other system feeds it.   (optional)
pick: only                  (optional: a closed card, see below)
many: yes                   (optional: pick any — "1 3" picks two)
- Yes, that's it — the loop goes into the GDD
- Change something — hint: Type what to change
```

## Two kinds of choice — never a third

- **A way to answer by typing**: `- label — hint: <what the chat box asks for>`.
  Its number only points the chat box's hint at it; whatever is typed then is the answer.
  The first `hint:` choice is pointed at when the card opens, so plain typing always works.
  A hint is one line in the chat box: 70 characters at most. Start it with what to do: "Type …", "Paste …".
- **A whole answer**: `- label — description` (description optional, a note under it).
  Number + Enter answers with the label's own words; a number may carry more words
  ("2, but only on weekends" is saved as "<label> — but only on weekends").

## How a leading number is read (F247 review fix 1, E.readNumber)

- The number alone ("2", "1 3" on a pick-any card) picks it (a typing choice's number points its hint).
- Number + a clear separator — `:` `)` `,` `—` `–` — then words picks it with those words, at once.
- Number + plain words ("2 players race a rising tide", "2. They would say…") reads two ways. On a card with a
  `hint:` choice nothing is stored yet: Claude rules it (F245) with `"reading": "choice"` (the choice + the words
  after the number) or `"own"` (his words, the number part of them, stored untouched). On a `pick: only` card it picks,
  the words in "more". At a gate (no ruling), another choice's number sends the words back as what to change; the
  approve choice with words is never a silent approve ("2 great" approves; "2 but fix the colours first" is asked).
- Never a number answer: a number glued to a word ("2-player", "1st", "3d"), more than two digits ("2026"), "2, 3" on a
  one-choice card, a list typed one per line ("1. …" / "2. …"), and anything typed at Claude's own question (`{"ask"}`,
  one typing choice). These are his words, untouched.
- His words always say which typing choice they came in through (the pointed one; the first from the start): the
  reply, the stored answer and Claude's note carry it as `choice`.

## The rules the check enforces (cardLineProblems)

- (a) No steps: a description that starts "next, …" ("Change something — next, tell me what") is a step →
  `- Change something — hint: Type what to change`.
- (b) No stand-ins for typing as whole answers: labels like "I'll paste it", "Type it here", "Write my own",
  descriptions like "read what I share next", "tell me what…", "in my own words" → make them `hint:` choices.
- (c) No "Type something", "Chat about this", "Other", "Something else" choices (Claude Code's old box talking).
- (d) Every card has a `hint:` choice, or says `pick: only` (Must/Should/Could/Won't, yes/no checks, gates,
  pick-any platform lists). `pick: only` with a `hint:` choice is refused.
- (e) A hint has words, and fits one line (70 characters).
- (f) Links or pasting are never a whole answer (the ideate.material regression: "Share my links" with nowhere
  to paste). "No links to share" is fine (it says none).
- Choices: 1–9 written choices; an `[each slot]` choice may make up to 20 when drawn. `[if slot]` stays.
- `header:` at most 24 characters (it is the step-row name, no longer AskUserQuestion's 12-character tab).

## Words

- Lead with what to type. Drop "If you're not sure yet, just say so" / 'just say "never mind"' tails: the card has
  a choice for it ("Not sure yet — …", "Never mind — no links to share, carry on").
- `why:` is what the card's "What's this for?" button makes Claude say (1–2 lines). Without it the engine uses
  the step's own `description` from its pipeline JSON.
- A question that asks several things at once ("1. … 2. … 3. …, in one message") is still one card with one
  typing choice; that's fine.
- Several box lines said in ONE say call are one card: a step row (✓ ● ○ by `header:`), then a summary with
  "Submit answers". Craft notes that said "ask both in one AskUserQuestion call" now say "say both lines in one
  call; the card asks them".
- Craft notes must not mention AskUserQuestion, "Chat about this" or "Type something": the engine refuses
  AskUserQuestion in every BMUZ project.

## What the engine keeps from a pick (don't rename these labels)

Scripts read the journal's answer text `"<question>"="<label>"`, so these labels are matched exactly and must not
change: deliver.notready "Finish it first" / "Move it to the next stage" (plugin/scripts/deliver.mjs CHOICES);
release.where platform labels (plugin/scripts/launch.mjs PLATFORMS); release live labels (launch.mjs LIVE_LABELS);
every gate's `approve` option (its pipeline JSON). A gate line's `approve` choice still can't be the first.
