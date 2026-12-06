// F242 review fix pass (2026-12-06): each finding's test, on the REAL record.mjs and gdd.mjs (the plugin tests can't
// spawn a process, so the record's own behaviour is proved here; tests/f242.node.test.mjs has the first round).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as G from '../plugin/scripts/gdd.mjs'
import * as R from '../plugin/scripts/record.mjs'
import * as E from '../plugin/hooks/engine.js'

const SIRIUS = readFileSync(new URL('./fixtures/sirius-gdd.md', import.meta.url), 'utf8')
const RECORD = fileURLToPath(new URL('../plugin/scripts/record.mjs', import.meta.url))
const GDDJS = fileURLToPath(new URL('../plugin/scripts/gdd.mjs', import.meta.url))
const DAY = '2026-12-06'
const project = gdd => {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f242fix-'))
  mkdirSync(join(dir, '.planning'), { recursive: true })
  mkdirSync(join(dir, '.bmuz'), { recursive: true })
  writeFileSync(join(dir, '.planning', 'GDD.md'), gdd)
  return dir
}
const run = (script, dir, ...args) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
  const last = String(r.stdout || '').trim().split('\n').pop() || '{}'
  let out = null
  try { out = JSON.parse(last) } catch (e) { out = { raw: r.stdout } }
  return { code: r.status, out, stdout: r.stdout, stderr: r.stderr }
}
const cli = (dir, ...args) => run(RECORD, dir, ...args)
const gddOf = dir => readFileSync(join(dir, '.planning', 'GDD.md'), 'utf8')
const recOf = dir => JSON.parse(readFileSync(join(dir, '.bmuz', 'record.json'), 'utf8'))
const inDir = (gdd, fn) => { const dir = project(gdd); try { return fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) } }

// A small GDD: chapter 8 (Rulebook) with an Open: line and two Fixed lines, the same question on the list.
function small() {
  let t = G.newGdd('Test Game')
  t = G.writeChapter(t, 8, ['Fixed: Each player draws 2 cards a turn', 'Fixed: The Board has 12 Planets', 'Open: Who goes first?'], 'chosen', { day: DAY }).text
  t = G.addToList(t, 'Open Questions', ['who goes first (Rulebook)']).text
  return t
}

