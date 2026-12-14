// BMUZ engine: runs the pipeline file named in <project>/bmuz.json.
// The step logic lives in engine.js; this file is the motor that talks to Claude Code.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { BmuzBand, BmuzCard } from '../types'
import * as E from './engine.js'

const band = atom({ plugin: 'bmuz', key: 'band' } as const, null)
// F247: BMUZ's own question card, drawn above the chat box. Its record is state.card in .bmuz/state.json (it survives a
// new window; "bmuz go" reopens a closed one); this atom only mirrors it for drawing, updated in save().
const cardAtom = atom({ plugin: 'bmuz', key: 'card' } as const, null)

// Rebuilt from project files at every session start (a reload loses module values).
let ctx: any = null
// { card }: a hand-off card to show at the end of this turn; the next step starts after it is shown.
// "go": the creative's "bmuz go" (a resume that also moves a finished stage on to the next).
let pending: null | "advance" | "resume" | "go" | "retry" | { undo: string } | { card: string } = null
let watchdogBusy = false
let sessionInteractive = false
let sessionAuto = false // "bmuz auto" typed: this session runs unattended
// A talk step's full instructions, waiting for the engine's own short message to carry them as hidden
// context (Muzzy's live look 2026-11-09: the wall of grey step notes "is the user supposed to do something
// with this? can it be hidden?"). The creative sees one line; Claude reads the rest beside it.
let hiddenNotes: string | null = null
// The flow try this session already asked Claude to launch ("hello#2"). A "bmuz go" while it is on its
// way must not ask again (live check 2026-11-08: the second ask made Claude refuse the next real try).
let flowAskedHere = ''
// F228 task 3: a live talk step's turn that ends with neither the question box nor step_done gets the engine's nudge
// (a plain-text question stalled a live run 18.6 minutes, until the watchdog). Counted per step try; an answered
// box starts the count over. quietTurn: the creative's own "bmuz doctor / undo / …" turn, which ends open on purpose.
let nudges = { key: '', n: 0 }
// The same count for the "carry on" after a long line (F232 review: it had no cap and could loop forever).
let continues = { key: '', n: 0 }
// (F245) The same count for "rule the creative's reply first", per reply held.
let rulingNudges = { key: '', n: 0 }
let quietTurn = false
// F231 (live run 2026-11-10: the watchdog restarted the opening at 12:28 while its first question box waited on a
// creative away until 14:31; the restart message, queued behind the open turn, arrived after they had answered).
// turnRunning: the main
// loop's turn is running (a restart sent now would queue behind it). heldStall: a stall seen while a turn ran, judged
// again at that turn's end — dropped if the creative answered meanwhile (state.activeAt), else the step restarts there.
let turnRunning = false
let heldStall: null | { step: string, at: number } = null
// creativeTurn: the turn began with the creative's own typed message (not the engine's, not a bmuz command)
let creativeTurn = false
// F232: the script lines said in this turn ({ id, text }), checked word for word at the turn's end; longSaid: one of
// them was long, so the step's next question comes in a turn of its own (the engine carries the step on).
let turnSaid: { step: string, lines: { id: string, text: string, at?: string, shown?: boolean, pending?: boolean }[] } = { step: '', lines: [] }
let longSaid = false
let unwrittenAsked = ''
// F215: stepping in. stepInTurn: a bug was reported in this turn, so the turn's open end isn't the step stalling.
// pendingFix: the bug to fix at this turn's end, on a side trip ({ id: null } = the next in order; sweep = all P0–P2).
// talkStartedHere: the talk step try this session started ("flow#0"): only that one is carried on after a step-in.
let stepInTurn = false
let askClosedThisTurn = false
let pendingFix: null | { id: string | null, sweep: string[] } = null
// (review fix 6) the step-in turns an auto run's step try has had: at most MAX_STEP_INS go free, then a failed try
let stepIns = { key: '', n: 0 }
const MAX_STEP_INS = 2
let talkStartedHere = ''
// F229: research, callable anywhere (.bmuz/research.json). now = the one research in hand: { status: "waiting" (a step's
// helpers are working; it starts once they're done) | "launching" (Claude was handed the flow to start) | "running" |
// "asked" (its line was said: the creative's next message answers "Does it change anything?"), question, about, step,
// pipeline, place, out, date, session, args, toolUseId, taskId, stub, found }. notes = the answers, each read by the step
// it came from ({ pipeline, step, question, out, found, answer }). The step's own record (state.json) is never touched.
let research: any = { now: null, notes: [] }
// (the flow was handed over in this turn: a turn that ends with it still "launching" never started it)
let researchHanded = false
// (review fix 6) a flow step held back while the creative's research runs: it starts when the research is done
let flowWaitsResearch = false

// F241: the listener for the sketch page's ➤ Send to Claude (scripts/sketch-listen.mjs, run with $.process.spawn: the
// module has no Node to listen with), while a sketch of this step waits; stopped when the step ends. port/token: the ones
// its own LISTEN line gave (review 7: never another window's newer listener named in send.json).
let listener: null | { step: string, it: any, port?: number, token?: string } = null
// (review 5: a listener that died while a sketch waits is started again, at most this many times per wait)
const MAX_LISTEN_RESTARTS = 3
let listenRestarts = 0
// (an auto test run's own press: the say call waits for it and hands its words back itself)
let autoPress: null | ((text: string) => void) = null
// F241 task 5 (B008): tool rows whose script words Claude Code summarised ("· summary"): the engine draws them itself on
// that row (ui.render ToolUse), word for word. tool_use_id → { words, ids (the lines), step, drawn }.
const engineRows = new Map<string, { words: string, ids: string[], step: string, drawn: boolean }>()
// (review 2a: Claude Code drew a "· summary" row in this turn — what turns words written before a tool call into a
// paraphrase. Only then are unwritten words shown by the engine; otherwise the box is refused as before.)
let summaryThisTurn = false
// (the sketch send-wait.json names now: what the listener takes; '' = none)
let waitFile = ''

const SAFE_DENY ='BMUZ engine hit an error in its own code, so it refused this action to be safe. Run /bmuz-doctor.'

async function readText($: any, path: string) {
  if (!(await $.fs.exists(path))) return null
  return String(await $.fs.read(path))
}

// $.fs has no append, so a journal line is a read + a rewrite. Hooks and timers run side by side,
// so the writes go one at a time through this queue, or one would overwrite another's line.
let journalQueue: Promise<void> = Promise.resolve()
// F216 review fix 2d: while a flow's helpers run, the engine's own files (the journal, the state, own.json) are kept as
// it last wrote them, and .bmuz/develop/ as it was at the launch; anything else changing them (a test script the run
// tool ran, say) is found at the next write or when the helpers finish, put back, and that try counts as failed.
let flowWatch: null | { step: string, files: Record<string, string>, develop: Record<string, string>, tampered: Set<string> } = null
async function watchedBase($: any, name: string) {
  const disk = (await readText($, `${ctx.dir}/.bmuz/${name}`)) ?? ''
  if (!flowWatch || flowWatch.files[name] === undefined) return disk
  if (disk !== flowWatch.files[name]) flowWatch.tampered.add(name)
  return flowWatch.files[name]
}
function journal($: any, entry: any) {
  const path = `${ctx.dir}/.bmuz/journal.jsonl`
  const sessionId = ctx.sessionId
  const run = journalQueue.then(async () => {
    const old = await watchedBase($, 'journal.jsonl')
    const line = JSON.stringify({ t: await $.clock.now(), session: sessionId, ...entry })
    await $.fs.write(path, old + line + '\n')
    if (flowWatch) flowWatch.files['journal.jsonl'] = old + line + '\n'
  })
  journalQueue = run.catch(() => {})
  return run
}

async function save($: any) {
  if (flowWatch) await watchedBase($, 'state.json')
  await $.fs.write(`${ctx.dir}/.bmuz/state.json`, JSON.stringify(ctx.state, null, 2))
  if (flowWatch) flowWatch.files['state.json'] = JSON.stringify(ctx.state, null, 2)
  const lock = ctx.state.current
    ? { step: ctx.state.current, status: ctx.state.status, startedAt: ctx.state.startedAt, session: ctx.sessionId }
    : { step: null, status: ctx.state.status, session: ctx.sessionId }
  await $.fs.write(`${ctx.dir}/.bmuz/lock.json`, JSON.stringify(lock))
  // (F241: the listener goes when its step does; review 3: so does the wait the listener reads, whatever ended it)
  if (waitFile && !E.sketchWaiting(ctx.state)) await writeWaitFile($, '')
  if (listener && (ctx.state.status !== 'working' || ctx.state.current !== listener.step)) await stopListener($, 'the step ended')
  await showBand($)
  await showCard($)
}

// ---- F247: BMUZ's own question card ----
// The atom mirrors the card on record that can be answered or reopened where the run is (only a changed card is sent).
let lastCard = ''
async function showCard($: any) {
  if (!ctx) return
  const c = ctx.auto ? null : E.cardHeld(ctx.state)
  const text = JSON.stringify(c)
  if (text === lastCard) return
  lastCard = text
  await update($, cardAtom, () => (c ? JSON.parse(text) : null))
}
// A card goes up (a step's box lines, a gate, a step-in, the next-stage offer). A step-in covers the card it came over;
// that card comes back when the step-in's is answered.
async function openCard($: any, card: any) {
  const prev = ctx.state.card
  const under = card.kind === 'stepin' && prev && prev.kind !== 'stepin' ? { under: prev } : {}
  // (review fix 3: while the card is up, it takes "1 yes": it says so when the hand-off card has questions waiting)
  let waits = false
  try { waits = (await readList($, 'questions.json')).some((q: any) => q && (q.status === 'open' || q.status === 'parked')) } catch (err) { waits = false }
  ctx.state = { ...ctx.state, card: { ...card, ...under, ...(waits ? { handoffWaits: true } : {}) } }
  await journal($, { ev: 'card.open', step: card.step, kind: card.kind, lines: card.lines.map((l: any) => l.id) })
  await save($)
}
// The card is done: the one it covered (if any) is up again. (The caller saves.)
function endCard() {
  const c = ctx.state.card
  ctx.state = { ...ctx.state, card: c && c.under ? c.under : null }
}
// A taken answer is a dropped prompt, and Claude Code leaves a dropped prompt's text in the chat box: emptied once the
// drop has settled, so every answer starts on an empty box (F247 proof, round 6).
async function clearBox($: any) {
  try {
    await $.clock.sleep(60)
    await $.prompt.fill({ text: '', mode: 'replace' })
  } catch (err) { /* no chat box to empty (a headless run, a test) */ }
}
// The notes the creative's own words get beside them (a bug, research, a decision: Claude judges whether it is one).
function stepInHints(text: string) {
  return [
    ...(E.soundsBroken(text) ? [E.stepInNote(text, { auto: ctx.auto })] : []),
    ...(E.soundsLikeResearch(text) ? [E.researchNote()] : []),
    ...(E.soundsDecided(text) ? [E.decidedNote()] : []),
  ]
}

// His message, typed while a card is on record (held): read by cardInput. Returns what the prompt hook answers, or null
// when the message isn't the card's (it goes on through the hook as before). Nothing answers before his Enter, and the
// note for Claude rides on that very message (a rewrite of his own prompt, never a second submit: a plugin's
// $.prompt.submit takes no "context", PromptSubmitArgs leaves it out).
async function cardTyped($: any, e: any, next: any, held: any, text: string): Promise<any> {
  const add = (more: string[], over: any = {}) => next({ ...e, ...over, context: [...(e.context ?? []), ...more] })
  if (held.mode === 'closed') {
    // (review fix 3: with the card closed, "1 yes" answers the hand-off card's numbered questions first, as it always did)
    const noted = ctx.broken ? null : await recordAnswerLines($, text)
    if (noted) return next({ ...e, text: `${text}\n(${noted})` })
    await journal($, { ev: 'card.chat', step: held.step, closed: true })
    return add([`BMUZ engine: BMUZ's card ("${held.lines[held.i].header}") is closed: the creative closed it, and its answers are kept. This message is plain chat, not an answer to it: reply to it; "bmuz go" brings the card back.`, ...stepInHints(text)])
  }
  const { card, act: read } = E.cardInput(held, text)
  // (F235 task 1: words typed at a gate are never chat: an option's name answers it, a bare "yes" is no decision, other
  // words go back as what to change — gateCard reads them, pick-only card or not)
  const act = held.kind === 'gate' && read.type === 'chat' && held.mode === 'asking' ? { type: 'typed', i: held.i, line: held.lines[held.i].id, text: text.trim() } : read
  if (act.type === 'pass') return null
  await markActive($)
  nudges = { key: '', n: 0 }
  continues = { key: '', n: 0 }
  const line = held.lines[held.i]
  const drop = async (why: string) => { await save($); void clearBox($); return { drop: why } }
  if (act.type === 'close') {
    // (a step's or a gate's card is kept for "bmuz go"; a step-in's and the next-stage offer's simply go)
    ctx.state = { ...ctx.state, card: held.kind === 'step' || held.kind === 'gate' ? card : held.under || null }
    await journal($, { ev: 'card.closed', step: held.step, kind: held.kind, left: E.cardLeft(held) })
    // (review minor: the research's "Does it change anything?" closed is answered with nothing: noted for its step,
    // unanswered, so their next message is never taken as its answer)
    if (held.stepin === 'research.found' && research.now && research.now.status === 'asked') {
      const rn = research.now
      research.notes.push({ pipeline: rn.pipeline, step: rn.step, question: rn.question, out: rn.out, found: rn.found || [], answer: '' })
      research.now = null
      await saveResearch($)
      await journal($, { ev: 'research.closed', question: rn.question })
    }
    return drop(held.kind === 'step' || held.kind === 'gate' ? 'Card closed. Nothing was sent; your answers are kept. "bmuz go" brings it back.' : 'Card closed. Nothing was sent.')
  }
  if (act.type === 'point') {
    ctx.state = { ...ctx.state, card }
    return drop(String(line.choices[act.k].hint))
  }
  if (act.type === 'change') {
    ctx.state = { ...ctx.state, card }
    return drop(`Answer "${card.lines[act.i].header}" again.`)
  }
  if (act.type === 'chat') {
    const why = held.mode === 'review'
      ? 'BMUZ\'s card is showing the creative\'s answers for "Submit answers"; this message is chat beside it, not an answer. Reply in one or two short lines and end your turn: the card stays up.'
      : held.mode === 'reading'
        ? `this message came while BMUZ's card waits for your ruling on their last answer: it is chat, not that answer. Rule that answer first if you haven't (${E.SAY_TOOL} {"ruling": …}), and reply in short.`
        : `BMUZ's card "${line.header}" is up, and its answers are its choices (a number, then Enter). This message is chat beside it, not an answer: reply in one or two short lines (if they asked what it means, say it plainly) and end your turn; the card stays up.`
    return add([`BMUZ engine: ${why.replace(/^BMUZ engine: /, '')}`, ...stepInHints(text)])
  }
  if (held.kind === 'gate') return gateCard($, add, drop, held, card, act)
  if (held.kind === 'offer') return offerCard($, add, drop, held, card, act)
  if (held.kind === 'stepin') return stepinCard($, add, drop, held, act)
  // A step's card. Their own words: held for Claude's ruling (F245: an answer, a correction, or asked back), the card
  // marked "reading"; their message reaches Claude as it is (their receipt for free).
  if (act.type === 'typed') {
    ctx.state = { ...ctx.state, card }
    // (review fixes 1 and 4: the typing choice their words came in through, and a leading number's two readings)
    const note = await holdReply($, { step: held.step, lines: [act.line], via: 'card', text: act.text, card: true, ask: { step: held.step, line: act.line, text: line.question, card: true }, ...(act.choice ? { choice: act.choice } : {}), ...(act.numbered ? { numbered: act.numbered } : {}) })
    return add([note, ...stepInHints(act.text)], act.text !== text ? { text: act.text } : {})
  }
  if (act.type === 'submit') {
    await journal($, { ev: 'card.submit', step: held.step, lines: held.lines.map((l: any) => l.id) })
    endCard()
    await save($)
    const rows = E.cardSummary(held).map((r: any) => `"${r.header}": ${r.shown || '(no answer)'}`).join('; ')
    return add([`BMUZ engine: the creative submitted BMUZ's card (${rows}). Every answer is stored (their typed ones as you ruled them). Use them, then carry on with the step.`], { text: E.cardReceipt(held) })
  }
  // A whole answer (the script's own words: no ruling) or a skip: stored at once.
  ctx.state = { ...ctx.state, card }
  if (act.type === 'pick') {
    await journal($, { ev: 'answer', step: held.step, lines: [act.line], via: 'card', ruling: 'option', text: E.cardAnswerText(line, act.answer), ...(act.answer.more ? { more: act.answer.more } : {}) })
    ctx.state = { ...ctx.state, lastBox: { step: held.step, line: act.line, slots: line.slots || {} } }
  } else await journal($, { ev: 'card.skip', step: held.step, line: act.line })
  const answer = act.type === 'pick' ? act.answer : { kind: 'skip' }
  if (card.mode !== 'done') return drop(card.mode === 'review' ? 'Saved. Check your answers above, then submit.' : `Saved: ${E.cardShown(answer)}`)
  endCard()
  await save($)
  return add([E.cardNote(held, line, answer, 'Use it, then carry on with the step.')], { text: E.cardReceipt(card) })
}

// A gate's card: a pick is the gate's answer; typed words are read as before (E.gateTyped: an option's words, what to
// change, or a bare yes that can't tell which).
async function gateCard($: any, add: any, drop: any, held: any, card: any, act: any) {
  const step = E.stepById(ctx.pipeline, held.step)
  if (!step || step.kind !== 'gate' || ctx.state.status !== 'waiting') {
    ctx.state = { ...ctx.state, card: null }
    await save($)
    return null
  }
  if (act.type === 'skip') return drop('This one needs your answer: pick a choice, type what to change, or close the card.')
  // (review fix 1 + minor: a number + words at a gate — no ruling here. The approve choice with words is never a silent
  // approve: an ok ("2 great") approves, anything else ("2 but fix the colours first") keeps the gate open for Claude to
  // ask. Any other choice's number sends the words after it back as what to change.)
  const picked = act.type === 'pick' ? { label: act.answer.labels[0], more: act.answer.more || '' } : act.numbered ? { label: act.numbered.labels[0], more: act.numbered.more } : null
  if (picked && picked.more && picked.label === step.approve) {
    const g = E.gateTyped(picked.more, [])
    if (!(g && g.ack)) {
      await journal($, { ev: 'gate.unclear', step: step.id, typed: String(act.text ?? `${picked.label} ${picked.more}`).slice(0, 200) })
      pending = 'resume'
      ctx.state = { ...ctx.state, card: { ...held, mode: 'asking' } }
      await save($)
      return add([`BMUZ engine: the creative picked "${picked.label}" at the gate "${step.id}" but added words: "${picked.more.slice(0, 160)}" — maybe a change to make first, so it is NOT approved yet. Ask them in one short line (no tools: the gate is still open): approve it as it is, or go back with that change; they answer in BMUZ's card, which stays up. Then end your turn.`])
    }
    act = { type: 'pick', answer: { kind: 'pick', labels: [picked.label], more: picked.more } }
  } else if (act.type === 'typed' && act.numbered && step.backTo) {
    const out = await gateTypedAnswer($, step, { words: act.numbered.more, typed: act.text })
    if (out.how === 'back') {
      pending = 'advance'
      return add([`BMUZ engine: the gate "${step.id}" is not approved ("${act.numbered.labels[0]}"): their words after the number go back to the step "${step.backTo}" as what to change, and it runs again. Reply with one short line, no tools; the engine starts it itself.`])
    }
  }
  if (act.type === 'pick') {
    const option = act.answer.labels[0]
    await applyGate($, step, option)
    pending = 'advance'
    return add([`BMUZ engine: gate answered in BMUZ's card: "${option}"${act.answer.more ? `, with their words: "${act.answer.more}"` : ''}. Reply with one short line; the engine runs the next step itself.`], { text: E.cardReceipt(card) })
  }
  const t = E.gateTyped(act.text, E.gateWords(step, ctx.script, vars()).options)
  if (!t) return null
  const out = await gateTypedAnswer($, step, { ...t, typed: act.text })
  if (out.how === 'option') {
    pending = 'advance'
    return add([`BMUZ engine: gate answered: "${out.option}". Reply with one short line; the engine runs the next step itself.`])
  }
  if (out.how === 'back') {
    pending = 'advance'
    return add([`BMUZ engine: the gate "${step.id}" is not approved: these words go back to the step "${step.backTo}" as what to change, and it runs again. Reply with one short line, no tools; the engine starts it itself.`])
  }
  ctx.state = { ...ctx.state, card: { ...held, mode: 'asking' } }
  await save($)
  return add([`BMUZ engine: ${out.note}.`])
}

// The next-stage offer's card ("Ideate is done. On to Define?").
async function offerCard($: any, add: any, drop: any, held: any, card: any, act: any) {
  const line = held.lines[0]
  const yes = line.choices[line.choices.length - 1].label
  const picked = act.type === 'pick' ? act.answer.labels[0] : null
  ctx.state = { ...ctx.state, card: null }
  await journal($, { ev: 'stage.offer', to: held.to ?? null, answer: picked })
  await save($)
  if (picked === yes) {
    pending = 'go'
    return add([`BMUZ engine: the creative picked "${yes}" in BMUZ's card. Reply with one short line; the engine moves on itself.`], { text: E.cardReceipt(card) })
  }
  if (act.type === 'pick') return add([`BMUZ engine: the creative picked "${picked}": BMUZ stays where it is ("bmuz go" moves on later). Reply with one short line.`], { text: E.cardReceipt(card) })
  return drop('Staying here. "bmuz go" moves on when you\'re ready.')
}

// A step-in's card (a bug's "how often", the research's "Does it change anything?" / "Ask again?"): its answer goes where
// it went before; the card it covered (if any) comes back.
async function stepinCard($: any, add: any, drop: any, held: any, act: any) {
  const line = held.lines[0]
  const shown = act.type === 'typed' ? String(act.text) : act.type === 'pick' ? E.cardShown(act.answer) : ''
  endCard()
  await save($)
  const receipt = act.type === 'pick' ? { text: E.cardShown(act.answer) } : act.type === 'typed' ? { text: act.text } : {}
  if (held.stepin === 'bug.often') {
    await journal($, { ev: 'stepin.answer', during: ctx.state.current ?? null, line: 'bug.often', text: shown.slice(0, 600) })
    return add([`BMUZ engine: the creative's answer to "${line.header}" in BMUZ's card: "${shown || 'not sure'}". Report the bug now with ${E.BUG_TOOL} ("often": that), then carry on.`], receipt)
  }
  if (held.stepin === 'research.found') {
    if (!research.now || research.now.status !== 'asked') return add(['BMUZ engine: the research this card asked about is no longer waiting. Carry on where you were.'], receipt)
    if (act.type === 'skip') return drop('Skipped for now.')
    return add([await researchAnswer($, shown, 'card')], receipt)
  }
  if (held.stepin === 'research.lost') {
    const q = String((line.slots && line.slots.question) || '')
    await journal($, { ev: 'research.lost.answer', question: q, text: shown.slice(0, 2000) })
    const option = act.type === 'pick' ? line.choices.findIndex((c: any) => c.label === act.answer.labels[0]) : -1
    return add([E.stepInAnswerNote('research.lost', line.slots, { option, text: shown })], receipt)
  }
  // (review fix 7: "already decided" asked in its own card — what was decided, or which one — goes back to the decided tool)
  if (held.stepin === 'decided' && held.decided) {
    if (act.type === 'skip') return drop('Skipped: nothing is written down as decided.')
    const d = held.decided
    const then = d.names
      ? `Their answer names the one (${d.names}): call ${E.DECIDED_TOOL} again with that "field", "line": "${d.line}" and "answer".`
      : `Call ${E.DECIDED_TOOL} again with it as "answer" and "line": "${d.line}".`
    await journal($, { ev: 'stepin.answer', during: ctx.state.current ?? null, line: line.id, text: shown.slice(0, 600) })
    return add([`BMUZ engine: the creative's answer to "${line.header}" in BMUZ's card: "${shown}". ${then}`], receipt)
  }
  return add([`BMUZ engine: the creative answered "${line.header}": "${shown}". Carry on.`], receipt)
}

// ---- F241: Send to Claude ----
// .bmuz/send-wait.json: the sketch the listener takes a press for ({} = none).
async function writeWaitFile($: any, sketch: string) {
  waitFile = sketch
  await $.fs.write(`${ctx.dir}/.bmuz/send-wait.json`, sketch ? JSON.stringify({ sketch }) : '{}')
}

// Starts the listener for this step (one at a time; a newer one takes the project's port over from an older one).
function startListener($: any, stepId: string) {
  if (listener) { listener.step = stepId; return }
  const stream: any = $.process.spawn({ argv: ['node', `${ctx.root}/scripts/sketch-listen.mjs`, ctx.dir], cwd: ctx.dir })
  const me: { step: string, it: any, port?: number, token?: string, loop?: Promise<void> } = { step: stepId, it: stream[Symbol.asyncIterator]() }
  listener = me
  // (the loop is kept, so stopping the listener waits for its last journal line instead of leaving a write behind)
  me.loop = (async () => {
    let buf = ''
    try {
      while (true) {
        const n = await me.it.next()
        if (n.done) break
        if (!n.value || n.value.stream !== 'stdout') continue
        buf += String(n.value.text ?? '')
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          try {
            if (line.startsWith('LISTEN ')) {
              const at = JSON.parse(line.slice(7))
              me.port = at.port
              me.token = at.token
              await journal($, { ev: 'send.listen', step: me.step, port: at.port })
            } else if (line.startsWith('SENT ')) await sketchSent($, JSON.parse(line.slice(5)), 'send')
          } catch (err) {
            await journal($, { ev: 'send.error', step: me.step, why: String(err).slice(0, 200) })
          }
        }
      }
    } catch (err) {
      await journal($, { ev: 'send.error', step: me.step, why: String(err).slice(0, 200) })
    }
    await journal($, { ev: 'send.closed', step: me.step })
    // (review 5: it died — the 12-hour cap, a crash, no port — while a sketch still waits: started again, a few times)
    if (listener === me) {
      listener = null
      if (ctx && E.sketchWaiting(ctx.state) && listenRestarts < MAX_LISTEN_RESTARTS) {
        listenRestarts += 1
        await journal($, { ev: 'send.restart', step: me.step, n: listenRestarts })
        startListener($, me.step)
      }
    }
  })()
}

// Asks a listener to quit (so it takes its send.js with it; a kill on Windows runs no clean-up).
async function quitListener($: any, port: any, token: any) {
  if (!port || !token) return
  try {
    await $.http.fetch(`http://127.0.0.1:${port}/quit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }), timeoutMs: 3000 })
  } catch (err) { /* it had stopped already */ }
}

// Stops the listener this session started (its own port and token), then ends its loop.
async function stopListener($: any, why: string) {
  const me = listener
  if (!me) return
  listener = null
  await quitListener($, me.port, me.token)
  try { void me.it.return?.() } catch (err) { /* ended already */ }
  // its send.closed lands before send.stop (a write left running after the session or a test ends was refused)
  if (me.loop) await Promise.race([me.loop, $.clock.sleep(3000)])
  await journal($, { ev: 'send.stop', step: me.step, why })
}

// A note or the values, kept with the sketch in sketches.json (design.mjs sketch-keep). Returns whether it was kept.
async function keepWithSketch($: any, sketch: string, what: 'note' | 'values', text: string) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/design.mjs`, 'sketch-keep', sketch, what, text], { cwd: ctx.dir, timeoutMs: 30000 })
    if (ran?.exitCode === 0) return true
    await journal($, { ev: 'sketch.keep', sketch, what, ok: false, said: String(ran?.stdout ?? '').trim().slice(0, 200) })
  } catch (err) {
    await journal($, { ev: 'sketch.keep', sketch, what, ok: false, said: String(err).slice(0, 200) })
  }
  return false
}

// The sketch starts waiting for ➤ Send to Claude: the listener knows which one (send-wait.json), and starts if it isn't up.
// (review 4: the same card said again keeps what the wait already has — its values and notes)
async function startSketchWait($: any, step: any, sketch: string) {
  const had = E.sketchWaiting(ctx.state)
  const same = had && had.sketch === sketch
  ctx.state = { ...ctx.state, sketchWait: same ? had : { step: step.id, sketch, notes: [], got: null } }
  if (!same) listenRestarts = 0
  await writeWaitFile($, sketch)
  await journal($, { ev: 'sketch.wait', step: step.id, sketch, ...(same ? { again: true } : {}) })
  await save($)
  startListener($, step.id)
}

// The values came in: a press (via "send": the engine's own message wakes the chat) or a paste ("paste": a note beside the
// creative's message, returned). Review 6: the latest press or paste wins until "Did it answer?" is asked — the values are
// replaced, and "Got your values" is said again.
async function sketchSent($: any, got: any, via: 'send' | 'paste') {
  const w = E.sketchWaiting(ctx.state)
  const step = w ? E.stepById(ctx.pipeline, w.step) : null
  if (!w || !step || !step.sends || !got || got.sketch !== w.sketch) {
    await journal($, { ev: 'sketch.sent', sketch: got && got.sketch, via, ignored: true })
    return null
  }
  ctx.state = { ...ctx.state, sketchWait: { ...w, got: got.values, gotSaid: false }, sketchValues: { ...(ctx.state.sketchValues || {}), [w.sketch]: got.values } }
  await save($)
  await journal($, { ev: 'sketch.sent', step: w.step, sketch: w.sketch, via, values: got.values, ...(w.got ? { replaced: true } : {}) })
  await markActive($)
  await keepWithSketch($, w.sketch, 'values', JSON.stringify(got.values))
  const text = E.sentPrompt(step.sends, w.sketch, E.valuesWords(got.values), via)
  if (via === 'send') {
    if (autoPress) { autoPress(text); autoPress = null } else await $.prompt.submit({ text })
  }
  return text
}

// Called after every state save, and every second by a timer (live check L3: the band stayed on
// "working" after BLOCKED until the turn ended). Only a changed text is sent on.
let lastBand = ''
async function showBand($: any) {
  if (!ctx) return
  const text = E.bandText(ctx.pipeline, ctx.state, await $.clock.now())
  if (text === lastBand) return
  lastBand = text
  await update($, band, () => ({ text, status: ctx.state.status }))
  $.ui.status(text)
}

function vars() {
  return { ...ctx.state.results, project: ctx.dir, plugin: ctx.root, auto: ctx.auto ? 'auto' : 'live' }
}

// Reads and checks one pipeline file of the plugin. Returns { pipeline, problems } (problems in plain words).
async function loadPipeline($: any, root: string, name: string) {
  if (typeof name !== 'string' || !E.NAME_RE.test(name)) throw new Error(`bmuz.json's "pipeline" must be a pipeline name like hello, not ${JSON.stringify(name)}`)
  const pipeline = JSON.parse(String(await $.fs.read(`${root}/pipelines/${name}.json`)))
  const problems = E.checkPipeline(pipeline)
  if (!problems.length && pipeline.id !== name) problems.push(`the file pipelines/${name}.json says its id is "${pipeline.id}"`)
  for (const f of problems.length ? [] : E.pluginFiles(pipeline)) if (!(await $.fs.exists(`${root}/${f}`))) problems.push(`the craft note ${f} is missing`)
  // F232: the script lines its steps say must be in the script (plugin/script.md)
  const script = await loadScript($, root)
  if (!problems.length) problems.push(...script.problems.map((x: string) => `script.md: ${x}`), ...E.checkLines(pipeline, script))
  return { pipeline, problems, script }
}

// The script: every fixed line BMUZ says (plugin/script.md). A missing file is an empty script (a pipeline whose steps
// name lines then refuses to run, with the reason).
async function loadScript($: any, root: string) {
  const text = await readText($, `${root}/script.md`)
  return E.parseScript(text ?? '')
}

async function readJson($: any, path: string) {
  const text = await readText($, path)
  if (text === null) return null
  try { return JSON.parse(text) } catch (err) { return null }
}

// ---- Stages (F225): one project runs the stages in order ----
// Moving on archives the finished stage's record (.bmuz/state.json, journal, last card, checkpoints) into
// .bmuz/stages/<n>-<pipeline>/, lists it in .bmuz/stages.json, points bmuz.json at the next stage and starts its
// journal with the new stage's first state. The questions and decisions lists stay: they belong to the project.
// The plan is written to .bmuz/switch.json first and the file removed last, so a crash half way is finished
// at the next start instead of leaving bmuz.json and the state disagreeing.
async function planSwitch($: any, dir: string, root: string, from: string, to: string, at: string | null, given: any) {
  const stages = (await readJson($, `${dir}/.bmuz/stages.json`)) || []
  const n = (Array.isArray(stages) ? stages.length : 0) + 1
  // Checkpoints are named by step id, and two stages can share one ("bricks"): all of them move with the record.
  const ids = new Set<string>()
  for (const name of [from, to]) {
    try { for (const s of (await loadPipeline($, root, name)).pipeline.steps || []) ids.add(String(s.id)) } catch (err) { /* a pipeline that won't load has no checkpoints to move */ }
  }
  return { from, to, at: at || null, given: given || {}, n, archive: `stages/${n}-${from}`, checkpoints: [...ids].filter(id => E.NAME_RE.test(id)).map(id => `checkpoint-${id}.json`) }
}

async function finishSwitch($: any, dir: string, root: string, sw: any, sessionId: string | null = null) {
  const bmuz = `${dir}/.bmuz`
  // Re-checked here, right before anything is copied or deleted (a crash-recovery pass reads it from disk).
  const bad = E.switchProblem(sw)
  if (bad) throw new Error(`the stage-switch plan .bmuz/switch.json can't be used: ${bad}. Nothing was moved or deleted; take the file out of .bmuz (or fix it), then start again`)
  await $.fs.write(`${bmuz}/switch.json`, JSON.stringify(sw))
  const { pipeline, problems } = await loadPipeline($, root, sw.to)
  if (problems.length) throw new Error(`pipeline ${sw.to} has problems: ${problems.join('; ')}`)
  const entered = E.enterAt(pipeline, E.freshState(sw.to), sw.at, sw.given)
  if (entered.error) throw new Error(entered.error)
  // 1. The old record, copied once (a second pass after a crash must not copy the NEW state over it).
  const arch = `${bmuz}/${sw.archive}`
  // (F242 review fix 8: the record check's list, record.json, goes with the stage)
  const files = ['state.json', 'journal.jsonl', 'last-card.md', 'record.json', ...sw.checkpoints]
  if (!(await $.fs.exists(`${arch}/state.json`))) {
    for (const f of files) {
      const text = await readText($, `${bmuz}/${f}`)
      if (text !== null) await $.fs.write(`${arch}/${f}`, text)
    }
  }
  for (const f of files.slice(2)) if (await $.fs.exists(`${bmuz}/${f}`)) await $.process.run(['node', `${root}/scripts/rm.mjs`, `${bmuz}/${f}`])
  // (the new stage starts with nothing waiting; the clashes still on the card, and the ones the creative settled, stay)
  const oldRec = await readJson($, `${arch}/record.json`)
  // (F246: and the replacements and every copy's ruling, so a copy ruled in Design isn't asked again in Develop)
  if (oldRec) await $.fs.write(`${bmuz}/record.json`, JSON.stringify({ pending: [], ruled: [], sweep: null, conflicts: oldRec.conflicts || {}, settled: oldRec.settled || [], ...(oldRec.replaced ? { replaced: oldRec.replaced } : {}), ...(oldRec.copies ? { copies: oldRec.copies } : {}) }, null, 2))
  // 2. The stage list, 3. bmuz.json, 4. the new stage's state and the first line of its journal.
  const stages = (await readJson($, `${bmuz}/stages.json`)) || []
  const now = await $.clock.now()
  if (!stages.some((s: any) => s.n === sw.n)) {
    const old = await readJson($, `${arch}/state.json`)
    stages.push({ n: sw.n, pipeline: sw.from, status: old?.status ?? null, finished: old?.finished?.length ?? 0, record: `.bmuz/${sw.archive}`, movedOn: now, to: sw.to, at: sw.at })
    await $.fs.write(`${bmuz}/stages.json`, JSON.stringify(stages, null, 2))
  }
  const cfg = (await readJson($, `${dir}/bmuz.json`)) || {}
  await $.fs.write(`${dir}/bmuz.json`, JSON.stringify({ ...cfg, pipeline: sw.to }, null, 2))
  await $.fs.write(`${bmuz}/state.json`, JSON.stringify(entered.state, null, 2))
  await journalQueue
  await $.fs.write(`${bmuz}/journal.jsonl`, JSON.stringify({ t: now, session: sessionId, ev: 'stage.enter', from: sw.from, to: sw.to, at: sw.at, skipped: entered.skipped, record: `.bmuz/${sw.archive}`, state: entered.state }) + '\n')
  await $.process.run(['node', `${root}/scripts/rm.mjs`, `${bmuz}/switch.json`])
}

