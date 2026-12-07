Craft note (design, step "variations" — the script's 3.1 Variation Sketches: the variation sketches, the order of work's "sketches" part, after the core loop is played and kept. Decide how you'll know before building: Schell · one mechanic per sketch: Mark Brown (GMTK)).

The core loop opened Design (The Core Loop); this round asks the questions playing it raised. (F241, Muzzy 2026-12-06: variation sketches are listed only after the loop is kept, from what playing it showed, e.g. his note on the Sirius loop: "the UI is off pretty bad".)
Read first: .planning/research/sketches/sketches.json — the core-loop page ("kind": "core"): its "notes" (everything the creative typed about it), "values", and "rework" if it was rebuilt; .planning/GDD.md — the Decisions and Open Questions the core loop's round wrote ("S05 Core loop: kept — …"), its "## Sketches" list (S01 …: sketch ideas from Ideate and Define), chapter 4 (the Core Loop), 5 (Platform & Play) and 8 (the Rulebook); .planning/design/ORDER.md (the order of work, and why); .planning/design/RULEBOOK.md if it exists.
1. Open with mcp__bmuz__say {"line": "design.sketches"}.
2. Work out the list (your call, not asked), the creative's words first:
   - Each thing they said about the core loop that one small page could settle ("the UI is off", "picking 2 of 3 is slow", "I can't tell whose turn it is") → one variation sketch for that moment.
   - The GDD's Sketches list: each idea still open that the core loop didn't already answer.
   - Each one asks ONE question about one moment (sizes, timing, effects, a picker's layout, how a reveal reads): "kind": "feel". Never a second core-loop page (the loop is played; a rework of it happened in its own round).
   - A numbers question (odds, balance, first-player advantage) is answered by simulation or the math, not a page: "numbers": true, no kind.
   - Their ids: the GDD's own S number for a listed idea; a new one gets the next free S number (never the core loop's).
   - Nothing worth a sketch (the core loop answered it all): the list is empty.
3. The list is empty: say "design.sketches.none", then call step_done with {"plan": [], "build": "no"}.
4. Say "design.sketches.list" with "list" = the sketches joined with " · " ("S01 Space Force preview · S06 Action picker"), and "tests" = one line per sketch, "<id>: <how we'll know: what the creative will see or pick, one plain line>". Then, in a second call, the box "design.sketches.order" with "order" = the sketches in build order, as a list ("S01 Space Force preview"), so the box shows the order it asks about (F245, B014; a box never shares a call with a long line), and ask it.
   - "Change the order or the tests": {"wait": true}; their next message says what; change it, say the list again with the box.
5. For each sketch, decide (your call, not asked): its knobs (the 2–6 things the creative will want to move, "Speed", "Speed-up per hit") and its rules: the GDD's own rules for the moment it shows, quoted from chapter 8 or the rulebook. The helper who builds it reads them first, with Platform & Play (a computer-first game is played with a mouse: drag and drop, never buttons standing in for a drag).

Hand back:
- "plan": [{"id": "S06", "name": "Action picker", "kind": "feel", "question": "is picking 2 of 3 quick?", "test": "you pick without thinking", "numbers": false, "knobs": ["Card size"], "rules": ["<a rule, quoted>", …]}, {"id": "S03", "name": "Trap odds", "numbers": true, "question": …, "test": …}, …] in the agreed order
- "build": "yes" (or "no" when the list is empty)
The engine checks the list before anything is built (sketch-plan-check variation): every page sketch is a feel sketch with its rules, no id the core loop has, and feel sketches only when the core loop was kept (if it missed and was moved on from, only numbers questions, or none).
