// F241 tasks 8–12 (Muzzy, 2026-12-05 ~22:00, the Sirius Smugglers live look L1–L8): Design opens with a plan step that
// orders its parts per game; the engine keeps the guardrails, not the order; a sketch the creative rejects goes to rework
// (no values, no ➤ Send needed); helpers read the GDD's rules and Platform & Play before they build; the page opens before
// its card; the engine's bug line names what BMUZ failed to do. No-Claude tests; the motor's side is in
// plugin/tests/engine.test.tsx, "F241 rework" / "F241 plan".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'
import * as G from '../plugin/scripts/gdd.mjs'
import * as D from '../plugin/scripts/design.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const plugin = join(here, '..', 'plugin')
const script = E.parseScript(readFileSync(join(plugin, 'script.md'), 'utf8'))
const P = JSON.parse(readFileSync(join(plugin, 'pipelines', 'design.json'), 'utf8'))
const step = id => P.steps.find(s => s.id === id)
const PARTS = ['sketches', 'rules', 'content', 'time', 'scope2', 'players', 'look', 'screens']
const done = (...ids) => ({ ...E.freshState('design'), finished: ids })
// (F242: Design opens with the whole-GDD record check — the welcome, the sweep, its table — before the core loop)
const OPENING = ['welcome', 'record-sweep', 'record-table']
const firstOf = (state, n = 60) => {
  // runs the pipeline on paper: each next step finished in turn; returns the order steps ran in
  const ran = []
  let s = state
  for (let i = 0; i < n; i++) {
    const x = E.nextStep(P, s)
    if (!x) break
    ran.push(x.id)
    s = E.finish(s, x, null)
  }
  return ran
}
const withOrder = (order, extra = []) => {
  const s = E.finish(E.finish(done(...OPENING, ...extra), step('order'), { order: order.map(part => ({ part, why: 'x', risks: [] })) }), step('order-save'), null)
  return s
}

// ---- task 8: the plan step, and the parts it orders ----
test('task 8: after the welcome and the core loop, the plan step orders every part of Design\'s work (the menu); the Build Plan and the Review stay last', () => {
  assert.deepEqual(E.checkPipeline(P), [])
  assert.deepEqual(E.checkLines(P, script), [])
  // (2026-12-06: the core loop's seven steps come between, built in: see "core first" below)
  // (F242: and the record check's sweep and table after the welcome)
  assert.deepEqual(P.steps.slice(10, 12).map(s => s.id), ['order', 'order-save'])
  const o = step('order')
  assert.equal(o.kind, 'talk')
  assert.deepEqual(o.orders, PARTS)
  assert.ok(o.results.includes('order'))
  assert.deepEqual(o.lines, ['design.order', 'design.order.ok'])
  assert.deepEqual(o.must, ['design.order.ok'])
  assert.equal(o.craft, 'craft/design-order.md')
  assert.deepEqual(o.done.run.slice(-2), ['order-check', '{order}'])
  assert.ok(step('order-save').writes.includes('.planning/design/ORDER.md'))
  // every step between the plan and the Build Plan belongs to a part; the Build Plan needs the last step of every part
  const from = P.steps.indexOf(step('order-save')) + 1
  const to = P.steps.indexOf(step('plan'))
  for (const s of P.steps.slice(from, to)) assert.ok(PARTS.includes(s.part), s.id)
  for (const s of P.steps.slice(to)) assert.equal(s.part, undefined, s.id)
  const lastOf = part => P.steps.filter(s => s.part === part).pop().id
  assert.deepEqual([...step('plan').needs].sort(), PARTS.map(lastOf).sort())
})

test('task 8: with no plan yet the steps run in the file\'s order; with a plan, the parts run in its order, each part whole before the next', () => {
  assert.equal(E.nextStep(P, done(...OPENING, ...CORE_CHAIN)).id, 'order')
  // a finished board game, its core loop played: talk through a turn (the rulebook), then the variation sketches playing
  // it raised, the content, then the rest; look later
  const order = ['rules', 'sketches', 'content', 'time', 'scope2', 'players', 'screens', 'look']
  const ran = firstOf(withOrder(order))
  const partsRan = [...new Set(ran.map(id => step(id).part).filter(Boolean))]
  assert.deepEqual(partsRan, order)
  // each part runs whole: its steps are one run in the list
  for (const part of order) {
    const at = ran.map((id, i) => (step(id).part === part ? i : -1)).filter(i => i >= 0)
    assert.equal(at[at.length - 1] - at[0] + 1, at.length, part)
  }
  assert.deepEqual(ran.slice(-8), ['plan', 'plan-write', 'change', 'change-gdd', 'change-rb', 'review-show', 'review', 'approved'])
})

