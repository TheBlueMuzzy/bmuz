// Design on the script (F227 task 4; framework .planning/research/bmuz-vision/bmuz-design-doc.html, Stage 3).
//   node design.mjs order-check <json>   (F241) the order of work: every part once, a part after the ones it needs,
//                                        each with why, every Define risk (GDD chapter 7) settled by some part, and the
//                                        core loop played first (F241 core first)
//   node design.mjs order-save           (F241) .planning/design/ORDER.md from the order step's result (and changes)
//   node design.mjs sketch-plan-check [core|variation] <json>
//                                        (F241) each page sketch has its kind (core/feel) and rules; core (Design's
//                                        opening list): the ONE core-loop page and numbers only; variation (after the
//                                        order): feel sketches, only once the core loop is kept, never its id
//   node design.mjs sketch-due [<play step>]
//                                        (F241) this round's builds: the core loop and numbers first (sketch-play), the
//                                        variation sketches in their round (variation-play), a missed sketch rebuilt the
//                                        way agreed; each brief carries what to read first and the GDD's Platform & Play
//   node design.mjs sketch-prep [sketches|variations]
//                                        3.1: each sketch on the plan gets its page, a copy of the /sketch starter
//                                        (.planning/research/sketches/S01-<name>.html) with its title and question;
//                                        a numbers question gets a simulation file instead; the list in sketches.json
//   node design.mjs sketches-check       the sketch flow really built them (each page changed from the starter and
//                                        still has "Copy values for Claude"; each simulation file there)
//   node design.mjs send-kit <page>      (F241) a sketch page made before F241 gets the "➤ Send to Claude" kit
//   node design.mjs sketch-keep <id> note|values <text>
//                                        (F241) a note or the values, kept with the sketch in sketches.json
//   node design.mjs sims                 runs each simulation (node, 60 s at most) and keeps what it printed
//   node design.mjs gdd <step> <level> [<n>=<level> …]
//                                        a step's result into the GDD, a chapter at its own level where named
//                                        (Screens & Menus: 13 worked out, 14 Teaching only loose)
//   node design.mjs tdd-start            3.6 "this also starts the TDD": .planning/TDD.md from the template's shape,
//                                        platforms and Players & Opponents filled from the GDD
//   node design.mjs plan-write           3.9: the TDD and the roadmap written from the plan step's result, and the
//                                        "Here's how it'll be built" + roadmap messages composed from the script
//   node design.mjs review-show          3.10: the Blueprint Review message, with the first sprint's three features
//   node design.mjs approved             after "Approve": logged in the GDD's Decisions and Changes
//   (run in the project folder)
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as E from '../hooks/engine.js'
import * as G from './gdd.mjs'
import * as M from './marks.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const loadScript = () => E.parseScript(readFileSync(join(here, '..', 'script.md'), 'utf8'))
export const SKETCHES = '.planning/research/sketches'
export const MANIFEST = `${SKETCHES}/sketches.json`
export const STARTER = join(homedir(), '.claude', 'config', 'bmuz', 'templates', 'sketch', 'sketch-starter.html')
export const TDD = '.planning/TDD.md'
export const ROADMAP = '.planning/ROADMAP.md'
export const PLAN_MD = '.planning/research/design-plan.md'
export const REVIEW_MD = '.planning/research/design-review.md'
const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const listOf = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v])
const slug = s => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sketch'
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const fp = t => createHash('sha1').update(String(t)).digest('hex').slice(0, 12)
const day = (now = new Date()) => now.toISOString().slice(0, 10)
const readState = dir => { try { return JSON.parse(G.readFileIn(dir, '.bmuz/state.json') || 'null') } catch (e) { return null } }
const resultOf = (state, id) => (state && state.resultsBy && state.resultsBy[id]) || {}
const write = (dir, rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text) }
const readJson = (dir, rel) => { try { return JSON.parse(G.readFileIn(dir, rel) || 'null') } catch (e) { return null } }

// ---- 3.1 Sketches ----
// A plan item: { id: "S01", name, question, test, numbers: true|false, knobs: [names], kind: "core" | "feel",
// rules: [the GDD's rules for its moment] } (F241: kind and rules for a page sketch).
// append (F241 core first, 2026-12-06): the variation round's list joins the core loop's in sketches.json (the core page
// and its notes kept); a new sketch whose id is taken gets the next free S number.
export function sketchPrep(dir, plan, starter = STARTER, { append = false } = {}) {
  const items = listOf(plan).filter(x => x && clean(x.name))
  const was = append ? readJson(dir, MANIFEST) : null
  const kept = was && Array.isArray(was.sketches) ? was.sketches.filter(s => s && !s.variation) : [] // (a variation list made again replaces the last one)
  const sketches = []
  const taken = new Set(kept.map(s => s.id))
  const nextFree = () => {
    let n = Math.max(0, ...[...taken].map(id => Number(String(id).slice(1)) || 0)) + 1
    while (taken.has(`S${String(n).padStart(2, '0')}`)) n += 1
    return `S${String(n).padStart(2, '0')}`
  }
  for (const [i, x] of items.entries()) {
    let id = /^S\d{2,}$/.test(clean(x.id)) ? clean(x.id) : append ? '' : `S${String(i + 1).padStart(2, '0')}`
    if (append && (!id || taken.has(id))) id = nextFree()
    taken.add(id)
    const base = `${id}-${slug(x.name)}`
    const numbers = x.numbers === true || /^(yes|true)$/i.test(clean(x.numbers))
    const s = { id, name: clean(x.name), question: clean(x.question), test: clean(x.test), knobs: listOf(x.knobs).map(clean).filter(Boolean), numbers }
    if (!numbers && KINDS.includes(clean(x.kind).toLowerCase())) s.kind = clean(x.kind).toLowerCase()
    if (!numbers) s.rules = listOf(x.rules).map(clean).filter(Boolean)
    if (numbers) {
      s.sim = `${SKETCHES}/${base}.sim.mjs`
      if (!existsSync(join(dir, s.sim))) write(dir, s.sim, `// ${id} ${s.name}: a numbers question, answered by simulation instead of a sketch (F227).\n// Question: ${s.question}\n// The sketch flow writes the simulation here. It prints ONE line of JSON last: {"how": "10,000 simulated games", "found": "…"}\nconsole.log(JSON.stringify({ how: 'nothing yet', found: 'the simulation is not written yet' }))\n`)
      s.starterPrint = fp(G.readFileIn(dir, s.sim))
    } else {
      if (!existsSync(starter)) throw new Error(`the /sketch starter isn't on this machine (${starter}); sync ~/.claude first`)
      s.file = `${SKETCHES}/${base}.html`
      s.link = pathToFileURL(resolve(dir, s.file)).href
      if (!existsSync(join(dir, s.file))) {
        const page = readFileSync(starter, 'utf8')
          .replace(/<title>[^<]*<\/title>/, `<title>${esc(id)}: ${esc(s.name)}</title>`)
          .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(s.question || s.name)}">`)
        write(dir, s.file, addSendKit(page, s.file))
      }
      s.starterPrint = fp(G.readFileIn(dir, s.file))
    }
    if (append) s.variation = true
    sketches.push(s)
  }
  const out = was ? { ...was, round: (Number(was.round) || 1) + 1, made: day(), sketches: [...kept, ...sketches] } : { round: 1, made: day(), sketches }
  write(dir, MANIFEST, JSON.stringify(out, null, 2) + '\n')
  G.writePage(dir)
  return out
}

