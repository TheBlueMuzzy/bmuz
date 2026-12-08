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

// ---- Task 2: every copy queued (a new record-check item kind, "copy": rewritten · true) ----
// (the stand-in's other copy of the old rule: a Decision said earlier, in other words — Sirius's "Bartering on an already
// face-up Contract gives none of this")
const COPY_DECISION = '2026-12-06 · Flipping a face-down Order you cannot fill yet: your Clue comes back, +1 Fuel, your action board clears; trading on an Order already face up gives none of this (you said: "the bonus is only for flipping one")'
function withCopyDecision() {
  const s = standIn()
  const lines = s.gdd.split('\n')
  const at = lines.findIndex(l => l === `- ${OTHER[2]}`)
  lines.splice(at + 1, 0, `- ${COPY_DECISION}`)
  return { gdd: lines.join('\n'), rb: s.rb }
}
const replaceWin = dir => decide(dir, { ...CORRECTION, replaces: 'only win by trading on an Order that is already face up' })
const copies = dir => readRec(dir).pending.filter(p => p.kind === 'copy')
const C2 = 'C.2 Order, face up, you hold its 3 Cargo symbols: YOU WIN. This is the only way to win by Order.'

test('the miss: replacing the win decision queues every copy of the old rule — the rulebook Flow\'s C.2 line, chapter 4\'s loop line, the chapter 8 summary and the earlier Decision that said it again — and not lines that only share a word or two', () => {
  const dir = project(withCopyDecision())
  const r = replaceWin(dir)
  assert.equal(r.code, 0, r.stdout)
  const cs = copies(dir)
  const has = (file, re) => cs.find(c => c.file === file && re.test(c.text))
  const flow = has('.planning/design/RULEBOOK.md', /C\.2 Order, face up, you hold its 3 Cargo symbols: YOU WIN\. This is the only way to win by Order\./)
  assert.ok(flow, `the Flow's C.2 line is queued (queued: ${cs.map(c => c.where).join(' | ')})`)
  assert.equal(flow.where, 'RULEBOOK · The Flow')
  const loop = has('.planning/GDD.md', /C\.2 face-up Order and you hold its 3 Cargo = WIN/)
  assert.ok(loop, 'chapter 4\'s loop line is queued')
  assert.equal(loop.chapter, 4)
  assert.equal(loop.where, 'GDD ch 4 · The Core Loop')
  assert.ok(cs.find(c => c.chapter === 8 && /The Flow/.test(c.text)), 'the chapter 8 summary of the Flow is queued')
  assert.ok(cs.find(c => c.where === 'GDD Decisions' && /Flipping a face-down Order you cannot fill yet/.test(c.text)), 'the earlier Decision that says it again is queued')
  for (const c of cs) {
    assert.match(c.id, /^c-[0-9a-f]{6}$/)
    assert.equal(c.replaced, r.out.replaced)
    assert.match(c.rule, /A found Order is flipped face up/)
    assert.match(c.now, /Correction: you win by trading on an Order face up OR face down/)
  }
  // not a copy: a line that only shares a word or two with the old rule
  assert.ok(!cs.some(c => /Deal 2 Orders and 10 Cargo face down/.test(c.text)), 'the setup line is not a copy')
  assert.ok(!cs.some(c => /A Snare you place always goes face down/.test(c.text)), 'the Snare decision is not a copy')
  assert.ok(!cs.some(c => /Correction: you win/.test(c.text)), 'the new decision is not a copy of the old one')
  assert.ok(!cs.some(c => /A found Order is flipped/.test(c.text)), 'the replaced decision itself is marked, not queued')
  // the ids are stable: the same copy found again is the same item
  assert.deepEqual(R.copyItems(readGdd(dir), readRb(dir), readRec(dir)).map(c => c.id).sort(), cs.map(c => c.id).sort())
})

