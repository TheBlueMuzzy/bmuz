// F242: the record checks itself on every change. Whenever something enters the GDD (a chapter written, a decision said
// in passing, material read: the rulebook, the art, a Drive file, a sketch result), every Open Question tagged to the
// chapters it touched and every "Fixed:" line in them waits for Claude's ruling, and BMUZ doesn't move on until each has
// one (the engine holds: plugin/hooks/engine.js recordHold / recordPrompt). A ruling closes the exact item by its id,
// never by loose word matching (Sirius Smugglers 2026-12-06: answers in other words left their questions open).
//
//   node record.mjs queue '{"checkpoint": ".bmuz/checkpoint-<step>.json", "chapters": [8, 9], "source": "...", "step": "..."}'
//       what a write changed (the GDD before = the step's checkpoint) and the chapters a step read material for → pending
//   node record.mjs rule '{"rulings": [{"id": "q-1a2b3c", "ruling": "answered", "answer": "...", "source": "..."}, ...]}'
//   node record.mjs answer '{"key": "conflict-f-1a2b3c", "answer": "..."}'   a conflict the creative answered on the card
//   node record.mjs sweep '{"source": "Design start"}'                        the whole GDD (a stage's start)
//   node record.mjs table                                                    the sweep's rulings, one table (chat + page)
//   node record.mjs list [all | 8,9]                                         the items, as JSON
//   (run in the project folder; each prints one line of JSON, exit 1 when refused)
//
// The items: an Open Question on the list whose trailing "(Chapter)" names a chapter, that chapter's "Open:" lines (the
// same question in both places is one item), and its "Fixed:" lines. Ids are fingerprints of the words: q-xxxxxx for a
// question (wherever it stands), f-xxxxxx for a Fixed line (its chapter and words). Rulings: a question is answered
// (closed, the answer in Decisions) · open (stays) · moot (closed, why in Decisions); a Fixed line is true (stays) ·
// conflict (the other side quoted: an Open Question tagged with the chapter, and a numbered question on the card).
// Pending items live in .bmuz/record.json: { pending: [item + source], ruled: [the last rulings], sweep, conflicts }.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as G from './gdd.mjs'

export const RECORD_FILE = '.bmuz/record.json'
export const TABLE_FILE = '.planning/record-check.md'
export const TABLE_ALL_FILE = '.planning/record-check-all.md'
export const RULINGS = { question: ['answered', 'open', 'moot'], fixed: ['true', 'conflict'] }
const KEEP_RULED = 500

const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const norm = t => clean(t).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\*+/g, '')
const hash = t => createHash('sha1').update(t).digest('hex').slice(0, 6)
const chapterKey = t => norm(t).replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
// (read when first needed: gdd.mjs imports this file too, so nothing of it is used while the files load)
let NAMES = null

// The chapter a tag names: its name ("Platform & Play Structure", case and "&"/"and" aside), "Chapter 5" or "5".
export function chapterOf(tag) {
  const k = chapterKey(tag)
  NAMES = NAMES || new Map(G.CHAPTERS.map(([n, name]) => [chapterKey(name), n]))
  if (NAMES.has(k)) return NAMES.get(k)
  const m = k.match(/^(?:chapter )?(\d{1,2})$/)
  return m && G.chapterName(Number(m[1])) ? Number(m[1]) : null
}
// An Open Question's words and the chapter its LAST bracket names ("… (Only Atmo is named…) (Content & Balance)":
// only "(Content & Balance)" is the tag; a bracket that names no chapter is the question's own words).
export function splitTag(line) {
  const t = clean(line)
  const m = t.match(/^(.*?)\s*\(([^()]*)\)$/)
  const n = m ? chapterOf(m[2]) : null
  return n ? { text: m[1].trim(), chapter: n } : { text: t, chapter: null }
}
export const questionId = text => `q-${hash(norm(text))}`
export const fixedId = (chapter, text) => `f-${hash(`${chapter}|${norm(text)}`)}`
const OPEN_RE = /^(?:[-*]\s+)?(?:\*\*)?Open:(?:\*\*)?\s*(.+)$/
const FIXED_RE = /^(?:[-*]\s+)?(?:\*\*)?Fixed:(?:\*\*)?\s*(.+)$/

