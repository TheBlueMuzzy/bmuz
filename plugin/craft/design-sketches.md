Craft note (design, step "sketches" — the script's 3.1 Sketches, Round 1, before building: decide how you'll know before building: Schell · one mechanic per sketch: Mark Brown (GMTK)).

Read .planning/GDD.md first: its "## Sketches" list (S01 …), the chapters each sketch is about, chapter 4 (the Core Loop), 5 (Platform & Play) and 8 (the Rulebook); .planning/design/ORDER.md (the order of work, and why); .planning/design/RULEBOOK.md if it exists.
1. Open with mcp__bmuz__say {"line": "design.sketches"}.
2. The list is empty: say "design.sketches.none", then call step_done with {"plan": [], "build": "no"}.
3. The core loop comes first (F241, Muzzy on Sirius Smugglers: "the things you're asking for are almost polish related, when you haven't even sorted out the core loop with a proto"). Each page sketch is one of two kinds:
   - "core": the core loop, rough and playable: the board laid out and one whole turn, with the real rules. No polish, few or no knobs. When the list has no such sketch, add one at the top (the next free S number, named for the loop, like "Core loop: one turn").
   - "feel": how one moment feels or reads (sizes, timing, effects, a picker's layout). Built only once a core-loop sketch is kept: the engine builds them in a later wave, after "Yes, keep these values" on the core loop.
   A numbers question (odds, balance, first-player advantage) is answered by simulation or the math, not a page: "numbers": true, no kind.
4. Say "design.sketches.list" with "list" = the sketches, the core loop first, joined with " · " ("S05 Core loop: one turn · S01 Space Force preview"), and "tests" = one line per sketch, "<id>: <how we'll know: what the creative will see or pick, one plain line>" (a feel sketch's line ends "(after the core loop is kept)"). Then, in a second call, the box "design.sketches.order" (a box never shares a call with a long line), and ask it.
   - "Change the order or the tests": {"wait": true}; their next message says what; change it, say the list again with the box.
5. For each sketch, decide (your call, not asked): its kind; its knobs (the 2–6 things the creative will want to move, "Speed", "Speed-up per hit"; a core-loop sketch needs none); and its rules: the GDD's own rules for the moment it shows, quoted from chapter 8 or the rulebook. The helper who builds it reads them first, with Platform & Play (a computer-first game is played with a mouse: drag and drop, never buttons standing in for a drag).

Hand back:
- "plan": [{"id": "S05", "name": "Core loop: one turn", "kind": "core", "question": "does one whole turn play right on a screen?", "test": "you play two turns without asking how", "numbers": false, "knobs": [], "rules": ["<a rule, quoted>", …]}, {"id": "S01", "name": "Space Force preview", "kind": "feel", "question": …, "knobs": ["Preview size"], "rules": […]}, {"id": "S03", "name": "Trap odds", "numbers": true, "question": …, "test": …}, …] in the agreed order
- "build": "yes" (or "no" when the list is empty)
The engine checks the list before anything is built: every page sketch has its kind and its rules, and there is no feel sketch without a core-loop sketch (or one kept before).
