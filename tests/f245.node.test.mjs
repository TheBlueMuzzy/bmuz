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

test('F245 task 1: a reply typed into the box ("Type something.") is their words, not an option; a picked option is', () => {
  const box = SIRIUS.oldBox
  const typed = E.boxReplies(asked('design.rulebook.ok', box), qs(box), { result: SIRIUS.replies[0] })
  assert.equal(typed.length, 1)
  assert.equal(typed[0].line, 'design.rulebook.ok')
  assert.equal(typed[0].option, false)
  assert.equal(typed[0].text, "what question am I answering? reframe the question. you're waiting because you didn't ask anything.")
  assert.equal(E.needsRuling(typed), true)
  const yes = E.boxReplies(asked('design.rulebook.ok', box), qs(box), { result: 'Your questions have been answered: "Is that right?"="Yes". You can now continue with these answers in mind.' })
  assert.deepEqual(yes.map(r => [r.option, r.text]), [[true, 'Yes']])
  assert.equal(E.needsRuling(yes), false)
  // (a label with its description, as Claude Code may send it, is the option too)
  const change = E.boxReplies(asked('design.rulebook.ok', box), qs(box), { result: '"Is that right?"="Change something — next, tell me what".' })
  assert.equal(change[0].option, true)
})

test('F245 task 1: two boxes in one call are read apart; a reply the engine can\'t read is held for a ruling (never taken as an answer)', () => {
  const a = { question: 'Who plays?', header: 'Who', multiSelect: false, options: [{ label: 'Two', description: '' }, { label: 'Four', description: '' }] }
  const b = { question: 'How long?', header: 'Time', multiSelect: false, options: [{ label: 'Short', description: '' }, { label: 'Long', description: '' }] }
  const both = [{ id: 'x.who', n: 1, box: a }, { id: 'x.long', n: 2, box: b }]
  const r = E.boxReplies(both, [...qs(a), ...qs(b)], { result: 'User has answered your questions: "Who plays?"="Two", "How long?"="what do you mean by long?". You can now continue.' })
  assert.deepEqual(r.map(x => [x.line, x.option, x.text]), [['x.who', true, 'Two'], ['x.long', false, 'what do you mean by long?']])
  const odd = E.boxReplies(both, [...qs(a), ...qs(b)], { result: 'something else entirely' })
  assert.equal(E.needsRuling(odd), true)
})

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
  assert.deepEqual(E.askedBackOpen(back.state), ['design.rulebook.ok'])
  assert.match(String(E.askedBackHold(back.state)), /design\.rulebook\.ok/)
  // the same line answered later closes it
  const yes = E.applyRuling({ ...back.state, reply: { ...reply, text: 'Yes', replies: [{ line: 'design.rulebook.ok', text: 'yes, those are right', option: false }] } }, { 'design.rulebook.ok': 'answer' })
  assert.deepEqual(yes.answered, ['design.rulebook.ok'])
  assert.deepEqual(E.askedBackOpen(yes.state), [])
  assert.equal(E.askedBackHold(yes.state), null)
  // a free question (or a wait) asked back is open again: their next message is still the answer
  const ask = { step: 'sections', line: 'wait', text: 'Your to-do: tell me what' }
  const free = E.applyRuling({ status: 'working', current: 'sections', reply: { step: 'sections', lines: ['wait'], via: 'typed', text: 'tell you what?', ask } }, 'asked back')
  assert.deepEqual(free.state.ask, ask)
  assert.deepEqual(E.askedBackOpen(free.state), [])
})

test('F245 task 2: after "asked back" the same box may be reworded — the options stay the script\'s, the thing it checks stays shown; the bare question again is no reword', () => {
  const r = E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: LINES })
  assert.equal(r.error, undefined)
  const words = 'For the Hidden information section of your rulebook: did I write these rules the way your game works?'
  const re = E.rewordBox(r, words)
  assert.equal(re.why, undefined)
  assert.ok(re.box.question.includes(words))
  for (const l of LINES) assert.ok(re.box.question.includes(l), l)
  assert.deepEqual(re.box.options, r.box.options)
  assert.equal(re.box.header, r.box.header)
  assert.match(E.rewordBox(r, r.ask).why, /same words|restat/i)
  assert.match(E.rewordBox(r, '').why, /reword/)
  assert.match(E.rewordBox(r, 'x'.repeat(E.REWORD_MAX + 1)).why, /long/)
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

