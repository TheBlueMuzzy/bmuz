// F246: a correction reaches every copy. A decision that replaces an earlier one (a correction) marks the old Decision
// replaced in place, and every other place the old rule was written (GDD chapters, Decisions, RULEBOOK.md sections and
// its Flow) waits for Claude's ruling through the record check: rewritten (the copy now says the new rule) · true (why).
// The rulebook's done-check (rules-done, rulebook.mjs done-show) refuses "First pass done." while a copy is left.
// The miss (Sirius Smugglers, Design 2026-12-07): after the creative's win correction ("face up OR face down"), the GDD's
// Decisions said "Replaces the earlier note", yet the rulebook's Flow still read "C.2 … This is the only way to win by
// Contract", the old Decision stayed as it was, chapter 4 kept the old loop line, and rules-done passed it.
// Fixture: "Harbor Run", a stand-in game written for these tests with the same shape as that miss (the old rule said
// again in other words in the Flow, chapter 4's loop line and the summary); the bmuz repo is public, so no real game
// text goes in it. The real files were checked on a scratch copy (SPRINT F246 notes). Runs without Claude.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as G from '../plugin/scripts/gdd.mjs'
import * as R from '../plugin/scripts/record.mjs'
import * as RB from '../plugin/scripts/rulebook.mjs'
import * as M from '../plugin/scripts/marks.mjs'
import * as E from '../plugin/hooks/engine.js'

const gddScript = fileURLToPath(new URL('../plugin/scripts/gdd.mjs', import.meta.url))
const recScript = fileURLToPath(new URL('../plugin/scripts/record.mjs', import.meta.url))
const rbScript = fileURLToPath(new URL('../plugin/scripts/rulebook.mjs', import.meta.url))
const by = { step: 'sections', stage: 'Design', day: '2026-12-07' }

// ---- the stand-in game ----
const OLD = '2026-12-07 · A found Order is flipped face up and stays visible; trading on a face-down Order pays the bonus (your Clue back, +1 Fuel, your action board clears); you only win by trading on an Order that is already face up while you hold its 3 Cargo (you said: "trade on a hidden order and it flips up, you get the bonus. trade on a face up one and you win or you don\'t")'
const OTHER = [
  '2026-12-05 · Setup: each Captain starts with 2 Cargo in hand and 1 Fuel (you said: "two cargo and a fuel")',
  '2026-12-06 · Ties for fewest Clues go to most Fuel (you said: "fuel breaks ties")',
  '2026-12-06 · A Snare you place always goes face down (you said: "snares are always hidden")',
]
const LOOP_LINE = '- **The Flow:** 20 steps: choose 2 actions; A Sail (gain 1 Fuel) · B Gate · C Trade: leave a Clue, then C.1 face-down Order (flip it face up, your Clue back, +1 Fuel, your board clears) · C.2 face-up Order and you hold its 3 Cargo = WIN · C.3 face-up Order without them = nothing · C.4 Snare · C.5 Cargo to hand'
const FLOW = [
  'Choose your 1st action (Sail, Gate or Trade), then your 2nd.',
  'A Sail: move 1 Port left or right and gain 1 Fuel.',
  'C Trade: first leave 1 Clue on your Port, then the card there decides.',
  'C.1 Order, face down: flip it face up (it stays visible), your Clue there comes back, gain 1 Fuel, your action board clears. Finding it never wins on its own.',
  'C.2 Order, face up, you hold its 3 Cargo symbols: YOU WIN. This is the only way to win by Order.',
  'C.3 Order, face up, you don\'t hold its 3: nothing more happens.',
  'C.5 Cargo: it goes into your hand.',
]
const RULEBOOK_RESULT = {
  name: 'Harbor Run',
  overview: 'You are a Captain racing rivals to fill one hidden Order while the Harbor Patrol follows your moves.',
  components: ['12 Ports', '10 Orders (2 in play)', '30 Cargo cards', '12 Fuel'],
  win: 'Fill an Order: hold its 3 Cargo when you trade on it. Or be the cleanest Captain when the Patrol catches someone.',
  setup: ['Deal 2 Orders and 10 Cargo face down, one to each Port.', 'Each Captain: 2 Cargo in hand, 1 Fuel, 7 Clues.'],
  flow: FLOW,
  actions: [{ name: 'Sail', text: 'Move 1 Port left or right. Gain 1 Fuel.' }],
  keywords: [{ term: 'Order', meaning: 'a card naming 3 Cargo symbols; fill it to win' }],
  log: 'First pass from the creative\'s notes.',
}
function standIn() {
  let gdd = G.newGdd('Harbor Run')
  gdd = G.writeChapter(gdd, 4, ['**Trade, sail and steer the Patrol onto your rivals.**', '- **Each step:** pick 2 of 3 actions; the Patrol follows a Sail or a Gate', LOOP_LINE].join('\n'), 'worked out', by).text
  gdd = G.writeChapter(gdd, 6, '**Must:** the whole loop on one screen', 'chosen', by).text
  gdd = G.addToList(gdd, 'Decisions', [...OTHER, OLD]).text
  const rb = RB.applyRulebook('', RULEBOOK_RESULT, by).text
  gdd = G.writeChapter(gdd, 8, RB.summary(rb), 'worked out', by).text
  return { gdd, rb }
}
function project({ gdd, rb } = standIn()) {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f246-'))
  mkdirSync(join(dir, '.planning', 'design'), { recursive: true })
  mkdirSync(join(dir, '.bmuz'), { recursive: true })
  writeFileSync(join(dir, '.planning', 'GDD.md'), gdd)
  if (rb !== null) writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), rb)
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ pipeline: 'design', resultsBy: {} }))
  return dir
}
const run = (script, dir, ...args) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, BMUZ_TEST: '1' } })
  const last = String(r.stdout || '').trim().split('\n').pop() || '{}'
  let out = null
  try { out = JSON.parse(last) } catch (e) { out = { raw: last } }
  return { code: r.status, out, stdout: String(r.stdout || ''), stderr: r.stderr }
}
const decide = (dir, d) => run(gddScript, dir, 'decision', JSON.stringify({ step: 'sections', stage: 'Design', ...d }))
const readGdd = dir => readFileSync(join(dir, '.planning', 'GDD.md'), 'utf8')
const readRb = dir => readFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), 'utf8')
const readRec = dir => JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8'))
const CORRECTION = { decision: 'Correction: you win by trading on an Order face up OR face down while holding its 3 Cargo (a face-down Order is always flipped when traded on)', said: 'you can win on a face up OR face down order', chapters: [8] }

