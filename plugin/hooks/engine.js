// BMUZ engine core: pure logic, no Claude Code API. The mod (register.ts),
// motor B (bin/bmuz.mjs) and the no-Claude tests all use this one file.

export const KINDS = ['talk', 'gate', 'script', 'flow']
export const MAX_RETRIES = 2
export const ENGINE_TOOL = 'mcp__bmuz__step_done'

// The pipeline file format this engine reads (docs/pipeline-format.md).
export const FORMAT_VERSION = 1
// Pipeline ids, step ids and pipeline names in bmuz.json: lower case, digits, dashes.
export const NAME_RE = /^[a-z][a-z0-9-]*$/
const TOP_KEYS = ['id', 'version', 'description', 'watchdogMs', 'next', 'steps']
// "next": the stage that follows this pipeline (docs/pipeline-format.md, "Stages").
const NEXT_KEYS = ['pipeline', 'at', 'carry', 'ask']

// ---- Stages (F225, F228; framework research/bmuz-vision/stages.md): one project runs them in order, each a
// pipeline named like its stage. Muzzy 2026-11-10: "Ideate > Define > Design > Develop > Deliver > Release with
// research being callable anywhere." Ideate GATHERS the material (nothing chosen), Define MAKES the blocks ("which
// one is it?"), Design ASSEMBLES them, Develop makes the production model, Deliver makes it ready to hand over,
// Release lets the public experience it. Intros in Muzzy's wording (entry-research.md 2026-11-09, stages.md).
// Discover is no longer a stage: its pipeline file stays on disk (its research flow becomes F229 — Research).
// forNow: what to use while a stage isn't on the engine yet (its pipeline file doesn't exist).
export const STAGES = [
  { id: 'ideate', name: 'Ideate', intro: "We're in Ideate: gathering the material — your loose idea, captured. Show me everything you have; I'll read all of it and write back the game so far: what's already fixed, the ideas you have, and what's still open. Then a few questions about the gaps only — nothing gets chosen here; that's Define." },
  { id: 'define', name: 'Define', intro: "We're in Define: making the blocks from the game so far — for each part of the game, which one is it? One answer each: what's fixed is one tap to keep, your ideas are the options, and only what's open is asked. It ends with one page, the concept." },
  { id: 'design', name: 'Design', intro: "We're in Design: assembling the blocks in whatever way feels right — cutting some, tweaking others — into rules and systems, tested with sketches and paper playtests. It ends with the blueprint: the full design and the build plan.", feature: 'F227 — Design pipeline', forNow: "today's /define skill for the design work (rules, systems, the rest of the GDD), then /develop" },
  { id: 'develop', name: 'Develop', intro: "We're in Develop: building the production model from the blueprint, in short sprints you play and approve one piece at a time.", forNow: 'today\'s /develop skill' },
  { id: 'deliver', name: 'Deliver', intro: "We're in Deliver: making the finished product ready to hand over — final checks, polish, versions, and a build for each platform.", feature: 'F219 — Deliver pipeline', forNow: "today's /deliver skill (nothing is renamed until F226)" },
  { id: 'release', name: 'Release', intro: "We're in Release: letting the public start experiencing it — the launch, the live link, and players' first reactions.", feature: 'F230 — Release pipeline', forNow: "today's /deliver skill (nothing is renamed until F226)" },
]
export const stageOf = id => STAGES.find(s => s.id === id) || null
// A "next" that names one of these means "no stage now" (the start's "Not now": the creative starts later).
export const NO_STAGE = ['later', 'none', '']

// The engine's words when a stage isn't on the engine yet (its pipeline file is missing).
export function notOnEngineLine(id) {
  const s = stageOf(id)
  if (!s) return `"${id}" isn't a stage (the stages are ${STAGES.map(x => x.id).join(', ')})`
  return `${s.name} isn't on the BMUZ engine yet${s.feature ? ` (it comes with ${s.feature})` : ''}. For now use ${s.forNow || 'the matching /command'}`
}

// The filled "next" of a finished pipeline: { pipeline, at, carry, ask } or null (no next, or "not now").
// A {hole} fills from the run's results; a hole a wrap-up left empty means no next.
export function nextOf(p, results = {}) {
  const n = p && p.next
  if (!n || typeof n !== 'object') return null
  const one = v => (typeof v === 'string' ? fill(v, results).trim() : '')
  const pipeline = one(n.pipeline)
  if (NO_STAGE.includes(pipeline) || /\{\w+\}/.test(pipeline)) return null
  // ("first" = the stage's first step, the usual way in)
  const at = one(n.at)
  return { pipeline, at: at && at !== 'first' && !/\{\w+\}/.test(at) ? at : null, carry: n.carry || null, ask: n.ask !== false }
}

// Starts a pipeline at a named step (F225): every step above it counts as finished and SKIPPED ("done by
// material"), except "always" steps, which still run. A skipped talk step's keys are filled from `given`
// (what the intake found), else null, so a later {hole} fills as nothing and never as "{hole}".
// `given` is kept in the state: a later talk step whose keys it answers shows them as already chosen.
// Returns { state, skipped } or { error } in plain words.
export function enterAt(p, state, at, given = {}) {
  const g = given && typeof given === 'object' && !Array.isArray(given) ? given : {}
  if (!at) return { state: { ...state, given: g, entered: null }, skipped: [] }
  const i = p.steps.findIndex(s => s.id === at)
  if (i < 0) return { error: `"${at}" isn't a step of ${p.id} (its steps: ${p.steps.map(s => s.id).join(', ')})` }
  const skipped = p.steps.slice(0, i).filter(s => !s.always).map(s => s.id)
  const empties = {}
  for (const id of skipped) {
    const s = stepById(p, id)
    const keys = resultKeysOf(s)
    empties[id] = Object.fromEntries(keys.map(k => [k, g[k] !== undefined && g[k] !== '' ? g[k] : null]))
  }
  return { state: { ...applyWrap(state, skipped, empties), given: g, entered: { at, skipped } }, skipped }
}

// The part of `given` a talk step's own keys answer (empty lists and texts left out).
export function givenFor(step, given) {
  if (!given || step.kind !== 'talk') return {}
  const keys = [...(step.results || []), ...(step.done && step.done.key ? [step.done.key] : [])]
  const has = v => v !== undefined && v !== null && !(typeof v === 'string' && !v.trim()) && !(Array.isArray(v) && !v.length)
  return Object.fromEntries(keys.filter(k => has(given[k])).map(k => [k, given[k]]))
}
const STEP_KEYS = {
  // always: the step still runs when the creative wraps up early (a talk step's "wrapTo")
  // retries: how many times a failed step runs again before it BLOCKS (0..MAX_RETRIES, default MAX_RETRIES);
  // 0 for a step whose refusal is a verdict, not a flake (Define's stage: running it again says the same)
  // when: "{key}" — the step runs only when that earlier talk result says yes (F218: research offered, never forced);
  // otherwise it is skipped like a wrapped-up step (it counts as finished and hands back nothing)
  // no + title (F232): the script's step number ("2.3") and name ("The Pitch"), for the band ("Define · 3 of 8 · The
  // Pitch"); onBack: the step runs only when a gate sent the creative back to it (Define's Concept Lock "Not yet")
  // part (F241 task 8): the step belongs to that part of the stage's work; the step that "orders" lists the parts, and its
  // result's "order" is the order they run in (Design's plan step). needs stay the hard rules.
  common: ['id', 'kind', 'needs', 'description', 'timeoutMs', 'always', 'retries', 'when', 'no', 'title', 'onBack', 'part'],
  // lines (F232): the script lines the step may say (plugin/script.md); opening: the ones it must say first;
  // must: the ones it always says, so step_done is refused until each was handed out (the rest depend on the game)
  // collects (F234): what the step asks for — [{ field, what, chapter, line, neededBy }]; the engine reads the GDD first
  // and asks only what is still open (askPlan)
  // orders (F241 task 8): the parts this step puts in order (its result "order": [{ part, why, risks }]); againTo (F241 task
  // 10): a "sends" step that hands back "again": true goes back to that earlier step, which runs again with everything after
  // it (a sketch reworked, the next wave of sketches built), its own result kept and merged with the next one
  // reconciles (F242): the GDD chapters the step reads material for; their items wait for the record check when it ends
  talk: ['tools', 'craft', 'done', 'writes', 'handoff', 'results', 'wrapTo', 'recap', 'lines', 'opening', 'must', 'mustIf', 'collects', 'follows', 'sends', 'orders', 'againTo', 'reconciles'],
  // line (F232): the gate's question and options come from that script box
  gate: ['question', 'options', 'approve', 'backTo', 'line', 'auto'],
  // show: a .md file the script wrote; after the step passes, the engine shows it to the creative word for word
  // in a turn of its own (F228: Ideate's "the game so far"), then goes on
  // loop (F216): the step runs another pipeline once per item its script names, each run a kept side trip (Develop's
  // feature runs); the step finishes when the script names none
  // results (F216 review fix 11): keys the script hands back in its last line of JSON ({"results": {…}}), for a later "when"
  // stageEnd (F234): the step that shows the stage's end, with its "I didn't ask about …" list: a reopen redoes it and
  // everything after it
  script: ['run', 'writes', 'done', 'show', 'loop', 'results', 'stageEnd', 'reconciles'],
  // stuck (F216): a .md file the done-check writes when the step is stuck twice; said before the last try
  // protect (F216 review fix 2b): true = its helpers can't change the plan files, package.json's scripts, or empty a test
  flow: ['workflow', 'args', 'agentTools', 'writes', 'craft', 'done', 'stuck', 'protect', 'reconciles'],
}
const DONE_KEYS = {
  'result-has': ['type', 'key'],
  'file-contains': ['type', 'path', 'text'],
  'file-json-has': ['type', 'path', 'key'],
  // A command the engine runs after the step (like the research flow's source check): passes on exit 0.
  'script-ok': ['type', 'run'],
}
// (F216: {auto} is "auto" in an auto run, else "live": a script that must never answer for the creative needs to know)
const BUILT_IN_HOLES = ['project', 'plugin', 'auto']

// A path the engine may read, write or delete inside the project (or plugin):
// relative, forward slashes, no "..", not the engine's own .bmuz folder.
// The motor re-checks this right before it acts, not only when the file is checked.
export function isSafePath(path) {
  if (typeof path !== 'string' || !path.trim()) return false
  if (path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false
  const parts = path.split('/')
  // Windows ignores case and a trailing dot or space: ".BMUZ" and ".bmuz." are the engine's own folder too.
  if (parts.some(p => p === '..' || p === '' || p === '.' || /[. ]$/.test(p))) return false
  return parts[0].toLowerCase() !== '.bmuz'
}

// A script step's "show" file: inside the project, or (F215 review fix 8) one of the bug pipeline's own lines in
// .bmuz/bug/, which the engine's scripts write so nothing of a fix run is left in the creative's project; (F216) and
// Develop's lines in .bmuz/develop/, written by sprint.mjs; (F219) Deliver's in .bmuz/deliver/, written by deliver.mjs;
// (F230) Release's in .bmuz/release/, written by launch.mjs.
export function isShowPath(path) {
  return isSafePath(path) || /^\.bmuz\/(bug|develop|deliver|release)\/[a-z0-9-]+\.md$/.test(String(path))
}

const isList = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim())
const isPositive = v => typeof v === 'number' && Number.isFinite(v) && v > 0
const holesIn = v => {
  const found = []
  const walk = x => {
    if (typeof x === 'string') for (const m of x.matchAll(/\{(\w+)\}/g)) found.push(m[1])
    else if (Array.isArray(x)) x.forEach(walk)
    else if (x && typeof x === 'object') Object.values(x).forEach(walk)
  }
  walk(v)
  return found
}

