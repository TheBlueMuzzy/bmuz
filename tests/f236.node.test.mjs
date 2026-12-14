// F236 — BMUZ hands back with a card (2026-11-15). No-Claude tests, one block per task; the motor's side (the say tool,
// the box guard, the wait) is in plugin/tests/engine.test.tsx, "F236".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const plugin = join(here, '..', 'plugin')
const NL = String.fromCharCode(10)

// ---- task 1: the step card (Done · Try it · Your to-do), engine-rendered from the box's own script lines ----
const CARD_SCRIPT = [
  '# Test', '',
  '## t.played · box · added',
  'done: **{name}** is ready. It answers: {question}',
  'try: {file}',
  'todo: Try moving: {knobs}.[[ Then {extra}.]]',
  '? Played {sketch}?',
  'header: Played it?',
  '- I played it — no values to keep',
  '- Not yet — next, tell me when you\'ve played it',
  '',
  '## t.plain · box',
  '? Keep it?',
  'header: Keep?',
  '- Yes',
  '- No',
  '',
  '## t.only · box · added',
  'todo: Look at the chart.',
  '? Anything wrong?',
  'header: Chart',
  '- All right',
  '- Move some — next, tell me which',
  '',
].join(NL)

test('task 1: a box may carry a card (done / try / todo lines before its question); the script reads it', () => {
  const s = E.parseScript(CARD_SCRIPT)
  // (F247: this old fixture's choices break the card rules — checked in card-format.node.test.mjs, not here)
  assert.deepEqual(s.problems.filter(p => !s.cardProblems.includes(p)), [])
  assert.deepEqual(s.lines['t.played'].box.card, { done: '**{name}** is ready. It answers: {question}', try: '{file}', todo: 'Try moving: {knobs}.[[ Then {extra}.]]' })
  assert.equal(s.lines['t.played'].box.question, 'Played {sketch}?')
  assert.equal(s.lines['t.plain'].box.card, undefined)
  // a card line after the question is the question's own words, never a card part; an unknown part is a problem
  const bad = E.parseScript(['## t.x · box', 'seen: what you see', '? Q?', 'header: Q', '- A', '- B'].join(NL))
  assert.match(bad.problems.join(' '), /box "t.x": the line "seen: what you see"/)
})

test('task 1: the card renders with the card\'s labels, one line each, parts with nothing to say left out; the box is as before', () => {
  const s = E.parseScript(CARD_SCRIPT)
  const r = E.renderLine(s, 't.played', { name: 'S02 Action picker', question: 'Is picking quick?', file: 'file:///p/S02.html (open in your browser now)', knobs: 'Button size and Picker position', sketch: 'S02' })
  assert.equal(r.error, undefined)
  assert.equal(r.card, `**Done:** **S02 Action picker** is ready. It answers: Is picking quick?${NL}**Try it:** file:///p/S02.html (open in your browser now)${NL}**Your to-do:** Try moving: Button size and Picker position.`)
  assert.equal(r.box.question, 'Played S02?')
  assert.equal(r.box.header, 'Played it?')
  // a card with only a to-do: only that line
  assert.equal(E.renderLine(s, 't.only', {}).card, '**Your to-do:** Look at the chart.')
  // a plain box has no card
  assert.equal(E.renderLine(s, 't.plain', {}).card, undefined)
  // a card part's slot left out is refused like any slot (never a card with a hole)
  assert.match(E.renderLine(s, 't.played', { name: 'S02', question: 'Q?', knobs: 'k', sketch: 'S02' }).error, /needs \{file\}/)
})


// ---- task 2: no bare wait — every wait names what it waits for ----
const script = E.parseScript(readFileSync(join(plugin, 'script.md'), 'utf8'))




// ---- task 3: sketches — the page opened, "Played it?" first, "Did it answer the question?" only after ----
const DESIGN = JSON.parse(readFileSync(join(plugin, 'pipelines', 'design.json'), 'utf8'))

