# BMUZ — Bugs
Open: 14 (P0 0 · P1 4 · P2 5 · P3 5)

## Open
### B001 · P1 · open · found 2026-11-15 in Sirius Smugglers, Define · 7 of 8 · Scope, First Pass
<!-- bmuz bug:b001 · ca4a3552 -->
"Noted" line check loops after it was written word for word
Steps: 1. Define, step scope: record two decisions in passing with mcp__bmuz__decision 2. Write both returned 'Noted in your design document: …' lines word for word, then finish the step with step_done (accepted) 3. The engine then says the any.noted lines were not written word for word; write them again exactly, alone in the reply · Expected: The check passes once the lines are written exactly, and the next step starts · Actual: The same 'not written word for word' message comes back each time, even when the reply is just the two lines copied exactly. The step can't move on. Earlier, AskUserQuestion was also refused until an already-written Noted line was written again. · How often: every time
<!-- /bmuz bug:b001 -->

### B002 · P2 · open · found 2026-11-15 in Sirius Smugglers, Design · 1 of 10 · Sketches, Round 1
<!-- bmuz bug:b002 · 14fb58e3 -->
Plain-text question check flags a quoted "Later" item
Steps: 1. Finish Define: the engine has the Concept Lock text from last-shown.md shown word for word 2. That text lists 'Look & Sound: What should it sound like?' under 'Later, not needed for the slice' 3. Design welcome step: step_done is accepted · Expected: Items under 'Later' are never asked (F235); quoting the engine's own lock page isn't asking a question · Actual: The engine says the last message asked 'What should it sound like?' in plain text and wants it asked again in a box, which contradicts the Later list · How often: every time
<!-- /bmuz bug:b002 -->

### B003 · P1 · open · found 2026-12-01
<!-- bmuz bug:b003 · dccf13d4 -->
Develop proof refuses every vitest test by name
Steps: 1. A game whose test command is vitest (every web game: React + Vite) 2. Develop: a feature built with tests named in the build result 3. sprint.mjs prove runs the named tests · Expected: The named tests that passed count as run, and the proof goes through · Actual: bugs.mjs passedTests (line 420) only reads test names from node --test output; for vitest/jest it returns "test 1" … "test n", so sprint.mjs:422 never matches a real name and says the test "didn't run" — no feature in a vitest game can be proven · How often: every time, in any project whose tests are not node --test (the headless garden uses node --test, so the checks never saw it)
Evidence: found 2026-12-01 by the F237 — Tests written before the build reviewer; main read bugs.mjs:405-425 and sprint.mjs:418-422
<!-- /bmuz bug:b003 -->

### B004 · P3 · open · found 2026-12-01
<!-- bmuz bug:b004 · 3134c48c -->
Any folder named test or tests counts as a test folder
Steps: 1. A game with a data folder named test, e.g. content/test/level.json 2. A Develop step whose guard allows writing tests only (the builder may not change locked tests; the F237 test writer may write tests only) · Expected: Only real test files (tests/… at the project root, or *.test.* files) count as tests · Actual: engine.js isTestFile treats anything under any test/, tests/ or __tests__/ folder at any depth as a test, so a test-only step can write ordinary code or data there · How often: every time such a folder exists (rare in Muzzy games so far)
Evidence: found 2026-12-01 by the F237 — Tests written before the build reviewer (engine.js ~2466); older than F237
<!-- /bmuz bug:b004 -->

### B005 · P2 · open · found 2026-12-01
<!-- bmuz bug:b005 · d804b9f9 -->
A Develop step can write outside the project unchecked
Steps: 1. A Develop build (or the F237 test writer) step with a write guard (what it may change) 2. The helper writes a file by an absolute path outside the project · Expected: The guard checks every write, and refuses one outside the project · Actual: register.tsx (~2648) skips the whole write guard when projectPath returns null, so a write outside the project is never checked · How often: every time a step writes by an absolute path outside the project
Evidence: found 2026-12-01 by the F237 — Tests written before the build reviewer; older than F237
<!-- /bmuz bug:b005 -->

### B006 · P3 · open · found 2026-12-01
<!-- bmuz bug:b006 · d84d4711 -->
Test sessions get the BMUZ checkup reminder
Steps: 1. The BMUZ checkup is due on this PC (session start says so) 2. npm run check:headless (ideate-garden) · Expected: A test session starts clean, so BMUZ opens with its welcome · Actual: The session-start hook adds the checkup reminder to every headless session too; haiku then opens with "Starting BMUZ… the BMUZ checkup is due" instead of "Welcome to BMUZ", and the ideate opening check fails (3 runs of 3 on 2026-12-01) · How often: every time the checkup is due
Evidence: ~/Documents/dev/.scratch/bmuz-garden-ideate/run-output.txt line 1; found while moving the Claude Code pin to 2.1.333
<!-- /bmuz bug:b006 -->