// The items of these chapters (a list of numbers) or of the whole GDD ('all': untagged questions too), in the order the
// file has them: the Open Questions list, the chapters' own Open: lines not on it, then the Fixed lines.
export function listItems(text, which = 'all') {
  const set = which === 'all' ? null : new Set((Array.isArray(which) ? which : [which]).map(Number))
  const chapters = G.readGdd(text)
  const qs = new Map()
  const addQ = (words, chapter) => {
    const id = questionId(words)
    const had = qs.get(id)
    if (had) {
      if (chapter && !had.in.includes(chapter)) had.in.push(chapter)
      if (!had.chapter && chapter) had.chapter = chapter
      return
    }
    qs.set(id, { id, kind: 'question', chapter, text: words, in: chapter ? [chapter] : [] })
  }
  for (const line of G.readList(text, 'Open Questions')) {
    const { text: words, chapter } = splitTag(line)
    if (words) addQ(words, chapter)
  }
  const fixed = []
  for (const [n] of G.CHAPTERS) {
    const ch = chapters[n]
    if (!ch || ch.at.start < 0) continue
    const seen = new Set()
    for (const l of ch.text.split('\n')) {
      const o = l.trim().match(OPEN_RE)
      if (o) {
        const words = splitTag(o[1]).text
        if (words) addQ(words, n)
      }
      const f = l.trim().match(FIXED_RE)
      if (f && clean(f[1])) {
        const id = fixedId(n, f[1])
        if (!seen.has(id)) { seen.add(id); fixed.push({ id, kind: 'fixed', chapter: n, text: clean(f[1]) }) }
      }
    }
  }
  const pick = it => set === null || (it.kind === 'fixed' ? set.has(it.chapter) : it.in.some(n => set.has(n)))
  const named = it => ({ ...it, name: it.chapter ? G.chapterName(it.chapter) : null })
  return [...qs.values()].filter(pick).map(({ in: _in, ...it }) => named(it)).concat(fixed.filter(pick).map(named))
}

// The chapters whose text a write changed.
export function touchedChapters(before, after) {
  const a = G.readGdd(before || ''), b = G.readGdd(after || '')
  return G.CHAPTERS.map(c => c[0]).filter(n => ((a[n] && a[n].text) || '') !== ((b[n] && b[n].text) || ''))
}

// What a change needs ruled: the items of the chapters it changed that were there BEFORE it (what it wrote itself is the
// new record, not something to check against it), and every item of the chapters named (material read for them).
export function itemsToCheck(before, after, chapters = []) {
  const touched = touchedChapters(before, after)
  const had = new Set(listItems(before || '', touched).map(i => i.id))
  const out = new Map()
  for (const it of listItems(after, touched)) if (had.has(it.id)) out.set(it.id, it)
  if (Array.isArray(chapters) && chapters.length) for (const it of listItems(after, chapters)) if (!out.has(it.id)) out.set(it.id, it)
  return [...out.values()]
}

// One ruling per id: [{ id, ruling, answer?, why?, other?, source? }], or a group { ids: [...], ruling, why?, source? }.
export function expandRulings(rulings) {
  const out = []
  for (const r of Array.isArray(rulings) ? rulings : []) {
    if (!r || typeof r !== 'object') continue
    const { ids, ...rest } = r
    if (Array.isArray(ids)) for (const id of ids) out.push({ ...rest, id: clean(id) })
    else out.push({ ...rest, id: clean(r.id) })
  }
  return out.map(r => ({ ...r, ruling: clean(r.ruling).toLowerCase() }))
}

// The rulings' problems against the items waiting (empty = fine).
export function rulingProblems(pending, rulings) {
  const byId = new Map((pending || []).map(i => [i.id, i]))
  const problems = []
  const seen = new Set()
  if (!rulings.length) problems.push('no rulings: give "rulings": [{"id", "ruling", …}]')
  for (const r of rulings) {
    const it = byId.get(r.id)
    if (!it) { problems.push(`"${r.id}" isn't waiting for a ruling (the ids waiting: ${[...byId.keys()].slice(0, 12).join(', ') || 'none'}${byId.size > 12 ? ', …' : ''})`); continue }
    if (seen.has(r.id)) { problems.push(`${r.id} is ruled twice`); continue }
    seen.add(r.id)
    const allowed = RULINGS[it.kind]
    if (!allowed.includes(r.ruling)) { problems.push(`${r.id}: "${r.ruling}" isn't a ruling for a ${it.kind === 'fixed' ? 'Fixed line (true or conflict)' : 'question (answered, open or moot)'}`); continue }
    if (r.ruling === 'answered' && !clean(r.answer)) problems.push(`${r.id}: "answered" needs "answer": what answers it`)
    if (r.ruling === 'moot' && !clean(r.why)) problems.push(`${r.id}: "moot" needs "why": why it no longer matters`)
    if (r.ruling === 'conflict' && !clean(r.other)) problems.push(`${r.id}: "conflict" needs "other": the other side, quoted word for word (and "source": where it says so)`)
  }
  return problems
}