test('task 9: the engine checks the order against the hard rules (the steps\' needs), not the order itself', () => {
  assert.deepEqual(E.orderProblems(P, ['rules', 'sketches', 'content', 'time', 'scope2', 'players', 'screens', 'look']), [])
  assert.deepEqual(E.orderProblems(P, ['sketches', 'rules', 'content', 'time', 'scope2', 'players', 'look', 'screens']), [])
  // the second pass of scope comes after the rulebook it sizes up
  assert.match(E.orderProblems(P, ['scope2', 'rules', 'sketches', 'content', 'time', 'players', 'look', 'screens']).join(' '), /"scope2" needs "rules" first/)
  // look & sound is polish: never before the sketches, where the core loop is played and approved
  // (2026-12-06: the core loop is played before any order, so the look no longer waits for the "sketches" part — the
  // variation round — it is Claude's call where it goes)
  assert.deepEqual(E.orderProblems(P, ['rules', 'look', 'sketches', 'content', 'time', 'scope2', 'players', 'screens']), [])
  assert.match(E.orderProblems(P, ['rules', 'sketches']).join(' '), /the part "content" is missing/)
  assert.match(E.orderProblems(P, [...PARTS, 'boss']).join(' '), /"boss" isn't a part/)
  assert.match(E.orderProblems(P, [...PARTS, 'rules']).join(' '), /"rules" is in the order twice/)
})

test('task 9: the pipeline check refuses parts that no plan step orders, a plan step that orders nothing, and againTo on a step that doesn\'t send', () => {
  const base = { id: 'x', version: 1, steps: [
    { id: 'plan', kind: 'talk', tools: [], craft: 'craft/a.md', orders: ['a', 'b'], results: ['order'] },
    { id: 'a1', kind: 'script', needs: ['plan'], run: ['node', 'a.mjs'], part: 'a' },
    { id: 'b1', kind: 'script', needs: ['plan'], run: ['node', 'b.mjs'], part: 'b' },
  ] }
  assert.deepEqual(E.checkPipeline(base), [])
  const bad = JSON.parse(JSON.stringify(base))
  bad.steps[1].part = 'c'
  bad.steps[2].needs = []
  const said = E.checkPipeline(bad).join(' | ')
  assert.match(said, /step "plan" orders part "a", and no step has that "part"/)
  assert.match(said, /step "a1": part "c" isn't one that step "plan" orders/)
  assert.match(said, /step "b1" \(part "b"\) must come after the plan step/)
  const noResult = JSON.parse(JSON.stringify(base))
  noResult.steps[0].results = []
  assert.match(E.checkPipeline(noResult).join(' '), /hands back "order"/)
  const again = JSON.parse(JSON.stringify(base))
  again.steps[2] = { ...again.steps[2], kind: 'talk', tools: [], craft: 'craft/b.md', againTo: 'a1' }
  delete again.steps[2].run
  assert.match(E.checkPipeline(again).join(' '), /"againTo" is for a step that "sends"/)
})

test('task 9: a plan change mid-stage keeps the started parts in front, is refused when it breaks a hard rule, and is rebuilt from the journal', () => {
  let s = withOrder(['rules', 'sketches', 'content', 'time', 'scope2', 'players', 'screens', 'look'])
  s = E.finish(s, step('rules-ask'), { research: 'no', brief: '' })
  assert.deepEqual(E.planChangeProblems(P, s, ['rules', 'players', 'sketches', 'content', 'time', 'scope2', 'screens', 'look']), [])
  assert.match(E.planChangeProblems(P, s, ['sketches', 'rules', 'content', 'time', 'scope2', 'players', 'screens', 'look']).join(' '), /"rules" is already started/)
  assert.match(E.planChangeProblems(P, s, ['rules', 'scope2', 'sketches', 'content', 'time', 'players', 'screens', 'look']).join(' '), /"scope2" needs "(content|time)" first/)
  const changed = E.applyPlanChange(s, 'order', [{ part: 'rules' }, { part: 'players', why: 'online play is the biggest unknown' }, 'sketches', 'content', 'time', 'scope2', 'screens', 'look'])
  assert.deepEqual(E.planOrder(P, changed), ['rules', 'players', 'sketches', 'content', 'time', 'scope2', 'screens', 'look'])
  assert.equal(changed.resultsBy.order.order[0].why, 'x') // the reason the plan gave is kept
  assert.equal(changed.resultsBy.order.order[1].why, 'online play is the biggest unknown')
  const j = l => JSON.stringify(l)
  const lines = [
    j({ ev: 'step.done', step: 'welcome' }), j({ ev: 'step.done', step: 'order', result: { order: s.resultsBy.order.order } }), j({ ev: 'step.done', step: 'order-save' }),
    j({ ev: 'plan.change', step: 'order', order: ['rules', 'players', 'sketches', 'content', 'time', 'scope2', 'screens', 'look'] }),
  ]
  assert.deepEqual(E.planOrder(P, E.rebuildFromJournal('design', lines)), ['rules', 'players', 'sketches', 'content', 'time', 'scope2', 'screens', 'look'])
})

// A Sirius-Smugglers-like GDD: a finished board game being made digital, computer first; Define's risks in chapter 7.
function project({ first = 'computer; the phone might need too much extra tech' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f241-plan-'))
  mkdirSync(join(dir, '.bmuz'))
  mkdirSync(join(dir, '.planning'), { recursive: true })
  const by = { step: 'x', stage: 'Define', day: '2026-11-15' }
  let gdd = G.newGdd('Sirius Smugglers')
  gdd = G.applyResult(gdd, { chapters: {
    4: '**You pick 2 of your 3 actions to move and barter, then the Space Force follows your move**',
    5: `- **Where:** at a computer in a web browser\n- **First:** ${first}\n- **Who plays:** on one computer against the computer`,
    7: '- A good computer opponent is hard when hands are hidden\n- Online play must keep each hand secret\n- The 12-Planet board has to stay readable on a smaller screen',
  } }, 'chosen', by).text
  gdd = G.applyResult(gdd, { chapters: { 8: ['Fixed: "Barter: leave an Evidence token on the Planet, then reveal the card" (from the rules)'] } }, 'loose', by).text
  writeFileSync(join(dir, G.GDD), gdd)
  return dir
}

test('task 9: every Define risk is settled by a plan item (order-check), and the plan is saved in .planning with each reason', () => {
  const dir = project()
  // (2026-12-06: the core loop played first)
  D.sketchPrep(dir, [plan[0]], join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify(coreState('yes')))
  const order = [
    { part: 'rules', why: 'your rules are fixed and played: lay out the board and talk through a turn first', risks: [] },
    { part: 'sketches', why: 'then the core loop, rough but playable, before any feel', risks: [3] },
    { part: 'content', why: 'the 12 Planets and their links', risks: [] },
    { part: 'time', why: 'x', risks: [] }, { part: 'scope2', why: 'x', risks: [] },
    { part: 'players', why: 'the computer opponent and online rooms', risks: [1] },
    { part: 'screens', why: 'x', risks: [] }, { part: 'look', why: 'polish, last', risks: [] },
  ]
  assert.match(D.orderCheck(dir, P, order).join(' '), /risk 2 \("Online play must keep each hand secret"\) isn't settled by any part/)
  order[5].risks = [1, 2]
  assert.deepEqual(D.orderCheck(dir, P, order), [])
  assert.match(D.orderCheck(dir, P, [...order].reverse()).join(' '), /needs "sketches" first|needs "rules" first/)
  assert.match(D.orderCheck(dir, P, order.map(x => ({ ...x, why: '' }))).join(' '), /each part needs its "why"/)
  const md = D.orderSave(dir, order)
  assert.match(md, /1\. \*\*The Rulebook\*\*: your rules are fixed and played: lay out the board and talk through a turn first/)
  assert.match(md, /Online play must keep each hand secret → Players & Opponents/)
  assert.equal(readFileSync(join(dir, '.planning', 'design', 'ORDER.md'), 'utf8'), md)
})

// ---- task 9 + L8: the core loop before feel ----
const plan = [
  { id: 'S01', name: 'Core loop', kind: 'core', question: 'Does a whole turn play right on a screen?', test: 'you play two turns', knobs: [], rules: ['Barter: leave an Evidence token on the Planet, then reveal the card'] },
  { id: 'S02', name: 'Action picker', kind: 'feel', question: 'Is picking 2 of 3 quick?', test: 'you pick without thinking', knobs: ['Button size'], rules: ['pick 2 of your 3 actions'] },
  { id: 'S03', name: 'Trap odds', numbers: true, question: 'How often does a Trap spring?', test: 'the odds' },
]
test('task 9 (L8): the core loop before any feel sketch; each page sketch says its kind and the GDD rules for its moment', () => {
  const dir = project()
  // (2026-12-06: the first list is the core loop and numbers only; feel sketches wait for the variation round)
  assert.deepEqual(D.sketchPlanCheck(dir, [plan[0], plan[2]]), [])
  assert.match(D.sketchPlanCheck(dir, plan.filter(s => s.kind !== 'core')).join(' '), /S02 Action picker is a variation sketch/)
  assert.match(D.sketchPlanCheck(dir, [{ ...plan[0], kind: '' }, plan[1]]).join(' '), /S01 Core loop: "kind" is "core" .* or "feel"/)
  assert.match(D.sketchPlanCheck(dir, [{ ...plan[0], rules: [] }, plan[1]]).join(' '), /S01 Core loop: "rules"/)
  assert.match(D.sketchPlanCheck(dir, []).join(' '), /no core-loop page/)
  // (Muzzy 2026-12-05: one core-loop page, never one per question)
  assert.match(D.sketchPlanCheck(dir, [plan[0], { ...plan[1], kind: 'core' }]).join(' '), /S01, S02 are all core-loop sketches: the core loop is ONE page/)
  // (test runs: a sketch's test press or typed note is allowed in testAnswers)
  assert.equal(E.testAnswersProblem({ testAnswers: { order: {}, 'send:once': 'off the mark', 'send:S05': { now: {} } } }, '1'), null)
  assert.match(String(E.testAnswersProblem({ testAnswers: { 'send:x': 1 } }, '1')), /talk step ids/)
})

test('task 9 + 11: the first wave builds the core loop (and numbers), the feel sketches wait; each brief carries what to read and Platform & Play', () => {
  const dir = project()
  D.sketchPrep(dir, plan, join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ resultsBy: {}, againKept: {} }))
  const w1 = D.sketchDue(dir)
  assert.deepEqual(w1.due.map(s => s.id), ['S01', 'S03'])
  assert.equal(w1.wave, 'yes')
  const m = JSON.parse(readFileSync(join(dir, D.MANIFEST), 'utf8'))
  assert.deepEqual(m.sketches.map(s => s.status), ['due', 'later', 'due'])
  const core = w1.due[0]
  assert.match(core.platform, /at a computer in a web browser/)
  assert.match(core.input, /mouse.*drag and drop/)
  assert.doesNotMatch(core.input, /touch/)
  assert.deepEqual(core.rules, ['Barter: leave an Evidence token on the Planet, then reveal the card'])
  assert.ok(core.reads.some(r => /GDD\.md.*Platform & Play/.test(r)) && core.reads.some(r => /Rulebook/.test(r)))
  // the feel sketch isn't checked as built while it waits
  assert.doesNotMatch(D.sketchesCheck(dir).join(' '), /S02/)
  // the core loop kept (sketch-play's answers so far, kept across "again"): the feel sketch's wave
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ againKept: { 'sketch-play': { answers: [{ id: 'S01', answer: 'yes' }, { id: 'S03', answer: 'simulated' }] } } }))
  const w2 = D.sketchDue(dir)
  assert.deepEqual(w2.due.map(s => s.id), ['S02'])
  // a phone-first game's sketches are touch
  const phone = project({ first: 'phone' })
  D.sketchPrep(phone, plan, join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(phone, '.bmuz', 'state.json'), JSON.stringify({}))
  assert.match(D.sketchDue(phone).due[0].input, /touch/)
})