test('copy rulings: "true" needs why; "rewritten" with "text" writes the line in place (the rulebook part stays BMUZ\'s); "rewritten" without text while the line still reads the same is refused; one bad ruling applies nothing', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const flow = cs.find(c => c.text === `5. ${C2}`)
  assert.ok(flow, cs.map(c => c.text).join(' | '))
  const loop = cs.find(c => c.chapter === 4)
  const rbBefore = readRb(dir)
  const gddBefore = readGdd(dir)
  // "true" without why, and "rewritten" without text on an unchanged line: refused, nothing applied
  let r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: loop.id, ruling: 'true' }, { id: flow.id, ruling: 'rewritten' }] }))
  assert.equal(r.code, 1)
  assert.match(r.out.say, /"true" needs "why"/)
  assert.match(r.out.say, /still reads the same/)
  assert.equal(readRb(dir), rbBefore)
  assert.equal(readGdd(dir), gddBefore)
  // "rewritten" with text the same as the line is no rewrite
  r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: C2 }] }))
  assert.equal(r.code, 1)
  assert.match(r.out.say, /the same words/)
  // a real rewrite: in place, its number kept, the part still BMUZ's (its mark follows the new text)
  const NEW_C2 = 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN (a face-down Order is flipped first).'
  const rest = cs.filter(c => c.id !== flow.id)
  r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: NEW_C2 }, { ids: rest.map(c => c.id), ruling: 'true', why: 'checked: says the new rule or a different one' }] }))
  assert.equal(r.code, 0, r.stdout)
  const rb = readRb(dir)
  assert.ok(rb.split('\n').includes(`5. ${NEW_C2}`), 'the Flow line now says the new rule, numbered as before')
  assert.ok(!rb.includes(C2), 'the old words are gone')
  assert.equal(M.readBlocks(rb)['rb:flow'].edited, false, 'the Flow is still BMUZ\'s part')
  assert.deepEqual(readRec(dir).pending.filter(p => p.kind === 'copy'), [])
  assert.equal(readRec(dir).copies[flow.id].ruling, 'rewritten')
  assert.match(G.readList(readGdd(dir), 'Changes').pop(), /record check.*1 copy of a replaced rule rewritten/)
})

test('a copy ruled once is not asked again; one that comes back (a rewrite undone by a later write) or a new copy is queued again; the rewrite itself is not', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const flow = cs.find(c => c.text === `5. ${C2}`)
  const NEW_C2 = 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.'
  let r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: NEW_C2 }, { ids: cs.filter(c => c.id !== flow.id).map(c => c.id), ruling: 'true', why: 'checked' }] }))
  assert.equal(r.code, 0, r.stdout)
  // nothing changed: a queue finds nothing new (not the rewritten line either, though it shares the words)
  const cp = join(dir, '.bmuz', 'checkpoint-x.json')
  writeFileSync(cp, JSON.stringify({ '.planning/GDD.md': readGdd(dir) }))
  r = run(recScript, dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-x.json', step: 'x' }))
  assert.equal(r.code, 0, r.stdout)
  assert.deepEqual(copies(dir), [])
  // a later rulebook write puts the old line back: it waits again, flagged as rewritten but unchanged
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), readRb(dir).replace(NEW_C2, C2))
  r = run(recScript, dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-x.json', step: 'sections-rb' }))
  const back = copies(dir)
  assert.equal(back.length, 1)
  assert.equal(back[0].id, flow.id)
  assert.equal(back[0].again, true)
  // a new line saying the old rule in other words is a new copy
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), readRb(dir).replace('Gain 1 Fuel.', 'Gain 1 Fuel. Remember: you only win by trading on an Order already face up while you hold its 3 Cargo.'))
  r = run(recScript, dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-x.json', step: 'sections-rb' }))
  assert.ok(copies(dir).some(c => /Remember: you only win/.test(c.text)))
})

test('a Decision that copied the old rule, ruled "rewritten", is struck where it stands with its rewrite beside it, never deleted', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const dec = cs.find(c => c.where === 'GDD Decisions')
  const r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: dec.id, ruling: 'rewritten', text: 'Flipping a face-down Order you cannot fill yet gives the bonus; you can still win on it if you hold its 3 Cargo' }, { ids: cs.filter(c => c.id !== dec.id).map(c => c.id), ruling: 'true', why: 'checked' }] }))
  assert.equal(r.code, 0, r.stdout)
  const line = G.readList(readGdd(dir), 'Decisions').find(l => l.includes('Flipping a face-down Order you cannot fill yet: your Clue comes back'))
  assert.ok(line, 'the old Decision line is still there')
  assert.match(line, /^~~2026-12-06 · Flipping .*~~ · Rewritten: Flipping a face-down Order you cannot fill yet gives the bonus; you can still win on it if you hold its 3 Cargo \(\d{4}-\d\d-\d\d\)$/)
})