// ---- Side trips (F215): the bug pipeline runs beside the stage, then the stage carries on where it was ----
// Going in: the stage's record (state, journal, last card / shown file, checkpoints) moves to .bmuz/parked/ and the bug
// run starts its own; coming back: the bug run's record is kept in .bmuz/bug-runs/<n>-<bug>/ and the stage's record is
// put back as it was, so its step resumes with its results, retries and lines said intact. .bmuz/side.json is written
// first and carries the phase ("enter", "on", "leave"), so a crash half way is finished at the next start.
async function recordFiles($: any, root: string, pipelineId: string) {
  // (F216 review fixes 5–6: own.json, what each step's own calls changed, belongs to the run too)
  // (F242 review fix 8: and record.json, the record check's list: a side run neither inherits it nor is held by it)
  const files = ['state.json', 'journal.jsonl', 'last-card.md', 'last-shown.md', 'own.json', 'record.json']
  try {
    for (const s of (await loadPipeline($, root, pipelineId)).pipeline.steps || []) if (E.NAME_RE.test(String(s.id))) files.push(`checkpoint-${s.id}.json`)
  } catch (err) { /* a pipeline that won't load has no checkpoints to move */ }
  return files
}

// (state.json goes last: its copy is the mark that the whole record got there, which a crash re-run reads)
async function moveFiles($: any, root: string, from: string, to: string, files: string[], keep: string[] = []) {
  for (const f of [...files.filter(x => x !== 'state.json'), ...files.filter(x => x === 'state.json')]) {
    const text = await readText($, `${from}/${f}`)
    if (text === null) continue
    await $.fs.write(`${to}/${f}`, text)
    if (!keep.includes(f)) await $.process.run(['node', `${root}/scripts/rm.mjs`, `${from}/${f}`])
  }
}

async function enterSide($: any, dir: string, root: string, side: any, sessionId: string | null = null) {
  const bmuz = `${dir}/.bmuz`
  await $.fs.write(`${bmuz}/side.json`, JSON.stringify({ ...side, phase: 'enter' }))
  // (copied once: a second pass after a crash must not park the bug run's new state over the stage's)
  if (!(await $.fs.exists(`${bmuz}/parked/state.json`))) {
    await journalQueue
    // (a parked journal always exists, even empty, so coming back never leaves the bug run's journal in its place)
    if (!(await $.fs.exists(`${bmuz}/journal.jsonl`))) await $.fs.write(`${bmuz}/parked/journal.jsonl`, '')
    await moveFiles($, root, bmuz, `${bmuz}/parked`, await recordFiles($, root, side.from), ['state.json', 'journal.jsonl'])
  } else {
    for (const f of (await recordFiles($, root, side.from)).slice(2)) if (await $.fs.exists(`${bmuz}/${f}`)) await $.process.run(['node', `${root}/scripts/rm.mjs`, `${bmuz}/${f}`])
  }
  // (F246 review fix 2: the side run starts with nothing waiting, but with the replacements and every copy's ruling, as a
  // stage switch keeps them: a copy ruled before isn't asked again at the side run's first GDD write)
  const parkedRec = await readJson($, `${bmuz}/parked/record.json`)
  if (parkedRec && (parkedRec.replaced || parkedRec.copies)) await $.fs.write(`${bmuz}/record.json`, JSON.stringify({ pending: [], ruled: [], sweep: null, conflicts: {}, settled: [], ...(parkedRec.replaced ? { replaced: parkedRec.replaced } : {}), ...(parkedRec.copies ? { copies: parkedRec.copies } : {}) }, null, 2))
  // (F216: a feature run of Develop's loop is given its feature, and may start at a step: a built feature shown again)
  const given = side.feature !== undefined ? { feature: side.feature } : { bug: side.bug }
  let state: any = { ...E.freshState(side.pipeline), given }
  if (side.at) {
    const entered = E.enterAt((await loadPipeline($, root, side.pipeline)).pipeline, state, side.at, given)
    if (entered.error) throw new Error(entered.error)
    state = entered.state
  }
  await $.fs.write(`${bmuz}/state.json`, JSON.stringify(state, null, 2))
  await $.fs.write(`${bmuz}/journal.jsonl`, JSON.stringify({ t: await $.clock.now(), session: sessionId, ev: 'stage.enter', side: true, from: side.from, to: side.pipeline, ...given, at: side.at ?? null, place: side.place ?? null, state }) + '\n')
  await $.fs.write(`${bmuz}/side.json`, JSON.stringify({ ...side, phase: 'on' }))
}

// Coming back is safe to run again after a crash at any point (review fix 3): nothing is deleted whose copy isn't safe.
// 1. The fix run's record is COPIED to its archive (state.json last: its copy marks the archive whole).
// 2. While parked/state.json is there, the stage's record isn't fully back: the fix run's own files that the stage has
//    no parked copy of are deleted, then every parked file is copied back (state.json last). The parked copies stay.
// 3. parked/state.json goes first (its going marks "everything is back"), then the other parked copies.
async function leaveSide($: any, dir: string, root: string, side: any, outcome: string = 'done') {
  const bmuz = `${dir}/.bmuz`
  const rm = (p: string) => $.process.run(['node', `${root}/scripts/rm.mjs`, p])
  await $.fs.write(`${bmuz}/side.json`, JSON.stringify({ ...side, phase: 'leave', outcome: side.outcome ?? outcome }))
  // (F216: a feature run's record goes to .bmuz/feature-runs/<n>-<feature>/, listed in feature-runs.json)
  const record = E.sideRecord(side)
  await journalQueue
  const mine = await recordFiles($, root, side.pipeline)
  const stage = await recordFiles($, root, side.from)
  if (!(await $.fs.exists(`${bmuz}/${record}/state.json`))) await moveFiles($, root, bmuz, `${bmuz}/${record}`, mine, mine)
  if (await $.fs.exists(`${bmuz}/parked/state.json`)) {
    for (const f of [...new Set([...mine, ...stage])]) {
      if (f === 'state.json' || f === 'journal.jsonl') continue
      if (!(await $.fs.exists(`${bmuz}/parked/${f}`)) && (await $.fs.exists(`${bmuz}/${f}`))) await rm(`${bmuz}/${f}`)
    }
    await moveFiles($, root, `${bmuz}/parked`, bmuz, stage, stage)
    // (F246 review fix 2: the copies the fix run ruled, and any replacement it made, come back with the stage, as a
    // stage switch keeps them; merged again after a crash, the same result)
    const sideRec = await readJson($, `${bmuz}/${record}/record.json`)
    if (sideRec && (sideRec.replaced || sideRec.copies)) {
      const stageRec = (await readJson($, `${bmuz}/record.json`)) || { pending: [], ruled: [], sweep: null, conflicts: {}, settled: [] }
      await $.fs.write(`${bmuz}/record.json`, JSON.stringify({ ...stageRec, replaced: { ...(stageRec.replaced || {}), ...(sideRec.replaced || {}) }, copies: { ...(stageRec.copies || {}), ...(sideRec.copies || {}) } }, null, 2))
    }
    await rm(`${bmuz}/parked/state.json`)
  }
  for (const f of stage) if (await $.fs.exists(`${bmuz}/parked/${f}`)) await rm(`${bmuz}/parked/${f}`)
  const list = `${bmuz}/${E.sideRuns(side)}.json`
  const runs = (await readJson($, list)) || []
  if (Array.isArray(runs) && !runs.some((r: any) => r.n === side.n)) {
    const old = await readJson($, `${bmuz}/${record}/state.json`)
    const item = side.feature !== undefined ? { feature: side.feature, startAt: side.at ?? null } : { bug: side.bug }
    runs.push({ n: side.n, ...item, from: side.from, status: old?.status ?? null, outcome: side.outcome ?? outcome, record: `.bmuz/${record}`, at: await $.clock.now() })
    await $.fs.write(list, JSON.stringify(runs, null, 2))
  }
  // (F216 review fix 3: a feature run that ended blocked or parked gets that status here, on the way back — side.json
  // carries it, so a window closed half way applies it at the next start; a status that won't apply is told)
  const ended = side.outcome ?? outcome
  if (side.feature !== undefined && ended !== 'done') {
    let ran: any
    try {
      ran = await $.process.run(['node', `${root}/scripts/sprint.mjs`, 'status', side.feature, ended], { cwd: dir, timeoutMs: 60000 })
    } catch (err) {
      ran = { exitCode: -1, stdout: String(err).slice(0, 200) }
    }
    if (ran?.exitCode !== 0) sideStatusFailed = { feature: side.feature, status: ended, why: String(ran?.stdout ?? '').trim().slice(0, 300) }
  }
  await $.process.run(['node', `${root}/scripts/rm.mjs`, `${bmuz}/side.json`])
}
// (a feature run's status that sprint.mjs refused on the way back, to be told once the engine is loaded again)
let sideStatusFailed: null | { feature: string, status: string, why: string } = null
// Journals it and returns the words for the creative (null when nothing failed); the caller says them its own way.
async function statusFailedWords($: any) {
  const f = sideStatusFailed
  sideStatusFailed = null
  if (!f) return null
  await journal($, { ev: 'side.status-failed', ...f })
  return `couldn't mark ${f.feature} ${f.status} in the sprint: ${f.why}. Tell the creative in one plain line (.bmuz/develop/sprint.json may need a look)`
}

// bugs.mjs in the project folder; its answer is one JSON line ({ ok, … }), or plain words when it says something else.
async function runBugs($: any, args: string[]) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/bugs.mjs`, ...args], { cwd: ctx.dir, timeoutMs: 60000 })
    const out = String(ran?.stdout ?? '').trim()
    try { return JSON.parse(out.split('\n').pop() || '{}') } catch (err) { return { ok: ran?.exitCode === 0, text: out } }
  } catch (err) {
    return { ok: false, say: `bugs.mjs could not run (${String(err).slice(0, 160)})` }
  }
}

// Starts a fix run: the stage parks, the bug pipeline runs. id = the bug to fix (null = the next in order: P0 → P3).
// Returns null when it started, { none: true } when nothing is open, else { why } in plain words.
// sweep (review fix 6): the bugs still to fix after this one, fixed when the sweep started (one logged during it waits).
async function startSide($: any, id: string | null, sweep: string[] = []) {
  if (ctx.side) return { why: ctx.side.feature !== undefined ? `${ctx.side.feature} is being built (a feature run); the fix can start once it's done, or after "bmuz park" sets it aside` : `already fixing ${ctx.side.bug}; say "bmuz bug stop" to put it aside` }
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  if (step && step.kind === 'flow' && ctx.state.status === 'working') return { why: `the "${step.id}" helpers are still working; the fix can start once they're done` }
  if (!(await $.fs.exists(`${ctx.root}/pipelines/bug.json`))) return { why: 'the bug pipeline is missing from the plugin' }
  const next = await runBugs($, ['next', ...(id ? [id] : [])])
  if (next.none) return { none: true }
  if (!next.ok) return { why: next.say || next.text || 'bugs.mjs said no' }
  const runs = (await readJson($, `${ctx.dir}/.bmuz/bug-runs.json`)) || []
  const side = { pipeline: 'bug', bug: next.id, from: ctx.pipeline.id, n: (Array.isArray(runs) ? runs.length : 0) + 1, phase: 'enter', place: E.placeWords(ctx.pipeline, ctx.state), sweep: sweep.filter(x => x !== next.id) }
  await journal($, { ev: 'side.start', bug: next.id, sweep: side.sweep, step: ctx.state.current ?? null, status: ctx.state.status })
  try {
    await enterSide($, ctx.dir, ctx.root, side, ctx.sessionId)
  } catch (err) {
    return { why: `the fix run couldn't start (${String(err).slice(0, 160)}); run /bmuz-doctor` }
  }
  return reload($)
}

// Back from a fix run: its record is kept, the stage's put back, and the engine carries on in the stage. outcome =
// "done" (the bug is fixed) or "stopped" (the creative put it aside: the bug goes back to open). Returns null or { why }.
async function endSide($: any, outcome: string) {
  const side = ctx.side
  if (!side) return { why: 'no fix run is going on' }
  if (side.feature !== undefined) return endFeatureRun($, side, outcome)
  if (outcome === 'stopped') {
    // (a step half done gives back what it wrote; the bug goes back to open)
    const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
    if (step && ctx.state.status === 'working') await rollback($, step)
    const st = await runBugs($, ['status', side.bug, 'open'])
    await journal($, { ev: 'side.stop', bug: side.bug, step: ctx.state.current ?? null, reopened: !!st.ok })
  }
  try {
    await leaveSide($, ctx.dir, ctx.root, side, outcome)
  } catch (err) {
    return { why: `the way back from the fix run failed (${String(err).slice(0, 160)}); run /bmuz-doctor` }
  }
  const out = await reload($)
  if (out) return out
  await journal($, { ev: 'side.back', bug: side.bug, outcome, record: `.bmuz/bug-runs/${side.n}-${side.bug}`, step: ctx.state.current ?? null, status: ctx.state.status })
  // A sweep goes on to the next of the bugs it started with that is still open (review fix 6: never one logged since).
  const rest = Array.isArray(side.sweep) ? side.sweep : []
  if (outcome === 'done') {
    for (let i = 0; i < rest.length; i++) {
      const next = await runBugs($, ['next', rest[i]])
      if (next.ok && ['P0', 'P1', 'P2'].includes(next.level)) return startSide($, rest[i], rest.slice(i + 1))
    }
  }
  return null
}

// ---- Develop's loop (F216): a "loop" script step runs another pipeline once per item, each run a kept side trip ----
// The step's script (sprint.mjs next) names the next feature to run. The stage parks at the loop step (its record in
// .bmuz/parked/, as for a fix run), the feature run goes with its own record, and when it finishes the stage comes back
// to the same step, which asks its script again: the next feature, "wait" (an auto run: what's left waits for the
// creative's OK) or "done" (the step passes). Each feature run's record is kept in .bmuz/feature-runs/<n>-<feature>/;
// .bmuz/side.json carries the phase, so a crash on the way in or out is finished at the next start.
async function runSprint($: any, args: string[]) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/sprint.mjs`, ...args], { cwd: ctx.dir, timeoutMs: 60000 })
    return { ok: ran?.exitCode === 0, text: String(ran?.stdout ?? '').trim() }
  } catch (err) {
    return { ok: false, text: `sprint.mjs could not run (${String(err).slice(0, 160)})` }
  }
}

// Runs a loop step: 'started' (a feature run is under way: ctx is now its pipeline), 'next' / 'retry' / 'stop' as settle.
async function loopStep($: any, step: any) {
  const argv = E.fillDeep(step.run, vars())
  let ran: any
  try {
    ran = await $.process.run(argv, { cwd: ctx.dir, timeoutMs: 60000 })
  } catch (err) {
    ran = { exitCode: -1, stdout: `the loop script could not run: ${String(err).slice(0, 200)}` }
  }
  await journal($, { ev: 'script.ran', step: step.id, exitCode: ran.exitCode, stdout: String(ran.stdout ?? '').trim().slice(0, 300) })
  const a = ran.exitCode === 0 ? E.loopAnswer(ran.stdout) : { error: `script exited ${ran.exitCode}: ${String(ran.stdout || ran.stderr || '').trim().slice(0, 600)}` }
  if (a.error) return settle($, step, { ok: false, why: a.error }, null)
  if (a.start) {
    const out = await startFeatureRun($, step, a.start)
    if (!out) return 'started'
    await journal($, { ev: 'loop.refused', step: step.id, feature: a.start.feature, why: out.why })
    return settle($, step, { ok: false, why: out.why }, null)
  }
  if (a.wait) {
    // Nothing more an auto run may do in this sprint: what's left waits for the creative's OK. The step is put back
    // (between steps, nothing finished), the question noted, and the run ends here; "bmuz go" asks the loop again.
    await journal($, { ev: 'loop.waiting', step: step.id, features: a.wait })
    await addQuestions($, step.id, [{ question: `${a.features.join(', ')}: built and waiting for your OK (or blocked). Say "bmuz go" in a window and BMUZ shows you each one` }])
    ctx.state = { ...ctx.state, current: null, status: 'idle', startedAt: null }
    await save($)
    const r = E.renderLine(ctx.script, 'develop.waiting', { features: a.features.join(', ') })
    if (!r.error) {
      await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'say', text: r.text })
      turnSaid = { step: step.id, lines: [{ id: r.id, text: r.text }] }
      await $.prompt.submit({ text: `BMUZ engine — this message comes from the BMUZ engine, not the creative. Write this to the creative, word for word, then end your turn:\n\n${r.text}` })
    }
    return 'stop'
  }
  return settle($, step, E.doneCheck(step, vars(), await look($, step, null)), null)
}

async function startFeatureRun($: any, step: any, pick: any) {
  if (ctx.side) return { why: 'a side trip is already going on' }
  if (!(await $.fs.exists(`${ctx.root}/pipelines/${step.loop}.json`))) return { why: `the ${step.loop} pipeline is missing from the plugin` }
  const runs = (await readJson($, `${ctx.dir}/.bmuz/feature-runs.json`)) || []
  const side = { pipeline: step.loop, feature: pick.feature, at: pick.at ?? null, from: ctx.pipeline.id, n: (Array.isArray(runs) ? runs.length : 0) + 1, phase: 'enter', place: E.placeWords(ctx.pipeline, ctx.state) }
  await journal($, { ev: 'side.start', feature: pick.feature, at: side.at, step: ctx.state.current ?? null, status: ctx.state.status })
  try {
    await enterSide($, ctx.dir, ctx.root, side, ctx.sessionId)
  } catch (err) {
    return { why: `the ${pick.feature} run couldn't start (${String(err).slice(0, 160)}); run /bmuz-doctor` }
  }
  return reload($)
}

// Back from a feature run: "done" (it ran to its end: approved, tuned, or waiting for the OK — the sprint record
// says which), "blocked" (an auto run moves on past a block: the creative decides later) or "parked" ("bmuz park").
async function endFeatureRun($: any, side: any, outcome: string) {
  if (outcome === 'parked') {
    // (a step half done gives back what it wrote)
    const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
    if (step && ctx.state.status === 'working') await rollback($, step)
  }
  try {
    await leaveSide($, ctx.dir, ctx.root, side, outcome)
  } catch (err) {
    return { why: `the way back from the ${side.feature} run failed (${String(err).slice(0, 160)}); run /bmuz-doctor` }
  }
  const out = await reload($)
  if (out) return out
  await journal($, { ev: 'side.back', feature: side.feature, outcome, record: `.bmuz/${E.sideRecord(side)}`, step: ctx.state.current ?? null, status: ctx.state.status })
  const failed = await statusFailedWords($)
  return failed ? { failed } : null
}

// The engine loaded again after a side trip's move (like a session start).
async function reload($: any) {
  flowAskedHere = ''
  hiddenNotes = null
  turnSaid = { step: '', lines: [] }
  const wasAuto = ctx.auto
  const ok = await startEngine($)
  if (ctx) ctx.auto = ctx.auto || wasAuto
  if (!ok) return { why: ctx ? ctx.broken : 'bmuz.json went missing' }
  await save($)
  return null
}

async function loadCtx($: any) {
  const dir = String(await $.session.cwd()).replace(/\\/g, '/')
  if ((await readText($, `${dir}/bmuz.json`)) === null) return null
  const root = String($.plugin.root).replace(/\\/g, '/')
  const c: any = { dir, root, sessionId: await $.session.id(), broken: null }
  // A stage switch cut short by a crash is finished first (it may still have bmuz.json to point on).
  const sw = await readJson($, `${dir}/.bmuz/switch.json`)
  if (sw && sw.from && sw.to) await finishSwitch($, dir, root, sw, c.sessionId)
  const cfgText = String(await readText($, `${dir}/bmuz.json`))
  // F215: a side trip (the bug pipeline) cut short by a crash on its way in or out is finished first; one under way
  // runs instead of the stage, which waits in .bmuz/parked/ with its record intact.
  const side0 = await readJson($, `${dir}/.bmuz/side.json`)
  if (side0 && !E.sideProblem(side0) && side0.phase === 'enter') await enterSide($, dir, root, side0, c.sessionId)
  if (side0 && !E.sideProblem(side0) && side0.phase === 'leave') await leaveSide($, dir, root, side0)
  const side = await readJson($, `${dir}/.bmuz/side.json`)
  if (side && E.sideProblem(side)) throw new Error(`the side trip's record .bmuz/side.json can't be used: ${E.sideProblem(side)}`)
  c.side = side && side.phase === 'on' ? side : null
  try {
    c.cfg = JSON.parse(cfgText)
    const loaded = await loadPipeline($, root, c.side ? c.side.pipeline : c.cfg.pipeline)
    c.pipeline = loaded.pipeline
    c.script = loaded.script
    const problems = loaded.problems
    if (problems.length) c.broken = `pipeline ${c.cfg.pipeline} has problems: ${problems.join('; ')}`
    // Test only: let flow helpers use extra tools (the stall test's helper runs Bash sleep).
    for (const s of c.pipeline.steps) if (s.kind === 'flow' && c.cfg.testAgentTools) s.agentTools = [...(s.agentTools || []), ...c.cfg.testAgentTools]
    // Test only: answers that stand in for the creative at talk steps, refused without BMUZ_TEST=1.
    const answersProblem = c.cfg.testAnswers === undefined ? null : E.testAnswersProblem(c.cfg, await envValue($, 'BMUZ_TEST'))
    if (answersProblem && !c.broken) c.broken = answersProblem
  } catch (err) {
    c.broken = `could not load the pipeline: ${String(err)}`
    c.script = E.parseScript('')
    c.pipeline = { id: '?', steps: [] }
    c.cfg = {}
  }
  // The state belongs to the pipeline that made it: switching bmuz.json to another pipeline must not count its
  // own steps as finished just because the ids match. Read from the state file itself, before the doctor (whose
  // rebuild would stamp it with bmuz.json's pipeline). A FINISHED run moves on: its record is archived and the
  // new stage starts (F225: a project that ran discover can go on to define). An unfinished one is kept and the
  // creative is told how to move on.
  const raw = await readJson($, `${dir}/.bmuz/state.json`)
  if (!c.broken && raw && typeof raw.pipeline === 'string' && raw.pipeline !== c.pipeline.id) {
    if (raw.status === 'done') {
      await finishSwitch($, dir, root, await planSwitch($, dir, root, raw.pipeline, c.pipeline.id, null, {}), c.sessionId)
      c.movedOn = raw.pipeline
    } else {
      c.mismatch = { from: raw.pipeline, to: c.pipeline.id }
      c.broken = `this project's .bmuz folder holds a "${raw.pipeline}" run that isn't finished, but bmuz.json says "${c.pipeline.id}". Say "bmuz stage ${c.pipeline.id}" to move on (the ${raw.pipeline} run is kept in .bmuz/stages/), or set bmuz.json back to "${raw.pipeline}"`
    }
  }
  // Doctor at every start: the journal is the record, so a missing, damaged or lagging state file
  // (a crash between writing the journal and the state) is rebuilt from it.
  try { c.lock = JSON.parse((await readText($, `${dir}/.bmuz/lock.json`)) ?? 'null') } catch (err) { c.lock = null }
  const report = await runDoctor($, c)
  // (F247: what the old question box left in the state goes; a step that waited on a box asks again with the card)
  c.state = E.cardLoad(report.state)
  if (report.fixed) c.rebuilt = report.lines
  c.baseline = report.baseline
  // (review fix 3: a fix run that finished but whose way back never started — the window closed right at its end — goes
  // back now, so the stage isn't left waiting behind a finished fix run)
  if (c.side && !c.broken && (c.state.status === 'done' || (c.state.status === 'idle' && c.state.finished.length && !E.nextStep(c.pipeline, c.state)))) {
    await leaveSide($, dir, root, c.side, 'done')
    return loadCtx($)
  }
  return c
}

// Loads the project into ctx. A start-up error used to leave the engine off, so every tool was allowed
// in a BMUZ project; now the engine stays on and refuses everything until /bmuz-doctor gets it going.
// Returns true when it is ready to run. Also used by the doctor to try again.
async function startEngine($: any) {
  const dir = String(await $.session.cwd()).replace(/\\/g, '/')
  try {
    if (await $.fs.exists(`${dir}/.bmuz/test-fault-start`)) throw new Error('injected fault (test)')
    ctx = await loadCtx($)
  } catch (err) {
    ctx = { dir, broken: `the engine failed to start (${String(err).slice(0, 160)}); run /bmuz-doctor`, pipeline: { id: '?', steps: [] }, cfg: {}, state: E.freshState('?'), script: E.parseScript('') }
  }
  if (!ctx) return false
  ctx.interactive = sessionInteractive
  ctx.canAsk = (await questionToolExists($)) && !(await unattendedSettings($))
  // An auto run never asks: a session nobody can answer, or bmuz.json "auto": true, or "bmuz auto" typed.
  // A background session says it is interactive (headless check 15, 2026-11-08) but has no question
  // tool, so "can anyone answer?" is read from the tool list, not from the session's word.
  ctx.auto = !ctx.interactive || !ctx.canAsk || ctx.cfg.auto === true || sessionAuto
  if (!ctx.broken) await restoreGitExclude($)
  return !ctx.broken
}

// F219 review fix 6: Deliver hides the engine's own files from git while the release scripts run (.git/info/exclude,
// with a restore note in .bmuz/deliver/ first). A run stopped there (the 10-minute cap, a closed window) leaves the
// note; the next start and the doctor put the file back as it was.
async function restoreGitExclude($: any) {
  if (!(await $.fs.exists(`${ctx.dir}/.bmuz/deliver/exclude-restore.json`))) return
  let ran: any = null
  try { ran = await $.process.run(['node', `${ctx.root}/scripts/deliver.mjs`, 'restore-exclude'], { cwd: ctx.dir, timeoutMs: 60000 }) } catch (err) { ran = { exitCode: -1, stdout: String(err) } }
  await journal($, { ev: 'exclude.restored', exitCode: ran?.exitCode ?? null, stdout: String(ran?.stdout ?? '').trim().slice(0, 200) })
}

// Started with settings/auto-run.json? It sets BMUZ_AUTO=1 in the session's environment, which a
// child process sees. Unknown (it can't be read) counts as no.
async function unattendedSettings($: any) {
  return (await envValue($, 'BMUZ_AUTO')) === '1'
}

// One environment variable of the session, read by a child process ('' when unset or unreadable).
async function envValue($: any, name: string) {
  try {
    const ran: any = await $.process.run(['node', '-e', `process.stdout.write(process.env.${name} || "")`], { timeoutMs: 10000 })
    return String(ran?.stdout ?? '').trim()
  } catch (err) {
    return ''
  }
}

// Is AskUserQuestion in this session's tool list? Unknown (the list can't be read) counts as yes,
// so a normal window never loses its questions; the other signs still catch -p.
async function questionToolExists($: any) {
  try {
    const list: any = await $.tool.list()
    const names = (Array.isArray(list) ? list : (list?.tools ?? list?.value ?? [])).map((t: any) => (typeof t === 'string' ? t : t?.name))
    return names.length === 0 ? true : names.includes('AskUserQuestion')
  } catch (err) {
    return true
  }
}