test('task 10: a sketch the creative rejected is rebuilt the way agreed (its notes and "how" in the brief), and must change before it shows again', () => {
  const dir = project()
  D.sketchPrep(dir, plan, join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({}))
  D.sketchDue(dir)
  // built
  const m = JSON.parse(readFileSync(join(dir, D.MANIFEST), 'utf8'))
  writeFileSync(join(dir, m.sketches[0].file), '<html>built <!-- bmuz send (F241) --> Copy values for Claude</html>')
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ againKept: { 'sketch-play': { answers: [{ id: 'S01', answer: 'rework', how: ['drag a card onto the Planet', 'no Next button'], notes: ['i expected drag and drop'] }] } } }))
  const w = D.sketchDue(dir)
  assert.deepEqual(w.due.map(s => s.id), ['S01'])
  assert.deepEqual(w.due[0].rework, { how: ['drag a card onto the Planet', 'no Next button'], notes: ['i expected drag and drop'] })
  assert.match(D.sketchesCheck(dir).join(' '), /S01 Core loop: .* isn't rebuilt yet/)
})

test('task 11 (L2): the sketch helper\'s brief lists what to read first, Platform & Play and how it is played (computer: mouse, drag and drop); a rework says what missed', async () => {
  const body = readFileSync(join(plugin, 'workflows', 'sketch-flow.js'), 'utf8').replace(/^export const meta = \{[\s\S]*?\n\}\n/, '')
  const prompts = []
  const run = new Function('args', 'agent', 'parallel', 'log', 'phase', `return (async () => {\n${body}\n})()`)
  const due = [
    { id: 'S01', name: 'Core loop', kind: 'core', question: 'Does a turn play right?', test: 'two turns', knobs: [], rules: ['Barter: leave an Evidence token first'], reads: ['.planning/GDD.md: chapter 5 Platform & Play', '.planning/GDD.md: chapter 8 Rulebook'], platform: '- **First:** computer', input: 'a computer with a mouse: drag and drop, click, hover', file: '.planning/research/sketches/S01-core-loop.html', rework: { how: ['drag a card onto the Planet'], notes: ['not useful at all'] } },
  ]
  await run({ plan: due, dir: '.planning/research/sketches' }, async (p, o) => { prompts.push(p); return 'built' }, async t => Promise.all(t.map(f => f())), () => {}, () => {})
  const p = prompts[0]
  assert.match(p, /Read these first, before you build anything:\n- \.planning\/GDD\.md: chapter 5 Platform & Play\n- \.planning\/GDD\.md: chapter 8 Rulebook/)
  assert.match(p, /Who plays it, and on what \(the GDD's Platform & Play\):\n- \*\*First:\*\* computer/)
  assert.match(p, /So it is played with a computer with a mouse: drag and drop, click, hover\. Build the controls for that/)
  assert.match(p, /The rules for this moment, from the GDD:\n- Barter: leave an Evidence token first/)
  assert.match(p, /the core loop, loose and playable: the whole game's loop in one page.*lay out the board; all the cards and decks; the setup deal; a starting hand; the action buttons; then one player takes several turns in a row.*Leave out card abilities firing/)
  assert.match(p, /This is a REBUILD: the last version missed\. What the creative said: not useful at all\nHow it works now, as agreed with them:\n- drag a card onto the Planet/)
  assert.doesNotMatch(p, /It must work on a phone \(touch\) and on a desktop \(mouse\)/)
})

// ---- task 10: the rework path's lines; the "missed" box; nothing needs values ----
test('task 10 (B010, L4–L6): the script\'s rework lines; a rejecting note is told apart; the sketch-play step can go back to build again', () => {
  const sp = step('sketch-play')
  assert.equal(sp.sends.missed, 'design.sketch.missed')
  assert.equal(sp.againTo, 'sketch-due')
  for (const id of ['design.sketch.missed', 'design.sketch.rework', 'design.sketch.rework.ok']) assert.ok(sp.lines.includes(id) && script.lines[id].added, id)
  const missed = E.renderLine(script, 'design.sketch.missed', { sketch: 'S03' })
  assert.equal(missed.box.question, 'S03 missed the mark. What next?')
  assert.deepEqual(missed.box.options.map(o => o.label), ['Rework it', 'Move on', 'Something to add'])
  assert.doesNotMatch(JSON.stringify(missed.box), /keep these values/i)
  const ok = E.renderLine(script, 'design.sketch.rework.ok', { sketch: 'S03' })
  assert.deepEqual(ok.box.options.map(o => o.label), ['Yes, rebuild it', 'Change it', 'Move on'])
  assert.equal(E.renderLine(script, 'design.sketch.rework', { sketch: 'S03', how: ['drag a card onto the Planet', 'no Next button'] }).text, "Here's how I'd rebuild S03, from the GDD and what you said:\n· drag a card onto the Planet\n· no Next button")
  // the live look's words are rejections; ordinary notes aren't
  for (const t of ["it just isn't reflective of what I'm expecting the experience to be like, so I don't htink it's useful at all.", 'This is pretty off the mark as well', 'needs a full rework', 'i expected drag and drop, not buttons']) assert.equal(E.soundsMissed(t), true, t)
  for (const t of ['the X looks too thin', 'love it, maybe a bit faster', 'make the buttons bigger']) assert.equal(E.soundsMissed(t), false, t)
})

test('task 10: "again" needs a reason (a rework with its "how", or a sketch kept); the result so far is kept and merged with the next round', () => {
  const sp = step('sketch-play')
  assert.match(E.againProblem(sp, { answers: [{ id: 'S01', answer: 'no' }] }), /Neither is in "answers"/)
  assert.match(E.againProblem(sp, { answers: [{ id: 'S01', answer: 'rework' }] }), /S01: a rework needs "how"/)
  assert.equal(E.againProblem(sp, { answers: [{ id: 'S01', answer: 'rework', how: ['drag'] }] }), null)
  assert.equal(E.againProblem(sp, { answers: [{ id: 'S01', answer: 'yes' }] }), null)
  // (the core loop's round from sketch-due on, and the later steps that need it — never run yet: since 2026-12-06 that is
  // the order of work and every part after it)
  const drop = [...E.againDrop(P, sp)]
  for (const id of ['sims', 'sketch-build', 'sketch-due', 'sketch-play', 'sketch-play-gdd', 'order', 'look', 'plan']) assert.ok(drop.includes(id), id)
  for (const id of ['welcome', 'sketches', 'sketch-prep']) assert.ok(!drop.includes(id), id)
  const kept = { answers: [{ id: 'S01', answer: 'rework', how: ['drag'] }, { id: 'S03', answer: 'simulated' }], decisions: ['S03 Trap odds: simulated — 1 in 6'], questions: [] }
  const merged = E.mergeAgain(kept, { answers: [{ id: 'S01', answer: 'yes', values: 'Speed 2' }], decisions: ['S01 Core loop: kept'], questions: [] })
  assert.deepEqual(merged.answers, [{ id: 'S01', answer: 'yes', values: 'Speed 2' }, { id: 'S03', answer: 'simulated' }])
  assert.deepEqual(merged.decisions, ['S03 Trap odds: simulated — 1 in 6', 'S01 Core loop: kept'])
  // the motor and the journal rebuild end the same
  let s = done(...OPENING)
  for (const id of ['sketches', 'sketch-prep', 'sketch-due', 'sketch-build', 'sims']) s = E.finish(s, step(id), null)
  s = E.begin(s, sp, 1)
  const again = E.applyAgain(s, sp, E.againDrop(P, sp), kept)
  assert.equal(E.nextStep(P, again).id, 'sketch-due')
  assert.deepEqual(again.againKept['sketch-play'], kept)
  const j = l => JSON.stringify(l)
  const lines = [...s.finished.map(id => j({ ev: 'step.done', step: id, ...(s.resultsBy[id] ? { result: s.resultsBy[id] } : {}) })), j({ ev: 'step.start', step: 'sketch-play', kind: 'talk' }), j({ ev: 'again', step: 'sketch-play', to: 'sketch-due', dropped: [...E.againDrop(P, sp)], kept })]
  const rebuilt = E.rebuildFromJournal('design', lines)
  assert.deepEqual(rebuilt.finished, again.finished)
  assert.deepEqual(rebuilt.againKept, again.againKept)
  assert.equal(E.finish(again, sp, merged).againKept['sketch-play'], undefined)
})

// ---- task 12: the bug line (L7) ----
test('task 12 (L7): BMUZ\'s own bug line names what BMUZ failed to do, and never says "your game"', () => {
  const l = script.lines['bug.engine']
  assert.doesNotMatch(l.text, /your game/i)
  assert.equal(E.renderLine(script, 'bug.engine', { failed: "take a 'rework it' answer", bug: 'B010 · No rework path · P1 — a feature doesn\'t work' }).text, "That one's on BMUZ: it couldn't take a 'rework it' answer. It's logged as B010 · No rework path · P1 — a feature doesn't work on BMUZ's own bug list and gets fixed there, so we carry on.")
})

// ---- Muzzy 2026-12-06 ("1. yes open design", after the hand-built Sirius core loop: "get it to the table fast!"): the
// core-loop page OPENS Design, built in, for every game; the order of work comes after it, from what playing it showed.
// Variation (one-question) sketches are listed only after the loop is kept: they are the order menu's "sketches" part. ----
const CORE_CHAIN = ['sketches', 'sketch-prep', 'sketch-due', 'sketch-build', 'sims', 'sketch-play', 'sketch-play-gdd']
const VARIATION_CHAIN = ['variations', 'variation-prep', 'variation-due', 'variation-build', 'variation-sims', 'variation-play', 'variation-play-gdd']
const coreState = (answer, extra = {}) => ({ pipeline: 'design', finished: [...OPENING, ...CORE_CHAIN], resultsBy: { 'sketch-play': { answers: [{ id: 'S01', answer }] } }, againKept: {}, ...extra })

test('core first: welcome → the core-loop page (listed, built, played, into the GDD) → THEN the order of work, for every game', () => {
  assert.deepEqual(E.checkPipeline(P), [])
  assert.deepEqual(E.checkLines(P, script), [])
  assert.deepEqual(P.steps.slice(0, 12).map(s => s.id), [...OPENING, ...CORE_CHAIN, 'order', 'order-save'])
  // built in: no part (the order can't place it), and no "when" but the build's own wave (it always runs)
  for (const id of CORE_CHAIN) assert.equal(step(id).part, undefined, id)
  for (const id of CORE_CHAIN.filter(id => id !== 'sketch-build')) assert.equal(step(id).when, undefined, id)
  assert.deepEqual(step('sketches').needs, ['record-table'])
  assert.deepEqual(step('order').needs, ['sketch-play-gdd'])
  assert.equal(step('sketch-play').againTo, 'sketch-due')
  assert.ok(step('sketches').opening.includes('design.core') && script.lines['design.core'].added)
  assert.deepEqual(step('sketches').done.run.slice(-3), ['sketch-plan-check', 'core', '{plan}'])
  // on paper: the core loop runs before the order, whatever the game
  const ran = firstOf(done())
  assert.deepEqual(ran.slice(0, 12), [...OPENING, ...CORE_CHAIN, 'order', 'order-save'])
})

test('core first: an order with no core loop played is impossible (the step needs it, and order-check refuses it)', () => {
  // the order step is never next while the core loop's steps are open
  for (let i = 0; i < CORE_CHAIN.length; i++) assert.notEqual(E.nextStep(P, done(...OPENING, ...CORE_CHAIN.slice(0, i))).id, 'order')
  assert.equal(E.nextStep(P, done(...OPENING, ...CORE_CHAIN)).id, 'order')
  const dir = project()
  const order = PARTS.map(part => ({ part, why: 'x', risks: part === 'players' ? [1, 2, 3] : [] }))
  // no state: nothing played
  assert.match(D.orderCheck(dir, P, order).join(' '), /the core loop hasn't been played yet/)
  D.sketchPrep(dir, [plan[0]], join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ pipeline: 'design', finished: [...OPENING, ...CORE_CHAIN], resultsBy: { 'sketch-play': { answers: [] } } }))
  assert.match(D.orderCheck(dir, P, order).join(' '), /the core loop hasn't been played yet/)
  // played (kept, or missed and moved on: the creative's call) → the order can be set
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify(coreState('yes')))
  assert.deepEqual(D.orderCheck(dir, P, order), [])
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify(coreState('no')))
  assert.deepEqual(D.orderCheck(dir, P, order), [])
  // the order step reads what playing it showed
  assert.match(readFileSync(join(plugin, 'craft', 'design-order.md'), 'utf8'), /sketches\.json/)
  assert.doesNotMatch(readFileSync(join(plugin, 'craft', 'design-order.md'), 'utf8'), /lay out the board and talk through one turn first \(rules\)/)
})

test('core first: the first round\'s list is the ONE core-loop page (and numbers questions); a feel sketch is refused there', () => {
  const dir = project()
  assert.deepEqual(D.sketchPlanCheck(dir, [plan[0], plan[2]], 'core'), [])
  assert.match(D.sketchPlanCheck(dir, plan, 'core').join(' '), /S02 Action picker is a variation sketch: those are listed after the core loop is played and kept/)
  assert.match(D.sketchPlanCheck(dir, [plan[2]], 'core').join(' '), /no core-loop page/)
  assert.match(D.sketchPlanCheck(dir, [], 'core').join(' '), /no core-loop page/)
  assert.match(D.sketchPlanCheck(dir, [plan[0], { ...plan[1], kind: 'core' }], 'core').join(' '), /the core loop is ONE page/)
})

test('core first: variation sketches are the "sketches" part, listed after the core loop is kept, from what playing it showed', () => {
  const vs = step('variations')
  assert.equal(vs.part, 'sketches')
  assert.deepEqual(vs.needs, ['order-save'])
  assert.ok(step('order').orders.includes('sketches'))
  for (const id of VARIATION_CHAIN) assert.equal(step(id).part, 'sketches', id)
  assert.equal(step('variation-play').againTo, 'variation-due')
  assert.ok(step('plan').needs.includes('variation-play-gdd') && !step('plan').needs.includes('sketch-play-gdd'))
  assert.deepEqual(vs.done.run.slice(-3), ['sketch-plan-check', 'variation', '{plan}'])
  assert.match(readFileSync(join(plugin, vs.craft), 'utf8'), /notes/)
  const dir = project()
  const core = plan[0]
  D.sketchPrep(dir, [core], join(plugin, 'templates', 'sketch-send.html'))
  const feel = [{ ...plan[1] }, plan[2]].map(x => ({ ...x, id: x.id === 'S03' ? 'S04' : x.id }))
  // the core loop not kept (moved on): no feel sketch yet
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify(coreState('no')))
  assert.match(D.sketchPlanCheck(dir, feel, 'variation').join(' '), /the core loop hasn't been kept/)
  // kept: the variation list is fine; no second core page; no id the core loop already has
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify(coreState('yes')))
  assert.deepEqual(D.sketchPlanCheck(dir, feel, 'variation'), [])
  assert.deepEqual(D.sketchPlanCheck(dir, [], 'variation'), [])
  assert.match(D.sketchPlanCheck(dir, [{ ...core, id: 'S09' }], 'variation').join(' '), /the core loop is already played/)
  assert.match(D.sketchPlanCheck(dir, [{ ...plan[1], id: 'S01' }], 'variation').join(' '), /S01 is the core loop's id already/)
  // the variation list joins the core loop's in sketches.json (the core page kept), and only they are built
  const m = D.sketchPrep(dir, feel, join(plugin, 'templates', 'sketch-send.html'), { append: true })
  assert.deepEqual(m.sketches.map(s => s.id), ['S01', 'S02', 'S04'])
  const st = coreState('yes')
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ ...st, resultsBy: { ...st.resultsBy, variations: { plan: feel, build: 'yes' } } }))
  // (review 1: the variation round's own keys)
  const w = D.sketchDue(dir, 'variation-play')
  assert.deepEqual(w.vdue.map(s => s.id), ['S02', 'S04'])
  assert.equal(w.vwave, 'yes')
})

