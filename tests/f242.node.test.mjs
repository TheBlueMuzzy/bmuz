// F242: the record checks itself on every change. Whenever something enters the GDD (a chapter written, a decision, new
// material read), every Open Question tagged to the chapters it touched and every "Fixed:" line in them gets a ruling from
// Claude, closed BY ID, never by loose word matching. Fixture: Sirius Smugglers' real GDD (2026-12-06, read only, copied).
// Its three real misses: (a) Define answered Platform & Play in other words and the questions stayed open; (b) the core-loop
// sketch read the Contract symbols off the art and that question stayed open; (c) the rules say Framed / Stolen Stash, the
// V4 art says Deal Gone Wrong / Hidden Stash, and nothing noticed. Runs without Claude.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as G from '../plugin/scripts/gdd.mjs'
import * as R from '../plugin/scripts/record.mjs'
import * as E from '../plugin/hooks/engine.js'

const SIRIUS = readFileSync(new URL('./fixtures/sirius-gdd.md', import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../plugin/scripts/record.mjs', import.meta.url))
const by = { step: 'platform-rules', stage: 'Define', day: '2026-12-06' }
const PLATFORM_QS = [
  'Where is the digital game played first: computer, phone, or both?',
  'Do people play together online, live or taking turns over hours, or on one screen passed around?',
  'Each player has a secret hand: on one shared screen, how do players keep their hands hidden?',
]
const SYMBOLS_Q = 'Which 3 Contraband symbols does each of the 10 Contracts need?'
const find = (items, text) => items.find(i => i.text === text || i.text.startsWith(text))
const project = gdd => {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f242-'))
  mkdirSync(join(dir, '.planning'), { recursive: true })
  mkdirSync(join(dir, '.bmuz'), { recursive: true })
  writeFileSync(join(dir, '.planning', 'GDD.md'), gdd)
  writeFileSync(join(dir, '.bmuz', 'state.json'), JSON.stringify({ pipeline: 'design', resultsBy: {} }))
  return dir
}
const cli = (dir, ...args) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, BMUZ_TEST: '1' } })
  const last = String(r.stdout || '').trim().split('\n').pop() || '{}'
  return { code: r.status, out: JSON.parse(last), stdout: r.stdout, stderr: r.stderr }
}