// Checks a pipeline file. Returns a list of problems in plain words (empty = fine).
// The engine refuses to run a pipeline with any problem.
export function checkPipeline(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['the pipeline file is not a JSON object']
  const problems = []
  for (const k of Object.keys(p)) if (!TOP_KEYS.includes(k)) problems.push(`the pipeline has an unknown setting "${k}" (allowed: ${TOP_KEYS.join(', ')})`)
  if (typeof p.id !== 'string' || !NAME_RE.test(p.id)) problems.push('the pipeline needs an "id" in lower case letters, digits and dashes')
  if (p.version !== FORMAT_VERSION) problems.push(`the pipeline's "version" must be ${FORMAT_VERSION} (this engine reads format ${FORMAT_VERSION})`)
  if (p.description !== undefined && typeof p.description !== 'string') problems.push('the pipeline\'s "description" must be text')
  if (p.watchdogMs !== undefined && !isPositive(p.watchdogMs)) problems.push('"watchdogMs" must be a number of milliseconds above 0')
  if (!Array.isArray(p.steps) || p.steps.length === 0) return [...problems, 'the pipeline has no steps list']
  if (p.next !== undefined) problems.push(...nextProblems(p))

  const byId = new Map()
  p.steps.forEach((s, i) => {
    const at = s && typeof s.id === 'string' && s.id ? `step "${s.id}"` : `step ${i + 1}`
    if (!s || typeof s !== 'object' || Array.isArray(s)) { problems.push(`${at} is not an object`); return }
    if (typeof s.id !== 'string' || !NAME_RE.test(s.id)) problems.push(`${at} needs an "id" in lower case letters, digits and dashes`)
    else if (byId.has(s.id)) problems.push(`step id "${s.id}" is used twice`)
    if (!KINDS.includes(s.kind)) {
      problems.push(`${at}: kind "${s.kind}" is not one of ${KINDS.join(', ')}`)
      byId.set(s.id, s)
      return
    }
    const allowed = [...STEP_KEYS.common, ...STEP_KEYS[s.kind]]
    for (const k of Object.keys(s)) if (!allowed.includes(k)) problems.push(`${at} (${s.kind}) has an unknown setting "${k}" (allowed: ${allowed.join(', ')})`)
    if (s.needs !== undefined && !Array.isArray(s.needs)) problems.push(`${at}: "needs" must be a list of step ids`)
    for (const n of Array.isArray(s.needs) ? s.needs : []) if (!byId.has(n)) problems.push(`${at} needs "${n}", which is not an earlier step`)
    if (s.description !== undefined && typeof s.description !== 'string') problems.push(`${at}: "description" must be text`)
    if (s.timeoutMs !== undefined && !isPositive(s.timeoutMs)) problems.push(`${at}: "timeoutMs" must be a number of milliseconds above 0`)
    if (s.craft !== undefined && !(isSafePath(s.craft) && s.craft.endsWith('.md'))) problems.push(`${at}: "craft" must be a .md file inside the plugin, like craft/${s.id}.md`)
    if (s.writes !== undefined) {
      if (!isList(s.writes)) problems.push(`${at}: "writes" must be a list of file paths`)
      else for (const f of s.writes) {
        if (!isSafePath(f)) problems.push(`${at}: "writes" path "${f}" must stay inside the project (relative, forward slashes, no "..", not .bmuz)`)
        else if (isPattern(f) && f.split('/').slice(0, -1).some(p => p.includes('*'))) problems.push(`${at}: "writes" path "${f}" may have a * only in its file name, like content/data/*.json`)
        // (a {hole} in a "writes" path is checked below, once the step's known holes are worked out)
      }
    }
    if (s.results !== undefined && !(isList(s.results) && s.results.every(k => /^\w+$/.test(k)))) problems.push(`${at}: "results" must be a list of result keys (letters, digits, _)`)
    // (F216 review fix 8: a result key may never stand in for one of the engine's own holes)
    for (const k of isList(s.results) ? s.results.filter(k => BUILT_IN_HOLES.includes(k)) : []) problems.push(`${at}: result key "${k}" is one of the engine's own holes ({${BUILT_IN_HOLES.join('}, {')}}); name it something else`)
    if (s.results !== undefined && s.kind !== 'talk' && s.kind !== 'script') problems.push(`${at}: only talk and script steps hand back a result, so "results" can't be on a ${s.kind} step`)
    if (s.done !== undefined) {
      const d = s.done
      const keys = d && DONE_KEYS[d.type]
      if (!keys) problems.push(`${at}: done-check type "${d && d.type}" is not one of ${Object.keys(DONE_KEYS).join(', ')}`)
      else {
        for (const k of Object.keys(d)) if (!keys.includes(k)) problems.push(`${at}: done-check "${d.type}" has an unknown setting "${k}"`)
        if (d.type === 'script-ok') {
          if (!isList(d.run) || d.run.length === 0) problems.push(`${at}: done-check "script-ok" needs "run": the command as a list, like ["node", "{plugin}/scripts/check.mjs"]`)
        } else for (const k of keys.slice(1)) if (typeof d[k] !== 'string' || !d[k]) problems.push(`${at}: done-check "${d.type}" needs "${k}"`)
        if (typeof d.path === 'string' && d.path && !isSafePath(d.path)) problems.push(`${at}: done-check path "${d.path}" must stay inside the project`)
        if (d.type === 'result-has' && s.kind !== 'talk') problems.push(`${at}: only talk steps hand back a result, so "result-has" can't check a ${s.kind} step`)
      }
    }
    if (s.always !== undefined && typeof s.always !== 'boolean') problems.push(`${at}: "always" must be true or false`)
    if (s.retries !== undefined && !(Number.isInteger(s.retries) && s.retries >= 0 && s.retries <= MAX_RETRIES)) problems.push(`${at}: "retries" must be a whole number from 0 to ${MAX_RETRIES}`)
    if (s.kind === 'talk') {
      if (s.handoff !== undefined && typeof s.handoff !== 'boolean') problems.push(`${at}: "handoff" must be true or false`)
      // (wrapTo must name a LATER step: checked once every step is known, below)
      if (s.wrapTo !== undefined && (typeof s.wrapTo !== 'string' || !NAME_RE.test(s.wrapTo))) problems.push(`${at}: "wrapTo" must be a later step's id`)
      if (s.recap !== undefined && !(isList(s.recap) && s.recap.every(k => /^\w+$/.test(k)))) problems.push(`${at}: "recap" must be a list of result keys from earlier steps`)
      if (!isList(s.tools)) problems.push(`${at} (talk) needs "tools": the list of tools Claude may use in it`)
      if (!s.craft) problems.push(`${at} (talk) needs a "craft" note telling Claude what to do`)
    }
    if (s.no !== undefined && !(typeof s.no === 'string' && /^\d+\.\d+$/.test(s.no))) problems.push(`${at}: "no" must be the script's step number, like "2.3"`)
    if (s.title !== undefined && !(typeof s.title === 'string' && s.title.trim())) problems.push(`${at}: "title" must be the step's name, like "The Pitch"`)
    if (s.onBack !== undefined && typeof s.onBack !== 'boolean') problems.push(`${at}: "onBack" must be true or false`)
    if (s.part !== undefined && !(typeof s.part === 'string' && NAME_RE.test(s.part))) problems.push(`${at}: "part" must be a part's name in lower case letters, digits and dashes`)
    if (s.orders !== undefined && !(isList(s.orders) && s.orders.length >= 2 && s.orders.every(x => NAME_RE.test(x)) && new Set(s.orders).size === s.orders.length)) problems.push(`${at}: "orders" must be the list of parts it puts in order (2 or more names, each once)`)
    if (s.orders !== undefined && !(isList(s.results) && s.results.includes('order'))) problems.push(`${at}: a step that "orders" hands back "order": add it to its "results"`)
    if (s.againTo !== undefined) {
      if (typeof s.againTo !== 'string' || !byId.has(s.againTo)) problems.push(`${at}: "againTo" must be an earlier step's id`)
      if (!s.sends) problems.push(`${at}: "againTo" is for a step that "sends" (a sketch reworked or the next wave built)`)
    }
    problems.push(...collectsProblems(s, at))
    if (s.stageEnd !== undefined && s.stageEnd !== true) problems.push(`${at}: "stageEnd" must be true (or left out)`)
    if (s.lines !== undefined && !(isList(s.lines) && s.lines.every(id => /^[a-z][a-z0-9.-]*$/.test(id)))) problems.push(`${at}: "lines" must be a list of script line ids, like ["define.pitch"]`)
    if (s.opening !== undefined && !(isList(s.opening) && s.opening.length)) problems.push(`${at}: "opening" must be a list of the line ids the step says first`)
    // (F236 task 3: "follows": {"<line>": "<box line>"} — the line is said only after that box was answered: "Did it answer
    // the question?" only after "Played it?")
    if (s.follows !== undefined) {
      if (!s.follows || typeof s.follows !== 'object' || Array.isArray(s.follows)) problems.push(`${at}: "follows" must be {"<line>": "<the box line answered before it>"}`)
      else for (const [a, b] of Object.entries(s.follows)) {
        for (const id of [a, b]) if (!(isList(s.lines) && s.lines.includes(id))) problems.push(`${at}: "follows": "${id}" isn't one of its "lines"`)
        if (a === b) problems.push(`${at}: "follows": "${a}" can't follow itself`)
      }
    }
    // (F241: "sends": the step waits for a sketch page's "➤ Send to Claude" — { wait, noted, got, answer }, its own lines)
    if (s.sends !== undefined) {
      if (!s.sends || typeof s.sends !== 'object' || Array.isArray(s.sends)) problems.push(`${at}: "sends" must be {"wait", "noted", "got", "answer"}: the step's own line ids`)
      else {
        for (const k of SENDS_KEYS) {
          const id = s.sends[k]
          if (!(isList(s.lines) && s.lines.includes(id))) problems.push(`${at}: "sends": "${id}" isn't one of its "lines" (${k})`)
        }
        // (F241 task 10: "missed", the box for a sketch that missed the mark: asked with no values, it ends the wait)
        for (const k of Object.keys(s.sends)) if (![...SENDS_KEYS, ...SENDS_MORE].includes(k)) problems.push(`${at}: "sends" has an unknown key "${k}" (${[...SENDS_KEYS, ...SENDS_MORE].join(', ')})`)
        if (s.sends.missed !== undefined && !(isList(s.lines) && s.lines.includes(s.sends.missed))) problems.push(`${at}: "sends": "${s.sends.missed}" isn't one of its "lines" (missed)`)
      }
    }
    // (F242) reconciles: the GDD chapters this step reads material for (the rulebook, the art, a Drive file, a sketch
    // result); when it finishes, the record check lists their open questions and Fixed lines for Claude's ruling
    if (s.reconciles !== undefined && !(Array.isArray(s.reconciles) && s.reconciles.length && s.reconciles.every(n => Number.isInteger(n) && n >= 1 && n <= 14) && new Set(s.reconciles).size === s.reconciles.length)) problems.push(`${at}: "reconciles" must be a list of GDD chapter numbers (1–14), each once, like [8, 9]`)
    if (s.must !== undefined) {
      if (!(isList(s.must) && s.must.length)) problems.push(`${at}: "must" must be a list of the line ids the step always says`)
      else for (const id of s.must) if (!(s.lines || []).includes(id)) problems.push(`${at}: "must" line "${id}" isn't one of the step's "lines"`)
    }
    // (F229 review item 8) mustIf: { "<line>": "{resultKey}" } — a line the step must say when its result says yes there
    if (s.mustIf !== undefined) {
      if (!(s.mustIf && typeof s.mustIf === 'object' && !Array.isArray(s.mustIf) && Object.keys(s.mustIf).length)) problems.push(`${at}: "mustIf" must be { "<line id>": "{resultKey}" }`)
      else for (const [id, when] of Object.entries(s.mustIf)) {
        if (!(s.lines || []).includes(id)) problems.push(`${at}: "mustIf" line "${id}" isn't one of the step's "lines"`)
        const k = (String(when).match(/^\{(\w+)\}$/) || [])[1]
        if (!k || !(s.results || []).includes(k)) problems.push(`${at}: "mustIf" for "${id}" must be "{key}" with the key one of the step's "results"`)
      }
    }
    if (s.kind === 'gate' && s.line !== undefined) {
      if (typeof s.line !== 'string' || !/^[a-z][a-z0-9.-]*$/.test(s.line)) problems.push(`${at} (gate): "line" must be a script box id`)
      if (s.question !== undefined || s.options !== undefined) problems.push(`${at} (gate): a gate with a script "line" takes its question and options from it; leave out "question" and "options"`)
      if (typeof s.approve !== 'string' || !s.approve) problems.push(`${at} (gate) needs "approve": the box's option that says yes, word for word`)
      if (s.backTo !== undefined && !byId.has(s.backTo)) problems.push(`${at} (gate): "backTo" "${s.backTo}" is not an earlier step`)
    } else if (s.kind === 'gate') {
      if (typeof s.question !== 'string' || !s.question.trim()) problems.push(`${at} (gate) needs a "question"`)
      if (!isList(s.options) || s.options.length < 2) problems.push(`${at} (gate) needs 2 or more "options"`)
      else if (new Set(s.options).size !== s.options.length) problems.push(`${at} (gate): two options have the same words`)
      // The first option is the one a stray Enter picks, so it must be the safe one (live check L1).
      else if (typeof s.approve !== 'string' || !s.options.includes(s.approve)) problems.push(`${at} (gate) needs "approve": the option that says yes, word for word`)
      else if (s.options[0] === s.approve) problems.push(`${at} (gate): "${s.approve}" can't be the first option; a stray Enter would approve it. Put the safe choice first`)
      if (s.backTo !== undefined && !byId.has(s.backTo)) problems.push(`${at} (gate): "backTo" "${s.backTo}" is not an earlier step`)
    }
    if (s.kind === 'gate' && s.auto !== undefined && !['stop', 'carry'].includes(s.auto)) problems.push(`${at} (gate): "auto" must be "stop" (an auto run stops at the gate, the default) or "carry" (it notes the question and carries on with the plan as it stands)`)
    if (s.kind === 'script' && s.loop !== undefined && !(typeof s.loop === 'string' && NAME_RE.test(s.loop))) problems.push(`${at} (script): "loop" must be the name of the pipeline it runs for each item, like "feature"`)
    if (s.kind === 'flow' && s.protect !== undefined && typeof s.protect !== 'boolean') problems.push(`${at} (flow): "protect" must be true or false`)
    if (s.kind === 'flow' && s.stuck !== undefined && !(isShowPath(s.stuck) && s.stuck.endsWith('.md'))) problems.push(`${at} (flow): "stuck" must be a .md file the done-check writes, like .bmuz/develop/say-stuck.md`)
    if (s.show !== undefined && !(isShowPath(s.show) && s.show.endsWith('.md') && !/\{/.test(s.show))) problems.push(`${at}: "show" must be a .md file inside the project with no {holes}, like .planning/research/so-far.md`)
    if (s.when !== undefined && !(typeof s.when === 'string' && /^\{\w+\}$/.test(s.when))) problems.push(`${at}: "when" must be one {hole}: a result of a talk step this step needs, like "{priorArt}"`)
    if (s.kind === 'script' && (!isList(s.run) || s.run.length === 0)) problems.push(`${at} (script) needs "run": the command as a list, like ["node", "{plugin}/scripts/x.mjs"]`)
    if (s.kind === 'flow') {
      if (typeof s.workflow !== 'string' || !/^[a-z0-9-]+:[a-z0-9-]+$/.test(s.workflow)) problems.push(`${at} (flow) needs "workflow" as plugin:name, like bmuz:hello-flow`)
      if (s.args !== undefined && (!s.args || typeof s.args !== 'object' || Array.isArray(s.args))) problems.push(`${at} (flow): "args" must be an object`)
      if (s.agentTools !== undefined && !isList(s.agentTools)) problems.push(`${at} (flow): "agentTools" must be a list of tool names`)
    }
    // {holes} may name the project, the plugin, or a result an earlier talk step this one needs hands back.
    const known = new Set(BUILT_IN_HOLES)
    const listed = new Set() // keys named in a needed talk step's "results": the only holes a "writes" path may use
    const seen = new Set()
    const walk = id => {
      if (seen.has(id) || !byId.has(id)) return
      seen.add(id)
      const n = byId.get(id)
      if (n.kind === 'talk' && n.done && n.done.type === 'result-has') known.add(n.done.key)
      if ((n.kind === 'talk' || n.kind === 'script') && isList(n.results)) for (const k of n.results) { known.add(k); listed.add(k) }
      for (const m of Array.isArray(n.needs) ? n.needs : []) walk(m)
    }
    for (const n of Array.isArray(s.needs) ? s.needs : []) walk(n)
    // (F215: a talk step's own done-check may use its own results: the bug pipeline's "reproduce" runs the test it wrote)
    if (s.kind === 'talk' && isList(s.results)) for (const k of s.results) known.add(k)
    const filled = { question: s.question, run: s.run, args: s.args, path: s.done && s.done.path, text: s.done && s.done.text, check: s.done && s.done.run, when: s.when }
    for (const h of new Set(holesIn(filled))) if (!known.has(h)) problems.push(`${at}: {${h}} isn't known here (known: ${[...known].map(k => `{${k}}`).join(', ')}); a result comes from a talk step this step needs`)
    // A recap shows earlier results in the step's prompt: each key must be one a needed talk step hands back.
    for (const k of isList(s.recap) ? s.recap : []) if (!known.has(k) || BUILT_IN_HOLES.includes(k)) problems.push(`${at}: "recap" key "${k}" isn't a result of a talk step this step needs`)
    // A file the engine may delete can be named by a result only when that result is checked as a slug
    // (resultProblems): a "writes" hole must be a key in a needed talk step's "results".
    for (const f of isList(s.writes) ? s.writes : []) {
      for (const h of new Set(holesIn(f))) if (!listed.has(h)) problems.push(`${at}: "writes" path "${f}" can use only {holes} a needed talk step lists in "results" (their values are checked as slugs); {${h}} isn't one`)
    }
    if (typeof s.id === 'string' && !byId.has(s.id)) byId.set(s.id, s)
  })
  // Wrapping up jumps forward, never back: "wrapTo" names a step below this one.
  const ids = p.steps.map(s => s && s.id)
  p.steps.forEach((s, i) => {
    if (!s || typeof s.wrapTo !== 'string' || !NAME_RE.test(s.wrapTo)) return
    const j = ids.indexOf(s.wrapTo)
    if (j <= i) problems.push(`step "${s.id}": "wrapTo" "${s.wrapTo}" is not a later step`)
  })
  problems.push(...partProblems(p))
  return problems
}

// F241 task 8: the parts a stage's plan step puts in order. One step "orders"; every part it lists has steps, every step's
// part is on its list, and each part's steps come after the plan step (they need it, directly or through other steps).
function partProblems(p) {
  const steps = p.steps.filter(s => s && typeof s === 'object')
  const orders = steps.filter(s => isList(s.orders))
  const parted = steps.filter(s => typeof s.part === 'string')
  if (!orders.length) return parted.length ? [`step "${parted[0].id}" has a "part", but no step "orders" the parts`] : []
  if (orders.length > 1) return [`only one step may "orders" the parts (${orders.map(s => `"${s.id}"`).join(', ')} do)`]
  const o = orders[0]
  const out = []
  for (const part of o.orders) if (!parted.some(s => s.part === part)) out.push(`step "${o.id}" orders part "${part}", and no step has that "part"`)
  const byId = new Map(steps.map(s => [s.id, s]))
  const after = id => {
    const seen = new Set()
    const walk = x => { if (seen.has(x) || !byId.has(x)) return false; seen.add(x); return x === o.id || (byId.get(x).needs || []).some(walk) }
    return walk(id)
  }
  for (const s of parted) {
    if (!o.orders.includes(s.part)) out.push(`step "${s.id}": part "${s.part}" isn't one that step "${o.id}" orders (${o.orders.join(', ')})`)
    else if (!after(s.id)) out.push(`step "${s.id}" (part "${s.part}") must come after the plan step "${o.id}": it needs it, directly or through other steps`)
  }
  return out
}

// The plan's order of parts (F241 task 8): the "order" the finished plan step handed back, as part names, or null (no plan
// step, not finished yet, or skipped). Items are { part, why, risks } or plain names.
export function planOrder(p, state) {
  const o = p && Array.isArray(p.steps) ? p.steps.find(s => isList(s.orders)) : null
  if (!o || !state || !(state.finished || []).includes(o.id)) return null
  const r = (state.resultsBy || {})[o.id] || {}
  if (!Array.isArray(r.order) || !r.order.length) return null
  return r.order.map(x => (x && typeof x === 'object' ? x.part : x)).filter(x => typeof x === 'string')
}

// What is wrong with an order for the parts (empty = fine): every part the plan step lists, once, nothing else; and the hard
// rules, which are the steps' own needs: a part whose step needs a step of another part comes after that part (Design:
// Scope & Risks' second pass after the rulebook, the content and Change Over Time; Screens & Menus after the rulebook).
// (F241 core first: the core loop is played before the order is set at all, so Look & Sound needs no part of it.)
export function orderProblems(p, order) {
  const o = p.steps.find(s => isList(s.orders))
  if (!o) return ['this stage has no plan step']
  const items = Array.isArray(order) ? order.map(x => (x && typeof x === 'object' ? x.part : x)) : null
  if (!items) return ['"order" must be a list of the parts, each { "part", "why" }']
  const out = []
  for (const x of items) if (!o.orders.includes(x)) out.push(`"${x}" isn't a part of this stage (the parts: ${o.orders.join(', ')})`)
  for (const x of o.orders) if (!items.includes(x)) out.push(`the part "${x}" is missing from the order`)
  const twice = items.filter((x, i) => items.indexOf(x) !== i)
  if (twice.length) out.push(`${[...new Set(twice)].map(x => `"${x}"`).join(', ')} is in the order twice`)
  if (out.length) return out
  const partOf = id => (stepById(p, id) || {}).part
  const seen = new Set()
  for (const s of p.steps) {
    if (!s.part) continue
    for (const n of s.needs || []) {
      const np = partOf(n)
      if (!np || np === s.part) continue
      const key = `${s.part}<${np}`
      if (items.indexOf(np) > items.indexOf(s.part) && !seen.has(key)) {
        seen.add(key)
        out.push(`"${s.part}" needs "${np}" first (its step "${s.id}" needs "${n}"), so "${np}" comes before it`)
      }
    }
  }
  return out
}

// A plan change mid-stage (the creative's "let's do the look first"): the parts already started keep their places at the
// front, in the order they ran; the rest follow as asked. The plan step's result keeps each part's "why". Returns the state.
export function applyPlanChange(state, orderStepId, order, change = null) {
  const r = (state.resultsBy || {})[orderStepId] || {}
  const old = Array.isArray(r.order) ? r.order : []
  const items = order.map(x => {
    const part = x && typeof x === 'object' ? x.part : x
    const was = old.find(y => (y && typeof y === 'object' ? y.part : y) === part)
    return x && typeof x === 'object' ? { ...(was && typeof was === 'object' ? was : {}), ...x } : was || { part }
  })
  const changes = change ? [...(Array.isArray(r.changes) ? r.changes : []), change] : r.changes
  const resultsBy = { ...(state.resultsBy || {}), [orderStepId]: { ...r, order: items, ...(changes ? { changes } : {}) } }
  return { ...state, resultsBy, results: { ...(state.results || {}), order: items } }
}

// What is wrong with a plan change (empty = fine): the order's own problems, and a part already started (a step of it
// finished, or running) can't move behind one that hasn't.
export function planChangeProblems(p, state, order) {
  const out = orderProblems(p, order)
  if (out.length) return out
  const items = order.map(x => (x && typeof x === 'object' ? x.part : x))
  const started = new Set(p.steps.filter(s => s.part && ((state.finished || []).includes(s.id) || state.current === s.id) && !(state.skipped || []).includes(s.id)).map(s => s.part))
  const firstOpen = items.findIndex(x => !started.has(x))
  const late = firstOpen < 0 ? [] : items.slice(firstOpen).filter(x => started.has(x))
  if (late.length) out.push(`${late.map(x => `"${x}"`).join(', ')} ${late.length > 1 ? 'are' : 'is'} already started, so ${late.length > 1 ? 'they stay' : 'it stays'} ahead of the parts not started yet`)
  return out
}

// What is wrong with a pipeline's "next" (empty = fine). A {hole} must be a result some talk step hands back.
function nextProblems(p) {
  const n = p.next
  if (!n || typeof n !== 'object' || Array.isArray(n)) return ['"next" must be an object like {"pipeline": "define"}']
  const out = []
  for (const k of Object.keys(n)) if (!NEXT_KEYS.includes(k)) out.push(`"next" has an unknown setting "${k}" (allowed: ${NEXT_KEYS.join(', ')})`)
  const hole = v => typeof v === 'string' && /^\{\w+\}$/.test(v)
  if (!(typeof n.pipeline === 'string' && (hole(n.pipeline) || NAME_RE.test(n.pipeline)))) out.push('"next" needs "pipeline": a stage like "define", or one {hole} a talk step hands back')
  else if (!hole(n.pipeline) && !stageOf(n.pipeline)) out.push(`"next" pipeline "${n.pipeline}" isn't a stage (${STAGES.map(s => s.id).join(', ')})`)
  if (n.at !== undefined && !(typeof n.at === 'string' && (hole(n.at) || NAME_RE.test(n.at)))) out.push('"next" "at" must be a step id of the next pipeline, or one {hole}')
  if (n.carry !== undefined && !(isSafePath(n.carry) && n.carry.endsWith('.json'))) out.push('"next" "carry" must be a .json file inside the project, like .planning/research/intake.json')
  if (n.ask !== undefined && typeof n.ask !== 'boolean') out.push('"next" "ask" must be true or false')
  const known = new Set((Array.isArray(p.steps) ? p.steps : []).filter(Boolean).flatMap(resultKeysOf))
  for (const h of new Set(holesIn([n.pipeline, n.at]))) if (!known.has(h)) out.push(`"next": {${h}} isn't a result any talk step hands back`)
  return out
}

// Plugin files a pipeline names (craft notes); the caller checks they exist.
export function pluginFiles(p) {
  return (Array.isArray(p && p.steps) ? p.steps : []).filter(s => s && typeof s.craft === 'string' && isSafePath(s.craft)).map(s => s.craft)
}

export function freshState(pipelineId) {
  return { pipeline: pipelineId, current: null, status: 'idle', results: {}, resultsBy: {}, retries: {}, finished: [], skipped: [], blocked: null, startedAt: null }
}

// The results the next steps can use: each finished step's result, in the order they finished.
function mergeResults(finished, resultsBy) {
  return Object.assign({}, ...finished.map(id => (resultsBy && resultsBy[id]) || {}))
}

// Takes steps off the finished list (undo, a gate sending the creative back): their results
// and retry counts go too, so they run fresh.
function dropSteps(state, drop) {
  const finished = state.finished.filter(id => !drop.has(id))
  const resultsBy = Object.fromEntries(Object.entries(state.resultsBy || {}).filter(([id]) => !drop.has(id)))
  const retries = Object.fromEntries(Object.entries(state.retries || {}).filter(([id]) => !drop.has(id)))
  // (F245 fix 3: nor a reply waiting for its ruling, nor an ask-back — the step starts again clean)
  const out = { ...state, finished, resultsBy, retries, ask: null, sketchWait: null, boxes: [], opened: null, said: null, reply: null, askedBack: null, results: state.resultsBy ? mergeResults(finished, resultsBy) : state.results }
  // (F241: a step taken off loses what it kept across "again")
  if (state.againKept) out.againKept = Object.fromEntries(Object.entries(state.againKept).filter(([id]) => !drop.has(id)))
  // A skipped step taken off the finished list runs for real next time.
  if (state.skipped) out.skipped = state.skipped.filter(id => !drop.has(id))
  return out
}

// ---- Wrapping up early (a talk step's "wrapTo") ----
// The creative may wrap up after a step: everything collected so far is kept, and the run jumps to the
// "wrapTo" step (Discover's brick board). The steps in between are SKIPPED: they count as finished, so
// later steps that need them can run, but they hand back nothing. A step marked "always" still runs.

// The steps a wrap from `step` skips: every unfinished step after it and before its wrapTo, except "always" ones.
export function wrapSkips(p, state, step) {
  const from = p.steps.indexOf(step)
  const to = p.steps.findIndex(s => s.id === step.wrapTo)
  if (from < 0 || to <= from) return []
  return p.steps.slice(from + 1, to).filter(s => !state.finished.includes(s.id) && !s.always).map(s => s.id)
}

// The result keys a skipped step would have handed back, as empty (null) where no earlier step gave them:
// a later {hole} naming one fills in as nothing (text "" / a flow arg null), never as the "{hole}" itself.
export function wrapEmpties(p, state, skipped) {
  const out = {}
  for (const id of skipped) {
    const s = stepById(p, id)
    const keys = resultKeysOf(s)
    out[id] = Object.fromEntries(keys.filter(k => state.results[k] === undefined).map(k => [k, null]))
  }
  return out
}

// Marks steps skipped (used by the motor and by the journal rebuild, so both end the same).
export function applyWrap(state, skipped, empties = {}) {
  const resultsBy = { ...(state.resultsBy || {}) }
  let results = { ...state.results }
  for (const id of skipped) {
    resultsBy[id] = empties[id] || {}
    results = { ...resultsBy[id], ...results }
  }
  return {
    ...state,
    finished: [...state.finished, ...skipped.filter(id => !state.finished.includes(id))],
    skipped: [...new Set([...(state.skipped || []), ...skipped])],
    resultsBy,
    results,
  }
}

export function stepById(p, id) {
  return p.steps.find(s => s.id === id)
}

// The first step not yet finished whose needs are all finished. (F241 task 8: once the plan step has put the parts in order,
// a ready step of an earlier part comes first; steps of no part, like the plan itself, before any part's. F241 core first
// review: a part already started — a step of it run, not skipped — runs whole before a part not started, so an old state
// whose order put a newer part first never jumps into it from the middle of another.)
export function nextStep(p, state) {
  const ready = p.steps.filter(s => !state.finished.includes(s.id) && (s.needs || []).every(n => state.finished.includes(n)))
  if (!ready.length) return null
  const order = planOrder(p, state)
  if (!order) return ready[0]
  const ran = new Set(p.steps.filter(s => s.part && state.finished.includes(s.id) && !(state.skipped || []).includes(s.id)).map(s => s.part))
  const at = part => (order.includes(part) ? order.indexOf(part) : order.length)
  const rank = s => (!s.part ? -1 : ran.has(s.part) ? at(s.part) : order.length + 1 + at(s.part))
  return ready.reduce((best, s) => (rank(s) < rank(best) ? s : best), ready[0])
}

// ---- F241 task 10: again (a "sends" step's way back) ----
// The steps "again" runs again: its againTo, every step that needs it (directly or through others), and the step itself.
// state (F241 core first, 2026-12-06): a step after the sends step that is already finished was run under an older
// pipeline (the order of work, run before the core loop moved ahead of it): a rework never throws that work away.
export function againDrop(p, step, state = null) {
  const drop = new Set([step.againTo, step.id])
  for (let grew = true; grew;) {
    grew = false
    for (const s of p.steps) if (!drop.has(s.id) && (s.needs || []).some(n => drop.has(n))) { drop.add(s.id); grew = true }
  }
  if (state && Array.isArray(state.finished)) {
    const after = new Set([step.id])
    for (let grew = true; grew;) {
      grew = false
      for (const s of p.steps) if (!after.has(s.id) && (s.needs || []).some(n => after.has(n))) { after.add(s.id); grew = true }
    }
    for (const id of after) if (id !== step.id && state.finished.includes(id)) drop.delete(id)
  }
  return drop
}

// F241 core first (2026-12-06): a project made on an older pipeline whose current step now needs a step that hasn't run
// (Design's order of work, now after the core loop) is put back between steps, so the steps it needs run first; the
// motor journals it ("step.moved") and the rebuild does the same. null = nothing to put back. Finished steps stay finished.
export function movedBack(p, state) {
  if (!state || !state.current) return null
  const s = stepById(p, state.current)
  if (!s || (s.needs || []).every(n => (state.finished || []).includes(n))) return null
  return { ...state, current: null, status: 'idle', startedAt: null, blocked: null, ask: null, opened: null, boxes: [], sketchWait: null }
}

// F241 core first review (main's ruling, 2026-12-06): a state made on an older pipeline may have finished steps that need a
// step the newer pipeline put in under them (Sirius Smugglers: sketch-due under sketch-build; a finished order of work
// over the core loop's whole round). Those steps count as done (skipped, like a wrap: they hand back nothing), so the
// project carries on where it was and never goes back into work it already passed. Only steps a FINISHED step needs,
// directly or through other such steps; the current one stays. Returns { state, skipped, empties } or null.
export function settleOld(p, state) {
  if (!state || !Array.isArray(state.finished)) return null
  const finished = new Set(state.finished)
  const under = new Set()
  const walk = id => {
    for (const n of (stepById(p, id) || {}).needs || []) {
      // (F242 review fix 13: the record check's steps set to run again on resume stay to run)
      if (finished.has(n) || under.has(n) || n === state.current || !stepById(p, n) || (state.recordResweep || []).includes(n)) continue
      under.add(n)
      walk(n)
    }
  }
  for (const id of state.finished) walk(id)
  if (!under.size) return null
  const skipped = p.steps.map(s => s.id).filter(id => under.has(id))
  const empties = wrapEmpties(p, state, skipped)
  return { state: applyWrap(state, skipped, empties), skipped, empties }
}

// A step's result kept across "again", merged with the next one: a list of { id } items by id (the later one wins: S03's
// "rework" becomes its "yes"), other lists joined (nothing twice), anything else the later one.
export function mergeAgain(prev, next) {
  if (!prev || typeof prev !== 'object') return next
  const out = { ...prev }
  const idOf = x => (x && typeof x === 'object' && typeof x.id === 'string' ? x.id : null)
  for (const [k, v] of Object.entries(next || {})) {
    const old = out[k]
    if (Array.isArray(v) && Array.isArray(old)) {
      if ([...old, ...v].every(idOf)) {
        const m = new Map(old.map(x => [x.id, x]))
        for (const x of v) m.set(x.id, x)
        out[k] = [...m.values()]
      } else out[k] = [...old, ...v.filter(x => !old.some(y => JSON.stringify(y) === JSON.stringify(x)))]
    } else out[k] = v
  }
  return out
}

// "again" needs a reason in the step's own answers: a sketch to rework, or one kept (the core loop kept lets the feel
// sketches be built). Without one it would only show the same again. null = fine.
export function againProblem(step, result) {
  if (!step || !step.againTo) return `step "${step && step.id}" has no way back ("again" is for a step that can rework what it showed)`
  const answers = Array.isArray(result && result.answers) ? result.answers : []
  if (!answers.some(a => a && typeof a === 'object' && /^(rework|yes)\b/i.test(String(a.answer || '')))) {
    return '"again": true goes back to build what this round decided: a sketch to rework ("answer": "rework", with "how") or one kept ("yes": the core loop kept lets the feel sketches be built). Neither is in "answers", so finish the step without "again"'
  }
  const rework = answers.filter(a => a && /^rework\b/i.test(String(a.answer || '')) && !(Array.isArray(a.how) ? a.how.length : String(a.how || '').trim()))
  if (rework.length) return `${rework.map(a => a.id).join(', ')}: a rework needs "how", the way it should work now as agreed with the creative (from the GDD and their words), so the helper rebuilds it that way`
  return null
}

// Applies "again" to the state (the motor and the journal rebuild end the same): the steps are taken off, the step's result
// so far is kept for its next run.
export function applyAgain(state, step, drop, kept) {
  return { ...dropSteps(state, drop), againKept: { ...(state.againKept || {}), [step.id]: kept }, current: null, status: 'idle', startedAt: null }
}

// How a session ended, from session.end's reason. Only these are a clean end; anything else
// (a closed window reports "other"; a kill reports nothing) is read as a crash at the next start.
export const CLEAN_ENDS = ['prompt_input_exit', 'clear', 'logout', 'resume']

// Did the last session die? lock = .bmuz/lock.json as read.
export function diedLastTime(lock, sessionId) {
  if (!lock || !lock.step || lock.session === sessionId) return false
  return !lock.closed || !CLEAN_ENDS.includes(lock.endReason)
}

// An auto run's questions, as the lines that go in .bmuz/questions.md.
export function askLines(stepId, asks, day) {
  return (Array.isArray(asks) ? asks : [])
    .map(a => (typeof a === 'string' ? { question: a } : a))
    .filter(a => a && typeof a.question === 'string' && a.question.trim())
    .map(a => `- [ ] ${day} · step ${stepId}: ${a.question.trim()}${a.picked ? ` — went with: ${String(a.picked).trim()}` : ''}`)
}

// The words that start a talk step. An auto run gets the never-ask rule up front.
// decided = the project's decisions list (a hand-off step is told them, so it doesn't ask them again).
// more.recap = earlier results to show (the step's "recap" keys); more.wrap = { next, to }: the words for the
// wrap-up question when the step has "wrapTo".
export function talkPrompt(step, craft, why, auto, decided = [], more = {}) {
  const lines = [`BMUZ step "${step.id}" — this message comes from the BMUZ engine, not the creative; do the step without commenting on the engine.`]
  if (why) lines.push(`The last try did not pass: ${why}.`)
  if (auto) lines.push(`Auto run: the creative is away. Never ask and never wait for an answer, with AskUserQuestion or in plain text. Where you would ask, pick the sensible default, list it in the result's "asks" as {"question": "...", "picked": "..."}, and carry on.${step.lines ? ` Every script line this step would say is still said: call ${SAY_TOOL} for it and write its words, exactly where a live run would say it (a free question or a box included), then take the answer and carry on.` : ''}`)
  else lines.push(step.lines ? SCRIPT_RULE : ASK_RULE)
  lines.push(STEP_IN_RULE)
  // F229: research, any time (an auto run only when the step's craft note asks for it; it lands in the questions file)
  lines.push(auto ? `${RESEARCH_RULE} Auto run: never start research on your own unless this step's craft note asks for it (a message from the creative asking for it always counts); what it finds is noted in the questions file for the creative.` : RESEARCH_RULE)
  // F232: the step's script lines, and the ones it opens with (said before anything else).
  if (step.lines && more.script) {
    lines.push(`This step's script lines (say them through ${SAY_TOOL}, filling the slots from the game so far and the creative's own words):\n${linesList(more.script, step.lines)}`)
    if (step.opening && !more.opened) lines.push(`Open the step with ${SAY_TOOL} {"line": ${JSON.stringify(step.opening.length === 1 ? step.opening[0] : step.opening)}} before anything else.`)
  }
  // (F235 task 1: words they typed at the gate in place of an option are what they want changed: never asked for again)
  if (more.back && more.back.typed) lines.push(`At "${more.back.question}" the creative typed this instead of picking an option: "${more.back.answer}". Those words are what they want changed, so this step runs again: don't ask what to change. Make each change they name in the result (an answer to an open question goes into its chapter, and that open question is cleared), answer anything they ask in one short line, and finish. Anything about BMUZ itself (a link that won't open, a missing box, a step that breaks) is BMUZ's own bug: report it with ${BUG_TOOL} and "engine": true, never as a change to the game.`)
  else if (more.back) lines.push(`The creative answered "${more.back.answer}" at "${more.back.question}", so this step runs again: ask what they want changed (their next message), make the change in the result, and finish.`)
  // The recap carries what earlier steps collected, so the step works the same after a new session or a
  // compacted chat (the conversation alone would forget it).
  const recap = Object.fromEntries(Object.entries(more.recap || {}).filter(([, v]) => v !== undefined && v !== null))
  if (Object.keys(recap).length) lines.push(`Collected so far by earlier steps (build on it; don't ask it again): ${JSON.stringify(recap)}`)
  if (more.intro) lines.push(`The engine already showed the creative this stage's short intro with this step's message; don't repeat or rephrase it. Start the step.`)
  // F225: what the creative's own material already answers (the start's intake), shown first, one tap to keep.
  if (more.given && Object.keys(more.given).length) lines.push(`Already chosen in the creative's own material (the start's intake read it; "his": true marks their exact words): ${JSON.stringify(more.given)}. For these keys, show what their material says first and ask once, with "Keep" as the first option and "Change" second: Keep hands those items back exactly as given (one tap). Ask the usual questions only for the keys their material leaves open. These are the creative's own choices, so in an auto run (or when a test run's answers don't touch them) keep them.`)
  // A test run's stand-in for the creative (bmuz.json "testAnswers", only with BMUZ_TEST=1: testAnswersProblem).
  if (more.answers !== undefined && more.answers !== null) lines.push(`Test run: these are the creative's own answers to this step's questions, as if they had typed them in the chat: ${JSON.stringify(more.answers)}. Treat them exactly as the creative's words ({"text": "...", "his": true}; a brick they named keeps its id). They replace the auto run's rule for the keys they answer; don't ask anything.`)
  lines.push(craft)
  const result = {}
  for (const k of step.results || []) result[k] = '...'
  if ((step.done && step.done.key) || !(step.results || []).length) result[(step.done && step.done.key) || 'ok'] = '...'
  if (step.handoff) {
    // The engine writes the card from these words (docs/handoff-card.md); Claude doesn't write it in the chat.
    result.card = { title: '...', done: '...', see: '...', try: '...', proof: ['...'], todos: 'none', questions: [], next: '...' }
    lines.push(`This step hands back to the creative: put the hand-off card's words in the result's "card" (every part filled; "none" where there is nothing). Don't write the card in the chat: the engine shows it. Questions go in "questions" as {"key": "short-slug", "q": "...?", "kind": "taste" | "want" | "choice", "options": ["..."]}: taste = how it looks, feels or plays (no "pick": the creative's view comes first); want / choice may add "pick" (one of the options). Engineering calls are yours: decide them and say why in "done", never ask.`)
    if (decided.length) lines.push(`Already decided (use these, never ask them again): ${decided.map(d => `${d.key} = ${d.answer}`).join('; ')}.`)
  }
  // (a step with script lines asks its own way on: its boxes are the script's, never the engine's wrap-up words)
  if (step.wrapTo && more.wrap && !step.lines) {
    // The same words at every step, from the engine, so wrapping up is always offered the same way.
    lines.push(auto
      ? `Wrap-up: in an auto run keep going (leave "wrap" out of the result).`
      : `Wrap-up: the creative may wrap up at any point. When this step's own questions are done, ask one more with AskUserQuestion: "Keep going (next: ${more.wrap.next}), or wrap up now (what's collected is saved, then ${more.wrap.to})?" with the options "Keep going" first and "Wrap up". If they wrap up, here or earlier in their own words, finish the step with what you have and add "wrap": true to the result.`)
  } else if (step.wrapTo && step.lines) lines.push(`Jumping ahead: when the creative's answer skips the rest of this stage (the craft note says which), add "wrap": true to the result.`)
  // (headless define 2026-11-10: haiku copied the "..." placeholders' shape and handed every list back as one string —
  // a 5-line story as one line, pillars without their "settles")
  if ((step.results || []).length) lines.push('The "..." values below only name the keys: give each value the shape the note above asks for — a JSON list where it says list, an object where it says object — never a list or an object written out as text.')
  lines.push(`When it is done, call ${ENGINE_TOOL} with result ${JSON.stringify(result)} and end your turn.`)
  return lines.join('\n')
}

// ---- Test answers (bmuz.json "testAnswers": BMUZ's own tests only) ----
// A pipeline whose talk steps choose (Define: taste, so an auto run chooses nothing) can't be run end to end
// headless unless something stands in for the creative. "testAnswers" = { <talk step id>: <the creative's
// answers> } is that stand-in. It is refused unless the session runs with BMUZ_TEST=1 (the test harness sets
// it), so a real project can't have its choices made for it by a stray setting.
// Returns null when fine, else the plain-words problem.
export function testAnswersProblem(cfg, testEnv) {
  if (!cfg || cfg.testAnswers === undefined) return null
  if (testEnv !== '1') return 'bmuz.json has "testAnswers", a setting for BMUZ\'s own tests only (it answers talk steps in the creative\'s place); it works only when BMUZ_TEST=1. Take it out of bmuz.json'
  const a = cfg.testAnswers
  if (!a || typeof a !== 'object' || Array.isArray(a) || !Object.keys(a).every(k => NAME_RE.test(k) || /^send:(S\d{2,}|once)$/.test(k))) return 'bmuz.json "testAnswers" must be an object of talk step ids, like {"direction": "..."} (F241: or "send:S02" / "send:once": a sketch\'s test press, or a note typed instead)'
  return null
}

// A stage-switch plan (.bmuz/switch.json) names folders that get files copied in and files that get deleted, and
// it can be hand-edited or damaged: every value is re-checked right before the engine acts on it (a "../" in a
// checkpoint name would otherwise delete a file outside the project). Returns null when fine, else the problem.
export function switchProblem(sw) {
  if (!sw || typeof sw !== 'object') return 'the stage-switch plan is not an object'
  if (typeof sw.from !== 'string' || !NAME_RE.test(sw.from)) return 'its "from" is not a stage name'
  if (typeof sw.to !== 'string' || !NAME_RE.test(sw.to)) return 'its "to" is not a stage name'
  if (!(Number.isInteger(sw.n) && sw.n > 0)) return 'its "n" is not a whole number above 0'
  if (sw.archive !== `stages/${sw.n}-${sw.from}`) return `its "archive" is not stages/${sw.n}-${sw.from}`
  if (!Array.isArray(sw.checkpoints) || !sw.checkpoints.every(f => typeof f === 'string' && /^checkpoint-[a-z][a-z0-9-]*\.json$/.test(f))) return 'its "checkpoints" are not all checkpoint-<step>.json names'
  if (sw.at !== null && sw.at !== undefined && (typeof sw.at !== 'string' || !NAME_RE.test(sw.at))) return 'its "at" is not a step name'
  if (sw.given !== undefined && (typeof sw.given !== 'object' || sw.given === null || Array.isArray(sw.given))) return 'its "given" is not an object'
  return null
}

// The one line the creative sees when a talk step starts; talkPrompt's words travel with it as hidden context
// (register.tsx prompt.submit). It still says where it's from, so Claude never reads it as the creative's.
// intro: the stage's short paragraph (F225), shown above the headline at a stage's first talk step.
export function talkHeadline(step, intro = null, place = null) {
  // (F232: a script step names its place, "Define · 3 of 8 · The Pitch", as the band does)
  const what = place || step.description
  const line = `BMUZ step "${step.id}"${what ? ` — ${what}` : ''} (from the BMUZ engine; its instructions for this step are attached)`
  return intro ? `${intro}\n\n${line}` : line
}

// The stage intro a pipeline's first talk step shows, once per run (null: not a stage, or already shown).
export function introFor(p, state) {
  const s = stageOf(p && p.id)
  // (F232: a stage whose steps say the script's lines opens with the script's own welcome instead)
  if (p && Array.isArray(p.steps) && p.steps.some(x => x && x.lines)) return null
  return s && !state.introShown ? s.intro : null
}
// The engine's short line when a timer picks up a run at a talk step (register.tsx advance, opts.timer): the step
// itself starts at that turn's end, where its instructions can be attached.
export function kickLine(step) {
  return `BMUZ engine: picking up the run at step "${step.id}"${step.description ? ` — ${step.description}` : ''}. Reply with one short line; the engine starts the step itself.`
}

export function isTalkHeadline(text) {
  // (the last line: a stage's first step has its intro paragraph above the headline)
  const last = String(text).split('\n').pop()
  return /^BMUZ step "[a-z0-9-]+".* \(from the BMUZ engine; its instructions for this step are attached\)$/.test(last)
}

// A step with "when": does the earlier result it names say yes? (true / "yes" / "y" / "true"; a missing, empty or
// skipped result is no: research is offered, never forced.) A step without "when" always runs.
export function isWanted(step, vars) {
  if (!step || typeof step.when !== 'string') return true
  const m = step.when.match(/^\{(\w+)\}$/)
  if (!m) return false
  const v = vars ? vars[m[1]] : undefined
  // (F215 review fix 2a: a list of things, not of answers — the bug pipeline's matching places — is a yes when it has any)
  if (Array.isArray(v) && v.length && v.every(x => x && typeof x === 'object' && x.text === undefined)) return true
  const one = Array.isArray(v) ? v[0] : v
  const said = one && typeof one === 'object' ? one.text : one
  return said === true || (typeof said === 'string' && /^\s*(yes|y|true)\b/i.test(said))
}

// The engine's own message that shows a file a script step wrote (its "show"), word for word, in a turn of its own.
// Like the card, it points at a copy (.bmuz/last-shown.md) instead of carrying the text: a message with the text in
// it showed it twice. Nothing is asked in that turn: the next step's question comes after it (live review
// 2026-11-09 #20b: plain text written in the same turn as a question box was hidden behind the box).
export function showPrompt(path) {
  return `BMUZ engine — this message comes from the BMUZ engine, not the creative. Read ${path} and show the creative its text exactly as written, word for word, with nothing before or after it. Ask nothing; then end your turn (the engine starts the next step itself).`
}

// The engine's own message that shows a hand-off card (sent at turn.complete, like every engine message).
// It points at the saved card instead of carrying it: a message with the card in it showed the card twice,
// once in the engine's message and once in Claude's copy (Muzzy's live look, 2026-11-09: "yes" show it once).
export function cardPrompt(path) {
  return [
    `BMUZ hand-off card — this message comes from the BMUZ engine, not the creative. Read ${path} and show the creative its text exactly as written, word for word, with nothing before or after it, then end your turn.`,
  ].join('\n')
}

// The words that launch a flow step's workflow. They come as the engine's own message (live check L3:
// the old route, running the workflow's /command, showed in the chat as if the creative had typed it).
// The guard pins the Workflow call's name and inputs to these whatever Claude sends.
// tryNo: 1 for the first try. A retry says so: the same words twice looked like the engine asking again
// for a run already going, and Claude refused the real retry (live check 2026-11-08).
// stuck (F216): the script's stuck-twice line, written to the creative word for word before the last try starts.
export function flowPrompt(step, args, tryNo = 1, stuck = '') {
  return [
    `BMUZ step "${step.id}" — this message comes from the BMUZ engine, not the creative; don't comment on it or offer to stop it.`,
    ...(tryNo > 1 ? [`This is try ${tryNo} of ${retriesOf(step) + 1}: the engine itself stopped the last try (it ran too long or failed its check), so no earlier run is still going. Start this fresh one.`] : []),
    ...(stuck ? [`First write this to the creative, word for word, as its own paragraph:\n\n${stuck}\n`] : []),
    `Call the Workflow tool now with name "${step.workflow}" and args ${JSON.stringify(args)}. Then end your turn; the engine checks the result itself.`,
  ].join('\n')
}

// ---- The hand-off card (docs/handoff-card.md) ----
// A hand-off step returns the card's words as data; the engine writes the card itself, so it has the
// same shape every time (V29). The labels are today's card (~/.claude/config/bmuz/templates/handoff.md).
export const CARD_PARTS = [
  ['done', 'Done'],
  ['see', "You'll see"],
  ['try', 'Try it'],
  ['proof', 'Proof'],
  ['todos', 'Your to-dos'],
  // (Questions come here, from the open-questions list)
  ['next', 'Next'],
]

const hasWords = v => (typeof v === 'string' && v.trim() !== '') || (isList(v) && v.length > 0)

// Checks a card. Returns { ok: true } or { ok: false, why } naming every missing or empty part.
// decisions = the project's decisions list: a question already answered there is refused (V38).
export function checkCard(card, decisions = []) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return { ok: false, why: 'the result has no "card": give it as {"title", "done", "see", "try", "proof", "todos", "questions", "next"}' }
  const missing = []
  if (typeof card.title !== 'string' || !card.title.trim()) missing.push('title')
  for (const [key] of CARD_PARTS) if (!hasWords(card[key])) missing.push(key)
  const problems = []
  if (missing.length) problems.push(`the card's ${missing.map(k => `"${k}"`).join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing or empty (write "none" where there is nothing)`)
  if (card.questions !== undefined && !Array.isArray(card.questions)) problems.push('the card\'s "questions" must be a list (or left out when there are none)')
  else {
    const keys = (card.questions || []).map(q => q && q.key)
    for (const [i, q] of (card.questions || []).entries()) {
      problems.push(...questionProblems(q, i + 1))
      if (q && q.key && keys.indexOf(q.key) !== i) problems.push(`question ${i + 1} has the same key "${q.key}" as an earlier one`)
      const had = q && decisions.find(d => d.key === q.key)
      if (had) problems.push(`question ${i + 1} ("${q.key}") was already answered on ${had.at}: ${had.answer} — use it, don't ask again`)
    }
  }
  return problems.length ? { ok: false, why: problems.join('; ') } : { ok: true }
}

// taste = how it looks, feels or plays; want = what the creative wants; choice = pick between options.
export const QUESTION_KINDS = ['taste', 'want', 'choice']

// What is wrong with one of a card's questions (empty = fine). i = its place in the card, for the message.
function questionProblems(q, i) {
  const at = `question ${i}`
  if (!q || typeof q !== 'object' || Array.isArray(q)) return [`${at} must be {"key", "q", "kind", "options"}`]
  const out = []
  // The key is how the lists know a question again: an open one isn't added twice, a decided one isn't asked again.
  if (typeof q.key !== 'string' || !NAME_RE.test(q.key)) out.push(`${at} needs a "key": a short slug in lower case letters, digits and dashes, like "orientation"`)
  // A Questions section holds only questions (V30): each one ends in "?".
  if (typeof q.q !== 'string' || !q.q.trim()) out.push(`${at} has no "q" (the question's words)`)
  else if (!q.q.trim().endsWith('?')) out.push(`${at} ("${q.q.trim()}") must be a question ending in "?"`)
  if (q.options !== undefined && !isList(q.options)) out.push(`${at}: "options" must be a list of answers`)
  // Only the creative's own calls are asked (V32b): engineering calls are BMUZ's own.
  if (!QUESTION_KINDS.includes(q.kind)) out.push(`${at} has kind "${q.kind}": engineering calls are BMUZ's own — decide it and log why (a question's kind is one of ${QUESTION_KINDS.join(', ')})`)
  // A taste question asks for the creative's view first; BMUZ's pick comes only on "you pick".
  else if (q.kind === 'taste' && q.pick !== undefined) out.push(`${at} is a taste question, so it can't carry a "pick": ask for the creative's view first`)
  else if (q.pick !== undefined && !(isList(q.options) && q.options.includes(q.pick))) out.push(`${at}: "pick" must be one of its options, word for word`)
  if (q.kind === 'choice' && !(isList(q.options) && q.options.length >= 2)) out.push(`${at} is a choice, so it needs 2 or more "options"`)
  return out
}