### B009 · P3 · open · found 2026-12-05
<!-- bmuz bug:b009 · c6a696af -->
Decision journal line can take its step from the payload
Steps: 1. Record a decision whose payload carries its own step field 2. Read the decision line in .bmuz/journal.jsonl · Expected: The decision line names the step BMUZ was on · Actual: register.tsx:1993 writes step and then spreads payload after it, so a step in the payload overwrites the current step (TypeScript flags TS2783). Found by the editor during F241, from commit 0691e3cd; not seen going wrong live · How often: not seen live
<!-- /bmuz bug:b009 -->
### B011 · P2 · open · found 2026-12-06
<!-- bmuz bug:b011 -->
Players & Opponents can finish without writing GDD chapter 5
Steps: 1. Design, step players (headless design-garden, .scratch/bmuz-garden-design, 2026-12-06) 2. Claude hands back chapters with only "11" · Expected: the step is refused until chapter 5 (Platform & Play, the growth chart's "worked out" level) is handed back · Actual: step.done accepted with chapters {"11"} only; chapter 5 stayed at "chosen" and the headless check "the GDD's chapters end where the growth chart says" failed (9/10). Older than F241 (the players step, its craft note and players-gdd are untouched by it) · How often: once in one headless run
<!-- /bmuz bug:b011 -->

### B012 · P3 · open · found 2026-12-06 in F243
<!-- bmuz bug:b012 -->
Plugin test file ends red on Claude Code 2.1.337: "the file ran to its end" lists unhandled $.fs.exists rejections
Steps: 1. Claude Code 2.1.337 (pin is 2.1.333) 2. claude plugin test plugin at ec41d2b (before F243) · Expected: 245/245 as F242 reported · Actual: 245 pass, 1 fail — "a rejection nothing handled: environment 416, 420: $.fs.exists refused: no hooks module … loaded"; each later test that starts a session adds one (F243's 8 tests → 8 listed). Builder's reading, not proven: the session start's 1.5 s clock.after(advance) (register.tsx ~3116) fires after a test's environment is torn down. Likely the version change (the same code was green on 2.1.333) — check it when the pin moves (check:version) · How often: every run on 2.1.337
<!-- /bmuz bug:b012 -->

### B013 · P3 · open · found 2026-12-07 in Sirius Smugglers, Design · 2 of 10 · The Rulebook
<!-- bmuz bug:b013 · f9390d7c -->
"Show me your take" option label reads as confusing
Steps: 1. Design, The Rulebook, sections step 2. Ask an edge-case box (design.rulebook.edge) 3. Read the option "Show me your take" · Expected: An option that plainly offers a suggestion, e.g. "Hear Claude's suggestion" or "BMUZ's suggestion" · Actual: "Show me your take" reads like the creative's own answer; Muzzy: "is this meant to look like my answer, telling you to show me your take? It's confusing. It should say, Hear Claude's suggestion or BMUZ's suggestion." · How often: every time
<!-- /bmuz bug:b013 -->

### B014 · P1 · open · found 2026-12-07 in Sirius Smugglers, Design · 2 of 10 · The Rulebook
<!-- bmuz bug:b014 · 79bc3c55 -->
"Is that right?" box doesn't say what it's checking
Steps: 1. Design, The Rulebook, sections step 2. A section is shown (design.rulebook.section), then the box design.rulebook.ok comes in the next turn 3. The box covers the section text and only says "Is that right?" · Expected: The box names what it checks and shows it, e.g. \"Is Hidden information right? Your hand is hidden; face-down Planet cards hidden until revealed; face up is open.\" · Actual: The box says only \"Is that right?\"; Muzzy: \"what question am I answering? reframe the question. you're waiting because you didn't ask anything.\" and \"you're reading a script without doing any actual thinking.\" · How often: every time
<!-- /bmuz bug:b014 -->

### B015 · P2 · open · found 2026-12-07 in Sirius Smugglers, Design · 2 of 10 · The Rulebook
<!-- bmuz bug:b015 · cb88da60 -->
Rulebook asks questions the rules already answer
Steps: 1. Design, The Rulebook, sections step, with the creative's rulebook already read 2. Ask design.rulebook.names ("What do players call each thing and each action?") · Expected: BMUZ drafts the keyword list from the rules and only asks the creative to check it · Actual: A broad open question; Muzzy: \"you have a rulebook that already tells you what things are called, so this is a waste of my time and frustrating to boot\" (same with the secrets question) · How often: every time
<!-- /bmuz bug:b015 -->

### B016 · P1 · fixed · found 2026-12-09 in Sirius Smugglers, Design · 1 of 10 · Variation Sketches
<!-- bmuz bug:b016 · 0cc51582 -->
Variations check thinks the kept core loop missed
Steps: 1. Core loop C01 played and kept by Muzzy 2026-12-06 ("feels great… core loop confirmed"); GDD Decisions has "C01 Core loop (v3): kept" 2. C01 was made by hand and moved into sketches.json as a one-time transfer (id C01, made: by hand, status: built, no "kind": "core") 3. Step 'variations': Muzzy approved the order S02 · S03 · S05 · S04 (all feel sketches) 4. step_done with that plan · Expected: The check sees the core loop as kept and accepts the feel sketches · Actual: design.mjs refuses every feel sketch: \"the core loop hasn't been kept (it missed and was moved on from)\". Likely it looks for a \"kind\": \"core\" page with a kept verdict, which the hand-made C01 entry doesn't carry · How often: every time
Evidence: .planning/research/sketches/sketches.json C01 entry; .planning/GDD.md Decisions line 'C01 Core loop (v3): kept'; .bmuz/state.json line 79
Fix (main, 2026-12-08 20:45): cause = the one-time hand transfer (Sirius ff1953b) left C01 without "kind": "core", and coreKeptIn only counts a "yes" on a page with kind core. Data fixed in Sirius sketches.json (C01 kind core); coreKeptIn(Sirius) now true. The engine never makes a core page without kind, so no code change; the check's wording ("it missed and was moved on from") was wrong for this case — noted for B017's fix pass.
<!-- /bmuz bug:b016 -->

### B017 · P2 · open · found 2026-12-09 in Sirius Smugglers, Design · 1 of 10 · Variation Sketches
<!-- bmuz bug:b017 · d8eb2b01 -->
Engine keeps nagging after a step is BLOCKED
Steps: 1. Step 'variations': step_done refused 3 times by design.mjs (B016) 2. Engine replies BLOCKED: 'Stop and tell the creative in one line' 3. Claude tells the creative in one line and ends the turn · Expected: The run waits quietly for the fix and the creative's 'bmuz go' · Actual: The engine re-sends 'The turn ended without the question box or step_done… carry on with the step' every turn, though step_done can only fail again · How often: every time
<!-- /bmuz bug:b017 -->

## Fixed (newest first)
### B010 · P1 · won't fix 2026-12-06 · not a bug, withdrawn · found 2026-12-06 in Sirius Smugglers, Design · 1 of 10 · Sketches, Round 1
<!-- bmuz bug:b010 · 1d3a6dd5 -->
Can't move on from a sketch without sending values
Steps: 1. Design, step sketch-play, a sketch card is shown (S03, then S04) 2. The creative types that the sketch is off the mark and they won't send anything forward 3. The step's own note says: if they ask to move on without values, say design.sketch.answered and ask its box 4. Call say design.sketch.answered for that sketch · Expected: The 'Did S04 answer its question?' box is asked, so they can pick 'No, it didn't answer it' (or 'Partly') without pressing Send to Claude · Actual: The engine refuses: 'S04 waits for ➤ Send to Claude: its values come first'. The only way forward is to press Send on a sketch they reject (they did that for S03 and then picked 'Yes, keep these values' despite saying it wasn't useful) · How often: every time
Withdrawn: Muzzy, 2026-12-05: "that's not a bug at all. if you deliver something that I don't like the design of, you need to be able to handle it… you then need to talk and think through how it should be done." The real gap (no way to talk a missed sketch through and rework it) is F241 tasks 10 and 12's rework path, tested in plugin/tests/engine.test.tsx ("F241 rework …").
<!-- /bmuz bug:b010 -->

### B008 · P1 · fixed 2026-12-05 · found 2026-12-05 · Guarded by: plugin/tests/engine.test.tsx
<!-- bmuz bug:b008 · 0e25df50 -->
Card and engine notes show only as a summary line, never word for word
Steps: 1. Design, Sketches round 1: report something about the sketch so a bug gets logged 2. The engine wants bug.engine and the S02 card written word for word, then the Played S02? box · Expected: The bug note and the card (Done / Try it / Your to-do) are on screen word for word, right above the box · Actual: Claude called the box without writing the words, so the engine refused it and the words showed up only inside the red error. The next try showed one paraphrased line marked "· summary" and then the box. The transcript has no text from Claude after 19:08, so either the words were never written or Claude Code 2.1.334 shows only a summary of them. Not proven first-hand which one · How often: seen once (2026-12-05 19:18, session fdfd0d6e)
<!-- /bmuz bug:b008 -->

### B007 · P1 · fixed 2026-12-05 · found 2026-12-05 in Sirius Smugglers, Design · 1 of 10 · Sketches, Round 1 · Guarded by: tests/f241.node.test.mjs
<!-- bmuz bug:b007 · eb0ea09a -->
Sketch "Played?" box can't take pasted values
Steps: 1. Design, Sketches round 1: open a sketch and press "Copy values for Claude" 2. The "Played S02?" box appears with: Here are my values / I played it / Not yet 3. Try to paste the values into the box's typed answer with Ctrl+V or Alt+V · Expected: One step: a place to paste the copied values straight in. The question is really "what values do you like? share them". Picking an option shouldn't take an extra round trip. · Actual: The values can't be pasted into the box (Ctrl+V and Alt+V do nothing). "Here are my values" takes two steps, "I played it" is useless because the step is about sharing values, and "Not yet" just leads to being asked to play it again. In the creative's words: "this structure is bad and doesn't follow the intent of the function... this entire question format and function is a disaster." · How often: every time
<!-- /bmuz bug:b007 -->

