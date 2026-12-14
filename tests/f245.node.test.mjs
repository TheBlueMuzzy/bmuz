// F245 — A reply that asks back is not an answer (Sirius Smugglers, Design 3.2 The Rulebook, 2026-12-07: after two
// "what question am I answering?" replies the same bare "Is that right?" came back, and the engine refused Claude's
// reworded box). Runs without Claude: the engine's own logic — reading a box's reply, the ruling, the hold, the reword,
// and the check boxes that carry what they check (B014).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const script = E.parseScript(readFileSync(join(here, '..', 'plugin', 'script.md'), 'utf8'))
const design = JSON.parse(readFileSync(join(here, '..', 'plugin', 'pipelines', 'design.json'), 'utf8'))
const SIRIUS = JSON.parse(readFileSync(join(here, 'fixtures', 'f245-sirius-rulebook.json'), 'utf8'))
const LINES = SIRIUS.sectionSaid.split('\n').slice(1).map(l => l.replace(/^·\s*/, ''))

// The box as the engine hands it out, and AskUserQuestion's questions for it.
const asked = (id, box) => [{ id, n: 1, box }]
const qs = box => [{ question: box.question, header: box.header, multiSelect: !!box.multiSelect, options: box.options }]



test('F245 task 1: the ruling is one of answer · correction · asked back, for every line of the reply', () => {
  const reply = { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: 'x' }
  assert.deepEqual(E.readRuling(reply, 'asked back').byLine, { 'design.rulebook.ok': 'asked back' })
  assert.deepEqual(E.readRuling(reply, 'Asked-back').byLine, { 'design.rulebook.ok': 'asked back' })
  assert.deepEqual(E.readRuling(reply, 'correction').byLine, { 'design.rulebook.ok': 'correction' })
  assert.match(E.readRuling(reply, 'maybe').why, /answer.*correction.*asked back/)
  assert.match(E.readRuling(null, 'answer').why, /no reply waits/)
  const two = { step: 's', lines: ['x.who', 'x.long'], via: 'box', text: 'x' }
  assert.deepEqual(E.readRuling(two, { 'x.who': 'answer', 'x.long': 'asked back' }).byLine, { 'x.who': 'answer', 'x.long': 'asked back' })
  assert.match(E.readRuling(two, { 'x.who': 'answer' }).why, /x\.long/)
  assert.match(E.readRuling(two, { 'x.who': 'answer', 'x.long': 'answer', 'x.other': 'answer' }).why, /x\.other/)
})

test('F245 task 1: while a reply waits for its ruling, nothing can store it — no box, no step_done, no write, no line; the ruling itself and reading pass', () => {
  const state = { status: 'working', current: 'sections', reply: { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: 'what question am I answering?' } }
  for (const tool of ['AskUserQuestion', E.ENGINE_TOOL, 'Write', 'Edit', E.SAY_TOOL]) assert.match(String(E.rulingHold(state, tool, { line: 'design.rulebook.names' })), /ruling/, tool)
  assert.equal(E.rulingHold(state, E.SAY_TOOL, { ruling: 'asked back' }), null)
  assert.equal(E.rulingHold(state, 'Read', {}), null)
  assert.equal(E.rulingHold({ ...state, current: 'other' }, 'AskUserQuestion', {}), null)
  assert.equal(E.rulingHold({ ...state, reply: null }, 'AskUserQuestion', {}), null)
})

test('F245 task 1: asked back stores nothing and keeps the step open; an answer stores it; a free question asked back stays open', () => {
  const reply = { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: SIRIUS.replies[0], replies: [{ line: 'design.rulebook.ok', text: 'what question am I answering?', option: false }] }
  const state = { status: 'working', current: 'sections', reply }
  const back = E.applyRuling(state, { 'design.rulebook.ok': 'asked back' })
  assert.deepEqual(back.answered, [])
  assert.deepEqual(back.askedBack, [{ line: 'design.rulebook.ok', words: 'what question am I answering?' }])
  assert.equal(back.state.reply, null)
  // the same line answered later stores it
  const yes = E.applyRuling({ ...back.state, reply: { ...reply, text: 'Yes', replies: [{ line: 'design.rulebook.ok', text: 'yes, those are right', option: false }] } }, { 'design.rulebook.ok': 'answer' })
  assert.deepEqual(yes.answered, ['design.rulebook.ok'])
  // (F247) a card's typed reply asked back: the card keeps the question (no ask-back record, no free question opened)
  const card = E.applyRuling({ status: 'working', current: 'sections', reply: { step: 'sections', lines: ['design.rulebook.ok'], via: 'card', text: 'what?', card: true, ask: { step: 'sections', line: 'design.rulebook.ok', text: 'Is that right?', card: true } } }, 'asked back')
  assert.equal(card.state.askedBack, null)
  assert.equal(card.state.ask, undefined)
  // a free question asked back is open again: their next message is still the answer
  const ask = { step: 'sections', line: 'ideate.open.ask', text: 'Where does it happen?' }
  const free = E.applyRuling({ status: 'working', current: 'sections', reply: { step: 'sections', lines: ['ideate.open.ask'], via: 'typed', text: 'where what?', ask } }, 'asked back')
  assert.deepEqual(free.state.ask, ask)
})