// The other items waiting, ruled the plain way: questions open, Fixed lines true.
const others = (pend, except) => { const o = pend.filter(p => p.id !== except); return [{ ids: o.filter(p => p.kind === 'question').map(p => p.id), ruling: 'open', why: 'n' }, { ids: o.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' }] }

// ---- 11: identity ----
test('fix 11: an id ignores case, punctuation and a trailing "?", so the list\'s copy and the chapter\'s "Open:" line are one item', () => {
  assert.equal(R.questionId('Who goes first?'), R.questionId('who goes first'))
  assert.equal(R.questionId('Who goes first ?!'), R.questionId('WHO goes, first'))
  assert.equal(R.fixedId(8, 'The Board has 12 Planets.'), R.fixedId(8, 'the board has 12 planets'))
  const items = R.listItems(small(), [8]).filter(i => i.kind === 'question')
  assert.equal(items.length, 1, JSON.stringify(items))
  assert.equal(items[0].chapter, 8)
})

test('fix 11: a tag is a chapter\'s NAME only; a number in brackets is the question\'s own words', () => {
  assert.deepEqual(R.splitTag('How many cards (5)'), { text: 'How many cards (5)', chapter: null })
  assert.deepEqual(R.splitTag('How many cards (Chapter 5)'), { text: 'How many cards (Chapter 5)', chapter: null })
  assert.deepEqual(R.splitTag('How many cards? (Rulebook)'), { text: 'How many cards?', chapter: 8 })
  assert.equal(R.chapterOf('8'), null)
  assert.equal(R.chapterOf('Platform and Play Structure'), 5)
})

// ---- 10: "Conflict:" questions are the creative's ----
test('fix 10: a "Conflict:" Open Question is not an item (no queue, no sweep, no ruling); the table shows it as waiting for you', () => {
  inDir(small(), dir => {
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'the art' }))
    const f = recOf(dir).pending.find(p => p.text === 'The Board has 12 Planets')
    const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: f.id, ruling: 'conflict', other: 'the board has 10 Planets', source: 'the board art' }, ...others(recOf(dir).pending, f.id)] }))
    assert.equal(r.out.ok, true, r.stdout)
    const gdd = gddOf(dir)
    assert.ok(G.readList(gdd, 'Open Questions').some(o => o.startsWith('Conflict:')))
    assert.ok(!R.listItems(gdd, 'all').some(i => /^Conflict:/.test(i.text)), 'listItems')
    assert.ok(!R.listItems(gdd, [8]).some(i => /^Conflict:/.test(i.text)), 'listItems by chapter')
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'again' }))
    assert.ok(!recOf(dir).pending.some(p => /^Conflict:/.test(p.text)), 'queue')
    cli(dir, 'sweep', JSON.stringify({ source: 'Design start', stage: 'design' }))
    assert.ok(!recOf(dir).pending.some(p => /^Conflict:/.test(p.text)), 'sweep')
    const rec = recOf(dir)
    cli(dir, 'rule', JSON.stringify({ rulings: [{ ids: rec.pending.filter(p => p.kind === 'question').map(p => p.id), ruling: 'open', why: 'not yet' }, { ids: rec.pending.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' }] }))
    const t = cli(dir, 'table')
    assert.equal(t.out.ok, true, t.stdout)
    const md = readFileSync(join(dir, '.planning', 'record-check.md'), 'utf8')
    assert.match(md, /\| Conflict: the GDD says "The Board has 12 Planets".*\| Rulebook \| waiting for you \|/)
  })
})

// ---- 9: answering a conflict leaves a ruling ----
test('fix 9: a conflict answered on the card leaves a ruled entry, so a sweep that listed it can still be tabled', () => {
  inDir(small(), dir => {
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'the art' }))
    const f = recOf(dir).pending.find(p => p.text === 'The Board has 12 Planets')
    const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: f.id, ruling: 'conflict', other: 'the board has 10 Planets', source: 'the board art' }] }))
    const c = r.out.conflicts[0]
    // (an older record's sweep that listed the conflict's own question)
    const rec = recOf(dir)
    rec.sweep = { source: 'Design start', stage: 'design', at: DAY, ids: [c.qid] }
    writeFileSync(join(dir, '.bmuz', 'record.json'), JSON.stringify(rec))
    const a = cli(dir, 'answer', JSON.stringify({ key: c.key, answer: 'the GDD holds' }))
    assert.equal(a.out.ok, true, a.stdout)
    const after = recOf(dir)
    assert.ok(after.ruled.some(x => x.id === c.qid && x.ruling === 'answered'), JSON.stringify(after.ruled))
    assert.equal(cli(dir, 'table').out.ok, true)
  })
})

// ---- 7: a missing or unreadable checkpoint ----
test('fix 7: queue with a missing or unreadable checkpoint is a failed try (ok:false, exit 1), never "nothing to check"', () => {
  inDir(small(), dir => {
    let r = cli(dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-gone.json', source: 's', step: 'gone' }))
    assert.equal(r.code, 1)
    assert.equal(r.out.ok, false)
    assert.match(r.out.say, /checkpoint/)
    writeFileSync(join(dir, '.bmuz', 'checkpoint-bad.json'), '{not json')
    r = cli(dir, 'queue', JSON.stringify({ checkpoint: '.bmuz/checkpoint-bad.json', source: 's', step: 'bad' }))
    assert.equal(r.code, 1)
    assert.equal(r.out.ok, false)
  })
})

// ---- 2: one card question per conflict instance ----
test('fix 2: each clash is its own conflict (key = the Fixed line + the other side); the same clash while open is not raised twice', () => {
  inDir(small(), dir => {
    const f = () => { cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' })); return recOf(dir).pending.find(p => p.text === 'The Board has 12 Planets') }
        let it = f()
    const a = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: it.id, ruling: 'conflict', other: 'the board has 10 Planets', source: 'the board art' }, ...others(recOf(dir).pending, it.id)] }))
    assert.equal(a.out.conflicts.length, 1)
    assert.match(a.out.conflicts[0].key, /^conflict-f-[0-9a-f]{6}-[0-9a-f]{6}$/)
    // the same clash again while it waits for the creative: no second question, nothing new for the card
    it = f()
    const b = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: it.id, ruling: 'conflict', other: 'The board has 10 planets.', source: 'the board art' }, ...others(recOf(dir).pending, it.id)] }))
    assert.equal(b.out.ok, true, b.stdout)
    assert.equal(b.out.conflicts.length, 0)
    assert.equal(G.readList(gddOf(dir), 'Open Questions').filter(o => o.startsWith('Conflict:')).length, 1)
    // another clash on the same line: its own key and question
    it = f()
    const c = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: it.id, ruling: 'conflict', other: 'the board has 14 Planets', source: 'the PDF' }, ...others(recOf(dir).pending, it.id)] }))
    assert.equal(c.out.conflicts.length, 1)
    assert.notEqual(c.out.conflicts[0].key, a.out.conflicts[0].key)
    assert.equal(G.readList(gddOf(dir), 'Open Questions').filter(o => o.startsWith('Conflict:')).length, 2)
    assert.equal(Object.keys(recOf(dir).conflicts).length, 2)
  })
})