// A question closed by its id: off the Open Questions list and out of every chapter's Open: lines.
export function closeQuestion(text, id, by = {}) {
  const list = G.removeFromList(text, 'Open Questions', line => questionId(splitTag(line).text) !== id)
  return G.mapChapterLines(list.text, l => {
    const o = l.trim().match(OPEN_RE)
    return o && questionId(splitTag(o[1]).text) === id ? null : l
  }, by).text
}

// A Fixed line as quoted on both sides of a conflict: its words without the "(from …)" / "(my reading)" note, in quotes.
export function quoteFixed(text) {
  const t = clean(text).replace(/\s*\((?:from [^()]*|my reading)\)\s*$/i, '')
  return /^".*"$/.test(t) ? t : `"${t}"`
}
const unquote = t => clean(t).replace(/^"|"$/g, '')
const conflictLine = (it, r) => `Conflict: the GDD says ${quoteFixed(it.text)}, but ${clean(r.source) || 'new material'} says "${unquote(r.other)}". Which holds? (${G.chapterName(it.chapter)})`

// Applies rulings to the GDD text. pending = the items waiting; by = { day, step, stage }.
// Returns { text, problems, ruled: [item + ruling], conflicts: [{ id, key, chapter, fixed, other, source, question, qid }] }.
// Any problem = nothing applied.
export function applyRulings(text, pending, rulings, by = {}) {
  const list = expandRulings(rulings)
  const problems = rulingProblems(pending, list)
  if (problems.length) return { text, problems, ruled: [], conflicts: [] }
  const byId = new Map(pending.map(i => [i.id, i]))
  const day = by.day || new Date().toISOString().slice(0, 10)
  let doc = text
  const ruled = []
  const conflicts = []
  const decisions = []
  const counts = {}
  for (const r of list) {
    const it = byId.get(r.id)
    const source = clean(r.source)
    if (r.ruling === 'answered' || r.ruling === 'moot') {
      doc = closeQuestion(doc, it.id, by)
      decisions.push(r.ruling === 'answered' ? `${day} · Answered: ${it.text} → ${clean(r.answer)}${source ? ` (${source})` : ''}` : `${day} · Moot: ${it.text} — ${clean(r.why)}`)
    }
    if (r.ruling === 'conflict') {
      const q = conflictLine(it, r)
      doc = G.addToList(doc, 'Open Questions', [q]).text
      conflicts.push({ id: it.id, key: `conflict-${it.id}`, chapter: it.chapter, name: G.chapterName(it.chapter), fixed: quoteFixed(it.text), other: unquote(r.other), source: source || 'new material', question: q, qid: questionId(splitTag(q).text) })
    }
    counts[r.ruling] = (counts[r.ruling] || 0) + 1
    ruled.push({ ...it, ruling: r.ruling, ...(clean(r.answer) ? { answer: clean(r.answer) } : {}), ...(clean(r.why) ? { why: clean(r.why) } : {}), ...(clean(r.other) ? { other: unquote(r.other) } : {}), ...(source ? { by: source } : {}), at: day, ...(by.step ? { step: by.step } : {}) })
  }
  if (decisions.length) doc = G.addToList(doc, 'Decisions', decisions).text
  if (doc !== text) {
    const what = ['answered', 'moot', 'conflict'].filter(k => counts[k]).map(k => `${counts[k]} ${k}`).join(', ')
    doc = G.addToList(doc, 'Changes', [`${day} · ${by.stage ? `${by.stage} · ` : ''}record check${by.step ? ` (${by.step})` : ''}: ${what}`]).text
  }
  return { text: doc, problems: [], ruled, conflicts }
}