async function registerAll($: any) {
  await $.tool.register({
    name: 'step_done',
    description: 'BMUZ engine: call this when the current talk step is finished, with its result object (for example {"name": "Moon Goat"}).',
    inputSchema: { type: 'object', properties: { result: { type: 'object' } }, required: ['result'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'say',
    description: 'BMUZ engine: say one of the current step\'s script lines (or several at once), word for word. Give its id ("line") and the game-specific parts ("slots"; a list of slot sets with one box line = one card asking it for each). Returns the exact words ("say") or that BMUZ\'s card is up ("card"), and what to do next ("then"). "ask" (F247): a question the script doesn\'t have, as BMUZ\'s card — [{"question", "header", "hint"}], 1 to 3. "ruling" (F245): how you read the creative\'s reply in their own words, before anything is stored — "answer", "correction" or "asked back" (or {"<line>": ruling} per line). "reading" (with "answer" or "correction", when the engine says their words start with a number): "choice" (the choice that number names, plus the words after it) or "own" (their own words, the number part of them).',
    inputSchema: { type: 'object', properties: { line: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, slots: { anyOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }] }, ask: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, header: { type: 'string' }, hint: { type: 'string' } } } }, ruling: { anyOf: [{ type: 'string', enum: ['answer', 'correction', 'asked back'] }, { type: 'object' }] }, reading: { type: 'string', enum: ['choice', 'own'] } } },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'bug',
    description: `BMUZ engine: the creative stepped in with something broken. Report it as a bug (written to .planning/BUGS.md): {"title": "a few words", "level": "P0".."P3", "steps": ["..."], "expected": "...", "actual": "...", "often": "every time / once / not sure"} (${E.BUG_LEVELS}). Add "now": "P0" | "blocks" | "quick" only for a P0, a bug that blocks the current step, or a minutes-long fix in code being changed right now. Add "engine": true when it is BMUZ's own bug, not the game's: a step that breaks, a missing question box, a page or link that won't open, BMUZ's own words or chart (in Ideate and Define every bug is BMUZ's: there is no game code yet); it goes on BMUZ's own bug list and is never fixed in the game's folder, and it needs "failed": what BMUZ couldn't do, in a few plain words ("take a 'rework it' answer"; the creative's feedback is never the bug). {"ask": true} first hands you the one question box (how often), if that is essential and missing. Returns the line to say word for word and what to do next.`,
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, level: { type: 'string' }, steps: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, expected: { type: 'string' }, actual: { type: 'string' }, often: { type: 'string' }, evidence: { type: 'string' }, now: { type: 'string' }, ask: { type: 'boolean' }, engine: { type: 'boolean' }, failed: { type: 'string' } } },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'idea',
    description: 'BMUZ engine (Develop): the creative brought a new idea, not for now. Note it on the roadmap\'s Ideas: {"idea": "their idea in a few words"}. Returns the line to say word for word.',
    inputSchema: { type: 'object', properties: { idea: { type: 'string' } }, required: ['idea'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'research',
    description: 'BMUZ engine (any stage, any step): the creative asked for research — "what\'s the research say about this?", "has this been done?", a creative block, a rule that doesn\'t work, a risk to test. Give their question in their words, and what it\'s about from the step: {"question": "...", "about": "..."}. The sourced research flow runs in the background while the step carries on where it was. Returns the line to say word for word and what to do next. (After a change made for the creative\'s answer, when the engine asks: {"changed": "what changed", "file": "<the file>"}.)',
    inputSchema: { type: 'object', properties: { question: { type: 'string' }, about: { type: 'string' }, changed: { type: 'string' }, file: { type: 'string' } } },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'decided',
    description: 'BMUZ engine (Ideate, Define; any talk step with script lines): the creative answered the question just asked with "already decided". Give what was decided, in their words or from the design document, and that question\'s line id: {"answer": "...", "line": "define.platform.first"}. When that question asks several answers (a box that confirms a whole draft), add "field": the one answer their words are about (the engine says which there are). It settles that one answer only. Returns the line to say word for word and what to do next.',
    inputSchema: { type: 'object', properties: { answer: { type: 'string' }, line: { type: 'string' }, field: { type: 'string' } } },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'decision',
    description: 'BMUZ engine (any step): the creative decided or cut something in passing, even outside the step\'s questions ("ignore that mode, I\'m abandoning it"). It goes into the design document now: {"decision": "what was decided, in a few words", "said": "their exact words", "cut": true when it drops a part of the game (it goes on Won\'t and Decisions), "rule": "the Fixed rule it drops, word for word from the GDD (it is struck)", "answers": "the id of the open question it answers (q-xxxxxx, from the record check), or its words", "chapters": [the GDD chapter numbers it touches: their open questions and Fixed lines then wait for your ruling], "replaces": "when it corrects an earlier Decision: that Decision\'s id (d-xxxxxx) or its own words (they must match exactly one); it is marked replaced, and every copy of the old rule in the GDD and the rulebook waits for your ruling"}. Returns the line to say word for word.',
    inputSchema: { type: 'object', properties: { decision: { type: 'string' }, said: { type: 'string' }, cut: { type: 'boolean' }, rule: { type: 'string' }, answers: { type: 'string' }, chapters: { type: 'array', items: { type: 'number' } }, replaces: { type: 'string' } }, required: ['decision'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'record',
    description: 'BMUZ engine (F242, the record check): rule each item of the GDD the engine lists, by its id. {"rulings": [{"id": "q-…", "ruling": "answered", "answer": "what answers it", "source": "where it says so"}, {"id": "q-…", "ruling": "open"}, {"id": "q-…", "ruling": "moot", "why": "…"}, {"id": "f-…", "ruling": "conflict", "other": "the other side, quoted word for word", "source": "where it says so"}, {"ids": ["f-…", "f-…"], "ruling": "true"}]}. A question: answered · open · moot. A Fixed line: true · conflict (a conflict goes to the creative as a numbered question). Returns what still waits.',
    inputSchema: { type: 'object', properties: { rulings: { type: 'array', items: { type: 'object' } } }, required: ['rulings'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'plan',
    description: 'BMUZ engine (a stage with an order of work: Design): the creative wants the order of the parts changed ("let\'s do the look first", "online play worries me most"). Weigh it honestly, then give the whole new order, every part once, with why and their words: {"order": ["rules", "players", "sketches", …], "why": "…", "said": "their exact words"}. Parts already started stay first, and a part that needs another still comes after it. Returns the line to say word for word.',
    inputSchema: { type: 'object', properties: { order: { type: 'array', items: { type: 'string' } }, why: { type: 'string' }, said: { type: 'string' } }, required: ['order'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'reopen',
    description: 'BMUZ engine: the creative said "reopen <number or name>" for something the stage\'s end listed as not asked. Give their words: {"which": "2"}. That step runs again. Returns the line to say word for word.',
    inputSchema: { type: 'object', properties: { which: { type: 'string' } }, required: ['which'] },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'run',
    description: 'BMUZ engine (Develop\'s builder): run one of a fixed list in the project folder, and see its output: {"what": "test"} (the project\'s tests; add "file": "tests/x.test.mjs" for one file), {"what": "check"} (npm run check:fast), {"what": "install"} (npm install), {"what": "screenshot", "url": "http://localhost:5173/", "out": ".planning/screens/F01-main-phone.png", "size": "phone" | "desktop"} (when the project has Playwright). Nothing else runs: no git, no other commands.',
    inputSchema: { type: 'object', properties: { what: { type: 'string', enum: E.RUN_WHAT }, file: { type: 'string' }, url: { type: 'string' }, out: { type: 'string' }, size: { type: 'string' } }, required: ['what'] },
    isDeferred: false,
  })
  await $.command.register({ name: 'bmuz-go', description: 'BMUZ: start or resume the pipeline' })
  await $.command.register({ name: 'bmuz-approve', description: 'BMUZ: answer the open gate', argumentHint: '<option>' })
  await $.command.register({ name: 'bmuz-status', description: 'BMUZ: where are we' })
  await $.command.register({ name: 'bmuz-doctor', description: 'BMUZ: check the state against the journal and say what went wrong' })
  await $.command.register({ name: 'bmuz-undo', description: 'BMUZ: the undo list, or go back to before a step', argumentHint: '[step]' })
  await $.command.register({ name: 'bmuz-retry', description: 'BMUZ: give a BLOCKED step 2 more tries' })
  await $.command.register({ name: 'bmuz-stage', description: 'BMUZ: move to another stage (the current one\'s record is kept)', argumentHint: '<stage> [step]' })
}

// The doctor, from /bmuz-doctor or "bmuz doctor": a broken start is tried again first.
async function doctorCommand($: any) {
  if (ctx.broken && !(await startEngine($))) return `BMUZ engine: ${ctx.broken}`
  return doctorNow($)
}

async function runDoctor($: any, c: any) {
  const stateText = await readText($, `${c.dir}/.bmuz/state.json`)
  const lines = ((await readText($, `${c.dir}/.bmuz/journal.jsonl`)) ?? '').split('\n')
  return E.doctor(c.pipeline, stateText, lines, c.lock, c.sessionId, await $.clock.now())
}

async function craftOf($: any, step: any) {
  if (!step.craft) return ''
  return (await readText($, `${ctx.root}/${step.craft}`)) ?? ''
}

// Saves the step's `writes` files as they are before its first try. Retries and resumes keep it,
// so a rollback or an undo always goes back to before the step began.
async function checkpoint($: any, step: any) {
  // (a "writes" path may carry a slug from an earlier result: .planning/research/discover-{slug}.md)
  const files = E.writesOf(step, vars())
  // F242 review fix 8: a step that puts items in the record (it writes the GDD, or reconciles chapters) saves the record
  // check's list too, so an undo, a go-back or a rollback puts it back with the GDD (".bmuz/…" is never a project path:
  // the loop below and rollback's path check pass it by; rollback puts it back itself)
  const withRecord = files.includes(GDD_FILE) || (Array.isArray(step.reconciles) && step.reconciles.length > 0)
  if (!files.length && !withRecord) return
  const saved: Record<string, any> = {}
  if (withRecord) saved[RECORD_JSON] = await readText($, `${ctx.dir}/${RECORD_JSON}`)
  for (const f of files) {
    if (!E.isPattern(f)) { saved[f] = await readText($, `${ctx.dir}/${f}`); continue }
    // (a pattern, content/data/*.json: the files it matches now are saved, and the list, so an undo can delete new ones)
    const found = await matching($, f)
    saved[f] = { pattern: found }
    for (const g of found) saved[g] = await readText($, `${ctx.dir}/${g}`)
  }
  await $.fs.write(`${ctx.dir}/.bmuz/checkpoint-${step.id}.json`, JSON.stringify(saved))
  await journal($, { ev: 'checkpoint', step: step.id, files: Object.keys(saved) })
}

// The project files a "writes" pattern matches (scripts/ls.mjs), each re-checked: inside the project, matching it.
async function matching($: any, pattern: string) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/ls.mjs`, ctx.dir, pattern], { timeoutMs: 10000 })
    const list = JSON.parse(String(ran?.stdout ?? '[]'))
    return Array.isArray(list) ? list.filter((g: any) => typeof g === 'string' && E.isSafePath(g) && E.matchesPattern(pattern, g)) : []
  } catch (err) {
    return []
  }
}

// ---- Own edits (F216 review fixes 5–6): .bmuz/own.json, { steps: { <step>: { <file>: entry } } } (engine.js ownEntry) ----
async function readOwn($: any) {
  let j: any = null
  try { j = JSON.parse(await watchedBase($, 'own.json')) } catch (err) { j = null }
  return j && typeof j === 'object' && j.steps && typeof j.steps === 'object' ? j : { steps: {} }
}
async function recordOwn($: any, stepId: string, file: string, before: string | null, after: string | null) {
  if (before === after) return
  const own = await readOwn($)
  const mine = own.steps[stepId] || {}
  mine[file] = E.ownEntry(mine[file] || null, before, after)
  own.steps[stepId] = mine
  await writeOwn($, own)
}
async function writeOwn($: any, own: any) {
  await $.fs.write(`${ctx.dir}/.bmuz/own.json`, JSON.stringify(own, null, 2))
  if (flowWatch) flowWatch.files['own.json'] = JSON.stringify(own, null, 2)
}
// The flow's watch starts at its launch: the engine's own files as they are, and every file in .bmuz/develop/.
async function startWatch($: any, step: any) {
  await journalQueue
  const files: Record<string, string> = {}
  for (const name of ['journal.jsonl', 'state.json', 'own.json']) files[name] = (await readText($, `${ctx.dir}/.bmuz/${name}`)) ?? ''
  flowWatch = { step: step.id, files, develop: await developFiles($), tampered: new Set() }
}
async function developFiles($: any) {
  const out: Record<string, string> = {}
  let names: string[] = []
  try { names = JSON.parse(String((await $.process.run(['node', `${ctx.root}/scripts/ls.mjs`, ctx.dir, '.bmuz/develop/*'], { timeoutMs: 10000 }))?.stdout ?? '[]')) } catch (err) { names = [] }
  for (const n of Array.isArray(names) ? names : []) if (/^\.bmuz\/develop\/[\w.-]+$/.test(String(n))) out[n] = (await readText($, `${ctx.dir}/${n}`)) ?? ''
  return out
}
// When the helpers finish: anything else that changed the engine's own files is put back. Returns the files, or [].
async function endWatch($: any) {
  const w = flowWatch
  if (!w) return []
  await journalQueue
  for (const [name, text] of Object.entries(w.files)) {
    const disk = (await readText($, `${ctx.dir}/.bmuz/${name}`)) ?? ''
    if (disk !== text) { w.tampered.add(name); await $.fs.write(`${ctx.dir}/.bmuz/${name}`, text) }
  }
  const now = await developFiles($)
  for (const [f, text] of Object.entries(w.develop)) if (now[f] !== text) { w.tampered.add(f); await $.fs.write(`${ctx.dir}/${f}`, text) }
  for (const f of Object.keys(now)) if (!(f in w.develop)) { w.tampered.add(f); await $.process.run(['node', `${ctx.root}/scripts/rm.mjs`, `${ctx.dir}/${f}`]) }
  flowWatch = null
  return [...w.tampered]
}

async function rollback($: any, step: any) {
  const text = await readText($, `${ctx.dir}/.bmuz/checkpoint-${step.id}.json`)
  if (text === null) return []
  let saved: any
  try { saved = JSON.parse(text) } catch (err) { return [] }
  const undone: string[] = []
  // (F242 review fix 8: the record check's list, as it was before the step)
  if (saved && typeof saved === 'object' && RECORD_JSON in saved) {
    const was = saved[RECORD_JSON]
    if (was === null) { if (await $.fs.exists(`${ctx.dir}/${RECORD_JSON}`)) await $.process.run(['node', `${ctx.root}/scripts/rm.mjs`, `${ctx.dir}/${RECORD_JSON}`]) }
    else await $.fs.write(`${ctx.dir}/${RECORD_JSON}`, String(was))
    undone.push(RECORD_JSON)
  }
  // (F216 review fix 5: a talk or flow step changes files through its own Write / Edit calls, and those are recorded:
  // only they are put back — a file it never touched, or a value the creative changed meanwhile, like a Dev Kit save,
  // stays theirs. A step that may run Bash (Setup) can change files unseen, so it is put back the old way, whole.)
  const ownOnly = (step.kind === 'talk' || step.kind === 'flow') && !(step.tools || []).includes('Bash') && !(step.agentTools || []).includes('Bash')
  const own = ownOnly ? ((await readOwn($)).steps?.[step.id] || {}) : null
  for (const [f, body] of Object.entries(saved)) {
    // The checkpoint file can be hand-edited: re-check each path right before writing or deleting.
    if (!E.isSafePath(f)) continue
    if (own && !(body && typeof body === 'object')) {
      const r = E.ownRollback(own[f] || null, body === null ? null : String(body), await readText($, `${ctx.dir}/${f}`))
      if (r.keep) { if (own[f]) await journal($, { ev: 'rollback.kept', step: step.id, file: f, why: 'changed by someone else since this step wrote it' }); continue }
      if (r.remove) await $.process.run(['node', `${ctx.root}/scripts/rm.mjs`, `${ctx.dir}/${f}`])
      else await $.fs.write(`${ctx.dir}/${f}`, String(r.text))
      undone.push(f)
      continue
    }
    if (body && typeof body === 'object') {
      // a pattern: a file it matches now that wasn't there before the step was made by the step, so it goes
      const had = Array.isArray(body.pattern) ? body.pattern : []
      for (const g of await matching($, f)) {
        if (had.includes(g)) continue
        // (review fix 5: only a file the step's own calls made, unchanged since)
        if (own && !E.ownRollback(own[g] || null, null, await readText($, `${ctx.dir}/${g}`)).remove) continue
        await $.process.run(['node', `${ctx.root}/scripts/rm.mjs`, `${ctx.dir}/${g}`])
        undone.push(g)
      }
      continue
    }
    if (body === null) await $.process.run(['node', `${ctx.root}/scripts/rm.mjs`, `${ctx.dir}/${f}`])
    else await $.fs.write(`${ctx.dir}/${f}`, String(body))
    undone.push(f)
  }
  return undone
}

// The holes a step's done-check fills from: the results so far, and (F215) a talk step's own result.
function checkVars(step: any, result: any) {
  return step.kind === 'talk' && result && typeof result === 'object' ? E.checkVarsOf(vars(), result) : vars()
}

async function look($: any, step: any, result: any) {
  const files: Record<string, string | null> = {}
  for (const f of E.checkFiles(step, checkVars(step, result))) files[f] = await readText($, `${ctx.dir}/${f}`)
  // A "script-ok" check runs its command in the project folder (the research flow's source check
  // fetches every link: a few seconds, up to a couple of minutes for a long list).
  const argv = E.checkRun(step, checkVars(step, result))
  let ran = null
  if (argv) {
    // (F216 review fix 10: three test runs' worth of time, from bmuz.json "testTimeoutMs" or 10 minutes each; a check
    // stopped at its limit says so plainly and is neither a pass nor a fail)
    // (Claude Code runs a mod's command for 10 minutes at most: "init.timeoutMs is a whole number of ms, 1 to 600000")
    const limit = Math.min(E.HOST_RUN_MAX_MS, 3 * E.testTimeoutOf(ctx.cfg))
    try {
      ran = await $.process.run(argv, { cwd: ctx.dir, timeoutMs: limit })
    } catch (err) {
      ran = { exitCode: -1, stdout: `the check could not run: ${String(err).slice(0, 200)}` }
    }
    const late = E.checkTimedOutWhy(ran, limit)
    if (late) ran = { ...ran, exitCode: -1, stdout: late }
    await journal($, { ev: 'check.ran', step: step.id, exitCode: ran.exitCode, stdout: String(ran.stdout ?? '').trim().slice(0, 600) })
  }
  return { result, files, ran }
}

// A step's done-check passed or failed: finish, retry or block. Returns 'next' | 'retry' | 'stop'.
async function settle($: any, step: any, verdict: any, result: any) {
  // F242: what the step put in the record waits for the record check (a gating step refuses on its own error: a queue
  // that couldn't be written is a failed try, never a pass with nothing checked)
  if (verdict.ok) {
    const queued = await queueRecord($, step)
    if (queued) verdict = { ok: false, why: queued }
  }
  if (verdict.ok) {
    const ms = typeof ctx.state.startedAt === 'number' ? (await $.clock.now()) - ctx.state.startedAt : null
    ctx.state = E.finish(ctx.state, step, result)
    await journal($, { ev: 'step.done', step: step.id, kind: step.kind, result: result ?? null, ms })
    await save($)
    return 'next'
  }
  const out = E.onFail(ctx.state, step, verdict.why)
  ctx.state = out.state
  if (out.action === 'retry') {
    await journal($, { ev: 'retry', step: step.id, attempt: out.attempt, why: verdict.why })
    await save($)
    return 'retry'
  }
  const undone = await rollback($, step)
  await journal($, { ev: 'blocked', step: step.id, why: verdict.why, rolledBack: undone })
  await save($)
  $.ui.toast(`BMUZ: step ${step.id} is BLOCKED${E.retriesOf(step) ? ` after ${E.retriesOf(step)} retries` : ``}: ${verdict.why}`)
  // F216: an auto run never stalls on a block in a feature run: the feature is marked BLOCKED and the loop goes on to
  // the next one (advance ends the side trip); the creative decides about it later.
  if (ctx.auto && ctx.side && ctx.side.feature !== undefined) pending = 'advance'
  return 'stop'
}

// ---- F242: the record check (plugin/scripts/record.mjs keeps the items in .bmuz/record.json) ----
// A step that writes the GDD (its "writes" has it: the checkpoint is the GDD before it) or reads material for chapters
// ("reconciles") puts their items on the pending list. Returns null when done, else why it couldn't.
const GDD_FILE = '.planning/GDD.md'
const RECORD_JSON = '.bmuz/record.json'
// The record script's answer (one JSON line), or { ok: false, say } when it couldn't run.
async function runRecord($: any, cmd: string, arg: any) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/record.mjs`, cmd, JSON.stringify(arg)], { cwd: ctx.dir, timeoutMs: 60000 })
    const out = JSON.parse(String(ran?.stdout ?? '').trim().split('\n').pop() || 'null')
    return out && typeof out === 'object' ? out : { ok: false, say: 'no answer from record.mjs' }
  } catch (err) {
    return { ok: false, say: String(err).slice(0, 200) }
  }
}
async function queueRecord($: any, step: any) {
  const writes = E.writesOf(step, vars()).includes(GDD_FILE)
  const chapters = Array.isArray(step.reconciles) ? step.reconciles : []
  if (!writes && !chapters.length) return null
  const arg = { ...(writes ? { checkpoint: `.bmuz/checkpoint-${step.id}.json` } : {}), chapters, source: step.title || step.description || step.id, step: step.id }
  const out: any = await runRecord($, 'queue', arg)
  if (!out.ok) {
    await journal($, { ev: 'record.queue', step: step.id, ok: false, why: out?.say ?? null })
    return `the record check couldn't list what this step changed (${String(out?.say ?? 'no answer from record.mjs').slice(0, 200)})`
  }
  await journal($, { ev: 'record.queue', step: step.id, ok: true, chapters, added: (out.added || []).map((i: any) => i.id) })
  return null
}
// The items waiting. (review fix 12) A list that is there but can't be read is never "nothing waits": { broken }.
async function recordRead($: any) {
  const text = await readText($, `${ctx.dir}/${RECORD_JSON}`)
  if (text === null) return { items: [] as any[], broken: null as string | null }
  try {
    const j = JSON.parse(text)
    if (!j || typeof j !== 'object' || (j.pending !== undefined && !Array.isArray(j.pending))) throw new Error('not the record check\'s list')
    return { items: Array.isArray(j.pending) ? j.pending : [], broken: null }
  } catch (err) {
    return { items: [] as any[], broken: `the record check's list ${RECORD_JSON} can't be read (${String(err).slice(0, 120)}), so BMUZ can't tell what waits for a ruling and holds here` }
  }
}
async function recordPending($: any) {
  return (await recordRead($)).items
}
// Between steps: anything waiting gets its rulings in a turn of its own before the next step starts. Returns true when
// it asked (or stopped). An interactive run stops after RECORD_ASKS asks with items still waiting ("bmuz go" asks again);
// an auto run never halts here (review fix 5): what still waits is taken off as "unruled" (the GDD as it was, nothing
// counted true or answered), noted for the creative with its ids, and the run carries on.
async function recordTurn($: any) {
  const { items, broken } = await recordRead($)
  if (broken) {
    await journal($, { ev: 'record.broken', why: broken })
    $.ui.toast(`BMUZ: ${broken}`)
    await $.prompt.submit({ text: `BMUZ engine: ${broken}. Tell the creative in one plain line that the file needs mending (or "bmuz doctor"), then end your turn.` })
    return true
  }
  if (!items.length) {
    if (ctx.state.recordAsk) { ctx.state = { ...ctx.state, recordAsk: 0 }; await save($) }
    return false
  }
  const n = ctx.state.recordAsk || 0
  if (n >= E.RECORD_ASKS && ctx.auto) {
    const out: any = await runRecord($, 'unruled', { step: ctx.state.finished[ctx.state.finished.length - 1] ?? '' })
    if (out.ok) {
      const left = Array.isArray(out.unruled) ? out.unruled : items
      ctx.state = { ...ctx.state, recordAsk: 0 }
      await addQuestions($, 'record-check', [{ question: E.unruledQuestion(left) }])
      await journal($, { ev: 'record.unruled', items: left.map((i: any) => i.id), asked: n })
      await save($)
      return false
    }
    await journal($, { ev: 'record.unruled', ok: false, why: out.say ?? null })
  }
  if (n >= E.RECORD_ASKS) {
    ctx.state = { ...ctx.state, recordAsk: 0 }
    await journal($, { ev: 'record.stuck', items: items.map((i: any) => i.id), asked: n })
    await save($)
    $.ui.toast(`BMUZ: the record check still waits for ${items.length} ruling${items.length === 1 ? '' : 's'}; say "bmuz go" to be asked again`)
    await $.prompt.submit({ text: `BMUZ engine: the record check still waits for ${items.length} ruling${items.length === 1 ? '' : 's'} after ${n} asks, so BMUZ has stopped here. Tell the creative in one plain line that BMUZ is waiting on its own record check and "bmuz go" carries on, then end your turn.` })
    return true
  }
  ctx.state = { ...ctx.state, recordAsk: n + 1 }
  await journal($, { ev: 'record.ask', items: items.map((i: any) => i.id), n: n + 1 })
  await save($)
  await $.prompt.submit({ text: E.recordPrompt(items, ctx.auto, n, E.recordLook(ctx.pipeline, items, vars())) })
  return true
}
// (review fix 4) The creative's answers to the record check's conflicts, recorded by the prompt hook in
// .bmuz/record-answers.json and applied here, at a turn's end (the GDD is never written inside the prompt hook). One that
// fails stays queued and is tried again at the next turn's end; the failure is journaled and told to Claude with the
// next message (recordNote).
const RECORD_ANSWERS = '.bmuz/record-answers.json'
let recordNote: string | null = null
const recordNoted = new Set<string>()
async function applyRecordAnswers($: any) {
  const text = await readText($, `${ctx.dir}/${RECORD_ANSWERS}`)
  if (text === null) return
  let list: any[] = []
  try { list = JSON.parse(text) } catch (err) { list = [] }
  if (!Array.isArray(list) || !list.length) return
  const left: any[] = []
  for (const a of list) {
    const out: any = await runRecord($, 'answer', { key: a.key, answer: a.answer })
    await journal($, { ev: 'record.answer', key: a.key, ok: !!out.ok, said: String(out.say ?? (out.ok ? 'applied' : '')).slice(0, 200) })
    if (out.ok) continue
    left.push(a)
    const why = `the creative's answer to question ${a.n ?? ''} (${a.key}) couldn't be written into the GDD yet: ${String(out.say ?? 'no answer from record.mjs').slice(0, 200)}. BMUZ tries again at the end of each turn; nothing to do unless it keeps failing.`
    if (!recordNoted.has(why)) { recordNoted.add(why); recordNote = `BMUZ engine: ${why}` }
  }
  await $.fs.write(`${ctx.dir}/${RECORD_ANSWERS}`, JSON.stringify(left, null, 2))
}
// The rulings (mcp__bmuz__record), any time: between steps when asked, or in a talk step whose step_done was held.
async function recordTool($: any, e: any) {
  const rulings = Array.isArray(e.rulings) ? e.rulings : []
  if (!rulings.length) return { deny: `BMUZ engine: give "rulings": one for each id waiting. Waiting:\n${E.recordLines(await recordPending($))}` }
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  let out: any = null
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/record.mjs`, 'rule', JSON.stringify({ rulings, step: step ? step.id : '', stage: E.stageOf(ctx.pipeline.id)?.name ?? ctx.pipeline.id })], { cwd: ctx.dir, timeoutMs: 60000 })
    out = JSON.parse(String(ran?.stdout ?? '').trim().split('\n').pop() || 'null')
  } catch (err) {
    return { deny: `BMUZ engine: the rulings weren't written: ${String(err).slice(0, 200)}` }
  }
  const left = Array.isArray(out?.left) ? out.left : await recordPending($)
  if (!out || !out.ok) {
    const problems = Array.isArray(out?.problems) && out.problems.length ? out.problems.join('; ') : String(out?.say ?? 'no answer from record.mjs')
    return { deny: `BMUZ engine: those rulings can't be used: ${problems}. Nothing was ruled. Still waiting:\n${E.recordLines(left)}` }
  }
  stepInTurn = true
  const conflicts = Array.isArray(out.conflicts) ? out.conflicts : []
  await journal($, { ev: 'record.ruled', step: step ? step.id : null, rulings, conflicts: conflicts.map((c: any) => c.key), left: left.map((i: any) => i.id) })
  // (F242 task 3: a conflict reaches the creative as a numbered question, both sides quoted: written now, word for word,
  // and on every card until answered; their "3 …" answer closes the GDD's Open Question through record.mjs answer)
  let say = ''
  if (conflicts.length) {
    const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
    const qs = E.conflictQuestions(conflicts)
    const list = E.addCardQuestions(await readList($, 'questions.json'), qs, day)
    await saveQuestions($, list)
    const shown = list.filter((x: any) => qs.some((q: any) => q.key === x.key) && x.status === 'open')
    say = E.conflictsBlock(shown)
    await journal($, { ev: 'line', step: ctx.state.current ?? null, line: 'record.conflict', kind: 'say', text: say })
    const sid = ctx.state.current || ''
    if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
    turnSaid.lines.push({ id: 'record.conflict', text: say, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
  }
  const talkOpen = !!step && step.kind === 'talk' && ctx.state.status === 'working'
  let then: string
  if (left.length) then = `Still waiting for a ruling:\n${E.recordLines(left)}\nRule ${left.length === 1 ? 'it' : 'each'} with ${E.RECORD_TOOL}.`
  else if (talkOpen) then = `The record check is done. ${carryOnWords('the record check')}`
  else {
    ctx.state = { ...ctx.state, recordAsk: 0 }
    await save($)
    // (F246: a script step waiting on its retry for these rulings runs again too)
    if (!ctx.state.current || (step && step.kind === 'script')) pending = 'advance'
    then = 'The record check is done. Write one short line saying what changed, then end your turn: the engine carries on by itself.'
  }
  return { result: JSON.stringify(say ? { say, then: `Write exactly the "say" text now, as text in your reply. ${then}` } : { ruled: out.ruled ?? rulings.length, then }) }
}

// Moves the project on to stage `to` (at step `at`, with `given` from the intake) inside this session: the
// finished stage's record is archived and the engine carries on in the new pipeline. Returns null when done,
// else the plain-words reason it didn't move.
async function switchStage($: any, to: string, at: string | null, given: any) {
  // (F215 review fix 7: a fix run holds the stage's record in .bmuz/parked/; moving on now would leave it there)
  if (ctx.side) return ctx.side.feature !== undefined ? `finish building ${ctx.side.feature} first, or say "bmuz park" to set it aside` : 'finish or stop the bug fix first (bmuz bug stop)'
  if (!E.NAME_RE.test(String(to))) return E.notOnEngineLine(String(to))
  if (!ctx.mismatch && ctx.state.status === 'working') return `step "${ctx.state.current}" is still running; move on once it has finished or is BLOCKED`
  if (!(await $.fs.exists(`${ctx.root}/pipelines/${to}.json`))) return E.notOnEngineLine(to)
  const from = ctx.mismatch ? ctx.mismatch.from : ctx.pipeline.id
  try {
    const { pipeline, problems } = await loadPipeline($, ctx.root, to)
    if (problems.length) return `pipeline ${to} has problems: ${problems.join('; ')}`
    if (at && !E.stepById(pipeline, at)) return `"${at}" isn't a step of ${to} (its steps: ${pipeline.steps.map((s: any) => s.id).join(', ')})`
    await finishSwitch($, ctx.dir, ctx.root, await planSwitch($, ctx.dir, ctx.root, from, to, at, given), ctx.sessionId)
  } catch (err) {
    return `the move to ${to} failed (${String(err).slice(0, 160)}); run /bmuz-doctor`
  }
  // The new stage, loaded the same way as at a session start.
  flowAskedHere = ''
  hiddenNotes = null
  // (a session found to be unattended stays unattended in the new stage)
  const wasAuto = ctx.auto
  const ok = await startEngine($)
  if (ctx) ctx.auto = ctx.auto || wasAuto
  if (!ok) return ctx ? ctx.broken : 'bmuz.json went missing'
  await save($)
  return null
}

// The current pipeline in words: a stage's name ("Discover"), else "the <id> pipeline" (the start).
function stageWords() {
  const s = E.stageOf(ctx.pipeline.id)
  return s ? s.name : ctx.pipeline.id === 'start' ? 'The start' : `the ${ctx.pipeline.id} pipeline`
}

// The carried material of a "next" (its "carry" file's "given"), or {} when there is none.
async function carried($: any, nx: any) {
  if (!nx || !nx.carry || !E.isSafePath(nx.carry)) return {}
  const j = await readJson($, `${ctx.dir}/${nx.carry}`)
  return j && j.given && typeof j.given === 'object' && !Array.isArray(j.given) ? j.given : {}
}

// A pipeline finished: offer its next stage (F225). go = the creative already said to move on ("bmuz go" on a
// finished stage). Returns true when the project moved on (the caller carries on in the new stage), false when
// it stays (not now, an auto run, a stage not on the engine yet: each said plainly).
async function offerNext($: any, go: boolean) {
  const nx = E.nextOf(ctx.pipeline, ctx.state.results)
  if (!nx) return false
  const stage = E.stageOf(nx.pipeline)
  // (a pipeline that isn't a stage — Discover since F228 — still reads as a name: "Discover is done. On to Define?")
  const from = E.stageOf(ctx.pipeline.id)?.name ?? ctx.pipeline.id.charAt(0).toUpperCase() + ctx.pipeline.id.slice(1)
  const to = stage?.name ?? nx.pipeline
  if (!(await $.fs.exists(`${ctx.root}/pipelines/${nx.pipeline}.json`)) || !stage) {
    await journal($, { ev: 'stage.not-on-engine', to: nx.pipeline })
    await $.prompt.submit({ text: `BMUZ engine: ${stageWords()} is done. ${E.notOnEngineLine(nx.pipeline)}. Tell the creative that in one or two plain lines, then end your turn.` })
    return false
  }
  // F232 (headless run 2026-11-11: an auto run picked "On to Define" at Ideate's "Ready for Define?" by itself): a
  // stage the creative picks at a step ("next": "{onward}") is their call — an auto run moves on only with their
  // answer for that step (a test run's stand-in); otherwise it asks the engine's way, which notes the question.
  const hole = typeof ctx.pipeline.next?.pipeline === 'string' ? (ctx.pipeline.next.pipeline.match(/^\{(\w+)\}$/) || [])[1] : null
  const chooser = hole ? ctx.pipeline.steps.find((s: any) => s.kind === 'talk' && (s.results || []).includes(hole)) : null
  const pickedForThem = ctx.auto && !go && !nx.ask && chooser && !(ctx.cfg.testAnswers && ctx.cfg.testAnswers[chooser.id] !== undefined)
  if ((nx.ask || pickedForThem) && !go) {
    const question = `${from} is done. On to ${to}?`
    const yes = `On to ${to}`
    if (ctx.auto) {
      await journal($, { ev: 'stage.offer', to: nx.pipeline, answer: null })
      await addQuestions($, ctx.pipeline.id, [{ question: `${question} (say "bmuz go" to move on)` }])
      return false
    }
    // F247: asked in BMUZ's own card; "On to …" picked there is the creative's "bmuz go" (offerCard)
    if (E.cardHeld(ctx.state) && E.cardHeld(ctx.state).kind === 'offer') return false
    const box = { id: 'stage.offer', kind: 'box', box: { question, header: 'Next stage', multiSelect: false, pickOnly: true, options: [{ label: `Not yet: stay in ${from}`, description: '' }, { label: yes, description: '' }] } }
    await openCard($, { ...E.cardFrom([box], { step: null, kind: 'offer' }), to: nx.pipeline })
    return false
  }
  const why = await switchStage($, nx.pipeline, nx.at, await carried($, nx))
  if (why) {
    await journal($, { ev: 'stage.refused', to: nx.pipeline, why })
    await $.prompt.submit({ text: `BMUZ engine: couldn't move on to ${to}: ${why}. Tell the creative in one plain line, then end your turn.` })
    return false
  }
  return true
}

// ---- F234 — Steps ask only what's still open ----
// What the engine reads before a step: the evidence file and the GDD (both in the project; a missing one is empty).
async function evidence($: any) {
  let fields: any = {}
  try { fields = JSON.parse((await readText($, `${ctx.dir}/${E.FIELDS_FILE}`)) || '{}') } catch (err) { fields = {} }
  const gdd = (await readText($, `${ctx.dir}/.planning/GDD.md`)) || ''
  return { fields, gdd }
}

// The plan for a talk step that names what it collects (null when it names nothing).
async function planFor($: any, step: any, only: string[] | null = null) {
  if (!step.collects) return null
  const { fields, gdd } = await evidence($)
  return E.askPlan(step, fields, gdd, { forced: (ctx.state.forced || []).includes(step.id), only })
}

// Rule 3: the fields of a step a path turns off that a later stage needs and nothing else asks (the later stages'
// own "collects" count: the stages after this one, as far as their pipelines are on the engine).
async function stillNeeded($: any, step: any) {
  const { fields, gdd } = await evidence($)
  const i = E.STAGES.findIndex(s => s.id === ctx.pipeline.id)
  const later: string[] = []
  for (const st of i >= 0 ? E.STAGES.slice(i + 1) : []) {
    try {
      const lp = JSON.parse(String(await $.fs.read(`${ctx.root}/pipelines/${st.id}.json`)))
      if (lp && Array.isArray(lp.steps)) for (const s of lp.steps) for (const c of s.collects || []) later.push(c.field)
    } catch (err) { /* a stage not on the engine collects nothing */ }
  }
  return E.neededMissing(ctx.pipeline, ctx.state, step, fields, gdd, vars(), later)
}

// F235 task 5: the step's opening, shown by the engine (see startTalk). Returns its words, or '' when Claude says it.
async function showOpening($: any, step: any) {
  if (!step.opening || !step.lines || ctx.state.opened === step.id) return ''
  const rendered = step.opening.map((id: string) => E.renderLine(ctx.script, id, {}))
  if (rendered.some((r: any) => r.error || r.kind !== 'say')) return ''
  const had = ctx.state.said && ctx.state.said.step === step.id && Array.isArray(ctx.state.said.lines) ? ctx.state.said.lines : []
  ctx.state = { ...ctx.state, opened: step.id, shownOpening: step.id, said: { step: step.id, lines: [...new Set([...had, ...step.opening])] } }
  for (const r of rendered) await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'say', text: r.text, shown: true })
  await save($)
  return rendered.map((r: any) => r.text).join('\n\n')
}

async function startTalk($: any, step: any, why: string) {
  const craft = await craftOf($, step)
  // A hand-off step is told what is already decided, so it doesn't ask it again.
  const decided = step.handoff ? await readList($, 'decisions.json') : []
  const recap = Object.fromEntries((step.recap || []).map((k: string) => [k, ctx.state.results[k]]))
  const answers = ctx.cfg.testAnswers ? ctx.cfg.testAnswers[step.id] : undefined
  // A stage's first talk step opens with the stage's short intro, once per run (F225).
  const intro = E.introFor(ctx.pipeline, ctx.state)
  if (intro) {
    ctx.state = { ...ctx.state, introShown: true }
    await journal($, { ev: 'intro', step: step.id, stage: ctx.pipeline.id })
    await save($)
  }
  const given = E.givenFor(step, ctx.state.given)
  const back = ctx.state.back && ctx.state.back.step === step.id ? ctx.state.back : null
  talkStartedHere = `${step.id}#${ctx.state.retries[step.id] || 0}`
  // F235 task 5 (finding 3): a step's heading line ("**Platform & Play** …") is shown by the engine itself, in its own
  // message, like a stage's intro: Claude kept leaving it out (define.welcome.rules, define.platform), and the engine
  // had to send it back each time. Only an opening of plain "say" lines with nothing to fill; a free or box opening,
  // or one with slots, is still Claude's to say.
  const opening = await showOpening($, step)
  hiddenNotes = E.talkPrompt(step, craft, why, ctx.auto, decided, { recap, wrap: wrapWords(step), answers, intro: !!intro, given, script: ctx.script, opened: ctx.state.opened === step.id, back })
  if (opening) hiddenNotes += `\nThe engine already showed the creative this step's opening (${step.opening.join(', ')}) with its message, word for word: don't write it again; go straight on with the step.`
  // (F229: the research the creative asked for during this step, with their answer to "Does it change anything?")
  // (review fix 4: read once per step run — marked used, old used notes trimmed)
  const researched = E.useNotes(research.notes, step.id, ctx.pipeline.id)
  if (researched.text) {
    hiddenNotes += `\n${researched.text}`
    research.notes = researched.notes
    await saveResearch($)
  }
  // (F216: in Develop a new idea is noted, never built now)
  if (['develop', 'feature'].includes(ctx.pipeline.id)) hiddenNotes += `\n${E.IDEA_RULE}`
  // F234: what the design document already holds for this step's questions (the plan made when it started), "already
  // decided" for any step with script lines, and, once the stage's end listed what wasn't asked, how to reopen one
  const rec = ctx.state.asked && ctx.state.asked[step.id]
  const plan = step.collects ? await planFor($, step, rec && rec.only ? rec.only : null) : null
  if (plan) hiddenNotes += `\n${E.planNote(step, plan)}`
  if (step.lines) hiddenNotes += `\n${E.DECIDED_RULE}\n${E.PASSING_RULE}`
  // (F242: a step that reads material for chapters is told their items wait for its ruling when it ends)
  if (step.reconciles) hiddenNotes += `\n${E.reconcileNote(step)}`
  if (step.lines && answers !== undefined && E.soundsDecided(JSON.stringify(answers))) hiddenNotes += `\n${E.decidedNote()}`
  const skipped = E.skipItems(ctx.pipeline, ctx.state)
  if (skipped.length && ctx.pipeline.steps.some((s: any) => s.stageEnd && ctx.state.finished.includes(s.id))) hiddenNotes += `\n${E.reopenRule(skipped)}`
  // A resume (a new window, "bmuz go") while a free question is open: Claude says the same question again.
  const open = E.askOpen(ctx.state)
  if (open) hiddenNotes += `\n${E.askResumeLine(open)}`
  await $.prompt.submit({ text: E.talkHeadline(step, [intro, opening].filter(Boolean).join('\n\n') || null, E.stepPlace(ctx.pipeline, step)) })
  // The prompt hook takes the notes as it attaches them. Still here = they never went out: say so in the journal
  // rather than let Claude guess the step from its headline.
  if (hiddenNotes !== null) {
    hiddenNotes = null
    await journal($, { ev: 'deviation', step: step.id, why: 'the step\'s instructions were not attached to its message (the prompt hook did not run)' })
    $.ui.toast(`BMUZ: step ${step.id} started without its instructions; type "bmuz retry" if Claude seems lost`)
  }
}

