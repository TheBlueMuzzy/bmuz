Craft note (design, step "order" — The Order of Work, F241: Muzzy 2026-12-05, "put some brain behind it, rather than just following a perfect script… as the PM and the ENG, you have knowledge of what order things would be best to approach it with").

Design's parts are a menu, not a fixed sequence. You put them in the order that fits THIS game, riskiest first; the engine then runs Design in that order. The engine keeps only the hard rules (a part that needs another comes after it; nothing that is polish before the core loop is played): order-check refuses an order that breaks one, saying which.

The parts (the "part" names you hand back):
- sketches — Sketches: small playable pages. The first one for a game is the core loop, loose and playable, in one page: the board laid out, the cards and decks, the setup deal, a starting hand, the action buttons, several turns in a row (no card abilities or special effects yet). Feel sketches (how one moment feels or reads) are built only once the core loop is kept.
- rules — The Rulebook: one turn talked through step by step, then outward (winning, setup, pieces, each action, edge cases).
- content — Content & Balance: every kind of thing in the game, in tables (cards, Planets, units, numbers).
- time — Change Over Time: what changes within a game and between games.
- scope2 — Scope & Risks, second pass (after the rulebook, the content and Change Over Time: it sizes up what they added).
- players — Players & Opponents: the computer opponent, online play, saving; starts the TDD.
- look — Look & Sound: polish. After the sketches, where the core loop is played.
- screens — Screens & Menus (after the rulebook).
The Build Plan and the Blueprint Review always come last; they aren't ordered.

1. Read first (Read, Glob, Grep; nothing asked): .planning/GDD.md — chapter 4 The Core Loop, 5 Platform & Play, 6 Scope, 7 Risks & Unknowns (Define's risks, numbered 1, 2, 3… in the order they're listed), 8 Rulebook ("Fixed:" lines are rules from their own material), the Sketches list, Open Questions and Decisions; .planning/research/ideate-so-far.json ("path": "convert" = a finished game being made digital, "fresh" = a new idea) if it's there; .planning/design/RULEBOOK.md if it exists.
2. Work out where the game stands (your reading, not asked):
   - Are the rules fixed (written down, "Fixed:" lines, played on paper) or still open?
   - Has it been played (on paper, at a table), or is it an idea?
   - What does Platform & Play say (computer first → a mouse, drag and drop; phone first → touch)?
   - Which of Define's risks is the biggest, and which part settles each?
3. Decide the order, riskiest first, one plain reason each from THIS game:
   - A finished game being made digital (rules fixed, played on paper): its rules are known and its fun is proven, so the risk is the translation to a screen. Lay out the board and talk through one turn first (rules), then a rough playable core loop (sketches: the board laid out, a whole turn on the screen), then the content tables the board needs; feel sketches, the look and the screens later. (Muzzy on Sirius Smugglers: "if the board was laid out, and we talked through it a bit more rather than the piecemeal approach, I think it would actually come together faster… the things you're asking for are almost polish related, when you haven't even sorted out the core loop with a proto.")
   - A brand-new idea: the risk is whether it's fun at all. Quick sketches of the main action early (sketches first: "is it fun at all?"), then the rulebook from what they show.
   - A risk that is a part's own subject goes early when it could change everything else (a hidden-information game going online: Players & Opponents before the screens).
4. Say mcp__bmuz__say {"line": "design.order", "slots": {"game": "<the game's name>", "has": "<what it already has, in a few words: rules fixed and played on paper, computer first, …>", "order": ["<Part name>: <why, one plain line>", …], "risks": ["<risk, short> → <Part name>", … one per risk in chapter 7]}}. It is long, so it is shown in a turn of its own: end your turn; the engine carries the step on.
5. Then mcp__bmuz__say {"line": "design.order.ok"} and ask the box.
   - "Change it": {"wait": true}; their next message says what. Weigh it honestly (their ideas are often simpler and better); change the order, say "design.order" again with the new order and ask the box again.
6. An auto run: take the order you worked out.

Hand back:
- "order": [{"part": "rules", "why": "<the plain reason you said>", "risks": [<the numbers of chapter 7's risks this part settles>]}, …] — every part once, in the agreed order. Every risk in chapter 7 is settled by some part (order-check refuses the step otherwise, naming the risk).