test('F245 task 3 (B014): design.rulebook.ok names and shows the section it checks; the engine refuses it without them', () => {
  assert.match(E.renderLine(script, 'design.rulebook.ok', {}).error, /\{section\}|\{lines\}/)
  assert.match(E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section }).error, /\{lines\}/)
  assert.match(E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: [] }).error, /\{lines\}/)
  const r = E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: LINES })
  assert.match(r.box.question, /Is Hidden information right\?/)
  for (const l of LINES) assert.ok(r.box.question.includes(l), l)
  assert.notEqual(E.plainWords(r.box.question), 'Is that right?')
  // the section is no longer said apart, above a box that covers it
  const sections = design.steps.find(s => s.id === 'sections')
  assert.ok(!sections.lines.includes('design.rulebook.section'))
  assert.deepEqual(sections.must, ['design.rulebook.ok'])
  assert.equal(script.lines['design.rulebook.section'], undefined)
})

// The check boxes that were asked in a call of their own, after the thing they check was said in another (the sweep).
// (develop.plan.box is a gate: its plan card is the engine's own show file, right before it, and a gate's words come
// from the engine's vars, not Claude's slots — left as it is)
export const CHECK_BOXES = ['design.rulebook.ok', 'design.rulebook.flow.ok', 'define.rules.ok', 'define.pitch.how', 'design.order.ok', 'design.sketches.order', 'design.scope2.pitch']

test('F245 task 3: every check box asked on its own carries what it checks ("show:"), and is refused without it', () => {
  for (const id of CHECK_BOXES) {
    const l = script.lines[id]
    assert.ok(l && l.kind === 'box', id)
    assert.ok(l.box.show, `${id} has no "show:"`)
    assert.match(String(E.renderLine(script, id, {}).error), /needs \{/, id)
  }
  // (the approved words of the question are kept: the thing is shown with them)
  assert.equal(script.lines['define.pitch.how'].box.question, "How's that?")
  assert.match(E.renderLine(script, 'define.pitch.how', { pitch: 'Smuggle contraband past the law.' }).box.question, /Smuggle contraband past the law\.\nHow's that\?/)
})

test('F245 task 2 (F247): ASK_RULE and SCRIPT_RULE tell Claude to judge every reply first; asked back keeps the card on that question', () => {
  for (const rule of [E.ASK_RULE, E.SCRIPT_RULE]) {
    assert.match(rule, /asked back/)
    assert.match(rule, /I don't understand|what am I answering/)
  }
  assert.match(E.SCRIPT_RULE, /"ruling"/)
  assert.match(E.SCRIPT_RULE, /the card stays up on that question/)
  assert.doesNotMatch(E.SCRIPT_RULE, /"reword"/)
})


// ---- F245 fix pass (review of 70c8574..b72351e) ----

test('F245 fix 3: a finished step (a wrap-up too) and a step taken off leave no reply waiting and no ask-back behind', () => {
  const st = { status: 'working', current: 'sections', finished: [], results: {}, retries: {}, reply: { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: 'x' }, askedBack: { step: 'sections', items: [{ line: 'design.rulebook.ok', key: 'k', words: 'what?' }] } }
  const done = E.finish(st, { id: 'sections' }, {})
  assert.equal(done.reply ?? null, null)
  assert.equal(done.askedBack ?? null, null)
  const p = { steps: [{ id: 'sections', kind: 'talk' }, { id: 'ok', kind: 'gate', needs: ['sections'], approve: 'Yes', backTo: 'sections' }] }
  const back = E.answerGate(p, { ...st, finished: ['sections'], current: 'ok', status: 'waiting' }, p.steps[1], 'No').state
  assert.equal(back.reply ?? null, null)
  assert.equal(back.askedBack ?? null, null)
})