test('core first: a project mid-Design on the old pipeline loads: a step whose needs moved ahead of it is put back, and a rework never drops work already done', () => {
  // the old pipeline ran the order first: welcome, order, order-save, then the rulebook started (current: the order step
  // being redone, say); none of the core loop's steps has run
  const old = { ...E.freshState('design'), finished: ['welcome', 'order', 'order-save', 'rules-ask'], resultsBy: { order: { order: PARTS.map(part => ({ part, why: 'x' })) } }, current: 'order', status: 'working', startedAt: 1 }
  const moved = E.movedBack(P, old)
  assert.equal(moved.current, null)
  assert.equal(moved.status, 'idle')
  assert.equal(E.movedBack(P, moved), null) // nothing more to put back
  assert.equal(E.movedBack(P, { ...old, current: 'rules-ask', finished: ['welcome', 'order', 'order-save'] }), null)
  // the core loop runs next (it has no part: before every part), the order already approved is kept
  // (F242: the whole-GDD record check comes first, then the core loop)
  assert.equal(E.nextStep(P, moved).id, 'record-sweep')
  assert.equal(firstOf(moved, 3)[2], 'sketches')
  assert.deepEqual(E.planOrder(P, moved), PARTS)
  // a rework of the core loop then drops only the core loop's round, never the finished rulebook or order
  let s = moved
  for (const id of ['sketches', 'sketch-prep', 'sketch-due', 'sketch-build', 'sims']) s = E.finish(s, step(id), null)
  const drop = E.againDrop(P, step('sketch-play'), s)
  for (const id of ['sketch-due', 'sketch-build', 'sims', 'sketch-play']) assert.ok(drop.has(id), id)
  for (const id of ['order', 'order-save', 'rules-ask', 'sketches', 'sketch-prep']) assert.ok(!drop.has(id), id)
  // the journal rebuild of such a run ends the same, with the moved step journaled
  const j = l => JSON.stringify(l)
  const lines = [j({ ev: 'step.done', step: 'welcome' }), j({ ev: 'step.done', step: 'order', result: old.resultsBy.order }), j({ ev: 'step.done', step: 'order-save' }), j({ ev: 'step.done', step: 'rules-ask' }), j({ ev: 'step.start', step: 'order', kind: 'talk' }), j({ ev: 'step.moved', step: 'order' })]
  const rebuilt = E.rebuildFromJournal('design', lines)
  assert.equal(rebuilt.current, null)
  assert.equal(E.nextStep(P, rebuilt).id, 'record-sweep') // (F242: the record check, then the core loop)
})