// The wrap-up question's words: what comes next if they keep going, and where wrapping up goes.
function wrapWords(step: any) {
  if (!step.wrapTo) return null
  const steps = ctx.pipeline.steps
  const next = steps[steps.indexOf(step) + 1]
  const to = E.stepById(ctx.pipeline, step.wrapTo)
  const say = (s: any) => (s ? s.description || s.id : 'the end')
  return { next: say(next), to: say(to) }
}

// The creative wrapped up after `step`: the steps up to its wrapTo are skipped (an "always" step still
// runs), journaled, and the run goes on from there.
async function wrapUp($: any, step: any) {
  const skipped = E.wrapSkips(ctx.pipeline, ctx.state, step)
  const empties = E.wrapEmpties(ctx.pipeline, ctx.state, skipped)
  ctx.state = E.applyWrap(ctx.state, skipped, empties)
  await journal($, { ev: 'wrap', step: step.id, to: step.wrapTo, skipped, empties })
  await save($)
}

// The creative's answers by number ("1 yes"): recorded in the decisions list and marked answered.
// Returns the engine's note for the message, or null when the message answers nothing.
async function recordAnswerLines($: any, text: string) {
  let questions: any[]
  let decisions: any[]
  // A hand-damaged list is not an engine fault: say so plainly and let the message through, rather than
  // holding back every message (the doctor can't mend these files).
  try {
    questions = await readList($, 'questions.json')
    decisions = await readList($, 'decisions.json')
  } catch (err) {
    return /^\s*\d/m.test(text) ? `BMUZ engine: .bmuz/questions.json or decisions.json is damaged (${String(err).slice(0, 80)}), so no answers were recorded. Tell the creative in one line.` : null
  }
  const answers = E.matchAnswers(text, questions)
  if (!answers.length) return null
  const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const out = E.recordAnswers(questions, decisions, answers, day)
  await $.fs.write(`${ctx.dir}/.bmuz/decisions.json`, JSON.stringify(out.decisions, null, 2))
  await $.fs.write(`${ctx.dir}/.bmuz/decisions.md`, E.decisionsMd(out.decisions))
  await saveQuestions($, out.list)
  await journal($, { ev: 'answers', answered: answers.map((a: any) => ({ n: a.n, key: a.key, answer: a.answer })) })
  // (F242 task 3, review fix 4: a conflict the record check found, answered: only recorded here; it is applied to the GDD
  // at the turn's end, by applyRecordAnswers, and kept until it is)
  const conflicts = answers.filter((x: any) => E.CONFLICT_KEY_RE.test(String(x.key)))
  if (conflicts.length) {
    let queued: any[] = []
    try { queued = JSON.parse((await readText($, `${ctx.dir}/${RECORD_ANSWERS}`)) ?? '[]') } catch (err) { queued = [] }
    if (!Array.isArray(queued)) queued = []
    queued.push(...conflicts.map((a: any) => ({ n: a.n, key: a.key, answer: a.answer, at: day })))
    await $.fs.write(`${ctx.dir}/${RECORD_ANSWERS}`, JSON.stringify(queued, null, 2))
    await journal($, { ev: 'record.answer.queued', keys: conflicts.map((a: any) => a.key) })
  }
  return E.answersNote(answers)
}

async function startFlow($: any, step: any) {
  // (fillArgs: a whole-hole arg like "{assumptions}" reaches the workflow as the list itself)
  const args = E.fillArgs({ ...step.args, ...(ctx.cfg.flowArgs || {}) }, vars())
  ctx.state = { ...ctx.state, flow: { args, toolUseId: null, taskId: null } }
  await save($)
  const tryNo = (ctx.state.retries[step.id] || 0) + 1
  await startWatch($, step)
  // F216: stuck twice (the script's 4.4 line, written by the done-check): said word for word before the last try
  const stuck = step.stuck && tryNo === E.retriesOf(step) + 1 && E.isShowPath(step.stuck) ? ((await readText($, `${ctx.dir}/${step.stuck}`)) ?? '').trim() : ''
  if (stuck) {
    await journal($, { ev: 'line', step: step.id, line: 'develop.stuck', kind: 'say', text: stuck })
    turnSaid = { step: step.id, lines: [{ id: 'develop.stuck', text: stuck }] }
  }
  await $.prompt.submit({ text: E.flowPrompt(step, args, tryNo, stuck) })
}

async function runScript($: any, step: any) {
  const argv = E.fillDeep(step.run, vars())
  // (F219: a script step with its own "timeoutMs" — Deliver's release check runs the tests and the build, its publish
  // the release scripts — gets that long, up to the 10 minutes Claude Code allows a mod's command; others 1 minute)
  const limit = Math.min(Number(step.timeoutMs) || 60000, E.HOST_RUN_MAX_MS)
  let ran: any
  try {
    ran = await $.process.run(argv, { cwd: ctx.dir, timeoutMs: limit })
  } catch (err) {
    // F235 task 5 (the stall, Sirius Smugglers rerun 2): Claude Code throws when a command runs past its time ("aborted:
    // still running after 60000ms"); the throw used to leave the step "working" until the 20-minute watchdog. Now it is a
    // failed try at once, retried (and after its tries, BLOCKED like any failing script).
    const why = String(err && (err as any).message ? (err as any).message : err)
    await journal($, { ev: 'script.ran', step: step.id, exitCode: null, stdout: '', error: why.slice(0, 300) })
    return { ok: false, why: E.scriptRunFailure(why, limit) }
  }
  await journal($, { ev: 'script.ran', step: step.id, exitCode: ran.exitCode, stdout: String(ran.stdout ?? '').trim().slice(0, 300) })
  // A script that refuses says why in its output (Define's stage: "Not ready for Design: the pillars are still
  // open…"): those words are the reason, in place of a done-check that could only say a file lacks a line.
  if (ran.exitCode !== 0) {
    const said = String(ran.stdout || ran.stderr || '').trim()
    return { ok: false, why: `script exited ${ran.exitCode}${said ? `: ${said.length > 600 ? said.slice(0, 600) + '…' : said}` : ''}` }
  }
  // (F216 review fix 11: a script step with "results" hands them back in its last line of JSON, for a later "when")
  const sr = E.scriptResults(step, ran.stdout)
  if (sr.error) return { ok: false, why: sr.error }
  const verdict = E.doneCheck(step, vars(), await look($, step, null))
  return sr.result ? { ...verdict, result: sr.result } : verdict
}

async function askGate($: any, step: any) {
  // (F232: a gate with a script "line" asks the script's box, word for word)
  const words = E.gateWords(step, ctx.script, vars())
  if (ctx.auto) {
    // A gate is the creative's own OK: an auto run never answers it, and never opens a dialog that waits.
    await journal($, { ev: 'gate.pending', step: step.id, question: words.question, options: words.options, why: 'auto run: nobody to ask; answer with "bmuz approve <option>"' })
    await addQuestions($, step.id, [{ question: `${words.question} (the run stopped here; answer with "bmuz approve ${step.approve}" or another option)` }])
    return null
  }
  // F247: a live gate is asked in BMUZ's own card (Claude Code's own dialog is a built-in box, like the one he set aside);
  // its answer comes through the prompt hook (gateCard), and the run waits here
  const r = step.line && ctx.script.lines[step.line] && ctx.script.lines[step.line].kind === 'box' ? E.renderLine(ctx.script, step.line, vars()) : null
  const box = r && !r.error ? r : { id: step.id, kind: 'box', box: { question: words.question, header: 'Your OK', multiSelect: false, pickOnly: true, options: words.options.map((o: string) => ({ label: o, description: '' })) } }
  const held = E.cardHeld(ctx.state)
  if (!(held && held.kind === 'gate' && held.step === step.id)) await openCard($, E.cardFrom([box], { step: step.id, kind: 'gate', why: step.description || '' }))
  else if (held.mode === 'closed') {
    ctx.state = { ...ctx.state, card: { ...held, mode: 'asking' } }
    await save($)
  }
  await journal($, { ev: 'gate.pending', step: step.id, question: words.question, options: words.options, why: 'asked in BMUZ\'s card' })
  return null
}

async function applyGate($: any, step: any, answer: string, typed = false) {
  await journal($, { ev: 'gate.answer', step: step.id, answer, ...(typed ? { typed: true } : {}) })
  const out = E.answerGate(ctx.pipeline, ctx.state, step, answer, { typed })
  const before = ctx.state.finished
  ctx.state = out.state
  // (F247: the gate's card is answered)
  if (ctx.state.card && ctx.state.card.kind === 'gate') ctx.state = { ...ctx.state, card: null }
  if (out.approved) await journal($, { ev: 'step.done', step: step.id, kind: 'gate', result: null })
  else await journal($, { ev: 'gate.back', step: step.id, dropped: before.filter((id: string) => !ctx.state.finished.includes(id)), back: ctx.state.back ?? null })
  await save($)
}

// F235 task 1: what the creative typed at an open gate (in its card, or in the chat), read by E.gateTyped: an option's own
// words are that option; words saying what to change go back to the gate's step with them (never a yes); a bare
// yes / ok gets one short line and the card stays up. Returns how it went, and for the bare yes the note for Claude.
async function gateTypedAnswer($: any, step: any, t: any): Promise<{ how: string, option?: string, note?: string }> {
  if (t.option) {
    await applyGate($, step, t.option)
    return { how: 'option', option: t.option }
  }
  if (t.words && step.backTo) {
    await applyGate($, step, t.words, true)
    return { how: 'back' }
  }
  const words = E.gateWords(step, ctx.script, vars())
  await journal($, { ev: 'gate.unclear', step: step.id, typed: String(t.typed ?? t.words ?? '').slice(0, 200) })
  pending = 'resume'
  return { how: 'again', note: `the gate "${words.question}" is still open, and the creative typed "${String(t.typed ?? t.words ?? '').slice(0, 120)}", which doesn't say which option (${words.options.map((o: string) => `"${o}"`).join(' or ')}). Write one short line asking them to pick one in BMUZ's card (no tools: the gate is still open), then end your turn; the card stays up` }
}

// Runs steps until one has to wait (a talk turn, a gate, a flow, a block).
// opts.timer: called from a timer (a window opening mid-run, /bmuz-go, /bmuz-approve, /bmuz-retry). A message the
// plugin sends from a timer skips the plugin's own prompt hook (Claude Code runs every hook "but the calling one"),
// so a talk step's hidden instructions would never be attached: Muzzy's live look 2026-11-09, a window that picked
// up a run mid-way got the one-line headline only, and Claude guessed the step. From a timer, a talk step is only
// kicked: a short engine line, and the step itself starts at that turn's end (turn.complete), where the hook runs.
// opts.go: the creative said "bmuz go": on a finished stage that is their OK to move on to the next one.
async function advance($: any, resume: boolean, opts: { timer?: boolean, go?: boolean } = {}) {
  for (let guard = 0; guard < 40; guard++) {
    const s = ctx.state
    if (s.status === 'blocked') {
      // F216: an auto run moves past a feature run that BLOCKED: back to Develop's loop, the feature marked BLOCKED
      if (!(ctx.auto && ctx.side && ctx.side.feature !== undefined)) return
      const why = await endSide($, 'blocked')
      // (review fix 3: the BLOCKED status didn't apply: noted for the creative; the loop still goes on)
      if (why && why.failed) await addQuestions($, 'features', [{ question: `BMUZ ${why.failed}` }])
      else if (why) {
        await $.prompt.submit({ text: `BMUZ engine: ${why.why}. Tell the creative in one plain line, then end your turn.` })
        return
      }
      resume = true
      continue
    }
    if (s.status === 'done') {
      // A finished stage moves on only with the creative's word ("bmuz go"); the offer itself came at its end.
      if (opts.go && (await offerNext($, true))) { opts = { ...opts, go: false }; resume = false; continue }
      return
    }
    // F242: between steps, nothing starts (and the stage doesn't end) while the record check waits for rulings
    if (!s.current && (await recordTurn($))) return
    // F246: a script step retried after its own check put items on the list (rules-done: copies of a replaced rule left
    // in the rulebook) runs again only once they are ruled; else it would fail the same way until BLOCKED
    const held = s.current ? E.stepById(ctx.pipeline, s.current) : null
    if (held && held.kind === 'script' && s.status === 'working' && (s.retries[held.id] || 0) > 0 && (await recordTurn($))) return
    let step = s.current ? E.stepById(ctx.pipeline, s.current) : null
    const isRestart = !!step
    if (!step) {
      step = E.nextStep(ctx.pipeline, s)
      if (!step) {
        ctx.state = { ...s, status: 'done', current: null, startedAt: null }
        await journal($, { ev: 'pipeline.done' })
        await save($)
        // F215: a fix run's end goes back to the stage it left, which carries on where it was (a sweep takes the next bug).
        if (ctx.side) {
          const why = await endSide($, 'done')
          if (why) {
            await $.prompt.submit({ text: `BMUZ engine: ${why.why}. Tell the creative in one plain line, then end your turn.` })
            return
          }
          resume = true
          opts = { ...opts, go: false }
          continue
        }
        // F225: a stage's end offers the next stage; the start moves straight into the one the creative chose.
        if (await offerNext($, false)) continue
        return
      }
    } else if (s.status === 'working' && !resume && step.kind !== 'script') {
      return // a talk or flow step is already under way
    } else if (s.status === 'working' && step.kind === 'flow' && flowAskedHere === `${step.id}#${s.retries[step.id] || 0}`) {
      return // this session already asked for this try's launch; the watchdog covers it if it never comes
    }
    // A step with "when" runs only when the earlier result it names says yes (research offered, never forced):
    // otherwise it is skipped like a wrapped-up step, journaled, and the run goes on.
    // (F232: an "onBack" step runs only when a gate sent the creative back to it)
    // F234 rule 3: a step a path's "when" turns off still runs, asking only the fields a later stage needs that nothing
    // else asks (neededMissing)
    // (review fix 4: the write step of a talk step that ran that way runs too, else its answer is never written)
    const offPath = !isRestart && !E.isWanted(step, vars()) && !E.ranOffPath(ctx.state, step)
    const only = offPath && step.kind === 'talk' && step.collects && !E.onBackSkips(step, ctx.state) ? await stillNeeded($, step) : null
    if (!isRestart && ((offPath && !only) || E.onBackSkips(step, ctx.state))) {
      const empties = E.wrapEmpties(ctx.pipeline, ctx.state, [step.id])
      ctx.state = E.applyWrap(ctx.state, [step.id], empties)
      await journal($, { ev: 'step.skip', step: step.id, ...(step.when ? { when: step.when } : { onBack: true }), empties })
      await save($)
      continue
    }
    // F234: before a talk step that names what it collects, the engine reads the design document: every answer already
    // there = the step is skipped (journaled, listed at the stage's end); otherwise it runs, told what to confirm and ask
    if (!isRestart && step.kind === 'talk' && step.collects) {
      const plan = await planFor($, step, only)
      if (plan) {
        const rec = { ...E.planRecord(plan, step), ...(only ? { only } : {}) }
        ctx.state = { ...ctx.state, asked: { ...(ctx.state.asked || {}), [step.id]: rec } }
        await journal($, { ev: plan.decision, step: step.id, fields: E.planJournal(plan), plan: rec, ...(only ? { only } : {}) })
        if (plan.decision === 'skip') {
          const result = E.skippedResult(ctx.pipeline, ctx.state, step, plan)
          ctx.state = E.applyWrap(ctx.state, [step.id], { [step.id]: result })
          await journal($, { ev: 'step.skip', step: step.id, by: 'fields', empties: { [step.id]: result } })
          await save($)
          continue
        }
        await save($)
      }
    }
    // F229 review fix 6: one crew of helpers at a time — a flow step waits while the creative's research runs (whose
    // helper is calling can't be told apart); it starts when the research is back, or dropped
    if (step.kind === 'flow' && (await researchBusy($))) {
      if (!flowWaitsResearch) await journal($, { ev: 'flow.waits', step: step.id, question: research.now.question })
      flowWaitsResearch = true
      return
    }
    if (isRestart && resume) await journal($, { ev: 'resume', step: step.id, status: s.status })
    ctx.state = E.begin(ctx.state, step, await $.clock.now())
    // The checkpoint comes before the step.start line: a crash between them then retakes it (the files
    // haven't changed yet), instead of resuming with a stale checkpoint or none.
    if (!isRestart || !(await $.fs.exists(`${ctx.dir}/.bmuz/checkpoint-${step.id}.json`))) await checkpoint($, step)
    await journal($, { ev: 'step.start', step: step.id, kind: step.kind, attempt: (ctx.state.retries[step.id] || 0) + 1 })
    await save($)
    resume = false

    if (step.kind === 'talk' && opts.timer) {
      pending = 'resume'
      await $.prompt.submit({ text: E.kickLine(step) })
      return
    }
    if (step.kind === 'talk') return startTalk($, step, '')
    if (step.kind === 'flow') {
      flowAskedHere = `${step.id}#${ctx.state.retries[step.id] || 0}`
      return startFlow($, step)
    }
    if (step.kind === 'gate' && ctx.auto && step.auto === 'carry') {
      // F216: a gate an auto run carries on past (Develop's "Start with …?" and "Build this sprint?", so a night's run
      // builds): the question is noted for the creative, nothing is approved for them, and the plan stands as it is.
      const words = E.gateWords(step, ctx.script, vars())
      await addQuestions($, step.id, [{ question: `${words.question} (an auto run carried on with the plan as it stands; nothing was approved for you. To change it, say "bmuz undo ${step.backTo || step.id}")` }])
      ctx.state = E.finish(ctx.state, step, null)
      await journal($, { ev: 'gate.carried', step: step.id, question: words.question })
      await journal($, { ev: 'step.done', step: step.id, kind: 'gate', result: null, carried: true })
      await save($)
      continue
    }
    if (step.kind === 'gate') {
      const answer: any = await askGate($, step)
      if (answer === null) return
      if (typeof answer === 'string') await applyGate($, step, answer)
      else {
        // F235 task 1: typed in the box
        const out = await gateTypedAnswer($, step, answer)
        if (out.note) {
          await $.prompt.submit({ text: `BMUZ engine: ${out.note}.` })
          return
        }
      }
      continue
    }
    if (step.kind === 'script' && step.loop) {
      // F216: Develop's loop: a feature run starts beside the stage (the loop carries on inside it), or the step ends
      const next = await loopStep($, step)
      if (next === 'started') { opts = { ...opts, go: false }; continue }
      if (next === 'stop') return
      if (next === 'retry') ctx.state = { ...ctx.state, current: step.id }
      continue
    }
    if (step.kind === 'script') {
      const verdict = await runScript($, step)
      const next = await settle($, step, verdict, verdict.ok ? verdict.result ?? null : null)
      // (F216: an auto run's feature run that BLOCKED goes straight back to Develop's loop: the top of this loop)
      if (next === 'stop' && pending === 'advance' && ctx.state.status === 'blocked') { pending = null; continue }
      if (next === 'stop') return
      if (next === 'retry') ctx.state = { ...ctx.state, current: step.id }
      // F228: a script step's "show" file goes to the creative in a turn of its own; the run goes on at its end.
      if (next === 'next' && step.show && (await showFile($, step))) return
      continue
    }
  }
}

// Shows a script step's "show" file: a copy goes to .bmuz/last-shown.md and the engine's own message asks Claude to
// show it word for word. Returns false (nothing shown, the run goes on) when the file isn't there.
async function showFile($: any, step: any) {
  // (the path is from the plugin's own pipeline file, checked at load; re-checked right before it is read)
  if (!E.isShowPath(step.show)) return false
  const text = await readText($, `${ctx.dir}/${step.show}`)
  if (text === null || !text.trim()) {
    await journal($, { ev: 'show.missing', step: step.id, path: step.show })
    return false
  }
  await $.fs.write(`${ctx.dir}/.bmuz/last-shown.md`, text.endsWith('\n') ? text : text + '\n')
  await journal($, { ev: 'show', step: step.id, path: step.show })
  // (F232: checked word for word at that turn's end, like a script line)
  turnSaid = { step: step.id, lines: [{ id: `show:${step.show}`, text: text.trim() }] }
  pending = 'advance'
  await $.prompt.submit({ text: E.showPrompt(`${ctx.dir}/.bmuz/last-shown.md`) })
  return true
}

// An auto run's questions go to .bmuz/questions.md for the creative, each with the default it took.
async function addQuestions($: any, stepId: string, asks: any) {
  const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const lines = E.askLines(stepId, asks, day)
  if (!lines.length) return
  const path = `${ctx.dir}/.bmuz/questions.md`
  // (the parked questions stay at the end of the file, below these lines)
  await $.fs.write(path, E.questionsMd(await readText($, path), lines))
  await journal($, { ev: 'ask', step: stepId, count: lines.length })
}

// The project's questions and decisions lists. A damaged file throws: the hook then refuses to be safe,
// rather than starting an empty list over the creative's answers.
async function readList($: any, name: string) {
  const text = await readText($, `${ctx.dir}/.bmuz/${name}`)
  if (text === null) return []
  const list = JSON.parse(text)
  if (!Array.isArray(list)) throw new Error(`.bmuz/${name} is not a list`)
  return list
}

async function saveQuestions($: any, list: any[]) {
  await $.fs.write(`${ctx.dir}/.bmuz/questions.json`, JSON.stringify(list, null, 2))
  const path = `${ctx.dir}/.bmuz/questions.md`
  const old = await readText($, path)
  // (no file is made just to say there is nothing parked)
  if (old !== null || list.some((q: any) => q.status === 'parked')) await $.fs.write(path, E.questionsMd(old, [], list))
}

// A hand-off step passed: the engine writes its card, listing every open question (kept in
// .bmuz/last-card.md too, in case the session ends before it is shown). Returns the card's text.
async function handOff($: any, step: any, card: any, questions: any[]) {
  const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const { list, shown } = E.questionsForCard(E.addCardQuestions(questions, card.questions, day))
  await saveQuestions($, list)
  const text = E.renderCard(card, shown)
  await $.fs.write(`${ctx.dir}/.bmuz/last-card.md`, text + '\n')
  await journal($, { ev: 'card', step: step.id, questions: shown.map((q: any) => q.n), parked: list.filter((q: any) => q.status === 'parked').map((q: any) => q.n) })
  return text
}

async function stepDone($: any, e: any) {
  const step = E.stepById(ctx.pipeline, ctx.state.current)
  // ("wrap": the creative chose to wrap up; it is an instruction to the engine, not a result)
  const { asks, card, wrap, again, ...fresh } = e.result && typeof e.result === 'object' ? e.result : ({} as any)
  // (F241: a "sends" step's values are the ones really sent, kept by the engine, never Claude's own words for them)
  if (step && step.sends && Array.isArray(fresh.answers)) fresh.answers = E.ownValues(fresh.answers, ctx.state.sketchValues || {})
  // F241 task 10: what this step handed back in earlier rounds ("again") is merged with this one
  const result = E.mergeAgain(ctx.state.againKept && ctx.state.againKept[step.id], fresh)
  if (again === true) return againTo($, step, result)
  // F242: the step can't end while anything in the record waits for a ruling (no try is used: nothing failed)
  // (review fix 12: a record list that can't be read holds too, saying why)
  const rec = await recordRead($)
  if (rec.broken) {
    await journal($, { ev: 'record.broken', step: step.id, why: rec.broken })
    return { result: `BMUZ engine: ${rec.broken}. The step can't end until it is mended (no try is used); tell the creative in one plain line.` }
  }
  const hold = E.recordHold(rec.items)
  if (hold) {
    await journal($, { ev: 'record.hold', step: step.id })
    return { result: hold }
  }
  await addQuestions($, step.id, asks)
  // A hand-off step without a good card is not done, the same as a failed done-check (retries, then BLOCKED).
  // The lists are read before anything is settled, so a damaged one refuses the call with nothing half done.
  const questions = step.handoff ? await readList($, 'questions.json') : []
  const decisions = step.handoff ? await readList($, 'decisions.json') : []
  const cardVerdict = step.handoff ? E.checkCard(card, decisions) : { ok: true }
  // Every key in the step's "results" list must come back (a slug that names a file must be a slug).
  const missing = E.resultProblems(ctx.pipeline, step, result)
  // The lines the step always says ("must") were all handed out, live or auto (a wrap-up is the creative's choice).
  const unsaid = wrap === true ? null : E.mustProblem(step, ctx.state, result)
  const firstVerdict = unsaid ? { ok: false, why: unsaid } : !cardVerdict.ok ? cardVerdict : missing ? { ok: false, why: missing } : null
  const verdict = firstVerdict ?? E.doneCheck(step, checkVars(step, result), await look($, step, result))
  const next = await settle($, step, verdict, result)
  if (next === 'next' && step.wrapTo && wrap === true) await wrapUp($, step)
  if (next === 'next' && step.handoff) {
    pending = { card: await handOff($, step, card, questions) }
    return { result: 'Recorded. End your turn now; the BMUZ engine shows the hand-off card itself.' }
  }
  if (next === 'next') {
    pending = "advance"
    return { result: 'Recorded. End your turn now; the BMUZ engine starts the next step itself.' }
  }
  if (next === 'retry') {
    ctx.state = { ...ctx.state, current: step.id }
    await save($)
    return { result: `Not done: ${verdict.why}. Fix it and call ${E.ENGINE_TOOL} again (retry ${ctx.state.retries[step.id]} of ${E.retriesOf(step)}).` }
  }
  return { result: `BLOCKED: ${verdict.why}. Stop and tell the creative in one line.` }
}