// ---- 3: answering a conflict ----
const conflictIn = (dir, other = 'the board has 10 Planets', source = 'the board art') => {
  cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' }))
  const pend = recOf(dir).pending
  const it = pend.find(p => p.text === 'The Board has 12 Planets')
  const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: it.id, ruling: 'conflict', other, source }, ...others(pend, it.id)] }))
  return { it, c: r.out.conflicts[0], q: E.conflictQuestions(r.out.conflicts)[0] }
}
test('fix 3: the material\'s side picked: the Fixed line is struck where it stands and the new rule written, both with their words', () => {
  inDir(small(), dir => {
    const { c, q } = conflictIn(dir)
    const a = cli(dir, 'answer', JSON.stringify({ key: c.key, answer: q.options[1] }))
    assert.equal(a.out.ok, true, a.stdout)
    const ch = G.readGdd(gddOf(dir))[8].text
    assert.ok(ch.includes(`Cut: ~~The Board has 12 Planets~~ (you said: "${q.options[1]}")`), ch)
    assert.ok(ch.includes(`Fixed: the board has 10 Planets (you said: "${q.options[1]}")`), ch)
    assert.ok(!/^- Fixed: The Board has 12 Planets$/m.test(ch))
    assert.ok(!G.readList(gddOf(dir), 'Open Questions').some(o => o.startsWith('Conflict:')))
  })
})
test('fix 3: the GDD\'s side picked: the line stays and that clash is settled (never raised again); a different clash on it still can be', () => {
  inDir(small(), dir => {
    const { it, c, q } = conflictIn(dir)
    const a = cli(dir, 'answer', JSON.stringify({ key: c.key, answer: q.options[0] }))
    assert.equal(a.out.ok, true, a.stdout)
    assert.ok(G.readGdd(gddOf(dir))[8].text.includes('Fixed: The Board has 12 Planets'))
    // the same clash again: ruled as settled, no question
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' }))
    const pend = recOf(dir).pending
    const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: it.id, ruling: 'conflict', other: 'the board has 10 Planets', source: 'the board art' }, ...others(pend, it.id)] }))
    assert.equal(r.out.ok, true, r.stdout)
    assert.equal(r.out.conflicts.length, 0)
    assert.ok(!G.readList(gddOf(dir), 'Open Questions').some(o => o.startsWith('Conflict:')))
    assert.ok(recOf(dir).ruled.some(x => x.id === it.id && x.ruling === 'true' && x.settled))
    // a different clash on the same line still reaches the creative
    const again = conflictIn(dir, 'the board has 14 Planets', 'the PDF')
    assert.ok(again.c)
  })
})
test('fix 3: a free-form answer goes into Decisions, the line stays, the clash is settled', () => {
  inDir(small(), dir => {
    const { c } = conflictIn(dir)
    const a = cli(dir, 'answer', JSON.stringify({ key: c.key, answer: 'keep 12, the art is old' }))
    assert.equal(a.out.ok, true, a.stdout)
    const gdd = gddOf(dir)
    assert.ok(G.readGdd(gdd)[8].text.includes('Fixed: The Board has 12 Planets'))
    assert.ok(G.readList(gdd, 'Decisions').some(d => d.includes('→ keep 12, the art is old (you said)')))
    assert.ok(recOf(dir).settled.length === 1)
  })
})