test('F245 task 2: ASK_RULE and SCRIPT_RULE tell Claude to judge every reply first and how to reword after asked back', () => {
  for (const rule of [E.ASK_RULE, E.SCRIPT_RULE]) {
    assert.match(rule, /asked back/)
    assert.match(rule, /I don't understand|what am I answering/)
  }
  assert.match(E.SCRIPT_RULE, /"ruling"/)
  assert.match(E.SCRIPT_RULE, /"reword"/)
  assert.match(E.SCRIPT_RULE, /WHAT must be settled/)
})

test('F245 (Sirius night): two "what question am I answering?" replies are both asked back — nothing stored, and the reworded box names the section', () => {
  const r = E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: LINES })
  let state = { status: 'working', current: 'sections' }
  const stored = []
  for (const text of SIRIUS.replies) {
    const res = { result: text.replace('"Is that right?"', JSON.stringify(r.box.question)) }
    const replies = E.boxReplies(asked('design.rulebook.ok', r.box), qs(r.box), res)
    assert.equal(E.needsRuling(replies), true)
    state = { ...state, reply: { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: E.answerText(res), replies } }
    const out = E.applyRuling(state, 'asked back')
    stored.push(...out.answered)
    state = out.state
    const re = E.rewordBox(r, `Your rulebook's ${SIRIUS.section} section, as I wrote it below: does it match how your game works?`)
    assert.match(re.box.question, /Hidden information/)
  }
  assert.deepEqual(stored, [])
  assert.deepEqual(E.askedBackOpen(state), ['design.rulebook.ok'])
})

// ---- F245 fix pass (review of 70c8574..b72351e) ----
test('F245 fix 2: an ask-back belongs to that box — its line and what it is about — so answering another section never clears it', () => {
  const hidden = E.renderLine(script, 'design.rulebook.ok', { section: 'Hidden information', lines: LINES })
  const keywords = E.renderLine(script, 'design.rulebook.ok', { section: 'Keywords', lines: ['Seed: a card you plant'] })
  assert.notEqual(E.boxKey(hidden), E.boxKey(keywords))
  // (the same section with its lines changed is the same box)
  assert.equal(E.boxKey(hidden), E.boxKey(E.renderLine(script, 'design.rulebook.ok', { section: 'Hidden information', lines: ['Your hand is hidden.'] })))
  const reply = { step: 'sections', lines: ['design.rulebook.ok'], via: 'box', text: 'x', replies: [{ line: 'design.rulebook.ok', text: 'what question am I answering?', option: false }], asked: [{ id: 'design.rulebook.ok', key: E.boxKey(hidden), box: hidden.box }] }
  const back = E.applyRuling({ status: 'working', current: 'sections', reply }, 'asked back').state
  assert.ok(E.askedBackFor(back, 'design.rulebook.ok', E.boxKey(hidden)))
  assert.ok(!E.askedBackFor(back, 'design.rulebook.ok', E.boxKey(keywords)))
  const other = E.clearAskedBack(back, [{ line: 'design.rulebook.ok', key: E.boxKey(keywords) }])
  assert.deepEqual(E.askedBackOpen(other), ['design.rulebook.ok'])
  assert.deepEqual(E.askedBackOpen(E.clearAskedBack(back, [{ line: 'design.rulebook.ok', key: E.boxKey(hidden) }])), [])
})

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

test('F245 fix 5: the script\'s question in other case or with other punctuation is no reword, nor is it with the shown lines pasted in', () => {
  const r = E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: LINES })
  for (const w of [r.ask.toUpperCase(), `${r.ask}!`, 'is hidden information right', `${r.ask.replace('?', '?!')}`, `${r.show}\n${r.ask}`]) assert.match(String(E.rewordBox(r, w).why), /same words/, w)
})

test('F245 fix 6: a check box\'s picked option is read as the option however Claude Code echoes its many-line question', () => {
  const r = E.renderLine(script, 'design.rulebook.ok', { section: SIRIUS.section, lines: LINES })
  assert.ok(r.box.question.includes('\n'))
  const echoes = [r.box.question, r.box.question.replace(/\s*\n\s*/g, ' '), r.box.question.replace(/\n/g, '\n')]
  for (const q of echoes) {
    const got = E.boxReplies(asked('design.rulebook.ok', r.box), qs(r.box), { result: `Your questions have been answered: "${q}"="Yes". You can now continue with these answers in mind.` })
    assert.deepEqual(got.map(x => [x.option, x.text]), [[true, 'Yes']], q.slice(0, 40))
  }
})

test('F245 fix 7: "pick any" labels that hold commas are read whole', () => {
  const box = { question: 'Which should be polished?', header: 'Polish', multiSelect: true, options: [{ label: 'Art, music', description: '' }, { label: 'Sound', description: '' }, { label: 'Menus', description: '' }] }
  const read = v => E.boxReplies(asked('deliver.standins.box', box), qs(box), { result: `"Which should be polished?"="${v}".` })[0].option
  assert.equal(read('Art, music, Sound'), true)
  assert.equal(read('Art, music'), true)
  assert.equal(read('Sound, Art, music'), true)
  assert.equal(read('Art'), false)
  assert.equal(read('Art, music, and the logo'), false)
})
