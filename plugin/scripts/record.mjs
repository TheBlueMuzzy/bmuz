// F242: the record checks itself on every change. Whenever something enters the GDD (a chapter written, a decision said
// in passing, material read: the rulebook, the art, a Drive file, a sketch result), every Open Question tagged to the
// chapters it touched and every "Fixed:" line in them waits for Claude's ruling, and BMUZ doesn't move on until each has
// one (the engine holds: plugin/hooks/engine.js recordHold / recordPrompt). A ruling closes the exact item by its id,
// never by loose word matching (Sirius Smugglers 2026-12-06: answers in other words left their questions open).
//
//   node record.mjs queue '{"checkpoint": ".bmuz/checkpoint-<step>.json", "chapters": [8, 9], "source": "...", "step": "..."}'
//       what a write changed (the GDD before = the step's checkpoint) and the chapters a step read material for → pending
//   node record.mjs rule '{"rulings": [{"id": "q-1a2b3c", "ruling": "answered", "answer": "...", "source": "..."}, ...]}'
//   node record.mjs answer '{"key": "conflict-f-1a2b3c-4d5e6f", "answer": "..."}'   a conflict the creative answered
//   node record.mjs sweep '{"source": "Design start", "stage": "design"}'     the whole GDD (a stage's start)
//   node record.mjs unruled '{"step": "..."}'      an auto run that can't wait: what still waits is listed for the creative
//   node record.mjs table                                                    the sweep's rulings, one table (chat + page)
//   node record.mjs list [all | 8,9]                                         the items, as JSON
//   (run in the project folder; each prints one line of JSON, exit 1 when refused)
//
// The items: an Open Question on the list whose trailing "(Chapter)" names a chapter, that chapter's "Open:" lines (the
// same question in both places is one item), and its "Fixed:" lines. Ids are fingerprints of the words: q-xxxxxx for a
// question (wherever it stands), f-xxxxxx for a Fixed line (its chapter and words). Rulings: a question is answered
// (closed, the answer in Decisions) · open (stays) · moot (closed, why in Decisions); a Fixed line is true (stays) ·
// conflict (the other side quoted: an Open Question tagged with the chapter, and a numbered question on the card).
// A conflict is one clash (the Fixed line + the other side's words); the creative's answer on the card settles it.
// Pending items live in .bmuz/record.json: { pending: [item + source], ruled: [the last rulings], sweep: { source,
// stage, at, ids }, conflicts: { key: the clash waiting for the creative }, settled: [the clashes they kept the GDD for] }.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as G from './gdd.mjs'
import * as M from './marks.mjs'

export const RECORD_FILE = '.bmuz/record.json'
export const TABLE_FILE = '.planning/record-check.md'
export const TABLE_ALL_FILE = '.planning/record-check-all.md'
// (F246: "copy", a place an old rule is still written after a decision replaced it: rewritten · true)
export const RULINGS = { question: ['answered', 'open', 'moot'], fixed: ['true', 'conflict'], copy: ['rewritten', 'true'] }
export const RULEBOOK_FILE = '.planning/design/RULEBOOK.md'
const KEEP_RULED = 500

const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const nl = t => String(t ?? '').replace(/\r\n/g, '\n')
const norm = t => clean(t).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\*+/g, '')
const hash = t => createHash('sha1').update(t).digest('hex').slice(0, 6)
// (review fix 11) an item's identity: its words with case, punctuation and a trailing "?" set aside, so the Open
// Questions copy ("Who goes first? (Rulebook)") and the chapter's line ("- Open: who goes first") are one item
const idKey = t => norm(t).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
const chapterKey = t => norm(t).replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
// (read when first needed: gdd.mjs imports this file too, so nothing of it is used while the files load)
let NAMES = null

// The chapter a tag names: its NAME only ("Platform & Play Structure", case and "&"/"and" aside). A number in brackets
// ("(5)", "(Chapter 5)") is the question's own words (review fix 11).
export function chapterOf(tag) {
  NAMES = NAMES || new Map(G.CHAPTERS.map(([n, name]) => [chapterKey(name), n]))
  return NAMES.get(chapterKey(tag)) ?? null
}
// An Open Question's words and the chapter its LAST bracket names ("… (Only Atmo is named…) (Content & Balance)":
// only "(Content & Balance)" is the tag; a bracket that names no chapter is the question's own words).
export function splitTag(line) {
  const t = clean(line)
  const m = t.match(/^(.*?)\s*\(([^()]*)\)$/)
  const n = m ? chapterOf(m[2]) : null
  return n ? { text: m[1].trim(), chapter: n } : { text: t, chapter: null }
}
export const questionId = text => `q-${hash(idKey(text))}`
export const fixedId = (chapter, text) => `f-${hash(`${chapter}|${idKey(text)}`)}`
const OPEN_RE = /^(\s*(?:[-*]\s+)?(?:\*\*)?)Open:(?:\*\*)?\s*(.+)$/
const FIXED_RE = /^(\s*(?:[-*]\s+)?(?:\*\*)?)Fixed:(?:\*\*)?\s*(.+)$/
// (review fix 10) a conflict's question is the creative's to answer, on the card: never an item for Claude to rule
const isConflict = words => /^conflict:/i.test(clean(words))

// Each chapter's own lines, wherever they stand under its heading: inside BMUZ's marks and, after a write that kept the
// creative's edit, his text above them (review fix 6: an item is closed where it is visible, his version too).
// { n: [line index, …] } over the file's lines (LF); the marks, the Level line and the "what it holds" line aren't its.
function sectionLines(lines) {
  const out = {}
  let cur = null
  let head = -1
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^###\s+(\d+)\s*·/)
    if (h) { cur = G.chapterName(Number(h[1])) ? Number(h[1]) : null; head = i; if (cur && !out[cur]) out[cur] = []; continue }
    if (/^##\s/.test(lines[i])) { cur = null; continue }
    if (cur === null) continue
    if (/^<!-- \/?bmuz /.test(lines[i]) || /^Level:/.test(lines[i]) || (i === head + 1 && /^\*.*\*$/.test(lines[i]))) continue
    out[cur].push(i)
  }
  return out
}

