// F247 task 7: the review's fixes, pure engine (engine.js). Each test was seen red on 036ce49 before its fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as E from '../plugin/hooks/engine.js'

const NL = String.fromCharCode(10)
const REAL = E.parseScript(fs.readFileSync(new URL('../plugin/script.md', import.meta.url), 'utf8'))
const realCard = (id, slots = {}) => {
  const r = E.renderLine(REAL, id, slots)
  assert.ok(!r.error, r.error)
  return E.cardFrom([r], { step: 's', kind: 'step' })
}

// ---- review fix 8: AskUserQuestion's refusal names BMUZ's card, never "one short plain line" ----
test('review fix 8: the AskUserQuestion refusal tells Claude to ask with the card ({"ask": [{question, header, hint}]})', () => {
  assert.match(E.ASK_REFUSAL, /mcp__bmuz__say \{"ask": \[\{"question"/)
  assert.match(E.ASK_REFUSAL, /"header"/)
  assert.match(E.ASK_REFUSAL, /"hint"/)
  assert.doesNotMatch(E.ASK_REFUSAL, /plain line/)
})

// ---- review fix 6: a pick's added words (the journal's "more") are the creative's own words too ----
test('review fix 6: ideate.mjs answersFrom reads a pick\'s "more" as their words (quotes of them are checked against it)', async () => {
  const { answersFrom } = await import('../plugin/scripts/ideate.mjs')
  const lines = [JSON.stringify({ ev: 'answer', step: 'material', lines: ['ideate.material'], via: 'card', ruling: 'option', text: '"**Your Material**"="Never mind"', more: 'but there is a GitHub repo later' })]
  assert.deepEqual(answersFrom(lines), ['Never mind', 'but there is a GitHub repo later'])
})

// ---- review fix 5: a step's card ends with its step (finish, a gate sending back, undo, another step beginning) ----
const P5 = { id: 'x', version: 1, steps: [{ id: 'loop', kind: 'talk' }, { id: 'lock', kind: 'gate', needs: ['loop'], options: ['No', 'Yes'], approve: 'Yes', backTo: 'loop' }, { id: 'next', kind: 'talk', needs: ['lock'] }] }
const BOX5 = [{ id: 'q', kind: 'box', ask: 'Q?', box: { question: 'Q?', header: 'Q', options: [{ label: 'A' }, { label: 'B' }, { label: 'T', hint: 'Type' }] } }]
const card5 = (step, kind = 'step') => E.cardFrom(BOX5, { step, kind })
test('review fix 5: finish takes the step\'s card off (open or closed), so it never comes back when the step runs again', () => {
  let s = { ...E.freshState('x'), current: 'loop', status: 'working', startedAt: 1, card: card5('loop') }
  s = E.finish(s, P5.steps[0], {})
  assert.equal(s.card, null)
  s = E.begin(s, P5.steps[1], 2)
  const back = E.answerGate(P5, { ...s, card: card5('lock', 'gate') }, P5.steps[1], 'No')
  assert.equal(back.state.card, null, 'the gate\'s card goes when it sends the creative back')
  s = E.begin(back.state, P5.steps[0], 3)
  assert.equal(E.cardHold(s), null)
  assert.equal(E.cardInput(E.cardOpen(s), 'make the loop faster').act.type, 'pass')
  // a closed card (a wrap-up passes step_done with it on record) goes too
  assert.equal(E.finish({ ...E.freshState('x'), current: 'loop', status: 'working', card: { ...card5('loop'), mode: 'closed' } }, P5.steps[0], {}).card, null)
})
test('review fix 5: a step-in\'s card and the next-stage offer outlive a finish; the step card under a step-in does not', () => {
  const stepin = { ...E.cardFrom(BOX5, { step: 'loop', kind: 'stepin', stepin: 'bug.often' }), under: card5('loop') }
  const s = E.finish({ ...E.freshState('x'), current: 'loop', status: 'working', card: stepin }, P5.steps[0], {})
  assert.equal(s.card.kind, 'stepin')
  assert.equal(s.card.under, undefined)
  const offer = E.cardFrom(BOX5, { step: null, kind: 'offer' })
  assert.equal(E.finish({ ...E.freshState('x'), current: 'loop', status: 'working', card: offer }, P5.steps[0], {}).card, offer)
})
test('review fix 5: undo takes any card off — the next-stage offer too', () => {
  const s = { ...E.freshState('x'), finished: ['loop', 'lock', 'next'], current: null, status: 'idle', card: E.cardFrom(BOX5, { step: null, kind: 'offer' }) }
  const out = E.undoTo(P5, s, 'lock')
  assert.equal(out.state.card, null)
})
test('review fix 5: a step beginning drops another step\'s card; its own card (a restart) stays', () => {
  const s = { ...E.freshState('x'), finished: ['loop', 'lock'], current: null, status: 'idle', card: card5('loop') }
  assert.equal(E.begin(s, P5.steps[2], 5).card, null)
  const own = card5('next')
  assert.equal(E.begin({ ...s, card: own }, P5.steps[2], 5).card, own)
  // (a step-in's card belongs to no step: it stays)
  const stepin = E.cardFrom(BOX5, { step: 'loop', kind: 'stepin', stepin: 'bug.often' })
  assert.equal(E.begin({ ...s, card: stepin }, P5.steps[2], 5).card, stepin)
})

// ---- review fix 1: a leading number (main's call, keeping Muzzy's "a number may carry more words") ----
// A bare number picks (or points); a number + a clear separator (":" ")" "," "—") + words picks with those words; a
// number + plain words on a card that has a typing choice goes to Claude's ruling with both readings named; on a
// pick-only card it still picks with "more". Falling through as typed, the text is his, untouched.
const act = (c, t) => E.cardInput(c, t).act
test('review fix 1: a number glued to a word, or a year, is their own words — the text untouched, no choice reading', () => {
  const c = realCard('ideate.idea')
  for (const t of ['2-player co-op about tides', '1st place wins', '3d game', '4X strategy', '2026 is when it\'s set', '1st person puzzle']) {
    const a = act(c, t)
    assert.equal(a.type, 'typed', t)
    assert.equal(a.text, t, t)
    assert.equal(a.numbered, undefined, t)
  }
})
test('review fix 1: a number + plain words on a card with a typing choice is never stored at once: Claude rules it, both readings named', () => {
  const c = realCard('ideate.idea')
  const two = act(c, '2 players race a rising tide')
  assert.deepEqual(two, { type: 'typed', i: 0, line: 'ideate.idea', text: '2 players race a rising tide', choice: 'Tell me about it', numbered: { k: 1, labels: ['Not sure yet'], typing: false, more: 'players race a rising tide' } })
  assert.equal(E.cardInput(c, '2 players race a rising tide').card.mode, 'reading')
  assert.deepEqual(act(c, '3 kingdoms fight over one river').numbered, { k: 2, labels: ['It\'s in my notes'], typing: false, more: 'kingdoms fight over one river' })
  const duel = act(c, '1 v 1 duel in a lighthouse')
  assert.equal(duel.text, '1 v 1 duel in a lighthouse')
  assert.deepEqual(duel.numbered, { k: 0, labels: ['Tell me about it'], typing: true, more: 'v 1 duel in a lighthouse' })
  // (the numbered-answer cards: "2. They would say…" is their answer to question 2 as much as choice 2)
  for (const [id, t, slots] of [['ideate.feelings', '2. They would say "I almost had it"'], ['ideate.spark', '2 the moment in Outer Wilds when the sun explodes'], ['define.loop', '2. You draw, then place, so you can score'], ['ideate.open.ask', '2 to 4 players, about 20 minutes', { questions: ['How many players?', 'How long is a game?'] }]]) {
    const a = act(realCard(id, slots), t)
    assert.equal(a.type, 'typed', id)
    assert.equal(a.text, t, id)
    assert.equal(a.numbered.k, 1, id)
  }
})
test('review fix 1: a list typed one per line ("1. …" "2. …") is their own words, untouched', () => {
  const t = `1. a comeback in the last turn${NL}2. "that was close"`
  const a = act(realCard('ideate.feelings'), t)
  assert.equal(a.type, 'typed')
  assert.equal(a.text, t)
  assert.equal(a.numbered, undefined)
})
test('review fix 1: a bare number picks; a clear separator (":" ")" "," "—") + words picks with them; "2, 3" on a single-choice card is their words', () => {
  const c = realCard('ideate.idea')
  assert.deepEqual(act(c, '2').answer, { kind: 'pick', labels: ['Not sure yet'] })
  assert.deepEqual(act(c, '1'), { type: 'point', k: 0 })
  for (const t of ['2: only on weekends', '2) only on weekends', '2, only on weekends', '2 — only on weekends', '2—only on weekends', '2 – only on weekends']) {
    assert.deepEqual(act(c, t).answer, { kind: 'pick', labels: ['Not sure yet'], more: 'only on weekends' }, t)
  }
  // (a typing choice named clearly: his words are the answer, through that choice)
  assert.deepEqual(act(c, '1: a game about cats'), { type: 'typed', i: 0, line: 'ideate.idea', text: 'a game about cats', choice: 'Tell me about it' })
  const two = act(c, '2, 3')
  assert.equal(two.type, 'typed')
  assert.equal(two.text, '2, 3')
  // ("-" and "." are no separators: "2-player" is a word, "2." starts a numbered answer)
  assert.equal(act(c, '2- later').type, 'typed')
})
test('review fix 1: on a pick-only card a number + words still picks, with his words in "more"', () => {
  const c = realCard('bug.often')
  assert.equal(c.lines[0].pickOnly, true)
  assert.deepEqual(act(c, '1 yes really').answer, { kind: 'pick', labels: [c.lines[0].choices[0].label], more: 'yes really' })
  assert.deepEqual(act(c, '2. once, I think').answer, { kind: 'pick', labels: [c.lines[0].choices[1].label], more: 'once, I think' })
})
test('review fix 1: Claude\'s own question (one typing choice) takes every message as the answer — "1 v 1 duel", even "1"', () => {
  const c = E.cardFrom(E.adHocLines([{ question: 'How many players?', header: 'Players', hint: 'Type how many' }]).lines, { step: 's' })
  for (const t of ['1 v 1 duel', '1', '2 to 4']) {
    const a = act(c, t)
    assert.equal(a.type, 'typed', t)
    assert.equal(a.text, t, t)
    assert.equal(a.numbered, undefined, t)
  }
})
test('review fix 1: a reply with two readings needs "reading" with its ruling ("choice" | "own"); asked back needs none', () => {
  const reply = { step: 's', lines: ['ideate.idea'], text: '2 players race a rising tide', card: true, choice: 'Tell me about it', numbered: { k: 1, labels: ['Not sure yet'], typing: false, more: 'players race a rising tide' } }
  const note = E.rulingNote(reply)
  assert.match(note, /choice 2 "Not sure yet" plus their words "players race a rising tide"/)
  assert.match(note, /their own words "2 players race a rising tide"/)
  assert.match(note, /"reading": "choice" or "own"/)
  const st = { status: 'working', current: 's', reply }
  assert.match(E.applyRuling(st, 'answer').why, /"reading"/)
  assert.equal(E.applyRuling(st, 'answer', 'own').reading, 'own')
  assert.equal(E.applyRuling(st, 'answer', 'choice').reading, 'choice')
  assert.equal(E.applyRuling(st, 'asked back').why, undefined)
  assert.match(E.applyRuling(st, 'answer', 'mine').why, /"reading"/)
})

// ---- review fix 4: the typing choice pointed at (the first, from the start) is carried with their words ----
test('review fix 4: their words carry the pointed typing choice — "Partly" from the start, "Something to add" after its number', () => {
  const c = realCard('design.sketch.answered', { sketch: 'S02' })
  assert.equal(act(c, 'the timer bar should be red').choice, 'Partly')
  const pointed = E.cardInput(c, '4')
  assert.deepEqual(pointed.act, { type: 'point', k: 3 })
  assert.deepEqual(E.cardInput(pointed.card, 'the timer bar should be red').act, { type: 'typed', i: 0, line: 'design.sketch.answered', text: 'the timer bar should be red', choice: 'Something to add' })
  const eight = realCard('define.feelings.eight')
  assert.equal(act(eight, 'challenge and discovery').choice, 'Tell me')
  assert.equal(act(E.cardInput(eight, '3').card, 'a feeling of home').choice, 'None of them')
  assert.match(E.rulingNote({ step: 's', lines: ['design.sketch.answered'], text: 'the timer bar should be red', card: true, choice: 'Something to add' }), /through the choice "Something to add"/)
})