// ---- .bmuz/record.json ----
export function readRecord(dir) {
  try {
    const j = JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8'))
    return { pending: Array.isArray(j.pending) ? j.pending : [], ruled: Array.isArray(j.ruled) ? j.ruled : [], sweep: j.sweep || null, conflicts: j.conflicts && typeof j.conflicts === 'object' ? j.conflicts : {} }
  } catch (e) {
    return { pending: [], ruled: [], sweep: null, conflicts: {} }
  }
}
function writeRecord(dir, rec) {
  mkdirSync(dirname(join(dir, RECORD_FILE)), { recursive: true })
  writeFileSync(join(dir, RECORD_FILE), JSON.stringify({ ...rec, ruled: rec.ruled.slice(-KEEP_RULED) }, null, 2))
}
const readGddIn = dir => G.readFileIn(dir, G.GDD) || ''
function writeGddIn(dir, text) {
  mkdirSync(dirname(join(dir, G.GDD)), { recursive: true })
  writeFileSync(join(dir, G.GDD), text.endsWith('\n') ? text : `${text}\n`)
  G.writePage(dir)
}

// Adds items to the pending list (an item already waiting stays as it is). Returns { added, pending }.
function addPending(dir, items, source, step) {
  const rec = readRecord(dir)
  const have = new Set(rec.pending.map(p => p.id))
  const added = items.filter(i => !have.has(i.id)).map(i => ({ ...i, source: clean(source) || 'a change', ...(step ? { step } : {}) }))
  rec.pending.push(...added)
  writeRecord(dir, rec)
  return { added, pending: rec.pending }
}

// opts: { checkpoint: a step's checkpoint file (the GDD before it), before: the GDD's text before, chapters, source, step }.
export function queue(dir, opts = {}) {
  const after = readGddIn(dir)
  let before = typeof opts.before === 'string' ? opts.before : null
  if (before === null && opts.checkpoint) {
    try { before = JSON.parse(readFileSync(join(dir, opts.checkpoint), 'utf8'))[G.GDD] ?? '' } catch (e) { before = null }
  }
  const chapters = (Array.isArray(opts.chapters) ? opts.chapters : []).map(Number).filter(n => G.chapterName(n))
  const items = itemsToCheck(before === null ? after : before, after, chapters)
  return { ok: true, ...addPending(dir, items, opts.source, opts.step) }
}

// The whole GDD, at a stage's start: every item waits, and the sweep remembers which, for its table.
export function sweep(dir, opts = {}, now = new Date()) {
  const items = listItems(readGddIn(dir), 'all')
  const out = addPending(dir, items, opts.source || 'the stage start', opts.step)
  const rec = readRecord(dir)
  rec.sweep = { source: clean(opts.source) || 'the stage start', at: now.toISOString().slice(0, 10), ids: items.map(i => i.id) }
  writeRecord(dir, rec)
  return { ok: true, added: out.added, pending: rec.pending, count: items.length }
}

export function rule(dir, rulings, opts = {}, now = new Date()) {
  const rec = readRecord(dir)
  const by = { day: now.toISOString().slice(0, 10), ...(clean(opts.step) ? { step: clean(opts.step) } : {}), ...(clean(opts.stage) ? { stage: clean(opts.stage) } : {}) }
  const doc = readGddIn(dir)
  const out = applyRulings(doc, rec.pending, rulings, by)
  if (out.problems.length) return { ok: false, problems: out.problems, say: out.problems.join('; '), left: rec.pending }
  if (out.text !== doc) writeGddIn(dir, out.text)
  const done = new Set(out.ruled.map(r => r.id))
  rec.pending = rec.pending.filter(p => !done.has(p.id))
  rec.ruled.push(...out.ruled)
  for (const c of out.conflicts) rec.conflicts[c.key] = c.qid
  writeRecord(dir, rec)
  return { ok: true, ruled: out.ruled.length, left: rec.pending, conflicts: out.conflicts }
}

// The creative answered a conflict on the card ("3 the art"): its Open Question is closed by id, the answer in Decisions.
export function answerConflict(dir, key, answer, now = new Date()) {
  const rec = readRecord(dir)
  const qid = rec.conflicts[clean(key)]
  if (!qid) return { ok: false, say: `"${key}" isn't a conflict waiting for an answer` }
  const doc = readGddIn(dir)
  const it = listItems(doc, 'all').find(i => i.id === qid)
  const day = now.toISOString().slice(0, 10)
  if (it) {
    let text = closeQuestion(doc, qid, { day, step: 'card' })
    text = G.addToList(text, 'Decisions', [`${day} · Answered: ${it.text} → ${clean(answer)} (you said)`]).text
    text = G.addToList(text, 'Changes', [`${day} · record check: a conflict answered on the card`]).text
    writeGddIn(dir, text)
  }
  delete rec.conflicts[clean(key)]
  rec.pending = rec.pending.filter(p => p.id !== qid)
  writeRecord(dir, rec)
  return { ok: true, closed: !!it }
}