// F241: "➤ Send to Claude" beside "Copy values for Claude" (plugin/templates/sketch-send.html), put in before </body>.
// fileRel: the page's path from the project folder, so the kit finds .bmuz/send.js from where the page is. Once only.
export const SEND_MARK = '<!-- bmuz send (F241)'
export const SEND_KIT = join(here, '..', 'templates', 'sketch-send.html')
export function addSendKit(html, fileRel) {
  if (String(html).includes(SEND_MARK)) return html
  const up = posix.relative(posix.dirname(String(fileRel).split(String.fromCharCode(92)).join('/')), '.bmuz/send.js')
  const kit = readFileSync(SEND_KIT, 'utf8').replace('{{SEND_JS}}', up)
  const at = String(html).lastIndexOf('</body>')
  return at < 0 ? `${html}${kit}` : `${html.slice(0, at)}${kit}${html.slice(at)}`
}

// F241: what the creative said about a sketch while it waited (a note), and the values they sent, kept with it.
export function sketchKeep(dir, id, what, text) {
  const m = readJson(dir, MANIFEST)
  const s = m && (m.sketches || []).find(x => x.id === id)
  if (!s) throw new Error(`there is no sketch ${id} in ${MANIFEST}`)
  if (what === 'note') s.notes = [...(Array.isArray(s.notes) ? s.notes : []), clean(text).slice(0, 2000)]
  else if (what === 'values') s.values = JSON.parse(text)
  else throw new Error('keep a "note" or "values"')
  write(dir, MANIFEST, JSON.stringify(m, null, 2) + '\n')
  return s
}

export function sketchesCheck(dir) {
  const m = readJson(dir, MANIFEST)
  if (!m) return [`there is no ${MANIFEST}`]
  const problems = []
  for (const s of m.sketches || []) {
    // (F241: a feel sketch waiting for the core loop isn't built yet, and isn't due)
    if (s.status === 'later') continue
    const path = s.numbers ? s.sim : s.file
    const text = G.readFileIn(dir, path)
    if (!text) { problems.push(`${s.id} ${s.name}: ${path} is missing`); continue }
    if (fp(text) === s.starterPrint) problems.push(`${s.id} ${s.name}: ${path} ${s.rework ? "isn't rebuilt yet (it is the version that missed)" : 'is still the starter (nothing built yet)'}`)
    if (!s.numbers && !text.includes('Copy values for Claude')) problems.push(`${s.id} ${s.name}: the "Copy values for Claude" button is gone`)
    if (!s.numbers && !text.includes(SEND_MARK)) problems.push(`${s.id} ${s.name}: the "➤ Send to Claude" button is gone`)
    if (!s.numbers && /<title>S1: Sketch name<\/title>/.test(text)) problems.push(`${s.id} ${s.name}: the title is still the starter's`)
  }
  return problems
}

// ---- F241 tasks 8, 9: the order of Design's work ----
// The plan step's order: [{ part, why, risks: [numbers of the risks in the GDD's chapter 7 this part settles] }].
export const ORDER_MD = '.planning/design/ORDER.md'
export const PIPELINE = () => JSON.parse(readFileSync(join(here, '..', 'pipelines', 'design.json'), 'utf8'))
// Define's risks: chapter 7's lines, numbered from 1 as the card shows them.
export function risksOf(gddText) {
  return chapterOf(gddText, 7).split('\n').map(l => l.trim()).filter(l => /^[-*·]\s+/.test(l)).map(l => clean(l.replace(/^[-*·]\s+/, '')))
}
// Each part's name, as the welcome and the script call it (the title of its first numbered step).
export function partTitles(p) {
  const o = p.steps.find(s => Array.isArray(s.orders))
  return Object.fromEntries((o ? o.orders : []).map(part => [part, (p.steps.find(s => s.part === part && s.title) || {}).title || part]))
}
const numbersOf = v => listOf(v).map(x => Number(String(x).replace(/^\D+/, ''))).filter(n => Number.isInteger(n) && n > 0)
export function orderCheck(dir, p, order) {
  const out = E.orderProblems(p, order)
  if (out.length) return out
  const items = listOf(order)
  if (items.some(x => !x || typeof x !== 'object' || !clean(x.why))) out.push('each part needs its "why": one plain line, from this game, saying why it comes where it does')
  const risks = risksOf(G.readFileIn(dir, G.GDD) || '')
  const covered = new Set(items.flatMap(x => numbersOf(x && x.risks)))
  risks.forEach((r, i) => { if (!covered.has(i + 1)) out.push(`risk ${i + 1} ("${r}") isn't settled by any part: name it in the "risks" of the part that settles it`) })
  for (const n of covered) if (n > risks.length) out.push(`there is no risk ${n} (the GDD's Risks & Unknowns has ${risks.length})`)
  // (F241 core first, Muzzy 2026-12-06: the order comes from what playing the core loop showed, never before it)
  if (!corePlayed(dir)) out.push("the core loop hasn't been played yet: Design opens with it (The Core Loop), and the order of the rest comes from what playing it showed")
  return out
}