// ---- the items: tagged Open Questions, chapter Open: lines, Fixed: lines, each with a stable id ----
test('items: an Open Question\'s trailing "(Chapter)" names its chapter; the chapter\'s own "Open:" line is the same item; Fixed lines are items of their chapter', () => {
  const five = R.listItems(SIRIUS, [5])
  for (const q of PLATFORM_QS) {
    const it = find(five, q)
    assert.ok(it, `missing: ${q}`)
    assert.equal(it.kind, 'question')
    assert.equal(it.chapter, 5)
    assert.match(it.id, /^q-[0-9a-f]{6}$/)
  }
  // a question in chapter 8's "Open:" lines AND on the list tagged (Rulebook) is one item
  const eight = R.listItems(SIRIUS, [8])
  const tie = eight.filter(i => /tie for least Evidence, is it a shared win/.test(i.text))
  assert.equal(tie.length, 1)
  assert.equal(tie[0].chapter, 8)
  assert.ok(eight.some(i => i.kind === 'fixed' && i.text.startsWith('"1 Board"')))
  // the "(Only Atmo is named…)" part is the question's own words: only the last bracket, a chapter's name, is the tag
  const planets = find(R.listItems(SIRIUS, [9]), "What are the 12 Planets' names")
  assert.equal(planets.chapter, 9)
  assert.match(planets.text, /\(Only Atmo is named in the rules; the board is in a PDF that wasn't read\.\)$/)
  // untagged questions belong to no chapter: only the whole-GDD check lists them
  assert.ok(!R.listItems(SIRIUS, [5, 8, 9, 11]).some(i => /How do digital board games build computer players/.test(i.text)))
  const all = R.listItems(SIRIUS, 'all')
  const untagged = all.find(i => /How do digital board games build computer players/.test(i.text))
  assert.equal(untagged.chapter, null)
  // stable: the same text gives the same id, read twice
  assert.deepEqual(R.listItems(SIRIUS, 'all').map(i => i.id), all.map(i => i.id))
  assert.equal(new Set(all.map(i => i.id)).size, all.length)
})

// ---- (a) Platform & Play answered in Define, in other words ----
test('Sirius miss (a): Define writes Platform & Play in its own words; today the matching Open Questions stay open (loose text match)', () => {
  const before = G.writeChapter(SIRIUS, 5, G.NOTHING, 'chosen', by).text
  const ch5 = G.readGdd(SIRIUS)[5].text
  const after = G.applyResult(before, { chapters: { 5: ch5 } }, 'chosen', by).text
  // the root cause, first-hand: answering with Define's own words closes nothing
  const old = G.answerOpen(after, ['at a computer in a web browser, phone later', 'one computer against the computer; online against friends'], by)
  assert.deepEqual(old.removed, [])
})

test('Sirius miss (a): the write queues the chapter\'s questions that were there before; ruled "answered" by id, each leaves Open Questions and lands in Decisions with its answer', () => {
  const before = G.writeChapter(SIRIUS, 5, G.NOTHING, 'chosen', by).text
  const after = G.applyResult(before, { chapters: { 5: G.readGdd(SIRIUS)[5].text } }, 'chosen', by).text
  assert.deepEqual(R.touchedChapters(before, after), [5])
  const items = R.itemsToCheck(before, after)
  for (const q of PLATFORM_QS) assert.ok(find(items, q), `not queued: ${q}`)
  const [where, together, hidden] = PLATFORM_QS.map(q => find(items, q))
  const out = R.applyRulings(after, items, [
    { id: where.id, ruling: 'answered', answer: 'a computer first, in a web browser; phone later', source: 'Define · Platform & Play' },
    { id: together.id, ruling: 'answered', answer: 'online with friends, or one computer against the computer', source: 'Define · Platform & Play' },
    { id: hidden.id, ruling: 'moot', why: 'one computer is you against the computer, so no hand is shared on a screen' },
  ], { day: '2026-12-06', step: 'platform-rules', stage: 'Define' })
  assert.deepEqual(out.problems, [])
  const open = G.readList(out.text, 'Open Questions')
  for (const q of PLATFORM_QS) assert.ok(!open.some(o => o.startsWith(q)), `still open: ${q}`)
  const dec = G.readList(out.text, 'Decisions')
  assert.ok(dec.includes('2026-12-06 · Answered: Where is the digital game played first: computer, phone, or both? → a computer first, in a web browser; phone later (Define · Platform & Play)'), dec.join('\n'))
  assert.ok(dec.some(d => d.startsWith('2026-12-06 · Moot: Each player has a secret hand') && d.includes('— one computer is you against the computer')))
  // the rest of the list is untouched
  assert.equal(open.length, G.readList(after, 'Open Questions').length - 3)
})

test('a write never queues what it wrote itself: a question it adds, a Fixed line it adds', () => {
  const before = SIRIUS
  const ch5 = G.readGdd(SIRIUS)[5].text
  const after = G.applyResult(before, { chapters: { 5: `${ch5}\n- Fixed: a new line just written` }, questions: ['Does the browser game need sound on by default? (Platform & Play Structure)'] }, 'chosen', by).text
  const items = R.itemsToCheck(before, after)
  assert.ok(!items.some(i => /just written/.test(i.text)))
  assert.ok(!items.some(i => /sound on by default/.test(i.text)))
  assert.ok(find(items, PLATFORM_QS[0]))
})

// ---- (b) the Contract symbols, read off the art ----
test('Sirius miss (b): material read for Content & Balance lists "Which 3 Contraband symbols…?"; ruled answered from the art, it leaves the list AND chapter 9\'s Open: line', () => {
  const items = R.itemsToCheck(SIRIUS, SIRIUS, [9])
  const q = find(items, SYMBOLS_Q)
  assert.ok(q)
  assert.equal(q.chapter, 9)
  const out = R.applyRulings(SIRIUS, items, [{ id: q.id, ruling: 'answered', answer: 'each Contract card shows its 3 symbols (read off the V4 Contract art for C01)', source: 'C01 · the Contract art' }], { day: '2026-12-06', step: 'sketch-play', stage: 'Design' })
  assert.deepEqual(out.problems, [])
  assert.ok(!G.readList(out.text, 'Open Questions').some(o => o.startsWith(SYMBOLS_Q)))
  assert.ok(!G.readGdd(out.text)[9].text.includes(`Open: ${SYMBOLS_Q}`))
  assert.ok(G.readList(out.text, 'Decisions').some(d => d.startsWith(`2026-12-06 · Answered: ${SYMBOLS_Q} → each Contract card shows its 3 symbols`)))
  // the chapter's other lines stay; BMUZ's marks stay right (no hand-edit note)
  assert.ok(G.readGdd(out.text)[9].text.includes('Open: Your rules list 10 Contraband abilities'))
  assert.equal(G.readGdd(out.text)[9].edited, false)
})

// ---- (c) Framed / Stolen Stash vs the V4 art ----
test('Sirius miss (c): a Fixed line ruled "conflict" (both sides quoted) becomes an Open Question tagged with its chapter; the Fixed line stays until the creative answers', () => {
  const items = R.itemsToCheck(SIRIUS, SIRIUS, [9])
  const framed = items.find(i => i.kind === 'fixed' && i.text.startsWith('"Framed - '))
  const stash = items.find(i => i.kind === 'fixed' && i.text.startsWith('"Stolen Stash - '))
  assert.ok(framed && stash)
  const out = R.applyRulings(SIRIUS, items, [
    { id: framed.id, ruling: 'conflict', other: 'Deal Gone Wrong', source: 'the V4 Contraband art' },
    { id: stash.id, ruling: 'conflict', other: 'Hidden Stash', source: 'the V4 Contraband art' },
  ], { day: '2026-12-06', step: 'sketch-play', stage: 'Design' })
  assert.deepEqual(out.problems, [])
  assert.equal(out.conflicts.length, 2)
  const c = out.conflicts.find(x => x.id === framed.id)
  assert.equal(c.chapter, 9)
  assert.match(c.fixed, /^"Framed - Move another Smuggler/)
  assert.equal(c.other, 'Deal Gone Wrong')
  const open = G.readList(out.text, 'Open Questions')
  const line = open.find(o => o.startsWith('Conflict: the GDD says "Framed'))
  assert.ok(line, open.join('\n'))
  assert.match(line, /the V4 Contraband art says "Deal Gone Wrong"\. Which holds\? \(Content & Balance\)$/)
  assert.ok(G.readGdd(out.text)[9].text.includes('Fixed: "Framed - Move another Smuggler'))
  // (review fix 10) the conflict's question is the creative's: never an item for Claude to rule
  assert.ok(!R.listItems(out.text, [9]).some(i => i.kind === 'question' && i.text.startsWith('Conflict: the GDD says "Framed')))
})

test('rulings: by id only, each kind its own rulings, answered needs the answer, moot its why, conflict the other side; one bad ruling applies nothing', () => {
  const items = R.itemsToCheck(SIRIUS, SIRIUS, [9])
  const q = find(items, SYMBOLS_Q)
  const f = items.find(i => i.kind === 'fixed')
  const bad = (rulings, want) => {
    const out = R.applyRulings(SIRIUS, items, rulings, { day: '2026-12-06' })
    assert.equal(out.text, SIRIUS)
    assert.ok(out.problems.some(p => want.test(p)), JSON.stringify(out.problems))
  }
  bad([{ id: 'q-000000', ruling: 'open' }], /q-000000.*isn't waiting/)
  bad([{ id: q.id, ruling: 'true' }], /"true".*answered, open or moot/)
  bad([{ id: f.id, ruling: 'answered', answer: 'x' }], /"answered".*true or conflict/)
  bad([{ id: q.id, ruling: 'answered' }], /needs "answer"/)
  bad([{ id: q.id, ruling: 'moot' }], /needs "why"/)
  bad([{ id: f.id, ruling: 'conflict' }], /needs "other"/)
  bad([{ id: q.id, ruling: 'answered', answer: 'yes' }, { id: 'zz', ruling: 'open' }], /zz/)
  // (a text instead of an id is not matched loosely: refused)
  bad([{ id: SYMBOLS_Q, ruling: 'open' }], /isn't waiting/)
  // a group: one ruling for several ids, each named
  const fixed = items.filter(i => i.kind === 'fixed').map(i => i.id)
  const ok = R.applyRulings(SIRIUS, items, [{ ids: fixed, ruling: 'true', why: 'the rules as written' }], { day: '2026-12-06' })
  assert.deepEqual(ok.problems, [])
  assert.equal(ok.ruled.length, fixed.length)
  assert.equal(ok.text, SIRIUS) // still true / still open change nothing in the GDD
})

// ---- pending items live in .bmuz/record.json; the CLI the engine runs ----
test('CLI: queue (from a checkpoint and named chapters) keeps pending items in .bmuz/record.json; rule closes them by id; what is left is said', () => {
  const dir = project(SIRIUS)
  try {
    const before = G.writeChapter(SIRIUS, 5, G.NOTHING, 'chosen', by).text
    writeFileSync(join(dir, '.bmuz', 'checkpoint-platform-rules-gdd.json'), JSON.stringify({ '.planning/GDD.md': before }))
    let r = cli(dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-platform-rules-gdd.json', source: 'Define · Platform & Play', step: 'platform-rules-gdd' }))
    assert.equal(r.code, 0, r.stdout + r.stderr)
    assert.equal(r.out.ok, true)
    const rec = JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8'))
    assert.ok(rec.pending.length >= 3)
    for (const q of PLATFORM_QS) assert.ok(rec.pending.some(p => p.text === q && p.source === 'Define · Platform & Play'))
    // named chapters: all their items (material read)
    r = cli(dir, 'queue', JSON.stringify({ chapters: [9], source: 'C01 · the Contract art', step: 'sketch-play-gdd' }))
    assert.equal(r.code, 0)
    const pending = JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8')).pending
    const sym = pending.find(p => p.text === SYMBOLS_Q)
    assert.ok(sym)
    // queued twice = once
    r = cli(dir, 'queue', JSON.stringify({ chapters: [9], source: 'again' }))
    assert.equal(JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8')).pending.length, pending.length)
    // a ruling by id
    r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: sym.id, ruling: 'answered', answer: 'on each Contract card', source: 'C01' }] }))
    assert.equal(r.code, 0, r.stdout)
    assert.equal(r.out.ok, true)
    assert.equal(r.out.left.length, pending.length - 1)
    assert.ok(!readFileSync(join(dir, '.planning', 'GDD.md'), 'utf8').includes(`- ${SYMBOLS_Q} (Content & Balance)`))
    assert.ok(existsSync(join(dir, '.planning', 'project-page.html')))
    // a bad ruling: refused, nothing changed, exit 1
    r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: 'q-000000', ruling: 'open' }] }))
    assert.equal(r.code, 1)
    assert.equal(r.out.ok, false)
    assert.equal(JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8')).pending.length, pending.length - 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI: a decision said in passing queues the chapters it names, and the ones it changed', () => {
  const dir = project(SIRIUS)
  try {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../plugin/scripts/gdd.mjs', import.meta.url)), 'decision', JSON.stringify({ decision: 'Online play is friends by invite code only', said: 'friends only, by code', chapters: [11], step: 'players' })], { cwd: dir, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    const rec = JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8'))
    assert.ok(rec.pending.some(p => p.text === 'Online with other people: friends by invite code, strangers, or both?' && p.chapter === 11))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI: a conflict answered on the card closes its Open Question by id, with the answer in Decisions', () => {
  const dir = project(SIRIUS)
  try {
    cli(dir, 'queue', JSON.stringify({ chapters: [9], source: 'the V4 art' }))
    const framed = JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8')).pending.find(p => p.text.startsWith('"Framed - '))
    let r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: framed.id, ruling: 'conflict', other: 'Deal Gone Wrong', source: 'the V4 Contraband art' }] }))
    assert.equal(r.out.conflicts.length, 1)
    assert.match(r.out.conflicts[0].key, new RegExp(`^conflict-${framed.id}-[0-9a-f]{6}$`))
    const key = r.out.conflicts[0].key
    assert.ok(G.readList(readFileSync(join(dir, '.planning', 'GDD.md'), 'utf8'), 'Open Questions').some(o => o.startsWith('Conflict: the GDD says "Framed')))
    r = cli(dir, 'answer', JSON.stringify({ key, answer: 'the art: Deal Gone Wrong' }))
    assert.equal(r.code, 0, r.stdout)
    const gdd = readFileSync(join(dir, '.planning', 'GDD.md'), 'utf8')
    assert.ok(!G.readList(gdd, 'Open Questions').some(o => o.startsWith('Conflict: the GDD says "Framed')))
    assert.ok(G.readList(gdd, 'Decisions').some(d => /Answered: Conflict: the GDD says "Framed.* → the art: Deal Gone Wrong \(you said\)$/.test(d)))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---- the stage start: the whole GDD, one table ----
test('stage start: the sweep queues every item of the whole GDD (untagged questions too); once ruled, one table (item · chapter · ruling · why) for the chat and the page', () => {
  const dir = project(SIRIUS)
  try {
    let r = cli(dir, 'sweep', JSON.stringify({ source: 'Design start' }))
    assert.equal(r.code, 0, r.stdout)
    const pending = JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8')).pending
    assert.equal(pending.length, R.listItems(SIRIUS, 'all').length)
    const id = t => pending.find(p => p.text.startsWith(t)).id
    const rest = pending.filter(p => ![PLATFORM_QS[0], SYMBOLS_Q, '"Framed - '].some(t => p.text.startsWith(t)))
    r = cli(dir, 'rule', JSON.stringify({ rulings: [
      { id: id(PLATFORM_QS[0]), ruling: 'answered', answer: 'a computer first', source: 'chapter 5' },
      { id: id(SYMBOLS_Q), ruling: 'answered', answer: 'on each Contract card', source: 'C01 art' },
      { id: id('"Framed - '), ruling: 'conflict', other: 'Deal Gone Wrong', source: 'the V4 art' },
      { ids: rest.filter(p => p.kind === 'question').map(p => p.id), ruling: 'open', why: 'nothing in the record answers it yet' },
      { ids: rest.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' },
    ] }))
    assert.equal(r.out.ok, true, r.stdout)
    assert.equal(r.out.left.length, 0)
    r = cli(dir, 'table')
    assert.equal(r.code, 0, r.stdout)
    const md = readFileSync(join(dir, '.planning', 'record-check.md'), 'utf8')
    assert.match(md, /^\| Item \| Chapter \| Ruling \| Why \|$/m)
    assert.ok(md.includes(`| ${PLATFORM_QS[0]} | Platform & Play Structure | answered | a computer first (chapter 5) |`), md)
    assert.ok(md.includes(`| ${SYMBOLS_Q} | Content & Balance | answered | on each Contract card (C01 art) |`))
    assert.match(md, /\| "Framed - Move another Smuggler.*\| Content & Balance \| conflict \| the V4 art says "Deal Gone Wrong" \|/)
    assert.match(md, /\| How do digital board games build computer players that handle hidden cards\? \| — \| open \| nothing in the record answers it yet \|/)
    // every Fixed line still true is counted in the chat, each one listed on the page
    assert.match(md, /\d+ Fixed lines still true/)
    const page = readFileSync(join(dir, '.planning', 'project-page.html'), 'utf8')
    assert.ok(page.includes('id="record-check"'))
    const section = page.slice(page.indexOf('id="record-check"'))
    assert.ok(section.includes('&quot;1 Board&quot;'), 'the page lists every Fixed line, the ones still true too')
    assert.ok(section.includes('<td>true</td>'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---- the engine's words and the pipeline field ----
test('engine: "reconciles" names the GDD chapters a step reads material for (1–14, each once); anything else is refused', () => {
  const ok = { id: 't', version: 1, steps: [{ id: 'a', kind: 'talk', needs: [], tools: ['Read'], craft: 'craft/a.md', reconciles: [8, 9] }, { id: 'b', kind: 'script', needs: ['a'], run: ['node', 'x.mjs'], reconciles: [12] }] }
  assert.deepEqual(E.checkPipeline(ok), [])
  for (const bad of [[], [0], [15], ['8'], [8, 8], 'all']) {
    const p = structuredClone(ok)
    p.steps[0].reconciles = bad
    assert.ok(E.checkPipeline(p).some(x => /"reconciles" must be a list of GDD chapter numbers/.test(x)), JSON.stringify(bad))
  }
})

test('engine: the record check\'s words name every item with its id and the rulings it takes; the hold refuses step_done without using a try', () => {
  const items = R.itemsToCheck(SIRIUS, SIRIUS, [9]).slice(0, 3).concat(R.itemsToCheck(SIRIUS, SIRIUS, [9]).filter(i => i.kind === 'fixed').slice(0, 1))
  const hold = E.recordHold(items)
  for (const i of items) assert.ok(hold.includes(i.id), i.id)
  assert.match(hold, /answered · open · moot/)
  assert.match(hold, /true · conflict/)
  assert.match(hold, new RegExp(E.RECORD_TOOL.replace(/[_]/g, '_')))
  assert.equal(E.recordHold([]), null)
  const live = E.recordPrompt(items, false)
  assert.match(live, /^BMUZ engine: record check/)
  assert.ok(items.every(i => live.includes(i.id)))
  const auto = E.recordPrompt(items, true)
  assert.match(auto, /Auto run/)
  assert.match(auto, /never ask/i)
  // a conflict reaches the creative as a numbered card question, both sides quoted
  const qs = E.conflictQuestions([{ key: 'conflict-f-123456', id: 'f-123456', chapter: 9, name: 'Content & Balance', fixed: '"Framed - Move another Smuggler’s Evidence token…"', other: 'Deal Gone Wrong', source: 'the V4 Contraband art' }])
  assert.equal(qs.length, 1)
  assert.equal(qs[0].key, 'conflict-f-123456')
  assert.equal(qs[0].kind, 'choice')
  assert.match(qs[0].q, /^Content & Balance: the GDD says "Framed - .*", the V4 Contraband art says "Deal Gone Wrong"\. Which holds\?$/)
  assert.equal(qs[0].options.length, 2)
  assert.deepEqual(E.checkCard({ ...{ title: 't', done: 'd', see: 's', try: 't', proof: ['p'], todos: 'none', next: 'n' }, questions: qs }), { ok: true })
})

test('pipelines: Design and Define open with the whole-GDD check and its table; the core loop\'s write reconciles the rules and the content (the art it read)', () => {
  const load = id => JSON.parse(readFileSync(new URL(`../plugin/pipelines/${id}.json`, import.meta.url), 'utf8'))
  for (const id of ['design', 'define']) {
    const p = load(id)
    assert.deepEqual(E.checkPipeline(p), [])
    const sweep = p.steps.find(s => s.id === 'record-sweep')
    const table = p.steps.find(s => s.id === 'record-table')
    assert.ok(sweep && table, id)
    assert.deepEqual(sweep.run.slice(1, 3), ['{plugin}/scripts/record.mjs', 'sweep'])
    assert.equal(table.show, '.planning/record-check.md')
    assert.deepEqual(table.needs, ['record-sweep'])
    assert.ok(p.steps.some(s => (s.needs || []).includes('record-table')), `${id}: nothing comes after the table`)
  }
  const d = load('design')
  assert.deepEqual(d.steps.find(s => s.id === 'sketch-play-gdd').reconciles, [8, 9])
  const doc = readFileSync(new URL('../docs/pipeline-format.md', import.meta.url), 'utf8')
  assert.match(doc, /`reconciles`/)
  assert.match(doc, /## The record check/)
})