// ---- review of 9f29f0e..92d940b (main's rulings, 2026-12-06) ----
test('review 1: the variation round has its own result keys, so a skipped round never rebuilds the kept core-loop page', () => {
  assert.deepEqual(step('variation-due').results, ['vdue', 'vwave'])
  assert.equal(step('variation-build').when, '{vwave}')
  assert.equal(step('variation-build').args.plan, '{vdue}')
  assert.equal(step('sketch-build').when, '{wave}')
  // a core round that built (wave "yes"), then the variations list is empty: the rest of the round is skipped
  let s = done(...OPENING)
  for (const id of CORE_CHAIN) s = E.finish(s, step(id), id === 'sketch-due' ? { due: [{ id: 'S01' }], wave: 'yes' } : null)
  s = E.finish(s, step('order'), { order: PARTS.map(part => ({ part, why: 'x' })) })
  s = E.finish(s, step('order-save'), null)
  s = E.finish(s, step('variations'), { plan: [], build: 'no' })
  const skip = ['variation-prep', 'variation-due']
  s = E.applyWrap(s, skip, E.wrapEmpties(P, s, skip))
  assert.equal(s.results.wave, 'yes')
  assert.equal(E.isWanted(step('variation-build'), s.results), false)
  // and the script itself builds nothing for a round whose list said "no", the core page untouched
  const dir = project()
  D.sketchPrep(dir, [plan[0]], join(plugin, 'templates', 'sketch-send.html'))
  const m0 = readFileSync(join(dir, D.MANIFEST), 'utf8')
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ ...coreState('yes'), resultsBy: { ...coreState('yes').resultsBy, variations: { plan: [], build: 'no' } } }))
  assert.deepEqual(D.sketchDue(dir, 'variation-play'), { vdue: [], vwave: 'no' })
  assert.equal(readFileSync(join(dir, D.MANIFEST), 'utf8'), m0)
})