// ---- 6: a chapter the creative edited ----
test('fix 6: closing an item in a chapter the creative edited changes exactly that line: no second copy, his bytes kept, still marked his', () => {
  // he edited chapter 8 inside BMUZ's marks: a rule reworded, a line of his own
  const mine = small().replace('- Fixed: Each player draws 2 cards a turn', '- Fixed: Each player draws 2 cards a turn (my house rule: 3 for the youngest)\n- my own note, keep it')
  assert.equal(G.readGdd(mine)[8].edited, true)
  inDir(mine, dir => {
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' }))
    const pend = recOf(dir).pending
    const q = pend.find(p => p.kind === 'question')
    const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: q.id, ruling: 'answered', answer: 'the youngest', source: 'the rulebook' }, { ids: pend.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' }] }))
    assert.equal(r.out.ok, true, r.stdout)
    const after = gddOf(dir)
    const ch = G.readGdd(after)[8]
    assert.equal(ch.edited, true, 'still his edit')
    // the chapter section, byte for byte, but the one line
    const section = t => t.slice(t.indexOf('### 8 ·'), t.indexOf('### 9 ·'))
    assert.equal(section(after), section(mine).replace('- Open: Who goes first?\n', ''))
    assert.equal((after.match(/my own note, keep it/g) || []).length, 1)
    // and everything before the running lists too
    const head = t => t.slice(0, t.indexOf('## Open Questions'))
    assert.equal(head(after), head(mine).replace('- Open: Who goes first?\n', ''))
  })
})
test('fix 6: a chapter BMUZ wrote stays BMUZ\'s after a close (its mark follows the new text); CRLF files keep CRLF', () => {
  const crlf = small().replace(/\n/g, '\r\n')
  inDir(crlf, dir => {
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' }))
    const pend = recOf(dir).pending
    const q = pend.find(p => p.kind === 'question')
    cli(dir, 'rule', JSON.stringify({ rulings: [{ id: q.id, ruling: 'moot', why: 'gone' }, { ids: pend.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' }] }))
    const after = gddOf(dir)
    assert.equal(G.readGdd(after)[8].edited, false)
    assert.ok(!/[^\r]\n/.test(after), 'every line ends in CRLF')
  })
})

// ---- 12: reconciles, a stale id, the page table ----
test('fix 12: a reconciles step queues only what its chapters held before its write (what it wrote is the new record)', () => {
  const before = small()
  const after = G.writeChapter(before, 8, ['Fixed: Each player draws 2 cards a turn', 'Fixed: The Board has 12 Planets', 'Open: Who goes first?', 'Fixed: A new rule from the sketch', 'Open: A new question from the sketch?'], 'chosen', { day: DAY }).text
  const ids = R.itemsToCheck(before, after, [8]).map(i => i.text)
  assert.ok(ids.includes('The Board has 12 Planets'))
  assert.ok(!ids.includes('A new rule from the sketch'), ids.join(' | '))
  assert.ok(!ids.some(t => /A new question from the sketch/.test(t)), ids.join(' | '))
})
test('fix 12: a decision naming an open question id that is no longer open says so', () => {
  inDir(small(), dir => {
    const r = run(GDDJS, dir, 'decision', JSON.stringify({ decision: 'Youngest goes first', answers: 'q-000000', step: 'rules' }))
    assert.equal(r.code, 0, r.stdout + r.stderr)
    assert.match(String(r.out.stale || ''), /q-000000/)
  })
})
test('fix 12: a "|" inside an item stays in its cell on the page (one row, four cells)', () => {
  let t = small()
  t = G.writeChapter(t, 8, ['Fixed: Roll 1|2 to move', 'Open: Who goes first?'], 'chosen', { day: DAY }).text
  inDir(t, dir => {
    cli(dir, 'sweep', JSON.stringify({ source: 'Design start', stage: 'design' }))
    const rec = recOf(dir)
    cli(dir, 'rule', JSON.stringify({ rulings: [{ ids: rec.pending.filter(p => p.kind === 'question').map(p => p.id), ruling: 'open', why: 'a|b' }, { ids: rec.pending.filter(p => p.kind === 'fixed').map(p => p.id), ruling: 'true' }] }))
    assert.equal(cli(dir, 'table').out.ok, true)
    const page = readFileSync(join(dir, '.planning', 'project-page.html'), 'utf8')
    const section = page.slice(page.indexOf('id="record-check"'))
    const row = section.match(/<tr><td>Roll 1\|2 to move<\/td>(.*?)<\/tr>/)
    assert.ok(row, section.slice(0, 2000))
    assert.equal((row[0].match(/<td>/g) || []).length, 4)
  })
})

// ---- 5: an auto run never halts on the record check ----
test('fix 5: "unruled" (an auto run\'s last resort) takes what still waits off the list, leaves the GDD as it is, and never counts as true or answered', () => {
  inDir(small(), dir => {
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'x' }))
    const before = gddOf(dir)
    const n = recOf(dir).pending.length
    const r = cli(dir, 'unruled', JSON.stringify({ step: 'write' }))
    assert.equal(r.out.ok, true, r.stdout)
    assert.equal(r.out.unruled.length, n)
    assert.equal(recOf(dir).pending.length, 0)
    assert.ok(recOf(dir).ruled.every(x => x.ruling === 'unruled'))
    assert.equal(gddOf(dir), before)
    // Claude can't give it itself
    cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 'y' }))
    const p = recOf(dir).pending[0]
    assert.equal(cli(dir, 'rule', JSON.stringify({ rulings: [{ id: p.id, ruling: 'unruled' }] })).out.ok, false)
  })
})