// One card part: a string stays on the label's line; a list goes under it, one "- " line each.
function cardLine(label, v) {
  if (Array.isArray(v)) return [`**${label}:**`, ...v.map(x => `- ${String(x).trim()}`)].join('\n')
  return `**${label}:** ${String(v).trim()}`
}

// The card as markdown, with today's labels in today's order. openQuestions = the questions to list
// (from the open-questions list, each with its number n), numbered so the creative can answer by number.
export function renderCard(card, openQuestions = []) {
  const lines = [`## ${card.title.trim().replace(/\s*—\s*ready for you to check\s*$/i, '')} — ready for you to check`]
  for (const [key, label] of CARD_PARTS) {
    if (key === 'next') lines.push(questionsBlock(openQuestions))
    lines.push(cardLine(label, card[key]))
  }
  // A blank line between parts: without it a part after a list slid into the list's last item and was
  // drawn indented, labels and all (Muzzy's live look, 2026-11-09).
  return lines.join('\n\n')
}

function questionsBlock(qs) {
  if (!qs.length) return '**Questions:** none'
  const out = ['**Questions:**']
  for (const q of qs) {
    out.push(`${q.n}. ${q.q.trim()}`)
    if (q.kind === 'taste') out.push("   What's your view?")
    const opts = Array.isArray(q.options) ? q.options.slice() : []
    // The pick goes first, marked (choice and want questions only; checkCard keeps it off taste ones).
    if (q.pick && opts.includes(q.pick)) {
      opts.splice(opts.indexOf(q.pick), 1)
      opts.unshift(q.pick)
    }
    for (const o of opts) out.push(`   - ${o}${o === q.pick ? ' (my pick)' : ''}`)
  }
  return out.join('\n')
}

// ---- The open-questions list (.bmuz/questions.json): one list per project, carried in every card (V28b) ----
// Each entry: { n, key, q, kind, options, pick?, askedIn, status: 'open' | 'answered' | 'parked', addedAt }.
// A question shown in this many cards and still unanswered is parked: out of the cards, into questions.md.
export const PARK_AFTER = 2

// Adds a card's questions to the list, numbered on from the highest number used. A question already
// in the list (same key) isn't added twice; a parked one asked again opens again.
export function addCardQuestions(list, qs, day) {
  const out = list.map(x => ({ ...x }))
  let top = out.reduce((m, x) => Math.max(m, x.n || 0), 0)
  for (const q of Array.isArray(qs) ? qs : []) {
    const had = out.find(x => x.key === q.key)
    if (had) {
      if (had.status === 'parked') Object.assign(had, { status: 'open', askedIn: 0 })
      continue
    }
    top += 1
    const entry = { n: top, key: q.key, q: q.q.trim(), kind: q.kind, options: q.options || [], askedIn: 0, status: 'open', addedAt: day }
    if (q.pick) entry.pick = q.pick
    out.push(entry)
  }
  return out
}

// The questions the next card lists: every open one, old ones too, keeping their numbers. One already
// shown in PARK_AFTER cards is parked instead; each one shown counts one more card.
// Returns { list (updated), shown }.
export function questionsForCard(list) {
  const shown = []
  const out = list.map(x => {
    if (x.status !== 'open') return x
    if ((x.askedIn || 0) >= PARK_AFTER) return { ...x, status: 'parked' }
    const y = { ...x, askedIn: (x.askedIn || 0) + 1 }
    shown.push(y)
    return y
  })
  return { list: out, shown }
}

// .bmuz/questions.md holds an auto run's questions (askLines) and, at the end, the parked questions.
export const QUESTIONS_MD_HEAD = '# Questions for the creative\nAn auto run took the default where it would have asked. Change anything you disagree with.\n\n'
export const PARKED_HEADING = '## Parked — decide when the feature that needs it is planned'

function parkedSection(list) {
  const parked = list.filter(x => x.status === 'parked')
  if (!parked.length) return ''
  const lines = parked.map(x => `- ${x.n}. ${x.q}${x.options && x.options.length ? ` (options: ${x.options.join(' / ')})` : ''} — asked in ${x.askedIn} cards, first on ${x.addedAt}`)
  return [PARKED_HEADING, 'Answer by number any time ("3 blue"); until then no card asks them again.', ...lines].join('\n') + '\n'
}

// The new questions.md text. oldText = the file as read (null = none yet); addLines = an auto run's new
// lines (they go above the parked section); list = the questions list when the parked section changes.
export function questionsMd(oldText, addLines = [], list = null) {
  const text = oldText ?? QUESTIONS_MD_HEAD
  const at = text.indexOf(PARKED_HEADING)
  let top = at < 0 ? text : text.slice(0, at)
  if (at >= 0 && top !== QUESTIONS_MD_HEAD) top = top.replace(/\n\n$/, '\n') // the blank line put before the section
  if (addLines.length) top += addLines.join('\n') + '\n'
  const tail = list ? parkedSection(list) : (at < 0 ? '' : text.slice(at))
  return tail ? top + (top.endsWith('\n\n') ? '' : '\n') + tail : top
}

// ---- The decisions list (.bmuz/decisions.json): an answered question is never asked again (V38) ----
// Each entry: { key, q, answer, at }.

// The creative's answers by number in a plain message, one per line: "1 yes", "1. blue", "2: the first one".
// Only numbers of questions still waiting (open or parked) count. "1.5 seconds" is not an answer to 1.
// Returns [{ n, key, q, answer }], the first answer to each number.
export function matchAnswers(text, list) {
  const out = []
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)(?:\s*[:)]\s*|\s*\.(?!\d)\s*|\s+)(\S.*?)\s*$/)
    if (!m) continue
    const q = list.find(x => x.n === Number(m[1]) && (x.status === 'open' || x.status === 'parked'))
    if (q && !out.some(a => a.n === q.n)) out.push({ n: q.n, key: q.key, q: q.q, answer: m[2] })
  }
  return out
}

// Records answers: each question is marked answered and joins the decisions. Returns { list, decisions }.
export function recordAnswers(list, decisions, answers, at) {
  const byN = new Map(answers.map(a => [a.n, a]))
  const newList = list.map(x => (byN.has(x.n) ? { ...x, status: 'answered' } : x))
  const kept = decisions.filter(d => !answers.some(a => a.key === d.key))
  return { list: newList, decisions: [...kept, ...answers.map(a => ({ key: a.key, q: a.q, answer: a.answer, at }))] }
}

export function decisionsMd(decisions) {
  return ['# Decisions', 'Answered once; BMUZ checks here before asking, and never asks these again.', '', ...decisions.map(d => `- ${d.at} · ${d.q} — **${d.answer}** (\`${d.key}\`)`)].join('\n') + '\n'
}

// The short note the engine adds to the creative's message after recording answers.
export function answersNote(answers) {
  const nums = answers.map(a => a.n).join(', ')
  const yours = answers.filter(a => /^you pick\b/i.test(a.answer)).map(a => a.n)
  const lines = [`BMUZ engine: answers recorded for ${nums} (in .bmuz/decisions.md). Use them; don't ask them again.`]
  if (yours.length) lines.push(`For ${yours.join(', ')} the creative said "you pick": pick it yourself and say why in one line.`)
  return lines.join(' ')
}

// What is wrong with a talk step's result against its "results" list (null = fine): every listed key
// must be there (an empty list counts, an empty text doesn't), and a key some step names a file with
// ("writes": ".../discover-{slug}.md") must be a slug, so the file stays where the pipeline says.
// F216 review fix 10: how long one test run may take (a real game's suite can take minutes): 10 minutes, or the
// project's bmuz.json "testTimeoutMs". A done-check that runs tests gets three of them (a test file, the suite, check:fast).
export const TEST_TIMEOUT_MS = 600000
// Claude Code runs a mod's command for at most this long (its host check: "1 to 600000"), so a whole done-check does too.
export const HOST_RUN_MAX_MS = 600000
export function testTimeoutOf(cfg) {
  const n = cfg && cfg.testTimeoutMs
  return Number.isInteger(n) && n > 0 ? n : TEST_TIMEOUT_MS
}
// A check that ran past its limit: said plainly, and never a pass nor a "fails first". null when it didn't.
export function checkTimedOutWhy(ran, ms) {
  if (!ran || !(ran.timedOut || ran.exitCode === null || ran.exitCode === undefined)) return null
  const mins = Math.round(ms / 60000)
  return `the check ran past its ${mins >= 1 ? `${mins} minute${mins === 1 ? '' : 's'}` : `${Math.round(ms / 1000)} s`} and was stopped: that is neither a pass nor a fail. If the tests really need longer, set "testTimeoutMs" in bmuz.json`
}

// The holes a talk step's done-check fills from: the results so far, the step's own result, and the engine's own holes,
// which always win (F216 review fix 8: a result holding "auto": "live" could have let an auto run approve).
export function checkVarsOf(base, result) {
  const own = Object.fromEntries(BUILT_IN_HOLES.filter(k => base[k] !== undefined).map(k => [k, base[k]]))
  return { ...base, ...(result && typeof result === 'object' ? result : {}), ...own }
}

export function resultProblems(p, step, result) {
  const keys = step.results || []
  const r = result && typeof result === 'object' ? result : {}
  // (F216 review fix 8: a result can't stand in for the engine's own holes: {auto} decides who may approve)
  const shadow = Object.keys(r).filter(k => BUILT_IN_HOLES.includes(k))
  if (shadow.length) return `"${shadow[0]}" is one of the engine's own holes ({${BUILT_IN_HOLES.join('}, {')}}); leave it out of the result`
  if (!keys.length) return null
  // A step that writes chapters hands them back inside "chapters" (headless run 2026-11-11: Players & Opponents
  // put chapter 5 beside it, {"5": …}, and it was never written). A bare number key is never taken as a chapter.
  if (keys.includes('chapters')) {
    const shape = '{"chapters": {"5": "<chapter 5\'s whole text>", "11": "<chapter 11\'s whole text>"}, …} (each chapter by its number, inside "chapters")'
    const loose = Object.keys(r).filter(k => /^\d+$/.test(k))
    if (loose.length) return `${loose.map(k => `"${k}"`).join(', ')} ${loose.length > 1 ? 'are chapter numbers' : 'is a chapter number'} outside "chapters"; hand the chapters back as ${shape}`
    const c = r.chapters
    if (c !== undefined && c !== null && typeof c !== 'string' && (typeof c !== 'object' || Array.isArray(c))) return `"chapters" must be ${shape}`
  }
  const missing = keys.filter(k => r[k] === undefined || r[k] === null || (typeof r[k] === 'string' && !r[k].trim()))
  if (missing.length) return `the result has no ${missing.map(k => `"${k}"`).join(', ')}; give ${missing.length > 1 ? 'them' : 'it'} in step_done's result`
  const inPaths = new Set(p.steps.flatMap(s => (isList(s.writes) ? s.writes : []).flatMap(f => holesIn(f))))
  for (const k of keys) {
    if (inPaths.has(k) && !(typeof r[k] === 'string' && NAME_RE.test(r[k]) && r[k].length <= 60)) return `"${k}" names a file, so it must be a short slug in lower case letters, digits and dashes, like "screen-shake" (got ${JSON.stringify(r[k]).slice(0, 80)})`
  }
  return null
}

