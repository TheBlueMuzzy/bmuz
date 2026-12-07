Craft note (design, step "order" — The Order of Work, F241: Muzzy 2026-12-05, "put some brain behind it, rather than just following a perfect script… as the PM and the ENG, you have knowledge of what order things would be best to approach it with"; 2026-12-06: it comes right after the core loop is played, "get it to the table fast!").

The core loop has been played (The Core Loop opened Design, for every game: one playable page, reworked until kept). Now you order the rest of Design from what playing it showed. Design's parts are a menu, not a fixed sequence: you put them in the order that fits THIS game, riskiest first; the engine then runs Design in that order. The engine keeps only the hard rules (a part that needs another comes after it): order-check refuses an order that breaks one, saying which, and refuses any order before the core loop was played.

The parts (the "part" names you hand back):
- sketches — Variation Sketches: the variation sketches, each one small page asking ONE question about one moment (sizes, timing, a picker's layout, how a reveal reads), from what the creative said about the core loop and the GDD's sketch list; numbers questions by simulation. Early when playing the loop raised such questions (a note like "the UI is off pretty bad"); late, or nearly empty, when it raised none.
- rules — The Rulebook: one turn talked through step by step, then outward (winning, setup, pieces, each action, edge cases).
- content — Content & Balance: every kind of thing in the game, in tables (cards, Planets, units, numbers).
- time — Change Over Time: what changes within a game and between games.
- scope2 — Scope & Risks, second pass (after the rulebook, the content and Change Over Time: it sizes up what they added).
- players — Players & Opponents: the computer opponent, online play, saving; starts the TDD.
- look — Look & Sound: the style, tested at real size (polish: it rarely settles a risk).
- screens — Screens & Menus (after the rulebook).
The Build Plan and the Blueprint Review always come last; they aren't ordered.

1. Read first (Read, Glob, Grep; nothing asked):
   - What playing the core loop showed: .planning/research/sketches/sketches.json — the core-loop page ("kind": "core"): its "notes" (everything the creative typed while playing it), "values", "rework" (how it was rebuilt, if it missed); and the GDD's Decisions and Open Questions the core loop's round wrote ("S05 Core loop: kept — …", "… still open").
   - .planning/GDD.md — chapter 4 The Core Loop, 5 Platform & Play, 6 Scope, 7 Risks & Unknowns (Define's risks, numbered 1, 2, 3… in the order they're listed), 8 Rulebook ("Fixed:" lines are rules from their own material), the Sketches list; .planning/research/ideate-so-far.json ("path": "convert" = a finished game being made digital, "fresh" = a new idea) if it's there; .planning/design/RULEBOOK.md if it exists.
2. Work out where the game stands (your reading, not asked):
   - What did playing the core loop show: what worked, what the creative said was off, what they asked about? Each of those points at a part (the UI is off → variation sketches or Screens & Menus; "how does a Trap work again?" → the rulebook; "the opponent did nothing" → Players & Opponents).
   - Are the rules fixed (written down, "Fixed:" lines, played on paper) or still open?
   - What does Platform & Play say (computer first → a mouse, drag and drop; phone first → touch)?
   - Which of Define's risks is the biggest, and which part settles each?
3. Decide the order, riskiest first, one plain reason each from THIS game, led by what playing the core loop showed: the thing that most worried or surprised the creative while playing goes first. A risk that is a part's own subject goes early when it could change everything else (a hidden-information game going online: Players & Opponents before the screens). Polish (the look) goes late unless playing showed the look is the risk.
4. Say mcp__bmuz__say {"line": "design.order", "slots": {"game": "<the game's name>", "has": "<what it already has, in a few words: rules fixed and played on paper, computer first, …>", "played": "<what playing the core loop showed, in a few words, their words where you can: kept, \"the UI is off pretty bad\", turns felt slow>", "order": ["<Part name>: <why, one plain line>", …], "risks": ["<risk, short> → <Part name>", … one per risk in chapter 7]}}. It is long, so it is shown in a turn of its own: end your turn; the engine carries the step on.
5. Then mcp__bmuz__say {"line": "design.order.ok", "slots": {"order": ["<Part name>", … the parts in order, names only]}} and ask the box (it shows the order it asks about: F245, B014).
   - "Change it": {"wait": true}; their next message says what. Weigh it honestly (their ideas are often simpler and better); change the order, say "design.order" again with the new order and ask the box again.
6. An auto run: take the order you worked out.

Hand back:
- "order": [{"part": "rules", "why": "<the plain reason you said>", "risks": [<the numbers of chapter 7's risks this part settles>]}, …] — every part once, in the agreed order. Every risk in chapter 7 is settled by some part (order-check refuses the step otherwise, naming the risk).
