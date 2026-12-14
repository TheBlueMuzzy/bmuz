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