// ---- 13: the sweep knows its stage ----
test('fix 13: a sweep records which stage it was for', () => {
  inDir(small(), dir => {
    cli(dir, 'sweep', JSON.stringify({ source: 'Design start', stage: 'design' }))
    assert.equal(recOf(dir).sweep.stage, 'design')
  })
})

// ---- the engine's side (pure step logic in engine.js; the motor's tests are in plugin/tests/engine.test.tsx) ----
const DESIGN = JSON.parse(readFileSync(new URL('../plugin/pipelines/design.json', import.meta.url), 'utf8'))
test('fix 1: while the record turn is asked for between steps, the main chat may Read, Grep and Glob; helpers may not, and nothing writes', () => {
  const state = { pipeline: 'design', current: null, status: 'idle', finished: ['welcome'], results: {}, retries: {}, recordAsk: 1 }
  for (const tool of ['Read', 'Grep', 'Glob']) assert.equal(E.judgeTool(DESIGN, state, { tool, input: { file_path: '/p/.planning/GDD.md' } }, {}).allow, true, tool)
  assert.equal(E.judgeTool(DESIGN, state, { tool: 'Read', agentId: 'a1', input: {} }, {}).allow, false)
  for (const tool of ['Write', 'Edit', 'Bash']) assert.equal(E.judgeTool(DESIGN, state, { tool, input: { file_path: '/p/x.md', command: 'ls' } }, { dir: '/p' }).allow, false, tool)
  // not asked for: between steps stays closed
  assert.equal(E.judgeTool(DESIGN, { ...state, recordAsk: 0 }, { tool: 'Read', input: {} }, {}).allow, false)
})
test('fix 1: the record prompt names where to look: the GDD, and for a reconciles step its material and its note', () => {
  const items = [{ id: 'q-aaaaaa', kind: 'question', chapter: 9, name: 'Content & Balance', text: 'Which symbols?', source: 'sketch-play-gdd', step: 'sketch-play-gdd' }]
  const look = E.recordLook(DESIGN, items, {})
  const text = E.recordPrompt(items, false, 0, look)
  assert.match(text, /\.planning\/GDD\.md/)
  assert.match(text, /Read, Grep and Glob/)
  assert.ok(text.includes(E.reconcileNote(E.stepById(DESIGN, 'sketch-play-gdd'))), text)
})
test('fix 4: the card key of a conflict is the one record.mjs makes (Fixed line + clash)', () => {
  assert.ok(E.CONFLICT_KEY_RE.test('conflict-f-1a2b3c-4d5e6f'))
  assert.ok(!E.CONFLICT_KEY_RE.test('conflict-f-1a2b3c'))
  const q = E.conflictQuestions([{ key: 'conflict-f-1a2b3c-4d5e6f', chapter: 8, name: 'Rulebook', fixed: '"x"', other: 'y', source: 'the art', options: ['The GDD: "x"', 'The art: "y"'] }])[0]
  assert.deepEqual(q.options, ['The GDD: "x"', 'The art: "y"'])
})
test('fix 5: what an auto run left unruled is one line for the creative, with every id', () => {
  const line = E.unruledQuestion([{ id: 'q-aaaaaa', text: 'Which symbols?' }, { id: 'f-bbbbbb', text: '"1 Board"' }])
  assert.match(line, /^Not checked: /)
  assert.ok(line.includes('q-aaaaaa') && line.includes('f-bbbbbb'))
})
test('fix 13: a resumed stage with no sweep on record runs its sweep and table steps again, once (the Sirius shape: past Design\'s start)', () => {
  // Sirius Smugglers' state (2026-12-06), settled onto the new pipeline: the opening steps counted as done
  const sirius = { pipeline: 'design', current: 'sketch-play', status: 'working', finished: ['welcome', 'sketches', 'sketch-prep', 'sketch-build', 'sims'], results: {}, retries: {} }
  const settled = E.settleOld(DESIGN, sirius).state
  assert.ok(settled.finished.includes('record-sweep') && settled.finished.includes('record-table'))
  const again = E.resweep(DESIGN, settled)
  assert.ok(again)
  assert.ok(!again.finished.includes('record-sweep') && !again.finished.includes('record-table'))
  assert.deepEqual(again.recordResweep, ['record-sweep', 'record-table'])
  assert.equal(E.resweep(DESIGN, again), null, 'never twice')
  // the next start doesn't count them done again
  assert.equal(E.settleOld(DESIGN, again), null)
  // when the current step ends, the sweep comes next
  const after = E.finish({ ...again, current: 'sketch-play' }, E.stepById(DESIGN, 'sketch-play'), null)
  assert.equal(E.nextStep(DESIGN, { ...after, current: null }).id, 'record-sweep')
})
test('fix 13: Design and Define pass their stage to the sweep', () => {
  for (const id of ['design', 'define']) {
    const p = JSON.parse(readFileSync(new URL(`../plugin/pipelines/${id}.json`, import.meta.url), 'utf8'))
    const s = E.stepById(p, 'record-sweep')
    assert.equal(JSON.parse(s.run[3]).stage, id)
  }
})
test('contract: the fields the motor reads from record.mjs (queue, rule, answer, unruled) are the real script\'s', () => {
  inDir(small(), dir => {
    const q = cli(dir, 'queue', JSON.stringify({ chapters: [8], source: 's', step: 'write' }))
    assert.equal(q.out.ok, true)
    assert.ok(Array.isArray(q.out.added) && Array.isArray(q.out.pending))
    for (const it of q.out.pending) for (const k of ['id', 'kind', 'chapter', 'name', 'text', 'source', 'step']) assert.ok(k in it, k)
    const f = q.out.pending.find(p => p.kind === 'fixed')
    const r = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: f.id, ruling: 'conflict', other: 'z', source: 'the art' }] }))
    assert.equal(r.out.ok, true)
    assert.ok(Array.isArray(r.out.left))
    for (const k of ['key', 'qid', 'chapter', 'name', 'fixed', 'other', 'source', 'options']) assert.ok(k in r.out.conflicts[0], k)
    const bad = cli(dir, 'rule', JSON.stringify({ rulings: [{ id: 'q-000000', ruling: 'open' }] }))
    assert.equal(bad.code, 1)
    assert.ok(Array.isArray(bad.out.problems) && Array.isArray(bad.out.left) && typeof bad.out.say === 'string')
    const a = cli(dir, 'answer', JSON.stringify({ key: r.out.conflicts[0].key, answer: 'the GDD' }))
    assert.equal(a.code, 0)
    const gone = cli(dir, 'answer', JSON.stringify({ key: r.out.conflicts[0].key, answer: 'the GDD' }))
    assert.equal(gone.code, 1)
    assert.equal(typeof gone.out.say, 'string')
    const u = cli(dir, 'unruled', JSON.stringify({ step: 'write' }))
    assert.ok(Array.isArray(u.out.unruled))
  })
})