// ---- The stage start's table: item · chapter · ruling · why ----
const cell = t => clean(t).replace(/\|/g, '\\|')
export function whyOf(r) {
  if (r.ruling === 'answered') return `${r.answer}${r.by ? ` (${r.by})` : ''}`
  if (r.ruling === 'moot') return r.why
  if (r.ruling === 'conflict') return `${r.by || 'new material'} says "${unquote(r.other)}"`
  return r.why || '—'
}
const row = r => `| ${cell(r.text)} | ${cell(r.chapter ? G.chapterName(r.chapter) : '—')} | ${r.ruling} | ${cell(whyOf(r))} |`
const HEAD = ['| Item | Chapter | Ruling | Why |', '|---|---|---|---|']
// The sweep's rulings as markdown: { chat, all }, or { missing: [ids not ruled yet] }, or { none: true } (no sweep yet).
// chat = every question and every conflict, the Fixed lines still true counted in one line; all = every item (the page).
export function tableMd(rec) {
  const sw = rec.sweep
  if (!sw) return { none: true, missing: [] }
  const last = new Map()
  for (const r of rec.ruled) last.set(r.id, r)
  const missing = sw.ids.filter(id => !last.has(id))
  if (missing.length) return { missing }
  const rows = sw.ids.map(id => last.get(id))
  const qs = rows.filter(r => r.kind === 'question')
  const conflicts = rows.filter(r => r.kind === 'fixed' && r.ruling === 'conflict')
  const trueCount = rows.filter(r => r.kind === 'fixed' && r.ruling === 'true').length
  const count = k => rows.filter(r => r.ruling === k).length
  const title = `# The record check — ${sw.source}, ${sw.at}`
  const summary = `${rows.length} items: ${count('answered')} answered · ${count('open')} still open · ${count('moot')} moot · ${count('conflict')} conflicts · ${trueCount} Fixed lines still true.`
  const chat = [title, '', summary, '', ...HEAD, ...qs.map(row), ...conflicts.map(row), '', `${trueCount} Fixed lines still true — each one is listed on the project page (Record check).`].join('\n') + '\n'
  const all = [title, '', summary, '', ...HEAD, ...rows.map(row)].join('\n') + '\n'
  return { chat, all, missing: [] }
}
export function writeTable(dir, now = new Date()) {
  const t = tableMd(readRecord(dir))
  if (t.none) return { ok: false, say: 'no whole-GDD check has run yet (record.mjs sweep)' }
  if (t.missing.length) return { ok: false, say: `the record check isn't finished: ${t.missing.length} item(s) have no ruling yet (${t.missing.slice(0, 8).join(', ')}${t.missing.length > 8 ? ', …' : ''})` }
  for (const [rel, text] of [[TABLE_FILE, t.chat], [TABLE_ALL_FILE, t.all]]) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  G.writePage(dir, now)
  return { ok: true, say: `✔ ${TABLE_FILE} · page ${G.PAGE}` }
}

// ---- The command line ----
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  const [cmd, a] = process.argv.slice(2)
  const dir = process.cwd()
  const say = o => { console.log(JSON.stringify(o)); process.exit(o.ok ? 0 : 1) }
  let j = {}
  try { j = JSON.parse(a || '{}') } catch (e) { j = null }
  if (cmd === 'list') say({ ok: true, items: listItems(readGddIn(dir), !a || a === 'all' ? 'all' : a.split(',').map(Number)) })
  else if (!existsSync(join(dir, G.GDD))) say({ ok: false, say: `no ${G.GDD} in this folder` })
  else if (cmd === 'table') say(writeTable(dir))
  else if (!j || typeof j !== 'object') say({ ok: false, say: 'the argument must be a JSON object' })
  else if (cmd === 'queue') say(queue(dir, j))
  else if (cmd === 'sweep') say(sweep(dir, j))
  else if (cmd === 'rule') say(rule(dir, j.rulings, j))
  else if (cmd === 'answer') say(answerConflict(dir, j.key, j.answer))
  else say({ ok: false, say: 'use: node record.mjs queue|rule|answer|sweep <json> · table · list [all|8,9]' })
}