// ---- F241 core first (Muzzy 2026-12-06): what the core-loop round left ----
// Its sketch-play answers, the last round's merged with the ones kept across "again".
const CORE_PLAY = 'sketch-play'
function answersOf(state, playId) {
  const all = [...listOf(((state && state.againKept) || {})[playId] && state.againKept[playId].answers), ...listOf(resultOf(state, playId).answers)]
  return all.filter(a => a && typeof a === 'object' && clean(a.id))
}
// The core-loop page's ids (sketches.json, kind "core").
const coreIds = dir => new Set(listOf((readJson(dir, MANIFEST) || {}).sketches).filter(s => s && s.kind === 'core').map(s => s.id))
// Played: the creative answered the core-loop page (kept it, or said it missed and moved on: their call). A list made
// before core first has no core page (its sketches have no kind: they count as feel): its finished sketch round is
// taken as the core round (main's ruling, 2026-12-06: old states carry on, they never go back into it).
export function corePlayed(dir, state = readState(dir)) {
  const ids = coreIds(dir)
  if (!ids.size) return !!(state && listOf(state.finished).includes(CORE_PLAY))
  return answersOf(state, CORE_PLAY).some(a => ids.has(a.id) && clean(a.answer))
}
// sketch-play's done-check (review 2): the core-loop page has its answer before the step ends — "yes" (kept), "partly",
// or "no" (it missed and the creative chose to move on); a rework goes back with "again". answers = the step's hand-back
// (merged with the rounds before). Empty = fine.
export function coreCheck(dir, answers) {
  const m = readJson(dir, MANIFEST)
  const cores = listOf(m && m.sketches).filter(s => s && s.kind === 'core')
  const all = listOf(answers).filter(a => a && typeof a === 'object')
  const out = []
  for (const s of cores) {
    const a = all.filter(x => clean(x.id) === s.id).pop()
    const said = clean(a && a.answer).toLowerCase()
    if (!said) out.push(`${s.id} ${s.name} (the core loop) hasn't been answered: hand back its answer in "answers" — "yes" (kept), "partly", or "no" (it missed and the creative chose to move on); the order of work is set from it`)
    else if (/^rework\b/.test(said)) out.push(`${s.id} ${s.name} (the core loop) is to be reworked: hand back "again": true with its "how", so it is rebuilt and played again`)
    else if (!/^(yes|partly|no)\b/.test(said)) out.push(`${s.id} ${s.name} (the core loop): its answer is "yes", "partly" or "no", not "${said}"`)
  }
  return out
}
// Kept: "yes" on the core-loop page (or sketches.json says so).
export function coreKeptIn(dir, state = readState(dir)) {
  const m = readJson(dir, MANIFEST)
  if (m && m.coreKept) return true
  const ids = coreIds(dir)
  return answersOf(state, CORE_PLAY).some(a => ids.has(a.id) && /^yes\b/i.test(clean(a.answer)))
}
// The order, saved for the creative and for every later step to read (each reason, where each risk is settled).
export function orderText(dir, p, order, changes = []) {
  const titles = partTitles(p)
  const items = listOf(order).map(x => (x && typeof x === 'object' ? x : { part: x }))
  const risks = risksOf(G.readFileIn(dir, G.GDD) || '')
  const lines = ['# The Order of Work', '', 'The core loop was played first; from what that showed, Design takes the rest of its parts in this order for this game, the riskiest first (F241). The engine keeps the hard rules (a part that needs another comes after it), not the order: say so any time to change it.', '']
  items.forEach((x, i) => lines.push(`${i + 1}. **${titles[x.part] || x.part}**: ${clean(x.why) || '(no reason given)'}`))
  lines.push(`${items.length + 1}. **The Build Plan**, then the **Blueprint Review**: always last.`, '', "## Define's risks, and where each gets settled")
  risks.forEach((r, i) => {
    const where = items.filter(x => numbersOf(x.risks).includes(i + 1)).map(x => titles[x.part] || x.part)
    lines.push(`- ${r} → ${where.join(', ') || 'not settled yet'}`)
  })
  if (!risks.length) lines.push('- none listed')
  // (the plan changes the engine journaled: { day, from, to, why, said })
  const changeLine = c => (c && typeof c === 'object' ? `${clean(c.day)} · ${listOf(c.to).map(x => titles[x] || x).join(' → ')}${clean(c.why) ? `: ${clean(c.why)}` : ''}${clean(c.said) ? ` (you said: "${clean(c.said)}")` : ''}` : clean(c))
  if (listOf(changes).length) lines.push('', '## Changes', ...listOf(changes).map(c => `- ${changeLine(c)}`))
  return lines.join('\n') + '\n'
}
export function orderSave(dir, order, changes = [], p = PIPELINE()) {
  const md = orderText(dir, p, order, changes)
  write(dir, ORDER_MD, md)
  return md
}

