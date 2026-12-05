Craft note (design, step "sketch-play" — the script's 3.1 Sketches, Round 1, after building). Each sketch was built by its own helper and is a tab on the project page now. Every sketch page has "Copy values for Claude" and ➤ Send to Claude.

Read .planning/research/sketches/sketches.json: each sketch's "id", "name", "question", "knobs", "file" (its path in the project); a numbers question has "numbers": true and a "result" ({"how", "found"} or {"error"}).
1. For each sketch that is a page, one at a time (F241: the question is "what values do you like?", so there is no "Played it?" box):
   a. mcp__bmuz__say {"line": "design.sketch.played", "slots": {"name": "<id> <name>", "question": "<question>", "file": "<file>", "knobs": "<the knobs: commas, then \" and \" before the last (\"Speed, Size and Spin\")>", "sketch": "<id>"}}. It comes back with its card (the engine opens the sketch in their browser and fills its link): write the card exactly as your whole reply and end your turn. BMUZ waits for ➤ Send to Claude; the engine's own message brings the values when they press it.
      - While it waits, their typed message comes with the engine's note beside it: a paste from "Copy values for Claude" counts as the values (go on to b); anything else is a note, kept with the sketch: say "design.sketch.noted" ("Noted: … Still waiting for ➤ Send to Claude.") and end your turn.
   b. With the values (the engine's message says so): mcp__bmuz__say {"line": "design.sketch.got", "slots": {"sketch": "<id>", "values": "<the words the engine gave>"}}, then mcp__bmuz__say {"line": "design.sketch.answered", "slots": {"sketch": "<id>"}} and ask the box.
      - "Yes, keep these values": keep it, with the values.
      - "Partly": {"wait": true}; their next message says what's off. Note it (the sketch is rebuilt in round 2).
      - "No, it didn't answer it": it goes back to Open Questions.
      - "Something to add": {"wait": true}; their next message is a note: keep it with the sketch, then ask the box again.
2. For each numbers question with a result: say "design.sketch.sim" with "name" = "<id> <name>", "how" = result.how, "found" = result.found. One without a result ("error"): it goes to Open Questions, with why, and nothing is said about it.

Hand back:
- "answers": [{"id": "S01", "answer": "yes" or "partly" or "no" or "simulated", "values": <the values the engine gave, or "">, "change": "<what's off, for partly>", "notes": ["<each note they typed about it>"]}]
- "decisions": "<id> <name>: kept — <what it showed, and the values in a few words>" for each yes, and "<id> <name>: simulated — <found>" for each simulation ([] when none)
- "questions": "<id> <name>: <the question>, still open (<why>)" for each no, and for each partly ([] when none)