test('review 2: the core loop\'s play step can\'t finish without the core page answered (kept, or "no" = moved on), so the order never blocks on it', () => {
  assert.deepEqual(step('sketch-play').done.run.slice(-2), ['core-check', '{answers}'])
  assert.equal(step('variation-play').done, undefined)
  const dir = project()
  D.sketchPrep(dir, [plan[0], plan[2]], join(plugin, 'templates', 'sketch-send.html'))
  assert.match(D.coreCheck(dir, [{ id: 'S03', answer: 'simulated' }]).join(' '), /S01 Core loop .* hasn't been answered/)
  assert.match(D.coreCheck(dir, [{ id: 'S01', answer: 'rework', how: ['x'] }]).join(' '), /"again": true/)
  assert.deepEqual(D.coreCheck(dir, [{ id: 'S01', answer: 'yes' }]), [])
  assert.deepEqual(D.coreCheck(dir, [{ id: 'S01', answer: 'no' }]), [])
  // an old list (made before core first: no kind) has no core page: nothing to check
  const old = project()
  D.sketchPrep(old, [{ id: 'S01', name: 'Space Force preview', question: 'q', test: 't', knobs: ['Size'] }], join(plugin, 'templates', 'sketch-send.html'))
  assert.deepEqual(D.coreCheck(old, []), [])
})

// Sirius Smugglers' state as it was left (games/sirius-smugglers-bmuz-test, read 2026-12-06): made before the order step
// and sketch-due existed; mid sketch-play; four sketches with no kind.
const SIRIUS = () => ({ ...E.freshState('design'), current: 'sketch-play', status: 'working', startedAt: 1, finished: ['welcome', 'sketches', 'sketch-prep', 'sketch-build', 'sims'], resultsBy: { welcome: {}, sketches: { plan: ['Space Force preview', 'Action picker', 'Barter choice', 'Trap reveal'].map((name, i) => ({ id: `S0${i + 1}`, name, question: 'q', test: 't', numbers: false, knobs: ['Size'] })), build: 'yes' } } })
test('review 3: an old state (Sirius Smugglers\' shape) stays where it is: the steps added under finished work count as done, sketch-play stays current, the order runs after its round', () => {
  const s0 = SIRIUS()
  assert.equal(E.movedBack(P, s0), null)
  const settled = E.settleOld(P, s0)
  // (F242: the record check's opening steps were added under finished work too: they count as done — a project already
  // past Design's start gets no whole-GDD sweep; from here on every write is checked)
  assert.deepEqual(settled.skipped, ['record-sweep', 'record-table', 'sketch-due'])
  let s = settled.state
  assert.equal(s.current, 'sketch-play')
  assert.ok(s.finished.includes('sketch-due'))
  assert.equal(E.settleOld(P, s), null)
  s = E.finish(s, step('sketch-play'), { answers: [{ id: 'S01', answer: 'yes' }] })
  assert.deepEqual(firstOf(s, 3), ['sketch-play-gdd', 'order', 'order-save'])
  // its sketches have no kind: feel, not core; the order and the core-loop check take its old round as played
  const dir = project()
  D.sketchPrep(dir, s0.resultsBy.sketches.plan, join(plugin, 'templates', 'sketch-send.html'))
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ ...s0, finished: [...s0.finished, 'sketch-play', 'sketch-play-gdd'] }))
  assert.equal(D.corePlayed(dir), true)
  assert.deepEqual(D.coreCheck(dir, []), [])
  assert.deepEqual(D.sketchDue(dir).due.map(x => x.id), [])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, D.MANIFEST), 'utf8')).sketches.map(x => x.status), ['later', 'later', 'later', 'later'])
})