// ---- F241 task 9 (L8): the core loop before feel; task 11 (L2): what a helper reads before it builds ----
export const KINDS = ['core', 'feel']
// A sketch list's problems (empty = fine): a page sketch says its kind (core: the core loop, rough and playable; feel: how
// one moment feels or reads) and the GDD's rules for its moment.
// round (F241 core first, Muzzy 2026-12-06): "core" = Design's opening list: the ONE core-loop page (numbers questions may
// come along), no variation sketch yet; "variation" = the order's "sketches" part, after the core loop: one-question
// sketches only, and the feel ones only once the core loop is kept.
export function sketchPlanCheck(dir, plan, round = 'core') {
  const items = listOf(plan).filter(x => x && clean(x.name))
  const out = []
  const m = readJson(dir, MANIFEST)
  const page = items.filter(x => !(x.numbers === true || /^(yes|true)$/i.test(clean(x.numbers))))
  const kindOf = x => clean(x.kind).toLowerCase()
  if (round === 'variation') {
    for (const x of page) {
      const name = `${clean(x.id)} ${clean(x.name)}`.trim()
      if (!['feel', 'core'].includes(kindOf(x))) out.push(`${name}: "kind" is "feel" (how one moment feels or reads: one question)`)
      if (!listOf(x.rules).map(clean).filter(Boolean).length) out.push(`${name}: "rules" lists the GDD's rules for its moment, quoted (the helper builds from them)`)
    }
    for (const x of page.filter(x => kindOf(x) === 'core')) out.push(`${clean(x.id)} ${clean(x.name)} is a core-loop page, and the core loop is already played (The Core Loop, at the start of Design): a variation sketch asks one question about one moment ("kind": "feel")`)
    const kept = coreKeptIn(dir)
    if (!kept) for (const x of page.filter(x => kindOf(x) === 'feel')) out.push(`${clean(x.id)} ${clean(x.name)} is a feel sketch, and the core loop hasn't been kept (it missed and was moved on from): feel sketches wait for a core loop that works; list numbers questions only, or none`)
    const was = listOf(m && m.sketches).filter(s => s && !s.variation)
    for (const x of items) {
      const hit = was.find(s => s && s.id === clean(x.id))
      if (hit) out.push(hit.kind === 'core' ? `${hit.id} is the core loop's id already: take the next free S number` : `${hit.id} is ${hit.id} ${hit.name}'s id already: take the next free S number`)
    }
    return out
  }
  if (!page.some(x => kindOf(x) === 'core')) out.push("there's no core-loop page on the list: Design opens with the core loop on one page you can play (the board, the cards and decks, the deal, a starting hand, the actions, several turns), \"kind\": \"core\"")
  for (const x of page.filter(x => kindOf(x) === 'feel')) out.push(`${clean(x.id)} ${clean(x.name)} is a variation sketch: those are listed after the core loop is played and kept, from what playing it showed (the order of work places that round); take it off this list`)
  for (const x of page) {
    const name = `${clean(x.id)} ${clean(x.name)}`.trim()
    if (!KINDS.includes(clean(x.kind).toLowerCase())) out.push(`${name}: "kind" is "core" (the core loop, loose and playable: the board, the cards, the deal, a hand, the actions, several turns) or "feel" (how one moment feels or reads)`)
    if (!listOf(x.rules).map(clean).filter(Boolean).length) out.push(`${name}: "rules" lists the GDD's rules for its moment, quoted (the helper builds from them)`)
  }
  const cores = page.filter(x => clean(x.kind).toLowerCase() === 'core')
  // (Muzzy 2026-12-05: the core loop is one playable page, never one sketch per question)
  if (cores.length > 1) out.push(`${cores.map(x => clean(x.id)).join(', ')} are all core-loop sketches: the core loop is ONE page (the board, the cards, the deal, a hand, the actions, several turns); fold them into one, and keep the rest for the variation round after it`)
  return out
}
// Platform & Play, from the GDD (chapter 5), and how a sketch is played because of it.
export function platformOf(gddText) {
  const text = chapterOf(gddText, 5)
  const first = (text.match(/\*\*First:\*\*\s*([^\n]*)/) || [])[1] || ''
  const where = (text.match(/\*\*Where:\*\*\s*([^\n]*)/) || [])[1] || ''
  const lead = (first || where).toLowerCase()
  const phone = /\b(phone|mobile|tablet|touch)\b/
  const computer = /\b(computer|pc|desktop|laptop|browser|mac|windows|steam)\b/
  // the first platform decides; "computer; the phone might need too much" is a computer first
  const firstWord = lead.match(/\b(phone|mobile|tablet|touch|computer|pc|desktop|laptop|browser|mac|windows|steam)\b/)
  let input
  if (firstWord && computer.test(firstWord[1])) input = 'a computer with a mouse: drag and drop, click and hover (no on-screen Next or OK buttons for what a drag does), at any window size'
  else if (firstWord && phone.test(firstWord[1])) input = 'a phone held in the hand: touch, tap and drag with a thumb, big targets, portrait first'
  else input = 'a phone (touch) and a desktop (mouse) at any size'
  return { text, input }
}
// What to build this round (sketch-due), from the list and sketch-play's answers so far (kept across "again"):
// the core loop and the numbers first; the feel sketches once a core-loop sketch is kept; a sketch that missed, rebuilt the
// way agreed. Each brief carries what to read, Platform & Play and the rules for its moment. Returns { due, wave }.
// play (F241 core first): the step that plays this round (sketch-play: the core loop; variation-play: the variation round,
// where a sketch the core-loop round already played is never built again).
// (review 1: the variation round hands back its own keys, vdue / vwave, so the core round's "wave" never builds for it; and
// a variation round whose list said "build": "no" builds nothing, whatever runs it)
export function sketchDue(dir, play = CORE_PLAY) {
  const [kDue, kWave] = play === CORE_PLAY ? ['due', 'wave'] : ['vdue', 'vwave']
  const out = (due, wave) => ({ [kDue]: due, [kWave]: wave })
  const m = readJson(dir, MANIFEST)
  if (!m) return out([], 'no')
  const state = readState(dir) || {}
  if (play !== CORE_PLAY && !/^(yes|true)\b/i.test(clean(resultOf(state, 'variations').build))) return out([], 'no')
  const kept = (state.againKept && state.againKept[play]) || {}
  const answers = listOf(kept.answers).filter(a => a && typeof a === 'object')
  const answerOf = id => answers.find(a => a.id === id)
  const playedBefore = new Set(play === CORE_PLAY ? [] : answersOf(state, CORE_PLAY).map(a => a.id))
  const gdd = G.readFileIn(dir, G.GDD) || ''
  const plat = platformOf(gdd)
  if (m.sketches.some(s => s.kind === 'core' && /^yes\b/i.test(clean((answerOf(s.id) || {}).answer)))) m.coreKept = true
  if (play !== CORE_PLAY && coreKeptIn(dir, state)) m.coreKept = true
  m.wave = (Number(m.wave) || 0) + 1
  const due = []
  for (const s of m.sketches) {
    if (s.status === 'due') s.status = 'built' // (played last round)
    const a = answerOf(s.id)
    const rework = a && /^rework\b/i.test(clean(a.answer))
    const fresh = !a && s.status !== 'built' && !playedBefore.has(s.id)
    if (rework) s.rework = { how: listOf(a.how).map(clean).filter(Boolean), notes: listOf(a.notes).map(clean).filter(Boolean) }
    else delete s.rework
    // (review 3: a sketch with no kind, from a list made before core first, counts as feel)
    if (!rework && !(fresh && (s.numbers || s.kind === 'core' || m.coreKept))) {
      if (fresh && !s.numbers) s.status = 'later'
      continue
    }
    s.status = 'due'
    s.wave = m.wave
    const path = s.numbers ? s.sim : s.file
    s.starterPrint = fp(G.readFileIn(dir, path) || '')
    const reads = [
      `.planning/GDD.md: chapter 5, Platform & Play (who plays it, and on what)`,
      `.planning/GDD.md: chapter 8, the Rulebook, and chapter 4, the Core Loop`,
      ...(existsSync(join(dir, '.planning/design/RULEBOOK.md')) ? ['.planning/design/RULEBOOK.md (the rules as written)'] : []),
      ...(listOf(s.notes).length ? [`${MANIFEST}: ${s.id}'s "notes" (what the creative said about it)`] : []),
    ]
    due.push({ id: s.id, name: s.name, question: s.question, test: s.test, knobs: s.knobs, numbers: !!s.numbers, ...(s.kind ? { kind: s.kind } : {}), rules: listOf(s.rules), file: path, reads, platform: plat.text, input: plat.input, ...(s.rework ? { rework: s.rework } : {}) })
  }
  write(dir, MANIFEST, JSON.stringify(m, null, 2) + '\n')
  return out(due, due.length ? 'yes' : 'no')
}