// F241 task 9: the order of work changed mid-stage (a step-in, like a decision said in passing): checked against the hard
// rules, journaled (plan.change, with what it was and why), the saved order written again by the script steps that wrote it
// (Design's order-save), and the step carries on where it was. The next part to start follows the new order.
async function planTool($: any, e: any) {
  const o = ctx.pipeline.steps.find((s: any) => Array.isArray(s.orders))
  if (!o) return { deny: 'BMUZ engine: this stage has no order of work to change.' }
  if (!ctx.state.finished.includes(o.id)) return { deny: `BMUZ engine: the order isn't set yet: it is set at "${o.title || o.id}".` }
  const order = (Array.isArray(e.order) ? e.order : []).map((x: any) => String(x ?? '').trim())
  const problems = E.planChangeProblems(ctx.pipeline, ctx.state, order)
  if (problems.length) return { deny: `BMUZ engine: that order can't be used: ${problems.join('; ')}. Tell the creative why in one plain line, or give an order that keeps it.` }
  stepInTurn = true
  const from = E.planOrder(ctx.pipeline, ctx.state) || []
  const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const change = { day, from, to: order, why: String(e.why ?? '').trim(), said: String(e.said ?? '').trim() }
  ctx.state = E.applyPlanChange(ctx.state, o.id, order, change)
  await journal($, { ev: 'plan.change', step: o.id, order, change, during: ctx.state.current ?? null })
  await save($)
  // (the saved order, written again: the script steps that need the plan step and have run)
  for (const s of ctx.pipeline.steps.filter((x: any) => x.kind === 'script' && (x.needs || []).includes(o.id) && ctx.state.finished.includes(x.id))) {
    try {
      const ran: any = await $.process.run(E.fillDeep(s.run, vars()), { cwd: ctx.dir, timeoutMs: 60000 })
      await journal($, { ev: 'plan.saved', step: s.id, ok: ran?.exitCode === 0, said: String(ran?.stdout ?? '').trim().slice(0, 200) })
    } catch (err) {
      await journal($, { ev: 'plan.saved', step: s.id, ok: false, said: String(err).slice(0, 200) })
    }
  }
  const title = (part: string) => (ctx.pipeline.steps.find((s: any) => s.part === part && s.title) || {}).title || part
  const words = order.map(title).join(' → ')
  const lineId = `${ctx.pipeline.id}.order.changed`
  const line = ctx.script.lines[lineId] ? E.renderLine(ctx.script, lineId, { order: words }) : { id: lineId, text: `New order of work: ${words}.` }
  if ((line as any).error) return { deny: `BMUZ engine: ${(line as any).error}` }
  await journal($, { ev: 'line', step: ctx.state.current ?? null, line: line.id, kind: 'say', text: line.text })
  const sid = ctx.state.current || ''
  if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
  turnSaid.lines.push({ id: line.id, text: line.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
  return { result: JSON.stringify({ say: line.text, then: `Write exactly the "say" text now, as text in your reply. Then ${carryOnWords('the new order')}` }) }
}

// F241 task 10 (B010): a "sends" step's way back — a sketch reworked the way agreed, or the feel sketches' wave once the core
// loop is kept. Its againTo and every step after it run again (their files are theirs to write again); its result so far is
// kept and merged with the next round's. Refused without a reason in its answers (it would only show the same again).
async function againTo($: any, step: any, result: any) {
  const why = E.againProblem(step, result)
  if (why) return { deny: `BMUZ engine: ${why}.` }
  if (ctx.state.sketchWait) return { deny: `BMUZ engine: ${ctx.state.sketchWait.sketch} still waits for ➤ Send to Claude; answer it (or ask "${step.sends.missed || step.sends.answer}") before going back to build again.` }
  const drop = E.againDrop(ctx.pipeline, step, ctx.state)
  const dropped = ctx.state.finished.filter((id: string) => drop.has(id))
  ctx.state = E.applyAgain(ctx.state, step, drop, result)
  await journal($, { ev: 'again', step: step.id, to: step.againTo, dropped: [...drop], kept: result, rework: (result.answers || []).filter((a: any) => a && /^rework\b/i.test(String(a.answer || ''))).map((a: any) => a.id) })
  await save($)
  pending = 'advance'
  return { result: `Recorded: back to "${step.againTo}" (${dropped.length} step${dropped.length === 1 ? '' : 's'} run again), then this step shows what was built. End your turn now; the BMUZ engine starts it itself.` }
}

// The creative's "go back to before <step>": puts back each later step's checkpoint, newest first,
// so the files end as they were before <step> began. Returns plain words for the chat.
async function doUndo($: any, stepId: string) {
  const out = E.undoTo(ctx.pipeline, ctx.state, stepId)
  if (out.error) return `BMUZ engine: can't undo: ${out.error}.`
  const restored: string[] = []
  for (const id of out.redo) {
    const step = E.stepById(ctx.pipeline, id)
    if (step) restored.push(...(await rollback($, step)))
  }
  ctx.state = out.state
  await journal($, { ev: 'undo', to: stepId, redo: out.redo, restored })
  await save($)
  const files = [...new Set(restored)]
  return `BMUZ engine: went back to before "${stepId}". ${files.length ? `Put back: ${files.join(', ')}.` : 'No files to put back.'} Steps to run again: ${out.redo.slice().reverse().join(', ')}. Say "bmuz go" to carry on from there.`
}

async function doRetry($: any) {
  const out = E.unblock(ctx.state)
  if (out.error) return { text: `BMUZ engine: ${out.error}.`, ok: false }
  ctx.state = out.state
  await journal($, { ev: 'unblock', step: out.step })
  await save($)
  return { text: `BMUZ engine: step "${out.step}" gets 2 more tries.`, ok: true }
}

function undoMenu() {
  const list = E.undoList(ctx.pipeline, ctx.state)
  if (!list.length) return 'BMUZ: nothing to undo yet.'
  return ['BMUZ undo list (newest first). Say "bmuz undo <step>":', ...list.map((u: any) => `- ${u.step}: ${u.line}`)].join('\n')
}

async function doctorNow($: any) {
  await restoreGitExclude($)
  const report = await runDoctor($, ctx)
  if (report.fixed) {
    ctx.state = report.state
    await journal($, { ev: 'doctor.fixed', why: report.lines.slice(1) })
    await save($)
  }
  return report.lines.join('\n')
}

async function flowFinished($: any, n: any) {
  const step = E.stepById(ctx.pipeline, ctx.state.current)
  await journal($, { ev: 'flow.result', step: step.id, status: n.status, taskId: n.taskId, result: n.result ?? null })
  // (review fix 2d: the engine's own files, as it left them, before anything reads them)
  const tampered = await endWatch($)
  if (tampered.length) await journal($, { ev: 'tamper', step: step.id, files: tampered })
  const verdict = tampered.length
    ? { ok: false, why: `something changed BMUZ's own files (${tampered.join(', ')}) while the helpers ran; they were put back, and this try counts as failed` }
    : n.status === 'completed'
      ? E.doneCheck(step, vars(), await look($, step, n.result))
      : { ok: false, why: `the workflow ended ${n.status}` }
  const next = await settle($, step, verdict, null)
  if (next === 'retry') {
    ctx.state = { ...ctx.state, current: step.id, status: 'idle' }
    await save($)
  }
  return next // the caller lets turn.complete run the next step
}

// ---- F245: the reply held for Claude's ruling (state.reply), then stored — or not ----
// A reply in the creative's own words (typed in a script box, or their message answering an open question) is held:
// journaled as "reply" (their words, kept), never as "answer" until Claude rules it one. Returns the note for Claude.
async function holdReply($: any, reply: any) {
  ctx.state = { ...ctx.state, reply }
  await journal($, { ev: 'reply', step: reply.step, ...(reply.ask ? { line: reply.lines[0] } : { lines: reply.lines }), via: reply.via, text: String(reply.text).slice(0, 6000), ...(reply.choice ? { choice: reply.choice } : {}), ...(reply.numbered ? { numbered: reply.numbered } : {}) })
  await save($)
  rulingNudges = { key: '', n: 0 }
  return E.rulingNote(reply)
}

// (review fix 1) What a ruled reply stores: their words untouched, or — ruled "reading": "choice" — the choice its number
// named, with the words after the number (a typing choice: those words, through it; a whole answer: the pick + "more").
// (review fix 4) choice: the card's typing choice the words came in through.
function ruledAnswer(reply: any, reading: string | undefined) {
  const nb = reply.numbered && reading === 'choice' ? reply.numbered : null
  if (nb && !nb.typing) return { answer: { kind: 'pick', labels: nb.labels, ...(nb.more ? { more: nb.more } : {}) }, choice: undefined }
  if (nb) return { answer: { kind: 'typed', text: String(nb.more) }, choice: nb.labels[0] }
  return { answer: { kind: 'typed', text: String(reply.text) }, choice: reply.choice }
}

// The ruling applied (out = E.applyRuling's): what is answered is stored now exactly as an answer always was (the
// journal's "answer", the "next, …" wait and the line a "follows" line waits for); what is asked back is journaled with
// their words and stored nowhere. Returns what the say tool answers.
async function recordRuling($: any, step: any, reply: any, out: any) {
  ctx.state = out.state
  const by = out.byLine
  const notes: string[] = []
  // (review fix 2: the card the words were typed at, whatever its mode — closed while Claude read them, it still takes
  // the ruled answer and stays closed, its answers kept; never asked again after "bmuz go". A step-in's card may have
  // gone over it meanwhile: the answer lands on the card under it.)
  const top = reply.card ? ctx.state.card : null
  const under = top && top.kind === 'stepin' && top.under ? top.under : null
  const c = under || top
  const onCard = !!(c && c.kind === 'step' && c.step === reply.step && c.lines[c.i] && c.lines[c.i].id === reply.lines[0] && !c.answers[c.i])
  const { answer, choice } = ruledAnswer(reply, out.reading)
  const shown = E.cardShown(answer)
  if (out.answered.length) {
    const ruling = out.answered.map((l: string) => by[l]).includes('correction') ? 'correction' : 'answer'
    const read = out.reading ? { reading: out.reading } : {}
    // (a choice of the script's own, its number ruled: stored the way a pick is, "q"="label" + their words in "more")
    if (answer.kind === 'pick' && onCard) await journal($, { ev: 'answer', step: reply.step, line: reply.lines[0], via: reply.via, ruling: 'option', text: E.cardAnswerText(c.lines[c.i], answer), ...(answer.more ? { more: answer.more } : {}), ruled: ruling, ...read })
    else await journal($, { ev: 'answer', step: reply.step, line: reply.lines[0], via: reply.via, text: shown, ruling, ...(choice ? { choice } : {}), ...read })
    notes.push(E.answerNote(reply.ask, shown))
  }
  for (const b of out.askedBack) await journal($, { ev: 'box.askedBack', step: reply.step, line: b.line, via: reply.via, words: b.words })
  // F247: a typed answer in the card: answered, the card moves on; asked back, it stays on that question (no reword:
  // Claude answers them in the chat, the card keeps the script's words)
  if (reply.card) {
    if (onCard) {
      const closed = c.mode === 'closed'
      const moved = out.answered.length ? E.cardAnswer(c, c.i, answer) : { ...c, mode: 'asking' }
      const done = closed && moved.mode !== 'done' ? { ...moved, mode: 'closed' } : moved
      const card = under ? (done.mode === 'done' ? (({ under: _u, ...rest }: any) => rest)(top) : { ...top, under: done }) : done
      ctx.state = { ...ctx.state, card, ...(out.answered.length ? { lastBox: { step: reply.step, line: reply.lines[0], slots: (c.lines[c.i] && c.lines[c.i].slots) || {} } } : {}) }
      if (done.mode === 'done' && !under) endCard()
      notes.length = 0
      if (closed && done.mode === 'closed') notes.push(out.askedBack.length
        ? 'BMUZ engine: asked back — nothing is stored as their answer. BMUZ\'s card is closed (the creative closed it; "bmuz go" brings it back): answer them in your own words, short, and end your turn.'
        : 'BMUZ engine: stored. BMUZ\'s card is closed (the creative closed it, and its answers are kept; "bmuz go" brings it back): reply in one short line and end your turn.')
      else if (out.askedBack.length) notes.push('BMUZ engine: asked back — nothing is stored as their answer, and BMUZ\'s card stays up on that question. Rethink what you asked: answer them in your own words, short, showing the thing it is about (no question box, no list of choices), and end your turn; their next message in the chat box is the answer.')
      else if (done.mode === 'done') notes.push(answer.kind === 'pick' ? E.cardNote(c, c.lines[c.i], answer, 'Use it, then carry on with the step.') : E.answerNote(reply.ask, shown))
      else if (done.mode === 'review') notes.push('BMUZ engine: stored. BMUZ\'s card now shows all their answers for "Submit answers": write nothing else and end your turn.')
      else notes.push(`BMUZ engine: stored. BMUZ's card asks its next question itself ("${done.lines[done.i].header}"): write nothing else and end your turn.`)
    }
  } else if (out.askedBack.length) {
    // (a free question asked back stays open: their next message is the answer)
    await journal($, { ev: 'ask.open', step: reply.step, line: reply.lines[0], via: 'askedBack' })
    notes.push('BMUZ engine: asked back — nothing is stored as their answer and the question stays open. Rethink what you asked: answer them in your own words, short, showing the thing it is about, and end your turn; their next message is the answer.')
  }
  await save($)
  return { ruled: by, then: notes.join(' ') }
}

// ---- The script (F232 task 2): Claude asks for a line by id; the engine hands back the exact words ----
// A "free" line opens "the next message is the answer" (state.ask; F228's ask for links, generalised); a "box" line puts
// BMUZ's own card up (F247, state.card); every line said is checked word for word at the turn's end.
async function sayTool($: any, e: any) {
  const step = E.stepById(ctx.pipeline, ctx.state.current)
  if (!step || step.kind !== 'talk' || ctx.state.status !== 'working') {
    return { deny: 'BMUZ engine: no talk step is open, so there is nothing to say. End your turn.' }
  }
  if (!step.lines && e.line !== undefined) return { deny: `BMUZ engine: step "${step.id}" has no script lines to say. To ask the creative something: {"ask": [{"question", "header", "hint"}]} (BMUZ's card).` }
  const deny = async (why: string) => {
    await journal($, { ev: 'deviation', step: step.id, tool: E.SAY_TOOL, agentId: null, why })
    return { deny: why }
  }
  // F245: the ruling on the creative's reply comes first; a "line" in the same call is said after it
  if (e.ruling !== undefined) {
    const reply = ctx.state.reply && ctx.state.reply.step === step.id ? ctx.state.reply : null
    const out = E.applyRuling({ ...ctx.state, reply }, e.ruling, e.reading)
    if (out.why) return deny(out.why)
    const ruled = await recordRuling($, step, reply, out)
    if (e.line === undefined && e.ask === undefined && e.wait !== true) return { result: JSON.stringify(ruled) }
  }
  // F247 (main's call 1): Claude's own question (the script has none for it) is BMUZ's card too: 1–3 typing-only lines
  if (e.ask !== undefined) {
    if (e.line !== undefined) return deny('BMUZ engine: "ask" and "line" go in separate calls (a script line is said with "line"; "ask" is only for a question the script doesn\'t have).')
    if (step.opening && ctx.state.opened !== step.id) return deny(`BMUZ engine: this step opens with ${JSON.stringify(step.opening.length === 1 ? step.opening[0] : step.opening)}: say that first.`)
    // (review fix 7: a card that still waits — lines left, their words being read, the summary up, or closed — is never
    // replaced)
    const busy = ctx.auto ? null : E.cardBusy(ctx.state)
    if (busy) return deny(busy)
    const got = E.adHocLines(e.ask)
    if (got.why) return deny(`BMUZ engine: ${got.why}.`)
    for (const r of got.lines) await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'box', box: r.box, adHoc: true })
    if (ctx.auto) {
      await save($)
      return { result: JSON.stringify({ boxes: got.lines.map((r: any) => r.box), then: E.sayNext({ kind: 'box' }, true) }) }
    }
    await openCard($, E.cardFrom(got.lines, { step: step.id, kind: 'step', why: step.description || '' }))
    return { result: JSON.stringify({ card: got.lines.map((r: any) => r.box.header), then: E.CARD_THEN }) }
  }
  if (e.wait === true || e.reword !== undefined) {
    return deny(`BMUZ engine: BMUZ asks with its own card now (F247): a choice is never a step, so nothing waits on one, and the card is never reworded. ${e.wait === true ? 'Their answer is already in: carry on with it.' : 'When the creative asked back, answer them in your own words in the chat; the card keeps its question.'}`)
  }
  // (an id sent with its own quotes, '"ideate.material"', is the same id: headless run 2026-11-11)
  const ids: string[] = (Array.isArray(e.line) ? e.line : [e.line]).map((x: any) => String(x ?? '').trim().replace(/^["'“‘]+|["'”’]+$/g, ''))
  if (!ids.length || ids.some(id => !id)) return deny(`BMUZ engine: say which line: {"line": "<id>"} (this step's lines: ${step.lines.join(', ')}).`)
  const notHere = ids.filter(id => !step.lines.includes(id))
  if (notHere.length) return deny(`BMUZ engine: ${notHere.map(id => `"${id}"`).join(', ')} ${notHere.length > 1 ? "aren't" : "isn't"} one of this step's lines (${step.lines.join(', ')}).`)
  // (review fix 7: a box line would put a new card up: never over a card that still waits — refused before anything of
  // this call is kept)
  const busy = ctx.auto || !ids.some(id => ctx.script.lines[id] && ctx.script.lines[id].kind === 'box') ? null : E.cardBusy(ctx.state, Array.isArray(e.slots) ? null : ids)
  if (busy) return deny(busy)
  // F236 task 3: a line that "follows" a box is said only once that box was answered, each time round ("Did it answer the
  // question?" only after "Played it?")
  // (and pairs by the slots both share: "Did S01 answer?" follows "Played S01?", never "Played S02?" — headless 02:06)
  const callSlots = e.slots && typeof e.slots === 'object' && !Array.isArray(e.slots) ? e.slots : {}
  const early = ids.find(id => step.follows && step.follows[id] && !(ctx.state.lastBox && ctx.state.lastBox.step === step.id && ctx.state.lastBox.line === step.follows[id] && E.sameShared(ctx.state.lastBox.slots, callSlots)))
  if (early) return deny(`BMUZ engine: "${early}" comes only after "${step.follows[early]}" is answered: say "${step.follows[early]}" and ask its box first.`)
  // F241: a sketch's card starts its wait; "Did it answer?" comes only for the sketch that waits, once its values are in (a
  // press, or a paste) and said. (Review 1: this replaces "follows" — no wait, another sketch, or no values: refused.)
  const sends = step.sends || null
  const waiting = sends ? E.sketchWaiting(ctx.state) : null
  const named = String(callSlots.sketch ?? '').trim()
  if (sends && ids.includes(sends.wait)) {
    if (!/^S\d{2,}$/.test(named)) return deny(`BMUZ engine: "${sends.wait}" needs "sketch" in "slots": the sketch's id, like "S02".`)
    // (review 4: one sketch waits at a time — the next card waits for this one's values)
    if (waiting && waiting.sketch !== named && !waiting.got) return deny(`BMUZ engine: ${waiting.sketch} still waits for ➤ Send to Claude: its values come before the next sketch. Nothing to say now: end your turn.`)
  }
  // F241 task 10 (B010, L4–L6): the "missed" box needs no values and no ➤ Send — for the sketch that waits, or one already
  // answered ("No, it didn't answer it"); never while another sketch waits
  if (sends && sends.missed && ids.includes(sends.missed)) {
    if (!/^S\d{2,}$/.test(named)) return deny(`BMUZ engine: "${sends.missed}" needs "sketch" in "slots": the sketch's id, like "S02".`)
    if (waiting && waiting.sketch !== named && !waiting.got) return deny(`BMUZ engine: ${waiting.sketch} is the sketch that waits; "${sends.missed}" is for it (or for one already answered).`)
  }
  if (sends && ids.includes(sends.answer)) {
    if (!waiting || waiting.sketch !== named) return deny(`BMUZ engine: "${sends.answer}" is asked for the sketch that waits${waiting ? ` (${waiting.sketch})` : ', and none does: say its card first'}.`)
    // (L5: after their note that it missed, the box that leads with "Yes, keep these values" isn't asked)
    if (waiting.missed && sends.missed) return deny(`BMUZ engine: the creative said ${waiting.sketch} missed the mark, so "${sends.answer}" (it leads with keeping it) isn't asked. Say "${sends.missed}" for ${waiting.sketch} and ask its box: no values are needed.`)
    if (!waiting.got) return deny(`BMUZ engine: ${waiting.sketch} waits for ➤ Send to Claude: its values come first (the engine's own message brings them when the creative presses it; a paste of the copied values counts too). Nothing to ask now: end your turn.`)
    // (headless 2026-12-05: Haiku went from the values straight to the box) the values are said before "Did it answer?"
    if (!waiting.gotSaid && !ids.includes(sends.got)) return deny(`BMUZ engine: say "${sends.got}" first (with {"sketch": "${waiting.sketch}"}): the creative sees the values BMUZ got before "Did it answer?".`)
  }
  // (F235 task 5: an opening the engine already showed isn't said again)
  const again = ctx.state.shownOpening === step.id && step.opening ? ids.filter(id => step.opening.includes(id)) : []
  if (again.length) return deny(`BMUZ engine: ${again.map(id => `"${id}"`).join(', ')} was already shown to the creative with the step's message. Don't say it again: go on with the step's next line.`)
  // The step opens with its opening lines, said first, together.
  const opened = ctx.state.opened === step.id
  if (step.opening && !opened && JSON.stringify(ids.slice(0, step.opening.length)) !== JSON.stringify(step.opening)) {
    return deny(`BMUZ engine: this step opens with ${JSON.stringify(step.opening.length === 1 ? step.opening[0] : step.opening)}: say that first (one ${E.SAY_TOOL} call).`)
  }
  let slots = e.slots && typeof e.slots === 'object' && !Array.isArray(e.slots) ? e.slots : {}
  // (F241, headless 2026-12-05: Haiku wrote values of its own) the values in "Got your … values" are the engine's words
  if (sends && waiting && waiting.got && ids.includes(sends.got)) {
    slots = { ...slots, sketch: waiting.sketch, values: E.valuesWords(waiting.got) }
    ctx.state = { ...ctx.state, sketchWait: { ...waiting, gotSaid: true } }
  }
  // (F230 item 9a: a slot holding only a placeholder — "<to fill>" — is no answer: the line would be said unfilled)
  const hole = E.placeholderSlot(slots)
  if (hole) return deny(`BMUZ engine: {${hole.slot}} is a placeholder ("${hole.value}"): fill it from the game, then say the line.`)
  // F235 task 3: a list is bullet points, never a semicolon run; a question with an {example} slot carries one
  const run = E.semicolonRun(slots)
  if (run) return deny(`BMUZ engine: {${run.slot}} is a list written with semicolons ("${run.value.slice(0, 80)}…"). Give it as a JSON list (["…", "…"]) so it shows as bullet points, one per line, or join short items with " · ".`)
  const noExample = ids.find(id => E.needsExample(ctx.script, id, slots))
  if (noExample) return deny(`BMUZ engine: "${noExample}" carries an example from this game right above where they type: give "example" in "slots", one or two short examples from THIS game's own parts (never a generic one).`)
  // (F233: a question list — Ideate's "{questions#}" — is the step's own pool lines, never questions in Claude's words:
  // headless ideate-finished 12:3x passed plain text and the creative read "Anything it should not do?", not the
  // script's line)
  const pooled = ids.some(id => ctx.script.lines[id] && /\{questions#?\}/.test(String(ctx.script.lines[id].text || '')))
  if (pooled && Array.isArray(slots.questions)) {
    const own = slots.questions.filter((q: any) => !(q && typeof q === 'object' && typeof q.line === 'string' && step.lines.includes(q.line) && ctx.script.lines[q.line] && ctx.script.lines[q.line].kind === 'say'))
    if (own.length) return deny(`BMUZ engine: each of "questions" is one of this step's pool lines, as {"line": "<id>", "slots": {…}} (never your own words): ${JSON.stringify(own[0]).slice(0, 120)} isn't.`)
  }
  // (F234 rule 2: what the design document already holds is never asked, not even as a Keep)
  const there = E.asksThere(ctx.state.asked && ctx.state.asked[step.id], ids, slots, ctx.script)
  if (there) return deny(`BMUZ engine: "${there.what}" is already in the design document (${there.why}), so it isn't asked, not even as a Keep. Leave it out and ask the next question.`)
  // F235 task 4 (findings 8, 10): a line that points at the project page opens it, and its {link} says so
  // F236 task 1: a card's {file} (a sketch page) is opened for them first, and its link says so
  const withFile = await fileSlots($, step, ids, slots)
  if (typeof withFile === 'string') return deny(withFile)
  const withPage = await pageSlots($, step, ids, withFile)
  const sets = Array.isArray(e.slots) ? e.slots : null
  if (sets && (ids.length !== 1 || !ctx.script.lines[ids[0]] || ctx.script.lines[ids[0]].kind !== 'box' || !sets.length || sets.length > E.CARD_SET_MAX)) {
    return deny(`BMUZ engine: a list of slot sets goes with one box line (1 to ${E.CARD_SET_MAX} sets): one card asks it for each.`)
  }
  const rendered = sets ? sets.map((set: any) => ({ ...E.renderLine(ctx.script, ids[0], set && typeof set === 'object' ? set : {}), set })) : ids.map(id => E.renderLine(ctx.script, id, withPage))
  const bad = rendered.find((r: any) => r.error)
  if (bad) return deny(`BMUZ engine: ${bad.error}.`)
  const boxes = rendered.filter((r: any) => r.kind === 'box')
  const words = rendered.filter((r: any) => r.kind !== 'box')
  // Words before a card in one call: said first, and never a free question (F247: the card sits above the chat box, so
  // it covers nothing; its own parts — Done · Try it · Your to-do — and what it checks are drawn in it)
  if (boxes.length && words.length && (rendered.findIndex((r: any) => r.kind === 'box') < words.length || words.some((r: any) => r.kind === 'free'))) {
    return deny('BMUZ engine: the card comes last: say the words first (no free question with a card).')
  }
  // (a "show:" too long for the card is written in the chat, word for word, and the card says so)
  for (const r of boxes) if (r.show && E.isLongShow(r.show) && !ctx.auto) words.push({ id: `${r.id}#show`, kind: 'say', text: r.show })
  // (F233 6d: the free question's words end with "Type your answer below.", once — on the free line itself, which
  // must then be the last thing said: headless ideate-finished 12:3x sent the pool lines after the question too)
  const lastFree = words.map((r: any) => r.kind).lastIndexOf('free')
  if (lastFree >= 0 && lastFree < words.length - 1) {
    return deny(`BMUZ engine: a free question is the last thing said: say ${words.slice(lastFree + 1).map((r: any) => `"${r.id}"`).join(', ')} before "${words[lastFree].id}" (a question list's items go inside its "slots", as {"line": "<id>", "slots": {…}}).`)
  }
  // (the lines handed out in this step, for its "must"; saved with the rest of this call below)
  const had = ctx.state.said && ctx.state.said.step === step.id && Array.isArray(ctx.state.said.lines) ? ctx.state.said.lines : []
  // (F234 review fix 3, rule 5: a Keep of a question this step collects stands for that question — its must is met, and
  // "already decided" at the Keep settles that answer)
  const kept = ids.includes('any.keep') && step.collects ? E.keepLine(step, slots, ctx.script) : null
  // (headless ideate-finished: a question list's pool line that asks a collected answer was asked too, so it isn't "not
  // asked" at the stage's end)
  const pooledAsks = Array.isArray(slots.questions) && step.collects ? slots.questions.map((q: any) => q && q.line).filter((l: any) => typeof l === 'string' && step.collects.some((c: any) => c.line === l)) : []
  ctx.state = { ...ctx.state, said: { step: step.id, lines: [...new Set([...had, ...ids, ...(kept ? [kept] : []), ...pooledAsks])] } }
  // (F234: the question just asked — its lines, and a question list's own pool lines — for "already decided")
  const asks = rendered.filter((r: any) => r.kind === 'free' || r.kind === 'box').map((r: any) => (r.id === 'any.keep' && kept ? kept : r.id))
  if (asks.length) {
    const pool = Array.isArray(slots.questions) ? slots.questions.map((q: any) => q && q.line).filter((l: any) => typeof l === 'string') : []
    ctx.state = { ...ctx.state, lastAsk: { step: step.id, lines: [...new Set([...asks, ...pool])] } }
  }
  if (words.length) {
    if (turnSaid.step !== step.id) turnSaid = { step: step.id, lines: [] }
    // (F230 item 9a: a line said again in this turn replaces its earlier words — only the latest must be written; the
    // journal keeps which words were replaced)
    for (const r of words) {
      const old = turnSaid.lines.find(l => l.id === r.id)
      await journal($, { ev: 'line', step: step.id, line: r.id, kind: r.kind, text: r.text, ...(old && old.text !== r.text ? { replaced: old.text } : {}) })
      // (F241 task 5: with the row that handed it out, so the engine can show it there if it isn't written)
      // (F241: each sketch's card is its own line to check — S03's card never stands in for S02's)
      const tid = sends && r.id === sends.wait ? `${r.id}#${String(slots.sketch ?? '').trim()}` : r.id
      turnSaid.lines = [...turnSaid.lines.filter(l => l.id !== tid), { id: tid, text: r.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) }]
    }
  }
  // (F241: "Did it answer?" asked: the sketch's wait is over)
  // (review 1: only that sketch's wait — the guard above made sure it is the one that waits)
  if (sends && waiting && ids.includes(sends.answer) && waiting.sketch === named) {
    ctx.state = { ...ctx.state, sketchWait: null }
    await writeWaitFile($, '')
    await journal($, { ev: 'sketch.answer', step: step.id, sketch: waiting.sketch, got: !!waiting.got, notes: waiting.notes.length })
  }
  // (F241 task 10: "missed" asked: the wait is over too, with or without values)
  if (sends && sends.missed && waiting && ids.includes(sends.missed) && waiting.sketch === named) {
    ctx.state = { ...ctx.state, sketchWait: null }
    await writeWaitFile($, '')
    await journal($, { ev: 'sketch.missed', step: step.id, sketch: waiting.sketch, got: !!waiting.got, notes: waiting.notes.length })
  }
  if (boxes.length) {
    const keep = E.shortSlots(slots)
    for (const r of boxes) await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'box', box: r.box })
    const say = words.length ? { say: words.map((r: any) => r.text).join('\n\n'), first: 'Write exactly the "say" text first.' } : {}
    // (F236 task 3: an auto run never asks — its test answers or defaults answer it as it is handed out)
    if (ctx.auto) {
      ctx.state = { ...ctx.state, opened: step.id, lastBox: { step: step.id, line: boxes[boxes.length - 1].id, slots: keep } }
      await save($)
      return { result: JSON.stringify({ ...say, ...(boxes.length === 1 ? { box: boxes[0].box } : { boxes: boxes.map((r: any) => r.box) }), then: E.sayNext(boxes[0], true) }) }
    }
    // F247: the card goes up, drawn from the engine's own words; Claude writes nothing of it
    ctx.state = { ...ctx.state, opened: step.id }
    await openCard($, E.cardFrom(boxes, { step: step.id, kind: 'step', slots: keep, why: step.description || '' }))
    return { result: JSON.stringify({ ...say, card: boxes.map((r: any) => r.box.header), then: E.sayNext(boxes[0], false) }) }
  }
  const text = words.map((r: any) => r.text).join('\n\n')
  const last = rendered[rendered.length - 1]
  const kind = rendered.some((r: any) => r.kind === 'free') ? 'free' : 'say'
  ctx.state = { ...ctx.state, opened: step.id, ...(kind === 'free' && !ctx.auto ? { ask: { step: step.id, line: last.kind === 'free' ? last.id : ids[ids.length - 1], text } } : {}) }
  if (kind === 'free' && !ctx.auto) await journal($, { ev: 'ask.open', step: step.id, line: last.id })
  // F241: the sketch's card hands back with no box: BMUZ waits for ➤ Send to Claude (the listener is up while it waits)
  const sketch = sends && ids.includes(sends.wait) ? String(slots.sketch ?? '').trim() : ''
  if (sends && ids.includes(sends.wait)) {
    const test = ctx.auto ? (await envValue($, 'BMUZ_TEST')) === '1' : false
    if (ctx.auto && !test) {
      await save($)
      return { result: JSON.stringify({ say: text, then: `Auto run: nobody presses ➤ Send to Claude. Write the "say" text, then carry on with no values for ${sketch}: say "${sends.got}" with "values": "none (auto run)" and "${sends.answer}".` }) }
    }
    await startSketchWait($, step, sketch)
    // (an auto test run presses Send itself, through the real listener: the page's POST stands in for the creative)
    if (test) return { result: JSON.stringify({ say: text, then: `Write exactly the "say" text first. Then (an auto test run: the engine pressed ➤ Send to Claude itself): ${await testPress($, sketch)}` }) }
    return { result: JSON.stringify({ say: text, then: `Write exactly the "say" text as your whole reply — nothing before or after it — and end your turn. BMUZ waits for ➤ Send to Claude on the sketch page: the engine's own message brings the values when the creative presses it (their typed message meanwhile comes with the engine's note).` }) }
  }
  if (kind === 'say' && E.isLongSay(text) && !ctx.auto) longSaid = true
  await save($)
  return { result: JSON.stringify({ say: text, then: E.sayNext({ kind, text }, ctx.auto) }) }
}

// A note typed while a sketch waits: kept with the sketch (and marked when it says the sketch missed). Returns the engine's
// note for Claude.
async function sketchNote($: any, sw: any, swStep: any, text: string, missedNote: boolean) {
  const note = text.trim().slice(0, 2000)
  ctx.state = { ...ctx.state, sketchWait: { ...sw, notes: [...(sw.notes || []), note], ...(missedNote ? { missed: true } : {}) } }
  await save($)
  await journal($, { ev: 'sketch.note', step: sw.step, sketch: sw.sketch, note, ...(missedNote ? { missed: true } : {}) })
  await keepWithSketch($, sw.sketch, 'note', note)
  return E.waitNote(swStep.sends, sw.sketch, missedNote)
}

// F241 (an auto run with BMUZ_TEST=1): the engine presses ➤ Send to Claude itself — a POST to the real listener with the
// page's token, the values from the test answers — and waits for it to come back as SENT. Returns what to do next.
async function testPress($: any, sketch: string) {
  const got = new Promise<string>(res => { autoPress = res })
  // ("send:once": the first sketch card of the run gets that typed note instead of a press, whichever sketch it is)
  const once = ctx.cfg.testAnswers && typeof ctx.cfg.testAnswers['send:once'] === 'string' && !ctx.state.testNoted ? ctx.cfg.testAnswers['send:once'] : null
  if (once) { ctx.state = { ...ctx.state, testNoted: sketch }; await save($) }
  const values = once || (ctx.cfg.testAnswers && ctx.cfg.testAnswers[`send:${sketch}`]) || { now: { test: 1 }, presets: [] }
  // (F241 task 13: a test answer that is text is the creative's typed note instead of a press — "it missed the mark")
  if (typeof values === 'string') {
    autoPress = null
    const sw = E.sketchWaiting(ctx.state)
    const step = sw ? E.stepById(ctx.pipeline, sw.step) : null
    if (!sw || !step || !step.sends) return `carry on with no values for ${sketch}.`
    await journal($, { ev: 'answer', step: sw.step, via: 'test', text: values })
    const note = await sketchNote($, sw, step, values, !!(step.sends.missed && E.soundsMissed(values)))
    return `the creative typed: "${values}"\n${note}`
  }
  try {
    for (let i = 0; i < 50 && !(await readText($, `${ctx.dir}/.bmuz/send.js`)); i++) await $.clock.sleep(100)
    const at = JSON.parse(String((await readText($, `${ctx.dir}/.bmuz/send.js`)) || '').replace(/^[\s\S]*window\.BMUZ_SEND\s*=\s*/, '').replace(/;\s*$/, ''))
    const r: any = await $.http.fetch(`http://127.0.0.1:${at.port}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: at.token, sketch, values }), timeoutMs: 5000 })
    await journal($, { ev: 'send.test', sketch, status: r?.status ?? null })
    const text = await Promise.race([got, $.clock.sleep(10000).then(() => '')])
    if (text) return text
  } catch (err) {
    await journal($, { ev: 'send.test', sketch, error: String(err).slice(0, 200) })
  }
  autoPress = null
  return `the test press didn't come back. Carry on with no values for ${sketch}.`
}

// F235 task 4 (findings 8, 10, Sirius Smugglers 2026-11-14): "You said Here's the effort vs impact chart, on your project
// page now, but you never shared the link" · "the link isn't clickable" (a file:/// link isn't, in the terminal). A line
// that points at the project page opens the page in the creative's browser first (gdd.mjs page --open, as Ideate's page
// step does; a test run only says it would), once per step try, and its {link}, when it has one and Claude left it out,
// is the page's address with "(open in your browser now)". Returns the slots to render with.
let pageOpenedFor = ''
let pageOpenedOk = false

// F236 task 3 (Sirius Smugglers Design, 2026-11-15: the sketch's ready line was a bare file:/// link): a card whose
// "try" names a {file} — a page of this project, like a sketch — opens it in the creative's browser first (gdd.mjs open,
// once per step try and file; a test run only says it would; an auto run outside a test opens nothing), and {file} is
// its address with "(open in your browser now)" when that worked. Returns the slots to render with, or the refusal.
const filesOpened = new Map<string, boolean>()
async function fileSlots($: any, step: any, ids: string[], slots: any) {
  const wants = ids.some(id => {
    const l = ctx.script.lines[id]
    // (F241: or a say line that is a card on its own)
    const card = l && (l.kind === 'box' ? l.box.card : l.card)
    return card && /\{file\}/.test(Object.values(card).join(' '))
  })
  if (!wants || slots.file === undefined) return slots
  const rel = E.projectFile(slots.file)
  if (!rel || (await readText($, `${ctx.dir}/${rel}`)) === null) return `BMUZ engine: {file} must be a file in this project, as its path from the project folder (like ".planning/research/sketches/S01-name.html"): "${String(slots.file).slice(0, 120)}" isn't.`
  // (F241: a sketch page made before F241 gets its ➤ Send to Claude button before it opens)
  if (step.sends && ids.includes(step.sends.wait)) {
    try {
      const ran: any = await $.process.run(['node', `${ctx.root}/scripts/design.mjs`, 'send-kit', rel], { cwd: ctx.dir, timeoutMs: 30000 })
      if (ran?.exitCode !== 0) await journal($, { ev: 'send.kit', step: step.id, file: rel, ok: false, said: String(ran?.stdout ?? '').trim().slice(0, 200) })
    } catch (err) {
      await journal($, { ev: 'send.kit', step: step.id, file: rel, ok: false, said: String(err).slice(0, 200) })
    }
  }
  // (F241 task 12, L1: the page opens before its card every time it is new to them — a rebuilt sketch is opened again)
  const key = `${step.id}#${ctx.state.retries[step.id] || 0}#${rel}#${E.textSha((await readText($, `${ctx.dir}/${rel}`)) ?? '')}`
  const test = ctx.auto ? (await envValue($, 'BMUZ_TEST')) === '1' : false
  if (!filesOpened.has(key) && (!ctx.auto || test)) {
    filesOpened.set(key, false)
    try {
      const ran: any = await $.process.run(['node', `${ctx.root}/scripts/gdd.mjs`, 'open', rel], { cwd: ctx.dir, timeoutMs: 30000 })
      const ok = ran?.exitCode === 0 && /opened|would open/.test(String(ran?.stdout ?? ''))
      filesOpened.set(key, ok)
      await journal($, { ev: 'page.open', step: step.id, file: rel, ok, said: String(ran?.stdout ?? '').trim().slice(0, 200) })
    } catch (err) {
      await journal($, { ev: 'page.open', step: step.id, file: rel, ok: false, said: String(err).slice(0, 200) })
    }
  }
  return { ...slots, file: `${E.fileLink(`${ctx.dir}/${rel}`)}${filesOpened.get(key) ? ' (open in your browser now)' : ''}` }
}

async function pageSlots($: any, step: any, ids: string[], slots: any) {
  if (!ids.some(id => E.pointsAtPage(ctx.script, id))) return slots
  const key = `${step.id}#${ctx.state.retries[step.id] || 0}`
  let opened = pageOpenedFor === key && pageOpenedOk
  if (pageOpenedFor !== key && !ctx.auto) {
    pageOpenedFor = key // (tried once per step try, whatever came of it)
    pageOpenedOk = false
    try {
      const ran: any = await $.process.run(['node', `${ctx.root}/scripts/gdd.mjs`, 'page', '--open'], { cwd: ctx.dir, timeoutMs: 30000 })
      opened = ran?.exitCode === 0 && /opened|would open/.test(String(ran?.stdout ?? ''))
      pageOpenedOk = opened
      await journal($, { ev: 'page.open', step: step.id, ok: opened, said: String(ran?.stdout ?? '').trim().slice(0, 200) })
    } catch (err) {
      await journal($, { ev: 'page.open', step: step.id, ok: false, said: String(err).slice(0, 200) })
    }
  }
  // (F235 task 8: a box's {link} is in its question — define.scope.chart.here is a box now)
  const needsLink = ids.some(id => {
    const l = ctx.script.lines[id]
    // (F236: or in its card)
    return /\{link\}/.test(String((l && (l.kind === 'box' ? [l.box.question, ...Object.values(l.box.card || {})].join(' ') : l.text)) || ''))
  })
  if (!needsLink || (typeof slots.link === 'string' && slots.link.trim())) return slots
  return { ...slots, link: `${E.fileLink(`${ctx.dir}/.planning/project-page.html`)}${opened ? ' (open in your browser now)' : ''}` }
}

// ---- Stepping in (F215 task 3): a bug report is a side trip; the step it interrupts keeps its record ----
// The report goes into .planning/BUGS.md (bugs.mjs, committed "Bug B004: …" when the project is a git repository), the
// script's line comes back to be said word for word, and the step carries on where it was: nothing in its state moves
// (results, retries, the lines said, its open question). A fix-now bug (P0, blocks this step, a minutes-long fix) runs
// the bug pipeline at this turn's end, then comes back here.
async function bugTool($: any, e: any) {
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  const talkOpen = !!step && step.kind === 'talk' && ctx.state.status === 'working'
  stepInTurn = true
  if (e.ask === true) {
    // (the one question at most: how often. Only inside a talk step, where a question box may be asked)
    const r = E.renderLine(ctx.script, 'bug.often', {})
    if (ctx.auto || r.error || !talkOpen) return { result: JSON.stringify({ then: `No question here${ctx.auto ? ' (auto run: nobody to ask)' : ''}: report it now with what you have ("often": "not sure").` }) }
    // (F247: asked in BMUZ's own card, over the step's; its answer comes back with what to do — stepinCard)
    await openCard($, E.cardFrom([r], { step: step.id, kind: 'stepin', stepin: 'bug.often' }))
    await journal($, { ev: 'stepin.box', during: step.id, line: 'bug.often' })
    return { result: JSON.stringify({ card: [r.box.header], then: `${E.CARD_THEN} Then report the bug with ${E.BUG_TOOL}.` }) }
  }
  const report = { title: e.title, level: typeof e.level === 'string' ? e.level.trim().toUpperCase() : e.level, steps: e.steps, expected: e.expected, actual: e.actual, often: e.often, evidence: e.evidence, now: e.now }
  // F235 task 1 (finding 13): BMUZ's own bug goes on BMUZ's list, never the game's, and is never fixed in the game's folder
  const engine = E.isEngineBug(ctx.pipeline.id, e.engine)
  // (F241 task 12, L7: BMUZ's own bug line names what BMUZ failed to do — "it couldn't take a 'rework it' answer" — so the
  // creative never reads their own feedback as the bug)
  const failed = String(e.failed ?? '').replace(/\s+/g, ' ').trim().replace(/^(bmuz |it )?(couldn'?t|could not|can'?t|cannot|failed to) /i, '').replace(/[.]+$/, '')
  if (engine && !failed) return { deny: `BMUZ engine: BMUZ's own bug says what BMUZ failed to do: add "failed": "<what BMUZ couldn't do, in a few plain words, like: take a 'rework it' answer>" (never the creative's feedback as the bug).` }
  let now = !engine && E.isFixNow(report)
  // A fix run already going on takes a new bug in order; a running helper can't be stopped for it.
  if (now && ctx.side) now = false
  if (now && step && step.kind === 'flow' && ctx.state.status === 'working') {
    return { deny: `BMUZ engine: the "${step.id}" helpers are still working, so nothing can be fixed now. Report it without "now"; it is fixed after this step ("bmuz bug").` }
  }
  const where = E.placeWords(ctx.pipeline, ctx.state)
  const ran = await runBugs($, ['add', JSON.stringify({ report, where, ...(engine ? { engine: true } : {}) })])
  if (!ran.ok) {
    await journal($, { ev: 'deviation', step: ctx.state.current ?? null, tool: E.BUG_TOOL, agentId: null, why: `not logged: ${ran.say || ran.text}` })
    return { deny: `BMUZ engine: the bug wasn't logged: ${ran.say || ran.text}. Fix the report and call ${E.BUG_TOOL} again.` }
  }
  const sprint = engine ? '' : E.sprintFeature((await readText($, `${ctx.dir}/.planning/SPRINT.md`)) ?? '')
  const when = engine ? '' : ctx.side ? `after ${ctx.side.bug}` : E.bugWhen(ctx.pipeline, ctx.state, sprint)
  const line = E.renderLine(ctx.script, engine ? 'bug.engine' : now ? 'bug.now' : 'bug.logged', { bug: ran.bug, when, ...(engine ? { failed } : {}) })
  if (line.error) return { deny: `BMUZ engine: ${line.error}` }
  await journal($, { ev: 'bug', id: ran.id, level: report.level, now, step: ctx.state.current ?? null, place: where, commit: ran.commit ?? null, ...(engine ? { engine: true } : {}) })
  await journal($, { ev: 'line', step: ctx.state.current ?? null, line: line.id, kind: 'say', text: line.text })
  const sid = ctx.state.current || ''
  if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
  turnSaid.lines.push({ id: line.id, text: line.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
  await markActive($)
  let then = 'Write exactly the "say" text now, as text in your reply.'
  if (now) {
    pendingFix = { id: ran.id, sweep: [] }
    then += ' Then end your turn: the engine starts the fix itself, and comes back to this step after it.'
  } else {
    // (the report came as the answer to a question box, or to an open free question: that question is asked again; a step
    // this window never started is left for "bmuz go" — F229 review item 9, the research step-in's fix, shared)
    then += ` Then ${carryOnWords('the bug')}`
  }
  return { result: JSON.stringify({ say: line.text, id: ran.id, then }) }
}

// F216: a new idea mid-loop goes on the roadmap's Ideas (sprint.mjs idea, the GDD's Ideas for Later too) and the step
// carries on where it was; the script's line comes back to be said word for word. Nothing in the step's state moves.
async function ideaTool($: any, e: any) {
  const words = String(e.idea ?? '').replace(/\s+/g, ' ').trim()
  if (!words) return { deny: 'BMUZ engine: give the idea in a few words: {"idea": "..."}' }
  stepInTurn = true
  const ran = await runSprint($, ['idea', words])
  if (!ran.ok) return { deny: `BMUZ engine: the idea wasn't noted: ${ran.text}` }
  const line = E.renderLine(ctx.script, 'develop.idea', { idea: words })
  if (line.error) return { deny: `BMUZ engine: ${line.error}` }
  await journal($, { ev: 'idea', idea: words, step: ctx.state.current ?? null })
  await journal($, { ev: 'line', step: ctx.state.current ?? null, line: line.id, kind: 'say', text: line.text })
  const sid = ctx.state.current || ''
  if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
  turnSaid.lines.push({ id: line.id, text: line.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  const talkOpen = !!step && step.kind === 'talk' && ctx.state.status === 'working'
  return { result: JSON.stringify({ say: line.text, then: `Write exactly the "say" text now, as text in your reply.${talkOpen ? ` Then carry on with step "${step.id}" exactly where it was.` : ' Then end your turn.'}` }) }
}

// ---- F234: "already decided" and "reopen" (step-ins) ----
// "Already decided" settles exactly the question just asked (Muzzy's rule 1): its fields get a decided record and a
// "Fixed: … (you said it's already decided)" line in their chapter (fields.mjs), the must for that line is met, and the
// step carries on. Nothing after it is marked.
// F235 task 5 (finding 1, Sirius Smugglers rerun 3: "ignore the other tabs in the rules regarding the secret sabateuer
// mode. it just doesn't work. i'm abandoning it" at Sketches → nothing recorded; the GDD still listed the mode as Open
// and its rule as Fixed). A decision or a cut said in passing goes into the GDD at once (gdd.mjs decision: Won't and
// Decisions, the rule struck, the open question answered); the step carries on where it was, nothing in its state moves.
async function decisionTool($: any, e: any) {
  const decision = String(e.decision ?? '').replace(/\s+/g, ' ').trim()
  if (!decision) return { deny: 'BMUZ engine: give "decision": what was decided, in a few words.' }
  stepInTurn = true
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  // (F242: "chapters", the ones it touches: their items wait for the record check, queued by gdd.mjs decision)
  const chapters = (Array.isArray(e.chapters) ? e.chapters : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= 14)
  // (F246: "replaces", the Decision it corrects (its id, or its words matched to exactly one): marked replaced in place,
  // and every copy of the old rule waits for the record check)
  const replaces = typeof e.replaces === 'string' && e.replaces.trim() ? e.replaces.replace(/\s+/g, ' ').trim() : undefined
  const payload = { decision, said: e.said, cut: e.cut === true || e.cut === 'true', rule: e.rule, answers: e.answers, chapters, ...(replaces ? { replaces } : {}), step: step ? step.id : 'step-in', stage: E.stageOf(ctx.pipeline.id)?.name ?? ctx.pipeline.id }
  let ran: any = null
  try {
    ran = await $.process.run(['node', `${ctx.root}/scripts/gdd.mjs`, 'decision', JSON.stringify(payload)], { cwd: ctx.dir, timeoutMs: 60000 })
  } catch (err) {
    return { deny: `BMUZ engine: it wasn't written down: ${String(err).slice(0, 200)}` }
  }
  let out: any = null
  try { out = JSON.parse(String(ran?.stdout ?? '').trim().split('\n').pop() || '{}') } catch (err) { out = null }
  // (F246: a refused "replaces" names the Decisions it could be, with their ids: room for them)
  if (!out || !out.ok) return { deny: `BMUZ engine: it wasn't written down: ${String((out && out.say) || ran?.stdout || '').trim().slice(0, 700)}` }
  const r = E.renderLine(ctx.script, 'any.noted', { decision: decision.replace(/[.]+$/, '') })
  if (r.error) return { deny: `BMUZ engine: ${r.error}` }
  await journal($, { ev: 'decision', step: step ? step.id : null, ...payload, added: out.added ?? null, ...(out.replaced ? { replaced: out.replaced, by: out.by ?? null } : {}) })
  await journal($, { ev: 'line', step: ctx.state.current ?? null, line: r.id, kind: 'say', text: r.text })
  const sid = ctx.state.current || ''
  if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
  turnSaid.lines.push({ id: r.id, text: r.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
  // (F242: what it put in the record waits for rulings: named now, so they're ruled before the step ends)
  const waiting = await recordPending($)
  // (review fix 12: an "answers" id that isn't an open question any more is said, never passed over)
  const stale = (out.stale ? ` Note: ${String(out.stale).slice(0, 300)}. If it answers another open question, call ${E.DECISION_TOOL} again with that question's id.` : '')
    + (out.replaced ? ` ${out.replaced} is marked replaced in the GDD's Decisions (struck, never deleted); every other place the old rule is written waits below as a copy to rule.` : '')
  const rule = waiting.length ? `${stale} The record check now waits for your ruling on these (${E.RECORD_TOOL}, before the step can end):\n${E.recordLines(waiting)}\nThen` : `${stale} Then`
  return { result: JSON.stringify({ say: r.text, then: `Write exactly the "say" text now, as text in your reply.${rule} ${carryOnWords('the decision')}` }) }
}

async function decidedTool($: any, e: any) {
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  if (!step || step.kind !== 'talk' || ctx.state.status !== 'working' || !step.lines) return { deny: 'BMUZ engine: no talk step is asking anything now, so nothing is settled. Carry on.' }
  const which = String(e.field ?? '').trim()
  const target = E.decidedTarget(step, ctx.state, String(e.line ?? '').trim(), which === '?' ? '' : which)
  if (target.error) return { deny: `BMUZ engine: ${target.error}.` }
  // (headless ideate-decided-box: "the core loop is …" as the answer read "the core loop is already decided (the core
  // loop is …)": the answer's own "<what> is" is left out)
  const answer = E.decidedWords(String(e.answer ?? ''), target.fields.length === 1 ? target.fields[0].what : '')
  // (review fix 1, rule 1: that question asks several answers; "already decided" settles one, so which one — from
  // their words when they say it, else one short question — never all of them)
  if (target.several && which !== '?') {
    const names = target.fields.map((f: any) => `"${f.field}" (${f.what})`).join(', ')
    return { deny: `BMUZ engine: that question (${target.line}) asks several answers: ${names}. "Already decided" settles exactly one. Call ${E.DECIDED_TOOL} again with "field": "<the one their words are about>" and "answer". If their words don't say which, call it with "field": "?" and the engine gives you one short question to ask.` }
  }
  if (target.several) {
    const r = E.renderLine(ctx.script, 'any.decided.which', { options: E.orList(target.fields.map((f: any) => f.what.charAt(0).toLowerCase() + f.what.slice(1))) })
    if (r.error) return { deny: `BMUZ engine: ${r.error}` }
    const names = target.fields.map((f: any) => `"${f.field}" (${f.what})`).join(', ')
    // (F247: written as a card, it is asked in the card; their typed answer comes back for your ruling)
    if (r.kind === 'box' && !ctx.auto) {
      await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'box', box: r.box })
      // (review fix 7: a step-in's card — it goes over the step's card, which comes back when this is answered)
      await openCard($, { ...E.cardFrom([r], { step: step.id, kind: 'stepin', stepin: 'decided' }), decided: { line: target.line, names } })
      return { result: JSON.stringify({ card: [r.box.header], then: `${E.sayNext(r, false)} Their answer names the one (${names}): then call ${E.DECIDED_TOOL} again with that "field", "line": "${target.line}" and "answer". The others are still asked.` }) }
    }
    if (!ctx.auto) ctx.state = { ...ctx.state, ask: { step: step.id, line: 'any.decided.which', text: r.text } }
    await journal($, { ev: 'line', step: step.id, line: 'any.decided.which', kind: 'free', text: r.text })
    if (turnSaid.step !== step.id) turnSaid = { step: step.id, lines: [] }
    turnSaid.lines.push({ id: 'any.decided.which', text: r.text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
    await save($)
    return { result: JSON.stringify({ say: r.text, then: `Write exactly the "say" text as your whole reply and end your turn. Their next message names the one (${names}): then call ${E.DECIDED_TOOL} again with that "field", "line": "${target.line}" and "answer". The others are still asked.` }) }
  }
  if (!answer) {
    // (their words and the design document don't say what was decided: ask it, one free line, never a guess)
    const r = E.renderLine(ctx.script, 'any.decided.what', {})
    if (r.error) return { deny: `BMUZ engine: ${r.error}` }
    if (r.kind === 'box' && !ctx.auto) {
      await journal($, { ev: 'line', step: step.id, line: r.id, kind: 'box', box: r.box })
      await openCard($, { ...E.cardFrom([r], { step: step.id, kind: 'stepin', stepin: 'decided' }), decided: { line: target.line } })
      return { result: JSON.stringify({ card: [r.box.header], then: `${E.sayNext(r, false)} Their answer says what was decided: then call ${E.DECIDED_TOOL} again with it as "answer" and "line": "${target.line}".` }) }
    }
    const text = r.kind === 'box' ? r.box.question : r.text
    if (!ctx.auto) ctx.state = { ...ctx.state, ask: { step: step.id, line: 'any.decided.what', text } }
    await journal($, { ev: 'line', step: step.id, line: 'any.decided.what', kind: 'free', text })
    if (turnSaid.step !== step.id) turnSaid = { step: step.id, lines: [] }
    turnSaid.lines.push({ id: 'any.decided.what', text, ...(e.tool_use_id ? { at: String(e.tool_use_id) } : {}) })
    await save($)
    return { result: JSON.stringify({ say: text, then: `Write exactly the "say" text as your whole reply and end your turn. Their next message says what was decided: then call ${E.DECIDED_TOOL} again with it as "answer" and "line": "${target.line}".` }) }
  }
  const wrote: string[] = []
  for (const f of target.fields) {
    const ran = await $.process.run(['node', `${ctx.root}/scripts/fields.mjs`, 'decided', f.field, String(f.chapter), step.id, answer], { cwd: ctx.dir, timeoutMs: 60000 })
    if (ran.exitCode !== 0) return { deny: `BMUZ engine: couldn't write it down: ${String(ran.stdout || ran.stderr || '').trim().slice(0, 200)}` }
    wrote.push(f.field)
  }
  const what = target.fields.length ? target.fields.map((f: any) => f.what.charAt(0).toLowerCase() + f.what.slice(1)).join(' and ') : 'that'
  const r = E.renderLine(ctx.script, 'any.decided', { what, answer: answer.replace(/[.]+$/, '') })
  if (r.error) return { deny: `BMUZ engine: ${r.error}` }
  // (review fix 1: the step's plan knows the answer is there now; the question counts as said only once every answer it
  // asks is there — one of six settled leaves the box to ask again for the rest)
  const plan = ctx.state.asked && ctx.state.asked[step.id]
  let rest: any[] = []
  if (plan && Array.isArray(plan.fields)) {
    const fields = plan.fields.map((f: any) => (wrote.includes(f.field) ? { ...f, status: 'there', why: `you said it's already decided: ${answer.replace(/[.]+$/, '')}`, here: true } : f))
    ctx.state = { ...ctx.state, asked: { ...ctx.state.asked, [step.id]: { ...plan, fields } } }
    rest = fields.filter((f: any) => f.line === target.line && f.status !== 'there' && f.status !== 'path')
  }
  const had = ctx.state.said && ctx.state.said.step === step.id ? ctx.state.said.lines : []
  ctx.state = { ...ctx.state, said: { step: step.id, lines: rest.length ? had.filter((l: string) => l !== target.line) : [...new Set([...had, target.line])] } }
  await journal($, { ev: 'decided', step: step.id, line: target.line, fields: wrote, answer, ...(rest.length ? { open: rest.map((f: any) => f.field) } : {}) })
  // (F247: the question was on BMUZ's card — settled now, so the card moves on (or goes), and a reply of theirs held
  // for the ruling on it is no longer waiting)
  const held = E.cardHeld(ctx.state)
  if (!rest.length && held && held.kind === 'step' && held.step === step.id) {
    const settled = E.cardSettle(held, target.line, answer)
    if (settled !== held) {
      const reply = ctx.state.reply && Array.isArray(ctx.state.reply.lines) && ctx.state.reply.lines.includes(target.line) ? { reply: null } : {}
      ctx.state = { ...ctx.state, card: settled, ...reply }
      await journal($, { ev: 'card.settled', step: step.id, line: target.line })
    }
  }
  await journal($, { ev: 'line', step: step.id, line: 'any.decided', kind: 'say', text: r.text })
  if (turnSaid.step !== step.id) turnSaid = { step: step.id, lines: [] }
  turnSaid.lines = [...turnSaid.lines.filter(l => l.id !== 'any.decided'), { id: 'any.decided', text: r.text }]
  await save($)
  const then = rest.length
    ? `Write exactly the "say" text. Only that one answer is settled: the same question ("${target.line}") still asks ${rest.map((f: any) => f.what.charAt(0).toLowerCase() + f.what.slice(1)).join(', ')}, so ask it again for those (say "${target.line}" again), then carry on.`
    : `Write exactly the "say" text, then carry on with this step's next question (only that one question is settled; take "${answer}" as their answer to it in the result).`
  return { result: JSON.stringify({ say: r.text, then }) }
}

// "reopen <n>" at the stage's end: that step runs again with every question asked, then the stage's end again.
async function doReopen($: any, which: string) {
  const items = E.skipItems(ctx.pipeline, ctx.state)
  if (!items.length) return { error: 'nothing was left out in this stage, so there is nothing to reopen' }
  const id = E.reopenTarget(items, which)
  if (!id) return { error: `"${which}" isn't on the list (${items.map((i: any) => `${i.n}. ${i.what}`).join('; ')})` }
  const busy = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  if (busy && busy.kind === 'flow' && ctx.state.status === 'working') return { error: `the "${busy.id}" helpers are still working; say it again once they're done` }
  const out = E.reopenStep(ctx.pipeline, ctx.state, id)
  if (out.error) return { error: out.error }
  const step = E.stepById(ctx.pipeline, id)
  const r = E.renderLine(ctx.script, 'any.reopen', { title: step.title || step.description || id })
  if (r.error) return { error: r.error }
  ctx.state = out.state
  await journal($, { ev: 'reopen', step: id, dropped: out.dropped, which })
  await save($)
  pending = 'advance'
  return { line: r }
}

async function reopenTool($: any, e: any) {
  const out = await doReopen($, String(e.which ?? ''))
  if (out.error) return { deny: `BMUZ engine: ${out.error}.` }
  quietTurn = true
  await journal($, { ev: 'line', step: null, line: 'any.reopen', kind: 'say', text: out.line.text })
  turnSaid = { step: '', lines: [{ id: 'any.reopen', text: out.line.text }] }
  return { result: JSON.stringify({ say: out.line.text, then: 'Write exactly the "say" text as your whole reply and end your turn: the engine starts that step itself.' }) }
}

// ---- F229: research, callable anywhere ----
// The creative's "what's the research say about this?" at any moment: the research flow runs in the background, the step
// carries on exactly where it was (nothing in state.json moves), one research at a time; while a step's own helpers work
// it waits for them. When it's back, the script's line with 3 short lines from the report; the creative's answer to
// "Does it change anything?" is noted for the step it came from (the step's next turn reads it), never a menu.
async function loadResearch($: any) {
  let j: any = null
  try { j = JSON.parse((await readText($, `${ctx.dir}/.bmuz/research.json`)) ?? 'null') } catch (err) { j = null }
  research = j && typeof j === 'object' ? { now: j.now ?? null, notes: Array.isArray(j.notes) ? j.notes : [], sayNext: Array.isArray(j.sayNext) ? j.sayNext : [] } : { now: null, notes: [], sayNext: [] }
  // (a research started in another window — or an auto run that has ended — can't report back here: its helpers belonged
  // to that session. Review fix 5: the creative is told so plainly at the next chance, not only the journal.)
  const n = research.now
  if (n && n.session !== ctx.sessionId && ['waiting', 'launching', 'running'].includes(n.status)) {
    await journal($, { ev: 'research.lost', question: n.question, status: n.status, why: 'it was started in another window' })
    research.now = null
    research.sayNext = [...research.sayNext, { line: 'research.lost', slots: { question: n.question, why: 'when the window closed' } }]
    await saveResearch($)
  }
}
// Lines the creative is still owed about their research (it didn't start; it stopped when a window closed), said at the
// next chance: the words for Claude, or null. Journaled and checked word for word at that turn's end.
async function sayNextNote($: any) {
  const owed = Array.isArray(research.sayNext) ? research.sayNext : []
  if (!owed.length) return null
  research.sayNext = []
  await saveResearch($)
  const texts: string[] = []
  let box: any = null
  for (const o of owed) {
    // (F235 task 11: research.lost's "Ask again?" is a box, asked after any words owed with it)
    const line: any = await stepInQuestion($, o.line, o.slots || {})
    if (line.error) await journal($, { ev: 'deviation', step: ctx.state.current ?? null, tool: null, agentId: null, why: `a research line owed to the creative couldn't be said: ${line.error}` })
    else if (line.box) box = line.box
    else texts.push(line.text)
  }
  if (!texts.length && !box) return null
  const words = texts.length ? `write this to the creative word for word, as its own paragraph:\n\n${texts.join('\n\n')}\n\n` : ''
  const ask = box ? `BMUZ's own card asks "${box.question}" above the chat box: write nothing of it; their answer comes back with what to do.\n\n` : ''
  return `BMUZ engine: before anything else, ${words}${words && ask ? 'Then ' : ''}${ask}`
}
// F235 task 11 (Muzzy: "whenever you are asking questions… put it in a question box"): a step-in line that asks
// (research.found, research.lost) is a box. In a live window it is handed to Claude to ask exactly, kept apart from the
// step's own boxes like the bug's "how often" (dropped at the turn's end if never asked: the next chat message still
// answers it, as before); in an auto run nobody answers, so its words are said and checked word for word, as before.
async function stepInQuestion($: any, id: string, slots: any) {
  const r = E.renderLine(ctx.script, id, slots)
  if (r.error || r.kind !== 'box' || ctx.auto) return stepInLine($, id, slots)
  // (F235 review fix: one step-in at a time — a step-in card already up, like the bug's "how often" or another "Ask
  // again?", is never replaced; this line is said in words instead, and their next chat message answers it, as before)
  const up = E.cardHeld(ctx.state)
  if (up && up.kind === 'stepin') return stepInLine($, id, slots)
  // (F247: asked in BMUZ's own card, over the step's card if one is up)
  await openCard($, E.cardFrom([r], { step: ctx.state.current ?? null, kind: 'stepin', stepin: id, slots: E.shortSlots(slots) }))
  await journal($, { ev: 'stepin.box', during: ctx.state.current ?? null, line: id })
  return r
}
async function saveResearch($: any) {
  // (review fix 4: only the newest used notes are kept)
  const used = research.notes.filter((n: any) => n && n.used)
  if (used.length > E.KEEP_USED) {
    const drop = new Set(used.slice(0, used.length - E.KEEP_USED))
    research.notes = research.notes.filter((n: any) => !drop.has(n))
  }
  await $.fs.write(`${ctx.dir}/.bmuz/research.json`, JSON.stringify(research, null, 2))
}
async function runResearch($: any, args: string[]) {
  try {
    const ran: any = await $.process.run(['node', `${ctx.root}/scripts/research.mjs`, ...args], { cwd: ctx.dir, timeoutMs: 120000 })
    const out = String(ran?.stdout ?? '').trim()
    try { return JSON.parse(out.split('\n').pop() || '{}') } catch (err) { return { ok: false, why: out.slice(0, 300) || 'research.mjs said nothing' } }
  } catch (err) {
    return { ok: false, why: `research.mjs could not run (${String(err).slice(0, 160)})` }
  }
}
// A step-in line (journaled, and checked word for word at the turn's end like the step's own)
async function stepInLine($: any, id: string, slots: any) {
  const r = E.renderLine(ctx.script, id, slots)
  if (r.error) return r
  // (a box said as words — an auto run, nobody to answer — is its question)
  // (review fix: said as words, it carries no box, so a caller never asks it as one)
  const line = r.kind === 'box' ? { id: r.id, kind: 'say', text: r.box.question } : r
  await journal($, { ev: 'line', step: ctx.state.current ?? null, line: line.id, kind: 'say', text: line.text })
  const sid = ctx.state.current || ''
  if (turnSaid.step !== sid) turnSaid = { step: sid, lines: [] }
  turnSaid.lines = [...turnSaid.lines.filter(l => l.id !== line.id), { id: line.id, text: line.text }]
  return line
}
// (review fix 6) Is the creative's research in hand (launching or running)? One running past RESEARCH_STALE_MS never
// reported back: it is dropped (journaled, the creative told), so nothing waits on it forever.
async function researchBusy($: any) {
  const n = research.now
  if (!n || !['launching', 'running'].includes(n.status)) return false
  if (n.status === 'running' && n.at && (await $.clock.now()) - n.at > E.RESEARCH_STALE_MS) {
    await journal($, { ev: 'research.lost', question: n.question, status: n.status, why: 'it never reported back' })
    research.now = null
    research.sayNext = [...(research.sayNext || []), { line: 'research.lost', slots: { question: n.question, why: 'without reporting back' } }]
    await saveResearch($)
    researchEnded()
    return false
  }
  return true
}
// (review fix 6) The research is done or dropped: a flow step held back for it starts at this turn's end
function researchEnded() {
  if (!flowWaitsResearch) return
  flowWaitsResearch = false
  if (!pending) pending = 'resume'
}
// The step whose own helpers are working now, or null
function flowWorking() {
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  return step && step.kind === 'flow' && ctx.state.status === 'working' ? step : null
}
// After a step-in (research, a bug — review item 9 shares it): back to where the step was. what = what came in place of
// the step's answer.
function carryOnWords(what = 'the research question') {
  const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
  if (step && step.kind === 'talk' && ctx.state.status === 'working') {
    // (a step this window never started — one waiting from an earlier session — stays as it is until "bmuz go":
    // headless run 22:49, told to carry on, an auto run did the step and ran on through Design)
    if (talkStartedHere !== `${step.id}#${ctx.state.retries[step.id] || 0}`) return `end your turn: step "${step.id}" picks up exactly where it was when the creative says "bmuz go".`
    // (F247: BMUZ's card is still up with the step's question: it asks again by itself)
    if (E.cardOpen(ctx.state)) return `carry on with step "${step.id}" exactly where it was: BMUZ's card is still up with its question (${what} came in place of an answer), so ask nothing yourself; end your turn.`
    const again = askClosedThisTurn
    return `carry on with step "${step.id}" exactly where it was${again ? `: ${what} came in place of an answer, so ask the step's open question again, the way you asked it (a script line through say)` : ''}.`
  }
  if (step && ctx.state.status === 'waiting') return `end your turn: the gate "${step.id}" is still open and waits for the creative's answer.`
  return 'end your turn.'
}
function launchWords() {
  return `call the Workflow tool with name "${E.RESEARCH_FLOW}" and args ${JSON.stringify(research.now.args)} (it runs in the background: don't wait for it)`
}

async function researchTool($: any, e: any) {
  if (e.changed !== undefined) return researchChanged($, e)
  const question = String(e.question ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)
  if (!question) return { deny: 'BMUZ engine: give the creative\'s question in their words: {"question": "...", "about": "what it\'s about, from the step"}' }
  stepInTurn = true
  await markActive($)
  const reply = (line: any, then: string) => ({ result: JSON.stringify({ say: line.text, then: `Write exactly the "say" text now, as text in your reply. Then ${then}` }) })
  const now = research.now
  if (now && ['waiting', 'launching', 'running'].includes(now.status)) {
    const line = await stepInLine($, 'research.busy', { question: now.question })
    if (line.error) return { deny: `BMUZ engine: ${line.error}` }
    await journal($, { ev: 'research.busy', question, running: now.question })
    return reply(line, carryOnWords())
  }
  // (an earlier research the creative never answered: noted as it is, with no answer)
  if (now && now.status === 'asked') {
    research.notes.push({ pipeline: now.pipeline, step: now.step, question: now.question, out: now.out, found: now.found || [], answer: '' })
    await journal($, { ev: 'research.unanswered', question: now.question })
  }
  const day = new Date(await $.clock.now()).toISOString().slice(0, 10)
  let out = E.researchOut(question, day)
  for (let i = 2; (await $.fs.exists(`${ctx.dir}/${out}`)) && i < 50; i++) out = E.researchOut(question, day).replace(/\.md$/, `-${i}.md`)
  const about = String(e.about ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  const place = E.placeWords(ctx.pipeline, ctx.state)
  // (the game so far, for context: the GDD's opening, without the engine's markers)
  const game = ((await readText($, `${ctx.dir}/.planning/GDD.md`)) ?? '').split('\n').filter(l => !/^<!--/.test(l)).join(' ').replace(/\s+/g, ' ').slice(0, 1500)
  const args = { topic: 'question', brief: about ? `${question} (about: ${about})` : question, game, date: day, place, checker: `${ctx.root}/scripts/check-sources.mjs`, out }
  const base = { question, about, pipeline: ctx.pipeline.id, step: ctx.state.current ?? null, place, out, date: day, session: ctx.sessionId, args }
  const busy = flowWorking()
  if (busy) {
    research.now = { ...base, status: 'waiting' }
    await saveResearch($)
    await journal($, { ev: 'research.asked', question, out, step: base.step, waiting: busy.id })
    const line = await stepInLine($, 'research.wait', { helpers: busy.title || busy.id, question })
    if (line.error) return { deny: `BMUZ engine: ${line.error}` }
    return reply(line, 'end your turn: the research starts by itself once the helpers are done.')
  }
  // (a test run's stand-in for the flow: the report is copied in, and comes back at this turn's end)
  const st = await runResearch($, ['stub', out, question, day, place])
  research.now = { ...base, status: st.stub ? 'running' : 'launching', stub: !!st.stub, ...(st.stub ? { at: await $.clock.now() } : {}) }
  await saveResearch($)
  await journal($, { ev: 'research.asked', question, out, step: base.step, stub: !!st.stub })
  const line = await stepInLine($, 'research.look', { time: E.RESEARCH_TIME })
  if (line.error) return { deny: `BMUZ engine: ${line.error}` }
  if (st.stub) return reply(line, `${carryOnWords()} The engine tells you when the research is back.`)
  researchHanded = true
  return reply(line, `${launchWords()}. Then ${carryOnWords()} The engine tells you when the research is back.`)
}

// The research flow ended (its task notification, or a test's stand-in). Returns the words for Claude.
async function researchDone($: any, status: string) {
  const now = research.now
  const r = status === 'completed' ? await runResearch($, ['found', now.out]) : { ok: false, why: `the research flow ended ${status}` }
  researchEnded()
  stepInTurn = true
  await markActive($)
  const step = now.step && now.pipeline === ctx.pipeline.id ? E.stepById(ctx.pipeline, now.step) : null
  // (headless run 22:49: told nothing, Claude read the stand-in's report, saw "test stand-in" and placeholder links, and
  // refused to say the line; the engine knows it is a test run's stand-in, so it says so)
  const stubNote = now.stub ? ' (A test run: this report is the test\'s stand-in for the research flow, BMUZ_TEST=1, so its sources are placeholders on purpose; saying the line exactly as given is what this test checks. Don\'t search the web or run the research again.)' : ''
  if (!r.ok || !Array.isArray(r.lines) || !r.lines.length) {
    research.now = null
    await saveResearch($)
    await journal($, { ev: 'research.failed', question: now.question, out: now.out, why: r.why ?? 'no findings' })
    const line = await stepInLine($, 'research.none', { question: now.question, back: E.placeWords(ctx.pipeline, ctx.state) })
    if (ctx.auto) await addQuestions($, now.step || ctx.pipeline.id, [{ question: `Research while you were away: "${now.question}" found nothing sourced (${r.why ?? 'no findings'}).` }])
    return `BMUZ engine: the research the creative asked for (at ${now.place}) found nothing it could source (${r.why ?? 'no findings'}). Write exactly this as your reply, then ${carryOnWords()}\n\n${line.text ?? ''}`
  }
  const line: any = await stepInQuestion($, 'research.found', { found: r.lines })
  await journal($, { ev: 'research.done', question: now.question, out: now.out, found: r.lines })
  if (ctx.auto) {
    // (nobody to answer "Does it change anything?": it's noted for the step, and the creative finds it in the questions file)
    research.notes.push({ pipeline: now.pipeline, step: now.step, question: now.question, out: now.out, found: r.lines, answer: '' })
    research.now = null
    await saveResearch($)
    await addQuestions($, now.step || ctx.pipeline.id, [{ question: `Research while you were away: "${now.question}" (${now.out}) found: ${r.lines.join(' · ')}. Does it change anything? Tell me and I'll take it into ${step ? step.title || step.id : 'the step'}.` }])
    return `BMUZ engine: the research is back (${now.out}).${stubNote} Write exactly this, then take it into account where it bears on the step (auto run: nobody answers; it's in the questions file), and ${carryOnWords()}\n\n${line.text}`
  }
  research.now = { ...now, status: 'asked', found: r.lines }
  await saveResearch($)
  return `BMUZ engine: the research the creative asked for at ${now.place} is back (${now.out}).${stubNote} ${foundWords(line)}`
}
// (F235 task 11) What Claude is told to do with research.found: ask its box (live), else write it (an old script's line)
function foundWords(line: any) {
  if (line.box) return `BMUZ's own card asks "${line.box.question}" above the chat box: write nothing of it (one short line at most) and end your turn; their answer comes back with what to do.`
  return `Write exactly this as your whole reply, then end your turn: the creative's next message answers "Does it change anything?" (never offer options).\n\n${line.text ?? ''}`
}

// The creative's answer to "Does it change anything?": noted for the step it came from. Returns the note for Claude.
async function researchAnswer($: any, text: string, via = 'chat') {
  const now = research.now
  const note = { pipeline: now.pipeline, step: now.step, question: now.question, out: now.out, found: now.found || [], answer: text.slice(0, 2000) }
  research.notes.push(note)
  research.now = null
  await saveResearch($)
  await journal($, { ev: 'research.answer', step: now.step, question: now.question, via, text: text.slice(0, 2000) })
  const here = now.pipeline === ctx.pipeline.id && now.step && now.step === ctx.state.current
  const step = here ? E.stepById(ctx.pipeline, now.step) : null
  // (F235 task 11: from its question box, or their chat message)
  const what = via === 'box' ? `"${text.slice(0, 300)}", from its question box, is` : 'this message is'
  const head = `BMUZ engine: ${what} the creative's answer to the research's "Does it change anything?" (on "${now.question}": ${note.found.join(' · ')}).`
  if (step && step.kind === 'talk' && ctx.state.status === 'working') {
    // (taken into the step there and then: the note is used)
    note.used = true
    await saveResearch($)
    return `${head} Take it into step "${step.id}" and carry on exactly where it was: if it changes something, change that (nothing the creative didn't ask for); if its question was open, ask it again the way you asked it. Never offer a menu.`
  }
  // (review fix 1) The step it came from is finished — the usual case, research takes minutes — so a note it would
  // read only if it ran again would lose the change. What that step wrote (its files, and those of the steps that write
  // its results down) may be changed now, this turn only, journaled; the engine's line names the file that changed.
  const from = now.pipeline === ctx.pipeline.id && now.step ? E.stepById(ctx.pipeline, now.step) : null
  const files = from ? E.stepWrites(ctx.pipeline, from, vars()) : []
  note.used = true
  if (!files.length) {
    await saveResearch($)
    return `${head} The step it came from (${now.place}) is finished and wrote no file to change, so it's noted. Answer in one plain line, then ${carryOnWords()} Never offer a menu.`
  }
  research.tweak = { step: from.id, files, question: now.question, edited: [] }
  await saveResearch($)
  await journal($, { ev: 'research.tweak.open', step: from.id, files })
  return `${head} The step it came from (${now.place}) is finished. What it wrote: ${files.join(', ')}. If their answer asks for a change, make exactly that change now in those files (Edit; the engine lets you, this turn only), then call ${E.RESEARCH_TOOL} {"changed": "what changed, in a few words", "file": "<the file>"} and write the line it returns word for word. If it changes nothing, say so in one plain line. Never offer a menu. Then ${carryOnWords()}`
}

// (review fix 1) The research tool's {"changed", "file"}: a change made to a finished step's file for the creative's answer
async function researchChanged($: any, e: any) {
  const t = research.tweak
  const file = String(e.file ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  const rel = E.projectPath(ctx.dir, file) ?? file
  if (!t || !t.edited.includes(rel)) return { deny: `BMUZ engine: no change for the research's answer was made to ${file || 'that file'} this turn${t ? ` (the files: ${t.files.join(', ')})` : ''}.` }
  const line = await stepInLine($, 'research.changed', { file: rel, what: String(e.changed).replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '') })
  if (line.error) return { deny: `BMUZ engine: ${line.error}` }
  await journal($, { ev: 'research.changed', step: t.step, file: rel, what: String(e.changed).slice(0, 300) })
  research.tweak = null
  await saveResearch($)
  return { result: JSON.stringify({ say: line.text, then: `Write exactly the "say" text now, as text in your reply. Then ${carryOnWords()}` }) }
}

// F216 review fix 2a: the run tool. Only run.mjs's fixed list, in the project folder; the files a run changed (a
// package-lock.json, a screenshot) are recorded as the step's own, so the feature's commit takes them.
async function runTool($: any, e: any) {
  const what = String(e.what ?? '')
  if (!E.RUN_WHAT.includes(what)) return { deny: `BMUZ engine: "what" is one of ${E.RUN_WHAT.join(', ')}` }
  const args = what === 'test' ? (e.file ? [String(e.file)] : []) : what === 'screenshot' ? [String(e.url ?? ''), String(e.out ?? ''), String(e.size ?? '')] : []
  let ran: any
  try {
    ran = await $.process.run(['node', `${ctx.root}/scripts/run.mjs`, what, ...args], { cwd: ctx.dir, timeoutMs: E.HOST_RUN_MAX_MS })
  } catch (err) {
    return { result: `the run could not start: ${String(err).slice(0, 200)}` }
  }
  const out = String(ran?.stdout ?? '').trim()
  let last: any = {}
  try { last = JSON.parse(out.split('\n').pop() || '{}') } catch (err) { last = {} }
  const stepId = ctx.state.current
  if (stepId && Array.isArray(last.changed)) {
    const own = await readOwn($)
    const mine = own.steps[stepId] || {}
    for (const f of last.changed.map(String).filter((x: string) => E.isSafePath(x))) mine[f] = { after: E.textSha(await readText($, `${ctx.dir}/${f}`)), keys: null, created: !!(mine[f] && mine[f].created), run: true }
    own.steps[stepId] = mine
    await writeOwn($, own)
  }
  await journal($, { ev: 'run', step: stepId ?? null, what, args, exitCode: last.exitCode ?? ran?.exitCode ?? null, changed: last.changed ?? [] })
  return { result: out.split('\n').slice(0, -1).join('\n').slice(-4000) || '(no output)' }
}

// The creative did something (answered a box, closed it, typed a message): a talk step's stall clock starts again.

async function markActive($: any) {
  if (!ctx || ctx.state.status !== 'working') return
  ctx.state = { ...ctx.state, activeAt: await $.clock.now() }
  await save($)
}

async function watchdog($: any) {
  if (!ctx || ctx.broken || watchdogBusy) return
  watchdogBusy = true
  try {
    const limit = ctx.cfg.watchdogMs ?? ctx.pipeline.watchdogMs ?? 1200000
    const now = await $.clock.now()
    // The helper finished; its result is on the way. If it hasn't come in 5 minutes, it was lost: a stall after all.
    if (ctx.state.flow?.late && now - ctx.state.flow.late < 300000) return
    if (!E.isStalled(ctx.pipeline, ctx.state, now, limit)) return
    const step = E.stepById(ctx.pipeline, ctx.state.current)
    // A talk step's turn still running: a restart sent now would queue behind it and arrive whenever it ends (live
    // run: two hours later, after the creative had answered). Held, and judged again at that turn's end.
    if (step.kind === 'talk' && turnRunning) {
      if (!heldStall) {
        heldStall = { step: step.id, at: now }
        await journal($, { ev: 'watchdog.held', step: step.id, limitMs: limit })
      }
      return
    }
    // Each await below lets a step_done or a flow result finish the step; act only if it is still this try.
    const stillThisTry = () => ctx.state.current === step.id && ctx.state.status === 'working'
    await journal($, { ev: 'watchdog', step: step.id, limitMs: limit, taskId: ctx.state.flow?.taskId ?? null })
    $.ui.toast(`BMUZ watchdog: step ${step.id} ran past ${Math.round(limit / 1000)}s; stopping it`)
    // (a "late" mark past its 5 minutes skips the stop: the task already ended, its result never came)
    if (step.kind === 'flow' && ctx.state.flow?.taskId && !ctx.state.flow.late) {
      try {
        const stopped: any = await $.tool.call({ tool: 'TaskStop', task_id: ctx.state.flow.taskId } as any)
        const said = String(stopped.text ?? stopped.result ?? '')
        if (!stillThisTry()) return
        // Run 9's race: the helper finished as the watchdog fired. Its result is on the way; no failed try.
        if (E.taskAlreadyEnded(said)) {
          ctx.state = { ...ctx.state, flow: { ...ctx.state.flow, late: now } }
          await journal($, { ev: 'watchdog.late', step: step.id, text: said.slice(0, 160) })
          await save($)
          return
        }
        await journal($, { ev: 'watchdog.stopped', step: step.id, deny: stopped.deny ?? null, text: said.slice(0, 160) })
      } catch (err) {
        await journal($, { ev: 'watchdog.stop-failed', step: step.id, why: String(err).slice(0, 200) })
      }
    }
    if (!stillThisTry()) return
    await restartStalled($, step, limit)
  } finally {
    watchdogBusy = false
  }
}

// A stalled step: a failed try, then (retries left) started again.
async function restartStalled($: any, step: any, limit: number) {
  const next = await settle($, step, { ok: false, why: `stalled past ${Math.round(limit / 1000)}s (watchdog)` }, null)
  // (F216: an auto run's feature run that BLOCKED goes back to Develop's loop now: no turn end is coming to do it)
  if (next === 'stop' && pending === 'advance' && !turnRunning) {
    pending = null
    try { await advance($, false) } catch (err) { await journal($, { ev: 'watchdog.restart-failed', step: step.id, why: String(err).slice(0, 200) }) }
    return
  }
  if (next === 'retry') {
    ctx.state = { ...ctx.state, current: step.id, status: 'idle' }
    await save($)
    try {
      await advance($, false)
    } catch (err) {
      await journal($, { ev: 'watchdog.restart-failed', step: step.id, why: String(err).slice(0, 200) })
    }
  }
}

// At a turn's end: a stall held while it ran restarts the step now, unless the creative answered meanwhile, the step
// moved on, or its ask for links is open (then it's dropped). Returns true when it restarted the step.
async function judgeHeldStall($: any) {
  const h = heldStall
  heldStall = null
  if (!h || !ctx) return false
  const limit = ctx.cfg.watchdogMs ?? ctx.pipeline.watchdogMs ?? 1200000
  const now = await $.clock.now()
  const step = E.stepById(ctx.pipeline, ctx.state.current)
  const same = step && step.id === h.step && ctx.state.status === 'working'
  if (!same || !E.isStalled(ctx.pipeline, ctx.state, now, limit)) {
    await journal($, { ev: 'watchdog.dropped', step: h.step, why: !same ? 'the step moved on' : 'the creative answered (or the ask is open)' })
    return false
  }
  await journal($, { ev: 'watchdog', step: step.id, limitMs: limit, taskId: null })
  $.ui.toast(`BMUZ watchdog: step ${step.id} ran past ${Math.round(limit / 1000)}s; stopping it`)
  await restartStalled($, step, limit)
  return true
}

// The step_done tool, the commands and the timers: once per session start (or at "bmuz new" mid-session).
async function armSession($: any) {
  await registerAll($)
  $.clock.every(ctx.cfg.watchdogTickMs ?? 15000, () => { watchdog($) })
  $.clock.every(1000, () => { showBand($).catch(() => {}) })
  // (F241: a sketch still waiting from before — a reload, a new window — gets its listener back; it takes the old one's
  // port over. Review 7: with nothing waiting, a listener left behind — a reload loses the module's own record of it — is
  // asked to quit, and send-wait.json names nothing.)
  const w = E.sketchWaiting(ctx.state)
  if (!ctx.auto && w) {
    waitFile = w.sketch
    startListener($, ctx.state.current)
  } else if (!w && (await $.fs.exists(`${ctx.dir}/.bmuz/send.json`))) {
    let rec: any = {}
    try { rec = JSON.parse((await readText($, `${ctx.dir}/.bmuz/send.json`)) || '{}') } catch (err) { rec = {} }
    await quitListener($, rec.port, rec.token)
    if (await $.fs.exists(`${ctx.dir}/.bmuz/send-wait.json`)) await writeWaitFile($, '')
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    lastBand = ''
    turnRunning = false
    heldStall = null
    sessionInteractive = (e as any).isInteractive === true
    sessionAuto = false
    flowAskedHere = ''
    pendingFix = null
    stepInTurn = false
    talkStartedHere = ''
    stepIns = { key: '', n: 0 }
    research = { now: null, notes: [] }
    researchHanded = false
    flowWaitsResearch = false
    const ok = await startEngine($)
    if (!ctx) return r
    // Commands and timers exist even when the start failed, so /bmuz-doctor is there to get it going.
    await armSession($)
    if (!ok) return r
    if (ctx.movedOn) await journal($, { ev: 'stage.moved-on', from: ctx.movedOn, why: 'bmuz.json named another stage and the last one was finished: its record is kept in .bmuz/stages/' })
    // What kind of session this is, for the record (and the doctor): an unattended run must be known as one.
    await journal($, { ev: 'session', interactive: ctx.interactive, canAsk: ctx.canAsk, auto: ctx.auto, fields: Object.fromEntries(Object.entries(e as any).filter(([, v]) => typeof v !== 'object')) })
    // A window closed at a gate used to look like a clean stop (live check L2); only a clean end counts as one now.
    if (E.diedLastTime(ctx.lock, ctx.sessionId)) {
      await journal($, { ev: 'crash.detected', lockStep: ctx.lock.step, lockStatus: ctx.lock.status, lockSession: ctx.lock.session, endReason: ctx.lock.endReason ?? null })
    }
    if (ctx.rebuilt) await journal($, { ev: 'doctor.rebuilt', why: ctx.rebuilt.slice(1), state: ctx.state })
    if (ctx.baseline) await journal($, { ev: 'baseline', why: 'the journal was empty; this state file is the starting point', state: ctx.state })
    // F241 core first (2026-12-06): a step made current on an older pipeline that now needs a step that hasn't run (Design's
    // order of work, now after the core loop) is put back between steps; the steps it needs run first, finished work stays.
    // (review, main's ruling: steps a newer pipeline put in under finished work count as done, journaled as a wrap so the
    // rebuild ends the same; the project never goes back into work it already passed)
    const old = E.settleOld(ctx.pipeline, ctx.state)
    if (old) {
      await journal($, { ev: 'wrap', step: ctx.state.current ?? null, skipped: old.skipped, empties: old.empties, why: 'made on an older pipeline: these steps were added under work already finished, so they count as done' })
      ctx.state = old.state
    }
    // F242 review fix 13: a stage resumed with no whole-GDD check on record for it (Sirius Smugglers, past Design's start
    // when the check came in) runs its sweep and table steps once more, before the next step; state.recordResweep marks
    // it done for good. (A side run's record is its own: never here.)
    if (!ctx.side && ctx.state.status !== 'done') {
      const rec = await readJson($, `${ctx.dir}/${RECORD_JSON}`)
      const again = rec && rec.sweep && rec.sweep.stage === ctx.pipeline.id ? null : E.resweep(ctx.pipeline, ctx.state)
      if (again) {
        await journal($, { ev: 'record.resweep', steps: again.recordResweep, why: 'no whole-GDD record check on record for this stage: it runs once, before the next step' })
        ctx.state = again
      }
    }
    const moved = E.movedBack(ctx.pipeline, ctx.state)
    if (moved) {
      await journal($, { ev: 'step.moved', step: ctx.state.current, why: `step "${ctx.state.current}" now needs ${(E.stepById(ctx.pipeline, ctx.state.current).needs || []).filter((n: string) => !ctx.state.finished.includes(n)).map((n: string) => `"${n}"`).join(', ')} first (the pipeline changed since it started): put back between steps` })
      ctx.state = moved
    }
    await save($)
    await loadResearch($)
    if (ctx.interactive && ctx.state.status !== 'done' && ctx.state.finished.length + (ctx.state.current ? 1 : 0) > 0) {
      $.clock.after(1500, () => { advance($, true, { timer: true }) })
    }
    return r
  })

  // A clean exit marks the lock closed; a lock left open means the window was killed.
  on('session.end', async ($, e, next) => {
    if (ctx) {
      const lock = JSON.parse((await readText($, `${ctx.dir}/.bmuz/lock.json`)) ?? '{}')
      // The reason tells a clean /exit from a closed window ("other"), which counts as a crash next time.
      await $.fs.write(`${ctx.dir}/.bmuz/lock.json`, JSON.stringify({ ...lock, closed: true, endReason: (e as any).reason ?? null }))
    }
    return next(e)
  })

  // The guard: every tool call, the model's and its helpers', is judged against the current step.
  on('tool.call', async ($, e, next) => {
    if (!ctx) return next(e)
    if (await $.fs.exists(`${ctx.dir}/.bmuz/test-fault`)) throw new Error('injected fault (test)')
    if (ctx.broken) return { deny: `BMUZ engine: ${ctx.broken}` }
    const call = { tool: String(e.tool), agentId: (e as any).agentId, input: e }
    const verdict = E.judgeTool(ctx.pipeline, ctx.state, call, { auto: ctx.auto, dir: ctx.dir, root: ctx.root, research: research.now, tweak: research.tweak })
    if (!verdict.allow) {
      await journal($, { ev: 'deviation', step: ctx.state.current, tool: call.tool, agentId: call.agentId ?? null, why: verdict.why })
      return { deny: verdict.why }
    }
    // F245: a reply in the creative's own words waits for Claude's ruling before anything stores it or moves past it, and
    // (F247) a step whose card still waits for the creative can't end (a wrap-up is the creative's choice)
    if (!call.agentId) {
      const held = E.rulingHold(ctx.state, call.tool, e) || (call.tool === E.ENGINE_TOOL && !((e as any).result && (e as any).result.wrap === true) ? E.cardHold(ctx.state) : null)
      if (held) {
        await journal($, { ev: 'deviation', step: ctx.state.current, tool: call.tool, agentId: null, why: held })
        return { deny: held }
      }
    }
    // F232: a script step says its opening before it asks or finishes anything.
    const cur0 = E.stepById(ctx.pipeline, ctx.state.current)
    if (cur0 && cur0.kind === 'talk' && cur0.opening && ctx.state.status === 'working' && ctx.state.opened !== cur0.id && call.tool === E.ENGINE_TOOL && !call.agentId) {
      const why = `BMUZ engine: this step opens with its script line first: call ${E.SAY_TOOL} with {"line": ${JSON.stringify(cur0.opening.length === 1 ? cur0.opening[0] : cur0.opening)}}.`
      await journal($, { ev: 'deviation', step: cur0.id, tool: call.tool, agentId: null, why })
      return { deny: why }
    }
    // F232 (headless run 2026-11-11: Claude asked for the lines, then finished the step without writing them): the
    // script's words said this turn are written before the step finishes or a box opens. Once per set of lines; the
    // turn's end checks again.
    if (call.tool === E.ENGINE_TOOL && !call.agentId && turnSaid.lines.length && turnSaid.step === ctx.state.current) {
      const key = `${turnSaid.step}:${turnSaid.lines.map(l => l.id).join(',')}:${turnSaid.lines.length}`
      if (unwrittenAsked !== key) {
        let rows: any = null
        try { rows = await $.session.messages() } catch (err) { rows = null }
        let missing = Array.isArray(rows) ? E.unsaid(turnSaid.lines.filter(l => !l.shown && !l.pending), E.turnText(rows)) : []
        // F241 task 5 (B008, live 2026-12-05 19:18): Claude Code turns text written before a tool call into a "· summary"
        // row, so the words never reach the screen as written, and refusing only put them in a red error. When Claude Code
        // drew such a row this turn (review 2a; otherwise the box is refused as before), the engine hands the words to the
        // row of the call that gave them out, which draws them word for word (ui.render ToolUse); "shown" is journaled
        // only once it has (review 2b), and the turn's end still asks for any it never drew. Lines with no row are refused.
        const shows = summaryThisTurn ? E.engineShows(missing) : { rows: {}, refuse: missing }
        for (const [row, words] of Object.entries(shows.rows as Record<string, string>)) {
          const ids = missing.filter((l: any) => l.at === row).map((l: any) => l.id)
          const had = engineRows.get(row)
          engineRows.set(row, had ? { ...had, words: `${had.words}\n\n${words}`, ids: [...had.ids, ...ids], drawn: false } : { words, ids, step: turnSaid.step, drawn: false })
          await journal($, { ev: 'show.pending', step: turnSaid.step, lines: ids, row, why: 'not written as text before the call (Claude Code showed a summary row this turn)' })
        }
        if (Object.keys(shows.rows).length) {
          const handed = new Set(missing.filter((l: any) => l.at).map((l: any) => l.id))
          turnSaid = { ...turnSaid, lines: turnSaid.lines.map(l => (handed.has(l.id) ? { ...l, pending: true } : l)) }
          $.ui.invalidate('ui.render')
          missing = shows.refuse
        }
        if (missing.length) {
          unwrittenAsked = key
          const why = `BMUZ engine: write the script's words first, exactly as given, then finish the step:\n\n${missing.map((l: any) => l.text).join('\n\n')}`
          await journal($, { ev: 'deviation', step: turnSaid.step, tool: call.tool, agentId: null, why: `unwritten: ${missing.map((l: any) => l.id).join(', ')}` })
          return { deny: why }
        }
      }
    }
    // F245: a step-in that comes in place of an answer (a bug, an idea, a decision, new research) takes the reply that
    // waits for a ruling: it is stored as nothing, and the step's question is asked again the way it was (carryOnWords)
    if (!call.agentId && ctx.state.reply && ctx.state.reply.step === ctx.state.current && ((call.tool === E.BUG_TOOL && (e as any).ask !== true) || call.tool === E.IDEA_TOOL || call.tool === E.DECIDED_TOOL || (call.tool === E.RESEARCH_TOOL && typeof (e as any).question === 'string'))) {
      const reply = ctx.state.reply
      const c = ctx.state.card
      ctx.state = { ...ctx.state, reply: null, ...(reply.ask && !reply.box && !reply.card ? { ask: reply.ask } : {}), ...(reply.card && c && c.mode === 'reading' ? { card: { ...c, mode: 'asking' } } : {}) }
      await journal($, { ev: 'reply.stepin', step: reply.step, lines: reply.lines, tool: call.tool })
      await save($)
    }
    if (call.tool === E.ENGINE_TOOL) return stepDone($, e)
    if (call.tool === E.SAY_TOOL) return sayTool($, e)
    if (call.tool === E.BUG_TOOL) return bugTool($, e)
    if (call.tool === E.IDEA_TOOL) return ideaTool($, e)
    if (call.tool === E.DECIDED_TOOL) return decidedTool($, e)
    if (call.tool === E.DECISION_TOOL) return decisionTool($, e)
    if (call.tool === E.RECORD_TOOL) return recordTool($, e)
    if (call.tool === E.REOPEN_TOOL) return reopenTool($, e)
    if (call.tool === E.PLAN_TOOL) return planTool($, e)
    if (call.tool === E.RESEARCH_TOOL) return researchTool($, e)
    if (call.tool === E.RUN_TOOL) return runTool($, e)
    // F229: the creative's research flow, launched: its name and args are the engine's, whatever Claude sent
    if (verdict.rewriteResearch) {
      const want = research.now.args
      const ran: any = await next({ ...(e as any), name: E.RESEARCH_FLOW, args: want, script: undefined, scriptPath: undefined })
      const res = ran.result || {}
      const failed = !!(ran.deny || ran.isError)
      research.now = failed ? null : { ...research.now, status: 'running', toolUseId: (e as any).tool_use_id, taskId: res.taskId ?? null, at: await $.clock.now() }
      await saveResearch($)
      if (failed) researchEnded()
      await journal($, { ev: failed ? 'research.refused' : 'research.launched', workflow: E.RESEARCH_FLOW, args: want, taskId: res.taskId ?? null, runId: res.runId ?? null, deny: ran.deny ?? null })
      return ran
    }
    // (its helper's Write of its own report: not the step's own edit, so the step's undo never takes it)
    if (call.agentId && call.tool === 'Write' && research.now && research.now.status === 'running' && E.projectPath(ctx.dir, (e as any).file_path) === research.now.out) return next(e)
    // (review fix 1: a change to a finished step's file for the creative's answer: journaled as that, never the current
    // step's own edit, so the current step's undo never takes it)
    if (verdict.researchTweak && research.tweak) {
      const rel = E.projectPath(ctx.dir, (e as any).file_path)
      const res: any = await next(e)
      if (!res?.deny && !res?.isError) {
        research.tweak = { ...research.tweak, edited: [...new Set([...research.tweak.edited, rel])] }
        await saveResearch($)
        await journal($, { ev: 'research.tweak', step: research.tweak.step, file: rel, tool: call.tool })
      }
      return res
    }
    if (verdict.rewriteWorkflow) {
      const step = E.stepById(ctx.pipeline, ctx.state.current)
      // One launch per try: a second Workflow call would run the helpers twice.
      if (ctx.state.flow?.toolUseId) {
        const why = `BMUZ engine: step ${step.id}'s workflow is already running; end your turn and the engine reads its result`
        await journal($, { ev: 'deviation', step: step.id, tool: 'Workflow', agentId: null, why })
        return { deny: why }
      }
      const want = ctx.state.flow?.args ?? E.fillArgs(step.args, vars())
      const ran: any = await next({ ...(e as any), name: step.workflow, args: want, script: undefined, scriptPath: undefined })
      const res = ran.result || {}
      ctx.state = { ...ctx.state, flow: { args: want, toolUseId: (e as any).tool_use_id, taskId: res.taskId ?? null } }
      await journal($, { ev: 'flow.launched', step: step.id, workflow: step.workflow, args: want, taskId: res.taskId ?? null, runId: res.runId ?? null, deny: ran.deny ?? null })
      await save($)
      return ran
    }
    // F216 review fixes 5–6: a step's own Write / Edit (Claude's or a helper's): the file before and after is recorded
    // (.bmuz/own.json), so an undo puts back only that and a commit takes only that
    if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(call.tool) && ctx.state.status === 'working' && ctx.state.current) {
      const rel = E.projectPath(ctx.dir, (e as any).file_path ?? (e as any).notebook_path)
      if (rel) {
        const stepId = ctx.state.current
        const before = await readText($, `${ctx.dir}/${rel}`)
        // (F216 review fix 2b: a protected step's helper — Develop's builder — can't change the plan files,
        // package.json's scripts, or empty an existing test)
        const cur = E.stepById(ctx.pipeline, stepId)
        if (call.agentId && cur && cur.kind === 'flow' && cur.protect === true) {
          const why = E.protectProblem(rel, before, E.editedText({ ...(e as any), tool: call.tool }, before))
          if (why) {
            await journal($, { ev: 'deviation', step: stepId, tool: call.tool, agentId: call.agentId, why })
            return { deny: `BMUZ engine: ${why}` }
          }
        }
        const res: any = await next(e)
        if (!res?.deny && !res?.isError) await recordOwn($, stepId, rel, before, await readText($, `${ctx.dir}/${rel}`))
        return res
      }
    }
    return next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: SAFE_DENY }))

  // Prompts: a flow's result arrives as a task notification (the engine takes it);
  // the creative's "bmuz go" / "bmuz approve <option>" are read here too, so they
  // work in every session kind. The engine's own work then runs at turn.complete,
  // the one place where starting a turn, a command or a question is allowed.
  on('prompt.submit', async ($, e, next) => {
    if (!ctx) {
      // Outside a BMUZ project the engine stays off, but a typed "bmuz go" gets a plain answer, not a guess
      // (Muzzy 2026-11-08: "if I type bmuz go into the normal cli, is the expected result the same?").
      const typed = String((e as any).text)
      const origin = (e as any).origin?.kind
      const typedHere = origin !== 'plugin' && origin !== 'peer' && origin !== 'task-notification'
      // F225, F232: "bmuz new" makes this folder a BMUZ project and starts Ideate (Welcome to BMUZ, then "Your Idea";
      // where the game stands is worked out, never asked). Only this
      // typed command does it: a stray "bmuz go" in some other folder never writes a file.
      if (typedHere && /^\s*bmuz new\s*$/i.test(typed)) {
        const dir = String(await $.session.cwd()).replace(/\\/g, '/')
        await $.fs.write(`${dir}/bmuz.json`, JSON.stringify({ pipeline: 'ideate' }, null, 2))
        const ok = await startEngine($)
        if (!ctx) return next(e)
        await armSession($)
        if (!ok) return next({ ...(e as any), text: `${typed}\n(BMUZ engine: wrote bmuz.json but couldn't start: ${ctx.broken}. Tell the creative in one plain line.)` })
        await journal($, { ev: 'session', interactive: ctx.interactive, canAsk: ctx.canAsk, auto: ctx.auto, via: 'bmuz new' })
        await save($)
        pending = 'resume'
        return next({ ...(e as any), text: `${typed}\n(BMUZ engine: this folder is now a BMUZ project (bmuz.json written). Reply with one short line; the engine asks the first question itself.)` })
      }
      if (typedHere && /^\s*bmuz (go|approve|auto|undo|retry|doctor|stage|bug)\b/i.test(typed)) {
        return next({ ...(e as any), text: `${typed}\n(BMUZ engine: off in this folder: there is no bmuz.json here, so nothing runs. Tell the creative that in plain words: BMUZ steps run inside a BMUZ project folder, and "bmuz new" starts a game here — it begins with their idea and whatever they want to share.)` })
      }
      return next(e)
    }
    if (await $.fs.exists(`${ctx.dir}/.bmuz/test-fault-prompt`)) throw new Error('injected fault (test)')
    // F242 review fix 4: a conflict answer that couldn't be written into the GDD at a turn's end is told to Claude with the
    // next message (the engine's own or the creative's), once
    if (recordNote) {
      e = { ...(e as any), context: [...((e as any).context ?? []), recordNote] } as any
      recordNote = null
    }
    const kind = (e as any).origin?.kind
    const text = String((e as any).text)
    if (kind === 'task-notification') {
      const n = E.parseTaskNotification(text)
      // F229: the creative's research is back (its own launch, never a step's)
      if (n && research.now && research.now.status === 'running' && research.now.toolUseId && n.toolUseId === research.now.toolUseId) {
        return next({ ...(e as any), text: await researchDone($, String(n.status)) })
      }
      const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
      if (!n || !step || step.kind !== 'flow') return next(e)
      // Only this try's launch counts: an earlier try's helper finishing late is not this try's result.
      if (!ctx.state.flow?.toolUseId || n.toolUseId !== ctx.state.flow.toolUseId) return next(e)
      await flowFinished($, n)
      pending = 'advance'
      // F229: research the creative asked for while these helpers worked starts now, beside whatever comes next
      if (research.now && research.now.status === 'waiting') {
        research.now = { ...research.now, status: 'launching' }
        await saveResearch($)
        await journal($, { ev: 'research.start', question: research.now.question, after: step.id })
        const line = await stepInLine($, 'research.look', { time: E.RESEARCH_TIME })
        researchHanded = true
        return next({ ...(e as any), text: `BMUZ engine: the "${step.id}" helper finished and the engine checked its work. The research the creative asked for while it worked ("${research.now.question}") starts now: write exactly this line, then ${launchWords()}, then end your turn; the engine starts the next step itself.\n\n${line.text ?? ''}` })
      }
      return next({ ...(e as any), text: `BMUZ engine: the "${step.id}" helper finished and the engine checked its work. Reply with one short line; the engine starts the next step itself.` })
    }
    // The engine's own talk-step line: its instructions ride along as context the creative never sees.
    if (kind === 'plugin' && (e as any).origin?.name === 'bmuz' && hiddenNotes && E.isTalkHeadline(text)) {
      const notes = hiddenNotes
      hiddenNotes = null
      // (F229 review fixes 2 and 5: a line the creative is still owed about their research comes first)
      const owed = await sayNextNote($)
      return next({ ...(e as any), context: [...((e as any).context ?? []), ...(owed ? [owed] : []), notes] })
    }
    if (kind === 'plugin' || kind === 'peer') return next(e)
    quietTurn = false
    creativeTurn = true
    if (!ctx.broken && ctx.state.status === 'working') await markActive($)
    // F235 task 10: a message that is or ends with a Claude Code command ("I think whenever you /exit": Claude Code sent
    // it as a plain message, the command never ran) answers nothing: no open question, gate, research or numbered line
    // takes it, and it isn't journaled as their words. The question stays open.
    const command = !ctx.broken && !/^\s*bmuz\b/i.test(text) ? E.endsWithCommand(text) : null
    if (command) {
      const open = E.askOpen(ctx.state)
      await journal($, { ev: 'typed.command', step: ctx.state.current ?? null, ...(open ? { line: open.line } : {}), command, text: text.slice(0, 2000) })
      return next({ ...(e as any), context: [...((e as any).context ?? []), E.commandNote(command, open)] })
    }
    // F229: the creative's next message after the research's line answers "Does it change anything?": it is noted for the
    // step the research came from, and that step carries on (its open question, if any, stays open and is asked again).
    // (F229 review fixes 2 and 5: a line the creative is still owed about their research rides on their next message)
    // (F247: a card the owed line puts up now — research.lost's "Ask again?" — is asked by this turn: this message, typed
    // before he saw it, is never its answer)
    const cardBefore = ctx.state.card
    const owed = !ctx.broken && !/^\s*bmuz\b/i.test(text) ? await sayNextNote($) : null
    if (owed) e = { ...(e as any), context: [...((e as any).context ?? []), owed] } as any
    // F247: BMUZ's card is up: his message, typed by him, is read against it first (cardInput); a closed card lets it
    // pass as plain chat, with a note.
    const typedByHim = !kind || kind === 'composer'
    const held = !ctx.broken && !ctx.auto && typedByHim && ctx.state.card === cardBefore ? E.cardHeld(ctx.state) : null
    if (held && !/^\s*bmuz\b/i.test(text)) {
      const out = await cardTyped($, e, next, held, text)
      if (out) return out
    }
    if (!ctx.broken && research.now && research.now.status === 'asked' && !/^\s*bmuz\b/i.test(text)) {
      // (review fix 3) the step's own open question takes this message: the research's question is set aside and asked
      // once more when the step's question is answered; set aside a second time, it goes into the notes unanswered
      if (E.askOpen(ctx.state)) {
        const rn = research.now
        if (rn.setAside) {
          research.notes.push({ pipeline: rn.pipeline, step: rn.step, question: rn.question, out: rn.out, found: rn.found || [], answer: '' })
          research.now = null
          await journal($, { ev: 'research.dropped', question: rn.question, why: 'the step\'s own question took the creative\'s message again' })
        } else {
          research.now = { ...rn, setAside: true }
          await journal($, { ev: 'research.aside', question: rn.question, step: ctx.state.current })
        }
        await saveResearch($)
      } else {
        const note = await researchAnswer($, text)
        return next({ ...(e as any), context: [...((e as any).context ?? []), note] })
      }
    }
    // The creative's message while a free question is open is its answer (their words, journaled for the scripts'
    // quote checks); the question closes and Claude is told, beside it, what it answers ("never mind" = no material).
    const openAsk = !ctx.broken && E.askOpen(ctx.state)
    // F215: a message that may report something broken carries the step-in note beside it (Claude judges whether it is one).
    // (F229: so does one that may ask for research)
    const brokenHint = [
      ...(!ctx.broken && E.soundsBroken(text) ? [E.stepInNote(text, { auto: ctx.auto })] : []),
      ...(!ctx.broken && E.soundsLikeResearch(text) ? [E.researchNote()] : []),
      ...(!ctx.broken && E.soundsDecided(text) ? [E.decidedNote()] : []),
    ]
    // F241: while a sketch waits for ➤ Send to Claude, a paste of its copied values is the values; anything else they type
    // is a note, kept with the sketch and answered in one line ("Noted: … Still waiting for ➤ Send to Claude.")
    const sw = !ctx.broken && !openAsk && !/^\s*bmuz\b/i.test(text) ? E.sketchWaiting(ctx.state) : null
    const swStep = sw ? E.stepById(ctx.pipeline, sw.step) : null
    const pasted = sw && swStep && swStep.sends ? E.pastedValues(text) : null
    // (review 6: a paste after the values came in replaces them, until "Did it answer?" is asked)
    if (sw && swStep && swStep.sends && pasted && (!pasted.sketch || pasted.sketch === sw.sketch)) {
      await journal($, { ev: 'answer', step: sw.step, via: 'chat', text: text.slice(0, 6000) })
      const note = await sketchSent($, { sketch: sw.sketch, values: pasted.values }, 'paste')
      return next({ ...(e as any), context: [...((e as any).context ?? []), ...(note ? [note] : []), ...brokenHint] })
    }
    // (review 8: another sketch's copied values are that sketch's — kept with it, said in one line; never a note)
    if (sw && swStep && swStep.sends && pasted && pasted.sketch && pasted.sketch !== sw.sketch) {
      await journal($, { ev: 'answer', step: sw.step, via: 'chat', text: text.slice(0, 6000) })
      const kept = await keepWithSketch($, pasted.sketch, 'values', JSON.stringify(pasted.values))
      await journal($, { ev: 'sketch.sent', step: sw.step, sketch: pasted.sketch, via: 'paste', waiting: sw.sketch, kept })
      return next({ ...(e as any), context: [...((e as any).context ?? []), E.otherSketchNote(pasted.sketch, sw.sketch, kept), ...brokenHint] })
    }
    // (F241 task 10, B010 / L4–L6: a note that says the sketch missed — before or after its values — is marked, so "Yes,
    // keep these values" can't be asked for it, and the engine's note leads to the "missed" box: no values needed)
    const missedNote = !!(sw && swStep && swStep.sends && swStep.sends.missed && E.soundsMissed(text))
    if (sw && swStep && swStep.sends && (!sw.got || missedNote)) {
      await journal($, { ev: 'answer', step: sw.step, via: 'chat', text: text.slice(0, 6000) })
      const waitNote = await sketchNote($, sw, swStep, text, missedNote)
      return next({ ...(e as any), context: [...((e as any).context ?? []), waitNote, ...brokenHint] })
    }
    if (openAsk && !/^\s*bmuz\b/i.test(text)) {
      ctx.state = { ...ctx.state, ask: null }
      await journal($, { ev: 'ask.closed', step: openAsk.step, line: openAsk.line, never: E.isNeverMind(text) })
      askClosedThisTurn = true
      // F245: their message is held for Claude's ruling (an answer, a correction, or asked back) before it is stored as
      // the answer; "never mind" to the ask for links is no question back, so it is stored at once, as before
      if (!ctx.auto && !(openAsk.line === E.LINKS_LINE && E.isNeverMind(text))) {
        const note = await holdReply($, { step: openAsk.step, lines: [openAsk.line], via: 'typed', text, ask: openAsk, ...(openAsk.box ? { box: true, key: openAsk.key || '' } : {}) })
        return next({ ...(e as any), context: [...((e as any).context ?? []), note, ...brokenHint] })
      }
      await journal($, { ev: 'answer', step: openAsk.step, line: openAsk.line, via: 'typed', text })
      await save($)
      return next({ ...(e as any), context: [...((e as any).context ?? []), E.answerNote(openAsk, text), ...brokenHint] })
    }
    // F235 task 5 (finding 2, Sirius Smugglers rerun 3: "7 quotes not found in their words"): the creative answered
    // What Your Rules Leave Open over several messages; only the first, while the question was open, was journaled, so
    // their own words in the later ones were filed as "my reading". Every message they type during a talk step is
    // their words too (journaled for the quote checks), whether or not a question is open.
    if (!ctx.broken && ctx.state.status === 'working' && !/^\s*bmuz\b/i.test(text)) {
      const cur = E.stepById(ctx.pipeline, ctx.state.current)
      if (cur && cur.kind === 'talk') await journal($, { ev: 'answer', step: cur.id, via: 'chat', text: text.slice(0, 6000) })
    }
    const say = (words: string) => {
      quietTurn = true
      return next({ ...(e as any), text: `${text}\n(${words}\nShow the creative these lines as they are, then end your turn.)` })
    }
    // (script lines the engine answers with itself: journaled, and checked word for word at the turn's end)
    const sayLines = async (lines: any[]) => {
      const ok = lines.filter((l: any) => l && !l.error)
      for (const l of ok) await journal($, { ev: 'line', step: ctx.state.current ?? null, line: l.id, kind: l.kind, text: l.text })
      turnSaid = { step: ctx.state.current || '', lines: ok.map((l: any) => ({ id: l.id, text: l.text })) }
      return say(ok.map((l: any) => l.text).join('\n\n'))
    }
    // F234: "reopen 2" typed at the stage's end (with no question open): that step runs again
    if (!ctx.broken && /^\s*(bmuz\s+)?reopen\b/i.test(text) && E.skipItems(ctx.pipeline, ctx.state).length) {
      const out = await doReopen($, text)
      if (out.error) return say(`BMUZ engine: can't reopen: ${out.error}.`)
      return sayLines([out.line])
    }
    if (/^\s*bmuz new\s*$/i.test(text)) return say(`BMUZ engine: this folder is already a BMUZ project (bmuz.json says "${ctx.cfg?.pipeline ?? '?'}"). "bmuz go" carries on; "bmuz stage <stage>" moves to another stage.`)
    // "bmuz stage <stage> [step]": move to any stage (the current one's record is kept in .bmuz/stages/). Works while a
    // half-finished run of another pipeline holds the folder (bmuz.json changed by hand), which refuses all else.
    const st = text.match(/^\s*bmuz stage\s*([a-z0-9-]*)\s*([a-z0-9-]*)\s*$/i)
    if (st) {
      if (ctx.broken && !ctx.mismatch) return say(`BMUZ engine: ${ctx.broken}`)
      const to = st[1].toLowerCase()
      if (!to) return say(`BMUZ engine: say "bmuz stage <stage>", one of ${E.STAGES.map(s => s.id).join(', ')} (now: ${ctx.mismatch ? ctx.mismatch.from : ctx.pipeline.id}).`)
      const why = await switchStage($, to, st[2].toLowerCase() || null, await carried($, ctx.pipeline.next ?? null))
      if (why) return say(`BMUZ engine: didn't move: ${why}.`)
      pending = 'advance'
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: moved on to ${E.stageOf(to)?.name ?? to}; the last stage's record is kept in .bmuz/stages/. Reply with one short line; the engine starts the stage itself.)` })
    }
    // F215: "bmuz bug <words>" reports a bug (a side trip, like saying it); "bmuz bug" / "bmuz bug B004" / "bmuz bug sweep"
    // fix bugs on a side trip (the step we're on waits, then carries on); "list", "verified B004", "stop".
    const bc = E.bugCommand(text)
    if (bc) {
      if (ctx.broken) return say(`BMUZ engine: ${ctx.broken}`)
      if (bc.kind === 'report') return next({ ...(e as any), context: [...((e as any).context ?? []), E.stepInNote(bc.words, { typed: true, auto: ctx.auto })] })
      if (bc.kind === 'list') {
        const l = await runBugs($, ['list'])
        return say(l.text || l.say || 'BMUZ engine: no bug list here.')
      }
      if (bc.kind === 'verified') {
        const st = await runBugs($, ['status', bc.id, 'verified'])
        if (!st.ok) return say(`BMUZ engine: ${st.say || st.text}`)
        await journal($, { ev: 'bug.verified', id: bc.id })
        return sayLines([E.renderLine(ctx.script, 'bug.verified', { bug: st.bug })])
      }
      if (bc.kind === 'stop') {
        if (!ctx.side) return say('BMUZ engine: no fix run is going on.')
        // (F216 review fix 4: a feature run isn't a fix run; its way out is "bmuz park")
        if (ctx.side.feature !== undefined) return say(`BMUZ engine: no bug fix is running; say "bmuz park" to set this feature aside (${ctx.side.feature}).`)
        const out = await endSide($, 'stopped')
        if (out) return say(`BMUZ engine: ${out.why}`)
        pending = 'resume'
        return next({ ...(e as any), text: `${text}\n(BMUZ engine: the fix run was put aside (the bug is open again) and the work we were on carries on: ${E.placeWords(ctx.pipeline, ctx.state)}. Reply with one short line; the engine picks it up itself.)` })
      }
      if (ctx.side) return say(ctx.side.feature !== undefined ? `BMUZ engine: ${ctx.side.feature} is being built; the fix runs once it's done ("bmuz park" sets it aside first).` : `BMUZ engine: already fixing ${ctx.side.bug}. "bmuz bug stop" puts it aside.`)
      // (a sweep: the open P0–P2 bugs as they are now, the only ones it takes — review fix 6)
      const open = bc.kind === 'sweep' ? await runBugs($, ['open']) : null
      const ids: string[] = open && open.ok && Array.isArray(open.ids) ? open.ids : []
      if (open && !ids.length) return sayLines([E.renderLine(ctx.script, 'bug.none', {}), E.renderLine(ctx.script, 'bug.how', {})])
      const nx = await runBugs($, ['next', ...(bc.kind === 'fix' && bc.id ? [bc.id] : ids.length ? [ids[0]] : [])])
      if (nx.none) return sayLines([E.renderLine(ctx.script, 'bug.none', {}), E.renderLine(ctx.script, 'bug.how', {})])
      if (!nx.ok) return say(`BMUZ engine: ${nx.say || nx.text}`)
      const busy = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
      if (busy && busy.kind === 'flow' && ctx.state.status === 'working') return say(`BMUZ engine: the "${busy.id}" helpers are still working; say "bmuz bug" again once they're done.`)
      pendingFix = { id: nx.id, sweep: ids }
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: fixing ${nx.bug} now; what we were on waits and carries on after it. Reply with one short line; the engine runs the fix itself.)` })
    }
    // F216: "bmuz park": the feature being built is set aside (the 4.4 stuck line's "unless you'd rather I park it"):
    // its step gives back what it wrote, the sprint marks it parked, and Develop's loop goes on to the next feature.
    if (/^\s*bmuz park\s*$/i.test(text)) {
      if (ctx.broken) return say(`BMUZ engine: ${ctx.broken}`)
      if (!ctx.side || ctx.side.feature === undefined) return say('BMUZ engine: no feature is being built, so there is nothing to park.')
      const busy = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
      if (busy && busy.kind === 'flow' && ctx.state.status === 'working') return say(`BMUZ engine: the "${busy.id}" helpers are still working; say "bmuz park" again once they're done.`)
      const parked = ctx.side.feature
      const out = await endSide($, 'parked')
      if (out && !out.failed) return say(`BMUZ engine: ${out.why}`)
      pending = 'resume'
      // (review fix 3: a status sprint.mjs refused is said, not ignored)
      if (out && out.failed) return next({ ...(e as any), text: `${text}\n(BMUZ engine: ${parked}'s run was set aside, but the engine ${out.failed}. Then end your turn; the engine picks the sprint up itself.)` })
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: ${parked} is parked (the sprint says so; a later sprint takes it up again) and the sprint carries on. Reply with one short line; the engine picks it up itself.)` })
    }
    const cmd = text.match(/^\s*bmuz (undo|retry|doctor)\b\s*(.*)$/i)
    if (cmd) {
      const what = cmd[1].toLowerCase()
      if (what === 'doctor') return say(await doctorCommand($))
      if (ctx.broken) return say(`BMUZ engine: ${ctx.broken}`)
      if (what === 'undo') return say(cmd[2].trim() ? await doUndo($, cmd[2].trim()) : undoMenu())
      const out = await doRetry($)
      if (out.ok) pending = 'advance'
      return say(out.text)
    }
    // "bmuz auto": run unattended from here (overnight, "just go"), then start like "bmuz go".
    if (/^\s*bmuz auto\s*$/i.test(text) && !ctx.broken) {
      sessionAuto = true
      ctx.auto = true
      await journal($, { ev: 'auto.on' })
      pending = 'resume'
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: unattended run. Nobody will answer questions now; take sensible defaults and note them. Reply with one short line; the engine runs the steps itself.)` })
    }
    const go = text.match(/^\s*bmuz (go|approve)\s*(.*)$/i)
    if (go && go[1].toLowerCase() === 'approve') {
      const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
      if (!step || step.kind !== 'gate') return say('BMUZ engine: no gate is open.')
      // No default answer: the creative names the option (an empty "bmuz approve" must never say yes).
      const opts = E.gateWords(step, ctx.script, vars()).options
      // (F235: an option's own words count too, "bmuz approve lock it")
      const answer = opts.includes(go[2].trim()) ? go[2].trim() : (E.gateTyped(go[2], opts)?.option ?? go[2].trim())
      if (!opts.includes(answer)) return say(`BMUZ engine: the gate is still open. Answer with one of: ${opts.map((o: string) => `"bmuz approve ${o}"`).join(' / ')}`)
      await applyGate($, step, answer)
      pending = 'advance'
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: gate answered. Reply with one short line; the engine runs the next step itself.)` })
    }
    // F247: "bmuz go" with BMUZ's card closed brings it back where it was (its answers kept); nothing else moves
    const closed = !ctx.broken && go ? E.cardHeld(ctx.state) : null
    if (go && closed && closed.mode === 'closed') {
      const back = { ...closed, mode: E.cardLeft(closed) ? 'asking' : 'review' }
      if (back.mode === 'asking' && back.answers[back.i]) back.i = back.answers.findIndex((a: any) => !a)
      ctx.state = { ...ctx.state, card: back }
      await journal($, { ev: 'card.reopened', step: closed.step, kind: closed.kind })
      await save($)
      return say('BMUZ engine: BMUZ\'s card is back above the chat box, where it was. Say so in one short line (nothing of the card itself).')
    }
    if (go) {
      pending = 'go'
      return next({ ...(e as any), text: `${text}\n(BMUZ engine: starting. Reply with one short line; the engine runs the step itself.)` })
    }
    // F235 task 1 (finding 12): a message typed while a gate waits (its box closed or never seen) answers it: "lock it"
    // locks, words saying what to change go back with them, a bare "ok" brings the box back. (Before, it passed by
    // untouched while every tool was refused: Define never locked.)
    const gate = !ctx.broken && ctx.state.status === 'waiting' && ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
    if (gate && gate.kind === 'gate' && !/^\s*bmuz\b/i.test(text)) {
      const t = E.gateTyped(text, E.gateWords(gate, ctx.script, vars()).options)
      if (t) {
        const out = await gateTypedAnswer($, gate, { ...t, typed: text })
        if (out.how === 'option') {
          pending = 'advance'
          return next({ ...(e as any), text: `${text}\n(BMUZ engine: gate answered: "${out.option}". Reply with one short line; the engine runs the next step itself.)` })
        }
        if (out.how === 'back') {
          pending = 'advance'
          return next({ ...(e as any), text: `${text}\n(BMUZ engine: the gate "${gate.id}" is not approved: these words go back to the step "${gate.backTo}" as what to change, and it runs again. Reply with one short line, no tools; the engine starts it itself.)` })
        }
        return next({ ...(e as any), text: `${text}\n(BMUZ engine: ${out.note}.)` })
      }
    }
    // Answers to the card's numbered questions ("1 yes", "2: the first one"); any other message passes untouched.
    const noted = ctx.broken ? null : await recordAnswerLines($, text)
    if (noted) return next({ ...(e as any), text: `${text}\n(${noted})`, ...(brokenHint.length ? { context: [...((e as any).context ?? []), ...brokenHint] } : {}) })
    if (brokenHint.length) return next({ ...(e as any), context: [...((e as any).context ?? []), ...brokenHint] })
    return next(e)
    // Without this, an error here let the prompt through unread (proof check 6), so a flow's result could
    // be lost. Now the prompt is dropped (it goes back to the input with the reason) and every tool is
    // refused until /bmuz-doctor. A prompt hook refuses with { drop } (mods docs, events: prompt.submit).
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    if (ctx) ctx.broken = 'the engine hit an error in its own code reading a prompt; run /bmuz-doctor'
    return { drop: 'BMUZ engine hit an error in its own code reading this prompt, so it held it back to be safe. Run /bmuz-doctor, then send it again.' }
  })

  on('turn.start', ($, e, next) => {
    if (!(e as any).agentId) { turnRunning = true; summaryThisTurn = false }
    return next(e)
  })

  // F241 review 2a: Claude Code drew a "· summary" row (a paraphrase of text written between tool calls) in this turn
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if ((e as any).props && (e as any).props.isSummary) summaryThisTurn = true
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if ((e as any).agentId) return r
    turnRunning = false
    // (F215: this turn's step-in marks, read once; the next turn starts without them)
    const steppedIn = stepInTurn
    stepInTurn = false
    askClosedThisTurn = false
    if (!ctx) return r
    // F242 review fix 4: the record check's conflict answers the prompt hook recorded are applied now, at the turn's end
    if (!ctx.broken) await applyRecordAnswers($)
    // F231: a stall the watchdog held while this turn ran is judged now (the engine's own work belongs here).
    if (heldStall && pending) heldStall = null
    if (heldStall && (await judgeHeldStall($))) {
      quietTurn = false
      creativeTurn = false
      return r
    }
    // F232: every script line said in this turn must be in what Claude wrote, word for word. A line that isn't gets the
    // engine's correction (at most MAX_NUDGES per step try); anything pending waits for that turn's end.
    const said = turnSaid
    const wasLong = longSaid
    turnSaid = { step: '', lines: [] }
    longSaid = false
    if (said.lines.length) {
      let rows: any = null
      try { rows = await $.session.messages() } catch (err) { rows = null }
      const written = Array.isArray(rows) ? E.turnText(rows) : String((e as any).answer ?? '')
      // (F241 task 5: lines the engine showed itself on their row count as said)
      const missing = E.unsaid(said.lines.filter(l => !l.shown), `${written}\n${String((e as any).answer ?? '')}`)
      const byEngine = said.lines.filter(l => l.shown).map(l => l.id)
      await journal($, { ev: 'said', step: said.step, lines: said.lines.map(l => l.id), missing: missing.map((l: any) => l.id), checked: Array.isArray(rows) ? 'transcript' : 'answer', ...(byEngine.length ? { shown: byEngine } : {}) })
      if (missing.length && !(e as any).isAborted) {
        const key = `${said.step}#${ctx.state.retries[said.step] || 0}`
        if (nudges.key !== key) nudges = { key, n: 0 }
        // F233 6d (live look 2026-11-13, Define's "How would we know…?"): the nudge used to have the missing line written
        // AFTER the open free question, so the question was no longer the last thing on screen and the creative
        // couldn't tell they were being asked. With a free question of this step open, it is written again, last.
        const ask = E.askOpen(ctx.state)
        // (F234 task 6: never a line twice — a "wait" ask is any.type, and lines already missing leave the question's text)
        const again = E.againLines(missing, ask, said.step)
        const lines = [...missing, ...again]
        const fix = E.unsaidNudge(E.stepById(ctx.pipeline, said.step) || { id: said.step }, lines, nudges.n, { ask: !!ask && ask.step === said.step, again: again.length })
        if (fix) {
          nudges.n += 1
          turnSaid = { step: said.step, lines }
          await journal($, { ev: 'nudge', step: said.step, n: nudges.n, unsaid: missing.map((l: any) => l.id), ...(again.length ? { again: again.map(l => l.id) } : {}) })
          // (F229: a step-in's line asked for again is still the step-in: its turn's open end is no failed try — headless
          // run 22:49, the research line nudged twice, then an auto run counted the step as failed and restarted it)
          if (steppedIn) stepInTurn = true
          await $.prompt.submit({ text: fix })
          quietTurn = false
          creativeTurn = false
          return r
        }
      }
    }
    // F245: a turn that ends with the creative's reply still unsorted is told to rule it (at most MAX_NUDGES per reply;
    // then the hold stays and the stall path takes it) — silence is never taken as an answer
    const unruled = !ctx.auto && ctx.state.status === 'working' && ctx.state.reply && ctx.state.reply.step === ctx.state.current ? ctx.state.reply : null
    if (unruled && !(e as any).isAborted) {
      const step = E.stepById(ctx.pipeline, ctx.state.current) || { id: ctx.state.current }
      const key = `${unruled.step}#${unruled.lines.join(',')}#${String(unruled.text).length}`
      if (rulingNudges.key !== key) rulingNudges = { key, n: 0 }
      const text = E.rulingNudge(step, unruled, rulingNudges.n)
      if (text) {
        rulingNudges.n += 1
        await journal($, { ev: 'nudge', step: step.id, n: rulingNudges.n, unruled: unruled.lines })
        await $.prompt.submit({ text })
        quietTurn = false
        creativeTurn = false
        return r
      }
    }
    // A long line was shown and the step goes on: its next question comes in a turn of its own (a box would cover it).
    if (!pending && wasLong && ctx.state.status === 'working' && !E.askOpen(ctx.state) && !E.cardHeld(ctx.state) && !E.sketchWaiting(ctx.state) && !(e as any).isAborted) {
      const step = E.stepById(ctx.pipeline, ctx.state.current)
      const key = step ? `${step.id}#${ctx.state.retries[step.id] || 0}` : ''
      if (continues.key !== key) continues = { key, n: 0 }
      const text = step && step.kind === 'talk' ? E.continueLine(step, continues.n) : null
      if (step && text) {
        continues.n += 1
        await journal($, { ev: 'continue', step: step.id })
        await $.prompt.submit({ text })
        quietTurn = false
        creativeTurn = false
        return r
      }
    }
    // (review fix 1) a change to a finished step's file for the research's answer is open for one turn only
    if (research.tweak) {
      if (!research.tweak.edited.length) await journal($, { ev: 'research.tweak.closed', step: research.tweak.step, why: 'nothing changed' })
      research.tweak = null
      await saveResearch($)
    }
    // F229: the creative's research, at this turn's end. A launch handed over and never made is dropped, an Esc'd turn
    // included (review fix 2: "launching" left standing made every later ask "busy"), and the creative is told it didn't
    // start; a test's stand-in comes back now; one that waited on a step's helpers starts once none are working.
    if (research.now && research.now.status === 'launching') {
      const q = research.now.question
      await journal($, { ev: 'research.unlaunched', question: q, why: (e as any).isAborted ? 'the turn was stopped before the Workflow call' : 'the turn ended without the Workflow call' })
      research.now = null
      research.sayNext = [...(research.sayNext || []), { line: 'research.notstarted', slots: { question: q } }]
      await saveResearch($)
      researchEnded()
      if (!(e as any).isAborted && !pending && !pendingFix) {
        const note = await sayNextNote($)
        if (note) {
          researchHanded = false
          await $.prompt.submit({ text: `${note} Then ${carryOnWords()}` })
          quietTurn = false
          creativeTurn = false
          return r
        }
      }
    }
    researchHanded = false
    if (!pending && !pendingFix && research.now && !(e as any).isAborted) {
      const rn = research.now
      if (rn.status === 'running' && rn.stub) {
        await $.prompt.submit({ text: await researchDone($, 'completed') })
        quietTurn = false
        creativeTurn = false
        return r
      }
      if (rn.status === 'waiting' && !flowWorking()) {
        research.now = { ...rn, status: 'launching' }
        await saveResearch($)
        await journal($, { ev: 'research.start', question: rn.question })
        const line = await stepInLine($, 'research.look', { time: E.RESEARCH_TIME })
        researchHanded = true
        await $.prompt.submit({ text: `BMUZ engine: the research the creative asked for while the helpers worked ("${rn.question}") starts now. Write exactly this line, then ${launchWords()}, then ${carryOnWords()}\n\n${line.text ?? ''}` })
        quietTurn = false
        creativeTurn = false
        return r
      }
      // (review fix 3) set aside for the step's own question, now answered: asked once more
      if (rn.status === 'asked' && rn.setAside && !rn.reasked && !E.askOpen(ctx.state) && !E.cardOpen(ctx.state)) {
        research.now = { ...rn, reasked: true }
        await saveResearch($)
        await journal($, { ev: 'research.reask', question: rn.question })
        const line: any = await stepInQuestion($, 'research.found', { found: rn.found || [] })
        await $.prompt.submit({ text: `BMUZ engine: the step's question is answered; the research the creative asked for ("${rn.question}") still waits for theirs. ${foundWords(line)}` })
        quietTurn = false
        creativeTurn = false
        return r
      }
    }
    // F215: a bug to fix now ("bmuz bug", or a fix-now report): the stage parks where it is and the bug pipeline runs; it
    // comes back here when the fix is done. (A hand-off card still to show goes first; the fix waits for that turn's end.)
    if (pendingFix && !(pending && typeof pending === 'object')) {
      const want = pendingFix
      pendingFix = null
      const out: any = await startSide($, want.id, want.sweep)
      if (out) {
        await journal($, { ev: 'side.refused', bug: want.id, why: out.why ?? 'no open bugs' })
        await $.prompt.submit({ text: `BMUZ engine: the fix couldn't start: ${out.why ?? 'there are no open bugs'}. Tell the creative in one plain line, then end your turn.` })
      } else {
        pending = null
        await advance($, false)
      }
      quietTurn = false
      creativeTurn = false
      return r
    }
    if (pending && typeof pending === 'object' && 'card' in pending) {
      // The hand-off card, as the engine's own message; the next step starts when that turn ends.
      // (handOff already saved the card's text in .bmuz/last-card.md; the message points Claude at it)
      pending = 'advance'
      await $.prompt.submit({ text: E.cardPrompt(`${ctx.dir}/.bmuz/last-card.md`) })
    } else if (pending) {
      const resume = pending === 'resume' || pending === 'go'
      const go = pending === 'go'
      pending = null
      await advance($, resume, { go })
    } else if (!ctx.state.current && ctx.state.recordAsk && !(e as any).isAborted) {
      // F242: the record check was asked for and the turn ended with items still waiting: asked again (a gate never
      // treats silence as an answer), up to RECORD_ASKS times, then the run stops and says so
      await advance($, false)
    } else if (ctx.state.status === 'working') {
      const step = E.stepById(ctx.pipeline, ctx.state.current)
      if (step && step.kind === 'talk') {
        await journal($, { ev: 'turn.ended-open', step: step.id })
        // F215: an auto run's turn that ended on a step-in (a bug reported) isn't the step failing: no failed try. A step
        // this session was running carries on where it was; one it never started (a new session, the step waiting from
        // an earlier one) stays as it is, record intact, until "bmuz go".
        const tryKey = `${step.id}#${ctx.state.retries[step.id] || 0}`
        // (review fix 6: at most MAX_STEP_INS such turns per step try, or an auto run could loop on them forever)
        if (steppedIn && ctx.auto && stepIns.key !== tryKey) stepIns = { key: tryKey, n: 0 }
        if (steppedIn && ctx.auto) stepIns.n += 1
        if (steppedIn && ctx.auto && stepIns.n <= MAX_STEP_INS) {
          const here = talkStartedHere === tryKey
          await journal($, { ev: here ? 'stepin.back' : 'stepin.left', step: step.id })
          if (here) await startTalk($, step, '')
        } else if (ctx.auto) {
        // Auto run: a turn that ends without step_done is Claude waiting on someone (live check L5: it asked
        // "red or blue?" in plain text and stopped). The engine answers "nobody's coming" and counts it as a failed try.
          const outcome = await settle($, step, { ok: false, why: 'the turn ended without step_done; in an auto run nobody will answer, so take the default and finish' }, null)
          if (outcome === 'retry') {
            ctx.state = { ...ctx.state, current: step.id }
            await save($)
            await startTalk($, step, 'the turn ended without step_done; in an auto run nobody will answer, so take the default and finish')
          } else if (outcome === 'stop' && pending === 'advance') {
            // (F216: a feature run that BLOCKED: back to Develop's loop, which goes on to the next feature)
            pending = null
            await advance($, false)
          }
        } else if (E.sketchWaiting(ctx.state) && !E.sketchWaiting(ctx.state).got) {
          // F241: a sketch waits for ➤ Send to Claude: the press (or their typed message) comes next, no nudge
          await journal($, { ev: 'sketch.waiting', step: step.id, sketch: E.sketchWaiting(ctx.state).sketch })
        } else if (E.cardHeld(ctx.state)) {
          // F247: BMUZ's card waits for the creative (open, or closed for "bmuz go"): no nudge
          await journal($, { ev: 'card.waiting', step: step.id, mode: E.cardHeld(ctx.state).mode })
        } else if (E.askOpen(ctx.state)) {
          // A free question is open: their answer comes next, no nudge (live look 2026-11-10: two nudges made Claude
          // repeat "still paused" while the creative looked for a paste field).
          await journal($, { ev: 'ask.waiting', step: step.id })
        } else if (research.now && research.now.status === 'asked') {
          // F229: the research's "Does it change anything?" waits for the creative's next message: no nudge
          await journal($, { ev: 'research.waiting', step: step.id })
        } else if (!quietTurn && (e as any).reason === 'answer' && !(e as any).isAborted && (!creativeTurn || E.plainQuestion(String((e as any).answer ?? '')))) {
          // (a turn the creative started — "what do you mean?" — answered in plain text is a conversation, not a stall:
          // nudged only when the reply itself asks them something in plain text)
          // A live window: nobody types into a plain-text question they didn't notice. The engine says so at once
          // (at most MAX_NUDGES times per try) instead of waiting for the watchdog. Not after the creative's own
          // "bmuz doctor / undo" (those turns end open on purpose) or an Esc.
          const key = `${step.id}#${ctx.state.retries[step.id] || 0}`
          if (nudges.key !== key) nudges = { key, n: 0 }
          const text = E.nudgeFor(step, String((e as any).answer ?? ''), nudges.n)
          if (text) {
            nudges.n += 1
            await journal($, { ev: 'nudge', step: step.id, n: nudges.n, question: E.plainQuestion(String((e as any).answer ?? '')) })
            await $.prompt.submit({ text })
          }
        }
      }
    }
    quietTurn = false
    creativeTurn = false
    return r
  })

  // Slash commands for a live window: they hand the work to a timer, since a
  // command hook may not start a turn itself.
  on('command.run', { command: 'bmuz-go' }, async $ => {
    if (!ctx) return { text: 'No bmuz.json here: BMUZ is off in this folder.' }
    if (ctx.broken) return { text: `BMUZ engine: ${ctx.broken}` }
    $.clock.after(50, () => { advance($, true, { timer: true, go: true }) })
    return { text: 'BMUZ engine: starting.' }
  })

  on('command.run', { command: 'bmuz-stage' }, async ($, e) => {
    if (!ctx) return { text: 'No bmuz.json here: say "bmuz new" to start a game in this folder.' }
    if (ctx.broken && !ctx.mismatch) return { text: `BMUZ engine: ${ctx.broken}` }
    const [to = '', at = ''] = String((e as any).args || '').trim().toLowerCase().split(/\s+/)
    if (!to) return { text: `Say /bmuz-stage <stage>, one of ${E.STAGES.map(s => s.id).join(', ')}.` }
    const why = await switchStage($, to, at || null, await carried($, ctx.pipeline.next ?? null))
    if (why) return { text: `BMUZ engine: didn't move: ${why}.` }
    $.clock.after(50, () => { advance($, false, { timer: true }) })
    return { text: `BMUZ engine: moved on to ${E.stageOf(to)?.name ?? to}; the last stage's record is kept in .bmuz/stages/.` }
  })

  on('command.run', { command: 'bmuz-approve' }, async ($, e) => {
    if (!ctx) return { text: 'No bmuz.json here.' }
    const step = ctx.state.current ? E.stepById(ctx.pipeline, ctx.state.current) : null
    if (!step || step.kind !== 'gate') return { text: 'No gate is open.' }
    const answer = String((e as any).args || '').trim()
    const opts = E.gateWords(step, ctx.script, vars()).options
    if (!opts.includes(answer)) return { text: `The gate is still open. Pick one of: ${opts.join(' / ')}` }
    await applyGate($, step, answer)
    $.clock.after(50, () => { advance($, false, { timer: true }) })
    return { text: `BMUZ engine: gate answered "${answer}".` }
  })

  on('command.run', { command: 'bmuz-status' }, async $ => {
    if (!ctx) return { text: 'No bmuz.json here.' }
    return { text: `${E.bandText(ctx.pipeline, ctx.state, await $.clock.now())}\n${JSON.stringify(ctx.state)}` }
  })

  on('command.run', { command: 'bmuz-doctor' }, async $ => {
    if (!ctx) return { text: 'No bmuz.json here.' }
    return { text: await doctorCommand($) }
  })

  on('command.run', { command: 'bmuz-undo' }, async ($, e) => {
    if (!ctx) return { text: 'No bmuz.json here.' }
    if (ctx.broken) return { text: `BMUZ engine: ${ctx.broken}` }
    const to = String((e as any).args || '').trim()
    return { text: to ? await doUndo($, to) : undoMenu() }
  })

  on('command.run', { command: 'bmuz-retry' }, async $ => {
    if (!ctx) return { text: 'No bmuz.json here.' }
    if (ctx.broken) return { text: `BMUZ engine: ${ctx.broken}` }
    const out = await doRetry($)
    if (out.ok) $.clock.after(50, () => { advance($, false, { timer: true }) })
    return { text: out.text }
  })

  // F231: the engine's own tool rows (step_done, ask_paste) as one dim line, never their raw JSON. ctrl+o (expanded)
  // still shows everything; a refusal shows its reason as Claude Code draws it.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const p: any = (e as any).props || {}
    // F241 task 5 (B008): the script words Claude Code summarised, drawn by the engine on their own row as a reply's text
    const row = engineRows.get(String(p.tool_use_id ?? ''))
    if (row && !p.isExpanded) {
      const { Box, Markdown } = $.ui.resolve(e) as any
      const tree = (
        <Box>
          <Markdown text={row.words} />
        </Box>
      )
      // (review 2b: now they're on screen — "shown", and they count as said at the turn's end)
      if (!row.drawn) {
        row.drawn = true
        if (turnSaid.step === row.step) turnSaid = { ...turnSaid, lines: turnSaid.lines.map(l => (row.ids.includes(l.id) ? { ...l, shown: true } : l)) }
        void journal($, { ev: 'shown', step: row.step, by: 'engine', lines: row.ids, row: String(p.tool_use_id) })
      }
      return tree
    }
    const label = E.toolRowLabel(p.tool, p.output, p.isErrored)
    if (!label || p.isExpanded) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text dimColor>{label}</Text>
      </Box>
    )
  })
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const p: any = (e as any).props || {}
    if (!E.toolRowLabel(p.tool, p.output, p.isErrored) || p.isExpanded) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box key="bmuz-quiet" />
  })

  // The band, and under it BMUZ's own card (F247) — one AbovePrompt hook draws both.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = (await read($, band)) as BmuzBand | null
    const c = (await read($, cardAtom)) as BmuzCard | null
    if (!b && !c) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const color = b ? (b.status === 'blocked' ? 'red' : b.status === 'waiting' ? 'yellow' : b.status === 'done' ? 'green' : 'cyan') : 'cyan'
    const bandRow = b ? <Box key="bmuz-band"><Text color={color}>{b.text}</Text></Box> : null
    // (Claude Code's survey takes the space while it is up: the card waits under it, as in the proof)
    if (!c || (e as any).props?.hasSurvey) return bandRow || next(e)
    if (c.mode === 'closed') {
      return (
        <Box flexDirection="column">
          {bandRow}
          <Text dimColor>BMUZ card closed · your answers are kept · "bmuz go" brings it back</Text>
        </Box>
      )
    }
    const short = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n)}…` : t)
    // The step row: ✓ answered · ● now · ○ still to come (a group); one question shows just its name
    const steps = (
      <Box key="card-steps">
        {c.lines.map((l, k) => {
          const done = !!c.answers[k]
          const now = c.mode !== 'review' && k === c.i
          return (
            <Text key={`step:${k}`} color={now ? 'cyan' : done ? 'green' : undefined} bold={now} dimColor={!now && !done}>
              {c.lines.length > 1 ? `${done ? '✓' : now ? '●' : '○'} ` : ''}{l.header}{k < c.lines.length - 1 ? '  ·  ' : ''}
            </Text>
          )
        })}
        <Text>     </Text>
        <Button key="card-close" plain dimColor label="✕ close (nothing is sent)" onPress={() => cardButton($, { close: true })} />
      </Box>
    )
    // (review fix 3: the hand-off card's numbered questions wait while this card takes the numbers typed)
    const handoffLine = c.handoffWaits ? <Text key="card-handoff" dimColor>Answers to the hand-off card's questions wait until this card is done</Text> : null
    if (c.mode === 'review') {
      return (
        <Box flexDirection="column">
          {bandRow}
          <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
            {steps}
            <Text> </Text>
            {handoffLine}
            <Text bold>Check your answers. Nothing goes on until you submit.</Text>
            {E.cardSummary(c).map((r: any) => (
              <Box key={`sum:${r.i}`}>
                <Text color="green">✓ {r.header}: </Text>
                <Text>{short(r.shown)}  </Text>
                <Button key={`change:${r.i}`} plain dimColor label="change" onPress={() => cardButton($, { change: r.i })} />
              </Box>
            ))}
            <Text> </Text>
            <Box>
              <Button key="card-submit" plain label="Submit answers" onPress={() => cardButton($, { submit: true })}>
                <Text backgroundColor="green" color="black" bold> Submit answers </Text>
              </Button>
              <Text dimColor>  or type "submit", then Enter</Text>
            </Box>
          </Box>
        </Box>
      )
    }
    const line = c.lines[c.i]
    const prev = c.lines.length > 1 && c.i > 0 && c.answers[c.i - 1] ? E.cardShown(c.answers[c.i - 1]) : ''
    return (
      <Box flexDirection="column">
        {bandRow}
        <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
          {steps}
          {handoffLine}
          {prev ? <Text dimColor>✓ {c.lines[c.i - 1].header}: {short(prev)}</Text> : null}
          {line.parts ? <Text>{line.parts}</Text> : null}
          <Text> </Text>
          <Text>{line.question}</Text>
          <Text> </Text>
          {line.choices.map((ch, k) => {
            const pointed = c.mode === 'asking' && c.pointed === k
            return (
              <Box key={`row:${c.i}:${ch.n}`}>
                <Button key={`pick:${c.i}:${ch.n}`} plain label={ch.label} onPress={() => cardButton($, { choice: k })}>
                  <Text color="cyan">{ch.n}: </Text>{ch.label}{ch.description ? <Text dimColor> — {ch.description}</Text> : null}
                </Button>
                {pointed ? <Text color="yellow" bold>   ← type it in the chat box below</Text> : null}
              </Box>
            )
          })}
          <Text> </Text>
          <Box>
            <Text dimColor>{c.mode === 'reading' ? 'Claude is reading your answer… · ' : '0 skip for now · ask me anything about it · '}</Text>
            <Button key="card-why" plain label="What's this for?" onPress={() => cardButton($, { why: true })}>
              <Text backgroundColor="cyan" color="black"> What's this for? </Text>
            </Button>
          </Box>
        </Box>
      </Box>
    )
  })

  // F247: the chat box's hint says what to type for the card (the pointed choice's hint, a number, or "submit")
  on('ui.render', { component: 'Placeholder' }, async ($, e, next) => {
    const c = (await read($, cardAtom)) as BmuzCard | null
    const text = E.cardPlaceholder(c)
    if (!text) return next(e)
    return next({ ...(e as any), props: { ...((e as any).props || {}), text } })
  })
}

// A press on BMUZ's card. Nothing answers here (nothing answers before Enter, Muzzy round 9): a whole answer's number
// goes into the chat box, a way to answer by typing points the hint at itself, "Submit answers" puts "submit" there.
// The close, a "change" and "What's this for?" act at once.
async function cardButton($: any, what: { choice?: number, close?: boolean, change?: number, submit?: boolean, why?: boolean }) {
  if (!ctx) return
  const c = E.cardHeld(ctx.state)
  if (!c || c.mode === 'closed') return
  const line = c.lines[c.i]
  if (what.choice !== undefined && c.mode === 'asking') {
    const ch = line.choices[what.choice]
    if (!ch) return
    if (ch.hint !== undefined) {
      ctx.state = { ...ctx.state, card: { ...c, pointed: what.choice } }
      await save($)
      return
    }
    await $.prompt.fill({ text: `${ch.n} `, mode: 'replace' })
    return
  }
  if (what.submit && c.mode === 'review') {
    await $.prompt.fill({ text: 'submit', mode: 'replace' })
    return
  }
  if (what.change !== undefined && c.mode === 'review' && c.lines[what.change]) {
    const k = c.lines[what.change].choices.findIndex((x: any) => x.hint !== undefined)
    ctx.state = { ...ctx.state, card: { ...c, mode: 'asking', i: what.change, pointed: k < 0 ? null : k } }
    await save($)
    return
  }
  if (what.close) {
    ctx.state = { ...ctx.state, card: c.kind === 'step' || c.kind === 'gate' ? { ...c, mode: 'closed' } : c.under || null }
    await journal($, { ev: 'card.closed', step: c.step, kind: c.kind, left: E.cardLeft(c), via: 'button' })
    await save($)
    return
  }
  if (what.why) {
    const why = line.why || 'it is the question this step settles.'
    await journal($, { ev: 'card.why', step: c.step, line: line.id })
    await $.prompt.submit({ text: `BMUZ engine — the creative clicked "What's this for?" on BMUZ's card "${line.header}" (line "${line.id}"). Tell them in one or two plain lines what this question is for: ${why} Say the card is still waiting for their answer (nothing of its choices), then end your turn.` })
  }
}