test('engine: a copy\'s words name where it is, the line, the old and the new rule once per replacement, and its rulings (rewritten · true)', () => {
  assert.deepEqual(E.RECORD_RULINGS.copy, ['rewritten', 'true'])
  assert.deepEqual(R.RULINGS.copy, ['rewritten', 'true'])
  const items = [
    { id: 'c-aaaaaa', kind: 'copy', replaced: 'd-111111', file: '.planning/design/RULEBOOK.md', where: 'RULEBOOK · The Flow', text: `5. ${C2}`, rule: 'the old rule', now: 'the new rule' },
    { id: 'c-bbbbbb', kind: 'copy', replaced: 'd-111111', file: '.planning/GDD.md', where: 'GDD ch 4 · The Core Loop', chapter: 4, text: LOOP_LINE, rule: 'the old rule', now: 'the new rule', again: true },
  ]
  const lines = E.recordLines(items)
  assert.equal(lines.split('the old rule').length - 1, 1, 'the old rule is said once for its copies')
  assert.match(lines, /d-111111/)
  assert.match(lines, /c-aaaaaa · RULEBOOK · The Flow · copy: "5\. C\.2 Order/)
  assert.match(lines, /rewritten · true/)
  assert.match(lines, /c-bbbbbb .*ruled "rewritten" before, but it still reads the same/)
  assert.match(E.recordHold(items), /"text"/)
})

test('engine: the record turn\'s "where to look" names the rulebook when a copy there waits', () => {
  const p = { id: 'design', steps: [{ id: 'sections', kind: 'talk', needs: [] }] }
  const items = [{ id: 'c-aaaaaa', kind: 'copy', replaced: 'd-111111', file: '.planning/design/RULEBOOK.md', where: 'RULEBOOK · The Flow', text: `5. ${C2}`, rule: 'old', now: 'new', step: 'sections' }]
  const look = E.recordLook(p, items).join('\n')
  assert.match(look, /\.planning\/design\/RULEBOOK\.md/)
  assert.match(look, /Read the whole line/)
  assert.doesNotMatch(E.recordLook(p, [{ id: 'q-1', kind: 'question', text: 'x', step: 'sections' }]).join('\n'), /RULEBOOK/)
})

// ---- Task 3: rules-done (rulebook.mjs done-show) refuses "First pass done." while a copy is left in the rulebook ----
const doneShow = dir => run(rbScript, dir, 'done-show')
const doneFile = dir => join(dir, '.planning', 'research', 'design-rulebook-done.md')

test('the miss, today: the rulebook\'s done-check passes with the old rule still in the Flow — now it refuses, listing the copies beside TBD and Rule A / Rule B, and they wait for rulings', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  // (the hold between steps would ask for them first; here they were never ruled, as on Sirius's night)
  writeFileSync(join(dir, '.bmuz', 'record.json'), JSON.stringify({ ...readRec(dir), pending: [] }))
  const r = doneShow(dir)
  assert.equal(r.code, 1, r.stdout)
  assert.match(r.stdout, /0 TBD, 0 Rule A \/ Rule B, \d+ cop(y|ies) of a replaced rule/)
  assert.match(r.stdout, /RULEBOOK · The Flow "5\. C\.2 Order, face up, you hold its 3 Cargo symbols: YOU WIN/)
  assert.match(r.stdout, /mcp__bmuz__record/)
  assert.ok(!readFileSync(doneFile(dir), 'utf8').includes('First pass done.'), 'the done file never says "First pass done." while a copy is left')
  const waiting = readRec(dir).pending.filter(p => p.kind === 'copy')
  assert.ok(waiting.length > 0 && waiting.every(p => p.file === '.planning/design/RULEBOOK.md'), 'the rulebook copies wait for rulings (the GDD ones are not the rulebook\'s check)')
  assert.ok(waiting.some(p => /C\.2 Order, face up/.test(p.text)))
})

test('ruled, rules-done passes ("First pass done.", with "0 copies of a replaced rule left"); a copy ruled "rewritten" that still reads the same is refused again', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const flow = cs.find(c => c.text === `5. ${C2}`)
  // ruled "rewritten" with no text while the line... changed by hand first, then put back by a later write
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), readRb(dir).replace(C2, 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.'))
  let r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten' }, { ids: cs.filter(c => c.id !== flow.id).map(c => c.id), ruling: 'true', why: 'checked' }] }))
  assert.equal(r.code, 0, r.stdout)
  // (a rewrite made outside the engine is a new line it can't tell from a copy: asked once, "true", then done)
  r = doneShow(dir)
  assert.equal(r.code, 1, r.stdout)
  const hand = readRec(dir).pending.filter(p => p.kind === 'copy')
  assert.deepEqual(hand.map(p => p.text), ['5. C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.'])
  r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: hand[0].id, ruling: 'true', why: 'it is the rewrite: it says the new rule' }] }))
  assert.equal(r.code, 0, r.stdout)
  r = doneShow(dir)
  assert.equal(r.code, 0, r.stdout)
  assert.match(r.stdout, /0 TBD, 0 Rule A \/ Rule B, 0 copies of a replaced rule left/)
  assert.match(readFileSync(doneFile(dir), 'utf8'), /^First pass done\./)
  // the old words come back (a rulebook write from a stale result): refused again, named as still reading the same
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), readRb(dir).replace('C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.', C2))
  r = doneShow(dir)
  assert.equal(r.code, 1, r.stdout)
  assert.match(r.stdout, /1 copy of a replaced rule/)
  assert.match(r.stdout, /ruled "rewritten", but it still reads the same/)
})

