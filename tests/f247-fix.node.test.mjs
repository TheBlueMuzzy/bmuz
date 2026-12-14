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