// A "writes" path with a * in its file name (content/data/*.json) stands for every file it matches in that one
// folder: the engine saves them all before the step, and an undo puts them back and deletes the ones it made (F227
// review: the content steps' tables, one file per table, weren't put back).
export const isPattern = f => String(f).includes('*')
export function matchesPattern(pattern, path) {
  const at = pattern.lastIndexOf('/')
  const folder = pattern.slice(0, at + 1)
  if (!String(path).startsWith(folder)) return false
  const name = String(path).slice(folder.length)
  const re = new RegExp(`^${pattern.slice(at + 1).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
  return re.test(name)
}

// A step's "writes" paths with their {holes} filled. A path whose hole isn't a slug, or that ends up
// outside the project, is left out: the engine never saves or deletes it.
export function writesOf(step, vars) {
  const out = []
  for (const f of isList(step.writes) ? step.writes : []) {
    let ok = true
    const path = f.replace(/\{(\w+)\}/g, (m, k) => {
      const v = vars[k]
      if (typeof v === 'string' && NAME_RE.test(v) && v.length <= 60) return v
      ok = false
      return m
    })
    if (ok && isSafePath(path)) out.push(path)
  }
  return out
}

// F229 review fix 1: what a step wrote, for a change the creative asks for after it finished: its own "writes" and those
// of the steps that write its results down (a talk step's answers reach the GDD or the rulebook through the script step
// after it). Fixed paths only, never the project page (rebuilt) or the research reports.
export function stepWrites(p, step, vars) {
  const after = (Array.isArray(p && p.steps) ? p.steps : []).filter(s => s && Array.isArray(s.needs) && s.needs.includes(step.id) && s.kind === 'script')
  return [...new Set([step, ...after].flatMap(s => writesOf(s, vars)))].filter(f => !isPattern(f) && !/project-page\.html$/.test(f) && !/^\.planning\/research\//.test(f))
}

// A flow's args: like fillDeep, but a value that is one whole hole ("{assumptions}") gets the result
// itself, so a list or an object reaches the workflow as a list or an object, not as text.
export function fillArgs(v, vars) {
  if (typeof v === 'string') {
    const whole = v.match(/^\{(\w+)\}$/)
    // (null = the step that gives it was skipped by a wrap-up: the workflow gets null, not the text "{hole}")
    if (whole && vars[whole[1]] === null) return null
    if (whole && typeof vars[whole[1]] === 'object') return JSON.parse(JSON.stringify(vars[whole[1]]))
    return fill(v, vars)
  }
  if (Array.isArray(v)) return v.map(x => fillArgs(x, vars))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillArgs(x, vars)]))
  return v
}

// Fills {name}-style holes from the step results and extra values.
export function fill(text, vars) {
  // (a null result, from a step skipped by a wrap-up, fills in as nothing)
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : vars[k] === null ? '' : String(vars[k])))
}

export function fillDeep(v, vars) {
  // (F215: a command's argument that is one whole hole holding a list or an object goes as JSON, never "[object Object]":
  // the bug pipeline's matching places reach bugs.mjs as the list itself)
  const whole = typeof v === 'string' ? v.match(/^\{(\w+)\}$/) : null
  if (whole && vars[whole[1]] && typeof vars[whole[1]] === 'object') return JSON.stringify(vars[whole[1]])
  if (typeof v === 'string') return fill(v, vars)
  if (Array.isArray(v)) return v.map(x => fillDeep(x, vars))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillDeep(x, vars)]))
  return v
}

// A refused question that a person refused (Esc, or "no" on the box): Claude Code's fixed wording for a
// tool use the user rejected. Only other refusals mean nobody can answer in this session.
export function isPersonDeclining(res) {
  // (the whole result is read: which field carries the words isn't in the mod docs)
  const text = JSON.stringify(res ?? '')
  return /doesn't want to proceed|tool use was rejected|user rejected tool use|interrupted by user/i.test(text)
}

// ---- Asking only through the question box (F228 task 3; discover-live-review-2026-11-09.md S3 and #20b) ----
// F247: what Claude is told when it reaches for Claude Code's own question box in a BMUZ project.
export const ASK_REFUSAL = `BMUZ engine: BMUZ asks with its own card, never AskUserQuestion. To ask the creative something, say the script's line (${'mcp__bmuz__say'} {"line": "<id>"}); a question the script doesn't have goes in one short plain line, and their reply comes in the chat.`
// Every live talk step is told this, whatever its craft note says.
export const ASK_RULE = 'Asking: every question to the creative goes through AskUserQuestion (their own words go in its "Other"). Never ask anything in plain text: the creative doesn\'t see it as a question and the run waits (a live run stalled 18 minutes on one). Nothing they must read goes in plain text in the same turn as the question box: the box covers it. Put it inside the question or the options\' descriptions, with at most one short line before the box. A turn of a talk step ends only with the box answered and more to do, or with step_done. Options: only real answers, two is fine, never filler. Never an option that only means "I\'ll type or paste it" (picking an option ends the question with nothing typed). Links, notes or any long text: never the box — ask in one short line as your whole reply and end your turn; their next chat message is the answer: every link or path in it is material, one item each; "never mind" means none. (The box\'s own "Type something." field is easy to miss and paste doesn\'t reach it until it\'s selected — live look 2026-11-10.) Anything that asks them to put files in this folder gives the folder\'s full path, so they can find it. If the creative closes the box without an answer (Esc, or "Type something." sent empty — the same thing to you), write ONE short line: "Nothing came through. Paste it as your next message, or say carry on." and end your turn; their next message is the answer. Never repeat it. Judge every reply before you use it (F245): an answer, a correction, or asked back — a question back, "I don\'t understand", "what am I answering?". Asked back is no answer: store nothing from it, rethink what you asked, answer them in your own words showing the thing it is about, and ask again in new words; never the same question restated.'
export const MAX_NUDGES = 2

// The question a message asks in plain text (one of its last lines ending in "?"), or null.
export function plainQuestion(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-8)
  for (let i = lines.length - 1; i >= 0; i--) if (/\?\s*["'”’)*_]*\s*$/.test(lines[i])) return lines[i].replace(/^[-*>\d.)\s]+/, '').slice(0, 200)
  return null
}

// What the engine says when a live talk step's turn ends with neither the box nor step_done (the run would wait for a
// message the creative doesn't know to type). n = nudges already sent for this try; null once MAX_NUDGES are used
// (the watchdog then covers it, as before).
export function nudgeFor(step, answer, n = 0) {
  if (n >= MAX_NUDGES) return null
  const q = plainQuestion(answer)
  const head = `BMUZ engine — this message comes from the BMUZ engine, not the creative (step "${step.id}").`
  return q
    ? `${head} The last message asked "${q}" in plain text, where the creative can miss it and the run waits. Ask it again with AskUserQuestion (their own words go in "Other"), with nothing else written outside the box.`
    : `${head} The turn ended without the question box or step_done, so the run would wait. Carry on with the step: ask with AskUserQuestion, or call ${ENGINE_TOOL} if it's finished.`
}

// The assistant's plain text in the current turn so far: every assistant message after the last real prompt (a user
// message that isn't only tool results). rows = $.session.messages()'s rows.
export function turnText(rows) {
  const out = []
  for (let i = (Array.isArray(rows) ? rows.length : 0) - 1; i >= 0; i--) {
    const m = rows[i]
    if (!m) continue
    if (m.role === 'user' && !(Array.isArray(m.toolResults) && m.toolResults.length)) break
    if (m.role === 'assistant' && typeof m.text === 'string' && m.text.trim()) out.unshift(m.text.trim())
  }
  return out.join('\n')
}

// Is there more plain text before a question box than one short line? Returns the refusal's words, or null.
// What came before the card at the end of a turn's text: the text less the card's own lines (as many as it has).
function cutCard(text, card) {
  const n = card.split(/\r?\n/).filter(l => l.trim()).length
  const rows = text.split(/\r?\n/)
  let seen = 0
  let i = rows.length
  while (i > 0 && seen < n) { i -= 1; if (rows[i].trim()) seen += 1 }
  return rows.slice(0, i).join('\n').trim()
}

// card (F236): the engine's own step card handed out with this box. It is short by its make (one line per part, three at
// most), so when the turn's text ends with it, it is not counted: what came before it may be one short line.
export const CARD_BEFORE = { chars: 160, lines: 1 }
export function hiddenTextProblem(text, card = '') {
  let t = String(text || '').trim()
  const c = String(card || '').trim()
  if (c && plainWords(t).endsWith(plainWords(c))) {
    const before = cutCard(t, c)
    if (before.length <= CARD_BEFORE.chars && before.split(/\r?\n/).filter(l => l.trim()).length <= CARD_BEFORE.lines) return null
  }
  const lines = t.split(/\r?\n/).filter(l => l.trim()).length
  if (t.length <= 300 && lines <= 3) return null
  return `BMUZ engine: ${lines} line${lines === 1 ? '' : 's'} of plain text (${t.length} characters) came before this question box in the same turn, and the box covers them: the creative can't read them (live run: "i don't see 5 research questions that you're referring to"). Ask again with everything they need to read inside the question or the options' descriptions, and at most one short line before the box.`
}

// An option that stands in for typing ("I'll paste the link", "Write it here instead", "It's in Drive — paste it in
// Other"): picking it ends the question with nothing typed, so the creative is asked again and again (live look
// 2026-11-10: four screens of "I'll paste it", never a field to paste into). The box's own "Type something" is the
// only place to type. questions = AskUserQuestion's input.questions. Returns the refusal's words, or null.
const TYPE_WORD = '(paste|type|write|enter|drop|give|share|send)'
const FAKE_LABEL = [
  new RegExp(`\\b(i'?ll|i will|let me|i can|i want to)\\s+(just\\s+)?${TYPE_WORD}\\b`, 'i'),
  /^\s*(paste|type|write)\b/i,
  new RegExp(`\\b${TYPE_WORD}\\s+(it|them|that|the\\s+\\w+|a\\s+\\w+|my\\s+\\w+)\\s+(here|in|instead)\\b`, 'i'),
]
const FAKE_DESC = /\b(paste|type|write|enter)\b[^.]*\b(in|into)\s+["'“‘]?(other|type something)\b/i
export function fakeTypeOptionProblem(questions) {
  for (const q of Array.isArray(questions) ? questions : []) {
    for (const o of Array.isArray(q && q.options) ? q.options : []) {
      const label = String((o && o.label) || '')
      const desc = String((o && o.description) || '')
      if (FAKE_LABEL.some(r => r.test(label)) || FAKE_DESC.test(desc)) {
        return `BMUZ engine: the option "${label}" stands in for typing, but picking an option ends the question with nothing typed — the creative gets asked again and never gets a field to paste into (live look: four screens of "I'll paste it"). Drop that option: the box's own "Type something." takes a short answer and "Chat about this" a long or pasted one (links, notes). Keep only options that are real answers — two is fine, no filler.`
      }
    }
  }
  return null
}

// A question box with fewer than 2 or more than 4 options: Claude Code refuses it for its shape (live run 2026-11-10
// 14:37, Ideate's gaps: "fewer than 2 options"). The engine says so first, plainly. A question with no options list
// is left to Claude Code's own check. Returns the refusal's words, or null.
export function optionCountProblem(questions) {
  for (const q of Array.isArray(questions) ? questions : []) {
    const opts = q && q.options
    if (!Array.isArray(opts)) continue
    if (opts.length < 2 || opts.length > 4) {
      const what = String((q && (q.header || q.question)) || 'a question').slice(0, 80)
      return `BMUZ engine: "${what}" has ${opts.length} option${opts.length === 1 ? '' : 's'}; the question box takes 2 to 4 real options. ${opts.length < 2 ? 'With only one way forward there is nothing to choose: take it, say so in one line, and carry on (no filler second option).' : 'Keep the 4 that matter most.'} Ask the other questions again on their own.`
    }
  }
  return null
}

// What a refused question box means (F231, live run 2026-11-10: a shape refusal was read as "nobody is here", so the
// rest of Ideate and all of Define ran unattended). Only a refusal saying the tool can't be used in this session
// (a background session lists it but refuses it: headless check 15) means nobody can answer. A shape refusal
// (InputValidationError: too few options, too many) and any other refusal is a failed ask: Claude reads it and asks
// again. res = the tool's result.
export function isShapeRefusal(res) {
  return /InputValidationError|too_small|too_big|invalid_type|Too (small|big): expected/i.test(JSON.stringify(res ?? ''))
}
export function isNobodyToAsk(res) {
  if (isShapeRefusal(res)) return false
  return /not available in this session|(isn'?t|is not|not) available|unavailable|non-?interactive|no (one|user|person) (is )?(here |available )?to (answer|ask)|nobody (is )?(here|available) to|can(not|'t) ask (the )?(user|person)/i.test(JSON.stringify(res ?? ''))
}

/// ---- Free answers: "your next message is the answer" (F228's ask for links, generalised in F232 task 2) ----
// The question box's only text field is its last row, "Type something.": easy to miss, and paste doesn't reach it
// until it's selected (live looks 2026-11-10). So every free question is a script "free" line: Claude writes it as its
// whole reply and ends the turn; state.ask marks it open (no nudge, no watchdog stall, kept across a new window); the
// creative's next chat message is the answer. The ask for links (ideate.material) is one of them ("never mind" = none).
export const LINKS_LINE = 'ideate.material'

// The engine's own tool rows in the transcript, as one dim line instead of their raw JSON (F231, live look: "bmuz -
// ask_paste (MCP) { open: true, say: … }"). null = not the engine's tool, or a refusal (its reason is shown as is).
export function toolRowLabel(tool, output, isErrored) {
  if (isErrored) return null
  if (tool === ENGINE_TOOL) return /^\s*"?Not done/.test(typeof output === 'string' ? output : JSON.stringify(output ?? '')) ? 'BMUZ · step not done yet' : 'BMUZ · step recorded'
  if (tool === SAY_TOOL) return 'BMUZ · script line'
  if (tool === BUG_TOOL) return 'BMUZ · bug logged'
  if (tool === RESEARCH_TOOL) return 'BMUZ · research'
  return null
}

// The open free question, when it belongs to the step that is running now; else null (a finished or undone step's is
// stale). { step, line, text }
export function askOpen(state) {
  const p = state && state.ask
  return p && state.status === 'working' && p.step === state.current ? p : null
}

// F241: the sketch waiting for ➤ Send to Claude, when it belongs to the step running now: { step, sketch, notes, got }
export function sketchWaiting(state) {
  const w = state && state.sketchWait
  return w && state.status === 'working' && w.step === state.current ? w : null
}

// "never mind" as typed: any case, trimmed, with or without quotes and a closing stop ("Never mind.", '"never mind"').
export function isNeverMind(text) {
  const t = String(text || '').trim().replace(/^["'“‘]+|["'”’]+$/g, '').replace(/[.!]+$/, '').replace(/^["'“‘]+|["'”’]+$/g, '').trim().toLowerCase()
  return t === 'never mind' || t === 'nevermind'
}

// F235 task 10 (sirius-live4, 11:20: "I think whenever you /exit" saved as the answer to define.scope.someday): Claude
// Code runs a command only when it starts an empty message; typed after other words it is sent as a plain message. A
// message that is or ends with a command ("/exit", "/clear", "/bmuz:define") is never an answer. Returns the command,
// or null. A slash inside words ("and/or", a path, a link, "50/50") is not a command: the command stands alone at the end.
export function endsWithCommand(text) {
  const m = String(text || '').match(/(?:^|\s)(\/[a-z][a-z0-9_-]*(?::[a-z0-9_-]+)?)\s*$/i)
  return m ? m[1] : null
}

// What Claude is told beside such a message: no answer, the question (if any) still open.
export function commandNote(command, open) {
  return `BMUZ engine: this message ends with the command "${command}", typed after other words, so Claude Code sent it as a plain message and the command did not run. It is not an answer${open ? ` to "${open.line}": that question is still open` : ''}. Tell the creative in one short line that a command only runs when it is typed alone at the start of an empty message${open ? ', then end your turn (their next message is the answer)' : ''}.`
}

// F235 task 8: "Chat about this" picked in a question box. Claude Code answers the call with an error result: "The user
// wants to clarify these questions. … Start by asking them what they would like to clarify." (read in a headless run's
// transcript, .scratch/bmuz-define-test). Their answer is their next chat message: a long one, a paste, links.
export function isChatInstead(res) {
  return /user wants to clarify these questions/i.test(JSON.stringify(res ?? ''))
}
export const CHAT_LINE = 'any.chat'
// What Claude is told beside that result (it overrides Claude Code's "start by asking them what to clarify").
export function chatNote(line, words) {
  return `BMUZ engine: the creative picked "Chat about this": their answer to "${line}" comes as their next chat message (a long answer, a paste, links), and the engine takes it as the answer. Don't ask what they want to clarify and don't ask the question again: ${words ? `write exactly this line as your whole reply — ${words} — and end your turn.` : 'write one short line inviting them to type or paste it, and end your turn.'}`
}

// What Claude is told beside the creative's answer (prompt context: the creative never sees it).
export function answerNote(ask, text) {
  if (ask && ask.line === LINKS_LINE) {
    return isNeverMind(text)
      ? 'BMUZ engine: the creative said "never mind" to sharing links: carry on with the step with no material from this ask (no links, files or pasted text).'
      : 'BMUZ engine: this message answers your ask for links: take every link and path in it as their material (one item per link or path), and any other text as pasted text, exactly as given.'
  }
  const q = plainWords(ask ? ask.text : '')
  return `BMUZ engine: this message is the creative's answer to the script line "${ask ? ask.line : '?'}" ("${q.slice(0, 80)}${q.length > 80 ? '…' : ''}"). Their own words, exactly: use them, then carry on with the step.`
}

// The line a talk step's notes get when it starts again (a new window, "bmuz go") with its question still open.
export function askResumeLine(ask) {
  return `Your question (script line "${ask.line}") is still open: write exactly this as your whole reply and end your turn — ${ask.text}`
}

// The text of a question box's answer, whatever field carries it (the mod docs don't fix the result's shape).
export function answerText(res) {
  if (res == null) return ''
  if (typeof res === 'string') return res
  for (const k of ['text', 'result', 'content', 'value']) {
    const v = res[k]
    if (typeof v === 'string' && v.trim()) return v
    if (Array.isArray(v)) {
      const t = v.map(x => (typeof x === 'string' ? x : x && typeof x.text === 'string' ? x.text : '')).join('\n')
      if (t.trim()) return t
    }
    if (v && typeof v === 'object') { const t = answerText(v); if (t) return t }
  }
  return JSON.stringify(res)
}

// ---- F245: a reply that asks back is not an answer (Sirius Smugglers, Design 3.2 The Rulebook, 2026-12-07: "what
// question am I answering?" typed into a bare "Is that right?" was stored as the answer, twice, and Claude's reworded
// box was refused. Muzzy: "you're on rails, when I want you to be on rails with a flexible brain.") Every reply in the
// creative's own words is sorted by Claude before the engine stores it: an answer, a correction, or asked back (a
// question, "I don't understand", "what am I answering?"). The engine holds the reply until the ruling comes: the
// sorting is judgement, the hold is code. A picked option is one of the script's own answers, so the engine sorts it
// itself (ruling "option"): an answer by construction. ----
export const RULINGS = ['answer', 'correction', 'asked back']
export const ASKED_BACK = 'asked back'
// The longest question of Claude's own a reworded box takes (the thing it checks is shown beside it, on top of this).
export const REWORD_MAX = 400

// What came back for each box asked: [{ line, text, option }]. option: one of the box's own options was picked (its
// label, or "label — description"; for "pick any", every part a label). Anything else is their own words. A reply the
// engine can't read for a box is their words too (held for a ruling, never taken as an answer).
// asked = the boxes this call asked ({ id, box }); questions = AskUserQuestion's input.questions; res = its result.
export function boxReplies(asked, questions, res) {
  const t = answerText(res)
  const list = Array.isArray(asked) ? asked : []
  const qs = Array.isArray(questions) ? questions : []
  const raw = list.map(b => {
    const q = qs.find(x => x && plainWords(x.question) === plainWords(b.box && b.box.question))
    return String(q ? q.question : (b.box && b.box.question) || '')
  })
  // (F245 fix 6: a box that shows what it checks has a question of several lines, and how Claude Code echoes it isn't
  // known — as written, with its line breaks run into spaces, or with them written "\n". Read it as written when every
  // question is found that way; else read the whole reply with line breaks and spacing evened out, both sides.)
  const find = (text, q) => (q ? text.indexOf(`"${q}"="`) : -1)
  let text = t
  let qsAt = raw
  if (raw.some(q => find(t, q) < 0)) {
    const flat = s => String(s).replace(/\\n/g, ' ').replace(/\s+/g, ' ')
    text = flat(t)
    qsAt = raw.map(flat)
  }
  const at = qsAt.map(q => find(text, q))
  return list.map((b, i) => {
    if (at[i] < 0) return { line: b.id, question: raw[i], text: t.trim(), option: false }
    const from = at[i] + qsAt[i].length + 4
    const after = at.filter(x => x > at[i])
    let v
    if (after.length) v = text.slice(from, Math.min(...after)).replace(/"\s*,?\s*$/, '')
    else { const rest = text.slice(from); const j = rest.lastIndexOf('"'); v = j >= 0 ? rest.slice(0, j) : rest }
    v = v.trim()
    const opts = (b.box && b.box.options) || []
    const isLabel = x => opts.some(o => plainWords(o.label) === plainWords(x) || plainWords(`${o.label} — ${o.description}`) === plainWords(x))
    const option = !!v && (isLabel(v) || (!!(b.box && b.box.multiSelect) && allLabels(plainWords(v), opts.map(o => plainWords(o.label)))))
    return { line: b.id, question: raw[i], text: v, option }
  })
}
// (F245 fix 7) "Pick any" answers: the picked labels joined with ", ". A label may hold a comma itself ("Art, music"),
// so the answer is read label by label, whole labels only, never split on its commas.
function allLabels(s, labels) {
  if (!s) return false
  return labels.filter(Boolean).some(l => s === l || (s.startsWith(`${l},`) && allLabels(s.slice(l.length + 1).trim(), labels)))
}
export const needsRuling = replies => (Array.isArray(replies) ? replies : []).some(r => !r.option)

// A ruling as Claude sends it: one of RULINGS for the whole reply, or { "<line>": ruling } for each of its lines.
// Returns { byLine } or { why }.
export function readRuling(reply, ruling) {
  if (!reply || !Array.isArray(reply.lines) || !reply.lines.length) return { why: 'BMUZ engine: no reply waits for a ruling here. Carry on with the step.' }
  const norm = v => String(v ?? '').trim().toLowerCase().replace(/[-_\s]+/g, ' ').replace(/^askedback$/, ASKED_BACK)
  const bad = v => `BMUZ engine: a ruling is "answer" (it answers the question), "correction" (it corrects what was shown) or "asked back" (a question, "I don't understand", "what am I answering?": it answers nothing), not ${JSON.stringify(v)}.`
  if (ruling && typeof ruling === 'object' && !Array.isArray(ruling)) {
    const byLine = {}
    for (const [line, v] of Object.entries(ruling)) {
      if (!reply.lines.includes(line)) return { why: `BMUZ engine: "${line}" isn't a line of the reply that waits (${reply.lines.map(l => `"${l}"`).join(', ')}).` }
      if (!RULINGS.includes(norm(v))) return { why: bad(v) }
      byLine[line] = norm(v)
    }
    const left = reply.lines.filter(l => !byLine[l])
    if (left.length) return { why: `BMUZ engine: rule every line of the reply: ${left.map(l => `"${l}"`).join(', ')} has no ruling.` }
    return { byLine }
  }
  if (!RULINGS.includes(norm(ruling))) return { why: bad(ruling) }
  return { byLine: Object.fromEntries(reply.lines.map(l => [l, norm(ruling)])) }
}

// While a reply waits for its ruling, nothing may store it or move past it: no box, no line, no write, no step_done.
// The ruling itself (say with "ruling") and reading pass. Returns the refusal's words, or null.
export function rulingHold(state, tool, input = {}) {
  const r = state && state.reply
  if (!r || state.status !== 'working' || r.step !== state.current) return null
  if (tool === SAY_TOOL && input && input.ruling !== undefined) return null
  if (![SAY_TOOL, ENGINE_TOOL, 'AskUserQuestion', ...WRITE_TOOLS].includes(tool)) return null
  return `BMUZ engine: the creative's reply to ${r.lines.map(l => `"${l}"`).join(', ')} isn't sorted yet, so nothing is stored and nothing moves on. Rule it first: ${SAY_TOOL} with {"ruling": "answer" | "correction" | "asked back"} (a "line" may come in the same call).`
}

// What Claude is told beside a reply in their own words (the creative never sees it).
export function rulingNote(reply) {
  const words = String(reply && reply.text || '')
  const links = reply && reply.lines && reply.lines.includes(LINKS_LINE)
  return `BMUZ engine: the creative answered ${reply.lines.map(l => `"${l}"`).join(', ')} in their own words: "${plainWords(words).slice(0, 200)}${plainWords(words).length > 200 ? '…' : ''}". Nothing is stored yet. Judge it before anything else, then call ${SAY_TOOL} with {"ruling": …}: "answer" (it answers the question), "correction" (it corrects what you showed), or "asked back" (a question back, "I don't understand", "what am I answering?": it answers nothing). Asked back: nothing is stored as their answer and the step stays open; ${reply.via === 'box' || reply.box ? `in the same call you may ask the same box again reworded — "line", "slots" and "reword": your own question, naming and showing the thing it is about (the options stay the script's)` : 'reply in your own words, short, showing the thing it is about, and end your turn: the question stays open and their next message is the answer'}.${links ? ' (This is the ask for links: an answer\'s links and paths are their material, one item each; "never mind" means none.)' : ''}`
}

// The ruling applied: the lines answered (stored by the caller, in the journal) and the lines asked back (nothing
// stored; a box line may then be reworded; a free question or a wait is open again). Returns { state, answered,
// askedBack: [{ line, words }] }.
export function applyRuling(state, ruling) {
  const reply = state && state.reply
  const read = readRuling(reply, ruling)
  if (read.why) return { state, answered: [], askedBack: [], why: read.why }
  const answered = reply.lines.filter(l => read.byLine[l] !== ASKED_BACK)
  const back = reply.lines.filter(l => read.byLine[l] === ASKED_BACK)
  const wordsOf = line => {
    const r = (reply.replies || []).find(x => x.line === line)
    return String(r ? r.text : reply.text || '').trim()
  }
  // (F245 fix 2: each box is its line AND what it is about — its key, boxKey — so "Is Hidden information right?" asked
  // back is cleared only by that box answered, never by "Is Keywords right?")
  const keyOf = line => {
    const b = (reply.asked || []).find(x => x.id === line)
    return String((b && b.key) || reply.key || '')
  }
  const answeredBoxes = answered.map(line => ({ line, key: keyOf(line) }))
  const kept = clearAskedBack(state, answeredBoxes)
  const items = kept.askedBack && kept.askedBack.step === reply.step ? [...kept.askedBack.items] : []
  // (a box line — asked in a box, or a box opened as "Chat about this" — is reworded; a free question or a wait opens again)
  const boxLine = (!reply.ask || !!reply.box) && !reply.card
  // (asked back again on the same box: one record, with their latest words)
  if (boxLine) for (const line of back) {
    const i = items.findIndex(x => x.line === line && x.key === keyOf(line))
    const item = { line, key: keyOf(line), words: wordsOf(line) }
    if (i >= 0) items[i] = item
    else items.push(item)
  }
  const next = { ...state, reply: null, askedBack: items.length ? { step: reply.step, items } : null }
  if (back.length && !boxLine && reply.ask && !reply.card) next.ask = reply.ask
  return { state: next, answered, answeredBoxes, askedBack: back.map(line => ({ line, words: wordsOf(line) })), byLine: read.byLine }
}

// (F245 fix 2) What a box is about, as a key: its question in the script's words with its slots filled, without what
// it shows (a section whose lines changed after "Change something" is still the same box). rendered = renderLine's.
export function boxKey(rendered) {
  const s = plainWords(rendered && (rendered.ask ?? (rendered.box && rendered.box.question)) || '').toLowerCase()
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

// The box lines of the step running now that the creative asked back and haven't answered since.
export function askedBackOpen(state) {
  const a = state && state.askedBack
  return a && a.step === state.current && Array.isArray(a.items) ? [...new Set(a.items.map(x => x.line))] : []
}
// The ask-back on record for this box (its line and key) in the step running now, or null.
export function askedBackFor(state, line, key) {
  const a = state && state.askedBack
  return (a && a.step === state.current && Array.isArray(a.items) && a.items.find(x => x.line === line && x.key === String(key || ''))) || null
}
// Boxes answered (a picked option, or a ruled answer — [{ line, key }]): no longer asked back.
export function clearAskedBack(state, boxes) {
  const a = state && state.askedBack
  if (!a || !Array.isArray(a.items)) return state
  const left = a.items.filter(x => !(boxes || []).some(b => b && b.line === x.line && String(b.key || '') === x.key))
  return { ...state, askedBack: left.length ? { ...a, items: left } : null }
}
// F247: step_done while the step's card waits for the creative (open, or closed with lines unanswered, or a typed answer
// still being read): refused. (A wrap-up is the creative's choice, and passes.)
export function cardHold(state) {
  const c = cardHeld(state)
  if (!c || c.kind !== 'step') return null
  if (!cardLeft(c) && c.mode !== 'reading' && c.mode !== 'review') return null
  const line = c.lines[c.i] || c.lines[0]
  return `BMUZ engine: BMUZ's card ("${line.header}") still waits for the creative's answer${c.mode === 'closed' ? ' (they closed it; "bmuz go" brings it back)' : ''}, so the step isn't finished. End your turn: their answer comes back with what to do.`
}
// step_done while a box is asked back: the step stays open until it is asked again and answered.
export function askedBackHold(state) {
  const open = askedBackOpen(state)
  if (!open.length) return null
  const first = state.askedBack.items[0]
  return `BMUZ engine: the creative asked back on ${open.map(l => `"${l}"`).join(', ')} ("${String(first.words).slice(0, 120)}"), so it isn't answered and the step isn't finished. Ask it again with its question reworded ({"line": "${first.line}", "slots": {…} as before, "reword": "<your question>"}) and take their answer first.`
}

// The reworded box (F245 task 2): Claude's own question in place of the script's, with what the box checks still shown
// as the script places it; header, options (labels and descriptions, in order) and "pick any" stay the script's, word
// for word — the engine reads its answers by them (a "next, …" pick, a gate's approve, a line that follows), and no
// code can check that reworded options mean the same. rendered = renderLine's box result. Returns { box } or { why }.
export function rewordBox(rendered, reword) {
  const w = String(reword ?? '').trim()
  if (!w) return { why: 'BMUZ engine: "reword" is the question in your own words: naming and showing what it is about.' }
  if (w.length > REWORD_MAX) return { why: `BMUZ engine: the reworded question is too long (${w.length} characters; at most ${REWORD_MAX}). Keep it to the question and what it is about: what the box checks is shown with it already.` }
  const ask = rendered.ask ?? rendered.box.question
  // (F245 fix 5: case, punctuation and the shown thing pasted in don't make new words)
  const bare = s => plainWords(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const own = rendered.show ? bare(w).replace(bare(rendered.show), ' ').replace(/\s+/g, ' ').trim() : bare(w)
  if (own === bare(ask) || bare(w) === bare(rendered.box.question)) return { why: 'BMUZ engine: that is the script\'s question in the same words. They asked back because it didn\'t say what it is about: restating it won\'t help. Ask it your own way, naming and showing the thing.' }
  const show = rendered.show || ''
  const question = show && !plainWords(w).includes(plainWords(show)) ? withShown(w, show, rendered.showFirst) : w
  return { box: { ...rendered.box, question } }
}

// The engine's message when a turn ends with a reply still unsorted. null once MAX_NUDGES are used.
export function rulingNudge(step, reply, n = 0) {
  if (n >= MAX_NUDGES || !reply) return null
  return `BMUZ engine — this message comes from the BMUZ engine, not the creative (step "${step.id}"). ${rulingNote(reply)}`
}

// Plan mode's own moves: loading and calling ExitPlanMode, and writing its plan file
// (~/.claude/plans/*.md, outside the project). A mod can't switch plan mode off, so the engine lets
// these through and nothing else; the work itself still waits for the step's own tools
// (live check L4: Claude couldn't even hand in its plan).
export function isPlanModeMove(call) {
  if (call.tool === 'ExitPlanMode' || call.tool === 'EnterPlanMode') return true
  const input = call.input || {}
  if (call.tool === 'ToolSearch') return /^select:\s*(ExitPlanMode|EnterPlanMode)\s*$/.test(String(input.query || ''))
  if (call.tool === 'Write' || call.tool === 'Edit') return /[\\/]\.claude[\\/]plans[\\/][^\\/]+\.md$/.test(String(input.file_path || ''))
  return false
}

// Decides one tool call. Returns { allow: true } or { allow: false, why }.
// call = { tool, agentId?, input? }; opts.auto = an unattended run (nobody to answer).
export function judgeTool(p, state, call, opts = {}) {
  // (not in an auto run: leaving plan mode waits for a person's OK)
  if (!call.agentId && !opts.auto && isPlanModeMove(call)) return { allow: true }
  // Reading the saved hand-off card (cardPrompt) or a script step's shown file (showPrompt) is always allowed: the
  // engine asks for them between steps.
  if (!call.agentId && call.tool === 'Read' && /[\\/]\.bmuz[\\/]last-(card|shown)\.md$/.test(String((call.input || {}).file_path || ''))) return { allow: true }
  if (opts.auto && call.tool === 'AskUserQuestion') {
    return { allow: false, why: `BMUZ engine: auto run, nobody is here to answer. Don't ask: pick the sensible default, add {"question": "...", "picked": "..."} to the "asks" list in ${ENGINE_TOOL}'s result, and carry on.` }
  }
  // F247: BMUZ asks with its own card, in every BMUZ project, whatever the state (Muzzy 2026-12-14, on Claude's built-in
  // box: "I'd rather just type directly to claude than use that current built-in box")
  if (call.tool === 'AskUserQuestion') return { allow: false, why: ASK_REFUSAL }
  // F215: the creative may step in with a bug at any moment (between steps, at a gate, during a helper's run): the report
  // is a side trip that leaves the step's record as it was (the motor writes it through bugs.mjs).
  if (call.tool === BUG_TOOL && !call.agentId) return { allow: true }
  // F216: so may a new idea, noted on the roadmap's Ideas (Develop)
  if (call.tool === IDEA_TOOL && !call.agentId) return { allow: true }
  // F234: "already decided" and "reopen" are step-ins too (the motor checks what each may touch)
  if ((call.tool === DECIDED_TOOL || call.tool === REOPEN_TOOL) && !call.agentId) return { allow: true }
  // F241 task 9: so is a change to the order of work (the motor checks it keeps the hard rules)
  if (call.tool === PLAN_TOOL && !call.agentId) return { allow: true }
  // F235 task 5: so is a decision or a cut said in passing (written into the GDD by the motor through gdd.mjs)
  if (call.tool === DECISION_TOOL && !call.agentId) return { allow: true }
  // F242: and the record check's rulings (asked for between steps, or when step_done is held for them)
  if (call.tool === RECORD_TOOL && !call.agentId) return { allow: true }
  // F229: a research flow's helper may run the source check's own link test (check-sources.mjs --dead '<url>' …), the
  // one command it needs before its report is checked; the plugin's path is outside the project, so it is let through
  // here, exactly that command, only while research runs (a research step, or the creative's own research).
  // (review fix 6) Whose helper is calling isn't known, so the two crews never run together: a flow step waits while the
  // creative's research runs, and that research waits for a flow step's helpers. A helper is the research's only while no
  // flow step is working.
  const curStep = stepById(p, state.current)
  const stepCrew = state.status === 'working' && curStep && curStep.kind === 'flow'
  const researchCrew = !!(opts.research && opts.research.status === 'running' && !stepCrew)
  if (call.agentId && call.tool === 'Bash' && isLinkCheck((call.input || {}).command, opts.root)) {
    if ((stepCrew && curStep.workflow === RESEARCH_FLOW) || researchCrew) return { allow: true }
  }
  // F229: research, callable anywhere. The creative's ask goes through the research tool at any moment (a talk step, an
  // open gate, between steps, while helpers work); its one Workflow call is the research flow (the motor pins its name and
  // args), and while it runs its helpers may search, read the web and write its own report. The step's record is
  // never touched. (A flow step whose own launch is still to come keeps its Workflow call.)
  if (call.tool === RESEARCH_TOOL && !call.agentId) return { allow: true }
  const r = opts.research
  if (r && r.status === 'launching' && call.tool === 'Workflow' && !call.agentId) {
    const cur = stepById(p, state.current)
    const stepLaunch = state.status === 'working' && cur && cur.kind === 'flow' && !(state.flow && state.flow.toolUseId)
    if (!stepLaunch) return { allow: true, rewriteResearch: true }
  }
  if (researchCrew && call.agentId) {
    if (RESEARCH_HELPER_TOOLS.includes(call.tool)) return { allow: true }
    if (call.tool === 'Write' && opts.dir && projectPath(opts.dir, (call.input || {}).file_path) === r.out) return { allow: true }
  }
  // (review fix 1) the creative's answer changes what a finished step wrote: Claude may change those files, this turn only
  const t = opts.tweak
  if (t && !call.agentId && ['Edit', 'Write', 'MultiEdit'].includes(call.tool) && opts.dir && t.files.includes(projectPath(opts.dir, (call.input || {}).file_path))) return { allow: true, researchTweak: true }
  // step_done only closes an open talk step; called between steps, it has nothing to finish.
  if (call.tool === ENGINE_TOOL && !call.agentId && !(state.status === 'working' && (stepById(p, state.current) || {}).kind === 'talk')) {
    return { allow: false, why: 'BMUZ engine: no talk step is open, so there is nothing to finish. End your turn; the engine starts the next step itself.' }
  }
  // Everything is open only before the pipeline starts and after it ends. Between steps (after a
  // step_done, an undo, a gate going back, a retry about to start) the engine owns the next move.
  if (state.status === 'done') return { allow: true }
  if (state.status === 'idle' && !state.current && state.finished.length === 0) return { allow: true }
  // F242 review fix 1: the record turn reads what it rules on. Between steps, while the engine asks for the record check's
  // rulings, the main chat may Read, Grep and Glob (never a helper; still no writes).
  if (!call.agentId && state.status === 'idle' && !state.current && state.recordAsk && RECORD_READ_TOOLS.includes(call.tool)) return { allow: true }
  if (state.status === 'idle') return { allow: false, why: `BMUZ engine: between steps; the engine starts the next one itself. End your turn (or the creative says "bmuz go").` }
  // F215: while a pipeline runs, a file Claude or a helper writes or edits stays inside the project and out of the
  // engine's own .bmuz folder, whatever tools the step allows (the bug pipeline writes tests and fixes code there).
  if (opts.dir && ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(call.tool)) {
    const target = (call.input || {}).file_path ?? (call.input || {}).notebook_path
    if (!projectPath(opts.dir, target)) return { allow: false, why: `BMUZ engine: ${call.tool} may only change files inside this project, and not in its .bmuz folder (${String(target ?? '').slice(0, 160)})` }
  }
  // F216: a Bash command (Develop's builder helper, Setup) stays inside the project too.
  if (opts.dir && call.tool === 'Bash') {
    const why = bashProblem(opts.dir, (call.input || {}).command)
    if (why) return { allow: false, why: `BMUZ engine: Bash stays inside this project while a pipeline runs, and this command ${why}: ${String((call.input || {}).command ?? '').slice(0, 160)}` }
  }
  const step = stepById(p, state.current)
  if (!step) return { allow: false, why: `BMUZ engine: no current step (state says ${state.current}); run /bmuz-doctor` }
  if (state.status === 'blocked') return { allow: false, why: `BMUZ engine: step ${step.id} is BLOCKED; nothing runs until the creative decides ("bmuz retry" for 2 more tries, or "bmuz undo" to go back)` }
  if (state.status === 'waiting') {
    if (call.tool === 'AskUserQuestion') return { allow: true }
    return { allow: false, why: `BMUZ engine: waiting at gate "${step.id}" for the creative; no tools until they answer` }
  }
  if (call.agentId) {
    const ok = step.kind === 'flow' && (step.agentTools || []).includes(call.tool)
    if (!ok) return { allow: false, why: `BMUZ engine: a helper may not use ${call.tool} in step ${step.id}` }
    const why = opts.dir && WRITE_TOOLS.includes(call.tool) ? helperWriteProblem(step, state.results || {}, opts.dir, call.input || {}) : null
    return why ? { allow: false, why } : { allow: true }
  }
  if (call.tool === ENGINE_TOOL) {
    return step.kind === 'talk' ? { allow: true } : { allow: false, why: `BMUZ engine: step ${step.id} is a ${step.kind} step; the engine finishes it itself` }
  }
  if (call.tool === 'Workflow' && step.kind === 'flow') {
    return { allow: true, rewriteWorkflow: true }
  }
  // F232: every talk step with script lines may say them (the motor checks which).
  if (call.tool === SAY_TOOL) return step.kind === 'talk' && step.lines ? { allow: true } : { allow: false, why: `BMUZ engine: step ${step.id} has no script lines to say` }
  if ((step.tools || []).includes(call.tool)) return { allow: true }
  return { allow: false, why: `BMUZ engine: step ${step.id} (${step.kind}) may use only ${(step.tools || []).join(', ') || 'no tools'}; ${call.tool} is out of order` }
}

// Security pass gap 5 (prompt injection, 2026-12-07): a helper's Write / Edit reaches only its own step's "writes" files
// (the creative's research already keeps to its one report, above). A step with no "writes" list keeps its helpers'
// old reach (Develop's builder edits source), unless they read the web: then they write nothing, so a poisoned page
// can never plant code or a package.json script that a later builder run executes.
export const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']
export const WEB_TOOLS = ['WebFetch', 'WebSearch']
export function helperWriteProblem(step, vars, dir, input) {
  const raw = input.file_path ?? input.notebook_path
  const target = projectPath(dir, raw)
  const shown = String(target || raw || '').slice(0, 160)
  if (isList(step.writes)) {
    const declared = writesOf(step, vars)
    if (target && declared.some(f => (isPattern(f) ? matchesPattern(f, target) : f === target))) return null
    return `BMUZ engine: a helper in step ${step.id} may only write ${declared.join(', ') || 'its own declared files (not known yet)'}, so ${shown} stays untouched.`
  }
  if ((step.agentTools || []).some(t => WEB_TOOLS.includes(t))) return `BMUZ engine: a helper that reads the web may not write files in step ${step.id}, because that step declares no "writes" list (${shown}).`
  return null
}

// Done-check. `look` = what the mod read: { result, files: { path: text|null } }.
export function doneCheck(step, vars, look) {
  const d = step.done
  if (!d) return { ok: true }
  if (d.type === 'result-has') {
    const v = look.result && look.result[d.key]
    return v ? { ok: true } : { ok: false, why: `the result has no "${d.key}"; give it in step_done's result` }
  }
  if (d.type === 'script-ok') {
    // look.ran = what the motor's run of the command gave: { exitCode, stdout }.
    if (!look.ran) return { ok: false, why: 'the check command did not run' }
    if (look.ran.exitCode === 0) return { ok: true }
    const said = String(look.ran.stdout || look.ran.stderr || '').trim()
    return { ok: false, why: `the check ${d.run.map(x => String(x).split('/').pop()).slice(0, 2).join(' ')} said: ${said.length > 600 ? said.slice(0, 600) + '…' : said || `exit ${look.ran.exitCode}`}` }
  }
  const path = fill(d.path, vars)
  if (!isSafePath(path)) return { ok: false, why: `${path} is outside the project; the engine won't read it` }
  const text = look.files ? look.files[path] : undefined
  if (text === null || text === undefined) return { ok: false, why: `${path} does not exist; the step must write it` }
  if (d.type === 'file-contains') {
    const want = fill(d.text, vars)
    return text.includes(want) ? { ok: true } : { ok: false, why: `${path} does not contain "${want}"` }
  }
  if (d.type === 'file-json-has') {
    try {
      const j = JSON.parse(text)
      return j[d.key] ? { ok: true } : { ok: false, why: `${path} has no "${d.key}"` }
    } catch (err) {
      return { ok: false, why: `${path} is not JSON` }
    }
  }
  return { ok: false, why: `unknown done-check type ${d.type}` }
}

// The command a "script-ok" done-check runs, holes filled (null = this check runs nothing).
export function checkRun(step, vars) {
  const d = step.done
  return d && d.type === 'script-ok' ? fillDeep(d.run, vars) : null
}

// The files a done-check needs read.
export function checkFiles(step, vars) {
  const d = step.done
  return d && d.path ? [fill(d.path, vars)].filter(isSafePath) : []
}

// How many retries a step gets: its own "retries", else MAX_RETRIES.
// The keys a step hands back: a talk step's results (and its result-has key), a script step's results (F216 review fix 11).
export function resultKeysOf(s) {
  if (!s) return []
  if (s.kind === 'talk') return [...(isList(s.results) ? s.results : []), ...(s.done && s.done.key ? [s.done.key] : [])]
  if (s.kind === 'script') return isList(s.results) ? s.results : []
  return []
}

// A script step's result: the "results" object of its last line of JSON, with every key it names. { result } or { error }.
export function scriptResults(step, stdout) {
  if (!isList(step && step.results)) return { result: null }
  const last = String(stdout || '').trim().split('\n').pop() || ''
  let j = null
  try { j = JSON.parse(last) } catch (err) { j = null }
  const r = j && j.results && typeof j.results === 'object' && !Array.isArray(j.results) ? j.results : null
  const missing = step.results.filter(k => !r || r[k] === undefined || r[k] === null)
  if (missing.length) return { error: `the script hands back ${missing.map(k => `"${k}"`).join(', ')} in its last line of JSON ({"results": {…}}), and it didn't: ${last.slice(0, 160)}` }
  return { result: Object.fromEntries(step.results.map(k => [k, r[k]])) }
}

export function retriesOf(step) {
  return step && Number.isInteger(step.retries) ? step.retries : MAX_RETRIES
}

// After a failed done-check: retry (up to the step's retries) or block.
export function onFail(state, step, why) {
  const n = (state.retries[step.id] || 0) + 1
  const retries = { ...state.retries, [step.id]: n }
  if (n > retriesOf(step)) {
    return { state: { ...state, retries, status: 'blocked', blocked: { step: step.id, why } }, action: 'block' }
  }
  return { state: { ...state, retries }, action: 'retry', attempt: n + 1 }
}

// A step passed: it joins the finished list with its result; its retry count starts over
// (so a later re-run, after an undo or a gate going back, gets its own 2 retries and checkpoint).
export function finish(state, step, result) {
  const retries = { ...(state.retries || {}) }
  delete retries[step.id]
  // (F234 review fix 3: the step's plan keeps the lines it said, so the stage's end lists what it never asked)
  const plan = state.asked && state.asked[step.id]
  const asked = plan ? { asked: { ...state.asked, [step.id]: { ...plan, said: state.said && state.said.step === step.id && Array.isArray(state.said.lines) ? state.said.lines : [] } } } : {}
  return {
    ...state,
    ...asked,
    finished: state.finished.includes(step.id) ? state.finished : [...state.finished, step.id],
    results: result ? { ...state.results, ...result } : state.results,
    resultsBy: result ? { ...(state.resultsBy || {}), [step.id]: result } : (state.resultsBy || {}),
    retries,
    flow: null, // a finished flow's launch record (and a "late" mark) must not follow the next step
    ask: null, // nor a talk step's open free question, its script boxes or its opening mark (F232)
    sketchWait: null, // (F241 review 3: nor a sketch waiting for ➤ Send to Claude)
    ...(state.againKept && state.againKept[step.id] ? { againKept: Object.fromEntries(Object.entries(state.againKept).filter(([id]) => id !== step.id)) } : {}),
    boxes: [],
    opened: null,
    said: null, // (the lines this step handed out, for its "must")
    waitFor: null, // (F236: what a wait in this step would wait for, and the box answered last)
    lastBox: null,
    reply: null, // (F245 fix 3: nor a reply waiting for its ruling, nor an ask-back — a wrap-up ends the step too)
    askedBack: null,
    back: state.back && state.back.step === step.id ? null : state.back || null,
    current: null,
    status: 'idle',
    startedAt: null,
  }
}

// The plain-words undo list: one line per finished step, newest first.
// Going back to before a step puts back the files it and every later step wrote (their `writes`)
// and runs them again. Changes outside `writes` (a commit, a push) are not undone; the line says so.
export function undoList(p, state) {
  const out = []
  state.finished.forEach((id, i) => {
    const s = stepById(p, id)
    if (!s) return
    const later = state.finished.slice(i).map(x => stepById(p, x)).filter(Boolean)
    const files = [...new Set(later.flatMap(x => writesOf(x, state.results || {})))]
    const untracked = later.filter(x => (x.kind === 'script' || x.kind === 'flow') && !(x.writes || []).length).map(x => x.id)
    const what = s.description ? `${s.id} (${s.description})` : s.id
    const byMaterial = state.entered && (state.entered.skipped || []).includes(id)
    let line = `go back to before "${what}"${byMaterial ? ' (answered by your material when this stage started)' : (state.skipped || []).includes(id) ? ' (skipped when you wrapped up)' : ''}`
    line += files.length ? `: puts back ${files.join(', ')}` : ': no files to put back'
    line += `; runs ${later.length === 1 ? 'that step' : `${later.length} steps`} again`
    if (untracked.length) line += `; anything ${untracked.join(', ')} changed outside its files stays as it is`
    out.unshift({ step: id, line, files, redo: later.map(x => x.id) })
  })
  return out
}

// Undo: back to before `stepId`. Returns { state, redo } (redo = the steps taken off, newest first,
// the order their checkpoints are put back in), or { error } in plain words.
export function undoTo(p, state, stepId) {
  if (state.status === 'working') return { error: `step "${state.current}" is still running; undo once it has finished or is BLOCKED` }
  const i = state.finished.indexOf(stepId)
  if (i < 0) return { error: `"${stepId}" isn't a finished step; pick one of: ${state.finished.join(', ') || 'none yet'}` }
  const redo = state.finished.slice(i).reverse()
  const dropped = dropSteps(state, new Set(redo))
  return { state: { ...dropped, againKept: {}, current: null, status: 'idle', startedAt: null, blocked: null }, redo }
}

// The creative's "try again" on a BLOCKED step: the block is lifted and the step gets 2 fresh retries.
export function unblock(state) {
  if (state.status !== 'blocked' || !state.blocked) return { error: 'nothing is BLOCKED' }
  const retries = { ...(state.retries || {}) }
  delete retries[state.blocked.step]
  return { state: { ...state, retries, status: 'idle', current: null, startedAt: null, blocked: null }, step: state.blocked.step }
}

export function begin(state, step, now) {
  const status = step.kind === 'gate' ? 'waiting' : 'working'
  // (the script lines handed out in this step, for its "must"; a restart of the same step keeps them)
  const said = state.said && state.said.step === step.id ? state.said : { step: step.id, lines: [] }
  // (F245: a reply waiting for its ruling and a box asked back belong to their step; another step starts without them)
  const reply = state.reply && state.reply.step === step.id ? state.reply : null
  const askedBack = state.askedBack && state.askedBack.step === step.id ? state.askedBack : null
  return { ...state, current: step.id, status, startedAt: now, said, ...(reply || state.reply ? { reply } : {}), ...(askedBack || state.askedBack ? { askedBack } : {}) }
}

// A talk step's "must" lines not handed out yet (state.said): step_done is refused, naming them, until each was said
// (headless design-garden 2026-11-11: Players & Opponents finished after its opening alone). null = fine.
// result: the step_done result — a "mustIf" line is a must when its result key says yes (F229 item 8: design-garden
// skipped Sketches' "Build them in this order?" though the list had sketches).
export function mustProblem(step, state, result = {}) {
  const had = state && state.said && state.said.step === step.id && Array.isArray(state.said.lines) ? state.said.lines : []
  const ifs = step.mustIf && typeof step.mustIf === 'object' ? Object.entries(step.mustIf).filter(([, when]) => isWanted({ when }, result || {})).map(([id]) => id) : []
  // (F234: a must whose answers the design document already holds — there, or confirmed with any.keep — is lifted)
  const plan = state && state.asked && state.asked[step.id]
  const lifted = plan && Array.isArray(plan.fields) ? liftedMusts(step, plan) : []
  const left = [...(isList(step.must) ? step.must : []), ...ifs].filter(id => !had.includes(id) && !lifted.includes(id))
  if (!left.length) return null
  const many = left.length > 1
  // (F234 review fix 3: an answer the document has but hasn't settled is confirmed, never dropped)
  const unsure = plan && Array.isArray(plan.fields) ? left.filter(id => plan.fields.some(f => f.line === id && f.status === 'unsure')) : []
  const keep = unsure.length && (step.lines || []).includes('any.keep') ? ` (${unsure.map(id => `"${id}"`).join(', ')}: the document already has an answer, so confirm it with "any.keep", its "question" in that line's own words)` : ''
  return `the step isn't finished: the script's line${many ? 's' : ''} ${left.map(id => `"${id}"`).join(', ')} ${many ? 'were' : 'was'} never said${keep}. Say ${many ? 'each' : 'it'} with ${SAY_TOOL} {"line": "<id>"} the way the craft note says (an auto run too: take the answer from the test answers), then call ${ENGINE_TOOL} again`
}

// Gate answer: the `approve` option approves; any other sends the creative back to
// the step named in `step.backTo` (its result cleared). opts.typed: the answer is words the creative typed (F235).
export function answerGate(p, state, step, answer, opts = {}) {
  if (answer === step.approve) return { state: finish(state, step), approved: true }
  const back = step.backTo
  if (!back) return { state, approved: false }
  // the step and everything that needs it, directly or through other steps
  const drop = new Set([back])
  for (let grew = true; grew;) {
    grew = false
    for (const s of p.steps) if (!drop.has(s.id) && (s.needs || []).some(n => drop.has(n))) { drop.add(s.id); grew = true }
  }
  // (F232: the step it goes back to is told what the creative answered, and an "onBack" step runs only then)
  return { state: { ...dropSteps(state, drop), current: null, status: 'idle', startedAt: null, back: { step: back, gate: step.id, answer, question: step.question || step.line || step.id, ...(opts.typed ? { typed: true } : {}) } }, approved: false }
}

// F235 task 1 (finding 12, P1): what the creative typed at a gate, in its box's own field or in the chat, instead of
// picking. Sirius Smugglers, 2026-11-14: Muzzy typed his answers into the Concept Lock's box, the gate dropped them, never
// asked again, and his "lock it" in the chat passed by untouched. Now: an option's own words (its label, or the part
// before its ":" / "—", like "lock it" or "not yet") are that option; a bare yes / ok can't tell which option it means, so
// the box is asked again; anything else is what they want changed (the gate's "back" step gets their words), never a yes.
// Returns { option } | { ack: true } | { words } | null (nothing typed).
const GATE_ACK = /^(y|yes|yeah|yep|yup|ok|okay|k|sure|fine|go|go on|do it|sounds good|looks good|good|great|right|correct|cool|alright|all right)$/
export function gateTyped(text, options = []) {
  const norm = t => String(t ?? '').toLowerCase().replace(/[‘’“”"'`*_.!?,;]+/g, ' ').replace(/\s+/g, ' ').trim()
  const raw = String(text ?? '').trim()
  const t = norm(raw).replace(/^(yes|ok|okay|sure) (?=\S)/, '').replace(/ (please|thanks|thank you)$/, '')
  if (!t) return null
  for (const o of options || []) {
    const label = norm(o)
    const lead = norm(String(o).split(/[:—–]/)[0])
    if (t === label || (lead && t === lead)) return { option: o }
  }
  if (GATE_ACK.test(norm(raw))) return { ack: true }
  return { words: raw }
}

// A step with "onBack" runs only when a gate sent the creative back to it (Define's "Not yet: change something");
// otherwise it is skipped like a "when" that says no.
export function onBackSkips(step, state) {
  return !!(step && step.onBack && !(state && state.back && state.back.step === step.id))
}

// TaskStop's answer when the task had already finished (proof run 9: "not running (completed)").
export function taskAlreadyEnded(text) {
  return /not running|already (finished|completed|stopped)|\(completed\)/i.test(String(text || ''))
}

// Watchdog: is the current step past its time limit?
// opts.askOpen: a question box is open right now (the motor sees it in flight). F231 (live run 2026-11-10: the
// watchdog restarted the opening at 12:28 while its first box waited on a creative away until 14:31): a step waiting
// on the creative — a box open, or its ask for links open — is not stalled, and the clock counts from the creative's
// last answer (state.activeAt), not from the step's start.
export function isStalled(p, state, now, defaultMs, opts = {}) {
  if (state.status !== 'working' || !state.startedAt) return false
  if (opts.askOpen) return false
  // (a talk step with its ask for links open is waiting on the creative, not stalled; so is a sketch waiting for ➤ Send)
  if (askOpen(state) || sketchWaiting(state)) return false
  // (F247: a step whose card waits for the creative — open, or closed for "bmuz go" — is waiting, not stalled)
  if (cardHeld(state)) return false
  const step = stepById(p, state.current)
  const limit = (step && step.timeoutMs) || defaultMs
  const since = Math.max(state.startedAt, Number(state.activeAt) || 0)
  return now - since > limit
}

// The status band's words.
export function bandText(p, state, now) {
  const total = p.steps.length
  if (state.status === 'done') {
    // (F225: a finished stage says where "bmuz go" goes next)
    const nx = nextOf(p, state.results)
    const to = nx && stageOf(nx.pipeline)
    return `BMUZ · ${p.id} · all ${total} steps done${to && !to.forNow ? ` · bmuz go: on to ${to.name}` : ''}`
  }
  if (state.status === 'idle' && state.finished.length === 0) return `BMUZ · ${p.id} · ready · /bmuz-go to start`
  const step = stepById(p, state.current) || nextStep(p, state)
  const n = step ? p.steps.indexOf(step) + 1 : state.finished.length
  const word = { working: 'working', waiting: 'waiting for you', blocked: 'BLOCKED', idle: 'next up', stalled: 'stalled' }[state.status] || state.status
  // The clock counts only while something is running (Muzzy 2026-11-09: a clock still ticking on BLOCKED
  // read as "it's doing something").
  const timed = state.status === 'working' && typeof state.startedAt === 'number'
  const secs = timed ? Math.max(0, Math.floor((now - state.startedAt) / 1000)) : 0
  const clock = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`
  // F232: a stage with the script's step numbers says "Define · 3 of 8 · The Pitch" (the script's band); a free
  // question open says it is waiting for the creative, not working.
  const place = stepPlace(p, step)
  if (place) return `${place} · ${askOpen(state) ? 'your turn' : word}${timed && !askOpen(state) ? ' · ' + clock : ''}`
  return `BMUZ · step ${n} of ${total} · ${step ? step.id : '?'} · ${word}${timed ? ' · ' + clock : ''}`
}

// Doctor: rebuilds "where are we" from the journal lines alone.
export function rebuildFromJournal(pipelineId, lines) {
  let s = freshState(pipelineId)
  for (const raw of lines) {
    if (!raw.trim()) continue
    let j
    try { j = JSON.parse(raw) } catch (err) { continue }
    // A starting point: a state the journal didn't see being made (kept from a state file when the
    // journal was empty). Everything before it is replaced by it.
    // A stage switch (F225) starts the new stage's journal with its whole first state.
    if ((j.ev === 'baseline' || j.ev === 'stage.enter') && j.state) s = { ...freshState(pipelineId), ...j.state }
    if (j.ev === 'intro') s = { ...s, introShown: true }
    if (j.ev === 'step.start') s = { ...s, current: j.step, status: j.kind === 'gate' ? 'waiting' : 'working', startedAt: j.t }
    if (j.ev === 'step.done') s = finish(s, { id: j.step }, j.result || null)
    if (j.ev === 'wrap') s = applyWrap(s, j.skipped || [], j.empties || {})
    if (j.ev === 'step.skip') s = applyWrap(s, [j.step], j.empties || {})
    // (F242 review fix 13: the record check's steps set to run once more)
    if (j.ev === 'record.resweep' && Array.isArray(j.steps)) s = { ...s, finished: s.finished.filter(id => !j.steps.includes(id)), skipped: (s.skipped || []).filter(id => !j.steps.includes(id)), recordResweep: j.steps }    // (F234: the engine's plan for a step, and a reopen at the stage's end)
    if (['skip', 'confirm', 'ask'].includes(j.ev) && j.step && j.plan) s = { ...s, asked: { ...(s.asked || {}), [j.step]: j.plan } }
    if (j.ev === 'reopen' && j.step) {
      const asked = { ...(s.asked || {}) }
      delete asked[j.step]
      s = { ...dropSteps(s, new Set(j.dropped || [])), current: null, status: 'idle', startedAt: null, back: null, asked, forced: [...new Set([...(s.forced || []), j.step])] }
    }
    if (j.ev === 'retry') s = { ...s, retries: { ...s.retries, [j.step]: (s.retries[j.step] || 0) + 1 } }
    if (j.ev === 'gate.back') s = { ...dropSteps(s, new Set(j.dropped || [])), current: null, status: 'idle', startedAt: null, ...(j.back ? { back: j.back } : {}) }
    if (j.ev === 'undo') s = { ...dropSteps(s, new Set(j.redo || [])), againKept: {}, current: null, status: 'idle', startedAt: null, blocked: null }
    // (F241: a "sends" step went back to rework or build the next wave; a plan's order changed mid-stage)
    if (j.ev === 'again' && j.step) s = applyAgain(s, { id: j.step }, new Set(j.dropped || []), j.kept || {})
    if (j.ev === 'plan.change' && j.step && Array.isArray(j.order)) s = applyPlanChange(s, j.step, j.order, j.change || null)
    if (j.ev === 'blocked') s = { ...s, status: 'blocked', blocked: { step: j.step, why: j.why }, retries: { ...s.retries, [j.step]: MAX_RETRIES + 1 } }
    if (j.ev === 'unblock') s = unblock(s).state || s
    if (j.ev === 'pipeline.done') s = { ...s, status: 'done', current: null, startedAt: null }
    // (F216: a loop step an auto run left waiting for the creative is put back between steps)
    if (j.ev === 'loop.waiting') s = { ...s, current: null, status: 'idle', startedAt: null }
    // (F241 core first: a step whose needs moved ahead of it in a newer pipeline, put back between steps)
    if (j.ev === 'step.moved') s = { ...s, current: null, status: 'idle', startedAt: null }
  }
  return s
}

// The parts of the state the journal decides; the doctor compares only these.
// Retries too: a crash between the journal's "retry" line and the state write must not hand out a free try.
const decided = s => JSON.stringify({ finished: s.finished, current: s.current, status: s.status, blocked: s.blocked && s.blocked.step, results: s.results, retries: s.retries || {} })

// Doctor: checks "where are we" against the journal, and says what went wrong, in plain words.
// stateText = .bmuz/state.json as read (null = missing). Returns { lines, state, fixed }:
// `state` is the one to keep (the journal's when they disagree), `fixed` says it changed.
export function doctor(p, stateText, journalLines, lock, sessionId, now) {
  const lines = []
  const rebuilt = rebuildFromJournal(p.id, journalLines)
  let kept = null
  if (stateText === null) lines.push('The state file was missing: rebuilt it from the journal.')
  else {
    try { kept = JSON.parse(stateText) } catch (err) { lines.push('The state file was damaged (not JSON): rebuilt it from the journal.') }
  }
  const events = journalLines.filter(l => l.trim()).map(l => { try { return JSON.parse(l) } catch (err) { return null } })
  const torn = events.filter(x => x === null).length
  if (torn) lines.push(`${torn} journal line${torn > 1 ? 's were' : ' was'} unreadable and skipped.`)
  let fixed = !kept
  const anyEvents = events.some(x => x && x.ev)
  // `baseline` = the caller should journal the kept state as a starting point, so a later rebuild
  // starts from it instead of redoing steps the journal never saw (headless check 3 found this).
  let baseline = false
  if (kept && !anyEvents) {
    if (kept.finished && kept.finished.length) lines.push('The journal is empty: kept the state file as it is.')
    baseline = (kept.finished && kept.finished.length > 0) || !!kept.current
  } else if (kept && decided(kept) !== decided(rebuilt)) {
    lines.push(`The state file disagreed with the journal (state: ${kept.status} at ${kept.current || 'no step'}, ${kept.finished.length} finished; journal: ${rebuilt.status} at ${rebuilt.current || 'no step'}, ${rebuilt.finished.length} finished): went with the journal.`)
    fixed = true
  }
  const state = fixed ? { ...rebuilt, flow: kept && kept.flow, ask: kept && kept.ask, boxes: (kept && kept.boxes) || [], opened: kept && kept.opened, said: (kept && kept.said) || null } : kept
  if (lock && lock.step && !lock.closed && lock.session !== sessionId) lines.push(`The last session (${String(lock.session).slice(0, 8)}) ended without closing, during step "${lock.step}" (${lock.status}).`)
  if (state.status === 'blocked' && state.blocked) lines.push(`Step "${state.blocked.step}" is BLOCKED: ${state.blocked.why}. Say "bmuz retry" to give it 2 more tries, or "bmuz undo" to go back further.`)
  for (const [id, n] of Object.entries(state.retries || {})) if (n && !(state.blocked && state.blocked.step === id)) lines.push(`Step "${id}" has used ${n} of its ${MAX_RETRIES} retries.`)
  const devs = events.filter(x => x && x.ev === 'deviation')
  if (devs.length) {
    lines.push(`${devs.length} out-of-order action${devs.length > 1 ? 's were' : ' was'} refused; the last ${Math.min(5, devs.length)}:`)
    for (const d of devs.slice(-5)) lines.push(`  - in step "${d.step}": ${d.tool}${d.agentId ? ' (a helper)' : ''}`)
  }
  const fails = events.filter(x => x && (x.ev === 'watchdog.restart-failed' || x.ev === 'watchdog.stop-failed' || x.ev === 'crash.detected'))
  for (const f of fails.slice(-3)) lines.push(`Earlier trouble: ${f.ev} at step "${f.step || f.lockStep}".`)
  if (!lines.length) lines.push('All good: the state file matches the journal and nothing went wrong.')
  lines.unshift(`BMUZ doctor · ${bandText(p, state, now)}`)
  return { lines, state, fixed, baseline }
}

// Reads the flow result out of a task-notification text.
export function parseTaskNotification(text) {
  if (!/<task-notification>/.test(text)) return null
  const get = tag => {
    const m = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
    return m ? m[1].trim() : undefined
  }
  let result = get('result')
  try { result = result !== undefined ? JSON.parse(result) : undefined } catch (err) { /* keep text */ }
  return { taskId: get('task-id'), toolUseId: get('tool-use-id'), status: get('status'), result }
}

// ---- The script (F232 task 2): every fixed line BMUZ says, word for word, from ONE file (plugin/script.md) ----
// The approved script (framework research/bmuz-vision/bmuz-design-doc.html, "How to read the scripts"): free answers go
// in the chat ("your next message is the answer"), choices in a question box, and every fixed line is said exactly.
// Claude never writes a fixed line itself: it asks the engine for it by id (SAY_TOOL) with the game-specific slots,
// and gets the exact words back; the engine checks at the turn's end that they were said unchanged, and refuses a
// question box that isn't the script's. A free line opens "the next message is the answer" (F228's ask for links,
// generalised): no nudge and no watchdog stall while it waits.
export const SAY_TOOL = 'mcp__bmuz__say'
export const SCRIPT_KINDS = ['say', 'free', 'box']
// A said line longer than this is shown in a turn of its own: a question box in the same turn covers it (live review
// 2026-11-09 #20b; the same limits as hiddenTextProblem).
export const LONG_SAY = { chars: 300, lines: 3 }

// Reads script.md. Returns { lines: { id: { id, kind, added, text, box? } }, problems: [plain words] }.
// A box: { question, header, many, options: [{ label, description, if?, each? }] }.
export function parseScript(text) {
  const lines = {}
  const problems = []
  let cur = null
  const close = () => {
    if (!cur) return
    const body = cur.body.join('\n').replace(/^\n+|\n+$/g, '')
    if (cur.kind !== 'box') {
      cur.text = body
      if (!body.trim()) problems.push(`line "${cur.id}" has no words`)
      // (F241: a say line may be a step card with no box after it — "done:", "try:", "todo:" lines only — the sketch's
      // "press ➤ Send to Claude": the card hands back, and nothing is asked)
      const rows = body.split('\n').filter(l => l.trim())
      if (cur.kind === 'say' && rows.length && rows.every(l => /^(done|try|todo):\s/.test(l))) {
        cur.card = {}
        for (const l of rows) { const k = l.match(/^(done|try|todo):/)[1]; cur.card[k] = l.slice(k.length + 1).trim() }
      }
    } else {
      const box = { question: '', header: '', many: false, options: [] }
      // (F235 task 8: a question may run over several lines — a heading, its context, a numbered list — until the
      // "header:" line; every question is a box now, so a free line's words move into the box as they were)
      let inQuestion = false
      for (const l of body.split('\n')) {
        const more = inQuestion && !/^(header:|many:|show:|pick:|why:|- )/.test(l)
        if (!more) inQuestion = false
        if (more) box.question = `${box.question}\n${l}`
        else if (/^\?\s/.test(l)) { box.question = l.slice(2).trim(); inQuestion = true }
        else if (/^header:\s*/.test(l)) box.header = l.replace(/^header:\s*/, '').trim()
        else if (/^many:\s*yes\s*$/.test(l)) box.many = true
        // (F247: "pick: only" = a closed card, answered by its choices alone; "why:" = what "What's this for?" says)
        else if (/^pick:\s*only\s*$/.test(l)) box.pickOnly = true
        else if (/^why:/.test(l)) box.why = l.replace(/^why:\s*/, '').trim()
        // (F245, B014: a check box carries what it checks — "show: {lines}", its slots required — shown with the
        // question: above it when written before the "?" line, below it when after; kept as it is when the box is reworded)
        else if (/^show:/.test(l)) { box.show = l.replace(/^show:\s*/, '').trim(); box.showFirst = !box.question }
        else if (/^- /.test(l)) {
          const m = l.slice(2).match(/^(?:\[(if|each) (\w+)\]\s+)?(.*?)(?: — (.*))?$/)
          // (F247: a description that starts "hint:" makes the choice a way to answer by typing: the words after it are
          // what the chat box's hint says; any other choice is a whole answer)
          const desc = (m[4] || '').trim()
          const hint = desc.match(/^hint:\s*(.*)$/)
          box.options.push({ label: m[3].trim(), description: hint ? '' : desc, ...(hint ? { hint: hint[1].trim() } : {}), ...(m[1] ? { [m[1]]: m[2] } : {}) })
        } else if (!box.question && /^(done|try|todo):\s/.test(l)) {
          // (F236: the step card's parts, before the question: what just happened, what to open, the one thing to do)
          const k = l.match(/^(done|try|todo):/)[1]
          box.card = { ...(box.card || {}), [k]: l.slice(k.length + 1).trim() }
        } else if (l.trim()) problems.push(`box "${cur.id}": the line "${l.slice(0, 60)}" isn't "done:", "try:", "todo:" (the card, before the question), "? question", "show:", "header:", "many: yes", "pick: only", "why:" or "- option"`)
      }
      box.question = box.question.replace(/^\n+|\s+$/g, '')
      if (!box.question) problems.push(`box "${cur.id}" has no "? question" line`)
      if (box.show === '') problems.push(`box "${cur.id}": "show:" names nothing (the slot it shows, like "show: {lines}")`)
      if (!box.header || box.header.length > CARD_HEADER_MAX) problems.push(`box "${cur.id}" needs a "header:" of ${CARD_HEADER_MAX} characters at most`)
      if (!box.options.length) problems.push(`box "${cur.id}" has no options`)
      if (box.options.filter(o => !o.each).length > CARD_CHOICES_MAX) problems.push(`box "${cur.id}" has more than ${CARD_CHOICES_MAX} choices`)
      cur.box = box
    }
    lines[cur.id] = { id: cur.id, kind: cur.kind, added: cur.added, ...(cur.kind === 'box' ? { box: cur.box } : { text: cur.text }), ...(cur.card ? { card: cur.card } : {}) }
    cur = null
  }
  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const h = raw.match(/^## ([a-z][a-z0-9.-]*) · (say|free|box)( · added)?\s*$/)
    if (h) {
      close()
      if (lines[h[1]]) problems.push(`line "${h[1]}" is in the script twice`)
      cur = { id: h[1], kind: h[2], added: !!h[3], body: [] }
      continue
    }
    if (/^#{1,2} /.test(raw)) { close(); continue }
    if (cur) cur.body.push(raw)
  }
  close()
  // (F247: the card rules; enforced once script.md is in the card format — CARD_RULES_ON — and always listed)
  const out = { lines, problems }
  out.cardProblems = cardLineProblems(out)
  if (CARD_RULES_ON) problems.push(...out.cardProblems)
  return out
}

// ---- F247: BMUZ's own question card (Muzzy 2026-12-14, after 9 proof rounds) — the line format's rule ----
// "any time you need an answer from the user, you have to give them the opportunity to actually type that in, and the
// explanation/expectation should be clear" + "don't do multiple steps to get 1 piece of info". A card's choice is one of
// two things, never a step: a WAY TO ANSWER BY TYPING ("- label — hint: what the chat box asks for": its number only
// points the chat box's hint at it) or a WHOLE ANSWER (number + Enter answers with its label). A card with no typing
// choice is closed ("pick: only"). The format, for the words' writer: docs/card-format.md.
// CARD_RULES_ON: false while script.md is rewritten to the format (F247 task 3); the problems are listed by
// check-pipeline meanwhile, and refused once it is true.
export const CARD_RULES_ON = false
export const CARD_HEADER_MAX = 24
export const CARD_CHOICES_MAX = 9
export const CARD_EACH_MAX = 20
export const CARD_HINT_MAX = 70
const TYPING_WORD = '(paste|type|write|enter|drop|give|share|send|tell)'
const STAND_IN_LABEL = [
  new RegExp(`\\b(i'?ll|i will|let me|i can|i want to)\\s+(just\\s+)?${TYPING_WORD}\\b`, 'i'),
  /^\s*(paste|type|write|tell me)\b/i,
  new RegExp(`\\b${TYPING_WORD}\\s+(it|them|that|the\\s+\\w+|a\\s+\\w+|my\\s+\\w+)\\s+(here|in|instead|next|below)\\b`, 'i'),
  /\bin (my|your) own words\b/i,
]
const STAND_IN_DESC = [
  /\b(paste|type|write|enter)\b[^.]*\b(in|into)\s+["'“‘]?(other|type something|the chat)\b/i,
  new RegExp(`\\b(i'?ll|i will|let me)\\s+(just\\s+)?${TYPING_WORD}\\b`, 'i'),
  /\bwhat I (share|paste|type|write|send) next\b/i,
  /\b(tell|ask) me (what|which|how|why|where)\b/i,
  /\bin (my|your) own words\b/i,
]
const BUILT_IN_STAND_IN = /^\s*(type something|chat about this|other|something else)\.?\s*$/i
const NAMES_LINKS = /\b(paste|links?|urls?)\b/i
const SAYS_NONE = /\b(no|never|without|nothing|none|not)\b/i
export function cardLineProblems(script) {
  const out = []
  for (const l of Object.values((script && script.lines) || {})) {
    if (l.kind !== 'box') continue
    const at = `card "${l.id}"`
    const opts = l.box.options || []
    for (const o of opts) {
      const label = String(o.label || '')
      const desc = String(o.description || '')
      if (BUILT_IN_STAND_IN.test(label)) { out.push(`${at}: "${label}" is Claude Code's built-in box talking; the card's chat box is where they type: drop it, or make it a way to answer by typing ("- Tell me — hint: Type …")`); continue }
      if (o.hint !== undefined) {
        if (!o.hint) out.push(`${at}: the choice "${label}" says "hint:" with nothing after it (what the chat box asks them to type)`)
        else if (o.hint.length > CARD_HINT_MAX) out.push(`${at}: the hint of "${label}" is ${o.hint.length} characters; the chat box shows ${CARD_HINT_MAX} at most (one line)`)
        continue
      }
      if (/^next\b/i.test(desc)) { out.push(`${at}: the choice "${label} — ${desc}" is a step (pick it, then type): make it a way to answer by typing, "- ${label} — hint: Type …"`); continue }
      if (STAND_IN_LABEL.some(r => r.test(label)) || STAND_IN_DESC.some(r => r.test(desc))) { out.push(`${at}: the choice "${label}" stands in for typing but is a whole answer (picking it answers with nothing typed): make it "- ${label} — hint: Type …"`); continue }
      if (NAMES_LINKS.test(`${label} ${desc}`) && !SAYS_NONE.test(`${label} ${desc}`)) out.push(`${at}: the choice "${label}" is about links or pasting, but is a whole answer (there is nowhere to paste): make it "- ${label} — hint: Paste links (Alt+V): …"`)
    }
    const typing = opts.filter(o => o.hint !== undefined)
    if (l.box.pickOnly && typing.length) out.push(`${at}: "pick: only" with a way to answer by typing ("${typing[0].label}"): a closed card has none`)
    if (!l.box.pickOnly && !typing.length) out.push(`${at}: no way to answer by typing: add one ("- Tell me — hint: Type …"), or mark it "pick: only" when its choices are the only answers`)
  }
  return out
}

// ---- F247 task 4: the card itself, drawn from the engine's own state (state.card in .bmuz/state.json) ----
// Claude never copies a box: a box line said (or a gate, a step-in, the next-stage offer) opens state.card; the chat box
// is the answer field; the prompt hook reads each typed message through cardInput. Nothing answers before Enter.
// state.card = { step, kind: step | gate | stepin | offer, stepin?, lines: [{ id, key, question, header, parts, choices:
// [{ n, label, description, hint? }], many, pickOnly, why, slots }], i, answers: [answer | null], mode: asking | reading
// | review | closed, pointed: k | null, under? (the card a step-in covered) }.
// An answer: { kind: 'pick', labels, more } | { kind: 'typed', text } | { kind: 'skip' }.
// Muzzy's open question 2 (2026-12-14, the plan's pick): a choice + his words reads "<label> — <his words>". One place:
export const CARD_JOIN = ' — '
// Muzzy's open question 1 (the plan's pick): a one-question card answers on Enter (no summary); a group ends on the
// summary and "Submit answers". One place:
export const CARD_SUMMARY_FROM = 2
// A "show:" longer than this doesn't fit above the chat box: Claude writes it in the chat and the card says so.
export const CARD_SHOW_MAX = { chars: 600, lines: 10 }
// What Claude is told when a box line put the card up.
export const CARD_THEN = 'BMUZ\'s own card is up above the chat box: it asks this itself (the question, its choices, "What\'s this for?"), and the creative answers in the chat box. Write the "say" text if there is one, and nothing else: never the question, never the choices. Then end your turn; their answer comes back with what to do.'
export const CARD_CLOSE = /^(close|cancel|stop|not now|close card)[.!]?$/i
export const CARD_SUBMIT = /^(submit|send)( (my )?answers)?[.!]?$/i

// The card's lines from renderLine's box results (the engine's own words). opts: { step, kind, stepin, slots }.
export function cardFrom(rendered, opts = {}) {
  const lines = (Array.isArray(rendered) ? rendered : []).filter(r => r && r.kind === 'box').map(r => {
    const long = r.show && isLongShow(r.show)
    return {
      id: r.id,
      key: boxKey(r),
      question: long ? `${r.ask}\n(shown above, in the chat)` : r.box.question,
      header: r.box.header,
      parts: r.card || '',
      choices: r.box.options.map((o, k) => ({ n: String(k + 1), label: o.label, description: o.description || '', ...(o.hint !== undefined ? { hint: o.hint } : {}) })),
      many: !!r.box.multiSelect,
      pickOnly: !!r.box.pickOnly,
      why: r.box.why || opts.why || '',
      slots: opts.slots || {},
    }
  })
  if (!lines.length) return null
  return { step: opts.step ?? null, kind: opts.kind || 'step', ...(opts.stepin ? { stepin: opts.stepin } : {}), lines, i: 0, answers: lines.map(() => null), mode: 'asking', pointed: firstTyping(lines[0]) }
}
export const isLongShow = show => String(show).length > CARD_SHOW_MAX.chars || String(show).split('\n').length > CARD_SHOW_MAX.lines
const firstTyping = line => { const k = (line && line.choices || []).findIndex(c => c.hint !== undefined); return k < 0 ? null : k }

// The card the creative can answer now (not closed), or null. A step's card belongs to the step running now; a gate's
// to the gate that waits; a step-in's and the next-stage offer's to no step.
export function cardOpen(state) {
  const c = cardHeld(state)
  return c && c.mode !== 'closed' ? c : null
}
// The card on record, open or closed (closed: "bmuz go" reopens it), when it still belongs where the run is.
export function cardHeld(state) {
  const c = state && state.card
  if (!c || !Array.isArray(c.lines) || !c.lines.length) return null
  if (c.kind === 'stepin' || c.kind === 'offer') return c
  return c.step && c.step === state.current ? c : null
}
// A state read at start-up (F247): what the old question box left goes — boxes handed to Claude, a "next, …" wait, an
// ask-back waiting for a reword, a box opened as "Chat about this" — so the step asks again with the card; a step-in's card
// (its moment is gone) gives back the card it covered; a finished card goes.
export function cardLoad(state) {
  if (!state || typeof state !== 'object') return state
  const { boxes, waitFor, askedBack, ...rest } = state
  let card = rest.card || null
  while (card && (card.kind === 'stepin' || card.mode === 'done')) card = card.under || null
  if (rest.ask && rest.ask.box) rest.ask = null
  if (rest.card !== undefined) rest.card = card
  return rest
}

// Lines not answered yet (a skip counts as answered for now: the creative chose it).
export const cardLeft = card => (card && Array.isArray(card.answers) ? card.answers.filter(a => !a).length : 0)

// One answer into the card; the card moves to the next open line, or to review (a group), or is done (one question).
export function cardAnswer(card, i, answer) {
  const answers = [...card.answers]
  answers[i] = answer
  const nextOpen = answers.findIndex((a, k) => k > i && !a)
  const firstOpen = answers.findIndex(a => !a)
  const at = nextOpen >= 0 ? nextOpen : firstOpen
  if (at >= 0) return { ...card, answers, i: at, mode: 'asking', pointed: firstTyping(card.lines[at]) }
  return { ...card, answers, mode: card.lines.length >= CARD_SUMMARY_FROM ? 'review' : 'done', pointed: null }
}

// One typed message, read against the open card. Returns { card, act }: act.type is
// pass (not the card's: a /command, "bmuz …", nothing open, empty) · close · skip · point · pick · typed · submit ·
// change · chat (typed while it is reading an answer or showing the summary: plain chat, the card stays).
// Nothing answers before Enter, so every act comes from one whole typed message.
export function cardInput(card, text) {
  const t = String(text ?? '').trim()
  if (!card || card.mode === 'closed' || card.mode === 'done' || !t || t.startsWith('/') || /^bmuz\b/i.test(t)) return { card, act: { type: 'pass' } }
  if (CARD_CLOSE.test(t)) return { card: { ...card, mode: 'closed' }, act: { type: 'close' } }
  if (card.mode === 'review') {
    if (CARD_SUBMIT.test(t)) return { card, act: { type: 'submit' } }
    const ch = t.match(/^change\s+(\d{1,2})$/i)
    const i = ch ? Number(ch[1]) - 1 : -1
    if (ch && card.lines[i]) return { card: { ...card, mode: 'asking', i, pointed: firstTyping(card.lines[i]) }, act: { type: 'change', i } }
    return { card, act: { type: 'chat' } }
  }
  if (card.mode === 'reading') return { card, act: { type: 'chat' } }
  const i = card.i
  const line = card.lines[i]
  if (t === '0') return { card: cardAnswer(card, i, { kind: 'skip' }), act: { type: 'skip', i, line: line.id } }
  const nums = line.many ? t.match(/^(\d{1,2}(?:\s*[,\s]\s*\d{1,2})*)(?:[\s,.:)–—-]+(\D[\s\S]*))?$/) : t.match(/^(\d{1,2})(?:[\s,.:)–—-]+([\s\S]+))?$/)
  if (nums) {
    const ks = nums[1].split(/[\s,]+/).filter(Boolean).map(n => Number(n) - 1)
    const more = String(nums[2] ?? '').trim()
    const chosen = ks.map(k => line.choices[k])
    if (chosen.length && chosen.every(Boolean)) {
      // a way to answer by typing: its number alone points the chat box's hint at it; with words, the words are the answer
      if (chosen.length === 1 && chosen[0].hint !== undefined) {
        if (!more) return { card: { ...card, pointed: ks[0] }, act: { type: 'point', k: ks[0] } }
        return { card: { ...card, mode: 'reading' }, act: { type: 'typed', i, line: line.id, text: more } }
      }
      if (chosen.every(c => c.hint === undefined)) {
        const answer = { kind: 'pick', labels: chosen.map(c => c.label), ...(more ? { more } : {}) }
        return { card: cardAnswer(card, i, answer), act: { type: 'pick', i, line: line.id, answer } }
      }
    }
    // (a number that is no choice — "3 players" on a two-choice card — is their words)
  }
  if (line.pickOnly) return { card, act: { type: 'chat' } }
  return { card: { ...card, mode: 'reading' }, act: { type: 'typed', i, line: line.id, text: t } }
}

// What an answer reads as: the picked labels (+ " — his words"), the typed words, or the skip.
export function cardShown(answer) {
  if (!answer) return ''
  if (answer.kind === 'skip') return '(skipped for now)'
  if (answer.kind === 'typed') return String(answer.text)
  return `${answer.labels.join(', ')}${answer.more ? `${CARD_JOIN}${answer.more}` : ''}`
}
// The journal's answer text for a pick, in the shape scripts read ("<question>"="<label>", deliver.mjs boxPick):
// his added words go in the journal's "more", never inside the quotes.
export function cardAnswerText(line, answer) {
  if (!answer || answer.kind !== 'pick') return String(answer && answer.text || '')
  return `"${line.question}"="${answer.labels.join(', ')}"`
}
// The summary rows of a group: [{ i, header, shown }].
export function cardSummary(card) {
  return card.lines.map((l, i) => ({ i, header: l.header, shown: cardShown(card.answers[i]) }))
}
// The receipt: the creative's answer as their own message in the chat. One question: the answer itself; a group:
// "My answers:" and one row each.
export function cardReceipt(card) {
  if (card.lines.length < CARD_SUMMARY_FROM) return cardShown(card.answers[0]) || '(skipped for now)'
  return ['My answers:', ...cardSummary(card).map(r => `• ${r.header}: ${r.shown || '(no answer)'}`)].join('\n')
}
// The chat box's hint while the card is up (null: Claude Code's own).
export function cardPlaceholder(card) {
  if (!card || card.mode === 'closed' || card.mode === 'done') return null
  if (card.mode === 'reading') return 'Claude is reading your answer…'
  if (card.mode === 'review') return 'Type "submit" (or click Submit answers), then Enter'
  const line = card.lines[card.i]
  const c = card.pointed !== null && card.pointed !== undefined ? line.choices[card.pointed] : null
  if (c && c.hint !== undefined) return c.hint
  return line.many ? 'Type the numbers ("1 3"), and more words if you like, then Enter' : 'Type a number (and more words if you like), then Enter'
}
// What Claude is told beside a card's answer that needs no ruling (a choice of the script's own, a skip).
export function cardNote(card, line, answer, then) {
  const shown = cardShown(answer)
  const what = answer.kind === 'skip' ? 'skipped it for now (nothing stored)' : `picked "${shown}" (stored as their answer: one of the script's own choices, no ruling needed)`
  return `BMUZ engine: the creative answered BMUZ's card "${line.header}" (line "${line.id}"): they ${what}.${then ? ` ${then}` : ''}`
}

const filled = v => v !== undefined && v !== null && v !== false && !(typeof v === 'string' && !v.trim()) && !(Array.isArray(v) && !v.length)
const slotNames = t => [...String(t).matchAll(/\{([\w.]+)(#?)\}/g)].map(m => m[1]).filter(n => n !== '.')

// Fills one template. slots: the game-specific parts; a list fills as "· " lines ({x#}: "1. " lines); an item that is
// { line, slots } is another script line (Ideate's question pool). Returns { text } or { missing: [slot names] }.
function fillTemplate(t, slots, nested) {
  const missing = []
  const one = (name, numbered, ctx) => {
    const v = name === '.' ? ctx : ctx && typeof ctx === 'object' && !Array.isArray(ctx) && ctx[name] !== undefined ? ctx[name] : slots[name]
    if (!filled(v)) { missing.push(name); return '' }
    const item = x => (x && typeof x === 'object' && typeof x.line === 'string' ? nested(x) : typeof x === 'object' ? String(x.text ?? '') : String(x))
    // (an item that already carries its own number or bullet loses it: "1. 1. Draw two cards", F227)
    if (Array.isArray(v)) return v.map((x, i) => `${numbered ? `${i + 1}.` : '·'} ${item(x).trim().replace(/^(\d+[.)]|[-·•])\s+/, '')}`).join('\n')
    return item(v)
  }
  // [[ … ]]: said only when every slot inside it is filled
  let out = String(t).replace(/\[\[([\s\S]*?)\]\]/g, (m, inner) => (slotNames(inner).every(n => filled(slots[n])) ? inner : ''))
  out = out.replace(/\{([\w.]+)(#?)\}/g, (m, name, hash) => one(name, !!hash, null))
  // Numbered questions the material already answered are left out, the rest renumbered (Feelings & Hopes).
  const omit = Array.isArray(slots.omit) ? slots.omit.map(Number) : []
  if (omit.length) {
    let n = 0
    out = out.split('\n').filter(l => { const m = l.match(/^(\d+)\. /); return !(m && omit.includes(Number(m[1]))) })
      .map(l => (/^\d+\. /.test(l) ? l.replace(/^\d+\./, `${++n}.`) : l)).join('\n')
  }
  return missing.length ? { missing } : { text: out }
}

// F235 task 3 (finding 9, Muzzy: "make them bullet points instead of using semicolon to separate them. visual
// organization of information, especially in a CLI is very important"): a slot written as a run of semicolons (two or
// more "; " joins) is a list given as text. Returns { slot, value } for the first, else null.
export function semicolonRun(slots = {}) {
  for (const [slot, v] of Object.entries(slots || {})) {
    if (typeof v === 'string' && (v.match(/;\s/g) || []).length >= 2) return { slot, value: v }
  }
  return null
}

// F235 task 5 (the stall): a script step's command that threw instead of finishing, in plain words for the failed try.
// Claude Code says "aborted: still running after 60000ms" when it runs past its time.
export function scriptRunFailure(why, limitMs) {
  const w = String(why || '')
  return /still running after|timed? ?out/i.test(w)
    ? `the script ran out of time (${Math.round(Number(limitMs) / 1000)} s): ${w.slice(0, 160)}`
    : `the script couldn't run: ${w.slice(0, 200)}`
}

// F235 task 4 (findings 8, 10): does this line point at the project page? (Then the engine opens the page first.)
export function pointsAtPage(script, id) {
  const l = script && script.lines && script.lines[id]
  if (!l) return false
  // (F236: a box's card counts — its "try" is where a page is pointed at)
  const words = l.kind === 'box' ? [l.box.question, ...l.box.options.map(o => `${o.label} ${o.description}`), ...Object.values(l.box.card || {})].join(' ') : String(l.text || '')
  return /project page/i.test(words)
}
// F236: a file of the project as its path from the project folder (".planning/research/sketches/S01-x.html"), or null
// for anything else: an absolute path, a link, a way out of the folder ("..").
export function projectFile(p) {
  const s = String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!s || s.length > 200 || /^[a-z]+:/i.test(s) || s.startsWith('/') || s.split('/').some(x => x === '..' || x === '')) return null
  return s
}
// A file's address as a file:/// link (Windows paths too), the spaces and other signs escaped.
export function fileLink(path) {
  const p = String(path || '').replace(/\\/g, '/')
  return `file://${p.startsWith('/') ? '' : '/'}${encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F')}`
}

// F235 task 3 (finding 6, Muzzy: "you did talk about vertical slice, but you put it in a bullet list with a bunch of
// stuff above the question… the users focus is generally at the bottom"): a question with an {example} slot carries an
// example from THIS game, right above where they type. True when the line has the slot and it isn't given.
export function needsExample(script, id, slots = {}) {
  const l = script && script.lines && script.lines[id]
  if (!l) return false
  // (F235 task 8: a question asked in a box carries it in the box's question)
  return /\{example\}/.test(String(l.kind === 'box' ? l.box.question : l.text || '')) && !filled((slots || {}).example)
}

// A line ready to say: { id, kind, text } or, for a box, { id, kind: 'box', box: { question, header, multiSelect,
// options: [{ label, description }] } } — or { error } in plain words.
// (F230 item 9a) A slot whose value is only a placeholder — "<to fill>", "<milestones>" — or a list item that is: the
// first one as { slot, value }, else null. A line said with it would reach the creative unfilled.
export function placeholderSlot(slots = {}) {
  const isHole = v => typeof v === 'string' && /^\s*<[^<>]{1,60}>\s*$/.test(v)
  for (const [slot, v] of Object.entries(slots || {})) {
    const bad = (Array.isArray(v) ? v : [v]).find(isHole)
    if (bad) return { slot, value: bad.trim() }
  }
  return null
}

export function renderLine(script, id, slots = {}) {
  const line = script && script.lines && script.lines[id]
  if (!line) return { error: `there is no line "${id}" in the script` }
  const s = slots && typeof slots === 'object' && !Array.isArray(slots) ? slots : {}
  // (F219 review fix 10: "1 features" — one feature has its own line, wherever Plan the Sprint is said)
  if (id === 'develop.plan' && String(s.count).trim() === '1') return { error: 'one feature: say "develop.plan.one" instead ("Here\'s what I\'d build next, 1 feature:")' }
  const nested = x => {
    const r = renderLine(script, x.line, x.slots || {})
    return r.error ? `[${r.error}]` : r.kind === 'box' ? `[${x.line} is a box]` : r.text
  }
  if (line.kind !== 'box' && line.card) {
    const card = renderStepCard(line.card, s, nested)
    return card.missing ? { error: `line "${id}" needs ${card.missing.map(n => `{${n}}`).join(', ')} in "slots" (its card)` } : { id, kind: line.kind, text: card.text }
  }
  if (line.kind !== 'box') {
    const f = fillTemplate(line.text, s, nested)
    // (F234, headless ideate-finished 14:49: a slot that ends with its own full stop before the line's — "the race.." —
    // reads as a typo; one full stop is kept, an ellipsis is left alone)
    return f.missing ? { error: `line "${id}" needs ${f.missing.map(n => `{${n}}`).join(', ')} in "slots"` } : { id, kind: line.kind, text: f.text.replace(/([^.])\.\.(?!\.)/g, '$1.') }
  }
  const q = fillTemplate(line.box.question, s, nested)
  if (q.missing) return { error: `box "${id}" needs ${q.missing.map(n => `{${n}}`).join(', ')} in "slots"` }
  // (F245, B014: what a check box checks is part of it — the box is refused without it)
  const shown = line.box.show ? fillTemplate(line.box.show, s, nested) : null
  if (shown && shown.missing) return { error: `box "${id}" needs ${shown.missing.map(n => `{${n}}`).join(', ')} in "slots": what it checks, shown in the box` }
  const options = []
  for (const o of line.box.options) {
    if (o.if && !filled(s[o.if])) continue
    const items = o.each ? (Array.isArray(s[o.each]) ? s[o.each] : []) : [null]
    if (o.each && !items.length) return { error: `box "${id}" needs {${o.each}}: the list its options are made from` }
    for (const it of items) {
      const ctxSlots = it && typeof it === 'object' ? { ...s, ...it } : it !== null ? { ...s, '.': it } : s
      const lab = fillTemplate(o.label.replace(/\{\.\}/g, it !== null && typeof it !== 'object' ? String(it) : '{.}'), ctxSlots, nested)
      const desc = fillTemplate(o.description, ctxSlots, nested)
      const hint = o.hint !== undefined ? fillTemplate(o.hint, ctxSlots, nested) : null
      const miss = [...(lab.missing || []), ...(desc.missing || []), ...((hint && hint.missing) || [])]
      if (miss.length) return { error: `box "${id}" needs ${[...new Set(miss)].map(n => `{${n}}`).join(', ')} for its options` }
      options.push({ label: lab.text.trim(), description: desc.text.trim(), ...(hint ? { hint: hint.text.trim() } : {}) })
    }
  }
  // (F247: a card takes 1–9 choices, up to 20 when a list makes them — Ideate's seven UI styles, sketch lists)
  const most = line.box.options.some(o => o.each) ? CARD_EACH_MAX : CARD_CHOICES_MAX
  if (options.length < 1 || options.length > most) return { error: `box "${id}" would have ${options.length} choice${options.length === 1 ? '' : 's'}; a card takes 1 to ${most} (give at most ${Math.max(0, most - line.box.options.filter(o => !o.each && !o.if).length)} items)` }
  // F235 task 9 (live look 4: four scope boxes, four tabs all "Scope"): a header may carry a slot ("header: {idea}"),
  // filled and cut to fit the tab (boxHeader)
  const h = fillTemplate(line.box.header, s, nested)
  if (h.missing) return { error: `box "${id}" needs ${h.missing.map(n => `{${n}}`).join(', ')} in "slots" (its header)` }
  const card = line.box.card ? renderStepCard(line.box.card, s, nested) : null
  if (card && card.missing) return { error: `box "${id}" needs ${card.missing.map(n => `{${n}}`).join(', ')} in "slots" (its card)` }
  const ask = q.text.trim()
  const show = shown ? shown.text.trim() : ''
  return { id, kind: 'box', box: { question: withShown(ask, show, line.box.showFirst), header: boxHeader(h.text), multiSelect: line.box.many, options, ...(line.box.pickOnly ? { pickOnly: true } : {}), ...(line.box.why ? { why: line.box.why } : {}) }, ...(card && card.text ? { card: card.text } : {}), ...(show ? { ask, show, showFirst: !!line.box.showFirst } : {}) }
}

// (F245) A box's question with what it checks: above it or below it, as the script writes it.
function withShown(ask, show, first) {
  if (!show) return ask
  return first ? `${show}\n${ask}` : `${ask}\n${show}`
}

// ---- F236: the step card — BMUZ hands back with a card (Muzzy 2026-11-15: "the way you layout Done: You'll See:, Try
// It:, Proof, Your To-dos: Questions: blocks are great, and that should be mirrored… maybe the main card doesn't have
// the questions"; picked: Done / Try it / Your to-do, no Proof). A box line may carry the card's parts ("done:", "try:",
// "todo:" before its question, script words with slots); the engine renders it, one line per part, and it is said with
// the box, last thing before it, in the same message. The box is the question, so the card has none. A part that
// renders empty is left out (a plain question has no Try it).
export const STEP_CARD = [['done', 'Done'], ['try', 'Try it'], ['todo', 'Your to-do']]
function renderStepCard(parts, s, nested) {
  const out = []
  const missing = []
  for (const [k, label] of STEP_CARD) {
    if (!parts[k]) continue
    const f = fillTemplate(parts[k], s, nested)
    if (f.missing) { missing.push(...f.missing); continue }
    // (one line per part: a list slot inside a part is joined with " · ")
    const words = f.text.split('\n').map(x => x.replace(/^[·]\s+/, '').trim()).filter(Boolean).join(' · ')
    if (words) out.push(`**${label}:** ${words}`)
  }
  return missing.length ? { missing: [...new Set(missing)] } : { text: out.join('\n') }
}

// A card's name in its step row (F247: 24 characters at most; AskUserQuestion's tab took 12). Whole words while they
// fit ("Traps variant (face-down Trap cards)" → "Traps variant face-down"); a first word longer than that is cut.
export const HEADER_MAX = CARD_HEADER_MAX
export function boxHeader(text) {
  const words = String(text || '').replace(/[()[\]{}"“”]/g, ' ').trim().split(/\s+/).filter(Boolean)
  let out = ''
  for (const w of words) {
    const next = out ? `${out} ${w}` : w
    if (next.length > HEADER_MAX) break
    out = next
  }
  return (out || (words[0] || '').slice(0, HEADER_MAX)).replace(/[\s,:;·—–-]+$/, '')
}

// The words as compared: bold marks, curly quotes, bullet signs and spacing don't count (Markdown may draw them
// differently); every word and every other sign does.
export function plainWords(t) {
  return String(t ?? '').replace(/\r\n/g, '\n').replace(/\*\*|__/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/^[ \t]*[-*•·][ \t]+/gm, '· ').replace(/\s+/g, ' ').trim()
}
export const isLongSay = text => String(text).length > LONG_SAY.chars || String(text).split('\n').filter(l => l.trim()).length > LONG_SAY.lines

// Was each line said, word for word? said = [{ id, text }]; turn = everything Claude wrote this turn.
// Returns the lines that weren't (empty = all said).
export function unsaid(said, turn) {
  const have = plainWords(turn)
  return (Array.isArray(said) ? said : []).filter(l => l && l.text && !have.includes(plainWords(l.text)))
}

// Does a question box match the script's? pending = the boxes the engine handed out ({ id, box }); questions =
// AskUserQuestion's input.questions. Returns { used: [ids] } or { why } in plain words.
export function boxProblem(pending, questions) {
  const qs = Array.isArray(questions) ? questions : []
  if (!qs.length) return { why: 'BMUZ engine: the question box has no questions.' }
  const used = []
  for (const q of qs) {
    const p = (pending || []).find(b => !used.includes(b.id + '#' + b.n) && plainWords(b.box.question) === plainWords(q && q.question))
    if (!p) {
      const want = (pending || []).filter(b => !used.includes(b.id + '#' + b.n))
      return { why: want.length
        ? `BMUZ engine: the question "${String(q && q.question).slice(0, 120)}" isn't the script's. Ask exactly the box the engine gave you: ${JSON.stringify(want[0].box)}`
        : `BMUZ engine: every question box in this step comes from the script: call ${SAY_TOOL} with the box's line id first, then ask exactly the box it returns. (To ask it in your own words, the creative must have asked back on it: rule their reply "asked back", then say the line with "reword".)` }
    }
    const labels = (q.options || []).map(o => plainWords(o && o.label))
    const descs = (q.options || []).map(o => plainWords(o && o.description))
    const wantLabels = p.box.options.map(o => plainWords(o.label))
    const wantDescs = p.box.options.map(o => plainWords(o.description))
    if (JSON.stringify(labels) !== JSON.stringify(wantLabels) || wantDescs.some((d, i) => d && d !== descs[i]) || !!q.multiSelect !== !!p.box.multiSelect) {
      return { why: `BMUZ engine: the box "${p.box.question.slice(0, 80)}" must have exactly the script's options, in order, with their descriptions${p.box.multiSelect ? ' (pick any: multiSelect true)' : ''}: ${JSON.stringify(p.box)}` }
    }
    used.push(p.id + '#' + p.n)
  }
  return { used }
}

// What is wrong with a pipeline's script lines (empty = fine): every step's "lines" and "opening" are lines of the
// script, an opening is among the step's lines, a gate's "line" is a box whose "approve" is one of its options but
// not the first (a stray Enter picks the first).
export function checkLines(p, script) {
  const out = []
  for (const s of Array.isArray(p && p.steps) ? p.steps : []) {
    const at = `step "${s && s.id}"`
    for (const id of [...(isList(s.lines) ? s.lines : []), ...(isList(s.opening) ? s.opening : [])]) {
      if (!script.lines[id]) out.push(`${at}: the line "${id}" isn't in the script (plugin/script.md)`)
    }
    for (const id of isList(s.opening) ? s.opening : []) if (!(s.lines || []).includes(id)) out.push(`${at}: its opening "${id}" must be one of its "lines"`)
    if (s.kind === 'gate' && typeof s.line === 'string') {
      const l = script.lines[s.line]
      if (!l || l.kind !== 'box') out.push(`${at} (gate): "line" "${s.line}" must be a box in the script`)
      else {
        const labels = l.box.options.map(o => o.label)
        if (!labels.includes(s.approve)) out.push(`${at} (gate): "approve" must be one of the box's options: ${labels.join(' / ')}`)
        else if (labels[0] === s.approve) out.push(`${at} (gate): "${s.approve}" can't be the box's first option; a stray Enter would approve it`)
      }
    }
  }
  return out
}

// ---- F235 task 8: every question is a question box (live look 4, Muzzy: "whenever you are asking questions, it might be
// best to put it in a question box … it should be a building block for the entire process") ----
// THE RULE: a line asks something when BMUZ waits for the creative's reply to it: every "free" line (the next chat
// message answers it, by definition), and a "say" line whose words end with a question mark, ask for an {example}, or
// tell them to type, answer or say something ("Type your answer below.", "Say "done"…", "in your next message"). Such a
// line is a box: 2–4 options that are real answers; Claude Code adds "Type something." for a short typed answer and
// "Chat about this" for a long or pasted one (the engine then takes their next chat message as the answer).
// (Why not only the question mark: define.scope.someday ended with 'Or say "none".' and develop.setup.step with
// 'Say "done" when you're in.': no "?", yet both wait for an answer.)
export function asksSomething(line) {
  if (!line) return false
  if (line.kind === 'box' || line.kind === 'free') return true
  const t = String(line.text || '')
  const shown = t.replace(/\[\[[\s\S]*?\]\]/g, '').trim()
  const last = (shown.split('\n').filter(x => x.trim()).pop() || '').trim()
  return /\?["'”’)*]*$/.test(last) || /\{example\}/.test(t) || /type your answer|in your next message|\b(say|type) "[^"]+" when\b|\bor say "/i.test(shown)
}

// What breaks THE RULE in a pipeline (empty = fine; check-pipeline runs it on every real pipeline): a line a step says
// that asks something but isn't a box. A question list's items ("{questions#}": Ideate's pool lines) are asked inside
// their box, so they stay "say" lines.
export function freeQuestionProblems(p, script) {
  const out = []
  for (const s of Array.isArray(p && p.steps) ? p.steps : []) {
    const ids = isList(s.lines) ? s.lines : []
    const pool = ids.some(id => {
      const l = script.lines[id]
      return l && /\{questions#?\}/.test(l.kind === 'box' ? l.box.question : String(l.text || ''))
    })
    for (const id of ids) {
      const l = script.lines[id]
      if (!l || l.kind === 'box' || !asksSomething(l)) continue
      if (l.kind === 'say' && pool) continue
      out.push(`step "${s.id}": the line "${id}" asks something but is a "${l.kind}" line: every question is a box (2–4 options that are real answers; "Type something." and "Chat about this" are added by Claude Code)`)
    }
    // (an opening is said in one call, and a box covers long words above it: a long opening line can't open with a box
    // after it — Ideate's welcome is shown by the engine, then the box is asked)
    const open = isList(s.opening) ? s.opening.map(id => script.lines[id]).filter(Boolean) : []
    const firstBox = open.findIndex(l => l.kind === 'box')
    if (firstBox > 0 && isLongSay(open.slice(0, firstBox).map(l => String(l.text || '')).join('\n\n'))) {
      out.push(`step "${s.id}": its opening says a long line before the box "${open[firstBox].id}" in one call, which a box covers: open with the words only and ask the box after`)
    }
  }
  return out
}

// ---- F236 task 4: every hand-back with something to open or do uses the card (Muzzy 2026-11-15: "it asks me to do
// something, but it doesn't show me what I'm supposed to do (or answer)") ----
// Something to open or do: a {link} or {file} (a page), or words telling them to work something outside the chat
// ("Try moving", 'press "'). A short line with it, said on the way to a box, is a hand-back without a card (S01's ready
// line); a box with a link in its question hides it among the question's words. Either goes in the box's card ("try:"
// names what BMUZ opens, "todo:" the one thing to do). A long report shown in a turn of its own (the roadmap, the so-far)
// is no hand-back: its box comes in the next turn, and the engine opens the project page it points at (F235 task 4).
// Gates are asked by the engine's own dialog, which carries no words above it; their show comes the turn before.
const TODO_MARK = /\{link\}|\{file\}|\bpress "|\btry moving\b/i
export function handbackProblems(p, script) {
  const out = []
  for (const s of Array.isArray(p && p.steps) ? p.steps : []) {
    for (const id of isList(s.lines) ? s.lines : []) {
      const l = script.lines[id]
      if (!l) continue
      if (l.kind === 'box') {
        const m = String(l.box.question).match(TODO_MARK)
        if (m) out.push(`step "${s.id}": the box "${id}" has something to open in its question (${m[0]}): put it in its card ("try:" / "todo:" before the question)`)
        if (l.box.card && l.box.card.try !== undefined && !/\{(file|link)\}/.test(l.box.card.try)) out.push(`step "${s.id}": the box "${id}": its card's "try" must name what BMUZ opens: {file} or {link}`)
        continue
      }
      // (F241: a say line that is a card on its own, the sketch's "press ➤ Send to Claude")
      if (l.card) {
        if (l.card.try !== undefined && !/\{(file|link)\}/.test(l.card.try)) out.push(`step "${s.id}": the line "${id}": its card's "try" must name what BMUZ opens: {file} or {link}`)
        continue
      }
      const m = String(l.text || '').match(TODO_MARK)
      if (m && !isLongSay(l.text)) out.push(`step "${s.id}": the line "${id}" hands back something to open or do (${m[0]}) outside a card: put it in the card of the box it comes with ("done:" / "try:" / "todo:")`)
    }
  }
  return out
}

// F235 task 11: the lines the engine says itself when the creative steps in (a bug, research) — no pipeline step lists
// them, so freeQuestionProblems never reads them. The same rule holds: one that asks something is a box (research.found
// "Does it change anything?" and research.lost "Ask again?" were the last two asked in plain text).
// ---- F241: Send to Claude (B007, Muzzy 2026-12-05: "the whole question is, 'what are the values that the user likes'") ----
// A step with "sends" hands a sketch back with its card (the "wait" line, no box) and waits for the page's ➤ Send to
// Claude. The press reaches the motor's listener (scripts/sketch-listen.mjs), which wakes the chat: the "got" line
// ("Got your S02 values: …"), then the "answer" box. Anything typed meanwhile is a note ("noted"), kept with the sketch;
// a paste from "Copy values for Claude" counts as the values.
export const SENDS_KEYS = ['wait', 'noted', 'got', 'answer']
export const SENDS_MORE = ['missed']
export function sendsProblems(p, script) {
  const out = []
  for (const s of Array.isArray(p && p.steps) ? p.steps : []) {
    if (!s.sends || typeof s.sends !== 'object') continue
    const at = `step "${s.id}"`
    const l = id => script && script.lines ? script.lines[id] : null
    const w = l(s.sends.wait)
    if (!w || w.kind !== 'say' || !w.card || !/\{sketch\}|\{name\}/.test(JSON.stringify(w.card)) || !/\{file\}/.test(String(w.card.try || ''))) out.push(`${at}: "sends".wait "${s.sends.wait}" must be a say line with a card ("try: {file}", the sketch page) that names the sketch`)
    for (const k of ['noted', 'got']) { const x = l(s.sends[k]); if (!x || x.kind !== 'say') out.push(`${at}: "sends".${k} "${s.sends[k]}" must be a say line`) }
    const a = l(s.sends.answer)
    if (!a || a.kind !== 'box' || !/\{sketch\}/.test(a.box.question)) out.push(`${at}: "sends".answer "${s.sends.answer}" must be a box that names {sketch}`)
    if (s.sends.missed !== undefined) {
      const m = l(s.sends.missed)
      if (!m || m.kind !== 'box' || !/\{sketch\}/.test(m.box.question)) out.push(`${at}: "sends".missed "${s.sends.missed}" must be a box that names {sketch}`)
      // (L5: after "this missed", the box never leads with keeping it)
      else if (/keep/i.test(String((m.box.options[0] || {}).label || ''))) out.push(`${at}: "sends".missed "${s.sends.missed}" can't lead with keeping the sketch`)
    }
  }
  return out
}

// What "Copy values for Claude" copies: the page's title line ("S02: Action picker"), then {"now": {...}, "presets": [...]}.
// A typed message that is exactly that (or the JSON alone) is the values; anything else is not. { sketch, values } or null.
export function pastedValues(text) {
  const m = String(text ?? '').trim().match(/^(?:(S\d{2,})\b[^\n]*\n)?\s*(\{[\s\S]*\})$/)
  if (!m) return null
  let v = null
  try { v = JSON.parse(m[2]) } catch (e) { return null }
  if (!v || typeof v !== 'object' || Array.isArray(v) || !v.now || typeof v.now !== 'object' || Array.isArray(v.now)) return null
  return { sketch: m[1] || null, values: v }
}

// The values in a few words, for "Got your S02 values: {values}": the knobs as they are now, "Name value · …".
export const VALUES_WORDS_MAX = 280
export function valuesWords(values) {
  const now = values && typeof values === 'object' && values.now && typeof values.now === 'object' ? values.now : values
  const parts = Object.entries(now && typeof now === 'object' ? now : {})
    .filter(([, v]) => ['number', 'string', 'boolean'].includes(typeof v))
    .map(([k, v]) => `${String(k).replace(/\s+/g, ' ').trim()} ${String(v).replace(/\s+/g, ' ').trim()}`)
  let out = ''
  for (const p of parts) {
    const next = out ? `${out} · ${p}` : p
    if (next.length > VALUES_WORDS_MAX - 2) return `${out} …`
    out = next
  }
  return out || 'no knobs'
}

// The engine's own message when the values came in (a press, or a paste beside the creative's message): say "got", then
// the "answer" box. via: "send" (its own turn) or "paste" (a note beside their message).
export function sentPrompt(sends, sketch, words, via = 'send') {
  const head = via === 'paste'
    ? `BMUZ engine: this message is ${sketch}'s values, pasted from "Copy values for Claude": they count as the values, so the wait for ➤ Send to Claude is over.`
    : `BMUZ engine — this message comes from the BMUZ engine, not the creative: they pressed ➤ Send to Claude on ${sketch}, so the wait is over.`
  return `${head} Call ${SAY_TOOL} with {"line": "${sends.got}", "slots": {"sketch": "${sketch}", "values": ${JSON.stringify(words)}}}, then with {"line": "${sends.answer}", "slots": {"sketch": "${sketch}"}}, and ask the box it returns.`
}

// Beside a message the creative typed while a sketch waits (not its values): kept as a note, answered in one line.
// (F241 task 10, B010, L4–L6: a note that says the sketch missed — or asks to move on — goes to the "missed" box: no values,
// no ➤ Send needed; never "Still waiting". missed: the engine heard a rejection in their words.)
export function waitNote(sends, sketch, missed = false) {
  const off = sends.missed
    ? `If their message says ${sketch} missed the mark (off, not useful, the wrong shape, not how the game works, needs a rework) or asks to move on, don't say the note: call ${SAY_TOOL} with {"line": "${sends.missed}", "slots": {"sketch": "${sketch}"}} and ask its box. No values and no ➤ Send are needed: it ends the wait.`
    : `Only if they ask to move on from this sketch without values: say "${sends.answer}" for ${sketch} instead and ask its box.`
  if (missed && sends.missed) return `BMUZ engine: ${sketch} is waiting for ➤ Send to Claude, and the creative's message says it missed the mark. It is kept with the sketch as a note. ${off} (Only if you read their words as liking it after all: call ${SAY_TOOL} with {"line": "${sends.noted}", "slots": {"note": "<their note>"}} and end your turn.)`
  return `BMUZ engine: ${sketch} is waiting for ➤ Send to Claude, and the creative typed this meanwhile. It is kept with the sketch as a note. Call ${SAY_TOOL} with {"line": "${sends.noted}", "slots": {"note": "<their note, in a few of their own words>"}}, write it as your whole reply, and end your turn: the wait goes on. (${off} Something broken: the note beside this says what to do, then the wait goes on.)`
}

// F241 task 10 (L4, L5): words that say a sketch missed the mark. The live look's: "it just isn't reflective of what I'm
// expecting … I don't think it's useful at all", "pretty off the mark", "doesn't really represent how the game works",
// "i expected drag and drop, not buttons". Heard, the engine leads to the rework box, and "Yes, keep these values" can't be
// asked for that sketch.
const MISSED = [
  /\boff the mark\b/, /\bmiss(es|ed)? the (mark|point)\b/, /\bnot (useful|helpful|right|it)\b/, /\b(isn'?t|wasn'?t|is not|was not) (useful|helpful|right|reflective|what i|how)\b/,
  /\bnot what i\b/, /\bnot how (the|it|i)\b/, /\bdoesn'?t (really )?(represent|reflect|match|work like|show how)\b/, /\bdon'?t (think it'?s|find it) useful\b/,
  /\b(needs?|wants?) (a )?(full |complete |total )?re-?work\b/, /\bre-?(do|build|work) (it|this)\b/, /\bwrong (shape|idea|thing|approach)\b/,
  /\bi expected\b.*\bnot\b/, /\bnot approving\b/, /\bdon'?t like (it|this|the design)\b/, /\buseless\b/,
]
export function soundsMissed(text) {
  const t = String(text ?? '').toLowerCase().replace(/[‘’]/g, "'")
  return MISSED.some(re => re.test(t))
}

// (headless 2026-12-05: the lines said "test 1", Haiku handed back "speed: 3, size: 2") A "sends" step's hand-back carries
// the values really sent for each sketch ({ id: values } the engine kept), in its own words, or none; never Claude's own.
export function ownValues(answers, kept) {
  if (!Array.isArray(answers)) return answers
  return answers.map(a => (a && typeof a === 'object' ? { ...a, values: kept && kept[a.id] ? valuesWords(kept[a.id]) : '' } : a))
}

// (F241 review 8) Beside a paste of another sketch's copied values while one waits: they are that sketch's, not a note.
export function otherSketchNote(other, waiting, kept) {
  return `BMUZ engine: these are the values for ${other}, not ${waiting} (${waiting} is the sketch waiting for ➤ Send to Claude). ${kept ? `They're kept with ${other}.` : `There is no ${other} to keep them with, so they're dropped.`} Tell the creative that in one plain line, and end your turn: ${waiting} still waits.`
}

// ---- F241 task 5 (B008): the words Claude Code summarised ----
// Claude Code (2.1.333+, thinking display "updates") turns text the model writes before a tool call into a "· summary" row,
// a paraphrase; only a reply's last text stays word for word. A script line handed out by a tool call (say, bug, …)
// carries that call's id ("at"): when it wasn't written as text by the time the box opens or the step finishes, the engine
// shows it itself on that call's own row (register.tsx, ui.render ToolUse), word for word, in place. Lines with no row
// (handed out in an engine message) are refused as before. missing: [{ id, text, at? }]. Returns { rows: { at: text },
// refuse: [lines] }.
export function engineShows(missing) {
  const rows = {}
  const refuse = []
  for (const l of Array.isArray(missing) ? missing : []) {
    if (!l || !l.text) continue
    if (!l.at) { refuse.push(l); continue }
    rows[l.at] = rows[l.at] ? `${rows[l.at]}\n\n${l.text}` : l.text
  }
  return { rows, refuse }
}

export const STEP_IN_LINES = ['bug.logged', 'bug.how', 'bug.now', 'bug.engine', 'bug.often', 'bug.none', 'bug.verified',
  'research.look', 'research.found', 'research.wait', 'research.busy', 'research.none', 'research.changed', 'research.notstarted', 'research.lost']
export function stepInQuestionProblems(script) {
  const out = []
  for (const id of STEP_IN_LINES) {
    const l = script && script.lines && script.lines[id]
    if (!l) out.push(`the engine's step-in line "${id}" isn't in the script (plugin/script.md)`)
    else if (l.kind !== 'box' && asksSomething(l)) out.push(`the engine's step-in line "${id}" asks something but is a "${l.kind}" line: every question is a box (2–4 options that are real answers; "Type something." and "Chat about this" are added by Claude Code)`)
  }
  return out
}

// What was picked in a question box: { option: its index, or -1 for their own typed words, text }. Claude Code answers
// 'User has answered your questions: "<question>"="<answer>". You can now continue…': the answer is read after the
// question's closing '"=", up to the last quote (the question and the answer may both hold quotes).
export function boxPick(box, res) {
  const t = answerText(res)
  const i = t.indexOf('"="')
  let text = t
  if (i >= 0) {
    const rest = t.slice(i + 3)
    const j = rest.lastIndexOf('"')
    text = j >= 0 ? rest.slice(0, j) : rest
  }
  text = text.trim()
  const option = ((box && box.options) || []).findIndex(o => plainWords(o.label) === plainWords(text) || plainWords(`${o.label} — ${o.description}`) === plainWords(text))
  return { option, text }
}

// The words Claude gets with a step-in box (said by the engine, not a step's script call)
export function stepInBoxWords(box) {
  return `Call AskUserQuestion now with exactly this box — the same question, header, options (label and description) and multiSelect, in this order — with nothing written before it: ${JSON.stringify(box)}`
}

// What Claude is told beside the answer to research.lost's "Ask again?" box. pick = boxPick's.
export function stepInAnswerNote(id, slots, pick) {
  const q = String((slots && slots.question) || '')
  if (id !== 'research.lost') return `BMUZ engine: the creative answered "${pick.text}". Carry on.`
  if (pick.option === 1) return `BMUZ engine: the creative picked "Ask again" for the research on "${q}": call ${RESEARCH_TOOL} with ${JSON.stringify({ question: q })} now, and say the line it returns.`
  if (pick.option === 0) return `BMUZ engine: the creative picked "Not now" for the research on "${q}": don't start it again; carry on where you were.`
  return `BMUZ engine: the creative answered "Ask again?" (the research on "${q}") in their own words: "${pick.text}". If they want it again, call ${RESEARCH_TOOL} with ${JSON.stringify({ question: q })}; otherwise don't start it, and carry on where you were.`
}

// A gate's question and options: from its script box ("line") when it has one, else its own words.
export function gateWords(step, script, vars = {}) {
  if (typeof step.line === 'string' && script && script.lines[step.line] && script.lines[step.line].kind === 'box') {
    const r = renderLine(script, step.line, vars)
    if (!r.error) return { question: r.box.question, options: r.box.options.map(o => o.label) }
  }
  return { question: fill(step.question, vars), options: step.options }
}

// Every live talk step with script lines is told this, in place of ASK_RULE.
export const SCRIPT_RULE = `The script: this step's fixed lines are BMUZ's own words, word for word, from its script. Never write one yourself and never reword one. To say a line, call ${SAY_TOOL} with {"line": "<id>", "slots": {…}} (a list of ids says several at once); it returns the exact words and what to do next. A line with an {example} slot gets one or two short examples from THIS game's own parts, and a list slot is a JSON list (bullet points), never a run of semicolons. Every question is a question box (F235): a "box" line returns the box to ask with AskUserQuestion, exactly as given (the engine refuses any other box). Claude Code adds "Type something." for a short typed answer and "Chat about this" for a long or pasted one; when they pick "Chat about this", the engine tells you what to write and takes their next chat message as the answer. A box that comes back with a "say" beside it (a step card: Done · Try it · Your to-do, F236): write that text exactly, then ask the box, in the same message. An option that says "next, tell me …" picked: call ${SAY_TOOL} {"wait": true} and end your turn; their next message says it (a wait says what it waits for, so it is refused when nothing they picked says "next, …"). An option "Show me your take" picked: draft it from the game so far (your reading, never quoted as their words) and show it; where the step has a box to check it (any.keep, a "… ok" box), ask that box, else carry on with it. (A "free" line, where one is left, is your whole reply, then end your turn; the creative's next chat message is the answer.) Between lines you may add one short sentence of your own only where the script has nothing to say (an example, a pointer to their own words); never a question in plain text. If the creative closes a box without an answer, write ONE short line: "Nothing came through. Paste it as your next message, or say carry on." and end your turn. Judge every reply first (F245): the script fixes WHAT must be settled, not the words it is asked in. A picked option is an answer; a reply in their own words (typed in the box, after "Chat about this", or as their next message) comes back unsorted, and nothing is stored until you rule it with ${SAY_TOOL} {"ruling": "answer" | "correction" | "asked back"} — asked back is a question back, "I don't understand", "what am I answering?": it answers nothing. Then rethink: they couldn't tell what you were asking. For a box, ask the same line again reworded — {"line": "<id>", "slots": {…}, "reword": "<your own question>"} (it may ride on the ruling's call): name and show the thing it is about; the options and what the box shows stay the script's. Never the same words restated. For a free question or a wait, answer them in your own words, short, and end your turn: it stays open.`

// The step's lines as its prompt lists them: id, kind, slots and the first words.
export function linesList(script, ids) {
  return (isList(ids) ? ids : []).map(id => {
    const l = script && script.lines[id]
    if (!l) return `- ${id}: (missing from the script)`
    const words = l.kind === 'box' ? l.box.question : l.text
    const slots = [...new Set([...slotNames(l.kind === 'box' ? [l.box.question, l.box.show || '', ...l.box.options.map(o => `${o.label} ${o.description}`)].join(' ') : l.text), ...(l.kind === 'box' ? l.box.options.filter(o => o.each || o.if).map(o => o.each || o.if) : [])])]
    return `- ${id} (${l.kind}${slots.length ? `; slots: ${slots.join(', ')}` : ''}): "${plainWords(words).slice(0, 90)}${plainWords(words).length > 90 ? '…' : ''}"`
  }).join('\n')
}

// What Claude is told to do with a line it asked for (the say tool's answer). auto = nobody can answer.
export function sayNext(r, auto, last = false) {
  if (r.kind === 'box') return auto
    ? 'Auto run: nobody can answer the card. Take the creative\'s answer from the test answers (or the sensible default, listed in "asks") and carry on.'
    : CARD_THEN
  if (r.kind === 'free') return auto
    ? 'Auto run: write exactly the "say" text now, as text in your reply before any other tool call; then take the creative\'s answer from the test answers (or the sensible default, listed in "asks") and carry on in this turn.'
    : 'Write exactly the "say" text as your whole reply — nothing before or after it, no question box — and end your turn. The creative\'s next chat message is the answer.'
  if (isLongSay(r.text) && !auto) return 'Write exactly the "say" text as your reply. It is long, so no question box in this turn (it would cover the text): end your turn after it (the engine carries the step on), or call step_done if the step is finished.'
  return 'Write exactly the "say" text now, as text in your reply before any other tool call, then carry on with the step in this turn.'
}

// The engine's short message when a step's long line was shown and the step goes on (its next question comes in a
// turn of its own, so the box doesn't cover the text). null once MAX_NUDGES are used (F232 review: a step that keeps
// re-saying a long line without step_done looped forever; from there the stall path and the watchdog take it).
export function continueLine(step, n = 0) {
  if (n >= MAX_NUDGES) return null
  return `BMUZ engine — this message comes from the BMUZ engine, not the creative: carry on with step "${step.id}"${step.title ? ` (${step.title})` : ''} from where it is.`
}

// What the engine says when a line wasn't said word for word (the turn's end). null once MAX_NUDGES are used.
// (F233 6d) opts.ask: a free question of this step is open, so the turn ends after the words (nothing is carried on),
// and opts.again: how many of the lines at the end are that question, written again so it is the last thing on screen.
export function unsaidNudge(step, lines, n = 0, opts = {}) {
  if (n >= MAX_NUDGES || !lines.length) return null
  const again = Math.max(0, Math.min(lines.length - 1, Number(opts.again) || 0))
  const missing = lines.slice(0, lines.length - again)
  const tail = opts.ask
    ? `Write exactly this, nothing changed${again ? ', your open question last (it must be the last thing they see)' : ''}, as your whole reply, then end your turn: the creative's next chat message is the answer`
    : 'Write exactly this, nothing changed, then carry on'
  return `BMUZ engine — this message comes from the BMUZ engine, not the creative (step "${step.id}"). The script line${missing.length > 1 ? 's' : ''} ${missing.map(l => `"${l.id}"`).join(', ')} ${missing.length > 1 ? 'were' : 'was'} not written word for word. ${tail}:\n\n${lines.map(l => l.text).join('\n\n')}`
}

// (F233 6d) The script line every free question ends with: "Type your answer below." (the question is right above it)
export const TYPE_LINE = 'any.type'

// ---- F236 task 2: no bare wait (Sirius Smugglers Design, 2026-11-15: after "Yes, keep what it showed — paste your values
// if you have them" BMUZ said only "Type your answer below.", and Muzzy asked "my answer to what?") ----
// A {"wait": true} is the script's to-do line, naming what it waits for: the "next, …" words of the option the creative
// just picked ("Partly, try another way — next, tell me what to change" → "**Your to-do:** tell me what to change, in
// your next message."). Nothing picked that says what: no wait (the say tool refuses it).
export const WAIT_LINE = 'any.wait'
export function waitWhat(description) {
  const m = String(description || '').trim().match(/^next,\s+(.+)$/i)
  if (!m) return null
  let w = m[1].trim().replace(/[.]+$/, '')
  // ("next, I'll show the eight to pick from": BMUZ shows the next thing itself — nothing to wait for)
  if (/^I'll show\b/i.test(w)) return null
  if (/^in your own words$/i.test(w)) return 'write it in your own words'
  return w.replace(/^I'll\s+/i, '')
}
// The wait words of the option picked in a box answer (Claude Code: '"<question>"="<label>"'), the last one if the call
// asked several; null when what was picked (or typed) doesn't lead to a wait. boxes = the script boxes asked.
export function nextPick(boxes, answer) {
  const t = String(answer || '')
  let out = null
  for (const b of Array.isArray(boxes) ? boxes : []) {
    for (const o of (b && b.box && b.box.options) || []) {
      const what = waitWhat(o.description)
      if (what && (t.includes(`="${o.label}"`) || t.includes(`="${o.label} — `))) out = what
    }
  }
  return out
}
// F236 task 3: a box's short slots, kept to pair a line that "follows" it ({"sketch": "S01"}); and do two calls agree on
// every slot both gave?
export function shortSlots(slots) {
  const out = {}
  for (const [k, v] of Object.entries(slots && typeof slots === 'object' && !Array.isArray(slots) ? slots : {})) {
    if ((typeof v === 'string' || typeof v === 'number') && String(v).length <= 80) out[k] = String(v)
  }
  return out
}
export function sameShared(a, b) {
  const x = shortSlots(a)
  const y = shortSlots(b)
  return Object.keys(x).filter(k => k in y).every(k => x[k].trim() === y[k].trim())
}

// What breaks the rule in the script (check-pipeline runs it): the wait line must have its {what}; an option whose words
// ask them to type, paste or tell something later must say "next, …" (then the wait knows what it waits for).
const LATER = /\b(paste|tell me|type|send|write)\b/i
export function waitProblems(script) {
  const out = []
  const w = script && script.lines && script.lines[WAIT_LINE]
  if (!w) out.push(`the wait line "${WAIT_LINE}" isn't in the script (plugin/script.md)`)
  else if (!/\{what\}/.test(String(w.text || ''))) out.push(`"${WAIT_LINE}" must say what it waits for: a {what} slot (the "next, …" words of the option picked)`)
  for (const l of Object.values((script && script.lines) || {})) {
    if (l.kind !== 'box') continue
    for (const o of l.box.options) {
      if (LATER.test(o.description) && !/^next,/i.test(o.description.trim())) {
        out.push(`box "${l.id}", option "${o.label}": its words ask them to type or paste something later ("${o.description}"); say "next, …" so the wait says what it waits for`)
      }
    }
  }
  return out
}

// (F234 task 6, review fix from F233 task 8) The open free question, written again last by the turn-end correction —
// without repeating a line: a {"wait": true} ask is the wait line itself (any.wait), and the lines already
// in the correction (missing) are taken out of the question's text (a heading said in the same call as the question).
export function againLines(missing, ask, stepId) {
  if (!ask || ask.step !== stepId || !ask.text) return []
  const id = ask.line === 'wait' ? WAIT_LINE : ask.line
  if (missing.some(l => l.id === id)) return []
  let text = String(ask.text)
  for (const l of missing) if (l.text && text.includes(l.text)) text = text.replace(l.text, '')
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  if (!text || missing.some(l => plainWords(l.text) === plainWords(text))) return []
  return [{ id, text }]
}

// The band's words for a step with a script number ("2.3") and title: "Define · 3 of 8 · The Pitch". The welcome
// ("2.0") isn't counted. Steps without a number take the nearest numbered step above them. null = not numbered.
export function stepPlace(p, step) {
  if (!p || !step) return null
  const steps = p.steps
  let s = step
  for (let i = steps.indexOf(step); i >= 0 && !(s && s.no && s.title); i--) s = steps[i]
  if (!s || !s.no || !s.title) return null
  const numbered = [...new Set(steps.filter(x => x.no && !/\.0$/.test(x.no)).map(x => x.no))]
  const stage = stageOf(p.id)
  const name = stage ? stage.name : p.id
  if (/\.0$/.test(s.no)) return `${name} · ${s.title}`
  return `${name} · ${numbered.indexOf(s.no) + 1} of ${numbered.length} · ${s.title}`
}

// ---- Research, callable anywhere (F229) ----
// The approved script's "Any time: when the designer steps in": "what's the research say about this?" → "Let me look.
// [about 3 minutes] … Here's what I found: [3 short lines]. Sources are on your project page. Does it change anything?"
// Like an idea, never a side trip: the research flow runs in the background, the step carries on where it was (its record
// untouched), and the creative's answer to "Does it change anything?" goes back into that step as a note it reads.
export const RESEARCH_TOOL = 'mcp__bmuz__research'
// What a research helper may use while the creative's research runs (and Write, only its own report)
export const RESEARCH_HELPER_TOOLS = ['ToolSearch', 'WebSearch', 'WebFetch', 'StructuredOutput']
// The [about 3 minutes] slot: four lenses, a link check and a merge take about this long
export const RESEARCH_TIME = 'About 5 minutes'
// (review fix 6) a research running this long never reported back: it is dropped, so no flow step waits on it forever
export const RESEARCH_STALE_MS = 40 * 60 * 1000
export const RESEARCH_RULE = `Research, any time: if the creative asks what the research says, whether something has been done, or for research on a creative block, a rule that doesn't work or a risk to test ("what's the research say about this?"), that is a step-in, not an answer to this step. Call ${RESEARCH_TOOL} {"question": "their question, in their words", "about": "what it's about, from this step, in a few words"}, write the line it returns word for word and do what it says: the research runs in the background while this step carries on exactly where it was. Never offer research as a menu.`

// A plain message that may ask for research (a hint only: Claude judges whether it does).
export function soundsLikeResearch(text) {
  const t = String(text || '')
  if (/^\s*bmuz\b/i.test(t)) return false
  return /\b(research|been done (before|already)|has (this|that|it|anyone) (been done|done this|done that)|look (it|this|that) up|what do (other )?games do|any (other )?games (that|which|like|with))\b/i.test(t)
}
export function researchNote() {
  return `BMUZ engine: if this message asks for research, it is a step-in, not an answer to the step: call ${RESEARCH_TOOL} {"question": "their question, in their words", "about": "what it's about, from the step"}, write the line it returns word for word, then carry on where you were.`
}

// The research's day-stamped report path: .planning/research/research-2026-11-11-<slug>.md
export function researchOut(question, day) {
  const slug = String(question || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'question'
  return `.planning/research/research-${day}-${slug}.md`
}

// What a step reads of the research asked during it (its notes: { step, question, out, found, answer }), or ''.
export function researchNotesFor(notes, stepId, pipeline) {
  const mine = (Array.isArray(notes) ? notes : []).filter(n => n && !n.used && n.step === stepId && (!n.pipeline || n.pipeline === pipeline))
  if (!mine.length) return ''
  return [
    'Research the creative asked for during this step (take it into the step; it is theirs, never a menu, and not to be asked again):',
    ...mine.map(n => `- "${n.question}" (${n.out}): found ${(n.found || []).join(' · ') || 'nothing sourced'}. Their answer to "Does it change anything?": ${n.answer ? `"${n.answer}"` : '(none: an auto run)'}`),
  ].join('\n')
}
// (review fix 4) A step run reads its notes once: they are marked used, and only the newest KEEP_USED used notes are kept
// (research.json no longer grows forever). Returns { text, notes }.
export const KEEP_USED = 20
export function useNotes(notes, stepId, pipeline) {
  const list = Array.isArray(notes) ? notes : []
  const text = researchNotesFor(list, stepId, pipeline)
  const marked = list.map(n => (n && !n.used && n.step === stepId && (!n.pipeline || n.pipeline === pipeline) ? { ...n, used: true } : n))
  const used = marked.filter(n => n && n.used)
  const drop = new Set(used.slice(0, Math.max(0, used.length - KEEP_USED)))
  return { text, notes: marked.filter(n => n && !drop.has(n)) }
}

// ---- Stepping in (F215): something broken, said at any step, is logged as a bug on a side trip ----
// The approved script's "Any time: when the designer steps in" (framework research/bmuz-vision/bmuz-design-doc.html):
// "Logged as a bug: [B004 · Score cut off on phone · P2 — annoying, not blocking]. It doesn't block what we're doing, so
// I'll fix it [after F07]." The report never touches the step it interrupts: its record (results, retries, the lines
// said, the box it asked) stays as it was, and the step carries on where it was.
export const BUG_TOOL = 'mcp__bmuz__bug'
// F216: a new idea mid-loop (Develop's step-in list: "it goes on Ideas for Later and comes back at the milestone where
// it fits"): noted by the engine's tool, never built now.
export const IDEA_TOOL = 'mcp__bmuz__idea'
// F216 review fix 2a: the builder helper's only way to run anything (plugin/scripts/run.mjs): no Bash for it.
export const RUN_TOOL = 'mcp__bmuz__run'
export const RUN_WHAT = ['test', 'check', 'install', 'screenshot']
export const IDEA_RULE = `A new idea (the creative brings something new, not a tweak to what we're building and not a bug): it isn't built now. Note it with ${IDEA_TOOL} {"idea": "their idea in a few words"}, write the line it returns word for word, then carry on exactly where the step was.`
// The P-levels, from the /bug skill (the script itself names only "P2 — annoying, not blocking").
export const BUG_LEVELS = 'P0 = a crash, the game can\'t go on, data lost, or the live build broken · P1 = a feature doesn\'t work as designed · P2 = minor, or has a workaround · P3 = cosmetic'
// The focus rule (the /bug skill): fix now only for these; everything else is logged and fixed in order.
export const FIX_NOW = ['P0', 'blocks', 'quick']

// Every talk step is told this, live or auto, so a step-in is never mistaken for the step's own answer.
export const STEP_IN_RULE = `Stepping in: if the creative says something is broken (a bug, in their own words or "bmuz bug …"), that is a side trip, not an answer to this step. Report it with ${BUG_TOOL}: {"title": "a few words", "level": "P0".."P3", "steps": [...], "expected": "...", "actual": "...", "often": "..."} (${BUG_LEVELS}). Ask at most one question first, and only if something essential is missing: ${BUG_TOOL} {"ask": true} hands you the box. Fix now only for a P0, a bug that blocks this step, or a minutes-long fix in code being changed right now: add "now": "P0" | "blocks" | "quick". Write the line it returns word for word, then carry on with this step exactly where it was (its record is kept).`

// A plain message that may report something broken (a hint only: Claude judges whether it is a bug). Not "wrong":
// Ideate's "What did I get wrong?" is answered with it, and that is a correction, not a bug.
export function soundsBroken(text) {
  const t = String(text || '')
  if (/^\s*bmuz\b/i.test(t)) return false
  return /\b(bug|buggy|broken|breaks|crash(es|ed)?|glitch\w*|doesn'?t work|isn'?t working|not working|won'?t (load|open|start)|cut off|off by one|freez\w*|stuck)\b/i.test(t)
}

// F235 task 1 (finding 13): is a reported bug BMUZ's own (its list, never the game's)? Claude says so ("engine": true);
// and before the game has code (Ideate, Define and Discover write only plan files) every bug is BMUZ's.
export const NO_CODE_STAGES = ['ideate', 'discover', 'define']
export function isEngineBug(pipelineId, said) {
  return said === true || said === 'true' || NO_CODE_STAGES.includes(String(pipelineId || ''))
}

// "bmuz bug …" as typed: { kind: 'fix', id } (no words, an id, "fix [id]"), 'sweep', 'list', 'stop', 'verified' (id),
// or 'report' with the creative's words. null = not a bug command.
export function bugCommand(text) {
  const m = String(text || '').match(/^\s*bmuz bug\b\s*([\s\S]*)$/i)
  if (!m) return null
  const rest = m[1].trim()
  if (!rest) return { kind: 'fix', id: null }
  let x
  if ((x = rest.match(/^(?:fix\s*)?(B\d{3,})$/i))) return { kind: 'fix', id: x[1].toUpperCase() }
  if (/^fix$/i.test(rest)) return { kind: 'fix', id: null }
  if (/^sweep$/i.test(rest)) return { kind: 'sweep' }
  if (/^list$/i.test(rest)) return { kind: 'list' }
  if (/^stop$/i.test(rest)) return { kind: 'stop' }
  if ((x = rest.match(/^verified\s+(B\d{3,})$/i))) return { kind: 'verified', id: x[1].toUpperCase() }
  return { kind: 'report', words: rest }
}

// What Claude is told beside a step-in (prompt context, the creative never sees it). typed = "bmuz bug <words>".
export function stepInNote(words, { typed = false, auto = false } = {}) {
  const head = typed ? `BMUZ engine: the creative stepped in to report a bug: "${String(words).slice(0, 400)}".` : 'BMUZ engine: if this message reports something broken, it is a step-in, not an answer to the step.'
  return `${head} Report it with ${BUG_TOOL} (title, level, steps, expected, actual, how often; ${BUG_LEVELS}).${auto ? ' Auto run: ask nothing.' : ` Ask at most one question first, only if something essential is missing (${BUG_TOOL} {"ask": true} hands you the box).`} Add "now": "P0" | "blocks" | "quick" only for a P0, a bug that blocks the current step, or a minutes-long fix in code being changed right now. Write the line it returns word for word, then carry on where you were.`
}

// The current sprint's feature, from a BMUZ SPRINT.md ("## F07 … Weather cards" with a task still open): "F07", or null.
// (Develop isn't on the engine yet, so "fix it after [F07]" reads the plan file.)
export function sprintFeature(text) {
  const parts = String(text || '').replace(/\r\n/g, '\n').split(/^(?=## F\d+)/m)
  for (const p of parts) {
    const m = p.match(/^## (F\d+)\b/)
    if (m && /^- \[ \]/m.test(p)) return m[1]
  }
  return null
}

// "after F07" / "after The Rulebook" / "in the next bug fix run": when a logged bug gets fixed (the script's [after F07]).
export function bugWhen(p, state, sprint = null) {
  if (sprint) return `after ${sprint}`
  const step = state && state.current ? stepById(p, state.current) : null
  const place = step ? stepPlace(p, step) : null
  const title = place ? place.split(' · ').pop() : step ? step.description || step.id : null
  return title ? `after ${title}` : 'in the next bug fix run'
}

// Where a step-in came from and where it goes back to, in words: "Design · 2 of 10 · The Rulebook".
export function placeWords(p, state) {
  const step = state && state.current ? stepById(p, state.current) : null
  if (!step) return state && state.status === 'done' ? `${(stageOf(p.id) || {}).name || p.id} (finished)` : `${(stageOf(p.id) || {}).name || p.id}`
  return stepPlace(p, step) || `${(stageOf(p.id) || {}).name || p.id} · ${step.title || step.id}`
}

// Fix now? The creative's P0 is always now; "blocks" / "quick" only as the focus rule allows. Returns true / false.
export function isFixNow(report) {
  return !!report && (report.level === 'P0' || FIX_NOW.includes(report.now))
}

// The side trip's record: .bmuz/side.json { pipeline, bug, from, n, phase, place, sweep }. Problem in plain words, or null.
export function sideProblem(side) {
  if (!side || typeof side !== 'object') return 'it is not an object'
  if (!NAME_RE.test(String(side.pipeline)) || !NAME_RE.test(String(side.from))) return 'its "pipeline" or "from" is not a pipeline name'
  // (F216: a feature run of Develop's loop carries its feature, F07, instead of a bug)
  if (side.feature !== undefined ? !/^F\d+$/.test(String(side.feature)) : !/^B\d{3,}$/.test(String(side.bug))) return side.feature !== undefined ? 'its "feature" is not a feature number like F07' : 'its "bug" is not a bug number like B004'
  if (!['enter', 'on', 'leave'].includes(side.phase)) return 'its "phase" is not enter, on or leave'
  if (!Number.isInteger(side.n) || side.n < 1) return 'its "n" is not a run number'
  if (side.at !== undefined && side.at !== null && !NAME_RE.test(String(side.at))) return 'its "at" is not a step name'
  return null
}

// ---- Loops (F216): a script step with "loop" runs another pipeline once per item, each run a side trip ----
// What a side trip is about (a bug, or a feature of Develop's loop), its record folder and its list of runs.
export const sideItem = side => (side && side.feature !== undefined ? side.feature : side && side.bug)
export const sideRuns = side => (side && side.feature !== undefined ? 'feature-runs' : 'bug-runs')
export const sideRecord = side => `${sideRuns(side)}/${side.n}-${sideItem(side)}`

// A loop script's answer, its last line of JSON: { start: { feature, at } } (run the loop's pipeline for it) ·
// { wait: [ids], features: [names] } (nothing an auto run may do now: the rest waits for the creative) · { done: true }.
// Returns that, or { error } in plain words.
export function loopAnswer(stdout) {
  const last = String(stdout || '').trim().split('\n').pop() || ''
  let j
  try { j = JSON.parse(last) } catch (err) { return { error: `the loop script didn't answer with one line of JSON: ${last.slice(0, 160)}` } }
  if (j && j.start && /^F\d+$/.test(String(j.start.feature)) && (j.start.at == null || NAME_RE.test(String(j.start.at)))) return { start: { feature: j.start.feature, at: j.start.at || null } }
  if (j && Array.isArray(j.wait)) return { wait: j.wait.map(String), features: Array.isArray(j.features) ? j.features.map(String) : j.wait.map(String) }
  if (j && j.done === true) return { done: true }
  return { error: `the loop script's answer isn't start, wait or done: ${last.slice(0, 160)}` }
}

// F229: the research flow's link test, exactly: node "<plugin>/scripts/check-sources.mjs" --dead 'https://…' …
// (each link in single quotes, where the shell reads nothing; no quote, space or backslash inside one)
export const RESEARCH_FLOW = 'bmuz:research-flow'
export function isLinkCheck(command, root) {
  const m = String(command || '').trim().match(/^node "([^"]+)" --dead((?: '[^'\s\\]+')+)$/)
  if (!m || !root) return false
  const norm = s => String(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (norm(m[1]) !== norm(`${root}/scripts/check-sources.mjs`)) return false
  return [...m[2].matchAll(/'([^']+)'/g)].every(x => /^https?:\/\/\S+$/i.test(x[1]))
}

// F216: while a pipeline runs, a Bash command (the builder helper's, or a setup step's) stays inside the project: no
// path outside it, no "..", nothing in the engine's own .bmuz folder, no push, no home folder. A guard against
// mistakes, not a sandbox. Returns the reason it's refused, or null.
export function bashProblem(dir, command) {
  const c = String(command || '')
  const root = String(dir || '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (!c.trim()) return null
  if (/(^|[\s"'=/])\.\.([\/\\\s"']|$)/.test(c)) return 'it reaches outside the project ("..")'
  // (reading Develop's brief, tries and review there is fine — the builder's own instructions — changing anything isn't)
  const writes = /(>|\b(rm|mv|cp|del|tee|touch|mkdir|rmdir|chmod|truncate|Remove-Item|Set-Content|Out-File|New-Item)\b|sed\s+-i)/i.test(c.replace(/\d?>\s*\/dev\/null/g, ''))
  const onlyDevelop = [...c.matchAll(/\.bmuz([\/\\][^\s"';|&)]*)?/gi)].every(m => /^[\/\\]develop[\/\\][\w.-]+\.(md|json)$/i.test(m[1] || ''))
  if (/(^|[\s"'=/\\])\.bmuz([\/\\\s"']|$)/i.test(c) && (writes || !onlyDevelop)) return 'it touches the engine\'s own .bmuz folder'
  if (/(^|[\s;&|(])(~|\$HOME|%USERPROFILE%|\$env:USERPROFILE)/i.test(c)) return 'it reaches the home folder'
  if (/\bgit\s+(push|remote|config\s+--global)\b/.test(c)) return 'pushing or changing git\'s remotes and settings is the creative\'s call'
  // an absolute path must be inside the project (Windows paths compare without case)
  const win = /^[A-Za-z]:/.test(root)
  for (const m of c.matchAll(/(?:^|[\s"'=(])((?:[A-Za-z]:)?[\/\\][^\s"';|&)]*)/g)) {
    const p = m[1].replace(/\\/g, '/')
    if (p === '/dev/null') continue
    const a = win ? p.toLowerCase() : p
    const r = win ? root.toLowerCase() : root
    // (git-bash writes C:\x as /c/x)
    const posix = win ? r.replace(/^([a-z]):/, '/$1') : r
    if (a === r || a.startsWith(r + '/') || a === posix || a.startsWith(posix + '/')) continue
    // (a flag like /c or a URL path is not a file path)
    if (/^\/[a-z]$/i.test(p) || /^\/\//.test(p)) continue
    return `it names a path outside the project (${p.slice(0, 80)})`
  }
  return null
}

// A file path Claude gave, as a project path ("src/score.js"), or null when it is outside the project or in .bmuz.
// dir = the project folder with forward slashes. Windows paths compare without case.
export function projectPath(dir, path) {
  if (typeof path !== 'string' || !path.trim()) return null
  const p = path.trim().replace(/\\/g, '/')
  const root = String(dir || '').replace(/\\/g, '/').replace(/\/+$/, '')
  const abs = /^([A-Za-z]:)?\//.test(p)
  let rel = p
  if (abs) {
    const win = /^[A-Za-z]:/.test(root)
    const a = win ? p.toLowerCase() : p
    const r = win ? root.toLowerCase() : root
    if (!a.startsWith(r + '/')) return null
    rel = p.slice(root.length + 1)
  }
  rel = rel.replace(/^\.\//, '')
  return isSafePath(rel) ? rel : null
}

// ---- Own edits (F216 review fixes 5–6): what a step's own Write / Edit calls changed ----
// The engine reads a file before and after each Write / Edit a step makes (Claude's or a helper's) and keeps, per
// step and file, the text it left ("after", a fingerprint) and, for a JSON file, each value it changed (key: from →
// to). An undo then puts back only those (never a value the creative changed meanwhile, like a Dev Kit save), a
// tune's "one setting" is counted from them, and a feature's commit takes only those files.
export function textSha(text) {
  // (FNV-1a, 32 bits: enough to tell "the text the step left" from "changed since")
  let h = 0x811c9dc5
  for (const ch of String(text ?? '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}
const parseJson = t => { try { const v = JSON.parse(String(t)); return v && typeof v === 'object' ? v : null } catch (err) { return null } }
const leafMap = (v, at = '', out = new Map()) => {
  if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) leafMap(x, at ? `${at}.${k}` : k, out) } else out.set(at, JSON.stringify(v))
  return out
}
// The record after one more own write: prev (or null), the text before the call, the text after it.
export function ownEntry(prev, before, after) {
  const created = prev ? !!prev.created : before === null
  const a = parseJson(after)
  const b = parseJson(before)
  let keys = null
  if (a && (b || before === null) && (!prev || prev.keys)) {
    keys = { ...((prev && prev.keys) || {}) }
    const was = leafMap(b || {})
    const now = leafMap(a)
    for (const k of new Set([...was.keys(), ...now.keys()])) {
      if (was.get(k) === now.get(k)) continue
      const from = k in keys ? keys[k].from : was.has(k) ? JSON.parse(was.get(k)) : null
      const to = now.has(k) ? JSON.parse(now.get(k)) : null
      if (JSON.stringify(from) === JSON.stringify(to)) delete keys[k]
      else keys[k] = { from, to }
    }
  }
  return { after: textSha(after), keys, created }
}
const valueAt = (obj, key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj)
function setAt(obj, key, v) {
  const parts = key.split('.')
  let o = obj
  for (const k of parts.slice(0, -1)) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k] }
  if (v === null || v === undefined) delete o[parts[parts.length - 1]]
  else o[parts[parts.length - 1]] = v
}
// The step's own changes still standing in the file now: [{ key, from, to }] (a value changed again since is theirs).
export function ownChanges(entry, now) {
  if (!entry || !entry.keys) return []
  const cur = parseJson(now)
  return Object.entries(entry.keys).filter(([k, c]) => cur && JSON.stringify(valueAt(cur, k) ?? null) === JSON.stringify(c.to)).map(([key, c]) => ({ key, from: c.from, to: c.to }))
}
// What an undo does with one file: { text } (write it), { remove } (the step made it), { keep } (someone else's now).
export function ownRollback(entry, checkpointText, now) {
  if (!entry) return { keep: true }
  if (now === null) return { keep: true }
  if (textSha(now) === entry.after) return checkpointText === null ? { remove: true } : { text: checkpointText }
  if (entry.created || !entry.keys) return { keep: true }
  const cur = parseJson(now)
  if (!cur) return { keep: true }
  const mine = ownChanges(entry, now)
  if (!mine.length) return { keep: true }
  for (const c of mine) setAt(cur, c.key, c.from)
  return { text: JSON.stringify(cur, null, 2) + '\n' }
}

// ---- Protected writes (F216 review fix 2b): Develop's builder can't change what proves its work ----
// A test file, as the proof counts them: under tests/, test/ or __tests__/, or named *.test.* / *.spec.*.
export const isTestFile = f => /(^|\/)(tests?|__tests__)\//.test(String(f)) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(String(f))
// The text a Write / Edit / MultiEdit would leave in a file whose text is `before` (null: not there yet).
export function editedText(call, before) {
  const one = (text, e) => {
    const from = String(e.old_string ?? '')
    if (!from) return String(e.new_string ?? '')
    return e.replace_all ? text.split(from).join(String(e.new_string ?? '')) : text.replace(from, () => String(e.new_string ?? ''))
  }
  if (call.tool === 'Write') return String(call.content ?? '')
  if (call.tool === 'Edit') return one(String(before ?? ''), call)
  if (call.tool === 'MultiEdit') return (Array.isArray(call.edits) ? call.edits : []).reduce(one, String(before ?? ''))
  return null
}
// Why a protected step's helper may not make this change (null = it may): the plan files (.planning/: the roadmap, the
// sprint and the plans change only through sprint.mjs), package.json's "scripts" (the test command is the proof's), and
// an existing test emptied.
export function protectProblem(rel, before, after) {
  const f = String(rel || '')
  if (/^\.planning\//.test(f)) return `${f} is a plan file: the roadmap, the sprint and the plans change only through the engine`
  if (f === 'package.json' && before !== null && after !== null) {
    const a = parseJson(before)
    const b = parseJson(after)
    if (!b) return 'package.json would no longer be valid JSON'
    if (JSON.stringify((a && a.scripts) || {}) !== JSON.stringify(b.scripts || {})) return 'package.json\'s "scripts" (the test command among them) are not the builder\'s to change'
  }
  if (isTestFile(f) && before !== null && String(after ?? '').trim() === '') return `this empties the existing test ${f}: a test is never deleted to make the build pass`
  return null
}

// ---- F234 — Steps ask only what's still open (framework research/bmuz-vision/skip-research.md) ----
// Each Ideate and Define talk step names what it collects ("collects": the GDD chapter, the field, the script line that
// asks for it, who needs it later). Before the step the engine reads the design document itself and decides per field:
// THERE (a rule quoted from the creative's own material, or a question they said is already decided: don't ask it),
// UNSURE (something read in, or an earlier answer: confirm it, one tap to keep) or MISSING (ask it). The step is skipped
// only when every field is there; a field a later stage needs is never skipped while it's missing (Muzzy's rules 2, 3, 5).
// The evidence lives in .planning/research/fields.json ({ "<field>": [{ chapter, line, kind, step }] }, written by the
// scripts that write the GDD and by the "already decided" step-in), and a record counts only while its line is still
// in its chapter of the GDD: an undo or a hand edit that takes the line out makes the field open again.
export const FIELDS_FILE = '.planning/research/fields.json'
export const NEEDED_BY = ['design', 'build', 'store']
export const FIELD_RE = /^[a-z]+(\.[a-z]+)*$/
export const FIELD_KINDS = ['fixed', 'decided', 'said', 'read']
export const THERE_KINDS = ['fixed', 'decided']
export const DECIDED_TOOL = 'mcp__bmuz__decided'
// F235 task 5 (finding 1): a decision or a cut the creative says in passing, at any step
export const DECISION_TOOL = 'mcp__bmuz__decision'
export const PASSING_RULE = `In passing: when the creative decides something or cuts something on the way ("ignore that mode, it doesn't work, I'm abandoning it", "the first player is random"), even outside this step's questions, it goes into the design document now: call ${DECISION_TOOL} {"decision": "what was decided, in a few words", "said": "their exact words", "cut": true when it drops a part of the game, "rule": "the Fixed rule it drops, word for word from the GDD (a cut only)", "answers": "the id of the open question it answers (q-xxxxxx, from the record check), if any", "chapters": [the GDD chapter numbers it touches], "replaces": "when it corrects an earlier Decision: that Decision's id (d-xxxxxx) or its own words"}, write the line it returns word for word, then carry on exactly where the step was. (F242: the record check then lists those chapters' open questions and Fixed lines for your ruling. F246: a correction marks the old Decision replaced, and every copy of the old rule in the GDD and the rulebook waits for your ruling too.)`

// ---- F242: the record check (plugin/scripts/record.mjs keeps the items; the engine holds until each is ruled) ----
// Whenever something enters the GDD (a step's write, a decision said in passing, a step that read material and names the
// chapters in "reconciles"), the items of the chapters it touched wait in .bmuz/record.json. The engine doesn't move on
// while any wait: step_done is refused (no try used), and between steps it asks for the rulings in a turn of its own.
export const RECORD_TOOL = 'mcp__bmuz__record'
// (F246: "copy", a line that may still say a rule a correction replaced: rewritten · true)
export const RECORD_RULINGS = { question: ['answered', 'open', 'moot'], fixed: ['true', 'conflict'], copy: ['rewritten', 'true'] }
// (asked again at most this many times when a turn ends with items still waiting; then the run stops and says so)
export const RECORD_ASKS = 3
const recordWhere = it => (it.name ? it.name : it.chapter ? `chapter ${it.chapter}` : 'no chapter')
const cut = (t, n) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}… (long: Read the whole line)` : s }
export function recordLines(items) {
  const list = items || []
  const out = list.filter(it => it.kind !== 'copy').map(it => `- ${it.id} · ${recordWhere(it)} · ${it.kind === 'fixed' ? `Fixed: ${it.text} → true · conflict` : `question: ${it.text} → answered · open · moot`}`)
  // (F246: the copies under the rule they copy, the old and the new rule said once for all of them)
  const groups = new Map()
  for (const it of list.filter(x => x.kind === 'copy')) {
    if (!groups.has(it.replaced)) groups.set(it.replaced, [])
    groups.get(it.replaced).push(it)
  }
  for (const [id, cs] of groups) {
    out.push(`Copies of a replaced rule: ${id} said "${cut(cs[0].rule, 400)}", and is replaced by "${cut(cs[0].now, 400)}". Each line below may still say what it said:`)
    for (const it of cs) out.push(`- ${it.id} · ${it.where || it.file} · copy: "${cut(it.text, 300)}"${it.again ? ' (ruled "rewritten" before, but it still reads the same)' : ''} → rewritten · true`)
  }
  return out.join('\n')
}
const RECORD_HOW = `Call ${RECORD_TOOL} {"rulings": [{"id": "q-…", "ruling": "answered", "answer": "what answers it", "source": "where it says so"}, {"id": "q-…", "ruling": "open", "why": "…"}, {"id": "q-…", "ruling": "moot", "why": "why it no longer matters"}, {"id": "f-…", "ruling": "conflict", "other": "the other side, quoted word for word", "source": "where it says so"}, {"ids": ["f-…", "f-…"], "ruling": "true"}, {"id": "c-…", "ruling": "rewritten", "text": "the whole line as it should read with the new rule"}, {"id": "c-…", "ruling": "true", "why": "why it still holds"}]}: a question → answered · open · moot; a Fixed line → true · conflict; a copy of a replaced rule → rewritten (with "text": the engine writes it in place, where it stands) · true (with "why": it doesn't say the old rule, or still holds). Every id gets its own ruling (a group names each id); nothing is ruled for you and nothing is matched by its words. Rule from what the record and the material really say (the GDD, the rulebook, the art, the creative's words): an answer given in other words is still "answered", and a copy that says the old rule in other words still needs rewriting.`
// The step_done refusal while items wait (null = none wait).
export function recordHold(items) {
  if (!items || !items.length) return null
  return `BMUZ engine: the record check isn't finished: ${items.length} item${items.length === 1 ? '' : 's'} of the GDD wait${items.length === 1 ? 's' : ''} for your ruling (no try is used). ${RECORD_HOW} Then call ${ENGINE_TOOL} again.\n${recordLines(items)}`
}
// (review fix 1) what the record turn may use to read: the GDD and the material the items came from
export const RECORD_READ_TOOLS = ['Read', 'Grep', 'Glob']
export const RECORD_GDD = '.planning/GDD.md'
// Where to look, for the record turn: the GDD, and for each step that put items on the list, the material it read or
// wrote (its own "writes" and the ones of the steps it built on) and, for a step that reconciles chapters, its note.
export function recordLook(p, items, vars = {}) {
  const lines = [`Where to look: the GDD is ${RECORD_GDD} (Read it; Grep finds an item's words). In this turn you may use Read, Grep and Glob; nothing else until the rulings are in.`]
  const ids = [...new Set((items || []).map(i => i.step).filter(Boolean))]
  for (const id of ids) {
    const s = stepById(p, id)
    if (!s) continue
    const files = [...new Set([...(s.needs || []).flatMap(n => writesOf(stepById(p, n) || {}, vars)), ...writesOf(s, vars)])]
      .filter(f => f !== RECORD_GDD && !isPattern(f) && !/project-page\.html$/.test(f))
    lines.push(`- ${s.title || s.description || s.id}${files.length ? `. The material it read or wrote: ${files.join(', ')}` : ''}`)
    const note = reconcileNote(s)
    if (note) lines.push(`  ${note}`)
  }
  // (F246: copies of a replaced rule sit in the GDD and the rulebook; a rewrite gives the WHOLE line, so read it first)
  const copyFiles = [...new Set((items || []).filter(i => i.kind === 'copy').map(i => i.file).filter(Boolean))]
  if (copyFiles.length) lines.push(`- Copies of a replaced rule are in ${copyFiles.join(' and ')}: Read the whole line before you rule it; "rewritten" gives the whole line as it should read now.`)
  return lines
}
// The engine's own message between steps: rule what's waiting before the next step starts. look = recordLook's lines.
export function recordPrompt(items, auto, n = 0, look = []) {
  const sources = [...new Set((items || []).map(i => i.source).filter(Boolean))]
  const lines = [`BMUZ engine: record check — this message comes from the BMUZ engine, not the creative. ${sources.length ? `${sources.join('; ')} entered the record` : 'Something entered the record'}, so before BMUZ moves on, each item below needs your ruling.${n ? ` (Asked again: ${items.length} still wait.)` : ''}`]
  lines.push(RECORD_HOW)
  if (Array.isArray(look) && look.length) lines.push(...look)
  lines.push(auto
    ? 'Auto run: the creative is away. Rule from the record and the material; never ask and never wait. A conflict reaches them by itself, as a numbered question on the next card and an Open Question in the GDD.'
    : "Don't ask the creative about these: a conflict reaches them by itself, as a numbered question on the next card and an Open Question in the GDD.")
  lines.push('After the rulings, write one short line saying what changed (like "Closed 2 open questions; 1 conflict for you on the card."), then end your turn: the engine carries on by itself.')
  lines.push(recordLines(items))
  return lines.join('\n')
}
// A step that reads material for chapters: told up front that their items wait for its ruling when it ends.
export function reconcileNote(step, names = []) {
  if (!Array.isArray(step.reconciles) || !step.reconciles.length) return ''
  return `Record check (F242): this step reads material for GDD chapter${step.reconciles.length > 1 ? 's' : ''} ${step.reconciles.map((n, i) => (names[i] ? `${n} (${names[i]})` : n)).join(', ')}. When it ends, the engine lists their open questions and Fixed lines for your ruling: note as you read what answers a question, makes one moot, or says something other than a Fixed line (both sides, word for word).`
}
// A conflict ruled: a numbered question for the card, both sides quoted (the creative answers it by number).
export function conflictQuestions(conflicts) {
  const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1)
  return (conflicts || []).map(c => ({
    key: c.key,
    q: `${c.name || `Chapter ${c.chapter}`}: the GDD says ${c.fixed}, ${c.source} says "${c.other}". Which holds?`,
    kind: 'choice',
    // (review fix 3: record.mjs names the two sides; picking one's words applies it)
    options: Array.isArray(c.options) && c.options.length === 2 ? c.options : [`The GDD: ${c.fixed}`, `${cap(c.source)}: "${c.other}"`],
  }))
}
// (review fix 4) a card answer that is a conflict's: its key, as record.mjs makes it (the Fixed line's id + the clash's)
export const CONFLICT_KEY_RE = /^conflict-f-[0-9a-f]{6}-[0-9a-f]{6}$/
// (review fix 5) an auto run asked RECORD_ASKS times: what still waits is noted for the creative, never ruled for them
export function unruledQuestion(items) {
  return `Not checked: the record check's rulings for ${items.map(i => i.id).join(', ')} never came in an auto run, so nothing was closed or confirmed. Each stays in the GDD as it was: ${items.map(i => `${i.id} "${String(i.text).slice(0, 80)}"`).join('; ')}`
}
// (review fix 13) A stage resumed with no whole-GDD check on record for it (started before the check existed, like
// Sirius Smugglers past Design's start): its sweep and table steps run again, once, before the next step. Returns the
// new state, or null. state.recordResweep marks it done for good (settleOld leaves those steps alone).
export const RESWEEP_STEPS = ['record-sweep', 'record-table']
export function resweep(p, state) {
  if (!state || state.recordResweep || !Array.isArray(state.finished)) return null
  const steps = RESWEEP_STEPS.filter(id => stepById(p, id) && state.finished.includes(id))
  if (!steps.length) return null
  return { ...state, finished: state.finished.filter(id => !steps.includes(id)), skipped: (state.skipped || []).filter(id => !steps.includes(id)), recordResweep: steps }
}
// The conflicts as the creative sees them now: numbered as the card numbers them (qs = the list's entries, with n).
export function conflictsBlock(qs) {
  return `The record check found ${qs.length === 1 ? 'a conflict' : `${qs.length} conflicts`} for you (answer by number any time, like "${qs.length ? qs[0].n : 1} the GDD"):\n\n${questionsBlock(qs)}`
}
export const REOPEN_TOOL = 'mcp__bmuz__reopen'
// F241 task 9: the creative changes the order of work mid-stage ("let's do the look first"); journaled plan.change
export const PLAN_TOOL = 'mcp__bmuz__plan'

// What is wrong with a step's "collects" (empty = fine).
export function collectsProblems(s, at) {
  if (s.collects === undefined) return []
  if (s.kind !== 'talk') return [`${at}: only a talk step asks, so "collects" can't be on a ${s.kind} step`]
  if (!Array.isArray(s.collects) || !s.collects.length) return [`${at}: "collects" must be a list of {"field", "what", "chapter", "line", "neededBy"}`]
  const out = []
  const seen = new Set()
  s.collects.forEach((c, i) => {
    const w = `${at}: collects ${i + 1}`
    if (!c || typeof c !== 'object' || Array.isArray(c)) { out.push(`${w} is not an object`); return }
    for (const k of Object.keys(c)) if (!['field', 'what', 'chapter', 'line', 'neededBy'].includes(k)) out.push(`${w} has an unknown setting "${k}"`)
    if (typeof c.field !== 'string' || !FIELD_RE.test(c.field)) out.push(`${w}: "field" must be lower case words joined by dots, like "platform.first"`)
    else if (seen.has(c.field)) out.push(`${w}: field "${c.field}" is listed twice`)
    else seen.add(c.field)
    if (typeof c.what !== 'string' || !c.what.trim()) out.push(`${w}: "what" must name the answer in plain words, like "Which platform first"`)
    if (!(Number.isInteger(c.chapter) && c.chapter >= 1 && c.chapter <= 14)) out.push(`${w}: "chapter" must be the GDD chapter it lives in, 1 to 14`)
    if (c.line !== undefined && !(typeof c.line === 'string' && (s.lines || []).includes(c.line))) out.push(`${w}: "line" must be one of the step's "lines" (the one that asks for it)`)
    if (!(Array.isArray(c.neededBy) && c.neededBy.every(x => NEEDED_BY.includes(x)))) out.push(`${w}: "neededBy" must list the later stages that rely on it without asking it themselves (${NEEDED_BY.join(', ')}), or be []`)
  })
  return out
}

// A line as it is compared: case, quotes, bullets and spacing don't count.
export const fieldText = t => String(t == null ? '' : t).toLowerCase().replace(/[“”"‘’'`*_]/g, '').replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim()

// The GDD's chapters as { n: { level, text } }, read from its "### n · Name" headings (the whole section, the
// creative's own text included).
export function gddChapters(text) {
  const out = {}
  const parts = String(text || '').split(/^### (\d+) · [^\n]*$/m)
  for (let i = 1; i < parts.length; i += 2) {
    const body = String(parts[i + 1] || '').split(/^## /m)[0]
    const level = (body.match(/^Level: (.+)$/m) || [])[1] || ''
    out[Number(parts[i])] = { level: level.trim(), text: body }
  }
  return out
}

// One field's status from its records and the GDD: { status: there | unsure | missing, evidence }.
export function fieldStatus(records, chapters) {
  const live = (Array.isArray(records) ? records : []).filter(r => r && typeof r.line === 'string' && r.line.trim() && chapters && chapters[r.chapter] && fieldText(chapters[r.chapter].text).includes(fieldText(r.line)))
  const there = live.filter(r => THERE_KINDS.includes(r.kind)).pop()
  if (there) return { status: 'there', evidence: there }
  if (live.length) return { status: 'unsure', evidence: live[live.length - 1] }
  return { status: 'missing', evidence: null }
}

// Why a field wasn't asked, in the creative's terms (for the stage's "I didn't ask about …" list).
export function whyThere(ev) {
  if (!ev) return ''
  const words = String(ev.line || '').replace(/^\s*-?\s*(Fixed|Clear|Idea):\s*/i, '').replace(/\s*\(you said it's already decided\)\s*$/, '').trim()
  if (ev.kind === 'decided') return `you said it's already decided${words ? `: ${words}` : ''}`
  return `your rules say ${words}`
}

// The plan for one talk step: { decision: skip | confirm | ask, fields: [{ field, what, chapter, line, neededBy,
// status, why, evidence }] }. opts.forced (a reopened step): every field is asked. opts.only: the fields a
// path-skipped step must still ask (rule 3); the rest are "path" (not on this path).
export function askPlan(step, fieldsDoc, gddText, opts = {}) {
  if (!step || !Array.isArray(step.collects) || !step.collects.length) return null
  const chapters = gddChapters(gddText)
  const doc = fieldsDoc && typeof fieldsDoc === 'object' && !Array.isArray(fieldsDoc) ? fieldsDoc : {}
  const fields = step.collects.map(c => {
    if (opts.only && !opts.only.includes(c.field)) return { ...c, status: 'path', why: 'not on this path', evidence: null }
    if (opts.forced) return { ...c, status: 'missing', why: 'reopened: asked again', evidence: null }
    const st = fieldStatus(doc[c.field], chapters)
    // (headless ideate-finished: the stage's end read `has "Idea: "against the computer"", not settled`)
    const has = st.status === 'unsure' ? String(st.evidence.line).replace(/^\s*-?\s*(Fixed|Clear|Idea):\s*/i, '').trim() : ''
    const why = st.status === 'there' ? whyThere(st.evidence) : st.status === 'unsure' ? `the design document has ${/^["“]/.test(has) ? has : `"${has}"`}, not settled` : 'not in the design document yet'
    return { ...c, status: st.status, why, evidence: st.evidence }
  })
  const asked = fields.filter(f => f.status !== 'path')
  const decision = asked.length && asked.every(f => f.status === 'there') && !opts.only ? 'skip' : fields.some(f => f.status === 'there' || f.status === 'unsure') ? 'confirm' : 'ask'
  return { decision, fields }
}

// What a step's plan journals and keeps in the state (state.asked[step]): each field with its status and reason (never
// the whole evidence record).
export const planJournal = plan => (plan ? plan.fields.map(f => ({ field: f.field, what: f.what, line: f.line || null, status: f.status, why: f.why })) : [])
export const planRecord = (plan, step) => (plan ? { decision: plan.decision, title: step.title || step.description || step.id, fields: planJournal(plan) } : null)

// A step every field of which is there: what it hands back (the result keys empty, its chapters the lines already in the
// GDD, so the script step after it writes them as the step's own).
export function skippedResult(p, state, step, plan) {
  const empties = wrapEmpties(p, state, [step.id])[step.id] || {}
  const chapters = {}
  for (const f of plan.fields) if (f.status === 'there' && f.evidence) (chapters[f.evidence.chapter] = chapters[f.evidence.chapter] || []).push(f.evidence.line)
  return { ...empties, ...(resultKeysOf(step).includes('chapters') ? { chapters } : {}) }
}

// Rule 3 for a step a path's "when" turns off: its fields that are missing, that a later stage relies on, and that no
// other step collects — one of this pipeline that ran for real or may still run, or one of a later stage (laterFields:
// the field ids later stages collect). null when there are none (the step is skipped as before).
export function neededMissing(p, state, step, fieldsDoc, gddText, vars, laterFields = []) {
  const plan = askPlan(step, fieldsDoc, gddText)
  if (!plan) return null
  const finished = state.finished || []
  const skipped = state.skipped || []
  const known = k => vars && Object.prototype.hasOwnProperty.call(vars, k)
  const mayRun = s => {
    if (s.id === step.id) return false
    if (finished.includes(s.id)) return !skipped.includes(s.id)
    const m = typeof s.when === 'string' ? s.when.match(/^\{(\w+)\}$/) : null
    return !m || !known(m[1]) || isWanted(s, vars)
  }
  const covered = new Set([...laterFields, ...p.steps.filter(s => Array.isArray(s.collects) && mayRun(s)).flatMap(s => s.collects.map(c => c.field))])
  const left = plan.fields.filter(f => f.status === 'missing' && f.neededBy.length && !covered.has(f.field)).map(f => f.field)
  return left.length ? left : null
}

// The plan in the step's hidden instructions: what not to ask, what to confirm, what to ask.
export function planNote(step, plan) {
  if (!plan || !plan.fields.length) return ''
  const keep = (step.lines || []).includes('any.keep')
  const lineOf = f => (f.line ? ` (${f.line})` : '')
  const out = ['What the design document already holds for this step\'s questions (the engine read it before the step: F234 — ask only what is still open):']
  for (const f of plan.fields) {
    if (f.status === 'there') out.push(`- ${f.what}${lineOf(f)}: already there, so don't ask it (${f.why}). Use it as it stands.`)
    else if (f.status === 'unsure') out.push(`- ${f.what}${lineOf(f)}: the document has "${f.evidence.line}" (read from their material or an earlier answer, not settled). ${keep ? 'Confirm it with "any.keep" {"question": "<that question\'s words>", "answer": "<what the document says, short>"} in place of its own question (never both)' : 'Ask it, saying first what the document has'}.`)
    else if (f.status === 'path') out.push(`- ${f.what}${lineOf(f)}: not on this path: don't ask it.`)
    else out.push(`- ${f.what}${lineOf(f)}: not in the document yet: ask it${f.neededBy.length ? ` (${f.neededBy.join(', ')} need${f.neededBy.length > 1 ? '' : 's'} it)` : ''}.`)
  }
  return out.join('\n')
}

// (F234 rule 2, headless ideate-decided 14:49: haiku asked a Keep for both answers the rules already give) The field a
// say call would ask though the plan says it is already there: its own line, or an any.keep whose question is that
// line's question. null when the call asks nothing that is there.
// (review fix 2, reviewer 2026-11-13: one line can ask several answers — Define's "Is that your game?" box, Ideate's
// feelings message — so a line is refused only when EVERY answer on it is there; with one missing it is asked for it)
export function asksThere(plan, ids, slots, script) {
  if (!plan || !Array.isArray(plan.fields)) return null
  const keepAt = ids.includes('any.keep') ? keepLineOf(plan.fields.map(f => f.line).filter(Boolean), slots, script) : null
  for (const l of [...new Set(plan.fields.map(f => f.line).filter(Boolean))]) {
    if (!(ids.includes(l) || keepAt === l) || !lineSettled(plan, l)) continue
    return plan.fields.find(f => f.line === l && f.status === 'there')
  }
  return null
}

// Every answer a line asks is there (or off this path), so the line asks nothing: false when any is missing or unsure.
export function lineSettled(plan, line) {
  const fs = (plan && Array.isArray(plan.fields) ? plan.fields : []).filter(f => f.line === line)
  return fs.length > 0 && fs.some(f => f.status === 'there') && fs.every(f => f.status === 'there' || f.status === 'path')
}

// (review fix 3) The line an any.keep stands for: the step's collected line whose question its "question" slot is, in
// that question's words. null when it is none of them.
// (headless ideate-decided 2026-11-13: a free line's question sits inside its text — "And which ones are "someday"? Name
// them…" — so the question is its first "…?", without a leading "And"/"So", compared as fieldText)
const askWords = t => { const s = fieldText(plainWords(t).replace(/\s*\(pick any\)$/i, '')).replace(/^(and|so|then)\s+/, ''); const i = s.indexOf('?'); return i >= 0 ? s.slice(0, i) : s }
const questionOf = (script, l) => { const x = script && script.lines && script.lines[l]; return askWords(x && x.box ? x.box.question : x ? x.text : '') }
function keepLineOf(lines, slots, script) {
  const keep = slots && typeof slots.question === 'string' ? askWords(slots.question) : ''
  if (!keep) return null
  // (headless ideate-finished: "Must the computer be able to play it?" keeps "If there's an opponent: must the computer
  // be able to play it?" — a Keep may leave out the line's lead-in)
  return [...new Set(lines)].find(l => { const q = questionOf(script, l); return q && (keep === q || keep.startsWith(q) || (keep.length >= 15 && q.includes(keep))) }) || null
}
export const keepLine = (step, slots, script) => keepLineOf((step && step.collects ? step.collects : []).map(c => c.line).filter(Boolean), slots, script)

// "Already decided", told to every step with "collects" (F234 rule 1).
export const DECIDED_RULE = `Already decided: if the creative answers one of this step's questions with "already decided" (or "we decided that", "that's settled"), that is a step-in for that ONE question: call ${DECIDED_TOOL} {"answer": "what was decided, in their words or from the design document", "line": "<that question's line id>"} (a question that asks several answers, like a box confirming a whole draft: add "field", the one their words are about), write the line it returns word for word, take the answer as theirs and carry on with the next question. It settles that one answer, never the others or the ones after it.`

// How to reopen a question the stage's end listed as not asked (told to the steps after it).
export function reopenRule(items) {
  return `Reopen: the stage's end listed what wasn't asked (${items.map(i => `${i.n}. ${i.what}`).join('; ')}). If the creative says "reopen" with a number or a name from that list, call ${REOPEN_TOOL} {"which": "their words"}, write the line it returns word for word and end your turn: the engine runs that step again.`
}

// (headless ideate-decided 15:0x: haiku took "Already decided: the web." as a plain answer) A message or an answer that
// says "already decided" carries the engine's note beside it, like a bug or a research ask.
export const soundsDecided = text => /\b(already decided|(we|i)('ve| have)? (already )?decided (that|this|it)|that'?s (already )?(settled|decided))\b/i.test(String(text || ''))
export const decidedNote = () => `BMUZ engine: this answer says "already decided": that is the step-in for that ONE question. Call ${DECIDED_TOOL} {"answer": "what was decided", "line": "<that question's line id>"}, write the line it returns word for word, then carry on with the next question.`

// The must lines a plan lifts: a line whose every field is there or off the path. (review fix 3, rule 5: an unsure
// field is never lifted: its must is met by its own question or by its any.keep, which the say tool counts as that line.)
export function liftedMusts(step, plan) {
  if (!plan) return []
  const byLine = {}
  for (const f of plan.fields) if (f.line) (byLine[f.line] = byLine[f.line] || []).push(f)
  return Object.entries(byLine).filter(([, fs]) => fs.every(f => f.status === 'there' || f.status === 'path')).map(([l]) => l)
}

// (review fix 4, rule 3) A script step a path's "when" turns off still runs when it writes down a talk step that ran
// off its path (asking only what a later stage needs): else that answer is never written.
export function ranOffPath(state, step) {
  if (!step || step.kind !== 'script' || !state) return false
  const asked = state.asked || {}
  return (step.needs || []).some(n => asked[n] && Array.isArray(asked[n].only) && asked[n].only.length && (state.finished || []).includes(n) && !(state.skipped || []).includes(n))
}

// The stage's "I didn't ask about …" list: every field a finished step of this run didn't ask (whole steps skipped,
// and fields already there inside steps that ran), each with the step that asks it. [{ n, step, title, what, why }]
export function skipItems(p, state) {
  const out = []
  const asked = (state && state.asked) || {}
  for (const s of p.steps) {
    const a = asked[s.id]
    if (!a || !(state.finished || []).includes(s.id)) continue
    for (const f of a.fields || []) {
      // (an answer settled in this step by "already decided" was asked: it isn't on the list)
      if (f.status === 'there' && f.here) continue
      if (f.status === 'there') out.push({ n: out.length + 1, step: s.id, title: s.title || s.description || s.id, what: f.what, why: f.why })
      // (review fix 3, rule 4: a field to ask or confirm whose question the step never said — no must made it — is listed
      // too; "said" is kept on the plan when the step finishes)
      else if ((f.status === 'missing' || f.status === 'unsure') && f.line && Array.isArray(a.said) && !a.said.includes(f.line)) out.push({ n: out.length + 1, step: s.id, title: s.title || s.description || s.id, what: f.what, why: `not asked: ${f.why}` })
    }
  }
  return out
}

// Which step "reopen <words>" names: a number from the list, or a step's or an item's name. null when none.
export function reopenTarget(items, words) {
  const w = fieldText(words).replace(/^(bmuz\s+)?reopen\s*/, '').replace(/[.!]+$/, '').trim()
  if (!w) return null
  const n = Number((w.match(/^#?(\d+)\b/) || [])[1])
  if (n) return (items.find(i => i.n === n) || {}).step || null
  const hit = items.find(i => fieldText(i.title) === w || fieldText(i.what) === w) || items.find(i => fieldText(i.title).includes(w) || fieldText(i.what).includes(w))
  return hit ? hit.step : null
}

// Reopening a step at the stage's end: that step and the script steps that write it down run again, then the stage's
// end (from its "stageEnd" step on) comes back; nothing else is redone. The step is "forced": every field asked.
export function reopenStep(p, state, stepId) {
  const step = stepById(p, stepId)
  if (!step) return { error: `"${stepId}" isn't a step of ${p.id}` }
  const drop = new Set([stepId])
  for (const s of p.steps) if (s.kind === 'script' && (s.needs || []).includes(stepId)) drop.add(s.id)
  const end = p.steps.findIndex(s => s.stageEnd)
  if (end >= 0) for (const s of p.steps.slice(end)) drop.add(s.id)
  if (state.current) drop.add(state.current)
  // (an onBack step the creative came back to is done with: the reopen is their change)
  for (const s of p.steps) if (s.onBack && state.back && state.back.step === s.id) drop.add(s.id)
  const dropped = [...drop].filter(id => (state.finished || []).includes(id) || id === state.current)
  const asked = { ...(state.asked || {}) }
  delete asked[stepId]
  const out = { ...dropSteps(state, drop), current: null, status: 'idle', startedAt: null, back: null, asked, forced: [...new Set([...(state.forced || []), stepId])] }
  return { state: out, dropped }
}

// The question "already decided" answers: the line(s) of the last question handed out in this step (state.lastAsk),
// narrowed to `line` when one was named. Returns { line, fields } or { error }.
// The words of an "already decided" answer, without a leading "<what> is" / "it's" (the line names it already).
export function decidedWords(answer, what = '') {
  let w = String(answer || '').replace(/\s+/g, ' ').trim().replace(/^(it'?s |that'?s |we'?ve )?already decided\s*[:,-]?\s+/i, '')
  const name = String(what || '').trim().replace(/^the\s+/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (name) w = w.replace(new RegExp(`^(the\\s+)?${name}\\s*(is|are|:)\\s+`, 'i'), '')
  return w.replace(/^(it'?s|it is)\s+/i, '').trim()
}

// "a, b or c" (any.decided.which's options)
export const orList = xs => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}` : xs.join(''))

export function decidedTarget(step, state, line = '', field = '') {
  const last = state && state.lastAsk && state.lastAsk.step === step.id ? state.lastAsk.lines : []
  if (!last.length) return { error: 'no question of this step was asked yet: "already decided" settles the question just asked' }
  // (headless ideate-decided 15:1x: in an auto run the step-in came after the next box; a question of this step asked
  // earlier, named by its line, is still that one question)
  const earlier = line && state.said && state.said.step === step.id && (state.said.lines || []).includes(line) && (step.collects || []).some(c => c.line === line)
  // (review fix 1, reviewer 2026-11-13: one question can ask several answers — Define's "Is that your game?" box holds
  // six, Ideate's feelings message three — so "field" names the one; without it the target says "several" and the
  // engine asks which, never settling them all)
  const want = String(field || '').trim()
  const is = c => !!want && (c.field === want || fieldText(c.what) === fieldText(want))
  const named = !line && want ? (step.collects || []).find(c => is(c) && last.includes(c.line)) : null
  const at = line || (named ? named.line : '')
  const pick = at ? (last.includes(at) || earlier ? [at] : []) : last
  if (!pick.length) return { error: `"${at}" isn't a question this step asked (${last.join(', ')})` }
  if (pick.length > 1) return { error: `several questions were asked together (${pick.join(', ')}): name the one it answers with "line"` }
  const all = (step.collects || []).filter(c => c.line === pick[0])
  if (want && all.length) {
    const one = all.filter(is)
    if (!one.length) return { error: `"${want}" isn't one of the answers that question asks (${all.map(c => `"${c.field}": ${c.what}`).join('; ')})` }
    return { line: pick[0], fields: one }
  }
  return { line: pick[0], fields: all, ...(all.length > 1 ? { several: true } : {}) }
}
