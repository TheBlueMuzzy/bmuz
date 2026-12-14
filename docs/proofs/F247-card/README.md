# F247 proof: BMUZ's own question card (2026-12-14)

A throwaway dev mod Muzzy tried live, 9 rounds, in Claude's own session. It is the reference for building F247 into
the engine (plugin/hooks/register.tsx), not code to ship. The rules it proved are in framework ROADMAP F247.

To run it again: copy this folder to `~/.claude/dev-mods/<session>/bmuz-card/` in a session that loaded the
plugin-authoring skill (or `claude --plugin-dir <this folder>`), then type `/bmuz-card`.

What it proved, round by round: a typed reply's origin is `composer`; "?" first opens Claude Code's help, so
"What's this for?" is a button (a cyan chip: `[ label ]` didn't read as one); a toast is missed, so a pick flashes ✓
and the next card shows; a choice is a way to answer by typing (points the chat box hint) or a whole answer, never a
step; a dropped prompt stays in the chat box, so the card empties it with `$.prompt.fill`; a prompt.submit hook
can't submit (it would wait on itself), so "submit" posts after a moment; every card has a close; no number
hotkeys, nothing answers until Enter, a number may carry more words; the summary ends on "Submit answers" and the
answers go to the chat as his own message.