test('review 3: an old state whose order already finished never goes back into the core loop or redoes the order; the variation round never jumps into a started part', () => {
  const order = ['sketches', 'rules', 'content', 'time', 'scope2', 'players', 'look', 'screens'].map(part => ({ part, why: 'x' }))
  const old = { ...E.freshState('design'), current: 'flow', status: 'working', startedAt: 1, finished: ['welcome', 'order', 'order-save', 'rules-ask', 'rules-research'], resultsBy: { order: { order } } }
  const settled = E.settleOld(P, old)
  for (const id of CORE_CHAIN) assert.ok(settled.skipped.includes(id), id)
  assert.equal(settled.state.current, 'flow')
  assert.equal(E.movedBack(P, settled.state), null)
  // the rulebook is started: it runs whole before the variation round (first in the order) starts
  let s = E.finish(settled.state, step('flow'), null)
  const next = firstOf(s, 6)
  assert.deepEqual(next.slice(0, 6), ['flow-rb', 'flow-check', 'flow-check-rb', 'flow-check-gdd', 'sections', 'sections-rb'])
  assert.ok(!firstOf(s, 60).some(id => CORE_CHAIN.includes(id) || id === 'order'))
})

test('review 4: a step put back between steps is no longer blocked', () => {
  const s = { ...E.freshState('design'), current: 'order', status: 'blocked', blocked: { step: 'order', why: 'x' }, finished: ['welcome'] }
  const m = E.movedBack(P, s)
  assert.equal(m.blocked, null)
  assert.equal(m.status, 'idle')
})