test('pipelines: rules-done still runs done-show and its done-check still needs "First pass done."', () => {
  const p = JSON.parse(readFileSync(new URL('../plugin/pipelines/design.json', import.meta.url), 'utf8'))
  const s = p.steps.find(x => x.id === 'rules-done')
  assert.deepEqual(s.run.slice(-1), ['done-show'])
  assert.equal(s.done.text, 'First pass done.')
})

// ---- Review fixes (2026-12-08) ----
// (renumber the Flow: a new first step, every step after it one number on; the lines' words stay as they were)
const renumberFlow = rb => {
  const lines = rb.split('\n')
  const at = lines.findIndex(l => /^1\. Choose your 1st action/.test(l))
  let n = 1
  for (let i = at; i < lines.length && /^\d+\. /.test(lines[i]); i++) lines[i] = lines[i].replace(/^\d+\. /, `${++n}. `)
  lines.splice(at, 0, '1. Shuffle the Cargo first.')
  return lines.join('\n')
}

test('review fix 1: a copy\'s id leaves out its list number: renumbering the Flow neither brings a ruled copy back nor loses a waiting one', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const flow = cs.find(c => c.text === `5. ${C2}`)
  // the same line under another number is the same copy
  assert.equal(R.copyId(flow.replaced, flow.file, `6. ${C2}`), flow.id)
  // waiting, then renumbered: still rulable, rewritten where it now stands
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), renumberFlow(readRb(dir)))
  assert.ok(readRb(dir).split('\n').includes(`6. ${C2}`))
  const NEW_C2 = 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.'
  let r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: NEW_C2 }, { ids: cs.filter(c => c.id !== flow.id).map(c => c.id), ruling: 'true', why: 'checked' }] }))
  assert.equal(r.code, 0, r.stdout)
  assert.ok(readRb(dir).split('\n').includes(`6. ${NEW_C2}`), 'rewritten in place, its new number kept')
  r = doneShow(dir)
  assert.equal(r.code, 0, r.stdout)
  // ruled, then renumbered again: nothing comes back, rules-done still passes
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), renumberFlow(readRb(dir).replace('1. Shuffle the Cargo first.\n', '')))
  assert.deepEqual(RB.copiesLeft(dir), [])
  r = doneShow(dir)
  assert.equal(r.code, 0, r.stdout)
})

test('review fix 1: a waiting copy saved under an old id (list number in it) is re-keyed on read, never stranded or doubled', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const rec = readRec(dir)
  const flow = rec.pending.find(c => c.text === `5. ${C2}`)
  const oldId = 'c-000000'
  writeFileSync(join(dir, '.bmuz', 'record.json'), JSON.stringify({ ...rec, pending: rec.pending.map(p => (p.id === flow.id ? { ...p, id: oldId } : p)) }))
  const cp = join(dir, '.bmuz', 'checkpoint-x.json')
  writeFileSync(cp, JSON.stringify({ '.planning/GDD.md': readGdd(dir) }))
  const r = run(recScript, dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-x.json', step: 'x' }))
  assert.equal(r.code, 0, r.stdout)
  const now = copies(dir).filter(c => c.text === `5. ${C2}`)
  assert.deepEqual(now.map(c => c.id), [flow.id])
})