// ---- Task 1: a replacing decision ----
test('decisions have stable ids (d-xxxxxx), and a replaced one keeps its id', () => {
  const { gdd } = standIn()
  const ds = R.listDecisions(gdd)
  assert.equal(ds.length, 4)
  for (const d of ds) assert.match(d.id, /^d-[0-9a-f]{6}$/)
  assert.equal(new Set(ds.map(d => d.id)).size, 4)
  const old = ds.find(d => d.text === OLD)
  assert.ok(old)
  assert.deepEqual(R.listDecisions(gdd).map(d => d.id), ds.map(d => d.id))
  const marked = R.markReplaced(gdd, old.id, { what: 'the new rule', day: '2026-12-08', id: 'd-123456' })
  const again = R.listDecisions(marked).find(d => d.id === old.id)
  assert.ok(again, 'the replaced decision keeps its id')
  assert.equal(again.replaced, true)
  assert.equal(again.text, OLD)
})

test('a decision that replaces an earlier one (by its words) marks the old line replaced in place, never deleted; the new one names it', () => {
  const dir = project()
  const r = decide(dir, { ...CORRECTION, replaces: 'only win by trading on an Order that is already face up' })
  assert.equal(r.code, 0, r.stdout)
  assert.equal(r.out.ok, true)
  const old = R.listDecisions(standIn().gdd).find(d => d.text === OLD)
  assert.equal(r.out.replaced, old.id)
  const doc = readGdd(dir)
  const lines = G.readList(doc, 'Decisions')
  // the old line is still there, where it was (after the others, before the new one), struck and marked
  const at = lines.findIndex(l => l.includes('A found Order is flipped face up'))
  assert.ok(at >= 0, 'the old decision is never deleted')
  assert.match(lines[at], /^~~2026-12-07 · A found Order is flipped face up .*~~ · Replaced by: "Correction: you win by trading on an Order face up OR face down/)
  assert.equal(lines.filter(l => l.includes('A found Order is flipped face up')).length, 1)
  const now = lines.findIndex(l => /^\d{4}-\d\d-\d\d · Correction: you win by trading/.test(l))
  assert.ok(now > at)
  assert.match(lines[now], new RegExp(`\\(replaces ${old.id}\\)`))
  // the record remembers the replacement and the chapters it was tagged to
  const rec = readRec(dir)
  assert.equal(rec.replaced[old.id].by, R.listDecisions(doc).find(d => /Correction: you win/.test(d.text)).id)
  assert.deepEqual(rec.replaced[old.id].chapters, [8])
})

test('"replaces" by id works the same; an id that is not a Decision, or one already replaced, is refused', () => {
  const dir = project()
  const old = R.listDecisions(readGdd(dir)).find(d => d.text === OLD)
  const r = decide(dir, { ...CORRECTION, replaces: old.id })
  assert.equal(r.out.ok, true, r.stdout)
  assert.equal(r.out.replaced, old.id)
  const before = readGdd(dir)
  const again = decide(dir, { decision: 'Another change to winning', replaces: old.id })
  assert.equal(again.code, 1)
  assert.match(again.out.say, /already replaced/)
  const none = decide(dir, { decision: 'Another change to winning', replaces: 'd-000000' })
  assert.equal(none.code, 1)
  assert.match(none.out.say, /isn't a Decision/)
  assert.equal(readGdd(dir), before, 'a refused decision writes nothing')
})

test('"replaces" words that match no Decision, or several, are refused (naming the ones it could be, with ids); nothing is written', () => {
  const dir = project()
  const before = readGdd(dir)
  const none = decide(dir, { ...CORRECTION, replaces: 'pirates may board at night' })
  assert.equal(none.code, 1)
  assert.match(none.out.say, /no Decision/)
  const several = decide(dir, { ...CORRECTION, replaces: 'Fuel' })
  assert.equal(several.code, 1)
  assert.match(several.out.say, /several Decisions/)
  for (const d of R.listDecisions(before).filter(d => /Fuel/.test(d.text))) assert.ok(several.out.say.includes(d.id), `names ${d.id}`)
  assert.equal(readGdd(dir), before)
})

test('a decision that says it corrects an earlier one but names none is refused: say which ("replaces")', () => {
  const dir = project()
  const before = readGdd(dir)
  const r = decide(dir, { decision: 'Correction: you win by trading on an Order face up OR face down. Replaces the earlier note that only a face-up Order can win', said: 'face up or face down', chapters: [8] })
  assert.equal(r.code, 1)
  assert.match(r.out.say, /"replaces"/)
  assert.equal(readGdd(dir), before)
  // an ordinary decision that uses the word in a rule is not a correction
  const ok = decide(dir, { decision: 'A new Cargo replaces a sprung Snare on its Port', chapters: [8] })
  assert.equal(ok.code, 0, ok.stdout)
})