// Rewrites chapter lines in place: fn(line, chapter) returns the line itself (kept), null (dropped), a new line or a
// list of lines. Nothing else in the file moves. A chapter BMUZ wrote stays BMUZ's (its mark follows the new text); one
// the creative edited stays marked as his (its mark is left as it was). Returns { text, chapters: [changed] }.
export function editLines(text, fn) {
  const doc = nl(text)
  const lines = doc.split('\n')
  const before = G.readGdd(doc)
  const owner = new Array(lines.length).fill(0)
  for (const [n, idx] of Object.entries(sectionLines(lines))) for (const i of idx) owner[i] = Number(n)
  const out = []
  const changed = new Set()
  for (let i = 0; i < lines.length; i++) {
    if (!owner[i]) { out.push(lines[i]); continue }
    const r = fn(lines[i], owner[i])
    if (r === lines[i]) { out.push(lines[i]); continue }
    changed.add(owner[i])
    if (r === null || r === undefined) continue
    out.push(...(Array.isArray(r) ? r : [r]))
  }
  for (const n of changed) {
    const was = before[n]
    if (!was || was.at.start < 0 || was.edited) continue
    const now = G.readGdd(out.join('\n'))[n]
    if (!now || now.at.start < 0 || now.at.end < 0) continue
    let inner = out.slice(now.at.start + 1, now.at.end).join('\n').trim()
    if (!inner) { out.splice(now.at.start + 1, 0, G.NOTHING); inner = G.NOTHING }
    out[now.at.start] = `<!-- bmuz ${n} · ${G.fingerprint(inner)} -->`
  }
  return { text: out.join('\n'), chapters: [...changed] }
}