test('review fix 3: a struck Decision (rewritten or cut) is not in force: "replaces" never matches it, by words or id, and it never makes a match "several"', () => {
  const REWRITTEN = '~~2026-12-06 · Trading on a face-up Order gives no bonus~~ · Rewritten: Trading on any Order flips it and pays the bonus (2026-12-08)'
  const CUT = 'Cut: ~~2026-12-06 · Trading on a face-up Order gives a Fuel token~~ (you said: "no more fuel tokens")'
  const LIVE = '2026-12-07 · Trading on a face-up Order you cannot fill gives a Fuel'
  let gdd = G.addToList(G.newGdd('Harbor Run'), 'Decisions', [REWRITTEN, '2026-12-07 · Snares always go face down']).text
  // only struck lines have the words: none in force
  assert.match(R.matchDecision(gdd, 'trading face-up Order bonus').error || '', /no Decision in force/)
  const struckId = R.listDecisions(gdd).find(d => /Rewritten:/.test(d.text)).id
  assert.match(R.matchDecision(gdd, struckId).error || '', /isn't in force|struck/)
  // a struck line and a live one share the words: the live one is the match, not "several"
  gdd = G.addToList(gdd, 'Decisions', [CUT, LIVE]).text
  const m = R.matchDecision(gdd, 'trading face-up Order')
  assert.equal(m.error, undefined, m.error)
  assert.equal(m.decision.text, LIVE)
  // and a struck line is never a replacement's source (no copies pulled in from it): one struck twice, as the code
  // before this fix could write it, isn't read as a replaced rule
  gdd = G.addToList(gdd, 'Decisions', [`~~${REWRITTEN}~~ · Replaced by: "Trading pays the bonus" (2026-12-08, d-123456)`]).text
  assert.deepEqual(R.replacements(gdd, {}), [])
})

test('review fix 4: "rewritten" with text that differs from the line only in case or punctuation is refused (it is the same copy, not a rewrite); nothing is written', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const flow = copies(dir).find(c => c.text === `5. ${C2}`)
  const rbBefore = readRb(dir)
  const r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: C2.toLowerCase().replace(/[.]/g, '!') }] }))
  assert.equal(r.code, 1, r.stdout)
  assert.match(r.out.say, /the same words/)
  assert.equal(readRb(dir), rbBefore)
  assert.ok(copies(dir).some(c => c.id === flow.id), 'it still waits')
  assert.equal((readRec(dir).copies || {})[flow.id], undefined)
})

test('review fix 5a: the same words left in a Development Log entry don\'t block a real rewrite (the log is history, never a copy)', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const cs = copies(dir)
  const flow = cs.find(c => c.text === `5. ${C2}`)
  // the Flow line changed by hand; the log quotes the old line
  const rb = readRb(dir).replace(C2, 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.') + `- ${C2}\n`
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), rb)
  const r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten' }] }))
  assert.equal(r.code, 0, r.stdout)
  assert.equal(readRec(dir).copies[flow.id].ruling, 'rewritten')
})

test('review fix 5b: an identical line above the rulebook\'s first section is not the one rewritten: the listed copy in the Flow is', () => {
  const dir = project(withCopyDecision())
  replaceWin(dir)
  const flow = copies(dir).find(c => c.text === `5. ${C2}`)
  const lines = readRb(dir).split('\n')
  lines.splice(1, 0, '', `5. ${C2}`)
  writeFileSync(join(dir, '.planning', 'design', 'RULEBOOK.md'), lines.join('\n'))
  const NEW_C2 = 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.'
  const r = run(recScript, dir, 'rule', JSON.stringify({ rulings: [{ id: flow.id, ruling: 'rewritten', text: NEW_C2 }] }))
  assert.equal(r.code, 0, r.stdout)
  const after = readRb(dir).split('\n')
  assert.equal(after[2], `5. ${C2}`, 'the line above the first section is left as it was')
  const flowAt = after.findIndex(l => l === `5. ${NEW_C2}`)
  assert.ok(flowAt > after.findIndex(l => l === '### The Flow'), 'the Flow\'s line is the one rewritten')
})