// (F241, B007: the "Played it?" box is gone — the card hands back alone and BMUZ waits for ➤ Send to Claude; its new shape
// is tested in tests/f241.node.test.mjs. What F236 settled still holds: the card, its page opened, "Did it answer?" after.)
test('task 3: Design\'s sketch-play hands each sketch back with a card (its page opened), "Did it answer?" only after', () => {
  const play = E.stepById(DESIGN, 'sketch-play')
  assert.ok(play.lines.includes('design.sketch.played') && play.lines.includes('design.sketch.answered'))
  assert.deepEqual(E.checkPipeline(DESIGN), [])
  const l = script.lines['design.sketch.played']
  assert.ok(l && l.added && l.card)
  assert.deepEqual(Object.keys(l.card), ['done', 'try', 'todo'])
  assert.match(l.card.try, /\{file\}/)
  assert.equal(script.lines['design.sketch.played'].box, undefined)
  // the ready line (a bare link, its own turn) is gone; "Did it answer?" asks nothing to paste
  assert.equal(script.lines['design.sketch.ready'], undefined)
  assert.ok(!script.lines['design.sketch.answered'].box.options.some(o => /paste/i.test(o.description)))
})

test('task 3: "follows" is checked — the lines are the step\'s own, and a line can\'t follow itself', () => {
  const p = { id: 'x', version: 1, steps: [{ id: 's', kind: 'talk', tools: [], craft: 'craft/x.md', lines: ['a.one', 'a.two'], follows: { 'a.two': 'a.three' } }] }
  assert.match(E.checkPipeline(p).join(' '), /"follows": "a\.three" isn't one of its "lines"/)
  p.steps[0].follows = { 'a.two': 'a.two' }
  assert.match(E.checkPipeline(p).join(' '), /can't follow itself/)
})

// ---- task 4: every hand-back with something to open or do carries it in a card; the check refuses one that doesn't ----
const HB = E.parseScript([
  '## t.ready · say', '**{name}** is ready: {link}', '',
  '## t.report · say', '**The Roadmap**', 'The whole journey ahead, on your project page: {link}', '· Milestones: {milestones}', '· Features: {features}', '· What each needs: {needs}', '',
  '## t.chart · box', '? It\'s drawn on your project page too: {link}. Anything in the wrong box?', 'header: Chart', '- All right', '- Move some — next, tell me which', '',
  '## t.carded · box', 'try: {link}', '? Anything in the wrong box?', 'header: Chart', '- All right', '- Move some — next, tell me which', '',
  '## t.badtry · box', 'try: have a look at it', '? Anything wrong?', 'header: Chart', '- All right', '- Move some — next, tell me which', '',
  '## t.knobs · say', 'Try moving: {knobs}. When a setting feels right, press "Copy values for Claude".', '',
].join(NL))
const stepWith = lines => ({ id: 'x', version: 1, steps: [{ id: 's', kind: 'talk', tools: [], craft: 'craft/x.md', lines }] })

test('task 4: a short line with something to open or do, or a box with a link in its question, is refused: it goes in the card', () => {
  assert.match(E.handbackProblems(stepWith(['t.ready']), HB).join(' '), /step "s": the line "t\.ready" hands back something to open or do \(\{link\}\) outside a card/)
  assert.match(E.handbackProblems(stepWith(['t.knobs']), HB).join(' '), /"t\.knobs" hands back something to open or do \(Try moving\)/)
  assert.match(E.handbackProblems(stepWith(['t.chart']), HB).join(' '), /the box "t\.chart" has something to open in its question \(\{link\}\): put it in its card/)
  assert.deepEqual(E.handbackProblems(stepWith(['t.carded']), HB), [])
  // a long report shown in a turn of its own (the engine opens the project page for it) is no hand-back
  assert.deepEqual(E.handbackProblems(stepWith(['t.report']), HB), [])
  // a card's Try it names what BMUZ opens: a {file} or a {link}, never only words
  assert.match(E.handbackProblems(stepWith(['t.badtry']), HB).join(' '), /the box "t\.badtry": its card's "try" must name what BMUZ opens: \{file\} or \{link\}/)
})

test('task 4: every real pipeline (Ideate → Release) passes; the scope chart and the look sketches hand back with their card', () => {
  for (const f of readdirSync(join(plugin, 'pipelines'))) {
    const p = JSON.parse(readFileSync(join(plugin, 'pipelines', f), 'utf8'))
    assert.deepEqual(E.handbackProblems(p, script), [], f)
  }
  assert.match(script.lines['define.scope.chart.here'].box.card.try, /\{link\}/)
  assert.doesNotMatch(script.lines['define.scope.chart.here'].box.question, /\{link\}/)
  const look = script.lines['design.look.pick'].box.card
  assert.equal(look.done, 'From your references, here are {n} look sketches, side by side at real phone size:')
  assert.equal(look.try, '{file}')
  const pick = E.stepById(JSON.parse(readFileSync(join(plugin, 'pipelines', 'design.json'), 'utf8')), 'look-pick')
  assert.equal(pick.lines.includes('design.look.sketches'), false)
})