// The items of these chapters (a list of numbers) or of the whole GDD ('all': untagged questions too), in the order the
// file has them: the Open Questions list, the chapters' own Open: lines not on it, then the Fixed lines.
export function listItems(text, which = 'all') {
  const set = which === 'all' ? null : new Set((Array.isArray(which) ? which : [which]).map(Number))
  const lines = nl(text).split('\n')
  const qs = new Map()
  const addQ = (words, chapter) => {
    if (isConflict(words)) return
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
  const seen = new Set()
  const sections = sectionLines(lines)
  for (const [n] of G.CHAPTERS) {
    for (const i of sections[n] || []) {
      const l = lines[i].trim()
      const o = l.match(OPEN_RE)
      if (o) {
        const words = splitTag(o[2]).text
        if (words) addQ(words, n)
      }
      const f = l.match(FIXED_RE)
      if (f && clean(f[2])) {
        const id = fixedId(n, f[2])
        if (!seen.has(id)) { seen.add(id); fixed.push({ id, kind: 'fixed', chapter: n, text: clean(f[2]) }) }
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
  return G.CHAPTERS.map(c => c[0]).filter(n => ((a[n] && (a[n].all || a[n].text)) || '') !== ((b[n] && (b[n].all || b[n].text)) || ''))
}

// What a change needs ruled: the items that were there BEFORE it, of the chapters it changed and of the chapters it read
// material for ("reconciles", review fix 12: the material is checked against the record as it stood; what the step
// wrote itself is the new record, not something to check against it).
export function itemsToCheck(before, after, chapters = []) {
  const touched = touchedChapters(before, after)
  const named = Array.isArray(chapters) ? chapters.map(Number).filter(n => G.chapterName(n)) : []
  const all = [...new Set([...touched, ...named])]
  if (!all.length) return []
  const had = new Set(listItems(before || '', all).map(i => i.id))
  return listItems(after, all).filter(it => had.has(it.id))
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
    if (!allowed.includes(r.ruling)) { problems.push(`${r.id}: "${r.ruling}" isn't a ruling for a ${it.kind === 'fixed' ? 'Fixed line (true or conflict)' : it.kind === 'copy' ? 'copy of a replaced rule (rewritten or true)' : 'question (answered, open or moot)'}`); continue }
    if (it.kind === 'copy') {
      // (F246: "true" says why the old words still hold; "rewritten" gives the line as it should read now, or the line
      // has changed already: that is checked against the file, in rule())
      if (r.ruling === 'true' && !clean(r.why)) problems.push(`${r.id}: "true" needs "why": why this line still holds now that the rule changed`)
      if (r.ruling === 'rewritten' && r.text !== undefined && sameCopy(r.text, it.text)) problems.push(`${r.id}: "rewritten" with the same words as the line: give "text", the line as it should read with the new rule`)
      continue
    }
    if (r.ruling === 'answered' && !clean(r.answer)) problems.push(`${r.id}: "answered" needs "answer": what answers it`)
    if (r.ruling === 'moot' && !clean(r.why)) problems.push(`${r.id}: "moot" needs "why": why it no longer matters`)
    if (r.ruling === 'conflict' && !clean(r.other)) problems.push(`${r.id}: "conflict" needs "other": the other side, quoted word for word (and "source": where it says so)`)
  }
  return problems
}

// A question closed by its id: off the Open Questions list and out of every chapter's Open: lines, in place.
export function closeQuestion(text, id) {
  const list = G.removeFromList(text, 'Open Questions', line => questionId(splitTag(line).text) !== id)
  return editLines(list.text, l => {
    const o = l.trim().match(OPEN_RE)
    return o && questionId(splitTag(o[2]).text) === id ? null : l
  }).text
}
// The Open Questions line with this id (a conflict's question too): its words, or null.
function questionText(text, id) {
  for (const line of G.readList(text, 'Open Questions')) {
    const words = splitTag(line).text
    if (questionId(words) === id) return words
  }
  return null
}

// A Fixed line as quoted on both sides of a conflict: its words without the "(from …)" / "(my reading)" note, in quotes.
export function quoteFixed(text) {
  const t = clean(text).replace(/\s*\((?:from [^()]*|my reading)\)\s*$/i, '')
  return /^".*"$/.test(t) ? t : `"${t}"`
}
const unquote = t => clean(t).replace(/^"|"$/g, '')
const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1)
const conflictLine = (it, other, source) => `Conflict: the GDD says ${quoteFixed(it.text)}, but ${source} says "${other}". Which holds? (${G.chapterName(it.chapter)})`
// (review fix 2) one conflict per clash: the Fixed line and the other side's words
const clashSig = other => hash(idKey(unquote(other)))
const clashKey = (fixed, other) => `conflict-${fixed}-${clashSig(other)}`
const settledKey = (fixed, other) => `${fixed}|${clashSig(other)}`

// Applies rulings to the GDD text. pending = the items waiting; by = { day, step, stage }; rec = { conflicts, settled }
// (the clashes waiting for the creative and the ones they settled). Returns { text, problems, ruled: [item + ruling],
// conflicts: [the NEW clashes: { id, key, chapter, name, fixed, other, source, question, qid, options }] }.
// Any problem = nothing applied.
export function applyRulings(text, pending, rulings, by = {}, rec = {}) {
  const list = expandRulings(rulings)
  const problems = rulingProblems(pending, list)
  if (problems.length) return { text, problems, ruled: [], conflicts: [] }
  const open = rec.conflicts || {}
  const settled = new Set(rec.settled || [])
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
    let ruling = r.ruling
    let extra = {}
    if (ruling === 'answered' || ruling === 'moot') {
      doc = closeQuestion(doc, it.id)
      decisions.push(ruling === 'answered' ? `${day} · Answered: ${it.text} → ${clean(r.answer)}${source ? ` (${source})` : ''}` : `${day} · Moot: ${it.text} — ${clean(r.why)}`)
    }
    if (ruling === 'conflict') {
      const other = unquote(r.other)
      const key = clashKey(it.id, other)
      if (settled.has(settledKey(it.id, other))) {
        // (review fix 3) the creative already kept the GDD's side of this very clash: it is never raised again
        ruling = 'true'
        extra = { settled: true, why: 'the creative already kept the GDD\'s side of this clash' }
      } else if (open[key]) {
        extra = { waiting: key } // (review fix 2) already on the card: never a second question for the same clash
      } else {
        const from = source || 'new material'
        const q = conflictLine(it, other, from)
        doc = G.addToList(doc, 'Open Questions', [q]).text
        const fixed = quoteFixed(it.text)
        conflicts.push({ id: it.id, key, chapter: it.chapter, name: G.chapterName(it.chapter), fixed, other, source: from, question: q, qid: questionId(splitTag(q).text), options: [`The GDD: ${fixed}`, `${cap(from)}: "${other}"`] })
      }
    }
    counts[ruling] = (counts[ruling] || 0) + 1
    ruled.push({ ...it, ruling, ...(clean(r.answer) ? { answer: clean(r.answer) } : {}), ...(clean(r.why) ? { why: clean(r.why) } : {}), ...(clean(r.other) ? { other: unquote(r.other) } : {}), ...(source ? { by: source } : {}), ...extra, at: day, ...(by.step ? { step: by.step } : {}) })
  }
  if (decisions.length) doc = G.addToList(doc, 'Decisions', decisions).text
  if (doc !== text) {
    const what = ['answered', 'moot', 'conflict'].filter(k => counts[k]).map(k => `${counts[k]} ${k}`).join(', ')
    doc = G.addToList(doc, 'Changes', [`${day} · ${by.stage ? `${by.stage} · ` : ''}record check${by.step ? ` (${by.step})` : ''}: ${what}`]).text
  }
  return { text: doc, problems: [], ruled, conflicts }
}

// ---- .bmuz/record.json ----
// (F246: replaced = { old decision id: { by, chapters, at } }; copies = { copy id: its last ruling }, kept for good,
// never trimmed like "ruled", so a copy ruled once is not asked again)
const EMPTY = () => ({ pending: [], ruled: [], sweep: null, conflicts: {}, settled: [], replaced: {}, copies: {} })
export function readRecord(dir) {
  try {
    const j = JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8'))
    const conflicts = {}
    for (const [k, v] of Object.entries(j.conflicts && typeof j.conflicts === 'object' ? j.conflicts : {})) conflicts[k] = typeof v === 'string' ? { qid: v } : v
    const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
    // (review fix 1: a copy saved under an older id, its list number in it, is re-keyed: one item per line, never stranded)
    const pending = []
    for (const p of Array.isArray(j.pending) ? j.pending : []) {
      const item = p && p.kind === 'copy' && p.replaced && p.file && p.text ? { ...p, id: copyId(p.replaced, p.file, p.text) } : p
      if (!pending.some(x => x && item && x.id === item.id)) pending.push(item)
    }
    return { pending, ruled: Array.isArray(j.ruled) ? j.ruled : [], sweep: j.sweep || null, conflicts, settled: Array.isArray(j.settled) ? j.settled : [], replaced: obj(j.replaced), copies: obj(j.copies) }
  } catch (e) {
    return EMPTY()
  }
}
function writeRecord(dir, rec) {
  mkdirSync(dirname(join(dir, RECORD_FILE)), { recursive: true })
  writeFileSync(join(dir, RECORD_FILE), JSON.stringify({ ...rec, ruled: rec.ruled.slice(-KEEP_RULED) }, null, 2))
}
const readGddIn = dir => G.readFileIn(dir, G.GDD) || ''
// (review fix 6: the file keeps its own line endings, so a close changes that one line and nothing else)
function writeGddIn(dir, text) {
  const crlf = readGddIn(dir).includes('\r\n')
  let out = nl(text)
  if (!out.endsWith('\n')) out += '\n'
  mkdirSync(dirname(join(dir, G.GDD)), { recursive: true })
  writeFileSync(join(dir, G.GDD), crlf ? out.replace(/\n/g, '\r\n') : out)
  G.writePage(dir)
}
// (F246) the rulebook, read and written the same way (its own line endings kept)
const readRulebookIn = dir => G.readFileIn(dir, RULEBOOK_FILE) || ''
function writeRulebookIn(dir, text) {
  const crlf = readRulebookIn(dir).includes('\r\n')
  let out = nl(text)
  if (!out.endsWith('\n')) out += '\n'
  mkdirSync(dirname(join(dir, RULEBOOK_FILE)), { recursive: true })
  writeFileSync(join(dir, RULEBOOK_FILE), crlf ? out.replace(/\n/g, '\r\n') : out)
}

// Adds items to the pending list (an item already waiting stays as it is). Returns { added, pending }.
export function addPending(dir, items, source, step) {
  const rec = readRecord(dir)
  const have = new Set(rec.pending.map(p => p.id))
  const added = items.filter(i => !have.has(i.id)).map(i => ({ ...i, source: clean(source) || 'a change', ...(step ? { step } : {}) }))
  rec.pending.push(...added)
  writeRecord(dir, rec)
  return { added, pending: rec.pending }
}

// opts: { checkpoint: a step's checkpoint file (the GDD before it), before: the GDD's text before, chapters, source, step }.
// (review fix 7) a checkpoint named but missing or unreadable is a failure, never "nothing to check".
export function queue(dir, opts = {}) {
  const after = readGddIn(dir)
  let before = typeof opts.before === 'string' ? opts.before : null
  if (before === null && opts.checkpoint) {
    let saved = null
    try { saved = JSON.parse(readFileSync(join(dir, opts.checkpoint), 'utf8')) } catch (e) {
      return { ok: false, say: `the GDD as it was before this step can't be read: its checkpoint ${opts.checkpoint} is ${e && e.code === 'ENOENT' ? 'missing' : 'unreadable'}` }
    }
    if (!saved || typeof saved !== 'object') return { ok: false, say: `the checkpoint ${opts.checkpoint} isn't a list of files` }
    before = typeof saved[G.GDD] === 'string' ? saved[G.GDD] : ''
  }
  const items = itemsToCheck(before === null ? after : before, after, opts.chapters)
  // (F246: and every copy of a replaced rule not ruled yet, or back after a rewrite: whatever this write did, a correction
  // is never left half made)
  const copies = copiesDue(after, readRulebookIn(dir), readRecord(dir))
  return { ok: true, ...addPending(dir, [...items, ...copies], opts.source, opts.step) }
}

// The whole GDD, at a stage's start: every item waits, and the sweep remembers which, for its table, and its stage.
export function sweep(dir, opts = {}, now = new Date()) {
  const items = listItems(readGddIn(dir), 'all')
  const out = addPending(dir, items, opts.source || 'the stage start', opts.step)
  const rec = readRecord(dir)
  rec.sweep = { source: clean(opts.source) || 'the stage start', ...(clean(opts.stage) ? { stage: clean(opts.stage) } : {}), at: now.toISOString().slice(0, 10), ids: items.map(i => i.id) }
  writeRecord(dir, rec)
  return { ok: true, added: out.added, pending: rec.pending, count: items.length }
}

export function rule(dir, rulings, opts = {}, now = new Date()) {
  const rec = readRecord(dir)
  const by = { day: now.toISOString().slice(0, 10), ...(clean(opts.step) ? { step: clean(opts.step) } : {}), ...(clean(opts.stage) ? { stage: clean(opts.stage) } : {}) }
  const doc = readGddIn(dir)
  // (F246: the copies of a replaced rule are ruled here, against their files; the rest by applyRulings. Every ruling is
  // checked before anything is written: one bad ruling and nothing is applied)
  const list = expandRulings(rulings)
  const kindOf = new Map(rec.pending.map(p => [p.id, p]))
  const copyRulings = list.filter(r => kindOf.get(r.id) && kindOf.get(r.id).kind === 'copy')
  const others = list.filter(r => !copyRulings.includes(r))
  const problems = rulingProblems(rec.pending, list)
  const book = readRulebookIn(dir)
  let gdd = doc
  let rb = book
  const copyRuled = []
  const rewrites = {}
  // (every problem is said at once; nothing is written until there are none)
  {
    for (const r of copyRulings) {
      const it = kindOf.get(r.id)
      const where = it.file === RULEBOOK_FILE ? rb : gdd
      if (r.ruling === 'true') { copyRuled.push({ ...it, ruling: 'true', why: clean(r.why), at: by.day, ...(by.step ? { step: by.step } : {}) }); continue }
      if (!clean(r.text)) {
        // (rewritten without text: only when the line has changed already; otherwise it would count a rewrite never made)
        if (hasLine(where, it)) { problems.push(`${r.id}: "rewritten", but the line still reads the same in ${it.where}: give "text", the line as it should read now (the engine writes it in place)`); continue }
        copyRuled.push({ ...it, ruling: 'rewritten', at: by.day, ...(by.step ? { step: by.step } : {}) })
        continue
      }
      const out = rewriteCopy(where, it, r.text, by.day)
      if (out.missing) { problems.push(`${r.id}: the line isn't in ${it.where} any more (changed since it was listed): rule it "rewritten" without "text" if it now says the new rule, else "true" with why`); continue }
      if (it.file === RULEBOOK_FILE) rb = out.text
      else gdd = out.text
      rewrites[r.id] = out.line
      copyRuled.push({ ...it, ruling: 'rewritten', now: out.line, at: by.day, ...(by.step ? { step: by.step } : {}) })
    }
  }
  if (problems.length) return { ok: false, problems, say: problems.join('; '), left: rec.pending }
  const out = others.length ? applyRulings(gdd, rec.pending, others, by, rec) : { text: gdd, problems: [], ruled: [], conflicts: [] }
  if (out.problems.length) return { ok: false, problems: out.problems, say: out.problems.join('; '), left: rec.pending }
  let text = out.text
  const n = Object.keys(rewrites).length
  if (n) text = G.addToList(text, 'Changes', [`${by.day} · ${by.stage ? `${by.stage} · ` : ''}record check${by.step ? ` (${by.step})` : ''}: ${n} ${n === 1 ? 'copy' : 'copies'} of a replaced rule rewritten`]).text
  if (rb !== book) writeRulebookIn(dir, rb)
  if (text !== doc) writeGddIn(dir, text)
  else if (rb !== book) G.writePage(dir)
  for (const c of copyRuled) {
    rec.copies[c.id] = { ruling: c.ruling, at: c.at, ...(c.why ? { why: c.why } : {}), ...(c.now ? { now: c.now } : {}) }
    // (the rewrite says the new rule: it is never asked about as a copy of the old one)
    if (rewrites[c.id]) rec.copies[copyId(c.replaced, c.file, rewrites[c.id])] = { ruling: 'true', why: `the rewrite of ${c.id}`, at: c.at }
  }
  const ruledNow = [...copyRuled, ...out.ruled]
  const done = new Set(ruledNow.map(r => r.id))
  rec.pending = rec.pending.filter(p => !done.has(p.id))
  rec.ruled.push(...ruledNow)
  for (const c of out.conflicts) rec.conflicts[c.key] = { qid: c.qid, id: c.id, chapter: c.chapter, fixed: c.fixed, text: (pendingText(out.ruled, c.id)), other: c.other, source: c.source, options: c.options }
  writeRecord(dir, rec)
  return { ok: true, ruled: ruledNow.length, left: rec.pending, conflicts: out.conflicts }
}
const pendingText = (ruled, id) => (ruled.find(r => r.id === id) || {}).text || ''

// (review fix 5) An auto run asked RECORD_ASKS times with items still waiting: they are taken off the list as "unruled"
// (the GDD stays as it is: nothing is closed, nothing counts as true) and listed for the creative. Never Claude's ruling.
export function unrule(dir, opts = {}, now = new Date()) {
  const rec = readRecord(dir)
  const day = now.toISOString().slice(0, 10)
  const items = rec.pending
  rec.ruled.push(...items.map(it => ({ ...it, ruling: 'unruled', why: 'an auto run carried on without a ruling: it waits for you', at: day, ...(clean(opts.step) ? { step: clean(opts.step) } : {}) })))
  rec.pending = []
  writeRecord(dir, rec)
  return { ok: true, unruled: items }
}

// A question closed by the record from elsewhere (a decision naming its id): ruled, and off the waiting list.
export function noteAnswered(dir, item, answer, by = 'you said', now = new Date()) {
  const rec = readRecord(dir)
  rec.pending = rec.pending.filter(p => p.id !== item.id)
  rec.ruled.push({ ...item, ruling: 'answered', answer: clean(answer), by, at: now.toISOString().slice(0, 10) })
  writeRecord(dir, rec)
}

// Which side an answer picks: 'gdd', 'material', or null (their own words). Only a pick of a side counts as one: the
// option's words or its label ("the GDD", "the V4 art"), case and punctuation aside.
export function sideOf(c, answer) {
  const a = idKey(answer)
  if (!a) return null
  const [g, m] = Array.isArray(c.options) && c.options.length === 2 ? c.options : [`The GDD: ${c.fixed}`, `${cap(c.source)}: "${c.other}"`]
  const label = o => idKey(String(o).split(':')[0])
  const gdd = new Set([idKey(g), label(g), 'gdd', 'the gdd holds', 'gdd holds'])
  const mat = new Set([idKey(m), label(m), idKey(c.other), `${label(m)} holds`])
  if (gdd.has(a)) return 'gdd'
  if (mat.has(a)) return 'material'
  return null
}

// The creative answered a conflict on the card ("3 the GDD"), review fix 3:
//   the material's side → the Fixed line is struck where it stands ("Cut: ~~old~~ (you said: "…")") and the new rule
//   written under it ("Fixed: <new> (you said: "…")");
//   the GDD's side → the line stays, and this clash (the line + the other side's words) is settled: never raised again;
//   their own words → a Decisions line, the line stays, the clash settled.
// The conflict's Open Question is closed by id, and the answer is ruled (review fix 9).
export function answerConflict(dir, key, answer, now = new Date()) {
  const rec = readRecord(dir)
  const c = rec.conflicts[clean(key)]
  if (!c) return { ok: false, say: `"${key}" isn't a conflict waiting for an answer` }
  const said = clean(answer)
  if (!said) return { ok: false, say: 'no answer given' }
  const doc = readGddIn(dir)
  const day = now.toISOString().slice(0, 10)
  const words = questionText(doc, c.qid)
  const side = c.id ? sideOf(c, said) : null
  let text = closeQuestion(doc, c.qid)
  if (side === 'material') {
    text = editLines(text, (l, n) => {
      const f = l.trim().match(FIXED_RE)
      if (n !== c.chapter || !f || fixedId(n, f[2]) !== c.id) return l
      const pre = l.match(/^\s*(?:[-*]\s+)?/)[0]
      return [`${pre}Cut: ~~${clean(f[2])}~~ (you said: "${said}")`, `${pre}Fixed: ${c.other} (you said: "${said}")`]
    }).text
  } else if (c.id && c.other) {
    const k = settledKey(c.id, c.other)
    if (!rec.settled.includes(k)) rec.settled.push(k)
  }
  const q = words || `Conflict over ${c.fixed || key}`
  const answerWords = side === 'material' ? `${c.source}: "${c.other}"` : side === 'gdd' ? `the GDD holds: ${c.fixed}` : said
  text = G.addToList(text, 'Decisions', [`${day} · Answered: ${q} → ${answerWords} (you said${side ? `: "${said}"` : ''})`]).text
  text = G.addToList(text, 'Changes', [`${day} · record check: a conflict answered on the card${side === 'material' ? ' (the rule changed)' : ''}`]).text
  writeGddIn(dir, text)
  delete rec.conflicts[clean(key)]
  rec.pending = rec.pending.filter(p => p.id !== c.qid)
  rec.ruled.push({ id: c.qid, kind: 'question', chapter: c.chapter ?? null, name: c.chapter ? G.chapterName(c.chapter) : null, text: q, ruling: 'answered', answer: answerWords, by: 'you said', at: day })
  writeRecord(dir, rec)
  return { ok: true, closed: !!words, side: side || 'own words' }
}

// ---- The stage start's table: item · chapter · ruling · why ----
// (review fix 12: a "|" inside a cell is written "\|", which the page's table reader keeps in its cell, as GitHub does)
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
// (review fix 10) the conflicts still waiting for the creative's answer close the table, as "waiting for you".
export function tableMd(rec) {
  const sw = rec.sweep
  if (!sw) return { none: true, missing: [] }
  const last = new Map()
  for (const r of rec.ruled) last.set(r.id, r)
  const missing = sw.ids.filter(id => !last.has(id))
  if (missing.length) return { missing }
  const rows = sw.ids.map(id => last.get(id))
  const waiting = Object.values(rec.conflicts || {}).filter(c => c && c.qid && c.fixed).map(c => ({ text: `Conflict: the GDD says ${c.fixed}, but ${c.source} says "${c.other}". Which holds?`, chapter: c.chapter, ruling: 'waiting for you', why: 'a numbered question on the card' }))
  const qs = rows.filter(r => r.kind === 'question')
  const conflicts = rows.filter(r => r.kind === 'fixed' && r.ruling === 'conflict')
  const unruled = rows.filter(r => r.kind === 'fixed' && r.ruling === 'unruled')
  const trueCount = rows.filter(r => r.kind === 'fixed' && r.ruling === 'true').length
  const count = k => rows.filter(r => r.ruling === k).length
  const title = `# The record check — ${sw.source}, ${sw.at}`
  const summary = `${rows.length} items: ${count('answered')} answered · ${count('open')} still open · ${count('moot')} moot · ${count('conflict')} conflicts · ${trueCount} Fixed lines still true${count('unruled') ? ` · ${count('unruled')} not checked (waiting for you)` : ''}.`
  const chat = [title, '', summary, '', ...HEAD, ...qs.map(row), ...conflicts.map(row), ...unruled.map(row), ...waiting.map(row), '', `${trueCount} Fixed lines still true — each one is listed on the project page (Record check).`].join('\n') + '\n'
  const all = [title, '', summary, '', ...HEAD, ...rows.map(row), ...waiting.map(row)].join('\n') + '\n'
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

// ---- F246: a correction reaches every copy ----
// A decision that replaces an earlier one ("replaces": the old Decision's id, or its words matched to exactly one) marks
// the old line replaced where it stands, never deleted:
//   - ~~<the old line>~~ · Replaced by: "<the new decision>" (<day>, d-xxxxxx)
// Decisions have ids like the other items: fingerprints of the line's words (d-xxxxxx), the same once it is marked.
const REPLACED_RE = /^~~(.+)~~ · Replaced by: (.*)$/
const baseDecision = line => { const m = clean(line).match(REPLACED_RE); return m ? clean(m[1]) : clean(line) }
export const decisionId = line => `d-${hash(idKey(baseDecision(line)))}`
// The Decisions list: [{ id, text (the line as written, without its mark), replaced, by (the new decision's id) }].
export function listDecisions(text) {
  return G.readList(text, 'Decisions').map(line => {
    const m = clean(line).match(REPLACED_RE)
    const by = m ? (m[2].match(/\b(d-[0-9a-f]{6})\)\s*$/) || [])[1] || null : null
    return { id: decisionId(line), text: baseDecision(line), replaced: !!m, by }
  })
}
// A rule's key words: what tells it apart, for finding the same rule said elsewhere in other words (lower case, words of
// 3+ letters, the commonest words left out, a plural or -ed/-ing ending set aside; the date and "(you said: …)" aside).
const STOP = new Set(('the and for with from are its it\'s this that these those you your yours they their them not nor but then than does did done '
  + 'has have had was were will would can could may might must shall should also any all each every one two three into onto out over under '
  + 'again more most some such own same just too very there here when where which who whom what why how about after before because while '
  + 'said says say note earlier rule rules decision').split(' '))
// ("trading" / "trade" / "traded" → "trad", "flipped" / "flips" → "flip", "wins" → "win": a word and its forms meet)
function stem(w) {
  let s = w
  if (s.length > 4) s = s.replace(/(?:ing|ed)$/, '')
  if (s.length > 3) s = s.replace(/(?:es|s)$/, '')
  if (s.length > 3) s = s.replace(/e$/, '')
  return s.replace(/([b-df-hj-np-tv-z])\1$/, '$1')
}
export function keyWords(t) {
  const words = clean(t).replace(/\s*\(you said:[\s\S]*$/i, '').replace(/^\d{4}-\d{2}-\d{2}\s*·\s*/, '').toLowerCase().replace(/[’‘]/g, "'")
    .replace(/'s\b/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w))
  return [...new Set(words.map(stem))]
}
const shortLine = (t, n = 140) => { const s = clean(t); return s.length > n ? `${s.slice(0, n - 1)}…` : s }
// The Decision "replaces" names: an id (d-xxxxxx), or words whose key words are all in exactly one Decision still in
// force. Returns { decision } or { error } (none, several: each named with its id, so the call can be made by id).
export function matchDecision(text, replaces) {
  const want = clean(replaces)
  const all = listDecisions(text)
  if (/^d-[0-9a-f]{6}$/.test(want)) {
    const d = all.find(x => x.id === want)
    if (!d) return { error: `${want} isn't a Decision in the GDD (the ids are fingerprints of their words: node record.mjs decisions lists them)` }
    if (d.replaced) return { error: `${want} is already replaced${d.by ? ` by ${d.by}` : ''}: name the decision in force now` }
    // (review fix 3: a Decision struck another way, "~~…~~ · Rewritten: …" or "Cut: ~~…~~", isn't in force either)
    if (struck(d.text)) return { error: `${want} is struck (rewritten or cut): it isn't in force; name the decision in force now` }
    return { decision: d }
  }
  const kw = keyWords(want)
  if (!kw.length) return { error: `"${want}" has no words to match a Decision by: give its id (d-xxxxxx) or its own words` }
  const hits = all.filter(d => !d.replaced && !struck(d.text) && kw.every(w => keyWords(d.text).includes(w)))
  if (hits.length === 1) return { decision: hits[0] }
  if (!hits.length) return { error: `no Decision in force has the words "${want}": give its id (d-xxxxxx) or its own words` }
  return { error: `"${want}" is in several Decisions: ${hits.map(d => `${d.id} "${shortLine(d.text, 100)}"`).join('; ')}. Give the id of the one it replaces` }
}
// Marks the Decision with this id replaced, in place. rep = { what: the new decision's words, day, id: its id }.
export function markReplaced(text, id, rep = {}) {
  const lines = nl(text).split('\n')
  const at = lines.findIndex(l => l.trim() === '## Decisions')
  if (at < 0) return text
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const m = lines[i].match(/^(\s*-\s+)(.*)$/)
    if (!m || decisionId(m[2]) !== id || REPLACED_RE.test(clean(m[2]))) continue
    lines[i] = `${m[1]}~~${clean(m[2])}~~ · Replaced by: "${clean(rep.what)}" (${rep.day || ''}${rep.id ? `, ${rep.id}` : ''})`
    break
  }
  return lines.join('\n')
}
// The record keeps each replacement and the chapters the new decision was tagged to (they widen the search for copies).
export function noteReplaced(dir, oldId, rep = {}) {
  const rec = readRecord(dir)
  rec.replaced[oldId] = { by: rep.by, chapters: (rep.chapters || []).map(Number).filter(n => G.chapterName(n)), at: rep.day }
  writeRecord(dir, rec)
}
// A decision that says it corrects an earlier one ("Correction: …", "Replaces the earlier note …") must name it.
export const soundsLikeCorrection = t => /^\s*correction\b|\b(?:replaces|supersedes|corrects|overrides)\s+(?:the|an|my|our|your)\s+(?:earlier|old|older|previous|first)\b/i.test(String(t || ''))

// Every copy of a replaced rule: the lines that say the old Decision again, maybe in other words (Sirius Smugglers
// 2026-12-07: the Flow's "C.2 … This is the only way to win by Contract", chapter 4's loop line). Searched: every GDD
// chapter, the Decisions in force, and RULEBOOK.md (its sections and the Flow; not the Development Log, which is
// history). A line is a candidate when it shares at least a quarter of the old rule's key words (3 at least), one fewer
// in the chapters the correction was tagged to (chapter 8 = the rulebook). Erring on listing: Claude rules each one.
// Ids: c-xxxxxx, a fingerprint of the replaced Decision, the file and the line's words (so a line rewritten is a new
// line, and the old words coming back are the same copy again). Its list mark ("- ", "5. ") is left out: a Flow step
// renumbered is the same copy (review fix 1).
const LIST_MARK = /^\s*(?:[-*]\s+|\d+[.)]\s+)/
const copyBody = t => clean(t).replace(LIST_MARK, '')
export const copyId = (replaced, file, text) => `c-${hash(`${replaced}|${file}|${idKey(copyBody(text))}`)}`
// (two lines are the same copy when their words are, list mark, case and punctuation aside: as their ids say)
const sameCopy = (a, b) => idKey(copyBody(a)) === idKey(copyBody(b))
const struck = l => /~~/.test(l) || /^(?:[-*]\s+)?(?:\*\*)?Cut:/.test(l)
// The lines a copy can be: [{ file, where, chapter, decision?, text }].
export function copySources(gdd, rulebook) {
  const out = []
  const lines = nl(gdd).split('\n')
  for (const [n, idx] of Object.entries(sectionLines(lines))) {
    for (const i of idx) {
      const l = clean(lines[i])
      if (!l || /^#/.test(l) || struck(l)) continue
      out.push({ file: G.GDD, where: `GDD ch ${n} · ${G.chapterName(Number(n))}`, chapter: Number(n), text: l })
    }
  }
  for (const d of listDecisions(gdd)) if (!d.replaced && !struck(d.text)) out.push({ file: G.GDD, where: 'GDD Decisions', chapter: null, decision: d.id, text: d.text })
  for (const l of rulebookLines(rulebook)) out.push({ file: RULEBOOK_FILE, where: l.where, chapter: 8, rulebook: true, text: l.text })
  return out
}
// The rulebook lines a copy can be: under a "##" section (not the title and its words above the first), not in the
// Development Log (history), not BMUZ's marks, a heading or a struck line. [{ i: the line's index, where, text }].
// (review fix 5: one scan, used to list the copies, to rewrite one and to check it is still there, so all three agree)
function rulebookLines(rulebook) {
  const out = []
  let sec = null
  let sub = null
  const lines = nl(rulebook || '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const h2 = lines[i].match(/^##\s+(.+)$/)
    if (h2) { sec = clean(h2[1]); sub = null; continue }
    const h3 = lines[i].match(/^###\s+(.+)$/)
    if (h3) { sub = clean(h3[1]); continue }
    const l = clean(lines[i])
    if (!sec || sec === 'Development Log' || !l || /^<!-- \/?bmuz /.test(l) || /^#/.test(l) || struck(l)) continue
    out.push({ i, where: `RULEBOOK · ${sub || sec}`, text: l })
  }
  return out
}
// The replacements on record: [{ id (the old Decision), text (its words), by, now (the new decision's words), chapters }].
export function replacements(gdd, rec = {}) {
  const ds = listDecisions(gdd)
  const noted = rec.replaced || {}
  // (review fix 3: a line struck before it was marked replaced wasn't a rule in force: it has no copies to find)
  return ds.filter(d => d.replaced && !struck(d.text)).map(d => {
    const now = ds.find(x => x.id === d.by)
    return { id: d.id, text: d.text, by: d.by, now: now ? now.text : '', chapters: Array.isArray(noted[d.id] && noted[d.id].chapters) ? noted[d.id].chapters : [] }
  })
}
export function copiesOf(rep, sources) {
  const kw = keyWords(rep.text)
  if (!kw.length) return []
  const need = Math.max(3, Math.ceil(kw.length / 4))
  const seen = new Set()
  const out = []
  for (const s of sources) {
    if (s.decision && (s.decision === rep.id || s.decision === rep.by)) continue
    const have = new Set(keyWords(s.text))
    const shared = kw.filter(w => have.has(w)).length
    if (shared < (rep.chapters.includes(s.chapter) ? Math.max(3, need - 1) : need)) continue
    const id = copyId(rep.id, s.file, s.text)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, kind: 'copy', replaced: rep.id, file: s.file, where: s.where, chapter: s.chapter, ...(s.decision ? { decision: s.decision } : {}), text: s.text, rule: rep.text, now: rep.now })
  }
  return out
}
// Every copy of every replaced rule found in the record now.
export function copyItems(gdd, rulebook, rec = {}) {
  const sources = copySources(gdd, rulebook)
  return replacements(gdd, rec).flatMap(rep => copiesOf(rep, sources))
}
// The copies still to rule: never ruled, or ruled "rewritten" while the line still reads the same (again: true).
// only = a file: only the copies in it (rules-done: the rulebook).
export function copiesDue(gdd, rulebook, rec = {}, only = null) {
  const ruled = rec.copies || {}
  return copyItems(gdd, rulebook, rec)
    .filter(c => !only || c.file === only)
    .filter(c => !ruled[c.id] || ruled[c.id].ruling === 'rewritten')
    .map(c => (ruled[c.id] ? { ...c, again: true } : c))
}

// A copy rewritten in place. Returns { text, line } (line = the line as written now) or { text, missing: true }.
function rewriteCopy(text, it, words, day) {
  const body = copyBody(words)
  if (it.file === RULEBOOK_FILE) {
    const hit = rulebookLines(text).find(l => sameCopy(l.text, it.text))
    if (!hit) return { text, missing: true }
    const lines = nl(text).split('\n')
    const i = hit.i
    const pre = lines[i].match(LIST_MARK)
    lines[i] = `${pre ? pre[0] : lines[i].match(/^\s*/)[0]}${body}`
    // (the part stays BMUZ's when it was: its mark follows the new text, so a later write replaces it cleanly)
    return { text: M.refreshMarks(nl(text), lines.join('\n')), line: clean(lines[i]) }
  }
  if (it.decision) {
    const lines = nl(text).split('\n')
    const at = lines.findIndex(l => l.trim() === '## Decisions')
    for (let i = at + 1; at >= 0 && i < lines.length && !/^##\s/.test(lines[i]); i++) {
      const m = lines[i].match(/^(\s*-\s+)(.*)$/)
      if (!m || !sameCopy(m[2], it.text)) continue
      // (a Decision is the record of what was said: struck where it stands, the rewrite beside it, never deleted)
      lines[i] = `${m[1]}~~${clean(m[2])}~~ · Rewritten: ${body} (${day})`
      return { text: lines.join('\n'), line: clean(lines[i].slice(m[1].length)) }
    }
    return { text, missing: true }
  }
  let line = null
  const out = editLines(text, (l, n) => {
    if (line !== null || n !== it.chapter || struck(clean(l)) || !sameCopy(l, it.text)) return l
    const pre = l.match(LIST_MARK)
    line = `${pre ? pre[0] : l.match(/^\s*/)[0]}${body}`
    return line
  })
  return line === null ? { text, missing: true } : { text: out.text, line: clean(line) }
}
// Is the copy still where it was listed? Looked for only where it can be (review fix 5): the Decisions in force, the
// rulebook's own lines, or its GDD chapter's lines.
function hasLine(text, it) {
  if (it.decision) return listDecisions(text).some(d => !d.replaced && sameCopy(d.text, it.text))
  if (it.file === RULEBOOK_FILE) return rulebookLines(text).some(l => sameCopy(l.text, it.text))
  const lines = nl(text).split('\n')
  return (sectionLines(lines)[it.chapter] || []).some(i => !struck(clean(lines[i])) && sameCopy(lines[i], it.text))
}

// ---- The command line ----
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  const [cmd, a] = process.argv.slice(2)
  const dir = process.cwd()
  const say = o => { console.log(JSON.stringify(o)); process.exit(o.ok ? 0 : 1) }
  let j = {}
  try { j = JSON.parse(a || '{}') } catch (e) { j = null }
  // (no GDD yet: nothing to check — every command works on an empty record)
  if (cmd === 'list') say({ ok: true, items: listItems(readGddIn(dir), !a || a === 'all' ? 'all' : a.split(',').map(Number)) })
  else if (cmd === 'table') say(writeTable(dir))
  else if (cmd === 'decisions') say({ ok: true, decisions: listDecisions(readGddIn(dir)) })
  else if (!j || typeof j !== 'object') say({ ok: false, say: 'the argument must be a JSON object' })
  else if (cmd === 'queue') say(queue(dir, j))
  else if (cmd === 'sweep') say(sweep(dir, j))
  else if (cmd === 'rule') say(rule(dir, j.rulings, j))
  else if (cmd === 'answer') say(answerConflict(dir, j.key, j.answer))
  else if (cmd === 'unruled') say(unrule(dir, j))
  else say({ ok: false, say: 'use: node record.mjs queue|rule|answer|sweep|unruled <json> · table · list [all|8,9]' })
}