// Runs each simulation; what it printed last (a JSON line {how, found}) goes into the list, or why it didn't run.
export function runSims(dir) {
  const m = readJson(dir, MANIFEST)
  if (!m) return { ran: 0 }
  let ran = 0
  for (const s of m.sketches || []) {
    if (!s.numbers || !s.sim) continue
    // (F241 core first: only this round's; one the core-loop round ran keeps its result)
    if (s.status === 'built' || s.status === 'later') continue
    const r = spawnSync(process.execPath, [join(dir, s.sim)], { cwd: dir, encoding: 'utf8', timeout: 60_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
    const last = String(r.stdout || '').trim().split('\n').pop() || ''
    let got = null
    try { got = JSON.parse(last) } catch (e) { got = null }
    if (r.status === 0 && got && clean(got.how) && clean(got.found)) s.result = { how: clean(got.how), found: clean(got.found).replace(/\.$/, '') }
    else s.result = { error: clean(r.error ? r.error.message : String(r.stderr || last || `exit ${r.status}`)).slice(0, 200) }
    ran += 1
  }
  write(dir, MANIFEST, JSON.stringify(m, null, 2) + '\n')
  return { ran, sketches: m.sketches }
}

// ---- a step's result into the GDD, some chapters at their own level ----
export function gddWrite(dir, stepId, level, overrides = {}, now = new Date()) {
  const state = readState(dir)
  if (!state) return { ok: false, say: '✘ no .bmuz/state.json: this runs inside a BMUZ stage' }
  const result = resultOf(state, stepId)
  const by = { step: stepId, stage: G.STAGE_NAMES[state.pipeline] || state.pipeline, day: day(now) }
  const chapters = result.chapters && typeof result.chapters === 'object' ? result.chapters : {}
  const main = { ...result, chapters: Object.fromEntries(Object.entries(chapters).filter(([n]) => !overrides[n])) }
  let doc = G.readFileIn(dir, G.GDD) || G.newGdd(result.name)
  const report = []
  const a = G.applyResult(doc, main, level, by)
  doc = a.text
  report.push(...a.report)
  for (const [n, lv] of Object.entries(overrides)) {
    if (!(n in chapters)) continue
    const b = G.applyResult(doc, { chapters: { [n]: chapters[n] } }, lv, by)
    doc = b.text
    report.push(...b.report)
  }
  write(dir, G.GDD, doc)
  G.writePage(dir, now)
  return { ok: true, say: `✔ ${G.GDD}: ${report.join('; ') || 'nothing new to write'} · page` }
}

// ---- The TDD (template shape: ~/.claude/config/bmuz/templates/TDD.md) ----
const TDD_SECTIONS = [
  ['glance', '1. At a glance'], ['fits', '2. How it fits together'], ['players', '2b. Game-specific systems'],
  ['data', '3. Data the game reads (editable by you, in Obsidian or the Dev Kit)'], ['standards', '4. Standards'],
  ['budgets', '5. Budgets'], ['security', '6. Security & fairness'], ['compliance', '7. Compliance & legal'],
  ['decisions', '8. Decisions log'], ['third', '9. Third-party stuff'], ['risks', '10. Risks & open questions'],
]
const STANDARDS = [
  '- **Readable code:** plain names, small files, a one-line comment on anything non-obvious. No clever tricks.',
  '- **Tests:** rules and logic get tests; every fixed bug gets a test that guards it. Feel is judged by playing, not tests.',
  '- **Testable by design:** game rules live in small pure functions (no screen, no network); the rulebook (.planning/design/RULEBOOK.md) is what they follow.',
  '- **Tunable:** every number you\'ll want to tune lives in content/ JSON, never in code.',
  '- **Branches:** one work branch per delivery (dev/<milestone>), merged at Deliver.',
].join('\n')
const BUDGETS = '| | Target | How it\'s checked |\n|---|---|---|\n| Frame rate | 60 fps on a mid-range phone | Dev Kit → Perf |\n| First load | under 3 s on 4G | Deliver\'s quick check |\n| Memory | no growth over a 10-minute session | Dev Kit → Perf |'
const COMPLIANCE = [
  '- [ ] Privacy policy page (both app stores require one, even with no data collected)',
  '- [ ] Age rating questionnaire answered honestly; not made for children under 13',
  '- [ ] Store privacy forms match what the game really collects',
  '- [ ] Any analytics, ads or accounts → consent and the privacy policy updated (EU/UK GDPR)',
  '- [ ] Every font, sound, image and code library licensed for commercial use (§9)',
  '- [ ] Accessibility basics: readable text, colour never the only signal, reduced motion respected',
].join('\n')
// The content tables call (task 3; framework research/bmuz-vision/content-tables-research.md), logged in every
// game's TDD Decisions with its Weighed block, as Muzzy asked (2026-11-11 01:45).
export const TABLES_DECISION = [
  'D01 · Content tables: JSON in content/data/ is the one source; a Google Sheet is an optional linked mirror',
  '  Proposed by: BMUZ   Options: JSON only / Sheet as the source / JSON with a linked Sheet mirror',
  '  Chose: JSON with an optional mirror per table — pull (Sheet → JSON: checked, shown as a diff, committed), push (values only, never formulas or notes columns), refused when both sides changed since the last sync (node tables.mjs link / pull / push / status)',
  '  Weighed: why it\'s this way now — the game reads content/ JSON and the Dev Kit edits it; git is the history and the save between machines · long term — one source keeps the Dev Kit, tests and releases simple; the Sheet can be dropped with no code change · standards — most tools are one-way (Joystick, Beamable, Hiro); Hutch moved its source to the Sheet but runs a live server and many designers; a one-person web game in git matches CastleDB / Dolt\'s "the repo is the source" · your goals — keep working in Sheets for games that started there; Dev Kit tuning shows up back in the Sheet; nothing typed is silently overwritten · the case against — push makes it two-way in practice (the refusal manages it, one more step); a pull is a manual step you can forget; simpler: pull only, if you mostly tune in the Sheet',
].join('\n')

export function newTdd(name) {
  const out = [`# ${clean(name) || 'Your game'} — Technical Design Document (TDD)`, '',
    '> How the game is built. Plain English first. Living document: Design starts it, Develop keeps it true. BMUZ writes between its marks (<!-- bmuz … -->); anything you write outside them is yours and is always kept.', '']
  for (const [key, head] of TDD_SECTIONS) out.push(`## ${head}`, M.block(`td:${key}`, G.NOTHING), '')
  return out.join('\n')
}
export function tddWrite(dir, parts, by) {
  const gdd = G.readFileIn(dir, G.GDD) || ''
  let doc = G.readFileIn(dir, TDD) || newTdd(G.gameName(gdd))
  const wrote = []
  for (const [key, head] of TDD_SECTIONS) {
    const body = parts[key]
    if (body == null || !clean(body)) continue
    const r = M.writeBlock(doc, `td:${key}`, body, { after: `## ${head}`, by })
    doc = r.text
    if (r.changed) wrote.push(key)
  }
  write(dir, TDD, doc.endsWith('\n') ? doc : doc + '\n')
  return wrote
}
const chapterOf = (gdd, n) => { const c = G.readGdd(gdd)[n]; return c && c.text !== G.NOTHING ? c.text : '' }

export function tddStart(dir, now = new Date()) {
  const gdd = G.readFileIn(dir, G.GDD) || ''
  const state = readState(dir)
  const needs = listOf(resultOf(state, 'players').needs).map(clean).filter(Boolean)
  const by = { step: 'players', stage: 'Design', day: day(now) }
  const wrote = tddWrite(dir, {
    glance: [`- **Platforms:** from the GDD's Platform & Play:`, chapterOf(gdd, 5) || G.NOTHING, '- **Stack, hosting, Dev Kit tools:** chosen at The Build Plan (Design 3.9).'].join('\n'),
    players: ['**Players & Opponents** (from the GDD, chapter 11):', chapterOf(gdd, 11) || G.NOTHING, needs.length ? `\n**Needs:** ${needs.join(' · ')}` : ''].join('\n').trim(),
    standards: STANDARDS, budgets: BUDGETS, compliance: COMPLIANCE, decisions: TABLES_DECISION,
  }, by)
  G.writePage(dir, now)
  return wrote
}

// ---- 3.9 The Build Plan: the TDD and the roadmap from the plan step's result ----
// plan result: { how: [3 plain lines], tdd: { glance, fits, players, data, security, third, risks, decisions: [..] },
//   roadmap: { milestones: [{ name, stage, goal, features: [{ type, name, description, scope, needs: [names] }] }] } }
export const STAGE_WORDS = ['playable', 'alpha', 'beta', '1.0']
const TYPES = ['❓', '🧱', '🎮', '✨', '🔧', '🐞']
const textOf = v => (Array.isArray(v) ? listOf(v).map(x => `- ${clean(x && typeof x === 'object' ? x.text ?? x.name ?? '' : x).replace(/^- /, '')}`).join('\n') : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '').trim())

export function roadmapText(name, milestones) {
  const ms = listOf(milestones).filter(m => m && clean(m.name))
  let n = 0
  const ids = new Map()
  const rows = ms.map((m, i) => ({ m, i, feats: listOf(m.features).filter(f => f && clean(f.name)).map(f => { n += 1; const id = `F${String(n).padStart(2, '0')}`; ids.set(clean(f.name).toLowerCase(), id); return { f, id } }) }))
  const musts = rows.flatMap(r => r.feats).filter(({ f }) => /^must/.test(clean(f.scope).toLowerCase()) || !clean(f.scope))
  const first = ms[0] ? STAGE_WORDS.find(w => clean(ms[0].stage).toLowerCase() === w) || 'playable' : 'playable'
  const out = [`# ${clean(name) || 'Your game'} — Roadmap`, `Release target: ${first} — musts 0/${musts.length} done`]
  for (const { m, i, feats } of rows) {
    const stage = STAGE_WORDS.find(w => clean(m.stage).toLowerCase() === w) || STAGE_WORDS[Math.min(i, 3)]
    out.push(`## v0.${i + 1} — ${clean(m.name)}${i === 0 ? '  ← current' : ''}  (→ ${stage})`)
    if (clean(m.goal)) out.push(`Goal: ${clean(m.goal)}`)
    const graph = []
    for (const { f, id } of feats) {
      const needs = listOf(f.needs).map(x => ids.get(clean(x).toLowerCase()) || (/^F\d+$/.test(clean(x)) ? clean(x) : null)).filter(Boolean).filter(x => x !== id)
      const scope = clean(f.scope).toLowerCase()
      const sc = /^should/.test(scope) ? 'should' : /^could/.test(scope) ? 'could' : `must:${stage}`
      const type = TYPES.includes(clean(f.type)) ? clean(f.type) : '🎮'
      out.push(`- ${needs.length ? '⏳' : '🟢'} ${id} ${type} ${clean(f.name)} — ${clean(f.description) || clean(f.name)} — ${sc}${needs.length ? ` · needs: ${needs.join(', ')}` : ''}`)
      graph.push(`  ${id}[${needs.length ? '⏳' : '🟢'} ${id} ${clean(f.name)}]`)
      for (const x of needs) graph.push(`  ${x} --> ${id}`)
    }
    if (graph.length) out.push('```mermaid', 'flowchart LR', ...graph, '```')
  }
  out.push('## Later', '', '## Ideas', '')
  return { text: out.join('\n'), firstSprint: (rows[0] ? rows[0].feats : []).slice(0, 3).map(({ f, id }) => `${id} — ${clean(f.name)}`) }
}

export function planWrite(dir, script = loadScript(), now = new Date()) {
  const state = readState(dir)
  const plan = resultOf(state, 'plan')
  const t = plan.tdd && typeof plan.tdd === 'object' ? plan.tdd : {}
  const by = { step: 'plan', stage: 'Design', day: day(now) }
  const decisions = [TABLES_DECISION, ...listOf(t.decisions).map((d, i) => {
    if (typeof d === 'string') return `D${String(i + 2).padStart(2, '0')} · ${clean(d)}`
    return [`D${String(i + 2).padStart(2, '0')} · ${clean(d.title || d.what)}`, d.options ? `  Options: ${listOf(d.options).map(clean).join(' / ')}` : null, `  Chose: ${clean(d.chose || d.choice)}${d.why ? ` — ${clean(d.why)}` : ''}`].filter(Boolean).join('\n')
  })].join('\n')
  const gdd = G.readFileIn(dir, G.GDD) || ''
  // (the TDD started at Players & Opponents keeps what this step doesn't say; hand edits are kept either way)
  const wrote = tddWrite(dir, {
    glance: t.glance ? textOf(t.glance) : null, fits: t.fits ? textOf(t.fits) : null, players: t.players ? textOf(t.players) : null,
    data: t.data ? textOf(t.data) : '| File | What\'s in it | Edited with |\n|---|---|---|\n| `content/data/*.json` | the content tables (cards, units, levels) | the Dev Kit, or a linked Google Sheet (pull / push) |\n| `content/tuning/*.json` | speeds, timings, odds | Dev Kit → Tuning |',
    standards: STANDARDS, budgets: BUDGETS, security: t.security ? textOf(t.security) : null, compliance: COMPLIANCE,
    decisions, third: t.third ? textOf(t.third) : null, risks: t.risks ? textOf(t.risks) : null,
  }, by)
  const rm = roadmapText(G.gameName(gdd), plan.roadmap && plan.roadmap.milestones ? plan.roadmap.milestones : plan.milestones)
  const prev = G.readFileIn(dir, ROADMAP)
  // (a roadmap already there is the creative's or an earlier plan's: BMUZ's goes in its marks, theirs is kept)
  // (the title line stays outside the marks, first, where the plan tools read it)
  const [title, ...body] = rm.text.split('\n')
  const r = prev ? M.writeBlock(prev, 'rm:plan', body.join('\n'), { after: title, by }) : { text: `${title}\n${M.block('rm:plan', body.join('\n'))}\n` }
  write(dir, ROADMAP, r.text.endsWith('\n') ? r.text : r.text + '\n')
  const ms = listOf(plan.roadmap && plan.roadmap.milestones ? plan.roadmap.milestones : plan.milestones).filter(m => m && clean(m.name))
  const how = E.renderLine(script, 'design.plan.how', { how: listOf(plan.how).map(clean).filter(Boolean) })
  if (how.error) throw new Error(how.error)
  const road = E.renderLine(script, 'design.plan.roadmap', { milestones: ms.map(m => `${clean(m.name)}${clean(m.goal) ? `: ${clean(m.goal)}` : ''}`) })
  if (road.error) throw new Error(road.error)
  write(dir, PLAN_MD, `${how.text}\n\n${road.text}\n`)
  G.writePage(dir, now)
  return { wrote, firstSprint: rm.firstSprint, features: (rm.text.match(/^- [⏳🟢]/gmu) || []).length }
}

// The first sprint: the first three features of the first milestone, "F01 — Name".
export function firstSprint(dir) {
  const rm = G.readFileIn(dir, ROADMAP) || ''
  const at = rm.split('\n').findIndex(l => /^## v/.test(l))
  const out = []
  for (const l of rm.split('\n').slice(at + 1)) {
    if (/^## /.test(l)) break
    const m = l.match(/^- \S+ (F\d+) \S+ (.+?) — /u)
    if (m) out.push(`${m[1]} — ${m[2]}`)
    if (out.length === 3) break
  }
  return out
}

export function reviewShow(dir, script = loadScript()) {
  const f = firstSprint(dir)
  const out = E.renderLine(script, 'design.review', { sprint: f.length ? f.join(' · ') : 'none yet' })
  if (out.error) throw new Error(out.error)
  write(dir, REVIEW_MD, out.text + '\n')
  G.writePage(dir)
  return out
}

export function approved(dir, now = new Date()) {
  const doc = G.readFileIn(dir, G.GDD)
  if (!doc) throw new Error(`there is no ${G.GDD}`)
  const out = G.applyResult(doc, { decisions: [`${day(now)} · The blueprint (the GDD, the rulebook, the content tables, the TDD and the roadmap) approved at Design's Blueprint Review; Develop builds from it, and every change is logged under Changes`] }, null, { step: 'review', stage: 'Design', day: day(now) })
  write(dir, G.GDD, out.text)
  G.writePage(dir, now)
  return out
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [mode, ...rest] = process.argv.slice(2)
  const dir = process.cwd()
  const state = readState(dir)
  try {
    if (!state && mode !== 'sketches-check') throw new Error('no .bmuz/state.json: this runs inside a design run')
    if (mode === 'sketch-prep') {
      // (F241 core first: "sketches" = the core loop's list; "variations" = the variation round's, beside it)
      const from = rest[0] || 'sketches'
      const m = sketchPrep(dir, resultOf(state, from).plan, STARTER, { append: from !== 'sketches' })
      console.log(`✔ ${MANIFEST}: ${m.sketches.map(s => `${s.id} ${s.numbers ? 'simulation' : 'sketch'}`).join(' · ') || 'nothing to build'}`)
    } else if (mode === 'order-check' || mode === 'sketch-plan-check') {
      // (F241: the plan step's and the sketch list's done-checks; the list comes as JSON)
      let v = null
      const round = ['core', 'variation'].includes(rest[0]) ? rest.shift() : 'core'
      try { v = JSON.parse(rest.join(' ') || 'null') } catch (e) { v = null }
      const p = mode === 'order-check' ? orderCheck(dir, PIPELINE(), v) : sketchPlanCheck(dir, v, round)
      if (p.length) { console.log(`✘ ${p.join('; ')}`); process.exit(1) }
      console.log(mode === 'order-check' ? '✔ the order keeps the hard rules, and every risk is settled by a part' : '✔ the sketch list is ready to build')
    } else if (mode === 'core-check') {
      // (review 2: sketch-play's done-check — the core-loop page answered before the step ends)
      let v = null
      try { v = JSON.parse(rest.join(' ') || 'null') } catch (e) { v = null }
      const p = coreCheck(dir, v)
      if (p.length) { console.log(`✘ ${p.join('; ')}`); process.exit(1) }
      console.log('✔ the core loop has its answer')
    } else if (mode === 'order-save') {
      orderSave(dir, listOf(resultOf(state, 'order').order), listOf(resultOf(state, 'order').changes))
      G.writePage(dir)
      console.log(`✔ ${ORDER_MD}`)
    } else if (mode === 'sketch-due') {
      const r = sketchDue(dir, rest[0] || 'sketch-play')
      console.log(`✔ this round: ${(r.due || r.vdue).map(s => `${s.id}${s.rework ? ' (rebuilt)' : ''}`).join(' · ') || 'nothing to build'}`)
      console.log(JSON.stringify({ results: r }))
    } else if (mode === 'sketches-check') {
      const p = sketchesCheck(dir)
      if (p.length) { console.log(`✘ the sketches aren't built yet: ${p.join('; ')}`); process.exit(1) }
      console.log('✔ every sketch on the list is built')
    } else if (mode === 'send-kit') {
      const rel = rest[0] || ''
      const text = G.readFileIn(dir, rel)
      if (!text) throw new Error(`there is no page ${rel}`)
      const out = addSendKit(text, rel)
      if (out !== text) write(dir, rel, out)
      console.log(out === text ? `✔ ${rel} has the Send button already` : `✔ ${rel}: the Send button added`)
    } else if (mode === 'sketch-keep') {
      const [id, what, ...words] = rest
      sketchKeep(dir, id, what, words.join(' '))
      console.log(`✔ ${id}: ${what} kept`)
    } else if (mode === 'sims') {
      const r = runSims(dir)
      console.log(`✔ ${r.ran} simulations run${r.ran ? `: ${r.sketches.filter(s => s.numbers).map(s => `${s.id} ${s.result.error ? `didn't run (${s.result.error})` : s.result.found}`).join(' · ')}` : ''}`)
    } else if (mode === 'gdd') {
      const [step, ...lv] = rest
      const overrides = Object.fromEntries(lv.filter(x => /^\d+=/.test(x)).map(x => x.split('=')))
      const level = lv.filter(x => !/^\d+=/.test(x)).join(' ')
      const r = gddWrite(dir, step, level, overrides)
      console.log(r.say)
      process.exit(r.ok ? 0 : 1)
    } else if (mode === 'tdd-start') {
      console.log(`✔ ${TDD}: started (${tddStart(dir).join(', ')})`)
    } else if (mode === 'plan-write') {
      const r = planWrite(dir)
      console.log(`✔ ${TDD} (${r.wrote.join(', ')}) · ${ROADMAP} (${r.features} features; first sprint: ${r.firstSprint.join(' · ') || 'none'}) · ${PLAN_MD}`)
    } else if (mode === 'review-show') {
      reviewShow(dir)
      console.log(`✔ ${REVIEW_MD}`)
    } else if (mode === 'approved') {
      approved(dir)
      console.log(`✔ ${G.GDD}: the blueprint approved (Decisions, Changes)`)
    } else {
      throw new Error('use: node design.mjs order-check <json> | order-save | sketch-plan-check [core|variation] <json> | sketch-due [<play step>] | sketch-prep [sketches|variations] | sketches-check | send-kit <page> | sketch-keep <id> note|values <text> | sims | gdd <step> <level> [n=level] | tdd-start | plan-write | review-show | approved')
    }
  } catch (err) {
    console.log(`✘ ${String(err && err.message ? err.message : err).slice(0, 300)}`)
    process.exit(1)
  }
}
