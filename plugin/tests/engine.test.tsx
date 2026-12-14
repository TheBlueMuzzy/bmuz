// The mod under `claude plugin test`: the real hooks, a fake project in memory beneath them.
import { expect, mock, test } from 'claude-code/testing'
import * as E from '../hooks/engine.js'

const PIPE = {
  id: 'hello',
  version: 1,
  steps: [
    { id: 'name', kind: 'talk', needs: [], tools: ['AskUserQuestion'], craft: 'craft/name.md', done: { type: 'result-has', key: 'name' } },
    { id: 'approve', kind: 'gate', needs: ['name'], question: 'Approve {name}?', options: ['Change the name', 'Approve'], approve: 'Approve', backTo: 'name' },
    { id: 'plan', kind: 'script', needs: ['approve'], run: ['node', 'x.mjs'], writes: ['plan.json'], done: { type: 'file-json-has', path: 'plan.json', key: 'name' } },
    { id: 'review', kind: 'talk', needs: ['plan'], tools: ['Read', 'Glob', 'Grep'], craft: 'craft/review.md', handoff: true, done: { type: 'result-has', key: 'verdict' } },
  ],
}

// A hand-off card with every part (F213, docs/handoff-card.md).
const CARD = { title: 'Hello page for Moon Goat', done: 'it matches the plan', see: 'a heading', try: 'open hello.html', proof: ['read both files'], todos: 'none', next: 'nothing to type' }

function state(over: Record<string, unknown>) {
  return JSON.stringify({ pipeline: 'hello', current: null, status: 'idle', results: { name: 'Moon Goat' }, retries: {}, finished: [], blocked: null, startedAt: 1, ...over })
}

// F215 review fix 3: a crash part way through: the n-th write or delete inside /proj/.bmuz/ from now on fails (and so
// does everything after it in that run), as if the window closed there. 0 = no crash.
const crash = { at: 0, seen: 0, down: false }
function crashes(path: string) {
  if (!crash.at || !path.startsWith('/proj/.bmuz/')) return false
  if (crash.down) return true
  crash.seen += 1
  if (crash.seen >= crash.at) crash.down = true
  return crash.down
}

// A fake disk and session beneath the plugin. Returns the files, the calls the tools got, and the runs.
// onRun: what a command answers (default: exit 0, "{}").
function world(on: any, files: Record<string, string>, onRun?: (argv: string[]) => { exitCode: number, stdout: string }) {
  const reached: string[] = []
  const runs: string[][] = []
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/proj' }))
  on('session.id', () => ({ value: 'test-session' }))
  // the plugin reads its pipeline from its own folder: any path ending in pipelines/hello.json is PIPELINE
  // (the engine hands paths over in the platform's spelling, C:\proj\... on Windows)
  const key = (p: string) => {
    const unix = p.split(String.fromCharCode(92)).join('/').replace(/^[A-Za-z]:/, '')
    if (/pipelines.hello[.]json$/.test(unix)) return 'PIPELINE'
    // (F225: other pipelines, for stage switches, are PIPELINE:<name>)
    const other = unix.match(/plugin\/pipelines\/([\w-]+)[.]json$/) || unix.match(/\/pipelines\/([\w-]+)[.]json$/)
    if (other && !unix.startsWith('/proj/')) return `PIPELINE:${other[1]}`
    // (F232: the plugin's script, <root>/script.md, is SCRIPT)
    if (/\/script[.]md$/.test(unix) && !unix.startsWith('/proj/')) return 'SCRIPT'
    // craft notes live in the plugin too: <root>/craft/x.md is craft/x.md
    const craft = unix.match(/(craft\/[\w-]+[.]md)$/)
    return craft ? craft[1] : unix
  }
  on('fs.exists', (_: any, e: any) => ({ value: key(e.path) in files }))
  on('fs.read', (_: any, e: any) => (key(e.path) in files ? { value: files[key(e.path)] } : { deny: 'ENOENT' }))
  on('fs.write', (_: any, e: any) => {
    if (crashes(key(e.path))) return { deny: 'the window was closed (test crash)' }
    files[key(e.path)] = e.text
    return { value: undefined }
  })
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__bmuz__${e.name}` } }))
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_: any, e: any) => {
    runs.push([...e.argv])
    // the engine's own delete (rollback, a stage switch moving checkpoints away) really deletes on the fake disk
    if (/rm[.]mjs$/.test(String(e.argv[1] ?? ''))) {
      if (crashes(key(String(e.argv[2])))) return { deny: 'the window was closed (test crash)' }
      delete files[key(String(e.argv[2]))]
    }
    const said = onRun ? onRun([...e.argv]) : { exitCode: 0, stdout: '{}' }
    return { value: { ...said, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', (_: any, e: any) => {
    reached.push(String(e.tool))
    // (F216 review fix 5: a Write really writes, so the engine sees the file before and after a step's own call)
    if (e.tool === 'Write' && typeof e.file_path === 'string' && typeof e.content === 'string') files[key(e.file_path)] = e.content
    return { result: 'ran' }
  })
  files['/proj/bmuz.json'] = '{"pipeline":"hello","watchdogTickMs":3600000}'
  return { files, reached, runs }
}

// A refusal reaches a plugin's own call as { deny }, a session's as an errored result.
function refused(r: any) {
  return typeof r?.deny === 'string' || r?.isError === true
}

function why(r: any) {
  return String(r?.deny ?? r?.text)
}

function base(over: Record<string, unknown>) {
  return { PIPELINE: JSON.stringify(PIPE), 'craft/name.md': 'Ask the name.', 'craft/review.md': 'Review it.', '/proj/.bmuz/state.json': state(over) } as Record<string, string>
}

async function start($: any, interactive: boolean) {
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: interactive })
}

test('check 1: a tool from a later step is refused, and the deviation is journaled', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  // a live window: someone is there to answer, so the step's question is allowed
  await start($, true)
  const write: any = await $.tool.call({ tool: 'Write', file_path: '/proj/x.txt', content: 'x' } as any)
  expect(refused(write)).toBe(true)
  expect(why(write)).toMatch(/out of order/)
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(ask)).toBe(false)
  expect(w.reached).toEqual(['AskUserQuestion'])
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"deviation".*"tool":"Write"/)
})

test('check 15 (fix 1): an auto run never asks; its questions land in questions.md with the default taken', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, false) // nobody can answer: an auto run
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(ask)).toBe(true)
  expect(why(ask)).toMatch(/auto run, nobody is here to answer/)
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat', asks: [{ question: 'Name the game?', picked: 'Moon Goat' }] } } as any)
  expect(refused(done)).toBe(false)
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/- \[ \] \d{4}-\d\d-\d\d · step name: Name the game\? — went with: Moon Goat/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).results).toEqual({ name: 'Moon Goat' }) // "asks" isn't a result
})

test('check 15 (fix 1): an auto run whose turn ends without step_done is told nobody is coming, then BLOCKS', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, false)
  for (let i = 0; i < 3; i++) await $.turn.complete({ answer: 'Red or blue?', durationMs: 1, isAborted: false, turnId: `t${i}` } as any)
  expect(prompts.filter(p => /nobody will answer/.test(p)).length).toBe(2)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('blocked')
})

test('check 15: a session that lists the question tool but refuses it (a background session) turns into an auto run', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'not available in this session', isError: true }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, true) // says it's interactive, like a background session does
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"auto.detected"/)
  await $.turn.complete({ answer: 'What is your game called?', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(prompts.some(p => /nobody will answer/.test(p))).toBe(true) // the turn-end rule keeps it moving
})

test('live check 2026-11-08: a person pressing Esc on the question does not make the session an auto run', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: "The user doesn't want to proceed with this tool use. The tool use was rejected.", isError: true }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"auto.detected"/)
  // still a person's window: plan mode may hand in its plan
  const exit: any = await $.tool.call({ tool: 'ExitPlanMode' } as any)
  expect(refused(exit)).toBe(false)
})

// The refusal Claude Code gave in the live run (2026-11-10 14:37, Ideate's gaps), word for word.
const SHAPE_REFUSAL = '<tool_use_error>InputValidationError: This call included a question with fewer than 2 options, so it was rejected and the person never saw it. A question with a single option has no decision in it. Do not retry this call and do not invent a filler second option. Instead, state the one path you were going to offer as the approach you are taking, then continue with the task.\n\n[\n  {\n    "origin": "array",\n    "code": "too_small",\n    "minimum": 2,\n    "inclusive": true,\n    "path": [\n      "questions",\n      3,\n      "options"\n    ],\n    "message": "Too small: expected array to have >=2 items"\n  }\n]</tool_use_error>'

test('F231: a question box Claude Code refuses for its shape is a failed ask, never "nobody is here" (live run: the rest ran unattended)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: SHAPE_REFUSAL, isError: true }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Who plays?', options: [{ label: 'Two people' }, { label: 'Four' }] }] } as any)
  expect(JSON.stringify(r)).toMatch(/fewer than 2 options/) // handed back to Claude as it is
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"auto.detected"/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"ask.refused","step":"name"/)
  // still a live window: the next question goes through, not "auto run, nobody is here"
  const again: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(why(again)).not.toMatch(/auto run/)
})

// A live talk step with a 1 s watchdog ticking every 500 ms; prompts recorded.
function stallWorld(on: any) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('turn.start', (_: any, e: any) => ({ text: e.text, turnId: e.turnId }))
  const w = world(on, base({ current: 'name', status: 'working', startedAt: 1000 }))
  w.files['/proj/bmuz.json'] = '{"pipeline":"hello","watchdogMs":1000,"watchdogTickMs":500}'
  const evs = (ev: string) => (w.files['/proj/.bmuz/journal.jsonl'] || '').split('\n').filter(l => l.includes(`"ev":"${ev}"`)).length
  return { w, prompts, evs }
}

// A live start picks the run up from a timer: let that turn end, so the step is running before the test begins.
async function pickedUp($: any, clock: any) {
  await clock.advance(1600)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't0' } as any)
}

test('F231: the watchdog never counts a step as stalled while its question box waits on the creative; the clock restarts at their answer', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let answer: (v: any) => void = () => {}
  on('tool.call', { tool: 'AskUserQuestion' }, () => new Promise(res => { answer = res }))
  const { evs } = stallWorld(on)
  await start($, true)
  const asked: any = $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Where is your game?', options: [{ label: 'a' }, { label: 'b' }] }] } as any)
  await clock.advance(10_000) // the creative is away; the box stays open
  expect(evs('watchdog')).toBe(0)
  answer({ result: 'Your questions have been answered: "Where is your game?"="a".' })
  await asked
  await clock.advance(600) // just answered: not stalled
  expect(evs('watchdog')).toBe(0)
  await clock.advance(2000) // then nothing for longer than the limit: a stall as before
  expect(evs('watchdog')).toBe(1)
})

test('F231: a stall seen while a turn runs is held to that turn\'s end, and dropped when the creative answered meanwhile', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const { prompts, evs } = stallWorld(on)
  await start($, true)
  await pickedUp($, clock)
  await $.turn.start({ text: '', turnId: 't1' } as any)
  await clock.advance(5000)
  expect(evs('watchdog.held')).toBe(1)
  expect(evs('retry')).toBe(0) // no restart sent behind the running turn
  await $.prompt.submit({ text: 'here are my notes' } as any) // the creative answers
  const before = prompts.length
  await $.turn.complete({ answer: 'Thanks.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(evs('watchdog.dropped')).toBe(1)
  expect(evs('retry')).toBe(0)
  expect(prompts.slice(before).some(p => /^BMUZ step "name"/.test(p))).toBe(false)
})

test('F231: a held stall with no answer meanwhile restarts the step at the turn\'s end', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const { prompts, evs } = stallWorld(on)
  await start($, true)
  await pickedUp($, clock)
  await $.turn.start({ text: '', turnId: 't1' } as any)
  await clock.advance(5000)
  expect(evs('retry')).toBe(0)
  await $.turn.complete({ answer: 'Working on it.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(evs('retry')).toBe(1)
  expect(prompts.some(p => /^BMUZ step "name"/.test(p))).toBe(true)
})

test('F231: the engine refuses a question with one option (or more than 4) itself, plainly, before Claude Code sees it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  const one: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which frame?', header: 'Frame', options: [{ label: 'The arcade one' }] }] } as any)
  expect(why(one)).toMatch(/"Frame" has 1 option; the question box takes 2 to 4 real options/)
  const five: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Pick', options: ['a', 'b', 'c', 'd', 'e'].map(label => ({ label })) }] } as any)
  expect(why(five)).toMatch(/has 5 options/)
  expect(w.reached).not.toContain('AskUserQuestion')
  const two: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Pick', options: [{ label: 'a' }, { label: 'b' }] }] } as any)
  expect(refused(two)).toBe(false)
})

test('live look 2026-11-10: a question box closed without an answer (an empty "Type something.") is not nudged; the next open turn is', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let reply: any = { result: 'User rejected tool use', isError: true }
  on('tool.call', { tool: 'AskUserQuestion' }, () => reply)
  const { w, prompts } = shown(on)
  await start($, true)
  const nudged = () => prompts.filter(p => /^BMUZ engine — this message comes from the BMUZ engine, not the creative \(step "ask"\)/.test(p)).length
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Your material?' }] } as any)
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"auto.detected"/)
  await $.turn.complete({ answer: 'Nothing came through. Paste it as your next message, or say carry on.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(nudged()).toBe(0)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"ask.declined"/)
  // a later turn that stalls without the box is nudged as before
  await $.turn.complete({ answer: 'Some thoughts.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(nudged()).toBe(1)
})

// ---- F232 task 2: the script — Claude asks for a line by id, the engine hands back the exact words; free answers in
// the chat (the next message is the answer, F228's ask for links generalised), choices in the script's own boxes ----
const SAY = 'mcp__bmuz__say'
const ASK = 'Share your links — paste them with Alt+V. I can read Google Drive folder and/or doc links, GitHub links, and even folder and file links from your computer. If you don\'t want to share any links, just say "never mind".'
const BAND = { component: 'AbovePrompt', props: { bodyColumns: 120, hasSurvey: false, isWorking: false, maxRows: 30 } }
// A small script, in the plugin's format (plugin/script.md).
const SCRIPT = [
  '# Test script', '',
  '## ideate.material · free', '**Your Material**', ASK, '',
  '## ideate.idea · free', '**Your Idea**', 'Tell me about your game in your own words.', '',
  '## define.pitch · say', '**The Pitch**', 'The game in a few lines, so anyone gets it in ten seconds.', '',
  '## define.pitch.how · box', '? How\'s that?', 'header: The pitch', '- Keep it', '- Change something — next, tell me what', '',
  '## define.long · say', 'x '.repeat(200).trim(), '',
  '## define.lock.box · box', '? Lock the concept?', 'header: Lock', '- Not yet: change something — next, tell me what', '- Lock it: on to Design', '',
].join(String.fromCharCode(10))

// The "shown" world, its step "ask" saying script lines; every prompt keeps its context lines (prompts[i]).
function sayWorld(on: any, opening: string[] | null = null) {
  const s = shown(on)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = ['ideate.material', 'ideate.idea', 'define.pitch', 'define.pitch.how', 'define.long']
  if (opening) p.steps[0].opening = opening
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files.SCRIPT = SCRIPT
  return s
}
const nudges = (prompts: string[]) => prompts.filter(p => /^BMUZ engine — this message comes from the BMUZ engine, not the creative \(step "ask"\)/.test(p)).length
const events = (w: any) => w.files['/proj/.bmuz/journal.jsonl'].split('\n').filter(Boolean).map((l: string) => JSON.parse(l))
const said = (r: any) => JSON.parse(String(r.result))

// ---- F247: BMUZ's own card (docs/card-format.md) ----
const CARD_LINES = [
  '', '## t.how · box', '? How\'s that?', 'header: The pitch', 'why: the pitch is what anyone hears first',
  '- Keep it', '- Change something — hint: Type what to change, then Enter', '',
  '## t.where · box', '? Where do people play it?', 'header: Where', '- Phone', '- Computer', '- Somewhere else — hint: Type where', '',
  '## t.lock · box', '? Lock the concept?', 'header: Lock', 'pick: only', '- Not yet', '- Lock it', '',
].join(String.fromCharCode(10))
function bmuzCardWorld(on: any) {
  const s = sayWorld(on)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 't.how', 't.where', 't.lock']
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files.SCRIPT = SCRIPT + CARD_LINES
  return s
}
const cardOf = (w: any) => JSON.parse(w.files['/proj/.bmuz/state.json']).card
const typeIn = ($: any, text: string) => $.prompt.submit({ text } as any) as Promise<any>

test('F247: a box line puts BMUZ\'s card up above the chat box — Claude gets no box to ask, AskUserQuestion is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bmuzCardWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 't.how' } as any)
  expect(refused(r)).toBe(false)
  expect(said(r).box).toBeUndefined()
  expect(said(r).card).toEqual(['The pitch'])
  expect(said(r).then).toBe(E.CARD_THEN)
  const c = cardOf(w)
  expect(c).toMatchObject({ step: 'ask', kind: 'step', mode: 'asking', i: 0, pointed: 1 })
  expect(c.lines[0]).toMatchObject({ id: 't.how', header: 'The pitch', question: "How's that?", why: 'the pitch is what anyone hears first' })
  expect(c.lines[0].choices.map((x: any) => x.label)).toEqual(['Keep it', 'Change something'])
  const ui = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', ...BAND } as any)
  expect(await ui.find({ type: 'Text', text: "How's that?" })).toBeDefined()
  expect(await ui.find({ type: 'Button', label: 'Keep it' })).toBeDefined()
  expect(await ui.find({ type: 'Button', label: "What's this for?" })).toBeDefined()
  await ui.unmount()
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(ask)).toBe(true)
  expect(why(ask)).toMatch(/BMUZ asks with its own card, never AskUserQuestion/)
})

test('F247: a picked number is his answer at Enter — stored at once ("q"="label" + more), his message becomes the receipt with the note', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bmuzCardWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 't.how' } as any)
  const out = await typeIn($, '1 but shorter')
  expect(out?.drop).toBeUndefined()
  const last = prompts[prompts.length - 1]
  expect(last.startsWith(`Keep it${E.CARD_JOIN}but shorter`)).toBe(true)
  expect(last).toMatch(/BMUZ engine/)
  expect(events(w).find((j: any) => j.ev === 'answer')).toMatchObject({ step: 'ask', lines: ['t.how'], via: 'card', ruling: 'option', text: '"How\'s that?"="Keep it"', more: 'but shorter' })
  expect(cardOf(w) ?? null).toBe(null)
})

test('F247: his own words are held for Claude\'s ruling — step_done waits; asked back keeps the card on that question; an answer stores it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bmuzCardWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 't.how' } as any)
  const p0 = prompts.length
  const out = await typeIn($, 'what is a pitch?')
  expect(out?.drop).toBeUndefined()
  expect(prompts.length).toBe(p0 + 1)
  expect(prompts[prompts.length - 1]).toMatch(/^what is a pitch\?/)
  expect(prompts[prompts.length - 1]).toMatch(/"ruling"/)
  expect(cardOf(w).mode).toBe('reading')
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  expect(refused(done)).toBe(true)
  const back: any = await $.tool.call({ tool: SAY, ruling: 'asked back' } as any)
  expect(refused(back)).toBe(false)
  expect(cardOf(w).mode).toBe('asking')
  expect(events(w).some((j: any) => j.ev === 'answer')).toBe(false)
  await typeIn($, 'make it about the weather')
  const ok: any = await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(refused(ok)).toBe(false)
  expect(events(w).find((j: any) => j.ev === 'answer')).toMatchObject({ step: 'ask', line: 't.how', via: 'card', text: 'make it about the weather', ruling: 'answer' })
  expect(cardOf(w) ?? null).toBe(null)
})

test('F247: a way to answer by typing — its number points the hint (nothing sent); the chat box\'s hint says what to type', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bmuzCardWorld(on)
  // (Claude Code's own Placeholder, under the mod: what text it is handed)
  let placeholder = ''
  on('ui.render', { component: 'Placeholder' }, (_: any, e: any, next: any) => { placeholder = String(e.props?.text); return next(e) })
  await start($, true)
  await $.tool.call({ tool: SAY, line: 't.where' } as any)
  expect(cardOf(w).pointed).toBe(2)
  const out = await typeIn($, '3')
  expect(out?.drop).toBe('Type where')
  const ui = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', component: 'Placeholder', props: { text: 'Try "fix lint errors"', file: null } } as any)
  expect(placeholder).toBe('Type where')
  await ui.unmount()
  expect(E.cardPlaceholder(cardOf(w))).toMatch(/Type where/)
})

test('F247: several box lines are one card — answers saved one by one, a summary, "submit" sends the receipt; the step waits until then', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bmuzCardWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: ['t.how', 't.where'] } as any)
  expect(said(r).card).toEqual(['The pitch', 'Where'])
  expect((await typeIn($, '1'))?.drop).toMatch(/^Saved: Keep it/)
  expect(cardOf(w).i).toBe(1)
  expect((await typeIn($, '1'))?.drop).toMatch(/Check your answers/)
  expect(cardOf(w).mode).toBe('review')
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  expect(refused(done)).toBe(true)
  await typeIn($, 'submit')
  expect(prompts[prompts.length - 1]).toMatch(/^My answers:\n• The pitch: Keep it\n• Where: Phone/)
  expect(events(w).filter((j: any) => j.ev === 'answer').length).toBe(2)
  expect(cardOf(w) ?? null).toBe(null)
})

test('F247: "close" puts the card away (nothing sent, answers kept); chat passes with a note; "bmuz go" brings it back; "0" skips', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bmuzCardWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 't.how' } as any)
  expect((await typeIn($, 'close'))?.drop).toMatch(/Card closed/)
  expect(cardOf(w).mode).toBe('closed')
  await typeIn($, 'how long will this take?')
  expect(prompts[prompts.length - 1]).toMatch(/is closed: the creative closed it/)
  await typeIn($, 'bmuz go')
  expect(cardOf(w).mode).toBe('asking')
  await typeIn($, '0')
  expect(events(w).some((j: any) => j.ev === 'card.skip')).toBe(true)
})

test('F247: a pick-only card takes no typed words: they are chat, and the card stays', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bmuzCardWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 't.lock' } as any)
  await typeIn($, 'what happens if I lock it?')
  expect(cardOf(w).mode).toBe('asking')
  expect(events(w).some((j: any) => j.ev === 'answer')).toBe(false)
  expect(prompts[prompts.length - 1]).toMatch(/^what happens if I lock it\?/)
})

test('F232: a free line comes back word for word and opens "the next message is the answer"; said as written, the turn ends open with no nudge', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'ideate.material' } as any)
  expect(refused(r)).toBe(false)
  expect(said(r).say).toBe(`**Your Material**${String.fromCharCode(10)}${ASK}`)
  expect(said(r).then).toMatch(/whole reply .* end your turn\. The creative's next chat message is the answer/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ step: 'ask', line: 'ideate.material' })
  const ui = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', ...BAND } as any)
  expect(await ui.find({ type: 'Text', text: /^BMUZ · / })).toBeDefined()
  expect(await ui.findAll({ type: 'Input' })).toHaveLength(0)
  await ui.unmount()
  await $.turn.complete({ answer: `Your Material${String.fromCharCode(10)}${ASK}`, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(nudges(prompts)).toBe(0)
  expect(events(w).find((j: any) => j.ev === 'said')).toMatchObject({ lines: ['ideate.material'], missing: [] })
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"ask.waiting"/)
})

test('F232: the creative\'s next message is the answer — journaled with its line, the question closed, Claude told to take its links', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'ideate.material' } as any)
  const links = 'https://drive.google.com/drive/folders/abc1234567\nhttps://github.com/TheBlueMuzzy/lamp C:\\Users\\Muzzy\\notes'
  await $.prompt.submit({ text: links } as any)
  // (F245: held for Claude's ruling first; ruled an answer, it is stored as it always was)
  expect(events(w).find((j: any) => j.ev === 'reply')).toMatchObject({ step: 'ask', line: 'ideate.material', via: 'typed', text: links })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toBeNull()
  const last = prompts[prompts.length - 1]
  expect(last.startsWith(links)).toBe(true)
  expect(last).toMatch(/"ruling"[\s\S]*the ask for links/)
  const ok: any = await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(events(w).find((j: any) => j.ev === 'answer')).toMatchObject({ step: 'ask', line: 'ideate.material', via: 'typed', text: links, ruling: 'answer' })
  expect(said(ok).then).toMatch(/this message answers your ask for links/)
  // any other free line: told which line it answers
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.prompt.submit({ text: 'A card game about gardens.' } as any)
  expect(said(await $.tool.call({ tool: SAY, ruling: 'answer' } as any)).then).toMatch(/the creative's answer to the script line "ideate\.idea"/)
})

test('F232: "never mind" closes the ask for links as no material', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'ideate.material' } as any)
  await $.prompt.submit({ text: '"Never mind."' } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toBeNull()
  expect(prompts[prompts.length - 1]).toMatch(/said "never mind" to sharing links: carry on with the step with no material/)
  expect(events(w).find((j: any) => j.ev === 'ask.closed')).toMatchObject({ never: true })
})

test('F232: an open question survives a new window, and a "bmuz go" resume says the same words again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  const open = { step: 'ask', line: 'ideate.material', text: `**Your Material**\n${ASK}` }
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ ...JSON.parse(w.files['/proj/.bmuz/state.json']), ask: open })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(prompts.some(p => p.includes(`Your question (script line "ideate.material") is still open: write exactly this as your whole reply and end your turn — **Your Material**\n${ASK}`))).toBe(true)
  // ("bmuz go" itself is not the answer)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toEqual(open)
})

test('F232: a line not written word for word gets the engine\'s correction with the exact words (at most twice)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'define.pitch' } as any)
  await $.turn.complete({ answer: 'The Pitch: the game in a few short lines.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  const fix = prompts[prompts.length - 1]
  expect(fix).toMatch(/The script line "define\.pitch" was not written word for word\. Write exactly this, nothing changed, then carry on:/)
  expect(fix).toMatch(/\*\*The Pitch\*\*\nThe game in a few lines, so anyone gets it in ten seconds\.$/)
  expect(events(w).find((j: any) => j.ev === 'said')).toMatchObject({ lines: ['define.pitch'], missing: ['define.pitch'] })
  // the corrected turn passes
  await $.turn.complete({ answer: 'The Pitch\nThe game in a few lines, so anyone gets it in ten seconds.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(events(w).filter((j: any) => j.ev === 'said')[1]).toMatchObject({ missing: [] })
})

test('F233 6d: a free question ends with "Type your answer below." and stays the last thing on screen: a nudge for a line missed before it writes the question again, last, and ends the turn', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  const NL = String.fromCharCode(10)
  s.w.files.SCRIPT = `${SCRIPT}${NL}## any.type · say · added${NL}Type your answer below.${NL}`
  const { w, prompts } = s
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'define.pitch' } as any)
  const r: any = await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  const idea = `**Your Idea**${NL}Tell me about your game in your own words.${NL}${NL}Type your answer below.`
  expect(said(r).say).toBe(idea)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ line: 'ideate.idea', text: idea })
  // the live look's turn: the question was written, the line before it wasn't
  await $.turn.complete({ answer: `Your Idea${NL}Tell me about your game in your own words.${NL}${NL}Type your answer below.`, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  const fix = prompts[prompts.length - 1]
  expect(fix).toMatch(/The script line "define\.pitch" was not written word for word\. Write exactly this, nothing changed, your open question last \(it must be the last thing they see\), as your whole reply, then end your turn/)
  expect(fix.endsWith(`The game in a few lines, so anyone gets it in ten seconds.${NL}${NL}${idea}`)).toBe(true)
  expect(events(w).filter((j: any) => j.ev === 'nudge').pop()).toMatchObject({ unsaid: ['define.pitch'], again: ['ideate.idea'] })
  // written that way, the turn passes and the question is still open
  await $.turn.complete({ answer: `The Pitch${NL}The game in a few lines, so anyone gets it in ten seconds.${NL}${NL}${idea}`, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(events(w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ missing: [] })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ line: 'ideate.idea' })
})

test('F233: a question list is the step\'s own pool lines (never Claude\'s words), and the free question is the last thing said, ending with "Type your answer below."', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  const NL = String.fromCharCode(10)
  s.w.files.SCRIPT = [SCRIPT, '## any.type · say · added', 'Type your answer below.', '', '## ideate.open.ask · free', '{questions#}', 'Answer in one message, in any order.', '', '## ideate.pool.where · say', 'Where do you picture people playing it: on a phone, a computer, both?', ''].join(NL)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'ideate.open.ask', 'ideate.pool.where']
  // (F234 review fix 3, headless ideate-finished: a pool line that asks a collected answer counts as asked)
  p.steps[0].collects = [{ field: 'platform.where', what: 'Where people play it', chapter: 5, line: 'ideate.pool.where', neededBy: [] }]
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const own: any = await $.tool.call({ tool: SAY, line: 'ideate.open.ask', slots: { questions: ['Anything it should not do?'] } } as any)
  expect(why(own)).toMatch(/each of "questions" is one of this step's pool lines/)
  const after: any = await $.tool.call({ tool: SAY, line: ['ideate.open.ask', 'ideate.pool.where'], slots: { questions: [{ line: 'ideate.pool.where' }] } } as any)
  expect(why(after)).toMatch(/a free question is the last thing said: say "ideate\.pool\.where" before "ideate\.open\.ask"/)
  const ok: any = await $.tool.call({ tool: SAY, line: 'ideate.open.ask', slots: { questions: [{ line: 'ideate.pool.where' }] } } as any)
  expect(said(ok).say).toBe(`1. Where do you picture people playing it: on a phone, a computer, both?${NL}Answer in one message, in any order.${NL}${NL}Type your answer below.`)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).said.lines).toContain('ideate.pool.where')
})

// (F236 task 2 changed this F233 6d test: a wait is no longer the bare "Type your answer below." but the to-do line naming
// what it waits for — the "next, …" words of the option picked; with nothing picked that says what, there is no wait)
test('F233 6d / F236 task 2: "next, tell me what" picked, {"wait": true} says what it waits for, checked like any line; with nothing picked it is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "How\'s that?"="Change something". You can now continue.' }))
  const s = sayWorld(on)
  const NL = String.fromCharCode(10)
  s.w.files.SCRIPT = `${SCRIPT}${NL}## any.type · say · added${NL}Type your answer below.${NL}${NL}## any.wait · say · added${NL}**Your to-do:** {what}, in your next message.${NL}`
  const { w, prompts } = s
  await start($, true)
  // nothing picked yet: no bare wait
  const bare: any = await $.tool.call({ tool: SAY, wait: true } as any)
  expect(refused(bare)).toBe(true)
  expect(why(bare)).toMatch(/a wait says what it waits for/)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any))
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  await $.turn.complete({ answer: "How's that?", durationMs: 1, isAborted: false, turnId: 't0', reason: 'answer' } as any)
  const r: any = await $.tool.call({ tool: SAY, wait: true } as any)
  expect(said(r)).toMatchObject({ say: '**Your to-do:** tell me what, in your next message.' })
  expect(said(r).then).toMatch(/whole reply .* end your turn/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ line: 'wait', text: '**Your to-do:** tell me what, in your next message.' })
  const before = prompts.length
  await $.turn.complete({ answer: 'Your to-do: tell me what, in your next message.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(prompts.length).toBe(before)
  expect(events(w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ lines: ['any.wait'], missing: [] })
  // the pick is used once: a second wait with nothing new picked is refused
  expect(refused(await $.tool.call({ tool: SAY, wait: true } as any))).toBe(true)
})

test('F232: a box comes from the script — asked exactly it reaches the creative; reworded, or with no line asked for, it is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = sayWorld(on)
  await start($, true)
  const none: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Happy?', header: 'x', options: [{ label: 'Yes' }, { label: 'No' }] }] } as any)
  expect(why(none)).toMatch(/every question box in this step comes from the script/)
  const r: any = await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  const box = said(r).box
  expect(box).toEqual({ question: 'How\'s that?', header: 'The pitch', multiSelect: false, options: [{ label: 'Keep it', description: '' }, { label: 'Change something', description: 'next, tell me what' }] })
  const reworded: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ ...box, options: [{ label: 'Keep it' }, { label: 'Change it' }] }] } as any)
  expect(why(reworded)).toMatch(/must have exactly the script's options/)
  const ok: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [box] } as any)
  expect(refused(ok)).toBe(false)
  expect(w.reached).toContain('AskUserQuestion')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).boxes).toEqual([])
})

test('F232: a step with an opening says it first — step_done, a box or another line before it are refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = sayWorld(on, ['ideate.idea'])
  await start($, true)
  expect(why(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any))).toMatch(/opens with its script line first: call mcp__bmuz__say with \{"line": "ideate\.idea"\}/)
  expect(why(await $.tool.call({ tool: SAY, line: 'define.pitch' } as any))).toMatch(/this step opens with "ideate\.idea": say that first/)
  expect(why(await $.tool.call({ tool: SAY, line: 'nope' } as any))).toMatch(/isn't one of this step's lines/)
  const r: any = await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  expect(refused(r)).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).opened).toBe('ask')
})

test('F232: a long line is shown in a turn of its own; at its end the engine carries the step on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'define.long' } as any)
  expect(said(r).then).toMatch(/no question box in this turn/)
  await $.turn.complete({ answer: 'x '.repeat(200).trim(), durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/^BMUZ engine — this message comes from the BMUZ engine, not the creative: carry on with step "ask"/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"continue","step":"ask"/)
})

test('F232 review: a long line said again and again without step_done is carried on twice at most, then left to the stall path', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  const carry = () => prompts.filter(p => /^BMUZ engine — this message comes from the BMUZ engine, not the creative: carry on with step "ask"/.test(p)).length
  for (let i = 1; i <= 4; i++) {
    await $.tool.call({ tool: SAY, line: 'define.long' } as any)
    await $.turn.complete({ answer: 'x '.repeat(200).trim(), durationMs: 1, isAborted: false, turnId: `t${i}`, reason: 'answer' } as any)
  }
  expect(carry()).toBe(2)
  expect(w.files['/proj/.bmuz/journal.jsonl'].match(/"ev":"continue","step":"ask"/g)?.length).toBe(2)
})

// (headless design-garden 2026-11-11: Players & Opponents finished after its opening, its other lines never said)
for (const live of [true, false]) {
  test(`F232 review: step_done before the step's "must" lines were said is refused, naming them (${live ? 'live' : 'auto'} run); said, it passes`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    const { w } = sayWorld(on)
    const p = JSON.parse(w.files.PIPELINE)
    p.steps[0].must = ['define.pitch', 'define.pitch.how']
    w.files.PIPELINE = JSON.stringify(p)
    await start($, live)
    await $.tool.call({ tool: SAY, line: 'define.pitch' } as any)
    const early: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
    expect(String(early.result)).toMatch(/^Not done: the step isn't finished: the script's line "define\.pitch\.how" was never said\. Say it with mcp__bmuz__say/)
    expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).toEqual([])
    await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
    const ok: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
    expect(String(ok.result)).toMatch(/^Recorded/)
    expect(JSON.parse(w.files['/proj/.bmuz/state.json']).said).toBe(null)
  })
}

test('F232: in an auto run a free line opens no question (nobody will type) and the box is never asked', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = sayWorld(on)
  await start($, true)
  await $.prompt.submit({ text: 'bmuz auto' } as any)
  const r: any = await $.tool.call({ tool: SAY, line: 'ideate.material' } as any)
  expect(said(r).then).toMatch(/^Auto run: write exactly the "say" text now, as text in your reply before any other tool call; then take the creative.s answer from the test answers/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask ?? null).toBeNull()
  const b: any = await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  expect(said(b).then).toMatch(/Auto run: nobody can answer the box/)
  expect(why(await $.tool.call({ tool: 'AskUserQuestion', questions: [said(b).box] } as any))).toMatch(/auto run, nobody is here to answer/)
})

test('F232: the say tool in a step without script lines is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  shown(on)
  await start($, true)
  expect(why(await $.tool.call({ tool: SAY, line: 'define.pitch' } as any))).toMatch(/has no script lines to say/)
})

test('F232: a gate with a script box asks its words: an auto run notes the script\'s question; "bmuz approve" takes the box\'s options', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: null, status: 'idle', finished: ['name'] }))
  w.files.SCRIPT = SCRIPT
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: [PIPE.steps[0], { id: 'approve', kind: 'gate', needs: ['name'], line: 'define.lock.box', approve: 'Lock it: on to Design', backTo: 'name' }] })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  expect(events(w).find((j: any) => j.ev === 'gate.pending')).toMatchObject({ step: 'approve', question: 'Lock the concept?', options: ['Not yet: change something', 'Lock it: on to Design'] })
  await $.prompt.submit({ text: 'bmuz approve Lock it: on to Design' } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).toContain('approve')
})

test('F232: a pipeline naming a line the script doesn\'t have refuses to run, with the reason', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = sayWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0].lines.push('define.nope')
  w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  expect(why(await $.tool.call({ tool: 'Read', file_path: '/proj/x' } as any))).toMatch(/the line "define\.nope" isn't in the script/)
})

test('F231: the engine\'s own tool rows draw as one dim line, never their raw JSON (ctrl+o still shows all)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  const row = (tool: string, output: unknown, more: Record<string, unknown> = {}) => ({ tool_use_id: 'toolu_1', tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false, output, ...more })
  const cases: [string, unknown, string][] = [
    [SAY, JSON.stringify({ say: ASK, then: 'Write exactly the "say" text' }), 'BMUZ · script line'],
    ['mcp__bmuz__step_done', 'Step name done.', 'BMUZ · step recorded'],
    ['mcp__bmuz__step_done', 'Not done: the result has no "name". Fix it and call mcp__bmuz__step_done again (retry 1 of 2).', 'BMUZ · step not done yet'],
  ]
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const [tool, output, label] of cases) {
      const ui = await $.ui.mount({ plugin: 'bmuz', surface, component: 'ToolUse', props: row(tool, output) } as any)
      const texts = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text)
      expect(texts).toEqual([label])
      await ui.unmount()
      const res = await $.ui.mount({ plugin: 'bmuz', surface, component: 'ToolResult', props: { tool_use_id: 'toolu_1', tool, output, isErrored: false } } as any)
      expect(await res.findAll({ type: 'Text' })).toHaveLength(0)
      expect(await res.find({ key: 'bmuz-quiet' })).toBeDefined() // the engine's own (empty) drawing, not a skipped hook
      await res.unmount()
    }
  }
})


test('live check 2026-11-08: "bmuz go" while this try\'s flow launch is on its way does not ask again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: null, status: 'idle', finished: ['name', 'approve', 'plan'] }))
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: [...PIPE.steps.slice(0, 3), { id: 'hello', kind: 'flow', needs: ['plan'], workflow: 'bmuz:hello-flow', args: { name: '{name}' } }, { ...PIPE.steps[3], needs: ['hello'] }] })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const asks = () => prompts.filter(p => /Call the Workflow tool/.test(p)).length
  expect(asks()).toBe(1)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't2' } as any)
  expect(asks()).toBe(1)
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"resume"/)
})

test('outside a BMUZ project, a typed "bmuz go" is told plainly that BMUZ is off here', async ($, on) => {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  const w = world(on, {})
  delete w.files['/proj/bmuz.json']
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.prompt.submit({ text: 'make me a sandwich' } as any)
  expect(prompts[0]).toMatch(/off in this folder: there is no bmuz.json here/)
  expect(prompts[1]).toBe('make me a sandwich')
})

test('"bmuz auto" makes the session an auto run from then on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  await $.prompt.submit({ text: 'bmuz auto' } as any)
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(why(ask)).toMatch(/auto run/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"auto.on"/)
})

test('fix 7: a window closed at a gate is journaled as a crash at the next start', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'approve', status: 'waiting', finished: ['name'] }))
  w.files['/proj/.bmuz/lock.json'] = JSON.stringify({ step: 'approve', status: 'waiting', session: 'old', closed: true, endReason: 'other' })
  await start($, false)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"crash.detected","lockStep":"approve","lockStatus":"waiting","lockSession":"old","endReason":"other"/)
})

test('check 12: the review step reads but cannot edit, write or run commands', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'review', status: 'working', finished: ['name', 'approve', 'plan'] }))
  await start($, false)
  for (const tool of ['Edit', 'Write', 'Bash', 'PowerShell']) {
    const r: any = await $.tool.call({ tool, file_path: '/proj/hello.html', old_string: 'a', new_string: 'b', content: 'x', command: 'echo' } as any)
    expect(refused(r), tool).toBe(true)
  }
  const read: any = await $.tool.call({ tool: 'Read', file_path: '/proj/hello.html' } as any)
  expect(refused(read)).toBe(false)
  expect(w.reached).toEqual(['Read'])
})

test('check 6: an error inside the mod refuses the call instead of letting it through', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'review', status: 'working', finished: ['name', 'approve', 'plan'] }))
  await start($, false)
  w.files['/proj/.bmuz/test-fault'] = 'boom'
  const read: any = await $.tool.call({ tool: 'Read', file_path: '/proj/hello.html' } as any)
  expect(refused(read)).toBe(true)
  expect(why(read)).toMatch(/error in its own code/)
  expect(w.reached).toEqual([])
})

test('check 6b: a broken pipeline file refuses every tool', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files.PIPELINE = '{"steps": [{"id": "a", "kind": "dance"}]}'
  await start($, false)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(r)).toBe(true)
  expect(w.reached).toEqual([])
})

test('check 6c: a missing craft note or a bad pipeline name in bmuz.json refuses every tool', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  delete w.files['craft/name.md']
  await start($, false)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/craft note craft\/name.md is missing/)
  expect(w.reached).toEqual([])
})

test('check 6d: bmuz.json naming a pipeline outside the plugin refuses every tool', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files['/proj/bmuz.json'] = '{"pipeline":"../../evil/hello","watchdogTickMs":3600000}'
  await start($, false)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/must be a pipeline name/)
  expect(w.reached).toEqual([])
})

test('check 6e: an error while reading a prompt refuses it instead of letting it through unread', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const seen: string[] = []
  on('prompt.submit', (_: any, e: any) => { seen.push(String(e.text)); return { text: e.text } })
  const w = world(on, base({ current: 'name', status: 'working' }))
  await start($, false)
  w.files['/proj/.bmuz/test-fault-prompt'] = 'boom'
  const r: any = await $.prompt.submit({ text: 'bmuz go' } as any)
  expect(JSON.stringify(r)).toMatch(/held it back to be safe/)
  expect(seen).toEqual([])
  // and from then on every tool is refused until the doctor runs
  const t: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(t)).toBe(true)
  expect(why(t)).toMatch(/reading a prompt; run \/bmuz-doctor/)
})

test('check 6f: an error while starting up keeps the engine on and refusing, until /bmuz-doctor gets it going', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files['/proj/.bmuz/test-fault-start'] = 'boom'
  await start($, true)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/failed to start/)
  expect(w.reached).toEqual([])
  delete w.files['/proj/.bmuz/test-fault-start']
  const d: any = await $.command.run({ command: 'bmuz-doctor', args: '' } as any)
  expect(JSON.stringify(d)).toMatch(/BMUZ doctor/)
  const again: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(again)).toBe(false)
})

test('review 5: after a broken start, typing "bmuz doctor" retries the start and the engine runs again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files['/proj/.bmuz/test-fault-start'] = 'boom'
  await start($, false)
  delete w.files['/proj/.bmuz/test-fault-start']
  const said: any = await $.prompt.submit({ text: 'bmuz doctor' } as any)
  expect(String(said.text)).toMatch(/BMUZ doctor/)
  // back as an auto run (this session can't answer), so asking stays refused
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(why(ask)).toMatch(/auto run/)
})

test('review 10 (F225): an unfinished run left by another pipeline is refused, not counted as finished; "bmuz stage" moves on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ pipeline: 'other', current: 'review', status: 'working', finished: ['name', 'approve', 'plan'] }))
  await start($, true)
  const r: any = await $.tool.call({ tool: 'Write', file_path: '/proj/x.txt', content: 'x' } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/holds a "other" run that isn't finished, but bmuz.json says "hello". Say "bmuz stage hello" to move on/)
  const said: any = await $.prompt.submit({ text: 'bmuz stage hello' } as any)
  expect(String(said.text)).toMatch(/moved on to hello/)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.finished, st.status]).toEqual(['hello', [], 'idle'])
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-other/state.json']).finished).toEqual(['name', 'approve', 'plan'])
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(ask)).toBe(false) // the engine runs again
})

test('review 10 (F225): bmuz.json changed by hand after a FINISHED run moves on: the old record is archived, the new stage starts fresh', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ pipeline: 'other', current: null, status: 'done', finished: ['name', 'approve', 'plan', 'review'] }))
  w.files['/proj/.bmuz/journal.jsonl'] = '{"t":1,"ev":"pipeline.done"}\n'
  await start($, true)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.finished, st.status]).toEqual(['hello', [], 'idle'])
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-other/state.json']).status).toBe('done')
  expect(w.files['/proj/.bmuz/stages/1-other/journal.jsonl']).toMatch(/pipeline.done/)
  expect(JSON.parse(w.files['/proj/.bmuz/stages.json'])[0]).toMatchObject({ n: 1, pipeline: 'other', status: 'done', to: 'hello' })
  expect(w.files['/proj/.bmuz/journal.jsonl'].split('\n')[0]).toMatch(/"ev":"stage.enter","from":"other","to":"hello"/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"stage.moved-on","from":"other"/)
})

test('review 7: a flow result from an earlier try (or before this try launched) is not taken as this try\'s', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({}))
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: PIPE.steps.map(s => (s.id === 'plan' ? { id: 'plan', kind: 'flow', needs: ['approve'], workflow: 'bmuz:hello-flow' } : s)) })
  w.files['/proj/.bmuz/state.json'] = state({ current: 'plan', status: 'working', finished: ['name', 'approve'], flow: { args: {}, toolUseId: null, taskId: null } })
  await start($, false)
  await $.prompt.submit({ text: '<task-notification>\n<task-id>old</task-id>\n<tool-use-id>tu-old</tool-use-id>\n<status>completed</status>\n<result>{}</result>\n</task-notification>', origin: { kind: 'task-notification' } } as any)
  expect(w.files['/proj/.bmuz/journal.jsonl'] ?? '').not.toMatch(/flow.result/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('working')
})

test('check 8: a flow launches once; a second Workflow call in the same try is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'hello', status: 'working', finished: ['name', 'approve', 'plan'] }))
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: [...PIPE.steps.slice(0, 3), { id: 'hello', kind: 'flow', needs: ['plan'], workflow: 'bmuz:hello-flow', args: { name: '{name}' } }, { ...PIPE.steps[3], needs: ['hello'] }] })
  w.files['/proj/.bmuz/state.json'] = state({ current: 'hello', status: 'working', finished: ['name', 'approve', 'plan'], flow: { args: { name: 'Moon Goat' }, toolUseId: null, taskId: null } })
  await start($, true)
  const first: any = await $.tool.call({ tool: 'Workflow', name: 'something-else', args: { name: 'Sun Goat' }, tool_use_id: 'tu1' } as any)
  expect(refused(first)).toBe(false)
  const second: any = await $.tool.call({ tool: 'Workflow', name: 'bmuz:hello-flow', args: { name: 'Moon Goat' }, tool_use_id: 'tu2' } as any)
  expect(refused(second)).toBe(true)
  expect(why(second)).toMatch(/already running/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"flow.launched","step":"hello","workflow":"bmuz:hello-flow","args":\{"name":"Moon Goat"\}/)
})

test('check 4: the watchdog stands down when the stopped helper had already finished (no failed try)', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'TaskStop' }, () => ({ result: 'Task wf1 is not running (completed)' }))
  const w = world(on, base({}))
  w.files['/proj/bmuz.json'] = '{"pipeline":"hello","watchdogMs":1000,"watchdogTickMs":500}'
  w.files['/proj/.bmuz/state.json'] = state({ current: 'plan', status: 'working', finished: ['name', 'approve'], startedAt: 1000, flow: { args: {}, toolUseId: 'tu1', taskId: 'wf1' } })
  // a flow step in place of the script, so the watchdog stops a task
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: PIPE.steps.map(s => (s.id === 'plan' ? { id: 'plan', kind: 'flow', needs: ['approve'], workflow: 'bmuz:hello-flow' } : s)) })
  await start($, false) // no resume timer: only the watchdog acts
  await clock.advance(5000)
  const j = w.files['/proj/.bmuz/journal.jsonl'] ?? ''
  expect((j.match(/"ev":"watchdog.late"/g) || []).length).toBe(1) // once, not every tick
  expect(j).not.toMatch(/"ev":"retry"/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('working')
})

test('F218: a window opening mid-run kicks a talk step from its timer; the step itself starts at turn end, with its instructions attached', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  world(on, base({ current: 'name', status: 'working' }))
  await start($, true)
  await clock.advance(2000) // the resume timer fires
  // from the timer: only the short engine line, never the talk step's headline (its hook-attached notes would be lost)
  expect(prompts.some(p => /^BMUZ engine: picking up the run at step "name"/.test(p))).toBe(true)
  expect(prompts.some(p => /^BMUZ step "name"/.test(p))).toBe(false)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const talk = prompts.find(p => /^BMUZ step "name"/.test(p))!
  const [, ...hidden] = talk.split('\n')
  expect(hidden.join('\n')).toMatch(/Ask the name\./)
})

test('check 2: at a gate the engine asks with buttons and waits for the answer', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let asked: any = null
  let answer: (v: any) => void = () => {}
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => {
    asked = e
    return new Promise(res => { answer = res })
  })
  const w = world(on, base({ current: 'approve', status: 'waiting', finished: ['name'] }))
  await start($, true)
  await clock.advance(2000) // the resume timer fires and the gate asks
  expect(asked?.questions?.[0]?.question).toBe('Approve Moon Goat?')
  expect(asked.questions[0].options.map((o: any) => o.label)).toEqual(['Change the name', 'Approve']) // Approve is never the pre-selected first button
  await clock.advance(60_000)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('waiting') // nothing moved while unanswered
  const steps = () => w.runs.filter(r => r[1] !== '-e') // not the start-up "unattended settings?" look
  expect(steps()).toEqual([])
  const q = asked.questions[0].question
  answer({ result: { questions: asked.questions, answers: { [q]: 'Approve' } } })
  await clock.advance(10)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"gate.answer","step":"approve","answer":"Approve"/)
  expect(steps().length).toBeGreaterThan(0) // the script step started after the yes
})

test('check 2b: an empty "bmuz approve" never says yes; only the approve option, word for word, does', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ current: 'approve', status: 'waiting', finished: ['name'] }))
  await start($, false)
  const said: any = await $.prompt.submit({ text: 'bmuz approve' } as any)
  expect(String(said.text)).toMatch(/still open. Answer with one of: "bmuz approve Change the name" \/ "bmuz approve Approve"/)
  const cmd: any = await $.command.run({ command: 'bmuz-approve', args: '' } as any)
  expect(JSON.stringify(cmd)).toMatch(/still open/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('waiting')
  expect(w.files['/proj/.bmuz/journal.jsonl'] ?? '').not.toMatch(/gate.answer/)
})

test('check 13: a script whose done-check keeps failing retries twice, then BLOCKS and rolls back', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: null, status: 'idle', finished: ['name', 'approve'] }))
  await start($, false)
  // "bmuz go" as a typed prompt, then the turn ends: the engine runs the script step itself
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const j = w.files['/proj/.bmuz/journal.jsonl']
  expect((j.match(/"ev":"script.ran"/g) || []).length).toBe(3)
  expect((j.match(/"ev":"retry"/g) || []).length).toBe(2)
  expect(j).toMatch(/"ev":"blocked","step":"plan"/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('blocked')
  expect(w.runs.some(r => r.some(a => a.endsWith('rm.mjs')))).toBe(true) // rollback removed plan.json
})

test('check 13b: "bmuz retry" lifts the BLOCK and the step runs again with 2 fresh retries', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: 'plan', status: 'blocked', blocked: { step: 'plan', why: 'no plan.json' }, retries: { plan: 3 }, finished: ['name', 'approve'] }))
  await start($, false)
  const said: any = await $.prompt.submit({ text: 'bmuz retry' } as any)
  expect(String(said.text)).toMatch(/step "plan" gets 2 more tries/)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const j = w.files['/proj/.bmuz/journal.jsonl']
  expect(j).toMatch(/"ev":"unblock","step":"plan"/)
  expect((j.match(/"ev":"script.ran"/g) || []).length).toBe(3) // the fake script never writes plan.json: 3 tries again
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('blocked')
})

test('undo: "bmuz undo" lists the steps; "bmuz undo plan" puts back the files and reruns from there', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ current: null, status: 'done', finished: ['name', 'approve', 'plan', 'review'] }))
  w.files['/proj/plan.json'] = '{"name":"Moon Goat","v":2}'
  w.files['/proj/.bmuz/checkpoint-plan.json'] = JSON.stringify({ 'plan.json': '{"name":"Old"}' })
  await start($, false)
  const menu: any = await $.prompt.submit({ text: 'bmuz undo' } as any)
  expect(String(menu.text)).toMatch(/- plan: go back to before "plan": puts back plan.json; runs 2 steps again/)
  const done: any = await $.prompt.submit({ text: 'bmuz undo plan' } as any)
  expect(String(done.text)).toMatch(/went back to before "plan". Put back: plan.json. Steps to run again: plan, review/)
  expect(w.files['/proj/plan.json']).toBe('{"name":"Old"}')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toEqual(['name', 'approve'])
  expect(st.status).toBe('idle')
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"undo","to":"plan","redo":\["review","plan"\],"restored":\["plan.json"\]/)
})

test('undo: a hand-edited checkpoint that points outside the project is skipped', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({ current: null, status: 'done', finished: ['name', 'approve', 'plan', 'review'] }))
  w.files['/proj/.bmuz/checkpoint-plan.json'] = JSON.stringify({ '../outside.txt': 'x', 'plan.json': null })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz undo plan' } as any)
  expect('/outside.txt' in w.files).toBe(false)
  expect(w.runs.filter(r => r.some(a => a.endsWith('rm.mjs'))).map(r => r[r.length - 1])).toEqual(['/proj/plan.json'])
})

// F227 review A6: the content steps write content/data/<table>.json, one file per table, named by the step's result;
// a "writes" path may end in a * file name (content/data/*.json): every file it matches is checkpointed, and an undo
// puts those back and deletes the ones the step made.
const PIPE_DATA = { ...PIPE, steps: PIPE.steps.map(s => (s.id === 'plan' ? { ...s, writes: ['plan.json', 'data/*.json'] } : s)) }
test('F227 review A6: a "writes" pattern checkpoints every file it matches, and the list of them', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  let w: any = null
  w = world(on, { ...base({ current: null, status: 'idle', finished: ['name', 'approve'] }), PIPELINE: JSON.stringify(PIPE_DATA) }, argv => {
    if (String(argv[1] ?? '').endsWith('ls.mjs')) return { exitCode: 0, stdout: JSON.stringify(Object.keys(w.files).filter(f => /^\/proj\/data\/[^/]*\.json$/.test(f)).map(f => f.slice(6))) }
    if (argv.includes('x.mjs')) { w.files['/proj/plan.json'] = '{"name":"Moon Goat"}'; w.files['/proj/data/a.json'] = '{"v":2}'; w.files['/proj/data/b.json'] = '{"new":1}' }
    return { exitCode: 0, stdout: '{}' }
  })
  w.files['/proj/data/a.json'] = '{"v":1}'
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/checkpoint-plan.json'])).toEqual({ 'plan.json': null, 'data/*.json': { pattern: ['data/a.json'] }, 'data/a.json': '{"v":1}' })
})
test('F227 review A6: undo of a step whose "writes" has a pattern puts its files back and deletes the ones the step made', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  let w: any = null
  w = world(on, { ...base({ current: null, status: 'done', finished: ['name', 'approve', 'plan', 'review'] }), PIPELINE: JSON.stringify(PIPE_DATA) }, argv => {
    if (String(argv[1] ?? '').endsWith('ls.mjs')) return { exitCode: 0, stdout: JSON.stringify(Object.keys(w.files).filter(f => /^\/proj\/data\/[^/]*\.json$/.test(f)).map(f => f.slice(6))) }
    return { exitCode: 0, stdout: '{}' }
  })
  Object.assign(w.files, { '/proj/plan.json': '{"name":"Moon Goat"}', '/proj/data/a.json': '{"v":2}', '/proj/data/b.json': '{"new":1}' })
  w.files['/proj/.bmuz/checkpoint-plan.json'] = JSON.stringify({ 'plan.json': null, 'data/*.json': { pattern: ['data/a.json'] }, 'data/a.json': '{"v":1}' })
  await start($, false)
  const undone: any = await $.prompt.submit({ text: 'bmuz undo plan' } as any)
  expect(String(undone.text)).toMatch(/went back to before "plan"/)
  expect(w.files['/proj/data/a.json']).toBe('{"v":1}')
  expect('/proj/data/b.json' in w.files).toBe(false)
  expect('/proj/plan.json' in w.files).toBe(false)
})

test('doctor: a damaged state file is rebuilt from the journal at start, and /bmuz-doctor says so plainly', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({}))
  w.files['/proj/.bmuz/state.json'] = '{"pipeline": "hel'
  w.files['/proj/.bmuz/journal.jsonl'] = [
    { t: 1, ev: 'step.start', step: 'name', kind: 'talk' },
    { t: 2, ev: 'step.done', step: 'name', result: { name: 'Moon Goat' } },
    { t: 3, ev: 'step.start', step: 'approve', kind: 'gate' },
  ].map(x => JSON.stringify(x)).join('\n') + '\n'
  await start($, false)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.current).toBe('approve')
  expect(st.status).toBe('waiting')
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"doctor.rebuilt","why":\["The state file was damaged/)
  const r: any = await $.command.run({ command: 'bmuz-doctor', args: '' } as any)
  expect(String(r.text ?? r.value?.text ?? JSON.stringify(r))).toMatch(/All good/)
})

test('check 5: the band above the prompt shows the step and its status', async ($, on) => {
  mock.clock(on, { now: 61_000 })
  const w = world(on, base({ current: 'approve', status: 'waiting', finished: ['name'], startedAt: 1000 }))
  await start($, false)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'bmuz', surface, component: 'AbovePrompt', props: { bodyColumns: 80, hasSurvey: false } } as any)
    const t = await ui.find({ type: 'Text', text: /BMUZ/ })
    expect(t?.text).toBe('BMUZ · step 2 of 4 · approve · waiting for you') // no clock: nothing is running
    await ui.unmount()
  }
})

// ---- F213: the engine-written hand-off card ----

// At the review step (a hand-off step), with prompts and turn ends recorded.
function atReview(on: any, extra: Record<string, string> = {}) {
  mock.clock(on, { now: Date.UTC(2026, 10, 9) })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, { ...base({ current: 'review', status: 'working', finished: ['name', 'approve', 'plan'] }), ...extra })
  return { w, prompts }
}

const endTurn = ($: any, id: string) => $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: id } as any)

test('F213: a hand-off step\'s step_done without a full card is refused like a failed done-check', async ($, on) => {
  const { w } = atReview(on)
  await start($, false)
  const { see, ...noSee } = CARD
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { verdict: 'ok', card: noSee } } as any)
  expect(String(r.result ?? r.text ?? JSON.stringify(r))).toMatch(/Not done: the card's "see" is missing or empty.*retry 1 of 2/)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('working')
  expect(st.retries.review).toBe(1)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"retry","step":"review"/)
})

test('F213: a good card is shown by the engine\'s own message at turn.complete, then the pipeline finishes', async ($, on) => {
  const { w, prompts } = atReview(on)
  await start($, false)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { verdict: 'matches', card: CARD } } as any)
  expect(prompts).toEqual([]) // nothing is sent from inside the tool hook
  await endTurn($, 't1')
  expect(prompts.length).toBe(1)
  expect(prompts[0]).toMatch(/^BMUZ hand-off card — this message comes from the BMUZ engine/)
  // the message points at the saved card instead of carrying it, so the creative sees the card once
  expect(prompts[0]).toMatch(/Read \/proj\/\.bmuz\/last-card\.md and show the creative its text exactly as written/)
  expect(prompts[0]).not.toMatch(/ready for you to check/)
  expect(w.files['/proj/.bmuz/last-card.md']).toMatch(/^## Hello page for Moon Goat — ready for you to check\n\n\*\*Done:\*\* it matches the plan\n\n/)
  expect(w.files['/proj/.bmuz/last-card.md']).toMatch(/\*\*Questions:\*\* none\n\n\*\*Next:\*\* nothing to type\n$/)
  // between steps every other tool waits, but reading the saved card is allowed
  const read: any = await $.tool.call({ tool: 'Read', file_path: '/proj/.bmuz/last-card.md' } as any)
  expect(refused(read)).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('idle') // the card turn comes first
  await endTurn($, 't2')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('done')
  expect(prompts.length).toBe(1)
})

test('F213: every card lists the open questions with their numbers; one shown in 2 cards already is parked', async ($, on) => {
  const old = [
    { n: 1, key: 'heading-font', q: 'Which heading font?', kind: 'choice', options: ['serif', 'sans'], askedIn: 2, status: 'open', addedAt: '2026-11-01' },
    { n: 2, key: 'page-colour', q: 'What colour should the page be?', kind: 'taste', options: ['white', 'black'], askedIn: 1, status: 'open', addedAt: '2026-11-02' },
  ]
  const { w, prompts } = atReview(on, { '/proj/.bmuz/questions.json': JSON.stringify(old) })
  await start($, false)
  const card = { ...CARD, questions: [{ key: 'greeting', q: 'Should it say hello or welcome?', kind: 'want', options: ['hello', 'welcome'], pick: 'welcome' }] }
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { verdict: 'matches', card } } as any)
  await endTurn($, 't1')
  const shown = w.files['/proj/.bmuz/last-card.md']
  expect(shown).toMatch(/\*\*Questions:\*\*\n2\. What colour should the page be\?\n {3}What's your view\?\n {3}- white\n {3}- black\n3\. Should it say hello or welcome\?\n {3}- welcome \(my pick\)\n {3}- hello\n\n\*\*Next:\*\*/)
  expect(shown).not.toMatch(/heading font/)
  const list = JSON.parse(w.files['/proj/.bmuz/questions.json'])
  expect(list.map((q: any) => [q.n, q.status, q.askedIn])).toEqual([[1, 'parked', 2], [2, 'open', 2], [3, 'open', 1]])
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/## Parked — decide when the feature that needs it is planned\n.*\n- 1\. Which heading font\?/)
})

test('F213: "1 yes" records a decision and passes the message on with the engine\'s note; other messages pass untouched', async ($, on) => {
  const open = [{ n: 1, key: 'greeting', q: 'Should it say welcome?', kind: 'want', options: ['yes', 'no'], askedIn: 1, status: 'open', addedAt: '2026-11-09' }]
  const { w, prompts } = atReview(on, { '/proj/.bmuz/questions.json': JSON.stringify(open) })
  await start($, true)
  await $.prompt.submit({ text: 'looks fine' } as any)
  expect(prompts[0]).toBe('looks fine')
  await $.prompt.submit({ text: '1 yes' } as any)
  expect(prompts[1]).toMatch(/^1 yes\n\(BMUZ engine: answers recorded for 1 \(in .bmuz\/decisions.md\)/)
  expect(JSON.parse(w.files['/proj/.bmuz/decisions.json'])).toEqual([{ key: 'greeting', q: 'Should it say welcome?', answer: 'yes', at: '2026-11-09' }])
  expect(w.files['/proj/.bmuz/decisions.md']).toMatch(/Should it say welcome\? — \*\*yes\*\*/)
  expect(JSON.parse(w.files['/proj/.bmuz/questions.json'])[0].status).toBe('answered')
  await $.prompt.submit({ text: '1 no' } as any) // answered now: not taken again
  expect(prompts[2]).toBe('1 no')
})

test('F213: a card asking a question already decided is refused with the earlier answer', async ($, on) => {
  const decided = [{ key: 'orientation', q: 'Portrait or landscape?', answer: 'portrait', at: '2026-11-03' }]
  const { w } = atReview(on, { '/proj/.bmuz/decisions.json': JSON.stringify(decided) })
  await start($, false)
  const card = { ...CARD, questions: [{ key: 'orientation', q: 'Portrait or landscape?', kind: 'choice', options: ['portrait', 'landscape'] }] }
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { verdict: 'ok', card } } as any)
  expect(String(r.result ?? r.text ?? JSON.stringify(r))).toMatch(/already answered on 2026-11-03: portrait — use it, don't ask again/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).retries.review).toBe(1)
})

test('F213: a damaged questions.json is said plainly; the message still goes through and the engine stays on', async ($, on) => {
  const { prompts } = atReview(on, { '/proj/.bmuz/questions.json': '[{"n": 1,' })
  await start($, true)
  await $.prompt.submit({ text: '1 yes' } as any)
  expect(prompts[0]).toMatch(/^1 yes\n\(BMUZ engine: .bmuz\/questions.json or decisions.json is damaged/)
  await $.prompt.submit({ text: 'hello' } as any)
  expect(prompts[1]).toBe('hello')
  const read: any = await $.tool.call({ tool: 'Read', file_path: '/proj/hello.html' } as any)
  expect(refused(read)).toBe(false)
})

// F217: a flow step whose done-check is a command (the research flow's source check).
function sourcedFlow(on: any, exitCodes: number[]) {
  // the source check's answers, in order; other commands pass
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  const w = world(on, base({}), argv => {
    const code = /check-sources/.test(argv.join(' ')) ? (exitCodes.shift() ?? 0) : 0
    return { exitCode: code, stdout: code ? '✘ r.md: 1 source problem\n  - source 2 (https://x.test/gone) is a dead link: answered 404' : '✔ r.md' }
  })
  const ran = w.runs
  const research = { id: 'research', kind: 'flow', needs: ['approve'], workflow: 'bmuz:research-flow', args: { topic: '{name}', out: 'r.md' }, writes: ['r.md'], done: { type: 'script-ok', run: ['node', '{plugin}/scripts/check-sources.mjs', 'r.md'] } }
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: PIPE.steps.map(s => (s.id === 'plan' ? research : s.id === 'review' ? { ...s, needs: ['research'] } : s)) })
  w.files['/proj/.bmuz/state.json'] = state({ current: 'research', status: 'working', finished: ['name', 'approve'], flow: { args: { topic: 'Moon Goat', out: 'r.md' }, toolUseId: 'tu1', taskId: 'wf1' } })
  const result = () => $result('wf1', 'tu1')
  return { w, ran, result }
}
const $result = (task: string, tu: string) => ({ text: `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${tu}</tool-use-id>\n<status>completed</status>\n<result>{"wrote":"r.md"}</result>\n</task-notification>`, origin: { kind: 'task-notification' } })

test('F217: a flow\'s "script-ok" check runs its command in the project; exit 0 finishes the step', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, ran, result } = sourcedFlow(on, [0])
  await start($, false)
  await $.prompt.submit(result() as any)
  const check = ran.find(r => /check-sources/.test(r.join(' ')))!
  expect(check.slice(-1)).toEqual(['r.md'])
  expect(check[1]).toMatch(/scripts.check-sources\.mjs$/) // {plugin} filled in
  const j = w.files['/proj/.bmuz/journal.jsonl']
  expect(j).toMatch(/"ev":"check.ran","step":"research","exitCode":0/)
  expect(j).toMatch(/"ev":"step.done","step":"research"/)
})

test('F217: a failing source check is a failed try (the check\'s words as the reason); 3 fails BLOCK and roll back the report', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, result } = sourcedFlow(on, [1, 1, 1])
  w.files['/proj/.bmuz/checkpoint-research.json'] = JSON.stringify({ 'r.md': null }) // no report before the step
  w.files['/proj/r.md'] = '## Summary\n- a claim [2]\n'
  // (F216 review fix 5: the helper wrote it with its own Write, which the engine records; an undo puts back only that)
  w.files['/proj/.bmuz/own.json'] = JSON.stringify({ steps: { research: { 'r.md': E.ownEntry(null, null, w.files['/proj/r.md']) } } })
  await start($, false)
  await $.prompt.submit(result() as any)
  const j = () => w.files['/proj/.bmuz/journal.jsonl']
  expect(j()).toMatch(/"ev":"retry","step":"research","attempt":2,"why":"the check node check-sources\.mjs said: ✘ r\.md: 1 source problem\\n  - source 2 \(https:\/\/x\.test\/gone\) is a dead link: answered 404"/)
  // two more tries come back failing the same way
  for (const tu of ['tu2', 'tu3']) {
    const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
    w.files['/proj/.bmuz/state.json'] = JSON.stringify({ ...st, current: 'research', status: 'working', flow: { args: {}, toolUseId: tu, taskId: 'wf' } })
    await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: false })
    await $.prompt.submit($result('wf', tu) as any)
  }
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('blocked')
  expect(st.blocked.why).toMatch(/dead link/)
  expect(j()).toMatch(/"ev":"blocked","step":"research".*"rolledBack":\["r\.md"\]/)
})

// F217: talk steps that hand back several keys ("results"), a slug naming the flow's file, lists as flow args.
function framed(on: any) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({}))
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'frame', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['brief', 'slug', 'assumptions'] },
      { id: 'research', kind: 'flow', needs: ['frame'], workflow: 'bmuz:research-flow', args: { brief: '{brief}', assumptions: '{assumptions}', out: 'r/discover-{slug}.md' }, writes: ['r/discover-{slug}.md'] },
      { id: 'review', kind: 'talk', needs: ['research'], tools: ['Read'], craft: 'craft/review.md', done: { type: 'result-has', key: 'verdict' } },
    ],
  })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'frame', status: 'working', results: {}, retries: {}, finished: [], blocked: null, startedAt: 1 })
  return { w, prompts }
}

test('F217: a step_done missing a "results" key is a failed try; a slug that is not a slug is too', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = framed(on)
  await start($, false)
  const short: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'punchy shake', slug: 'punchy-shake' } } as any)
  expect(String(short.result)).toMatch(/Not done: the result has no "assumptions"/)
  const bad: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'punchy shake', slug: '../escape', assumptions: [] } } as any)
  expect(String(bad.result)).toMatch(/"slug" names a file, so it must be a short slug/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).retries.frame).toBe(2)
})

test('F217: the flow gets list results as lists, and its slug-named file is checkpointed', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = framed(on)
  await start($, false)
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'punchy shake', slug: 'punchy-shake', assumptions: [{ text: 'more is more', important: true }] } } as any)
  expect(String(done.result)).toMatch(/Recorded/)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(prompts.some(p => p.includes('"assumptions":[{"text":"more is more","important":true}]') && p.includes('"out":"r/discover-punchy-shake.md"'))).toBe(true)
  expect(JSON.parse(w.files['/proj/.bmuz/checkpoint-research.json'])).toEqual({ 'r/discover-punchy-shake.md': null })
})

// F217: wrapping up early. A talk step with "wrapTo" that hands back "wrap": true skips the steps up to it;
// an "always" step still runs.
test('F217: "wrap": true skips to the wrapTo step, journaled; an "always" step still runs; "wrap" is not kept as a result', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = framed(on)
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'frame', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['brief', 'slug'], wrapTo: 'review' },
      { id: 'feel', kind: 'talk', needs: ['frame'], tools: ['Read'], craft: 'craft/name.md', results: ['experiences'], wrapTo: 'review' },
      { id: 'research', kind: 'flow', needs: ['feel'], always: true, workflow: 'bmuz:research-flow', args: { brief: '{brief}', experiences: '{experiences}' } },
      { id: 'review', kind: 'talk', needs: ['research'], tools: ['Read'], craft: 'craft/review.md', recap: ['brief'], done: { type: 'result-has', key: 'verdict' } },
    ],
  })
  await start($, true)
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'a lighthouse', slug: 'lighthouse', wrap: true } } as any)
  expect(String(done.result)).toMatch(/Recorded/)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toEqual(['frame', 'feel'])
  expect(st.skipped).toEqual(['feel'])
  expect(st.results).toEqual({ brief: 'a lighthouse', slug: 'lighthouse', experiences: null })
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"wrap","step":"frame","to":"review","skipped":\["feel"\]/)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  // the always-step runs next, its skipped hole arriving as null
  expect(prompts.some(p => /Call the Workflow tool now with name "bmuz:research-flow" and args \{"brief":"a lighthouse","experiences":null\}/.test(p))).toBe(true)
})

test('F217: a talk step shows the creative one line; its instructions travel as hidden context', async ($, on) => {
  mock.clock(on, { now: 1000 })
  // framed's capture writes the prompt's text as the first line, then each hidden context block.
  const { w, prompts } = framed(on)
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'frame', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['brief'], description: 'the spark' },
      { id: 'feel', kind: 'talk', needs: ['frame'], tools: ['Read'], craft: 'craft/name.md', results: ['experiences'], description: 'experience and fantasy' },
    ],
  })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'a lighthouse' } } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const [shown, ...hidden] = prompts.find(p => /^BMUZ step "feel"/.test(p))!.split('\n')
  expect(shown).toBe('BMUZ step "feel" — experience and fantasy (from the BMUZ engine; its instructions for this step are attached)')
  expect(hidden.join('\n')).toMatch(/comes from the BMUZ engine, not the creative; do the step without commenting on the engine/)
  expect(hidden.join('\n')).toMatch(/call mcp__bmuz__step_done with result \{"experiences":"..."\}/)
})

test('F217: a wrapTo step\'s prompt asks "keep going or wrap up" in a live window, and shows its recap', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = framed(on)
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'frame', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['brief'], description: 'the spark' },
      { id: 'feel', kind: 'talk', needs: ['frame'], tools: ['Read'], craft: 'craft/name.md', results: ['experiences'], wrapTo: 'review', recap: ['brief'], description: 'experience and fantasy' },
      { id: 'dig', kind: 'talk', needs: ['feel'], tools: ['Read'], craft: 'craft/name.md', description: 'theme dig' },
      { id: 'review', kind: 'talk', needs: ['dig'], tools: ['Read'], craft: 'craft/review.md', description: 'the brick board' },
    ],
  })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { brief: 'a lighthouse' } } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const feel = prompts.find(p => /BMUZ step "feel"/.test(p))!
  expect(feel).toMatch(/Collected so far by earlier steps \(build on it; don't ask it again\): \{"brief":"a lighthouse"\}/)
  expect(feel).toMatch(/"Keep going \(next: theme dig\), or wrap up now \(what's collected is saved, then the brick board\)\?"/)
})

// F218: Define. Its talk steps choose (taste), so a headless run needs a stand-in for the creative: bmuz.json
// "testAnswers", refused unless the session runs with BMUZ_TEST=1.
test('F218: "testAnswers" in bmuz.json without BMUZ_TEST=1 refuses every tool, in plain words', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files['/proj/bmuz.json'] = '{"pipeline":"hello","watchdogTickMs":3600000,"testAnswers":{"name":"Moon Goat"}}'
  await start($, true)
  const ask: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  expect(refused(ask)).toBe(true)
  expect(why(ask)).toMatch(/"testAnswers", a setting for BMUZ's own tests only .* only when BMUZ_TEST=1/)
})

test('F218: with BMUZ_TEST=1 the talk step\'s hidden instructions carry the test answers as the creative\'s words', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: null, status: 'idle', finished: [] }), argv => ({ exitCode: 0, stdout: argv.join(' ').includes('BMUZ_TEST') ? '1' : '{}' }))
  w.files['/proj/bmuz.json'] = '{"pipeline":"hello","watchdogTickMs":3600000,"testAnswers":{"name":{"What is it called?":"Moon Goat"}}}'
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const talk = prompts.find(p => /^BMUZ step "name"/.test(p))!
  expect(talk).toMatch(/Test run: these are the creative's own answers to this step's questions, as if they had typed them in the chat: \{"What is it called\?":"Moon Goat"\}/)
})

test('F218: a script that refuses says why; its words are the failed try\'s reason and the BLOCK\'s', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const said = '✘ Not ready for Design: the pillars (step "pillars") is still open.'
  const w = world(on, base({ current: null, status: 'idle', finished: ['name', 'approve'] }), argv => (argv.includes('x.mjs') ? { exitCode: 1, stdout: said } : { exitCode: 0, stdout: '{}' }))
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('blocked')
  expect(st.blocked.why).toBe(`script exited 1: ${said}`)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"retry","step":"plan","attempt":2,"why":"script exited 1: ✘ Not ready for Design/)
})

// ---- F225: one project runs the stages in order ----
const IDEATE = {
  id: 'ideate', version: 1, next: { pipeline: 'define' }, steps: [
    { id: 'spark', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['brief', 'slug', 'youAre'] },
    { id: 'experience', kind: 'talk', needs: ['spark'], tools: ['Read'], craft: 'craft/name.md', results: ['experiences'], recap: ['brief', 'youAre'] },
    { id: 'bricks', kind: 'talk', needs: ['experience'], tools: ['Read'], craft: 'craft/review.md', results: ['found'], writes: ['notes.md'] },
  ],
}
const DEFINE = {
  id: 'define', version: 1, next: { pipeline: 'design' }, steps: [
    { id: 'digest', kind: 'script', always: true, run: ['node', 'digest.mjs'] },
    { id: 'direction', kind: 'talk', needs: ['digest'], tools: ['Read'], craft: 'craft/name.md', results: ['primaries', 'youAre'] },
    { id: 'bricks', kind: 'talk', needs: ['direction'], tools: ['Read'], craft: 'craft/review.md', results: ['coreVerbs'] },
  ],
}
const START = {
  id: 'start', version: 1, next: { pipeline: '{stage}', at: '{at}', carry: '.planning/research/intake.json', ask: false }, steps: [
    { id: 'propose', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['stage', 'at'] },
  ],
}

// A project in stage `pipeline`, with the stage pipelines in the plugin and the prompts captured.
function staged(on: any, pipeline: string, st: Record<string, unknown>) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({}))
  w.files['PIPELINE:ideate'] = JSON.stringify(IDEATE)
  w.files['PIPELINE:define'] = JSON.stringify(DEFINE)
  w.files['PIPELINE:start'] = JSON.stringify(START)
  w.files['/proj/bmuz.json'] = JSON.stringify({ pipeline, watchdogTickMs: 3600000 })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline, current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null, ...st })
  return { w, prompts }
}
const turn = ($: any, id: string) => $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: id } as any)
const DEFINE_INTRO = /^We're in Define: making the blocks from the game so far/

test('F225: a stage\'s end offers the next stage; "On to Define" archives Ideate\'s record and Define starts with its intro, once', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: { questions: e.questions, answers: { [e.questions[0].question]: 'On to Define' } } }))
  const { w, prompts } = staged(on, 'ideate', { current: 'bricks', status: 'working', finished: ['spark', 'experience'], results: { brief: 'a lighthouse', slug: 'lighthouse' }, resultsBy: { spark: { brief: 'a lighthouse', slug: 'lighthouse' } } })
  w.files['/proj/.bmuz/checkpoint-bricks.json'] = '{"notes.md":null}'
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { found: 'a storm' } } as any)
  await turn($, 't1')
  // the record moved, Ideate's "bricks" checkpoint with it (Define has a "bricks" step too)
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('define')
  expect(JSON.parse(w.files['/proj/bmuz.json']).watchdogTickMs).toBe(3600000) // the rest of bmuz.json kept
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-ideate/state.json'])).toMatchObject({ pipeline: 'ideate', status: 'done' })
  expect(w.files['/proj/.bmuz/stages/1-ideate/checkpoint-bricks.json']).toBe('{"notes.md":null}')
  expect(w.files['/proj/.bmuz/checkpoint-bricks.json']).toBeUndefined()
  expect(w.files['/proj/.bmuz/switch.json']).toBeUndefined()
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/^\{[^\n]*"ev":"stage.enter","from":"ideate","to":"define"/)
  // Define ran its script, then its first talk step opened with the stage intro above the step's line
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.current, st.finished]).toEqual(['define', 'direction', ['digest']])
  const direction = prompts.find(p => /BMUZ step "direction"/.test(p))!
  expect(direction).toMatch(DEFINE_INTRO)
  expect(direction.split('\n\n')[1]).toMatch(/^BMUZ step "direction" \(from the BMUZ engine; its instructions for this step are attached\)/)
  expect(direction).toMatch(/already showed the creative this stage's short intro/)
  // the next talk step: no intro (once per stage per run)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { primaries: ['calm'], youAre: ['a keeper'] } } as any)
  await turn($, 't2')
  const bricks = prompts.find(p => /BMUZ step "bricks"/.test(p) && /coreVerbs/.test(p))!
  expect(bricks).not.toMatch(/We're in Define/)
  // undo and the doctor see only Define's own steps, and agree with the state
  const undo: any = await $.command.run({ command: 'bmuz-undo', args: '' } as any)
  expect(String(undo.text)).toMatch(/- direction:/)
  expect(String(undo.text)).not.toMatch(/spark|experience/)
  const doc: any = await $.command.run({ command: 'bmuz-doctor', args: '' } as any)
  expect(String(doc.text)).toMatch(/All good/)
})

test('F225: in an auto run the offer is noted, not asked; "bmuz go" on the finished stage moves on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = staged(on, 'ideate', { current: 'bricks', status: 'working', finished: ['spark', 'experience'] })
  await start($, false)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { found: 'a storm' } } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'ideate', status: 'done' })
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Ideate is done. On to Define\? \(say "bmuz go" to move on\)/)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't2')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'define', current: 'direction' })
  expect(prompts.some(p => DEFINE_INTRO.test(p))).toBe(true)
})

test('F225: a next stage not on the engine yet is said plainly, and nothing moves', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = staged(on, 'define', { current: 'bricks', status: 'working', finished: ['digest', 'direction'] })
  await start($, false)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { coreVerbs: ['tend'] } } as any)
  await turn($, 't1')
  expect(prompts.some(p => /Define is done. Design isn't on the BMUZ engine yet \(it comes with F227 — Design pipeline\)\. For now use today's \/define skill for the design work/.test(p))).toBe(true)
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('define')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('done')
  expect(w.files['/proj/.bmuz/stages.json']).toBeUndefined()
})

test('F225: the start moves straight into the chosen stage at the chosen step; earlier steps are filled from the intake, never "{hole}"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = staged(on, 'start', { current: 'propose', status: 'working' })
  w.files['/proj/.planning/research/intake.json'] = JSON.stringify({ given: { brief: 'a lighthouse', slug: 'lighthouse', youAre: [{ text: 'You are a keeper', his: true }], experiences: [{ text: 'tea in a storm', his: true }] } })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { stage: 'ideate', at: 'experience' } } as any)
  await turn($, 't1')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.current, st.finished, st.skipped]).toEqual(['ideate', 'experience', ['spark'], ['spark']])
  expect(st.results).toEqual({ brief: 'a lighthouse', slug: 'lighthouse', youAre: [{ text: 'You are a keeper', his: true }] })
  expect(st.entered).toEqual({ at: 'experience', skipped: ['spark'] })
  const exp = prompts.find(p => /BMUZ step "experience"/.test(p))!
  expect(exp).toMatch(/^We're in Ideate: gathering the material/)
  expect(exp).toMatch(/Collected so far by earlier steps \(build on it; don't ask it again\): \{"brief":"a lighthouse","youAre":\[\{"text":"You are a keeper","his":true\}\]\}/)
  expect(exp).toMatch(/Already chosen in the creative's own material .*\{"experiences":\[\{"text":"tea in a storm","his":true\}\]\}.*"Keep" as the first option/)
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-start/state.json']).results).toEqual({ stage: 'ideate', at: 'experience' })
  const undo: any = await $.command.run({ command: 'bmuz-undo', args: '' } as any)
  expect(String(undo.text)).toMatch(/- spark: go back to before "spark" \(answered by your material when this stage started\)/)
})

test('F225: a stage switch cut short by a crash is finished at the next start', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = staged(on, 'ideate', { status: 'done', finished: ['spark', 'experience', 'bricks'] })
  w.files['/proj/.bmuz/switch.json'] = JSON.stringify({ from: 'ideate', to: 'define', at: null, given: {}, n: 1, archive: 'stages/1-ideate', checkpoints: ['checkpoint-bricks.json'] })
  await start($, true)
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('define')
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-ideate/state.json']).status).toBe('done')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'define', finished: [], status: 'idle' })
  expect(w.files['/proj/.bmuz/switch.json']).toBeUndefined()
  const r: any = await $.tool.call({ tool: 'Read', file_path: '/proj/x' } as any)
  expect(refused(r)).toBe(false)
})

test('F225, F232: "bmuz new" in a folder without bmuz.json makes it a BMUZ project that starts Ideate (the start is folded in); "bmuz go" there only says how', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, { 'craft/name.md': 'Say the welcome, then ask for the idea.' })
  w.files['PIPELINE:ideate'] = JSON.stringify({ id: 'ideate', version: 1, steps: [{ id: 'idea', kind: 'talk', no: '1.1', title: 'Your Idea', tools: ['Read'], craft: 'craft/name.md', results: ['idea'] }] })
  delete w.files['/proj/bmuz.json']
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  expect(prompts[0]).toMatch(/"bmuz new" starts a game here — it begins with their idea/)
  expect(w.files['/proj/bmuz.json']).toBeUndefined()
  await $.prompt.submit({ text: 'bmuz new' } as any)
  expect(JSON.parse(w.files['/proj/bmuz.json'])).toEqual({ pipeline: 'ideate' })
  expect(prompts[1]).toMatch(/now a BMUZ project/)
  await turn($, 't1')
  expect(prompts.some(p => /BMUZ step "idea" — Ideate · 1 of 1 · Your Idea/.test(p) && /Say the welcome, then ask for the idea\./.test(p))).toBe(true)
  expect(prompts.some(p => /Where's your game right now/.test(p))).toBe(false)
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { idea: 'A garden race' } } as any)
  expect(String(done.result)).toMatch(/Recorded/)
})

// ---- F228: a script step's "show" file in a turn of its own; a "when" step only on a yes ----
function shown(on: any) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({}))
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'ask', kind: 'talk', tools: ['Read', 'AskUserQuestion'], craft: 'craft/name.md', results: ['priorArt'] },
      { id: 'look', kind: 'script', needs: ['ask'], when: '{priorArt}', run: ['node', 'look.mjs'], writes: ['so-far.md'], show: 'so-far.md' },
      { id: 'after', kind: 'talk', needs: ['look'], tools: ['Read'], craft: 'craft/review.md', results: ['found'] },
    ],
  })
  w.files['/proj/so-far.md'] = '## The game so far\n- Fixed: “standard pong”'
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'ask', status: 'working', results: {}, retries: {}, finished: [], blocked: null, startedAt: 1 })
  return { w, prompts }
}

test('F228: a script step\'s "show" file goes to the creative in a turn of its own; the next step starts at that turn\'s end', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = shown(on)
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'yes' } } as any)
  await turn($, 't1')
  expect(w.runs.some(r => r[1] === 'look.mjs')).toBe(true)
  expect(w.files['/proj/.bmuz/last-shown.md']).toBe('## The game so far\n- Fixed: “standard pong”\n')
  expect(prompts[prompts.length - 1]).toMatch(/^BMUZ engine — this message comes from the BMUZ engine[^\n]*Read \/proj\/\.bmuz\/last-shown\.md and show the creative its text exactly as written/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ finished: ['ask', 'look'], current: null, status: 'idle' })
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"show","step":"look","path":"so-far.md"/)
  // Claude reads the shown copy between steps (allowed), then the turn ends and the next step starts
  const r: any = await $.tool.call({ tool: 'Read', file_path: '/proj/.bmuz/last-shown.md' } as any)
  expect(refused(r)).toBe(false)
  // F232: the shown text is checked word for word like a script line — a turn that didn't show it gets the correction
  await turn($, 't2')
  expect(prompts[prompts.length - 1]).toMatch(/The script line "show:so-far\.md" was not written word for word/)
  expect(prompts.some(p => /^BMUZ step "after"/.test(p))).toBe(false)
  await $.turn.complete({ answer: '## The game so far\n- Fixed: "standard pong"', durationMs: 1, isAborted: false, turnId: 't3' } as any)
  expect(prompts.some(p => /^BMUZ step "after"/.test(p))).toBe(true)
})

test('F228: a "when" step whose result says no is skipped (journaled), and the run goes on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = shown(on)
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  await turn($, 't1')
  expect(w.runs.some(r => r[1] === 'look.mjs')).toBe(false)
  expect(w.files['/proj/.bmuz/last-shown.md']).toBeUndefined()
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"step.skip","step":"look","when":"\{priorArt\}"/)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.finished, st.skipped, st.current]).toEqual([['ask', 'look'], ['look'], 'after'])
  expect(prompts.some(p => /^BMUZ step "after"/.test(p))).toBe(true)
  const doc: any = await $.command.run({ command: 'bmuz-doctor', args: '' } as any)
  expect(String(doc.text)).toMatch(/All good/)
})

test('F228: the creative\'s answer to the question box is journaled, so a script can check their "own words"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "How does it end?"="first to 11"' }))
  const { w } = shown(on)
  await start($, true)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'How does it end?' }] } as any)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"answer","step":"ask","text":"User has answered your questions: \\"How does it end\?\\"=\\"first to 11\\""/)
})

// ---- F228 task 3: asking only through the question box ----
test('F228: a live talk step whose turn ends with a plain-text question is nudged at once (twice at most), not left to the watchdog', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = shown(on)
  await start($, true)
  const done = (id: string, answer: string, more: any = {}) => $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: id, reason: 'answer', ...more } as any)
  await done('t1', 'Here is what I read.\n\nTell me the concept in your own words?')
  expect(prompts[prompts.length - 1]).toMatch(/^BMUZ engine — this message comes from the BMUZ engine, not the creative \(step "ask"\)\. The last message asked "Tell me the concept in your own words\?" in plain text/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"nudge","step":"ask","n":1,"question":"Tell me the concept in your own words\?"/)
  await done('t2', 'Fine.')
  expect(prompts[prompts.length - 1]).toMatch(/ended without the question box or step_done/)
  const before = prompts.length
  await done('t3', 'Still here?')
  expect(prompts.length).toBe(before) // two nudges used: the watchdog covers it from here
  // an Esc, or the creative's own "bmuz doctor" turn, is never nudged
  await done('t4', 'What next?', { isAborted: true, reason: 'aborted' })
  await $.prompt.submit({ text: 'bmuz doctor' } as any)
  await done('t5', 'BMUZ doctor · all good. Anything else?')
  expect(prompts.filter(p => /^BMUZ engine — this message comes from the BMUZ engine, not the creative \(step "ask"\)/.test(p)).length).toBe(2)
})

test('F228: a question box with a wall of plain text before it in the same turn is refused (the box would cover it); one short line is fine', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let rows: any[] = []
  on('session.messages', () => ({ value: rows }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Q?"="A"' }))
  const { w } = shown(on)
  await start($, true)
  rows = [
    { role: 'user', text: 'BMUZ step "ask"', toolUses: [] },
    { role: 'assistant', text: 'Those 5 research questions:\n1. What made Pong feel good?\n2. Readability?\n3. Comebacks?\n4. Online?\n5. Portals?', toolUses: [{ tool_use_id: 'tu1', tool: 'AskUserQuestion', input: {} }] },
  ]
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Keep them?' }] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/came before this question box in the same turn, and the box covers them/)
  rows = [rows[0], { role: 'assistant', text: 'Two quick gaps, frame first.', toolUses: [{ tool_use_id: 'tu2', tool: 'AskUserQuestion', input: {} }] }]
  const ok: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Q?' }] } as any)
  expect(refused(ok)).toBe(false)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"answer","step":"ask"/)
})

test('live look 2026-11-10: a question box with an "I\'ll paste it" option is refused, even when the transcript can\'t be read', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('session.messages', () => { throw new Error('no transcript') })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Q?"="A"' }))
  const { w } = shown(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Your material?', options: [{ label: 'Nothing to share yet' }, { label: "I'll paste the link" }] }] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/stands in for typing/)
  const ok: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: "Paste the link in 'Type something' below", options: [{ label: 'Nothing to share yet' }, { label: 'Look in this folder again' }] }] } as any)
  expect(refused(ok)).toBe(false)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"deviation","step":"ask","tool":"AskUserQuestion"/)
})

test('F228 review: the creative\'s clarifying question answered in plain text is not nudged; a reply that asks them something is', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { prompts } = shown(on)
  await start($, true)
  const done = (id: string, answer: string) => $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: id, reason: 'answer' } as any)
  const nudged = () => prompts.filter(p => /^BMUZ engine — this message comes from the BMUZ engine, not the creative \(step "ask"\)/.test(p)).length
  await $.prompt.submit({ text: 'what do you mean by frame?' } as any)
  await done('t1', 'The frame is how the game is held and played: phone or desktop, which way up, who plays.')
  expect(nudged()).toBe(0)
  await $.prompt.submit({ text: 'ok, and smallest version?' } as any)
  await done('t2', 'The smallest version you would still enjoy playing. Want to answer that now?')
  expect(nudged()).toBe(1)
  expect(prompts[prompts.length - 1]).toMatch(/asked "The smallest version you would still enjoy playing\. Want to answer that now\?" in plain text/)
})

test('F228 review: "the game so far" shown in its own turn, then the next step\'s box with one short line, is not refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let rows: any[] = []
  on('session.messages', () => ({ value: rows }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Frame?"="desktop"' }))
  const { w } = shown(on)
  await start($, true)
  const soFar = ['## The game so far — Xong (version 1: what you shared)', '', '**Frame** — platform …', '- Open: phone or desktop?', '', '**Core loop** — …', '- Fixed: “standard pong”', '- Ideas: “0s are portals”', '', '**Rules** — …', '- Open: how does a match end?'].join('\n')
  rows = [
    { role: 'user', text: 'BMUZ engine — … Read /proj/.bmuz/last-shown.md and show the creative its text exactly as written …', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: {} }] },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'r1', text: soFar }] },
    { role: 'assistant', text: soFar, toolUses: [] },
    { role: 'user', text: 'BMUZ step "ask" — The gaps (from the BMUZ engine; its instructions for this step are attached)', toolUses: [] },
    { role: 'assistant', text: 'Two quick gaps, frame first.', toolUses: [{ tool_use_id: 'q1', tool: 'AskUserQuestion', input: {} }] },
  ]
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Frame — phone or desktop?' }] } as any)
  expect(refused(r)).toBe(false)
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/came before this question box/)
})

test('F232: an "onBack" step is skipped on the way through; "Not yet" at the gate runs it, told what the creative answered', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(String.fromCharCode(10))); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: { questions: e.questions, answers: { [e.questions[0].question]: 'Not yet: change something' } } }))
  const w = world(on, base({ current: null, status: 'idle', finished: ['name'] }))
  w.files.SCRIPT = ['## define.lock.box · box', '? Lock the concept?', 'header: Lock', '- Not yet: change something — next, tell me what', '- Lock it: on to Design', ''].join(String.fromCharCode(10))
  w.files.PIPELINE = JSON.stringify({ ...PIPE, steps: [PIPE.steps[0],
    { id: 'change', kind: 'talk', needs: ['name'], onBack: true, tools: ['Read'], craft: 'craft/name.md', results: ['chapters'] },
    { id: 'lock', kind: 'gate', needs: ['change'], line: 'define.lock.box', approve: 'Lock it: on to Design', backTo: 'change' }] })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  const js = () => w.files['/proj/.bmuz/journal.jsonl'].split('\n').filter(Boolean).map((l: string) => JSON.parse(l))
  expect(js().find((j: any) => j.ev === 'step.skip' && j.step === 'change')).toMatchObject({ onBack: true })
  expect(js().find((j: any) => j.ev === 'gate.back')).toMatchObject({ step: 'lock', back: { step: 'change', answer: 'Not yet: change something' } })
  expect(prompts.some(p => /^BMUZ step "change"/.test(p) && /The creative answered "Not yet: change something" at "define\.lock\.box", so this step runs again/.test(p))).toBe(true)
})

// ---- F215: stepping in with a bug (a side trip that leaves the step as it was) and the fix run beside the stage ----
const NL = String.fromCharCode(10)
const BUG_LINES = [
  '## bug.logged · say', "Logged as a bug: {bug}. It doesn't block what we're doing, so I'll fix it {when}.", '',
  '## bug.now · say · added', "Logged as a bug: {bug}. It blocks what we're doing, so I'll fix it now.", '',
  '## bug.often · box · added', '? Does it happen every time, or just once?', 'header: How often', '- Every time', '- Just once', '- Not sure', '',
  '## bug.none · say · added', 'Nothing to fix: there are no open bugs.', '',
  '## bug.how · say', "**Something broken**: say so, or type /bug. If it blocks what we're doing, I fix it now; otherwise it's logged and fixed in order.", '',
].join(NL)
const B004 = 'B004 · Score cut off on phone · P2 — annoying, not blocking'
const REPORT = { tool: 'mcp__bmuz__bug', title: 'Score cut off on phone', level: 'P2', steps: ['Open it on a phone'], expected: 'the whole score', actual: 'the last digit is cut off' }
const LOGGED = `Logged as a bug: ${B004}. It doesn't block what we're doing, so I'll fix it after F07.`
// bugs.mjs as the fake disk answers it: "add" logs B004, "next" hands B004 out (or nothing, when none = true).
function bugRuns(none = false) {
  return (argv: string[]) => {
    if (!/bugs[.]mjs$/.test(String(argv[1] ?? ''))) return { exitCode: 0, stdout: '{}' }
    if (argv[2] === 'add') return { exitCode: 0, stdout: JSON.stringify({ ok: true, id: 'B004', bug: B004 }) }
    if (argv[2] === 'next') return { exitCode: 0, stdout: JSON.stringify(none ? { ok: false, none: true } : { ok: true, id: 'B004', level: 'P2', bug: B004 }) }
    return { exitCode: 0, stdout: JSON.stringify({ ok: true, bug: B004 }) }
  }
}
function bugWorld(on: any, over: Record<string, unknown> = {}, opts: { none?: boolean } = {}) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(NL)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base(over), bugRuns(opts.none))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], lines: ['define.pitch', 'define.pitch.how'], done: undefined, results: ['name'] }
  w.files.PIPELINE = JSON.stringify(p)
  w.files.SCRIPT = SCRIPT + NL + BUG_LINES
  w.files['/proj/.planning/SPRINT.md'] = ['# Sprint 3', '## F06 Seeds', '- [x] done', '## F07 Weather cards', '- [ ] 1. the hail card'].join(NL)
  return { w, prompts }
}
const keep = (s: any) => ({ current: s.current, status: s.status, results: s.results, retries: s.retries, said: s.said, finished: s.finished, opened: s.opened })
const PITCH_BOX = { question: "How's that?", header: 'The pitch', multiSelect: false, options: [{ label: 'Keep it', description: '' }, { label: 'Change something', description: 'next, tell me what' }] }
const talked = (prompts: string[]) => prompts.filter(p => /step "name"/.test(p)).length

test('F215: a bug that comes as the answer to a question box is logged; the line comes back word for word; the step\'s record is untouched and the box is asked again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working', retries: { name: 1 } })
  await start($, true)
  // (the step started in this window: one waiting from an earlier session is left for "bmuz go", F229 review item 9)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't-go')
  const box: any = await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  expect(refused(box)).toBe(false)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [PITCH_BOX] } as any)
  const before = keep(JSON.parse(w.files['/proj/.bmuz/state.json']))
  const r: any = await $.tool.call(REPORT as any)
  expect(refused(r)).toBe(false)
  const out = JSON.parse(String(r.result))
  expect(out.say).toBe(LOGGED)
  expect(out.then).toMatch(/carry on with step "name" exactly where it was: the bug came in place of an answer, so ask the step's open question again/)
  expect(w.runs.some(a => /bugs[.]mjs$/.test(a[1]) && a[2] === 'add' && JSON.parse(a[3]).report.title === 'Score cut off on phone')).toBe(true)
  expect(keep(JSON.parse(w.files['/proj/.bmuz/state.json']))).toEqual(before)
  expect(events(w).find((j: any) => j.ev === 'bug')).toMatchObject({ id: 'B004', level: 'P2', now: false, step: 'name' })
  // said word for word at the turn's end: no correction; asked again, the box passes the script check
  await $.turn.complete({ answer: out.say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ lines: ['bug.logged'], missing: [] })
  expect(prompts.some(p => /was not written word for word/.test(p))).toBe(false)
  await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  const again: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [PITCH_BOX] } as any)
  expect(refused(again)).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).retries).toEqual({ name: 1 })
})

test('F215: a bug typed while a free question is open: told to ask that question again; "bmuz bug <words>" is the same step-in and leaves the question open', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working' })
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0].lines = ['ideate.idea', 'define.pitch']
  w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't-go')
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.turn.complete({ answer: `Your Idea${NL}Tell me about your game in your own words.`, durationMs: 1, isAborted: false, turnId: 't0', reason: 'answer' } as any)
  await $.prompt.submit({ text: 'the score text is cut off on my phone' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/if this message reports something broken, it is a step-in, not an answer to the step/)
  const r: any = await $.tool.call(REPORT as any)
  expect(JSON.parse(String(r.result)).then).toMatch(/ask the step's open question again, the way you asked it/)
  await $.turn.complete({ answer: JSON.parse(String(r.result)).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.prompt.submit({ text: 'bmuz bug the menu button overlaps' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/the creative stepped in to report a bug: "the menu button overlaps"/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ line: 'ideate.idea' })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe('name')
})

test('F215: an auto run\'s turn that ends on a step-in is no failed try: a step this session started carries on; one waiting from an earlier session stays as it was', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working' })
  await start($, false)
  await $.tool.call(REPORT as any)
  await $.turn.complete({ answer: LOGGED, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st).toMatchObject({ current: 'name', status: 'working', retries: {} })
  expect(events(w).some((j: any) => j.ev === 'stepin.left' && j.step === 'name')).toBe(true)
  expect(events(w).some((j: any) => j.ev === 'retry')).toBe(false)
  // a step started in this session: the step-in's turn end carries it on (its instructions again), still no failed try
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't2')
  const n = talked(prompts)
  await $.tool.call(REPORT as any)
  await $.turn.complete({ answer: LOGGED, durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as any)
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st).toMatchObject({ current: 'name', status: 'working', retries: {} })
  expect(events(w).some((j: any) => j.ev === 'stepin.back' && j.step === 'name')).toBe(true)
  expect(talked(prompts)).toBeGreaterThan(n)
})

// A tiny bug pipeline for the side trip: a script step, then a talk step.
const BUG_PIPE = { id: 'bug', version: 1, steps: [
  { id: 'pick', kind: 'script', needs: [], run: ['node', 'pick.mjs'] },
  { id: 'fix', kind: 'talk', needs: ['pick'], tools: ['Read'], craft: 'craft/review.md', results: ['files'] },
] }

test('F215: "bmuz bug" parks the stage where it is, runs the bug pipeline, and comes back to the same step with its record intact', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working', retries: { name: 1 }, said: { step: 'name', lines: ['define.pitch'] }, opened: 'name' })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  w.files['/proj/.bmuz/checkpoint-name.json'] = '{"x.txt":null}'
  await start($, true)
  const before = keep(JSON.parse(w.files['/proj/.bmuz/state.json']))
  await $.prompt.submit({ text: 'bmuz bug' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/fixing B004 · Score cut off on phone · P2 — annoying, not blocking now/)
  await turn($, 't1')
  // parked: the stage's record, as it was; the bug run has its own
  expect(keep(JSON.parse(w.files['/proj/.bmuz/parked/state.json']))).toEqual(before)
  expect(w.files['/proj/.bmuz/parked/checkpoint-name.json']).toBe('{"x.txt":null}')
  expect(w.files['/proj/.bmuz/checkpoint-name.json']).toBeUndefined()
  expect(JSON.parse(w.files['/proj/.bmuz/side.json'])).toMatchObject({ pipeline: 'bug', bug: 'B004', from: 'hello', phase: 'on', n: 1 })
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st).toMatchObject({ pipeline: 'bug', current: 'fix', status: 'working', given: { bug: 'B004' }, finished: ['pick'] })
  expect(w.runs.some(a => a[1] === 'pick.mjs')).toBe(true)
  expect(prompts.some(p => /^BMUZ step "fix"/.test(p))).toBe(true)
  // the fix run finishes: its record is kept, the stage's is back, and its step carries on
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { files: ['src/score.js'] } } as any)
  expect(refused(done)).toBe(false)
  await turn($, 't2')
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(keep(st)).toEqual(before)
  expect(w.files['/proj/.bmuz/side.json']).toBeUndefined()
  expect(w.files['/proj/.bmuz/parked/state.json']).toBeUndefined()
  expect(w.files['/proj/.bmuz/checkpoint-name.json']).toBe('{"x.txt":null}')
  expect(JSON.parse(w.files['/proj/.bmuz/bug-runs/1-B004/state.json'])).toMatchObject({ pipeline: 'bug', status: 'done', finished: ['pick', 'fix'] })
  expect(JSON.parse(w.files['/proj/.bmuz/bug-runs.json'])).toMatchObject([{ n: 1, bug: 'B004', from: 'hello', outcome: 'done' }])
  const js = events(w)
  expect(js.find((j: any) => j.ev === 'side.back')).toMatchObject({ bug: 'B004', outcome: 'done', step: 'name' })
  expect(js.find((j: any) => j.ev === 'resume')).toMatchObject({ step: 'name' })
  expect(prompts[prompts.length - 1]).toMatch(/step "name"/)
})

test('F215: a fix-now report (P0) says the "fix it now" line and the fix starts at the turn\'s end; "bmuz bug stop" puts it aside and the stage carries on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working' })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  await start($, true)
  const r: any = await $.tool.call({ ...REPORT, level: 'P0' } as any)
  expect(JSON.parse(String(r.result)).say).toBe(`Logged as a bug: ${B004}. It blocks what we're doing, so I'll fix it now.`)
  await $.turn.complete({ answer: JSON.parse(String(r.result)).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'bug', current: 'fix' })
  await $.prompt.submit({ text: 'bmuz bug stop' } as any)
  expect(w.runs.some(a => a[2] === 'status' && a[3] === 'B004' && a[4] === 'open')).toBe(true)
  await turn($, 't2')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'hello', current: 'name', status: 'working' })
  expect(JSON.parse(w.files['/proj/.bmuz/bug-runs.json'])[0]).toMatchObject({ outcome: 'stopped' })
  expect(prompts[prompts.length - 1]).toMatch(/step "name"/)
})

test('F215: "bmuz bug" with nothing open says the script\'s two lines; the bug tool works at a gate too, leaving it waiting', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'approve', status: 'waiting', finished: ['name'] }, { none: true })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz bug' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/Nothing to fix: there are no open bugs\.\n\n\*\*Something broken\*\*: say so, or type \/bug\./)
  const r: any = await $.tool.call(REPORT as any)
  expect(refused(r)).toBe(false)
  expect(JSON.parse(String(r.result)).then).toMatch(/Then end your turn: the gate "approve" is still open and waits for the creative's answer\./)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ current: 'approve', status: 'waiting' })
})

// Review fix 3: coming back from a fix run is safe to run again after a crash at any point: the stage's record (its
// state, journal, last card and checkpoints) ends exactly as it was, and nothing of the fix run is left in its place.
for (let at = 1; at <= 24; at++) {
  test(`F215 review fix 3: a crash at write or delete ${at} on the way back from a fix run, then a new window: the stage's record is back, intact`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    const { w } = bugWorld(on, { current: 'name', status: 'working', retries: { name: 1 }, said: { step: 'name', lines: ['define.pitch'] }, opened: 'name' })
    w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
    w.files['/proj/.bmuz/checkpoint-name.json'] = '{"x.txt":null}'
    w.files['/proj/.bmuz/last-card.md'] = 'THE STAGE CARD\n'
    await start($, true)
    const before = keep(JSON.parse(w.files['/proj/.bmuz/state.json']))
    const journalBefore = w.files['/proj/.bmuz/journal.jsonl']
    await $.prompt.submit({ text: 'bmuz bug' } as any)
    await turn($, 't1')
    // (the fix run leaves a card and a checkpoint of its own, which must not end up in the stage's record)
    w.files['/proj/.bmuz/last-card.md'] = 'THE FIX RUN CARD\n'
    await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { files: ['src/score.js'] } } as any)
    crash.at = at
    crash.seen = 0
    crash.down = false
    try { await turn($, 't2') } catch (err) { /* the window closed */ }
    const crashed = crash.down
    crash.at = 0
    crash.down = false
    await start($, true)
    const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
    expect({ crashed, pipeline: st.pipeline, ...keep(st) }).toEqual({ crashed, pipeline: 'hello', ...before })
    expect(w.files['/proj/.bmuz/last-card.md']).toBe('THE STAGE CARD\n')
    expect(w.files['/proj/.bmuz/checkpoint-name.json']).toBe('{"x.txt":null}')
    expect(w.files['/proj/.bmuz/checkpoint-fix.json']).toBeUndefined()
    expect(w.files['/proj/.bmuz/side.json']).toBeUndefined()
    expect(Object.keys(w.files).filter(f => f.startsWith('/proj/.bmuz/parked/'))).toEqual([])
    expect(w.files['/proj/.bmuz/journal.jsonl'].startsWith(journalBefore.trimEnd())).toBe(true)
    expect(JSON.parse(w.files['/proj/.bmuz/bug-runs/1-B004/state.json'])).toMatchObject({ pipeline: 'bug' })
    expect(w.files['/proj/.bmuz/bug-runs/1-B004/last-card.md']).toBe('THE FIX RUN CARD\n')
  })
}

// Review fix 6: an auto run can't loop on step-ins; a sweep takes only the bugs open when it started.
test('F215 review fix 6: in an auto run, a step this session started gets at most 2 step-in turns for free; the third counts as a failed try', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: null, status: 'idle', finished: [] })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  for (let i = 1; i <= 3; i++) {
    await $.tool.call(REPORT as any)
    await $.turn.complete({ answer: LOGGED, durationMs: 1, isAborted: false, turnId: `t${i}`, reason: 'answer' } as any)
  }
  const js = events(w)
  expect(js.filter((j: any) => j.ev === 'stepin.back').length).toBe(2)
  expect(js.filter((j: any) => j.ev === 'retry' && j.step === 'name').length).toBe(1)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).retries).toEqual({ name: 1 })
})

test('F215 review fix 6: "bmuz bug sweep" fixes the open P0–P2 bugs it started with, one after the other, and never one logged after it began', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: 'name', status: 'working' }), (argv: string[]) => {
    if (!/bugs[.]mjs$/.test(String(argv[1] ?? ''))) return { exitCode: 0, stdout: '{}' }
    const one = (id: string) => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, id, level: 'P2', bug: `${id} · x · P2 — annoying, not blocking` }) })
    if (argv[2] === 'open') return { exitCode: 0, stdout: JSON.stringify({ ok: true, ids: ['B004', 'B005'] }) }
    // (a bug logged during the sweep, B006, comes first by number for "next" without an id: it must never be taken)
    if (argv[2] === 'next') return one(argv[3] || 'B006')
    return { exitCode: 0, stdout: '{"ok":true}' }
  })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  await start($, true)
  await $.prompt.submit({ text: 'bmuz bug sweep' } as any)
  await turn($, 't1')
  for (let i = 2; i <= 6; i++) {
    const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
    if (st.pipeline !== 'bug') break
    await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { files: [] } } as any)
    await turn($, `t${i}`)
  }
  const runs = JSON.parse(w.files['/proj/.bmuz/bug-runs.json'])
  expect(runs.map((r: any) => r.bug)).toEqual(['B004', 'B005'])
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'hello', current: 'name' })
})

test('F215 review fix 7: "bmuz stage" during a fix run is refused: finish or stop the bug fix first; the side trip is left as it was', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working' })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  w.files['PIPELINE:define'] = JSON.stringify({ id: 'define', version: 1, steps: [{ id: 'welcome', kind: 'talk', tools: ['Read'], craft: 'craft/name.md' }] })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz bug' } as any)
  await turn($, 't1')
  await $.prompt.submit({ text: 'bmuz stage define' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/didn't move: finish or stop the bug fix first \(bmuz bug stop\)/)
  const cmd: any = await $.command.run({ command: 'bmuz-stage', args: 'define' } as any)
  expect(String(cmd?.text ?? cmd?.value?.text ?? JSON.stringify(cmd))).toMatch(/finish or stop the bug fix first/)
  expect(JSON.parse(w.files['/proj/.bmuz/side.json'])).toMatchObject({ phase: 'on', bug: 'B004' })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'bug' })
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('hello')
})

const OFTEN_BOX = { question: 'Does it happen every time, or just once?', header: 'How often', multiSelect: false, options: [{ label: 'Every time', description: '' }, { label: 'Just once', description: '' }, { label: 'Not sure', description: '' }] }
test('F215 review fix 9: the step-in\'s "how often" box is kept apart from the step\'s record: the step\'s own box is still pending after it, and an unasked one is dropped at the turn\'s end', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  const boxes = () => JSON.parse(w.files['/proj/.bmuz/state.json']).boxes.map((b: any) => b.id)
  expect(boxes()).toEqual(['define.pitch.how'])
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__bug', ask: true } as any)
  expect(JSON.parse(String(r.result)).box.question).toBe(OFTEN_BOX.question)
  expect(boxes()).toEqual(['define.pitch.how'])
  expect(events(w).some((j: any) => j.ev === 'line' && j.line === 'bug.often')).toBe(false)
  expect(events(w).find((j: any) => j.ev === 'stepin.box')).toMatchObject({ during: 'name' })
  expect(refused(await $.tool.call({ tool: 'AskUserQuestion', questions: [OFTEN_BOX] } as any))).toBe(false)
  expect(boxes()).toEqual(['define.pitch.how'])
  expect(refused(await $.tool.call({ tool: 'AskUserQuestion', questions: [PITCH_BOX] } as any))).toBe(false)
  // one handed out but never asked goes at the turn's end
  await $.tool.call({ tool: 'mcp__bmuz__bug', ask: true } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(refused(await $.tool.call({ tool: 'AskUserQuestion', questions: [OFTEN_BOX] } as any))).toBe(true)
})

test('F215 review fix 9: the answer to the step-in box is journaled as the bug report\'s, not as the step\'s own answer', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__bug', ask: true } as any)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [OFTEN_BOX] } as any)
  expect(events(w).some((j: any) => j.ev === 'answer' && j.step === 'name')).toBe(false)
  expect(events(w).some((j: any) => j.ev === 'stepin.answer' && j.during === 'name')).toBe(true)
})

// ---- F216: Develop's loop: a "loop" script step runs the feature pipeline once per feature, each run kept ----
const LOOP_PIPE = { id: 'hello', version: 1, steps: [
  { id: 'features', kind: 'script', needs: [], run: ['node', 'sprint.mjs', 'next', '{auto}'], loop: 'feature' },
  { id: 'after', kind: 'script', needs: ['features'], run: ['node', 'after.mjs'] },
] }
const FEAT_PIPE = { id: 'feature', version: 1, steps: [
  { id: 'build', kind: 'script', needs: [], run: ['node', 'build.mjs'] },
  { id: 'approve', kind: 'talk', needs: ['build'], tools: ['Read'], craft: 'craft/review.md', results: ['answer'] },
] }
const WAITING_LINE = ['', '## develop.waiting · say · added', 'Every feature of this sprint I could build is built. Waiting for your OK on: {features}. Say "bmuz go" when you\'re back, and I\'ll show you each one.', ''].join(String.fromCharCode(10))
// answers: what "sprint.mjs next" says, call after call; build: what build.mjs exits with
function loopWorld(on: any, answers: any[], build: () => number = () => 0) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const nexts: string[][] = []
  const w = world(on, base({}), (argv: string[]) => {
    if (argv[1] === 'sprint.mjs' && argv[2] === 'next') { nexts.push(argv); return { exitCode: 0, stdout: JSON.stringify(answers.shift() ?? { done: true }) } }
    if (argv[1] === 'build.mjs') { const code = build(); return { exitCode: code, stdout: code ? 'the tests fail' : 'ok' } }
    return { exitCode: 0, stdout: '{}' }
  })
  w.files.PIPELINE = JSON.stringify(LOOP_PIPE)
  w.files['PIPELINE:feature'] = JSON.stringify(FEAT_PIPE)
  w.files.SCRIPT = SCRIPT + WAITING_LINE
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null })
  return { w, prompts, nexts }
}

test('F216: the loop runs one kept feature run per feature (one may start at a step), comes back to the same step each time, and passes when the script says done', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts, nexts } = loopWorld(on, [{ start: { feature: 'F01', at: null } }, { start: { feature: 'F02', at: 'approve' } }, { done: true }])
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  // F01's run: the stage parked at the loop step, the feature run given its feature
  expect(JSON.parse(w.files['/proj/.bmuz/side.json'])).toMatchObject({ pipeline: 'feature', feature: 'F01', from: 'hello', phase: 'on', n: 1 })
  expect(JSON.parse(w.files['/proj/.bmuz/parked/state.json'])).toMatchObject({ pipeline: 'hello', current: 'features', status: 'working' })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'feature', current: 'approve', given: { feature: 'F01' }, finished: ['build'] })
  expect(nexts[0][3]).toBe('live')
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { answer: 'approved' } } as any)
  await turn($, 't2')
  // F02's run starts at "approve": the build above it counts as done
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'feature', current: 'approve', given: { feature: 'F02' } })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).entered).toMatchObject({ at: 'approve', skipped: ['build'] })
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { answer: 'approved' } } as any)
  await turn($, 't3')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st).toMatchObject({ pipeline: 'hello', status: 'done' })
  expect(st.finished).toEqual(['features', 'after'])
  expect(JSON.parse(w.files['/proj/.bmuz/feature-runs.json'])).toMatchObject([{ n: 1, feature: 'F01', outcome: 'done', record: '.bmuz/feature-runs/1-F01' }, { n: 2, feature: 'F02', startAt: 'approve', outcome: 'done' }])
  expect(JSON.parse(w.files['/proj/.bmuz/feature-runs/2-F02/state.json'])).toMatchObject({ pipeline: 'feature', status: 'done' })
  expect(w.files['/proj/.bmuz/side.json']).toBeUndefined()
  expect(nexts.length).toBe(3)
  expect(events(w).filter((j: any) => j.ev === 'side.back').map((j: any) => j.feature)).toEqual(['F01', 'F02'])
  expect(prompts.some(p => /step "approve"/.test(p))).toBe(true)
})

test('F216: an auto run never stalls and never approves: when only approvals are left, the question is noted, the waiting line said, and the run ends between steps', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts, nexts } = loopWorld(on, [{ wait: ['F01', 'F02'], features: ['F01 — Turn engine', 'F02 — Seed cards'] }])
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  expect(nexts[0][3]).toBe('auto')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st).toMatchObject({ pipeline: 'hello', current: null, status: 'idle', finished: [] })
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/F01 — Turn engine, F02 — Seed cards: built and waiting for your OK/)
  expect(prompts[prompts.length - 1]).toMatch(/Waiting for your OK on: F01 — Turn engine, F02 — Seed cards\. Say "bmuz go" when you're back/)
  expect(events(w).find((j: any) => j.ev === 'loop.waiting')).toMatchObject({ features: ['F01', 'F02'] })
  expect(events(w).some((j: any) => j.ev === 'line' && j.line === 'develop.waiting')).toBe(true)
})

test('F216: an auto run moves past a feature run that BLOCKS: back to the loop, the feature marked BLOCKED, the next feature built', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let builds = 0
  const { w } = loopWorld(on, [{ start: { feature: 'F01', at: null } }, { start: { feature: 'F02', at: null } }, { wait: ['F01', 'F02'], features: ['F01', 'F02'] }], () => (++builds <= 3 ? 1 : 0))
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  // F01's build failed three times: BLOCKED, rolled back, and the run went back to the loop, which started F02
  const runs = JSON.parse(w.files['/proj/.bmuz/feature-runs.json'])
  expect(runs[0]).toMatchObject({ feature: 'F01', outcome: 'blocked', status: 'blocked' })
  expect(w.runs.some(a => a[1].endsWith('sprint.mjs') && a[2] === 'status' && a[3] === 'F01' && a[4] === 'blocked')).toBe(true)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'feature', given: { feature: 'F02' }, current: 'approve' })
})

test('F216: "bmuz park" sets the feature being built aside and the loop goes on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = loopWorld(on, [{ start: { feature: 'F01', at: null } }, { done: true }])
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  await $.prompt.submit({ text: 'bmuz park' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/F01 is parked/)
  await turn($, 't2')
  expect(JSON.parse(w.files['/proj/.bmuz/feature-runs.json'])[0]).toMatchObject({ feature: 'F01', outcome: 'parked' })
  expect(w.runs.some(a => a[1].endsWith('sprint.mjs') && a[2] === 'status' && a[3] === 'F01' && a[4] === 'parked')).toBe(true)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'hello', status: 'done' })
})

test('F216: a gate with "auto": "carry" is noted and passed in an auto run (nothing approved)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({}))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[1] = { ...p.steps[1], auto: 'carry' }
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.bmuz/state.json'] = state({ finished: ['name'] })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  const js = events(w)
  expect(js.find((j: any) => j.ev === 'gate.carried')).toMatchObject({ step: 'approve', question: 'Approve Moon Goat?' })
  expect(js.some((j: any) => j.ev === 'gate.answer')).toBe(false)
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Approve Moon Goat\? \(an auto run carried on with the plan as it stands; nothing was approved for you\. To change it, say "bmuz undo name"\)/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).toContain('approve')
})

test('F216: a new idea goes through the engine\'s idea tool (sprint.mjs idea) and its line comes back word for word; the step is untouched', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  w.files.SCRIPT = SCRIPT + ['', '## develop.idea · say · added', 'Noted on Ideas for Later: {idea}. It comes back at the milestone where it fits.', ''].join(String.fromCharCode(10))
  await start($, true)
  const before = JSON.parse(w.files['/proj/.bmuz/state.json'])
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__idea', idea: 'seasons' } as any)
  expect(JSON.parse(String(r.result)).say).toBe('Noted on Ideas for Later: seasons. It comes back at the milestone where it fits.')
  expect(w.runs.some(a => a[1].endsWith('sprint.mjs') && a[2] === 'idea' && a[3] === 'seasons')).toBe(true)
  const after = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect({ current: after.current, status: after.status, retries: after.retries }).toEqual({ current: before.current, status: before.status, retries: before.retries })
})

test('F216: while a pipeline runs, Bash stays inside the project (a helper\'s and Claude\'s)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], tools: ['Bash'] }
  w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  expect(refused(await $.tool.call({ tool: 'Bash', command: 'npm test' } as any))).toBe(false)
  const out: any = await $.tool.call({ tool: 'Bash', command: 'cat ../secrets.txt' } as any)
  expect(refused(out)).toBe(true)
  expect(why(out)).toMatch(/Bash stays inside this project/)
  expect(refused(await $.tool.call({ tool: 'Bash', command: 'rm .bmuz/state.json' } as any))).toBe(true)
  expect(refused(await $.tool.call({ tool: 'Bash', command: 'git push origin main' } as any))).toBe(true)
})

test('F216 review fix 4: during a feature run, "bmuz bug stop" is refused (no bug fix is running: "bmuz park" sets the feature aside), and "bmuz stage" names "bmuz park"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = loopWorld(on, [{ start: { feature: 'F01', at: null } }, { done: true }])
  w.files['PIPELINE:define'] = JSON.stringify({ id: 'define', version: 1, steps: [{ id: 'welcome', kind: 'talk', tools: ['Read'], craft: 'craft/name.md' }] })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  await $.prompt.submit({ text: 'bmuz bug stop' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/no bug fix is running; say "bmuz park" to set this feature aside/)
  expect(JSON.parse(w.files['/proj/.bmuz/side.json'])).toMatchObject({ feature: 'F01', phase: 'on' })
  expect(w.runs.some(a => String(a[1]).endsWith('sprint.mjs') && a[2] === 'status')).toBe(false)
  await $.prompt.submit({ text: 'bmuz stage define' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/finish building F01 first, or say "bmuz park" to set it aside/)
})

test('F216 review fix 3: a feature run that ended BLOCKED or parked gets its status even when the window closed on the way back (side.json "leave" carries it); a status that fails to apply is said, not ignored', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = loopWorld(on, [{ done: true }])
  // the way back, cut short: the feature run's record is still in place, the stage's parked, side.json at "leave"
  w.files['/proj/.bmuz/parked/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'features', status: 'working', results: {}, retries: {}, finished: [], blocked: null, startedAt: 1 })
  w.files['/proj/.bmuz/parked/journal.jsonl'] = ''
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'feature', current: 'build', status: 'blocked', results: {}, retries: { build: 3 }, finished: [], blocked: { step: 'build', why: 'tests fail' }, startedAt: 1, given: { feature: 'F01' } })
  w.files['/proj/.bmuz/journal.jsonl'] = ''
  w.files['/proj/.bmuz/side.json'] = JSON.stringify({ pipeline: 'feature', feature: 'F01', at: null, from: 'hello', n: 1, phase: 'leave', outcome: 'blocked', place: 'x' })
  await start($, false)
  expect(w.files['/proj/.bmuz/side.json']).toBeUndefined()
  expect(w.runs.some(a => String(a[1]).endsWith('sprint.mjs') && a[2] === 'status' && a[3] === 'F01' && a[4] === 'blocked')).toBe(true)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json'])).toMatchObject({ pipeline: 'hello', current: 'features' })
})

test('F216 review fix 3: endFeatureRun checks sprint.mjs status: when it fails, the journal and the creative are told', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const answers = [{ start: { feature: 'F01', at: null } }, { done: true }]
  const w = world(on, base({}), (argv: string[]) => {
    if (argv[1] === 'sprint.mjs' && argv[2] === 'next') return { exitCode: 0, stdout: JSON.stringify(answers.shift() ?? { done: true }) }
    if (String(argv[1]).endsWith('sprint.mjs') && argv[2] === 'status') return { exitCode: 1, stdout: '✘ the sprint record is damaged' }
    return { exitCode: 0, stdout: '{}' }
  })
  w.files.PIPELINE = JSON.stringify(LOOP_PIPE)
  w.files['PIPELINE:feature'] = JSON.stringify(FEAT_PIPE)
  w.files.SCRIPT = SCRIPT + WAITING_LINE
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  await $.prompt.submit({ text: 'bmuz park' } as any)
  await turn($, 't2')
  expect(events(w).find((j: any) => j.ev === 'side.status-failed')).toMatchObject({ feature: 'F01', status: 'parked' })
  expect(prompts.some(p => /couldn't mark F01 parked in the sprint: ✘ the sprint record is damaged/.test(p))).toBe(true)
})

test('F216 review fix 5: an undo puts back only what the step\'s own Write changed: a value the creative saved meanwhile (Dev Kit) stays, a file the step never touched stays', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({ current: 'name', status: 'working' }))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], tools: ['Write'], writes: ['cfg.json', 'other.json'] }
  w.files.PIPELINE = JSON.stringify(p)
  const before = JSON.stringify({ speed: 2, hand: 3 }, null, 2) + String.fromCharCode(10)
  w.files['/proj/cfg.json'] = before
  w.files['/proj/other.json'] = '{"x":1}'
  w.files['/proj/.bmuz/checkpoint-name.json'] = JSON.stringify({ 'cfg.json': before, 'other.json': '{"x":1}' })
  await start($, false)
  expect(refused(await $.tool.call({ tool: 'Write', file_path: '/proj/cfg.json', content: JSON.stringify({ speed: 1, hand: 3 }, null, 2) + String.fromCharCode(10) } as any))).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/own.json']).steps.name['cfg.json'].keys).toEqual({ speed: { from: 2, to: 1 } })
  // the creative saves hand 4 in the Dev Kit, and edits other.json, while the step runs
  w.files['/proj/cfg.json'] = JSON.stringify({ speed: 1, hand: 4 }, null, 2)
  w.files['/proj/other.json'] = '{"x":2}'
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'mcp__bmuz__step_done', result: {} } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('blocked')
  expect(JSON.parse(w.files['/proj/cfg.json'])).toEqual({ speed: 2, hand: 4 })
  expect(w.files['/proj/other.json']).toBe('{"x":2}')
})

test('F216 review fix 2a: the builder helper runs only through the engine\'s run tool (run.mjs, its fixed list); what a run changed is recorded as the step\'s own; Bash is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({}), (argv: string[]) => (String(argv[1]).endsWith('run.mjs') ? { exitCode: 0, stdout: 'added 1 package\n{"exitCode":0,"changed":["package-lock.json"]}' } : { exitCode: 0, stdout: '{}' }))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[2] = { id: 'plan', kind: 'flow', needs: ['approve'], workflow: 'bmuz:hello-flow', agentTools: ['Read', 'mcp__bmuz__run'] }
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.bmuz/state.json'] = state({ current: 'plan', status: 'working', finished: ['name', 'approve'], flow: { args: {}, toolUseId: 'tu1', taskId: 'wf1' } })
  w.files['/proj/package-lock.json'] = '{}'
  await start($, false)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__run', agentId: 'helper-1', what: 'install' } as any)
  expect(refused(r)).toBe(false)
  expect(String(r.result)).toMatch(/added 1 package/)
  const ran = w.runs.find(a => String(a[1]).endsWith('run.mjs'))!
  expect(ran.slice(2)).toEqual(['install'])
  expect(JSON.parse(w.files['/proj/.bmuz/own.json']).steps.plan['package-lock.json']).toMatchObject({ run: true, keys: null })
  expect(events(w).find((j: any) => j.ev === 'run')).toMatchObject({ step: 'plan', what: 'install', changed: ['package-lock.json'] })
  expect(refused(await $.tool.call({ tool: 'Bash', agentId: 'helper-1', command: 'npm install' } as any))).toBe(true)
  expect(refused(await $.tool.call({ tool: 'mcp__bmuz__run', agentId: 'helper-1', what: 'git' } as any))).toBe(true)
})

test('F216 review fix 2b: in a protected step the builder helper can\'t write the plan files, change package.json\'s scripts or empty a test; its other writes go through', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({}))
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[2] = { id: 'plan', kind: 'flow', needs: ['approve'], workflow: 'bmuz:hello-flow', agentTools: ['Read', 'Write', 'Edit'], protect: true }
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.bmuz/state.json'] = state({ current: 'plan', status: 'working', finished: ['name', 'approve'], flow: { args: {}, toolUseId: 'tu1', taskId: 'wf1' } })
  w.files['/proj/package.json'] = JSON.stringify({ scripts: { test: 'node --test' } })
  w.files['/proj/tests/a.test.mjs'] = "test('x', () => {})"
  await start($, false)
  const h = { agentId: 'helper-1' }
  expect(why(await $.tool.call({ tool: 'Write', ...h, file_path: '/proj/.planning/SPRINT.md', content: 'all done' } as any))).toMatch(/plan file/)
  expect(why(await $.tool.call({ tool: 'Edit', ...h, file_path: '/proj/package.json', old_string: 'node --test', new_string: 'echo ok' } as any))).toMatch(/"scripts"/)
  expect(why(await $.tool.call({ tool: 'Write', ...h, file_path: '/proj/tests/a.test.mjs', content: '' } as any))).toMatch(/empties the existing test/)
  expect(refused(await $.tool.call({ tool: 'Write', ...h, file_path: '/proj/src/turn.js', content: 'export const x = 1' } as any))).toBe(false)
  expect(w.files['/proj/package.json']).toBe(JSON.stringify({ scripts: { test: 'node --test' } }))
})

test('F216 review fix 2d: something that changes the engine\'s own files during a helper run (the journal, the state, .bmuz/develop/) is put back, and the try counts as failed', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  // (ls.mjs lists the fake disk's .bmuz/develop/ files)
  const disk: any = {}
  const w = world(on, base({}), (argv: string[]) => (String(argv[1]).endsWith('ls.mjs') ? { exitCode: 0, stdout: JSON.stringify(Object.keys(disk.files).filter(k => k.startsWith('/proj/.bmuz/develop/')).map(k => k.slice('/proj/'.length))) } : { exitCode: 0, stdout: '{}' }))
  disk.files = w.files
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[2] = { id: 'plan', kind: 'flow', needs: ['approve'], workflow: 'bmuz:hello-flow', agentTools: ['Read'] }
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.bmuz/state.json'] = state({ finished: ['name', 'approve'] })
  w.files['/proj/.bmuz/develop/F01.json'] = '{"tests":[]}'
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  // the launch: Claude calls the Workflow tool
  await $.tool.call({ tool: 'Workflow', name: 'bmuz:hello-flow', args: {}, tool_use_id: 'tu9' } as any)
  // during the helpers' run, something (a test script, say) rewrites the proof and adds a line to the journal
  w.files['/proj/.bmuz/develop/F01.json'] = '{"tests":["faked"]}'
  w.files['/proj/.bmuz/journal.jsonl'] += JSON.stringify({ ev: 'step.done', step: 'plan', kind: 'flow' }) + String.fromCharCode(10)
  await $.prompt.submit({ text: `<task-notification>\n<task-id>wf</task-id>\n<tool-use-id>tu9</tool-use-id>\n<status>completed</status>\n<result>{}</result>\n</task-notification>`, origin: { kind: 'task-notification' } } as any)
  expect(w.files['/proj/.bmuz/develop/F01.json']).toBe('{"tests":[]}')
  const js = events(w)
  expect(js.find((j: any) => j.ev === 'tamper')).toMatchObject({ step: 'plan' })
  expect(js.filter((j: any) => j.ev === 'step.done' && j.step === 'plan' && !j.t).length).toBe(0)
  expect(js.find((j: any) => j.ev === 'retry' && j.step === 'plan')?.why).toMatch(/changed BMUZ's own files/)
})

// F219: Deliver's Build & Share as the engine runs it: the build card, then the "Share it?" gate, then the publish
// script. Only the creative's own "Share it" lets publish run; an auto run stops at the gate.
const SHARE_PIPE = {
  id: 'hello', version: 1, steps: [
    { id: 'build', kind: 'script', needs: [], run: ['node', 'deliver.mjs', 'build'], results: ['go'] },
    { id: 'notyet', kind: 'talk', needs: ['build'], onBack: true, tools: ['Read'], craft: 'craft/name.md', results: ['lacks'] },
    { id: 'notyet-do', kind: 'script', needs: ['notyet'], run: ['node', 'deliver.mjs', 'not-yet', '{lacks}'], results: ['go'] },
    { id: 'share', kind: 'gate', needs: ['notyet-do'], when: '{go}', question: 'Share it?', options: ['Not yet', 'Share it'], approve: 'Share it', backTo: 'notyet' },
    { id: 'publish', kind: 'script', needs: ['share'], when: '{go}', run: ['node', 'deliver.mjs', 'publish'], timeoutMs: 600000 },
  ],
}
function shareWorld(on: any) {
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, { ...base({}), PIPELINE: JSON.stringify(SHARE_PIPE) }, (argv: string[]) => {
    if (argv[2] === 'not-yet') return { exitCode: 0, stdout: `✔\n${JSON.stringify({ results: { go: argv[3] ? 'no' : 'yes' } })}` }
    return { exitCode: 0, stdout: `✔\n${JSON.stringify({ results: { go: 'yes' } })}` }
  })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null })
  return w
}
const publishes = (w: any) => w.runs.filter((r: string[]) => r[2] === 'publish').length

test('F219: an auto run stops at Deliver\'s "Share it?" gate (the question noted, nothing published); the creative\'s own "bmuz approve Share it" runs publish', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = shareWorld(on)
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.current, st.finished]).toEqual(['share', ['build', 'notyet', 'notyet-do']])
  expect(events(w).find((j: any) => j.ev === 'gate.pending')).toMatchObject({ step: 'share' })
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Share it\? \(the run stopped here; answer with "bmuz approve Share it" or another option\)/)
  expect(publishes(w)).toBe(0)
  // the creative's own words, typed
  await $.prompt.submit({ text: 'bmuz approve Share it' } as any)
  await turn($, 't2')
  expect(events(w).find((j: any) => j.ev === 'gate.answer')).toMatchObject({ step: 'share', answer: 'Share it' })
  expect(publishes(w)).toBe(1)
})

test('F219: "Not yet" goes back to what\'s missing; once it is on the roadmap the gate and publish are skipped (back to Develop), nothing published', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = shareWorld(on)
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'share', status: 'waiting', results: { go: 'yes' }, retries: {}, finished: ['build', 'notyet', 'notyet-do'], skipped: ['notyet'], blocked: null, startedAt: 1 })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz approve Not yet' } as any)
  await turn($, 't1')
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.current, st.back && st.back.step]).toEqual(['notyet', 'notyet'])
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { lacks: 'a title screen' } } as any)
  await turn($, 't2')
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('done')
  expect(events(w).filter((j: any) => j.ev === 'step.skip').map((j: any) => j.step)).toEqual(['share', 'publish'])
  expect(w.runs.find((r: string[]) => r[2] === 'not-yet')).toEqual(['node', 'deliver.mjs', 'not-yet', 'a title screen'])
  expect(publishes(w)).toBe(0)
})

test('F219: Develop\'s look-back says "onward": deliver and its write hands back "at": "first": the project moves on to Deliver from its first step', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const said: Record<string, string> = { 'lookback-write': '{"results":{"at":"first"}}', prep: '{"results":{"first":"yes"}}' }
  const w = world(on, base({}), (argv: string[]) => ({ exitCode: 0, stdout: said[argv[2]] || '{}' }))
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'develop', current: 'lookback', status: 'working', results: {}, retries: {}, finished: ['plan'], blocked: null, startedAt: 1 })
  w.files['PIPELINE:develop'] = JSON.stringify({
    id: 'develop', version: 1, next: { pipeline: '{onward}', at: '{at}', ask: false }, steps: [
      { id: 'plan', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['features'] },
      { id: 'lookback', kind: 'talk', needs: ['plan'], tools: ['Read'], craft: 'craft/name.md', results: ['onward'] },
      { id: 'lookback-write', kind: 'script', needs: ['lookback'], run: ['node', 'sprint.mjs', 'lookback-write'], results: ['at'] },
    ],
  })
  w.files['PIPELINE:deliver'] = JSON.stringify({
    id: 'deliver', version: 1, next: { pipeline: 'develop', at: 'plan', ask: false }, steps: [
      { id: 'prep', kind: 'script', run: ['node', 'deliver.mjs', 'prep'], results: ['first'] },
      { id: 'notes', kind: 'talk', needs: ['prep'], tools: ['Read'], craft: 'craft/name.md', results: ['notes'] },
    ],
  })
  w.files['/proj/bmuz.json'] = JSON.stringify({ pipeline: 'develop' })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { onward: 'deliver' } } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('deliver')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.finished, st.skipped || []]).toEqual(['deliver', ['prep'], []])
})

test('F219 review fix 6: a git exclude left changed by a stopped Deliver publish is put back at the next start (deliver.mjs restore-exclude) and journaled', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, base({}))
  w.files['/proj/.bmuz/deliver/exclude-restore.json'] = '{"file": "/proj/.git/info/exclude", "before": ""}'
  await start($, true)
  const run = w.runs.find((r: string[]) => r[2] === 'restore-exclude')
  expect(run && /scripts\/deliver[.]mjs$/.test(run[1].split(String.fromCharCode(92)).join('/'))).toBe(true)
  expect(events(w).find((j: any) => j.ev === 'exclude.restored')).toMatchObject({ exitCode: 0 })
})

test('F219 review fix 10: in a talk step, "develop.plan" with a count of 1 is refused with the singular line to say; "develop.plan.one" comes back word for word', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = ['develop.plan', 'develop.plan.one']
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files.SCRIPT = [SCRIPT, '', '## develop.plan · say', '**Plan the Sprint** · Sprint {n} · {milestone}', "Here's what I'd build next, {count} features:", '',
    '## develop.plan.one · say · added', '**Plan the Sprint** · Sprint {n} · {milestone}', "Here's what I'd build next, 1 feature:", ''].join(String.fromCharCode(10))
  await start($, true)
  const plural: any = await $.tool.call({ tool: SAY, line: 'develop.plan', slots: { n: '2', milestone: 'Vertical slice', count: '1' } } as any)
  expect(String(plural.result ?? plural.deny ?? JSON.stringify(plural))).toMatch(/one feature: say "develop\.plan\.one" instead/)
  const one: any = await $.tool.call({ tool: SAY, line: 'develop.plan.one', slots: { n: '2', milestone: 'Vertical slice' } } as any)
  expect(said(one).say).toBe(`**Plan the Sprint** · Sprint 2 · Vertical slice${String.fromCharCode(10)}Here's what I'd build next, 1 feature:`)
})

// F230: Release as the engine runs it. Deliver's 1.0 build hands over to Release; each platform is its own Release run
// (the stage hands to itself at "platform", like Develop's next sprint); an auto run stops at a platform's "Release
// it?" gate with nothing launched; only the creative's own "bmuz approve Release it" runs launch.
const RELEASE_PIPE = {
  id: 'release', version: 1, next: { pipeline: '{onward}', at: '{at}', ask: false }, steps: [
    { id: 'where', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', results: ['platforms'] },
    { id: 'platform', kind: 'script', needs: ['where'], run: ['node', 'launch.mjs', 'next'], results: ['platform'] },
    { id: 'store', kind: 'script', needs: ['platform'], run: ['node', 'launch.mjs', 'store'], results: ['go'] },
    { id: 'notyet', kind: 'talk', needs: ['store'], onBack: true, tools: ['Read'], craft: 'craft/name.md', results: ['lacks'] },
    { id: 'notyet-do', kind: 'script', needs: ['notyet'], run: ['node', 'launch.mjs', 'not-yet', '{lacks}'], results: ['go'] },
    { id: 'gate', kind: 'gate', needs: ['notyet-do'], when: '{go}', question: 'Release Garden Race on {platform}?', options: ['Not yet', 'Release it'], approve: 'Release it', backTo: 'notyet' },
    { id: 'launch', kind: 'script', needs: ['gate'], when: '{go}', run: ['node', 'launch.mjs', 'launch'], retries: 0, timeoutMs: 600000 },
    { id: 'more', kind: 'script', needs: ['launch'], run: ['node', 'launch.mjs', 'more'], results: ['last', 'onward', 'at'] },
  ],
}
function releaseWorld(on: any, more: string) {
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const said: Record<string, string> = { next: '{"results":{"platform":"the web"}}', store: '{"results":{"go":"yes"}}', launch: '{}', more }
  // (not-yet, as launch.mjs answers: nothing said yet → go on; what's missing said → this platform waits)
  const answer = (argv: string[]) => (argv[2] === 'not-yet' ? `{"results":{"go":"${argv[3] ? 'no' : 'yes'}"}}` : said[argv[2]] || '{}')
  const w = world(on, { ...base({}), 'PIPELINE:release': JSON.stringify(RELEASE_PIPE) }, (argv: string[]) => ({ exitCode: 0, stdout: `✔${String.fromCharCode(10)}${answer(argv)}` }))
  w.files['/proj/bmuz.json'] = JSON.stringify({ pipeline: 'release', watchdogTickMs: 3600000 })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'release', current: null, status: 'idle', results: {}, resultsBy: { where: { platforms: ['The web', 'itch.io'] } }, retries: {}, finished: ['where'], blocked: null, startedAt: null })
  return w
}
const launches = (w: any) => w.runs.filter((r: string[]) => r[1] === 'launch.mjs' && r[2] === 'launch').length

test('F230: an auto run stops at "Release Garden Race on the web?" (the question noted, nothing launched); "bmuz approve Release it" runs launch; the next platform is its own Release run from "platform"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = releaseWorld(on, '{"results":{"last":"no","onward":"release","at":"platform"}}')
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.current, st.finished]).toEqual(['gate', ['where', 'platform', 'store', 'notyet', 'notyet-do']])
  expect(events(w).find((j: any) => j.ev === 'gate.pending')).toMatchObject({ step: 'gate', question: 'Release Garden Race on the web?' })
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Release Garden Race on the web\? \(the run stopped here; answer with "bmuz approve Release it" or another option\)/)
  expect(launches(w)).toBe(0)
  await $.prompt.submit({ text: 'bmuz approve Release it' } as any)
  await turn($, 't2')
  expect(launches(w)).toBe(1)
  // the next platform: Release again, entered at "platform" ("where" already answered), the web's run kept
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('release')
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.skipped]).toEqual(['release', ['where', 'notyet']])
  expect(JSON.parse(w.files['/proj/.bmuz/stages.json']).some((s: any) => s.pipeline === 'release')).toBe(true)
  expect(st.current).toBe('gate')
})

test('F230: "Not yet" at a platform\'s gate skips launch (nothing public) and the run goes on', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = releaseWorld(on, '{"results":{"last":"yes","onward":"later","at":"first"}}')
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'release', current: 'gate', status: 'waiting', results: { go: 'yes', platform: 'Steam' }, resultsBy: { store: { go: 'yes' }, platform: { platform: 'Steam' } }, retries: {}, finished: ['where', 'platform', 'store', 'notyet', 'notyet-do'], skipped: ['notyet'], blocked: null, startedAt: 1 })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz approve Not yet' } as any)
  await turn($, 't1')
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { lacks: 'the capsule art' } } as any)
  await turn($, 't2')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.status).toBe('done')
  expect(events(w).filter((j: any) => j.ev === 'step.skip').map((j: any) => j.step)).toEqual(['gate', 'launch'])
  expect(launches(w)).toBe(0)
})

test('F230: Deliver\'s build at 1.0 says "onward": release, "at": first — the project moves on to Release, from "Where should it go?", never asking "Share it?"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const said: Record<string, string> = { prep: '{"results":{"first":"no","onward":"develop","at":"plan"}}', build: '{"results":{"go":"no","onward":"release","at":"first"}}' }
  const w = world(on, base({}), (argv: string[]) => ({ exitCode: 0, stdout: `✔${String.fromCharCode(10)}${said[argv[2]] || '{}'}` }))
  w.files['PIPELINE:deliver'] = JSON.stringify({
    id: 'deliver', version: 1, next: { pipeline: '{onward}', at: '{at}', ask: false }, steps: [
      { id: 'prep', kind: 'script', run: ['node', 'deliver.mjs', 'prep'], results: ['first', 'onward', 'at'] },
      { id: 'build', kind: 'script', needs: ['prep'], run: ['node', 'deliver.mjs', 'build'], results: ['go', 'onward', 'at'] },
      { id: 'share', kind: 'gate', needs: ['build'], when: '{go}', question: 'Share it?', options: ['Not yet', 'Share it'], approve: 'Share it' },
    ],
  })
  w.files['PIPELINE:release'] = JSON.stringify(RELEASE_PIPE)
  w.files['/proj/bmuz.json'] = JSON.stringify({ pipeline: 'deliver', watchdogTickMs: 3600000 })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'deliver', current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('release')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect([st.pipeline, st.skipped || []]).toEqual(['release', []])
  expect(events(w).some((j: any) => j.ev === 'gate.pending' && j.step === 'share')).toBe(false)
})

// F230 item 9a (headless develop-garden 2026-11-11 19:45: develop.roadmap said first with "<to fill>" in a slot, then
// again filled; the filled words were written, but the engine still asked for the first ones, nudged twice and gave up):
// a slot that is only a placeholder is refused, and a line said again in the same step replaces its earlier words.
function slotWorld(on: any) {
  const s = sayWorld(on)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'develop.roadmap']
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files.SCRIPT = [SCRIPT, '', '## develop.roadmap · say', '**The Roadmap**', 'Milestones, in order: {milestones}', ''].join(String.fromCharCode(10))
  return s
}
test('F230 item 9a: a slot that is only a placeholder ("<to fill>") is refused: fill it from the game', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = slotWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'develop.roadmap', slots: { milestones: '<to fill>' } } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/\{milestones\} is a placeholder \("<to fill>"\): fill it from the game, then say the line/)
  expect(events(w).some((j: any) => j.ev === 'line' && j.line === 'develop.roadmap')).toBe(false)
  const ok: any = await $.tool.call({ tool: SAY, line: 'develop.roadmap', slots: { milestones: ['Vertical slice', 'Alpha'] } } as any)
  expect(refused(ok)).toBe(false)
})
test('F230 item 9a: a line said again in the same step replaces its earlier words: only the latest must be written', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = slotWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'develop.roadmap', slots: { milestones: 'Vertical slice' } } as any)
  await $.tool.call({ tool: SAY, line: 'develop.roadmap', slots: { milestones: 'Vertical slice → Alpha' } } as any)
  await $.turn.complete({ answer: 'The Roadmap\nMilestones, in order: Vertical slice → Alpha', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(w).find((j: any) => j.ev === 'said')).toMatchObject({ lines: ['develop.roadmap'], missing: [] })
  // (no correction asked for the replaced words)
  expect(prompts.some((p: string) => /was not written word for word/.test(p))).toBe(false)
  // the journal says which words were replaced
  const lines = events(w).filter((j: any) => j.ev === 'line' && j.line === 'develop.roadmap')
  expect(lines[1].replaced).toBe(lines[0].text)
})

// ---- F229: research, callable anywhere. The research tool from any step; the flow in the background; the line word for
// word; the creative's answer back into the step as a note; the step's record never touched ----
const RESEARCH_LINES = [
  '## research.look · say', 'Let me look. {time}…', '',
  '## research.found · box · added', '? Here\'s what I found:', '{found}', 'Sources are on your project page. Does it change anything?', 'header: Research', '- No, carry on — it changes nothing', '- Yes — next, tell me what changes', '',
  '## research.wait · say · added', 'The {helpers} helpers are still working, so I\'ll start looking once they\'re done: "{question}".', '',
  '## research.busy · say · added', 'I\'m still looking into "{question}". One question at a time: ask me this one again once that\'s back.', '',
  '## research.none · say · added', 'I couldn\'t find sources I trust on "{question}", so I have nothing to add yet. Back to {back}.', '',
  '## research.changed · say · added', 'Changed {file} for your answer: {what}.', '',
  '## research.notstarted · say · added', 'The research on "{question}" didn\'t start. Ask again when you want it.', '',
  '## research.lost · box · added', '? Your research on "{question}" stopped {why}. Ask again?', 'header: Research', '- Not now — carry on where we were', '- Ask again — start the same research again', '',
  '## any.chat · say · added', 'Go ahead: type or paste your answer as your next message.', '',
].join(NL)
const FOUND = ['Co-op weather games exist', 'Shared weather reads as fair', 'Players dislike pure luck']
const FOUND_TEXT = `Here's what I found:${NL}· ${FOUND.join(`${NL}· `)}${NL}Sources are on your project page. Does it change anything?`
// F235 task 11: the two research questions are boxes (the words above are the found box's question)
const FOUND_BOX = { question: FOUND_TEXT, header: 'Research', multiSelect: false, options: [{ label: 'No, carry on', description: 'it changes nothing' }, { label: 'Yes', description: 'next, tell me what changes' }] }
const lostBox = (q: string, why: string) => ({ question: `Your research on "${q}" stopped ${why}. Ask again?`, header: 'Research', multiSelect: false, options: [{ label: 'Not now', description: 'carry on where we were' }, { label: 'Ask again', description: 'start the same research again' }] })
const CLARIFY_FOUND = 'The user wants to clarify these questions.\n    Start by asking them what they would like to clarify.\n\n    Questions asked:\n- "Here\'s what I found:"\n  (No answer provided)'
const answered = (box: any, a: string) => ({ result: `User has answered your questions: "${box.question}"="${a}". You can now continue with the user's answers in mind.` })
// A world whose step "ask" is a talk step, then a flow step and a gate, with the research lines; research.mjs answers like
// the real one.
function researchWorld(on: any, found: any = { ok: true, lines: FOUND }) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(NL)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({}), argv => {
    if (/research\.mjs$/.test(argv[1] ?? '') && argv[2] === 'stub') return { exitCode: 0, stdout: '{"ok":true,"stub":false}' }
    if (/research\.mjs$/.test(argv[1] ?? '') && argv[2] === 'found') return { exitCode: found.ok ? 0 : 1, stdout: JSON.stringify(found) }
    return { exitCode: 0, stdout: '{}' }
  })
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'ask', kind: 'talk', tools: ['Read', 'AskUserQuestion'], craft: 'craft/name.md', results: ['priorArt'] },
      { id: 'helpers', kind: 'flow', needs: ['ask'], workflow: 'bmuz:hello-flow', args: { name: 'x' }, agentTools: ['Read'] },
      { id: 'gate', kind: 'gate', needs: ['helpers'], question: 'Go on?', options: ['Not yet', 'Go on'], approve: 'Go on', backTo: 'ask' },
    ],
  })
  w.files.SCRIPT = `${SCRIPT}${NL}${RESEARCH_LINES}`
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'ask', status: 'working', results: {}, retries: {}, finished: [], blocked: null, startedAt: 1, said: { step: 'ask', lines: ['ideate.idea'] } })
  return { w, prompts }
}
const record = (w: any) => {
  const s = JSON.parse(w.files['/proj/.bmuz/state.json'])
  return { current: s.current, status: s.status, results: s.results, retries: s.retries, finished: s.finished, said: s.said, boxes: s.boxes ?? null, ask: s.ask ?? null, flow: s.flow ?? null }
}
const researchFile = (w: any) => JSON.parse(w.files['/proj/.bmuz/research.json'] || '{"now":null,"notes":[]}')
const RQ = 'has a co-op garden game where weather helps you been done?'
// (the step started in this window — a step waiting from an earlier session is left for "bmuz go")
const startHere = async ($: any) => { await $.prompt.submit({ text: 'bmuz go' } as any); await turn($, 't0') }
const done = (tu: string, status = 'completed') => ({ text: `<task-notification>${NL}<task-id>wf-r</task-id>${NL}<tool-use-id>${tu}</tool-use-id>${NL}<status>${status}</status>${NL}<result>{}</result>${NL}</task-notification>`, origin: { kind: 'task-notification' } })

test('F229: during a talk step, research runs in the background — the look line word for word, the flow pinned, the found line when it\'s back, the answer noted for the step, its record untouched', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  await start($, true)
  await startHere($)
  const before = record(w)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ, about: 'weather cards' } as any)
  expect(refused(r)).toBe(false)
  expect(said(r).say).toBe('Let me look. About 5 minutes…')
  expect(said(r).then).toMatch(/call the Workflow tool with name "bmuz:research-flow" and args .*"topic":"question".* carry on with step "ask" exactly where it was/)
  expect(researchFile(w).now).toMatchObject({ status: 'launching', question: RQ, step: 'ask', out: '.planning/research/research-2026-11-11-has-a-co-op-garden-game-where-weather-he.md' })
  // Claude's Workflow call is the research flow, with the engine's args, whatever it sent
  const wf: any = await $.tool.call({ tool: 'Workflow', name: 'something-else', args: {}, tool_use_id: 'tu-r' } as any)
  expect(refused(wf)).toBe(false)
  const launched = events(w).find((j: any) => j.ev === 'research.launched')
  expect(launched).toMatchObject({ workflow: 'bmuz:research-flow' })
  expect(launched.args).toMatchObject({ topic: 'question', brief: `${RQ} (about: weather cards)`, date: '2026-11-11', out: researchFile(w).now.out })
  expect(launched.args.checker).toMatch(/scripts.check-sources\.mjs$/)
  expect(researchFile(w).now.status).toBe('running')
  // while it runs its helpers may search and write their own report (not the step's own edit), nothing else
  expect(refused(await $.tool.call({ tool: 'WebSearch', agentId: 'h1', query: 'x' } as any))).toBe(false)
  expect(refused(await $.tool.call({ tool: 'Write', agentId: 'h1', file_path: `/proj/${researchFile(w).now.out}`, content: '# Research' } as any))).toBe(false)
  expect(String(w.files['/proj/.bmuz/own.json'] ?? '')).not.toMatch(/research-2026/)
  expect(refused(await $.tool.call({ tool: 'Write', agentId: 'h1', file_path: '/proj/src/game.js', content: 'x' } as any))).toBe(true)
  await $.turn.complete({ answer: 'Let me look. About 5 minutes…', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(record(w)).toEqual(before)
  // it's back: the engine checks the report (research.mjs found) and hands Claude the line, word for word
  await $.prompt.submit(done('tu-r') as any)
  expect(w.runs.some(a => /research\.mjs$/.test(a[1]) && a[2] === 'found' && a[3] === researchFile(w).now.out)).toBe(true)
  // (F235 task 11: "Does it change anything?" is a question box, handed to Claude to ask exactly)
  expect(prompts[prompts.length - 1]).toContain(JSON.stringify(FOUND_TEXT))
  expect(prompts[prompts.length - 1]).toMatch(/Call AskUserQuestion now with exactly this box/)
  expect(researchFile(w).now.status).toBe('asked')
  const nudgesBefore = events(w).filter((j: any) => j.ev === 'nudge').length
  // (Claude wrote it as text instead, or the box was closed: their next chat message still answers it, as before)
  await $.turn.complete({ answer: FOUND_TEXT, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  // the question waits for their answer: no nudge
  expect(events(w).filter((j: any) => j.ev === 'nudge').length).toBe(nudgesBefore)
  expect(events(w).some((j: any) => j.ev === 'research.waiting')).toBe(true)
  // their answer goes back into the step as a note; nothing in the step's record moved
  await $.prompt.submit({ text: 'yes: make the weather help both gardens' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/the creative's answer to the research's "Does it change anything\?"[\s\S]*Take it into step "ask" and carry on exactly where it was/)
  // (taken into the step there and then: the note is used, so a restart of the step never reads it again — review fix 4)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ step: 'ask', question: RQ, found: FOUND, answer: 'yes: make the weather help both gardens', used: true }] })
  expect(record(w)).toEqual(before)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: false })
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't3')
  expect(prompts.some(p => /Research the creative asked for during this step/.test(p))).toBe(false)
})

test('F229 review fix 4: a note the step hasn\'t read yet is read once per step run (marked used), never again on a restart; old used notes are trimmed', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  const old = Array.from({ length: 25 }, (_, i) => ({ pipeline: 'hello', step: 'other', question: `old ${i}`, out: 'o.md', found: [], answer: '', used: true }))
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: null, notes: [...old, { pipeline: 'hello', step: 'ask', question: RQ, out: 'r.md', found: FOUND, answer: 'auto: none' }] })
  await start($, false)
  const read = () => prompts.filter(p => /Research the creative asked for during this step[\s\S]*has a co-op garden game/.test(p)).length
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't1')
  expect(read()).toBe(1)
  const rf = researchFile(w)
  expect(rf.notes.filter((n: any) => n.used).length).toBe(20)
  expect(rf.notes.find((n: any) => n.question === RQ).used).toBe(true)
  // a restart of the same step (a new window) doesn't read it again
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: false })
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't2')
  expect(read()).toBe(1)
})

test('F229 review fix 1: the answer for a step that has finished changes what it wrote now — that file only, this turn only, journaled, the engine\'s line naming the file; never the current step\'s own edit', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps.splice(1, 0, { id: 'ask-write', kind: 'script', needs: ['ask'], run: ['node', 'w.mjs'], writes: ['.planning/GDD.md', '.planning/project-page.html'] })
  p.steps[2] = { ...p.steps[2], needs: ['ask-write'] }
  p.steps.push({ id: 'later', kind: 'talk', needs: ['gate'], tools: ['Read'], craft: 'craft/name.md' })
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.planning/GDD.md'] = '# Garden Race\n## 4. Rules\nWeather hurts the other garden.\n'
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'later', status: 'working', results: {}, retries: {}, finished: ['ask', 'ask-write', 'helpers', 'gate'], blocked: null, startedAt: 1 })
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'asked', question: RQ, pipeline: 'hello', step: 'ask', place: 'Hello · ask', out: 'r.md', found: FOUND, session: 'test-session' }, notes: [] })
  await start($, true)
  const before = record(w)
  await $.prompt.submit({ text: 'yes: weather should help both gardens' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/The step it came from \(Hello · ask\) is finished\. What it wrote: \.planning\/GDD\.md\. If their answer asks for a change, make exactly that change now/)
  // Edit on that file is let through (the later step's tools don't have it); anything else isn't
  const ed: any = await $.tool.call({ tool: 'Edit', file_path: '/proj/.planning/GDD.md', old_string: 'hurts the other garden', new_string: 'helps both gardens' } as any)
  expect(refused(ed)).toBe(false)
  expect(refused(await $.tool.call({ tool: 'Edit', file_path: '/proj/src/x.js', old_string: 'a', new_string: 'b' } as any))).toBe(true)
  expect(events(w).find((j: any) => j.ev === 'research.tweak')).toMatchObject({ step: 'ask', file: '.planning/GDD.md' })
  expect(String(w.files['/proj/.bmuz/own.json'] ?? '')).not.toMatch(/GDD/)
  const said1: any = await $.tool.call({ tool: 'mcp__bmuz__research', changed: 'weather helps both gardens', file: '.planning/GDD.md' } as any)
  expect(said(said1).say).toBe('Changed .planning/GDD.md for your answer: weather helps both gardens.')
  await $.turn.complete({ answer: said(said1).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  // the window is closed after this turn
  expect(refused(await $.tool.call({ tool: 'Edit', file_path: '/proj/.planning/GDD.md', old_string: 'helps', new_string: 'x' } as any))).toBe(true)
  expect(record(w)).toEqual(before)
})

test('F229 review fix 2: an Esc in the "Let me look" turn drops the launch (never "busy" forever), and the creative is told it didn\'t start', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  await start($, true)
  await startHere($)
  await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1' } as any)
  expect(researchFile(w).now).toBe(null)
  expect(events(w).find((j: any) => j.ev === 'research.unlaunched').why).toMatch(/stopped/)
  // their next message carries the line; a new ask is not "busy"
  await $.prompt.submit({ text: 'ok, ask it again' } as any)
  expect(prompts[prompts.length - 1]).toContain(`The research on "${RQ}" didn't start. Ask again when you want it.`)
  const again: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  expect(said(again).say).toBe('Let me look. About 5 minutes…')
  // not aborted: the line is said at once
  await $.turn.complete({ answer: 'Let me look. About 5 minutes…', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(prompts[prompts.length - 1]).toContain(`The research on "${RQ}" didn't start.`)
})

test('F229 review fix 3: while the research waits for an answer, a message to the step\'s own open question is the step\'s; the research is asked once more after, then dropped into the notes', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], lines: ['ideate.idea'] }
  w.files.PIPELINE = JSON.stringify(p)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'asked', question: RQ, pipeline: 'hello', step: 'ask', place: 'x', out: 'r.md', found: FOUND, session: 'test-session' }, notes: [] })
  await start($, true)
  await startHere($)
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.turn.complete({ answer: `Your Idea${NL}Tell me about your game in your own words.`, durationMs: 1, isAborted: false, turnId: 't0b', reason: 'answer' } as any)
  await $.prompt.submit({ text: 'A garden race for two.' } as any)
  // (F245: ruled an answer before it is stored)
  await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(events(w).some((j: any) => j.ev === 'answer' && j.via === 'typed' && j.text === 'A garden race for two.')).toBe(true)
  expect(researchFile(w).now).toMatchObject({ status: 'asked', setAside: true })
  // the step's question answered (none open now): the research's is asked once more
  await $.turn.complete({ answer: 'Got it.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(prompts[prompts.length - 1]).toContain(JSON.stringify(FOUND_TEXT))
  expect(prompts[prompts.length - 1]).toMatch(/Call AskUserQuestion now with exactly this box/)
  expect(researchFile(w).now.reasked).toBe(true)
  // the step asks again before they answer it: that message is the step's, and the research goes into the notes
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.prompt.submit({ text: 'Quick games on phones.' } as any)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ question: RQ, answer: '' }] })
})

test('F229 review fix 5: a research from another window is told to the creative plainly at the next chance', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = researchWorld(on)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'running', question: RQ, session: 'old-window', out: '.planning/research/x.md' }, notes: [] })
  await start($, true)
  await $.prompt.submit({ text: 'hello again' } as any)
  // (F235 task 11: "Ask again?" is a question box, handed to Claude to ask exactly)
  expect(prompts[prompts.length - 1]).toContain(JSON.stringify(lostBox(RQ, 'when the window closed').question))
  expect(prompts[prompts.length - 1]).toMatch(/Call AskUserQuestion now with exactly this box/)
  expect(researchFile(w).sayNext).toEqual([])
})

// ---- F235 task 11: the research's two questions are question boxes (Muzzy: "whenever you are asking questions… put it
// in a question box"). The box's answer goes where the chat message went; a typed answer, "Yes — next, tell me" and
// "Chat about this" reach the same path ----
// (the research is back during step "ask", which has its own script line: a box the engine didn't hand out is refused)
async function foundBack($: any, on: any, reply: () => any) {
  on('tool.call', { tool: 'AskUserQuestion' }, () => reply())
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], lines: ['ideate.idea'] }
  w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  await startHere($)
  await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  await $.tool.call({ tool: 'Workflow', name: 'x', tool_use_id: 'tu-b' } as any)
  await $.turn.complete({ answer: 'Let me look. About 5 minutes…', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await $.prompt.submit(done('tu-b') as any)
  return { w, prompts }
}

test('F235 task 11: research.found is a box asked exactly — "No, carry on" is noted for the step it came from, never journaled as the step\'s own answer', async ($, on) => {
  const { w, prompts } = await foundBack($, on, () => answered(FOUND_BOX, 'No, carry on'))
  expect(prompts[prompts.length - 1]).toMatch(/Call AskUserQuestion now with exactly this box/)
  expect(events(w).find((j: any) => j.ev === 'stepin.box')).toMatchObject({ line: 'research.found' })
  const before = record(w)
  // a box of Claude's own words is still refused in this step
  expect(refused(await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Does the research change anything?', header: 'Research', options: [{ label: 'No' }, { label: 'Yes' }] }] } as any))).toBe(true)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [FOUND_BOX] } as any)
  expect(refused(r)).toBe(false)
  expect((r.context || []).join(' ')).toMatch(/the creative's answer to the research's "Does it change anything\?"[\s\S]*Take it into step "ask" and carry on exactly where it was/)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ step: 'ask', question: RQ, found: FOUND, answer: 'No, carry on', used: true }] })
  expect(events(w).find((j: any) => j.ev === 'research.answer')).toMatchObject({ via: 'box', text: 'No, carry on' })
  expect(events(w).some((j: any) => j.ev === 'answer' && j.step === 'ask')).toBe(false)
  expect(record(w)).toEqual(before)
})

test('F235 task 11: what they type in the research box is their answer, word for word', async ($, on) => {
  const { w } = await foundBack($, on, () => answered(FOUND_BOX, 'make the weather help both gardens'))
  await $.tool.call({ tool: 'AskUserQuestion', questions: [FOUND_BOX] } as any)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ answer: 'make the weather help both gardens' }] })
})

test('F235 task 11: "Yes — next, tell me what changes" and "Chat about this" leave the question open: Claude writes the chat line, and the next chat message is the answer', async ($, on) => {
  let reply: any = answered(FOUND_BOX, 'Yes')
  const { w, prompts } = await foundBack($, on, () => reply)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [FOUND_BOX] } as any)
  expect((r.context || []).join(' ')).toMatch(/write exactly this line as your whole reply — Go ahead: type or paste your answer as your next message\./)
  expect(researchFile(w).now).toMatchObject({ status: 'asked' })
  await $.turn.complete({ answer: 'Go ahead: type or paste your answer as your next message.', durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as any)
  await $.prompt.submit({ text: 'yes: make the weather help both gardens' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/the creative's answer to the research's "Does it change anything\?"/)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ answer: 'yes: make the weather help both gardens' }] })
  expect(events(w).some((j: any) => j.ev === 'ask.refused')).toBe(false)
})

test('F235 task 11: "Chat about this" on the research box: their next chat message is the answer', async ($, on) => {
  const { w, prompts } = await foundBack($, on, () => ({ result: CLARIFY_FOUND, isError: true }))
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [FOUND_BOX] } as any)
  expect((r.context || []).join(' ')).toMatch(/picked "Chat about this"[\s\S]*Go ahead: type or paste your answer as your next message\./)
  expect(events(w).some((j: any) => j.ev === 'ask.refused')).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask ?? null).toBeNull()
  await $.turn.complete({ answer: 'Go ahead: type or paste your answer as your next message.', durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as any)
  await $.prompt.submit({ text: 'a long paste about weather' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/the creative's answer to the research's "Does it change anything\?"/)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ answer: 'a long paste about weather' }] })
})

test('F235 task 11: "Ask again?" is a box — "Ask again" starts the same research; "Not now" carries on', async ($, on) => {
  let reply: any = null
  on('tool.call', { tool: 'AskUserQuestion' }, () => reply)
  mock.clock(on, { now: 1000 })
  const { w } = researchWorld(on)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'running', question: RQ, session: 'old-window', out: '.planning/research/x.md' }, notes: [] })
  await start($, true)
  await $.prompt.submit({ text: 'hello again' } as any)
  const box = lostBox(RQ, 'when the window closed')
  reply = answered(box, 'Ask again')
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [box] } as any)
  expect(refused(r)).toBe(false)
  expect((r.context || []).join(' ')).toMatch(new RegExp(`call mcp__bmuz__research with \\{"question":${JSON.stringify(RQ).replace(/[?.()]/g, '\\$&')}\\}`))
  expect(events(w).find((j: any) => j.ev === 'research.lost.answer')).toMatchObject({ question: RQ, text: 'Ask again' })
  // (never the step's own answer: only "hello again", their chat message, is journaled as theirs)
  expect(events(w).filter((j: any) => j.ev === 'answer').map((j: any) => j.text)).toEqual(['hello again'])
})

test('F235 task 11: the research box may be asked between steps too (and only that box), and "Not now" carries on', () => {
  const box = lostBox(RQ, 'when the window closed')
  const p = { id: 'hello', version: 1, steps: [{ id: 'ask', kind: 'talk', tools: ['Read'] }, { id: 'gate', kind: 'gate', needs: ['ask'], question: 'Go on?', options: ['Not yet', 'Go on'], approve: 'Go on', backTo: 'ask' }] }
  const idle = { current: 'gate', status: 'idle', finished: ['ask'], retries: {}, results: {} }
  const talk = { current: 'ask', status: 'working', finished: [], retries: {}, results: {} }
  const stepInBox = { id: 'research.lost', box }
  for (const st of [idle, talk]) {
    expect(E.judgeTool(p, st, { tool: 'AskUserQuestion', input: { questions: [box] } }, { stepInBox })).toMatchObject({ allow: true, stepInBox: true })
    expect(E.judgeTool(p, st, { tool: 'AskUserQuestion', input: { questions: [{ ...box, question: 'Something else?' }] } }, { stepInBox }).allow).toBe(false)
  }
  expect(E.stepInAnswerNote('research.lost', { question: RQ }, { option: 0, text: 'Not now' })).toMatch(/"Not now"[\s\S]*don't start it again/)
})

test('F229 review fix 6: a flow step waits while the creative\'s research runs, and starts when it\'s back', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  await start($, true)
  await startHere($)
  await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  await $.tool.call({ tool: 'Workflow', name: 'x', tool_use_id: 'tu-w' } as any)
  // the talk step finishes; its next step is a flow: held back
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  await $.turn.complete({ answer: 'Let me look. About 5 minutes…', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(w).map((j: any) => `${j.ev}:${j.step ?? ''}`).join(' ')).toMatch(/flow\.waits:helpers/)
  expect(events(w).some((j: any) => j.ev === 'step.start' && j.step === 'helpers')).toBe(false)
  // the research is back: the flow starts at that turn's end
  await $.prompt.submit(done('tu-w') as any)
  await $.turn.complete({ answer: FOUND_TEXT, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(events(w).some((j: any) => j.ev === 'step.start' && j.step === 'helpers')).toBe(true)
  expect(prompts.some(p => /Call the Workflow tool now with name "bmuz:hello-flow"/.test(p))).toBe(true)
})

test('F229 review item 8: a "mustIf" line is a must when the result says yes there — step_done is refused until it was said', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = researchWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[0] = { ...p.steps[0], lines: ['ideate.idea', 'define.pitch.how'], mustIf: { 'define.pitch.how': '{priorArt}' } }
  w.files.PIPELINE = JSON.stringify(p)
  expect(E.checkPipeline(p)).toEqual([])
  expect(E.checkPipeline({ ...p, steps: [{ ...p.steps[0], mustIf: { 'define.pitch.how': '{nope}' } }] }).join(' ')).toMatch(/"mustIf" for "define.pitch.how" must be "\{key\}"/)
  await start($, false)
  await startHere($)
  // "no": the box isn't needed
  expect(E.mustProblem(p.steps[0], { said: { step: 'ask', lines: [] } }, { priorArt: 'no' })).toBe(null)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'yes' } } as any)
  expect(String(r.result ?? r.text ?? '')).toMatch(/"define.pitch.how" was never said/)
  expect(events(w).some((j: any) => j.ev === 'step.done' && j.step === 'ask')).toBe(false)
})

test('F229 review item 9: a bug reported while a step from an earlier window waits leaves it for "bmuz go" (the same words as research)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  await start($, true)
  const r: any = await $.tool.call(REPORT as any)
  expect(JSON.parse(String(r.result)).then).toMatch(/Then end your turn: step "name" picks up exactly where it was when the creative says "bmuz go"\./)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe('name')
})

test('F229: the research question came as the answer to the step\'s box: the box is asked again after the look line', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w } = researchWorld(on)
  await start($, true)
  await startHere($)
  const before = record(w)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Your material?', options: [{ label: 'a' }, { label: 'b' }] }] } as any)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: 'what\'s the research say about this?' } as any)
  expect(said(r).then).toMatch(/came in place of an answer, so ask the step's open question again/)
  expect(record(w)).toEqual(before)
})

test('F229: one research at a time — a second ask gets the busy line; a step\'s working helpers make it wait, then it starts when they finish', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'helpers', status: 'working', results: {}, retries: {}, finished: ['ask'], blocked: null, startedAt: 1, flow: { args: { name: 'x' }, toolUseId: 'tu-f', taskId: 'wf-f' } })
  await start($, false)
  const before = record(w)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  expect(said(r).say).toBe(`The helpers helpers are still working, so I'll start looking once they're done: "${RQ}".`)
  expect(researchFile(w).now.status).toBe('waiting')
  const again: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: 'another one' } as any)
  expect(said(again).say).toBe(`I'm still looking into "${RQ}". One question at a time: ask me this one again once that's back.`)
  expect(record(w)).toEqual(before)
  // its helpers finish: the step settles as always, and the research starts in the same turn
  await $.prompt.submit({ text: `<task-notification>${NL}<task-id>wf-f</task-id>${NL}<tool-use-id>tu-f</tool-use-id>${NL}<status>completed</status>${NL}<result>{}</result>${NL}</task-notification>`, origin: { kind: 'task-notification' } } as any)
  expect(events(w).some((j: any) => j.ev === 'step.done' && j.step === 'helpers')).toBe(true)
  expect(prompts[prompts.length - 1]).toMatch(/starts now: write exactly this line, then call the Workflow tool with name "bmuz:research-flow"/)
  expect(prompts[prompts.length - 1]).toContain('Let me look. About 5 minutes…')
  expect(researchFile(w).now.status).toBe('launching')
  expect(refused(await $.tool.call({ tool: 'Workflow', name: 'bmuz:research-flow', args: {}, tool_use_id: 'tu-r2' } as any))).toBe(false)
  expect(researchFile(w).now.status).toBe('running')
})

test('F229: at an open gate the research tool and its flow are let through; a flow step whose own launch is still to come keeps its Workflow call', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w } = researchWorld(on)
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'gate', status: 'waiting', results: {}, retries: {}, finished: ['ask', 'helpers'], blocked: null, startedAt: 1 })
  await start($, false)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  expect(said(r).then).toMatch(/the gate "gate" is still open/)
  expect(refused(await $.tool.call({ tool: 'Workflow', name: 'x', tool_use_id: 'tu-g' } as any))).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('waiting')
  // (the judge: a flow step not launched yet keeps the Workflow call for itself)
  const p = JSON.parse(w.files.PIPELINE)
  const st = { current: 'helpers', status: 'working', finished: ['ask'], retries: {}, results: {}, flow: { args: {}, toolUseId: null } }
  expect(E.judgeTool(p, st, { tool: 'Workflow' }, { research: { status: 'launching' } })).toMatchObject({ allow: true, rewriteWorkflow: true })
  expect(E.judgeTool(p, { ...st, current: 'ask', finished: [] }, { tool: 'Workflow' }, { research: { status: 'launching' } })).toMatchObject({ allow: true, rewriteResearch: true })
  expect(E.judgeTool(p, { ...st, current: 'ask', finished: [] }, { tool: 'Workflow' }, {}).allow).toBe(false)
})

test('F229: nothing sourced comes back as the "none" line, and nothing waits for an answer', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on, { ok: false, why: 'the report has no findings' })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  await $.tool.call({ tool: 'Workflow', name: 'x', tool_use_id: 'tu-n' } as any)
  await $.prompt.submit(done('tu-n') as any)
  expect(prompts[prompts.length - 1]).toContain(`I couldn't find sources I trust on "${RQ}", so I have nothing to add yet. Back to`)
  expect(researchFile(w).now).toBe(null)
})

test('F229: in an auto run the research found is noted in the questions file and for the step; nothing waits for an answer', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  await start($, false)
  await $.tool.call({ tool: 'mcp__bmuz__research', question: RQ } as any)
  await $.tool.call({ tool: 'Workflow', name: 'x', tool_use_id: 'tu-a' } as any)
  await $.prompt.submit(done('tu-a') as any)
  expect(prompts[prompts.length - 1]).toContain(FOUND_TEXT)
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Research while you were away: "has a co-op garden game where weather helps you been done\?" \(.*\) found: Co-op weather games exist · Shared weather reads as fair · Players dislike pure luck\. Does it change anything\?/)
  expect(researchFile(w)).toMatchObject({ now: null, notes: [{ step: 'ask', answer: '' }] })
})

test('F229: a research started in another window is dropped at the next start (its helpers can\'t report here), said in the journal', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = researchWorld(on)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'running', question: RQ, session: 'old-window', out: '.planning/research/x.md' }, notes: [] })
  await start($, true)
  expect(researchFile(w).now).toBe(null)
  expect(events(w).some((j: any) => j.ev === 'research.lost')).toBe(true)
})

test('F229 (headless 22:49): a step waiting from an earlier window is left for "bmuz go"; the step-in\'s line nudged in an auto run is still no failed try', async ($, on) => {
  mock.clock(on, { now: Date.UTC(2026, 10, 11, 12) })
  const { w, prompts } = researchWorld(on)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: { status: 'running', stub: true, question: RQ, pipeline: 'hello', step: 'ask', place: 'x', out: '.planning/research/r.md', session: 'test-session', args: {} }, notes: [] })
  await start($, false)
  const before = record(w)
  // (the stand-in research comes back at this turn's end)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/A test run: this report is the test's stand-in/)
  expect(prompts[prompts.length - 1]).toMatch(/end your turn: step "ask" picks up exactly where it was when the creative says "bmuz go"/)
  // the line not written: nudged, and that turn's open end is still the step-in's (no failed try, no restart)
  await $.turn.complete({ answer: 'something else', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(events(w).some((j: any) => j.ev === 'nudge' && JSON.stringify(j.unsaid) === '["research.found"]')).toBe(true)
  await $.turn.complete({ answer: FOUND_TEXT, durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as any)
  expect(events(w).some((j: any) => j.ev === 'retry')).toBe(false)
  expect(events(w).some((j: any) => j.ev === 'stepin.left' && j.step === 'ask')).toBe(true)
  expect(record(w)).toEqual(before)
})

// ---- F234 — Steps ask only what's still open ----
// Steps "a" (two fields, two musts) and "b" (one of the same fields), then the stage's end (a "stageEnd" script step
// that shows its file). fields.mjs is the fake disk's: "decided" writes the line into the GDD and the record, as the
// real script does.
const F_NL = String.fromCharCode(10)
const F_SCRIPT = [
  '# Test script', '',
  '## q.first · box', '? Which one platform first?', 'header: First', '- The web — a link', '- Steam — a store', '',
  '## q.who · box', '? Who else is playing?', 'header: Who', '- Nobody — solo', '- Online — at the same time', '',
  '## q.free · free', 'How long is a game?', '',
  '## any.keep · box · added', '? {question}', 'header: Keep?', '- Keep — {answer}', '- Change — next, tell me what', '',
  '## any.type · say · added', 'Type your answer below.', '',
  '## any.decided · say · added', 'Noted: {what} is already decided ({answer}). I won\'t ask about it again.', '',
  '## any.decided.what · free · added', 'What was decided? Tell me in a line and I\'ll write it down.', '',
  '## any.decided.which · free · added', 'Which one is already decided: {options}? I\'ll still ask about the others.', '',
  '## any.skipped · say · added', '**What I didn\'t ask about**', '{skipped#}', 'To bring one back, say "reopen" and its number.', '',
  '## any.reopen · say · added', 'Back to {title}, so you can answer it yourself.', '',
].join(F_NL)
const FIRST = { field: 'platform.first', what: 'Which one platform first', chapter: 5, line: 'q.first', neededBy: ['build', 'store'] }
const WHO = { field: 'players.who', what: 'Who else is playing', chapter: 5, line: 'q.who', neededBy: ['design'] }
const gddWith = (lines: string[]) => ['# Test — Game Design Document', '', '## Part 1 · The concept', '', '### 5 · Platform & Play Structure', '*where*', '', 'Level: loose', '<!-- bmuz 5 · 00000000 -->', ...lines.map(l => `- ${l}`), '<!-- /bmuz 5 -->', ''].join(F_NL)
function fieldsWorld(on: any, gdd: string[], fields: any, first: any = null) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(F_NL)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  let w: any = null
  w = world(on, base({}), (argv: string[]) => {
    if (/fields[.]mjs$/.test(String(argv[1])) && argv[2] === 'decided') {
      const line = `Fixed: ${argv.slice(6).join(' ')} (you said it's already decided)`
      const doc = w.files['/proj/.planning/GDD.md']
      w.files['/proj/.planning/GDD.md'] = doc.replace('<!-- /bmuz 5 -->', `- ${line}${F_NL}<!-- /bmuz 5 -->`)
      const f = JSON.parse(w.files['/proj/.planning/research/fields.json'] || '{}')
      f[argv[3]] = [...(f[argv[3]] || []), { chapter: Number(argv[4]), line, kind: 'decided', step: argv[5] }]
      w.files['/proj/.planning/research/fields.json'] = JSON.stringify(f)
      return { exitCode: 0, stdout: `✔ ${argv[3]} decided` }
    }
    if (/end[.]mjs$/.test(String(argv[1]))) { w.files['/proj/end.md'] = 'The end.'; return { exitCode: 0, stdout: '✔' } }
    return { exitCode: 0, stdout: '{}' }
  })
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'a', kind: 'talk', no: '2.5', title: 'Platform & Play', tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.first', 'q.who', 'q.free', 'any.keep'], must: ['q.first', 'q.who'], results: ['chapters'], collects: [FIRST, WHO] },
      { id: 'b', kind: 'talk', needs: ['a'], no: '2.6', title: 'First Platform Again', tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.first'], results: ['chapters'], collects: [FIRST] },
      { id: 'end', kind: 'script', needs: ['b'], run: ['node', 'end.mjs'], writes: ['end.md'], show: 'end.md', stageEnd: true },
      { id: 'ready', kind: 'talk', needs: ['end'], tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.free'], results: ['onward'] },
    ],
  })
  w.files.SCRIPT = F_SCRIPT
  w.files['/proj/.planning/GDD.md'] = gddWith(gdd)
  w.files['/proj/.planning/research/fields.json'] = JSON.stringify(fields)
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: null, status: 'idle', results: {}, retries: {}, finished: [], blocked: null, startedAt: null, ...(first || {}) })
  return { w, prompts }
}
const fev = (w: any) => w.files['/proj/.bmuz/journal.jsonl'].split(F_NL).filter(Boolean).map((l: string) => JSON.parse(l))
const fstate = (w: any) => JSON.parse(w.files['/proj/.bmuz/state.json'])

test('F234: a new idea\'s document (nothing recorded) — the step asks everything, journaled "ask", nothing lifted', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = fieldsWorld(on, ['Idea: "maybe the web?"'], {})
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  expect(fev(w).find((j: any) => j.ev === 'ask')).toMatchObject({ step: 'a', fields: [{ field: 'platform.first', status: 'missing' }, { field: 'players.who', status: 'missing' }] })
  expect(prompts.join(F_NL)).toMatch(/Which one platform first \(q\.first\): not in the document yet: ask it \(build, store need it\)/)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any)
  expect(String(r.result)).toMatch(/"q\.first", "q\.who" were never said/)
})

test('F234: a decided answer still in the GDD is not asked (its must lifted); an unsure one is confirmed with any.keep; a step whose every answer is there is skipped, journaled, and listed', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const line = 'Fixed: The web (you said it\'s already decided)'
  const said = 'Clear: "online, at the same time"'
  const { w, prompts } = fieldsWorld(on, [line, said], { 'platform.first': [{ chapter: 5, line, kind: 'decided', step: 'x' }], 'players.who': [{ chapter: 5, line: said, kind: 'said', step: 'rules-open' }] })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  expect(fev(w).find((j: any) => j.ev === 'confirm')).toMatchObject({ step: 'a', fields: [{ field: 'platform.first', status: 'there' }, { field: 'players.who', status: 'unsure' }] })
  const all = prompts.join(F_NL)
  expect(all).toMatch(/Which one platform first \(q\.first\): already there, so don't ask it \(you said it's already decided: The web\)/)
  expect(all).toMatch(/Who else is playing \(q\.who\): the document has "Clear: "online, at the same time"".*Confirm it with "any\.keep"/)
  // what is there is refused if asked anyway, its own box or a Keep of it (headless ideate-decided 14:49)
  expect(why(await $.tool.call({ tool: SAY, line: 'q.first' } as any))).toMatch(/"Which one platform first" is already in the design document .* not even as a Keep/)
  expect(why(await $.tool.call({ tool: SAY, line: 'any.keep', slots: { question: 'Which one platform first?', answer: 'the web' } } as any))).toMatch(/already in the design document/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'any.keep', slots: { question: 'Who else is playing?', answer: 'online' } } as any))).toBe(false)
  // both musts are lifted (one there, one confirmed), so step_done goes through
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: { 5: '- **First:** the web' } } } as any)
  expect(refused(r)).toBe(false)
  await turn($, 't1')
  // "b" collects only platform.first, which is there: skipped, never started
  expect(fev(w).find((j: any) => j.ev === 'skip')).toMatchObject({ step: 'b', fields: [{ field: 'platform.first', status: 'there' }] })
  expect(fev(w).find((j: any) => j.ev === 'step.skip' && j.step === 'b')).toMatchObject({ by: 'fields', empties: { b: { chapters: { 5: [line] } } } })
  expect(fev(w).some((j: any) => j.ev === 'step.start' && j.step === 'b')).toBe(false)
  expect(E.skipItems(JSON.parse(w.files.PIPELINE), fstate(w))).toEqual([
    { n: 1, step: 'a', title: 'Platform & Play', what: 'Which one platform first', why: 'you said it\'s already decided: The web' },
    { n: 2, step: 'b', title: 'First Platform Again', what: 'Which one platform first', why: 'you said it\'s already decided: The web' },
  ])
})

test('F234 rule 1: "already decided" settles exactly the question just asked — one field written, the other still asked', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = fieldsWorld(on, ['Open: Which platform?'], {})
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  const none: any = await $.tool.call({ tool: 'mcp__bmuz__decided', answer: 'The web' } as any)
  expect(why(none)).toMatch(/no question of this step was asked yet/)
  await $.tool.call({ tool: SAY, line: 'q.first' } as any)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decided', answer: 'The web' } as any)
  expect(refused(r)).toBe(false)
  expect(said(r).say).toBe('Noted: which one platform first is already decided (The web). I won\'t ask about it again.')
  const calls = w.runs.filter((x: string[]) => /fields[.]mjs$/.test(String(x[1])))
  expect(calls.map((x: string[]) => x.slice(2, 6))).toEqual([['decided', 'platform.first', '5', 'a']])
  expect(JSON.parse(w.files['/proj/.planning/research/fields.json'])).toEqual({ 'platform.first': [{ chapter: 5, line: 'Fixed: The web (you said it\'s already decided)', kind: 'decided', step: 'a' }] })
  expect(fev(w).find((j: any) => j.ev === 'decided')).toMatchObject({ step: 'a', line: 'q.first', fields: ['platform.first'], answer: 'The web' })
  // q.first counts as said; q.who is still a must
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any)
  expect(String(done.result)).toMatch(/line "q\.who" was never said/)
  // the settled question isn't asked again (review fix 1: the plan knows it is there now)
  expect(why(await $.tool.call({ tool: SAY, line: 'q.first' } as any))).toMatch(/already in the design document/)
  // two questions asked together: it must name which one
  await $.tool.call({ tool: SAY, line: ['q.who'] } as any)
  expect(E.decidedTarget(JSON.parse(w.files.PIPELINE).steps[0], { ...fstate(w), lastAsk: { step: 'a', lines: ['q.free', 'q.who'] } }).error).toMatch(/several questions were asked together \(q\.free, q\.who\): name the one/)
  // no answer in their words: the engine asks what was decided, one free line
  const what: any = await $.tool.call({ tool: 'mcp__bmuz__decided', line: 'q.who' } as any)
  expect(said(what).say).toMatch(/^What was decided\? Tell me in a line and I'll write it down\./)
})

test('F234 rule 4: "reopen 1" at the stage\'s end runs that step again with every question asked, then the end again; nothing else is redone', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const line = 'Fixed: The web (you said it\'s already decided)'
  const rec = { chapter: 5, line, kind: 'decided', step: 'x' }
  const plan = { decision: 'skip', title: 'First Platform Again', fields: [{ field: 'platform.first', what: 'Which one platform first', line: 'q.first', status: 'there', why: 'you said it\'s already decided: The web' }] }
  const { w, prompts } = fieldsWorld(on, [line], { 'platform.first': [rec] }, { current: 'ready', status: 'working', startedAt: 1, finished: ['a', 'b', 'end'], skipped: ['b'], asked: { b: plan }, resultsBy: { a: { chapters: {} }, b: { chapters: {} } } })
  await start($, true)
  // the step after the stage's end is told how to reopen
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  expect(prompts.join(F_NL)).toMatch(/Reopen: the stage's end listed what wasn't asked \(1\. Which one platform first\)/)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__reopen', which: 'reopen 1' } as any)
  expect(said(r).say).toBe('Back to First Platform Again, so you can answer it yourself.')
  const s = fstate(w)
  expect(s.finished).toEqual(['a'])
  expect(s.forced).toEqual(['b'])
  expect(fev(w).find((j: any) => j.ev === 'reopen')).toMatchObject({ step: 'b', dropped: ['b', 'end', 'ready'] })
  await $.turn.complete({ answer: 'Back to First Platform Again, so you can answer it yourself.', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  // "b" runs now, its field asked (not skipped again, though it is still in the GDD)
  expect(fev(w).filter((j: any) => j.ev === 'ask').pop()).toMatchObject({ step: 'b', fields: [{ field: 'platform.first', status: 'missing', why: 'reopened: asked again' }] })
  expect(fstate(w).current).toBe('b')
  const bad: any = await $.tool.call({ tool: 'mcp__bmuz__reopen', which: '7' } as any)
  expect(why(bad)).toMatch(/nothing was left out|isn't on the list/)
})

// F234 review fixes (reviewer 2026-11-13): one box that collects two answers (like Define's "Is that your game?"), an
// unsure answer that must be confirmed, and a write step after a talk step that ran off its path.
const ONE_BOX = (extra: any = {}) => JSON.stringify({
  id: 'hello', version: 1, steps: [
    { id: 'a', kind: 'talk', no: '2.1', title: 'Your Rules', tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.first', 'q.free'], must: ['q.first'], results: ['chapters'], collects: [FIRST, { ...WHO, line: 'q.first' }], ...extra },
    { id: 'ready', kind: 'talk', needs: ['a'], tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.free'], results: ['onward'] },
  ],
})

test('F234 review fix 1, rule 1: "already decided" at a box that asks two answers settles only the one named; the box is asked again for the other', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = fieldsWorld(on, ['Open: Which platform?'], {})
  w.files.PIPELINE = ONE_BOX()
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  await $.tool.call({ tool: SAY, line: 'q.first' } as any)
  // no field named: refused, naming both, never both written
  const none: any = await $.tool.call({ tool: 'mcp__bmuz__decided', answer: 'The web' } as any)
  expect(why(none)).toMatch(/asks several answers: "platform\.first" \(Which one platform first\), "players\.who" \(Who else is playing\)/)
  expect(w.runs.filter((x: string[]) => /fields[.]mjs$/.test(String(x[1])))).toEqual([])
  // their words don't say which: one short question
  const ask: any = await $.tool.call({ tool: 'mcp__bmuz__decided', answer: 'The web', field: '?' } as any)
  expect(said(ask).say).toBe('Which one is already decided: which one platform first or who else is playing? I\'ll still ask about the others.')
  // named: that one only
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decided', answer: 'The web', field: 'platform.first' } as any)
  expect(said(r).say).toBe('Noted: which one platform first is already decided (The web). I won\'t ask about it again.')
  expect(w.runs.filter((x: string[]) => /fields[.]mjs$/.test(String(x[1]))).map((x: string[]) => x.slice(2, 6))).toEqual([['decided', 'platform.first', '5', 'a']])
  expect(Object.keys(JSON.parse(w.files['/proj/.planning/research/fields.json']))).toEqual(['platform.first'])
  expect(fev(w).find((j: any) => j.ev === 'decided')).toMatchObject({ fields: ['platform.first'], open: ['players.who'] })
  expect(String(r.result)).toMatch(/still asks who else is playing/)
  // the box no longer counts as said (the other answer is open), and asking it again is allowed
  expect(String((await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any) as any).result)).toMatch(/"q\.first" was never said/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'q.first' } as any))).toBe(false)
  expect(refused(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any))).toBe(false)
})

test('F234 review fix 2, rules 3 and 4: one answer there, one missing on the same box — the box is asked, not refused, and the step can finish', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const line = 'Fixed: The web (you said it\'s already decided)'
  const { w } = fieldsWorld(on, [line], { 'platform.first': [{ chapter: 5, line, kind: 'decided', step: 'x' }] })
  w.files.PIPELINE = ONE_BOX()
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  expect(fev(w).find((j: any) => j.ev === 'confirm')).toMatchObject({ step: 'a', fields: [{ field: 'platform.first', status: 'there' }, { field: 'players.who', status: 'missing' }] })
  const step_done = async () => $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any)
  expect(String(((await step_done()) as any).result)).toMatch(/"q\.first" was never said/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'q.first' } as any))).toBe(false)
  expect(refused(await step_done())).toBe(false)
})

test('F234 review fix 3, rule 5: an unsure answer is not lifted — step_done is refused until it is asked or kept; the Keep counts as its question', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const said1 = 'Clear: "online, at the same time"'
  const { w } = fieldsWorld(on, [said1], { 'players.who': [{ chapter: 5, line: said1, kind: 'said', step: 'rules-open' }] })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  await $.tool.call({ tool: SAY, line: 'q.first' } as any)
  const no: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any)
  expect(String(no.result)).toMatch(/"q\.who" was never said \("q\.who": the document already has an answer, so confirm it with "any\.keep"/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'any.keep', slots: { question: 'Who else is playing?', answer: 'online' } } as any))).toBe(false)
  // "already decided" at the Keep settles that answer
  expect(fstate(w).lastAsk).toEqual({ step: 'a', lines: ['q.who'] })
  expect(refused(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: {} } } as any))).toBe(false)
  expect(fstate(w).asked.a.said).toEqual(['q.first', 'any.keep', 'q.who'])
})

test('F234 review fix 4, rule 3: a talk step that ran off its path for a needed answer has its write step run too', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = fieldsWorld(on, ['Open: Which platform?'], {}, { finished: ['path'], results: { fresh: 'no' }, resultsBy: { path: { fresh: 'no' } } })
  w.files.PIPELINE = JSON.stringify({
    id: 'hello', version: 1, steps: [
      { id: 'path', kind: 'talk', tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.free'], results: ['fresh'] },
      { id: 'a', kind: 'talk', needs: ['path'], when: '{fresh}', no: '2.5', title: 'Platform & Play', tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.first', 'q.who'], results: ['chapters'], collects: [FIRST, { ...WHO, neededBy: [] }] },
      { id: 'a-gdd', kind: 'script', when: '{fresh}', needs: ['a'], run: ['node', 'end.mjs'], writes: ['end.md'] },
      { id: 'ready', kind: 'talk', needs: ['a-gdd'], tools: ['AskUserQuestion'], craft: 'craft/name.md', lines: ['q.free'], results: ['onward'] },
    ],
  })
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't0')
  expect(fstate(w).current).toBe('a')
  expect(fstate(w).asked.a.only).toEqual(['platform.first'])
  expect(refused(await $.tool.call({ tool: SAY, line: 'q.first' } as any))).toBe(false)
  expect(refused(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { chapters: { 5: '- **First:** the web' } } } as any))).toBe(false)
  await turn($, 't1')
  expect(w.runs.some((x: string[]) => /end[.]mjs$/.test(String(x[1])))).toBe(true)
  expect(fstate(w).skipped || []).not.toContain('a-gdd')
  expect(fstate(w).current).toBe('ready')
})

// F234 task 6 (review fix from F233 task 8): the turn-end correction writes the open question again, last, but never a
// line twice: a {"wait": true} ask is "Type your answer below." itself, and a heading said in the same call as the free
// question, when only the heading was dropped, isn't repeated inside the question again.
test('F234 (F233 task 8): the "write it again" correction never repeats a line — {"wait": true}, and a heading + free question in one call', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "How\'s that?"="Change something". You can now continue.' }))
  const s = sayWorld(on)
  const NL = String.fromCharCode(10)
  // (F236 task 2: the wait is the to-do line naming what it waits for, after an option that says "next, …")
  s.w.files.SCRIPT = `${SCRIPT}${NL}## any.type · say · added${NL}Type your answer below.${NL}${NL}## any.wait · say · added${NL}**Your to-do:** {what}, in your next message.${NL}`
  const { w, prompts } = s
  const count = (text: string, part: string) => text.split(part).length - 1
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any))
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  // 1. wait: nothing written at all
  await $.tool.call({ tool: SAY, wait: true } as any)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  const fix1 = prompts[prompts.length - 1]
  expect(fix1).toMatch(/The script line "any\.wait" was not written word for word/)
  expect(count(fix1, 'tell me what, in your next message.')).toBe(1)
  expect(events(w).filter((j: any) => j.ev === 'nudge').pop()).toMatchObject({ unsaid: ['any.wait'] })
  expect(events(w).filter((j: any) => j.ev === 'nudge').pop().again).toBeUndefined()
  // (the correction's turn writes it; the old any.type words were also at the end of turn t2, which hid this turn)
  await $.turn.complete({ answer: '**Your to-do:** tell me what, in your next message.', durationMs: 1, isAborted: false, turnId: 't1b', reason: 'answer' } as any)
  // 2. a heading and the free question in one call; only the heading was dropped
  await $.prompt.submit({ text: 'the web' } as any)
  // (F245: their words are ruled first; the ruling may ride on the next line's call)
  const r: any = await $.tool.call({ tool: SAY, ruling: 'correction', line: ['define.pitch', 'ideate.idea'] } as any)
  expect(refused(r)).toBe(false)
  await $.turn.complete({ answer: `Your Idea${NL}Tell me about your game in your own words.${NL}${NL}Type your answer below.`, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  const fix2 = prompts[prompts.length - 1]
  expect(fix2).toMatch(/The script line "define\.pitch" was not written word for word/)
  expect(count(fix2, 'The game in a few lines, so anyone gets it in ten seconds.')).toBe(1)
  expect(count(fix2, 'Tell me about your game in your own words.')).toBe(1)
  expect(fix2.endsWith(`Tell me about your game in your own words.${NL}${NL}Type your answer below.`)).toBe(true)
})

// ---- F235 task 1 (finding 12, P1, the Sirius Smugglers live look 2026-11-14): at Define's Concept Lock Muzzy typed his
// answers into the lock box instead of picking; the gate dropped them ("answer was not an option"), never asked again,
// and his later "lock it" in the chat passed by untouched while every tool was refused: Define never locked. ----
function gateWorld(on: any) {
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(NL)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: 'approve', status: 'waiting', finished: ['name'] }))
  return { w, prompts }
}
function boxAnswers(on: any) {
  const asked: any[] = []
  const queue: any[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => {
    asked.push(e)
    const typed = queue.shift()
    if (typed === undefined) return new Promise(() => {})
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: typed } } }
  })
  return { asked, queue }
}

test('F235 task 1: an option typed in the gate\'s box ("approve", "lock it") is that option', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('approve')
  const { w } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  expect(box.asked.length).toBe(1)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"gate.answer","step":"approve","answer":"Approve"/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).toContain('approve')
})

test('F235 task 1: words typed in the gate\'s box are never dropped: they send the creative back with those words, never approve', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('first player is chosen randomly, and the link is not clickable')
  const { w, prompts } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  const s = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(s.finished).not.toContain('approve')
  expect(s.back).toMatchObject({ step: 'name', gate: 'approve', answer: 'first player is chosen randomly, and the link is not clickable', typed: true })
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"gate.pending"/)
  await clock.advance(10)
  // (opened from the start-up timer, the talk step is kicked and starts at that turn's end — F218)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  // the step it went back to starts, told their words are the change: not to ask "what?" again
  const talk = prompts.find(p => /BMUZ step "name"/.test(p)) ?? ''
  expect(talk).toMatch(/typed this instead of picking an option: "first player is chosen randomly, and the link is not clickable"/)
  expect(talk).toMatch(/don't ask what to change/)
  expect(talk).toMatch(/"engine": true/)
})

test('F235 task 1: a bare "yes" typed in the gate\'s box is no decision: the gate asks its box again after one short reply', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('yes')
  const { w, prompts } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  const s = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(s.current).toBe('approve')
  expect(s.finished).not.toContain('approve')
  expect(s.back ?? null).toBe(null)
  expect(prompts[prompts.length - 1]).toMatch(/typed "yes"/)
  box.queue.push('Approve')
  await $.turn.complete({ answer: 'Pick one in the box.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await clock.advance(10)
  expect(box.asked.length).toBe(2)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).toContain('approve')
})

test('F235 task 1: with the box closed, "lock it" typed in the chat answers the gate (the live bug: it passed by untouched)', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('')
  const { w } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"gate.pending"/)
  const r: any = await $.prompt.submit({ text: 'Approve' } as any)
  expect(String(r.text)).toMatch(/gate answered/)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"gate.answer","step":"approve","answer":"Approve"/)
})

test('F235 task 1: with the box closed, a bare "ok" typed in the chat brings the box back', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('')
  const { w } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  const ok: any = await $.prompt.submit({ text: 'ok' } as any)
  expect(String(ok.text)).toMatch(/the box again/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe('approve')
  box.queue.push('Approve')
  await $.turn.complete({ answer: 'Pick one in the box.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await clock.advance(10)
  expect(box.asked.length).toBe(2)
})

test('F235 task 1: words typed in the chat at an open gate (box closed) go back with them', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('')
  const { w } = gateWorld(on)
  await start($, true)
  await clock.advance(2000)
  const r: any = await $.prompt.submit({ text: 'call it Moon Goat Deluxe' } as any)
  expect(String(r.text)).toMatch(/BMUZ engine/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).back).toMatchObject({ step: 'name', answer: 'call it Moon Goat Deluxe', typed: true })
})

test('F235 task 1 (finding 13): BMUZ\'s own bug ("engine": true) goes on BMUZ\'s list, never the game\'s: its own line, and never a fix run, even when it blocks', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = bugWorld(on, { current: 'name', status: 'working' })
  w.files.SCRIPT = w.files.SCRIPT + NL + "## bug.engine · say · added" + NL + "That one's on BMUZ: it couldn't {failed}. It's logged as {bug} on BMUZ's own bug list and gets fixed there, so we carry on." + NL
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't-go')
  const r: any = await $.tool.call({ ...REPORT, title: 'Lock gate ignores lock it', level: 'P1', now: 'blocks', engine: true, failed: 'take a "lock it" answer' } as any)
  expect(refused(r)).toBe(false)
  const out = JSON.parse(String(r.result))
  expect(out.say).toBe(`That one's on BMUZ: it couldn't take a "lock it" answer. It's logged as ${B004} on BMUZ's own bug list and gets fixed there, so we carry on.`) // (F241 task 12, L7)
  const add = w.runs.find(a => /bugs[.]mjs$/.test(a[1]) && a[2] === 'add')
  expect(JSON.parse(String(add?.[3])).engine).toBe(true)
  expect(events(w).find((j: any) => j.ev === 'bug')).toMatchObject({ now: false, engine: true })
  await $.turn.complete({ answer: out.say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(w.runs.some(a => /bugs[.]mjs$/.test(a[1]) && a[2] === 'next')).toBe(false) // no fix run started
  expect(prompts.join(NL)).not.toMatch(/Fixing B004/)
})

test('F235 task 3: the say tool refuses a semicolon run (a list goes as bullets) and a question with no example from the game', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + NL + '## define.first · free' + NL + 'What would you play first? For example: {example}.' + NL + NL + '## define.list · say' + NL + 'Here it is:' + NL + '{slice}' + NL
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'define.first', 'define.list']
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const run: any = await $.tool.call({ tool: SAY, line: 'define.list', slots: { slice: 'the rondel; all 3 actions; boosters' } } as any)
  expect(refused(run)).toBe(true)
  expect(why(run)).toMatch(/\{slice\} is a list written with semicolons/)
  const list: any = await $.tool.call({ tool: SAY, line: 'define.list', slots: { slice: ['the rondel', 'all 3 actions'] } } as any)
  expect(refused(list)).toBe(false)
  expect(said(list).say).toBe('Here it is:' + NL + '· the rondel' + NL + '· all 3 actions')
  const bare: any = await $.tool.call({ tool: SAY, line: 'define.first' } as any)
  expect(refused(bare)).toBe(true)
  expect(why(bare)).toMatch(/carries an example from this game/)
  const ok: any = await $.tool.call({ tool: SAY, line: 'define.first', slots: { example: 'you against one computer smuggler' } } as any)
  expect(refused(ok)).toBe(false)
})

test('F235 task 4: a line pointing at the project page opens the page first (once per step try) and fills its {link}, saying so', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + NL + '## define.chart · free' + NL + "It's on your project page too: {link}. Anything in the wrong box?" + NL
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'define.chart']
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const before = s.w.runs.length
  const r: any = await $.tool.call({ tool: SAY, line: 'define.chart' } as any)
  expect(refused(r)).toBe(false)
  const opens = s.w.runs.slice(before).filter(a => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'page' && a[3] === '--open')
  expect(opens.length).toBe(1)
  expect(said(r).say).toMatch(/^It's on your project page too: file:\/\/\/.*proj\/\.planning\/project-page\.html\. Anything in the wrong box\?/)
  expect(events(s.w).find((j: any) => j.ev === 'page.open')).toMatchObject({ step: 'ask' })
  // said again in the same try: not opened twice
  await $.tool.call({ tool: SAY, line: 'define.chart' } as any)
  expect(s.w.runs.slice(before).filter(a => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'page').length).toBe(1)
})

// F235 task 5 (the stall, Sirius Smugglers rerun 2, 2026-11-13): Ideate's folder read ran past its time; Claude Code's
// $.process.run threw "aborted: still running after 60000ms", the throw left the step "working", and nothing moved until
// the 20-minute watchdog. A script that runs out of time is a failed try at once: retried, and after its tries, BLOCKED.
test('F235 task 5: a script that runs out of time fails at once and retries (no 20-minute wait), then BLOCKS', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: null, status: 'idle', finished: ['name', 'approve'] }), (argv: string[]) => {
    if (argv[1] === 'x.mjs') throw new Error('bmuz: $.process.run(node) aborted: still running after 60000ms')
    return { exitCode: 0, stdout: '{}' }
  })
  await start($, false)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  const j = w.files['/proj/.bmuz/journal.jsonl']
  expect((j.match(/"ev":"script.ran","step":"plan"/g) || []).length).toBe(3)
  // (the fake process.run's throw reaches the mod as "no implementation…"; the real words are E.scriptRunFailure's test)
  expect(j).toMatch(/"ev":"retry","step":"plan","attempt":2,"why":"the script (ran out of time|couldn't run)/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).status).toBe('blocked')
})

test('F235 task 5 (finding 3): a heading-only opening is shown by the engine in its own message; Claude never has to write it, and isn\'t handed it again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on, ['define.pitch'])
  await start($, true)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await turn($, 't-go')
  const msg = s.prompts.find(p => /BMUZ step "ask"/.test(p)) ?? ''
  expect(msg).toMatch(/The game in a few lines, so anyone gets it in ten seconds\.[\s\S]*BMUZ step "ask"/)
  expect(msg).toMatch(/already showed the creative this step's opening \(define\.pitch\)/)
  const st = JSON.parse(s.w.files['/proj/.bmuz/state.json'])
  expect(st.opened).toBe('ask')
  expect(st.said.lines).toContain('define.pitch')
  expect(events(s.w).find((j: any) => j.ev === 'line' && j.line === 'define.pitch')).toMatchObject({ shown: true })
  const again: any = await $.tool.call({ tool: SAY, line: 'define.pitch' } as any)
  expect(why(again)).toMatch(/already shown to the creative/)
  // the next line is fine at once (no "says it first" refusal), and nothing is nudged at the turn's end
  const next: any = await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any)
  expect(refused(next)).toBe(false)
})

test('F235 task 5 (finding 2): every message the creative types during a talk step is journaled as their words, question open or not', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = sayWorld(on)
  await start($, true)
  await $.prompt.submit({ text: 'you pick their card to take, and they pick a random one from you.' } as any)
  await $.prompt.submit({ text: 'bmuz doctor' } as any)
  const ans = events(w).filter((j: any) => j.ev === 'answer')
  expect(ans.map((j: any) => j.text)).toEqual(['you pick their card to take, and they pick a random one from you.'])
  expect(ans[0]).toMatchObject({ step: 'ask', via: 'chat' })
})

test('F235 task 5 (finding 1): a cut said in passing is written through gdd.mjs at once, its line comes back word for word, and the step stays where it was', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, base({ current: 'name', status: 'working' }), (argv: string[]) => (/gdd[.]mjs$/.test(String(argv[1])) && argv[2] === 'decision' ? { exitCode: 0, stdout: JSON.stringify({ ok: true, added: { Cut: ['the saboteur mode'] } }) } : { exitCode: 0, stdout: '{}' }))
  w.files.SCRIPT = SCRIPT + NL + '## any.noted · say · added' + NL + 'Noted in your design document: {decision}.' + NL
  await start($, true)
  const before = JSON.parse(w.files['/proj/.bmuz/state.json'])
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decision', decision: 'The secret saboteur mode is cut.', said: "i'm abandoning it", cut: true, rule: 'Undercover Agent: one player secretly works for the Space Force.' } as any)
  expect(refused(r)).toBe(false)
  expect(JSON.parse(String(r.result)).say).toBe('Noted in your design document: The secret saboteur mode is cut.')
  const call = w.runs.find(a => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'decision')
  expect(JSON.parse(String(call?.[3]))).toMatchObject({ cut: true, rule: 'Undercover Agent: one player secretly works for the Space Force.', said: "i'm abandoning it", step: 'name' })
  const after = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(after.current).toBe(before.current)
  expect(after.status).toBe(before.status)
  expect(events(w).find((j: any) => j.ev === 'decision')).toMatchObject({ decision: 'The secret saboteur mode is cut.', cut: true })
})

test('F235 task 10: a half-typed message ending with a slash command ("I think whenever you /exit") is not the answer: the question stays open, nothing journaled as theirs', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = sayWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.prompt.submit({ text: 'I think whenever you /exit' } as any)
  expect(events(w).filter((j: any) => j.ev === 'answer')).toHaveLength(0)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ step: 'ask', line: 'ideate.idea' })
  expect(events(w).find((j: any) => j.ev === 'typed.command')).toMatchObject({ command: '/exit', text: 'I think whenever you /exit' })
  expect(prompts[prompts.length - 1]).toMatch(/not an answer/)
  // the real answer after it still is
  await $.prompt.submit({ text: 'A card game about gardens.' } as any)
  await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(events(w).find((j: any) => j.ev === 'answer')).toMatchObject({ line: 'ideate.idea', via: 'typed', text: 'A card game about gardens.' })
})

// ---- F235 task 8: every question is a question box ----
const BOX_SCRIPT = [
  '# Test script', '',
  '## ideate.material · box · added', '? **Your Material**', ASK, 'header: Material', '- Never mind — no links to share, carry on', "- In this folder — read what I put in this project's folder", '',
  '## ideate.idea · box · added', '? **Your Idea**', 'Tell me about your game in your own words.', 'header: Your idea', '- Not sure yet — help me find a spark first', "- It's in my notes — read what I share next instead", '',
  '## define.pitch · say', '**The Pitch**', 'The game in a few lines, so anyone gets it in ten seconds.', '',
  '## define.pitch.how · box', '? Want to see my take first?', 'header: The pitch', '- Show me your take — from the game so far', "- I'll write my own — next, in your own words", '',
  '## define.long · say', 'x '.repeat(200).trim(), '',
  '## any.chat · say · added', 'Go ahead: type or paste your answer as your next message.', '',
].join(String.fromCharCode(10))
function boxWorld(on: any) {
  const s = sayWorld(on)
  s.w.files.SCRIPT = BOX_SCRIPT
  return s
}
const CLARIFY = 'The user wants to clarify these questions.\n    This means they may have additional information, context or questions for you.\n    Take their response into account and then reformulate the questions if appropriate.\n    Start by asking them what they would like to clarify.\n\n    Questions asked:\n- "Your Material"\n  (No answer provided)'
const boxOf = (r: any) => JSON.parse(String(r.result)).box

test('F235 task 8: a question box\'s answer is journaled with its line; the ask for links, now a box, tells Claude its typed words are their material', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Your Material…"="https://github.com/a/b". Read the answers carefully.' }))
  const { w } = boxWorld(on)
  await start($, true)
  const said: any = await $.tool.call({ tool: SAY, line: 'ideate.material' } as any)
  const box = boxOf(said)
  expect(box.question).toBe(`**Your Material**${String.fromCharCode(10)}${ASK}`)
  expect(box.header).toBe('Material')
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect(refused(r)).toBe(false)
  // (F245: typed in the box, it is held for Claude's ruling; ruled an answer, it is stored with its line)
  expect((r.context || []).join(' ')).toMatch(/"ruling"[\s\S]*the ask for links/)
  const ok: any = await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(events(w).find((j: any) => j.ev === 'answer')).toMatchObject({ step: 'ask', lines: ['ideate.material'], via: 'box', ruling: 'answer' })
  expect(JSON.parse(String(ok.result)).then).toMatch(/this message answers your ask for links/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask ?? null).toBeNull()
})

test('F235 task 8: "Chat about this" opens the box\'s line as a free question: Claude writes the script\'s one line, and the next chat message is the answer to that line', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: CLARIFY, isError: true }))
  const { w, prompts } = boxWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'ideate.material' } as any))
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ step: 'ask', line: 'ideate.material' })
  expect(events(w).find((j: any) => j.ev === 'ask.open')).toMatchObject({ line: 'ideate.material', via: 'chat' })
  expect((r.context || []).join(' ')).toMatch(/picked "Chat about this".*write exactly this line as your whole reply — Go ahead: type or paste your answer as your next message\./)
  expect(w.files['/proj/.bmuz/journal.jsonl']).not.toMatch(/"ev":"ask.refused"/)
  // their next message is the answer to that line, journaled as typed; Claude is told it's their links
  const links = 'https://drive.google.com/drive/folders/abc1234567 and my notes'
  await $.prompt.submit({ text: links } as any)
  // (F245: held for the ruling, then stored as that line's answer)
  expect(prompts[prompts.length - 1]).toMatch(/"ruling"[\s\S]*the ask for links/)
  const ok: any = await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(events(w).find((j: any) => j.ev === 'answer' && j.via === 'typed')).toMatchObject({ line: 'ideate.material', text: links })
  expect(said(ok).then).toMatch(/this message answers your ask for links/)
})

test('F235 task 8: the script\'s own box with "I\'ll write my own — next, in your own words" is asked as written (only Claude\'s own boxes are read for a fake option)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Want to see my take first?"="I\'ll write my own".' }))
  const { w } = boxWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'define.pitch.how' } as any))
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect(refused(r)).toBe(false)
  // Claude's own box with the same option is still refused
  const own: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Your pitch?', options: [{ label: 'Show me yours' }, { label: "I'll write my own" }] }] } as any)
  expect(refused(own)).toBe(true)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"lines":\["define.pitch.how"\]/)
})

test('F235 task 8: "Never mind" picked in the ask for links (its question holds quotes) is no material', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: `User has answered your questions: "${e.questions[0].question}"="Never mind". Read the answers carefully.` }))
  boxWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'ideate.material' } as any))
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect((r.context || []).join(' ')).toMatch(/said "never mind" to sharing links/)
})

test('F235 task 8: a box pointing at the project page (define.scope.chart.here is a box now) gets its {link} filled too', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + NL + '## define.chart · box · added' + NL + "? It's on your project page too: {link}. Anything in the wrong box?" + NL + 'header: The chart' + NL + '- All right — every idea is in the right box' + NL + '- Move some — next, tell me which' + NL
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'define.chart']
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'define.chart' } as any)
  expect(refused(r)).toBe(false)
  expect(boxOf(r).question).toMatch(/^It's on your project page too: file:\/\/\/.*proj\/\.planning\/project-page\.html\. Anything in the wrong box\?/)
})

test('F235 review fix: "Chat about this" on two boxes asked together keeps the other box pending (only the last opens as a free question; none is lost)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: CLARIFY, isError: true }))
  const { w } = boxWorld(on)
  await start($, true)
  const said: any = await $.tool.call({ tool: SAY, line: ['ideate.material', 'ideate.idea'] } as any)
  const boxes = JSON.parse(String(said.result)).boxes || [JSON.parse(String(said.result)).box]
  expect(boxes.length).toBe(2)
  await $.tool.call({ tool: 'AskUserQuestion', questions: boxes.map((b: any) => ({ question: b.question, header: b.header, multiSelect: false, options: b.options })) } as any)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.ask).toMatchObject({ line: 'ideate.idea' })
  expect((st.boxes || []).map((b: any) => b.id)).toEqual(['ideate.material'])
})

test('F235 review fix: two owed "Ask again?" lines: one is the box, the other is said in words, so neither research is dropped', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = researchWorld(on)
  w.files['/proj/.bmuz/research.json'] = JSON.stringify({ now: null, notes: [], sayNext: [{ line: 'research.lost', slots: { question: 'Which seeds grow fastest?', why: 'when the window closed' } }, { line: 'research.lost', slots: { question: RQ, why: 'when the window closed' } }] })
  await start($, true)
  await $.prompt.submit({ text: 'hello again' } as any)
  const all = prompts.join('\n')
  expect(all).toMatch(/Which seeds grow fastest\?/)
  expect(all).toMatch(new RegExp(RQ.replace(/[?.()]/g, '\$&')))
})

// ---- F236: BMUZ hands back with a card (Muzzy 2026-11-15, Sirius Smugglers Design: "it asks me to do something, but it
// doesn't show me what I'm supposed to do (or answer)"). The card's words are the box line's own (done / try / todo);
// the engine renders it and hands it out with the box, to be written right before it in the same message. ----
const CARD_BOX = [
  '## design.sketch.played · box · added',
  'done: **{name}** is ready. It answers: {question}',
  'try: {file}',
  'todo: Try moving: {knobs}.',
  '? Played {sketch}?',
  'header: Played it?',
  '- Here are my values — next, paste them from "Copy values for Claude"',
  '- I played it — no values to keep',
  '',
].join(String.fromCharCode(10))
function cardWorld(on: any) {
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + String.fromCharCode(10) + CARD_BOX
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.played']
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files['/proj/.planning/research/sketches/S02-action-picker.html'] = '<html></html>'
  return s
}
const SKETCH_SLOTS = { name: 'S02 Action picker', question: 'Is picking quick?', file: '.planning/research/sketches/S02-action-picker.html', knobs: 'Button size and Picker position', sketch: 'S02' }

test('F236 task 1: a box with a card comes back with the card to write first; the file it names is opened once, and the card is checked word for word', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = cardWorld(on)
  await start($, true)
  const before = w.runs.length
  const r: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SKETCH_SLOTS } as any)
  expect(refused(r)).toBe(false)
  const out = said(r)
  expect(out.say).toMatch(/^\*\*Done:\*\* \*\*S02 Action picker\*\* is ready\. It answers: Is picking quick\?\n\*\*Try it:\*\* file:\/\/\/.*proj\/\.planning\/research\/sketches\/S02-action-picker\.html\n\*\*Your to-do:\*\* Try moving: Button size and Picker position\.$/)
  // (the fake run answered "{}", not "opened": the card never claims a page is open when it isn't)
  expect(out.say).not.toMatch(/open in your browser now/)
  expect(out.box.question).toBe('Played S02?')
  expect(out.first).toMatch(/Write exactly the "say" text first/)
  const opens = w.runs.slice(before).filter(a => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'open')
  expect(opens).toEqual([['node', expect.stringMatching(/gdd[.]mjs$/), 'open', '.planning/research/sketches/S02-action-picker.html']])
  expect(events(w).find((j: any) => j.ev === 'page.open')).toMatchObject({ step: 'ask', file: '.planning/research/sketches/S02-action-picker.html' })
  expect(events(w).find((j: any) => j.ev === 'line' && j.kind === 'card')).toMatchObject({ line: 'design.sketch.played#card', text: out.say })
  // the card left out of what Claude wrote: nudged like any script line
  await $.turn.complete({ answer: 'Played S02?', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ missing: ['design.sketch.played#card'] })
  expect(nudges(prompts)).toBe(1)
})

test('F236 task 1: the card plus one short line before its box is not "covered text"; the same words without the card\'s box are', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let rows: any[] = []
  on('session.messages', () => ({ value: rows }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "Played S02?"="I played it"' }))
  cardWorld(on)
  await start($, true)
  const out = said(await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: { ...SKETCH_SLOTS, question: 'Does picking 2 of 3 actions, with last turn\'s second one locked, feel quick and clear on a screen when you play five turns in a row?' } } as any))
  rows = [
    { role: 'user', text: 'BMUZ step "ask"', toolUses: [] },
    { role: 'assistant', text: `Noted in your design document: you recover your Evidence on its Planet.\n\n${out.say}`, toolUses: [{ tool_use_id: 'tu1', tool: 'AskUserQuestion', input: {} }] },
  ]
  expect(out.say.length).toBeGreaterThan(300)
  const r: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: out.box.question, header: out.box.header, multiSelect: false, options: out.box.options }] } as any)
  expect(refused(r)).toBe(false)
})

test('F236 task 1: a {file} that is not a file of this project is refused (never opened)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = cardWorld(on)
  await start($, true)
  for (const file of ['../elsewhere.html', 'C:/Windows/x.html', '.planning/research/sketches/S09-missing.html']) {
    const r: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: { ...SKETCH_SLOTS, file } } as any)
    expect(refused(r)).toBe(true)
    expect(why(r)).toMatch(/\{file\} must be a file in this project/)
  }
  expect(w.runs.filter(a => a[2] === 'open').length).toBe(0)
})

// F236 task 2: no bare wait (sirius-live4 00:55: "Yes, keep what it showed — paste your values if you have them" picked,
// then only "Type your answer below." — Muzzy: "my answer to what?")
test('F236 task 2: an option with no "next, …" (the live S01 pick) leads to no wait; "next, …" picked, the wait names it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const answers: string[] = ['Yes, keep what it showed', 'Partly, try another way']
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: `User has answered your questions: "${e.questions[0].question}"="${answers.shift()}". You can now continue.` }))
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + NL + '## any.wait · say · added' + NL + '**Your to-do:** {what}, in your next message.' + NL + NL +
    '## design.sketch.answered · box' + NL + '? Did {sketch} answer the question?' + NL + 'header: Answered?' + NL + '- Yes, keep what it showed — paste your values if you have them' + NL + '- Partly, try another way — next, tell me what to change' + NL
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.answered']
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const ask = async () => {
    const box = boxOf(await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S01' } } as any))
    await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  }
  await ask()
  const bare: any = await $.tool.call({ tool: SAY, wait: true } as any)
  expect(refused(bare)).toBe(true)
  expect(events(s.w).filter((j: any) => j.ev === 'line' && /any\.(type|wait)/.test(j.line))).toEqual([])
  await ask()
  const r: any = await $.tool.call({ tool: SAY, wait: true } as any)
  expect(said(r).say).toBe('**Your to-do:** tell me what to change, in your next message.')
  expect(events(s.w).find((j: any) => j.ev === 'ask.open' && j.line === 'wait')).toMatchObject({ what: 'tell me what to change' })
})

test('F236 task 2: a gate\'s "Not yet — next, tell me what" is what the step it sends them back to waits for', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const box = boxAnswers(on)
  box.queue.push('Change the name')
  const { w } = gateWorld(on)
  const p = JSON.parse(w.files.PIPELINE)
  p.steps[1] = { ...p.steps[1], line: 'hello.approve', options: undefined, question: undefined }
  w.files.PIPELINE = JSON.stringify(p)
  w.files.SCRIPT = ['# Test', '', '## hello.approve · box', '? Approve {name}?', 'header: Approve', '- Change the name — next, tell me the new name', '- Approve', ''].join(NL)
  await start($, true)
  await clock.advance(2000)
  expect(w.files['/proj/.bmuz/journal.jsonl']).toMatch(/"ev":"gate.answer","step":"approve","answer":"Change the name"/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).waitFor).toEqual({ step: 'name', what: 'tell me the new name' })
})

// F236 task 3 (sirius-live4 01:02: "Did S02 answer the question?" came before Muzzy had played it): "Did it answer?" only
// after "Played it?" was answered, sketch by sketch ("follows" on the step)
test('F236 task 3: a line that "follows" a box is refused until that box was answered — each time round', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: `User has answered your questions: "${e.questions[0].question}"="${e.questions[0].options[1].label}". You can now continue.` }))
  const s = cardWorld(on)
  s.w.files.SCRIPT += NL + '## design.sketch.answered · box' + NL + '? Did {sketch} answer the question?' + NL + 'header: Answered?' + NL + '- Yes, keep what it showed — it goes into the design' + NL + '- No, rethink it — it goes back to Open Questions' + NL
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.answered']
  p.steps[0].follows = { 'design.sketch.answered': 'design.sketch.played' }
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, true)
  const ask = async (line: string, slots: any) => {
    const r: any = await $.tool.call({ tool: SAY, line, slots } as any)
    if (refused(r)) return r
    const box = boxOf(r)
    await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
    return r
  }
  const early: any = await ask('design.sketch.answered', { sketch: 'S01' })
  expect(refused(early)).toBe(true)
  expect(why(early)).toMatch(/"design\.sketch\.answered" comes only after "design\.sketch\.played" is answered/)
  expect(refused(await ask('design.sketch.played', SKETCH_SLOTS))).toBe(false)
  expect(refused(await ask('design.sketch.answered', { sketch: 'S02' }))).toBe(false)
  // the next sketch: played again first
  expect(refused(await ask('design.sketch.answered', { sketch: 'S03' }))).toBe(true)
})

// F236 task 3 (headless design-sketches 02:06, an auto run: "Played S02?" was handed out before "Did S01 answer?", and
// the guard let "Did S01…" through because the box before it was a "Played it?"): the line and the box it follows agree
// on the slots they share — "Did S01 answer?" follows "Played S01?", never "Played S02?"
test('F236 task 3: "follows" pairs by the slots both lines share — sketch by sketch, in an auto run too', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = cardWorld(on)
  s.w.files.SCRIPT += NL + '## design.sketch.answered · box' + NL + '? Did {sketch} answer the question?' + NL + 'header: Answered?' + NL + '- Yes, keep what it showed — it goes into the design' + NL + '- No, rethink it — it goes back to Open Questions' + NL
  s.w.files['/proj/.planning/research/sketches/S01.html'] = '<html></html>'
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.answered']
  p.steps[0].follows = { 'design.sketch.answered': 'design.sketch.played' }
  s.w.files.PIPELINE = JSON.stringify(p)
  await start($, false) // an auto run: a box handed out counts as answered
  const say = (line: string, slots: any) => $.tool.call({ tool: SAY, line, slots } as any)
  expect(refused(await say('design.sketch.played', { ...SKETCH_SLOTS, sketch: 'S01', file: '.planning/research/sketches/S01.html' }))).toBe(false)
  expect(refused(await say('design.sketch.played', SKETCH_SLOTS))).toBe(false) // S02 handed out too early
  const wrong: any = await say('design.sketch.answered', { sketch: 'S01' })
  expect(refused(wrong)).toBe(true)
  expect(why(wrong)).toMatch(/comes only after "design\.sketch\.played" is answered/)
  expect(refused(await say('design.sketch.answered', { sketch: 'S02' }))).toBe(false)
})

// ---- F241: Send to Claude (B007) and the engine's own words on the say row (B008) ----
const SEND_SCRIPT = [
  '## design.sketch.played · say · added', 'done: **{name}** is ready. It answers: {question}', 'try: {file}', 'todo: Try moving: {knobs}. When it feels right, press ➤ Send to Claude. Want to tell me something first? Just type it here any time.', '',
  '## design.sketch.noted · say · added', 'Noted: {note}. Still waiting for ➤ Send to Claude.', '',
  '## design.sketch.got · say · added', 'Got your {sketch} values: {values}', '',
  '## design.sketch.answered · box · added', '? Did {sketch} answer its question?', 'header: Answered?', '- Yes, keep these values', "- Partly — next, tell me what's off", "- No, it didn't answer it", '- Something to add — next, type it', '',
].join(String.fromCharCode(10))
function sendWorld(on: any) {
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + String.fromCharCode(10) + SEND_SCRIPT
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.played', 'design.sketch.noted', 'design.sketch.got', 'design.sketch.answered']
  p.steps[0].sends = { wait: 'design.sketch.played', noted: 'design.sketch.noted', got: 'design.sketch.got', answer: 'design.sketch.answered' }
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files['/proj/.planning/research/sketches/S02-action-picker.html'] = '<html></html>'
  // the listener: started with $.process.spawn; what it prints is fed by the test (press)
  const spawned: string[][] = []
  const feed: string[] = []
  const live = { ended: false, wake: null as null | (() => void) }
  on('process.spawn', async function* (_: any, e: any) {
    spawned.push([...e.argv])
    yield { stream: 'stdout', text: 'LISTEN {"port":51234,"token":"own"}' + String.fromCharCode(10) }
    while (!live.ended) {
      if (!feed.length) await new Promise<void>(r => { live.wake = r })
      while (feed.length) yield { stream: 'stdout', text: feed.shift()! }
    }
    return { value: { code: 0, signal: null } }
  })
  const settle = () => new Promise(r => setTimeout(r, 30))
  const press = async (line: string) => { feed.push(line + String.fromCharCode(10)); live.wake?.(); await settle() }
  const fetched: string[] = []
  const bodies: string[] = []
  on('http.fetch', (_: any, e: any) => {
    fetched.push(String(e.url))
    bodies.push(`${e.url} ${JSON.stringify(e)}`)
    // (the listener this world spawned is the one on 51234; a /quit to it ends it)
    if (String(e.url) === 'http://127.0.0.1:51234/quit') { live.ended = true; live.wake?.() }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  })
  // (an older listener's record, from before this session)
  s.w.files['/proj/.bmuz/send.json'] = JSON.stringify({ port: 40001, token: 'old' })
  return { ...s, spawned, press, fetched, bodies, settle }
}
const SEND_SLOTS = { name: 'S02 Action picker', question: 'Is picking quick?', file: '.planning/research/sketches/S02-action-picker.html', knobs: 'Button size and Picker position', sketch: 'S02' }

test('F241: the sketch card hands back with no box; BMUZ listens while it waits, and a press wakes the chat with the values', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS, tool_use_id: 'toolu_card' } as any)
  expect(refused(r)).toBe(false)
  const out = said(r)
  expect(out.box).toBeUndefined()
  expect(out.say).toMatch(/\*\*Your to-do:\*\* Try moving: Button size and Picker position\. When it feels right, press ➤ Send to Claude\. Want to tell me something first\? Just type it here any time\.$/)
  expect(out.then).toMatch(/whole reply .*end your turn.*➤ Send to Claude/)
  await s.settle()
  // the page gets the Send button if it was made before F241, the listener starts, and it knows which sketch waits
  expect(s.w.runs.some(a => /design[.]mjs$/.test(String(a[1])) && a[2] === 'send-kit' && a[3] === '.planning/research/sketches/S02-action-picker.html')).toBe(true)
  expect(s.spawned).toEqual([['node', expect.stringMatching(/sketch-listen[.]mjs$/), '/proj']])
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({ sketch: 'S02' })
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toMatchObject({ step: 'ask', sketch: 'S02', notes: [] })
  expect(events(s.w).find((j: any) => j.ev === 'send.listen')).toMatchObject({ port: 51234 })
  // the turn ends on the card: no nudge, no "carry on" (it waits for the press)
  await $.turn.complete({ answer: out.say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  const before = s.prompts.length
  expect(events(s.w).some((j: any) => j.ev === 'sketch.waiting')).toBe(true)
  // "Did it answer?" before the values is refused (an engine turn)
  const early: any = await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any)
  expect(refused(early)).toBe(true)
  expect(why(early)).toMatch(/S02 waits for ➤ Send to Claude/)
  // the press
  await s.press('SENT {"sketch":"S02","values":{"now":{"Button size":81,"Locked look":2},"presets":[]}}')
  expect(s.prompts.length).toBe(before + 1)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/they pressed ➤ Send to Claude on S02.*"line": "design\.sketch\.got", "slots": \{"sketch": "S02", "values": "Button size 81 · Locked look 2"\}/)
  expect(events(s.w).find((j: any) => j.ev === 'sketch.sent')).toMatchObject({ step: 'ask', sketch: 'S02', via: 'send', values: { now: { 'Button size': 81, 'Locked look': 2 }, presets: [] } })
  expect(s.w.runs.some(a => a[2] === 'sketch-keep' && a[3] === 'S02' && a[4] === 'values')).toBe(true)
  const got: any = await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02', values: 'Button size 81 · Locked look 2' } } as any)
  expect(said(got).say).toBe('Got your S02 values: Button size 81 · Locked look 2')
  const box: any = await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any)
  expect(refused(box)).toBe(false)
  expect(boxOf(box).question).toBe('Did S02 answer its question?')
  // the wait is over: a late press is turned away by the listener (send-wait.json says nothing waits)
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({})
  // the step ends: the listener is stopped (asked to quit, so it takes its send.js with it)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  await turn($, 't2')
  await s.settle()
  expect(s.fetched).toContain('http://127.0.0.1:51234/quit')
  expect(events(s.w).some((j: any) => j.ev === 'send.stop')).toBe(true)
})

test('F241: what the creative types while a sketch waits is a note (kept with the sketch, answered in one line); a paste of the copied values counts as the values', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await $.turn.complete({ answer: said(r).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await $.prompt.submit({ text: 'the X looks too thin' } as any)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/S02 is waiting for ➤ Send to Claude, and the creative typed this meanwhile.*"line": "design\.sketch\.noted"/)
  expect(events(s.w).find((j: any) => j.ev === 'sketch.note')).toMatchObject({ sketch: 'S02', note: 'the X looks too thin' })
  expect(s.w.runs.some(a => a[2] === 'sketch-keep' && a[3] === 'S02' && a[4] === 'note' && a[5] === 'the X looks too thin')).toBe(true)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait.notes).toEqual(['the X looks too thin'])
  const noted: any = await $.tool.call({ tool: SAY, line: 'design.sketch.noted', slots: { note: 'the X looks too thin' } } as any)
  expect(said(noted).say).toBe('Noted: the X looks too thin. Still waiting for ➤ Send to Claude.')
  await $.turn.complete({ answer: said(noted).say, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as any)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toMatchObject({ sketch: 'S02' })
  // the copied values, pasted
  const copied = 'S02: Action picker' + String.fromCharCode(10) + JSON.stringify({ now: { 'Button size': 60 }, presets: [] }, null, 1)
  await $.prompt.submit({ text: copied } as any)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/this message is S02's values, pasted from "Copy values for Claude".*"values": "Button size 60"/)
  expect(events(s.w).find((j: any) => j.ev === 'sketch.sent')).toMatchObject({ sketch: 'S02', via: 'paste' })
})

test('F241 (B008): script words Claude Code summarised are shown by the engine on the say row, word for word, and the box is not refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  // what Claude Code stored for the turn: no text block (the words became a "· summary" thinking row)
  on('session.messages', () => ({ value: [{ role: 'user', text: 'go' }] }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "How\'s that?"="Keep it"' }))
  const s = sayWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: ['define.pitch', 'define.pitch.how'], tool_use_id: 'toolu_say' } as any)
  expect(refused(r)).toBe(false)
  const box = boxOf(r)
  // (review 2a) Claude Code drew a "· summary" row this turn: that is what summarised the words
  const sum = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', component: 'AssistantMessage', props: { text: 'The pitch is ready for you.', isFirstOfReply: true, isSummary: true } } as any)
  await sum.unmount()
  const asked: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect(refused(asked)).toBe(false)
  const words = said(r).say
  // (review 2b) handed to the row now; "shown" only once the row really drew them
  expect(events(s.w).find((j: any) => j.ev === 'show.pending')).toMatchObject({ step: 'ask', lines: ['define.pitch'], row: 'toolu_say' })
  expect(events(s.w).some((j: any) => j.ev === 'shown')).toBe(false)
  // the say row draws the words as a reply would (Markdown), never a summary
  const ui = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', component: 'ToolUse', props: { tool_use_id: 'toolu_say', tool: SAY, input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: r.result } } as any)
  expect((await ui.findAll({ type: 'Markdown' })).map((m: any) => m.props.text)).toEqual([words])
  await ui.unmount()
  await new Promise(res => setTimeout(res, 30))
  expect(events(s.w).find((j: any) => j.ev === 'shown')).toMatchObject({ step: 'ask', by: 'engine', lines: ['define.pitch'], row: 'toolu_say' })
  // another say row stays the dim label
  const other = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', component: 'ToolUse', props: { tool_use_id: 'toolu_x', tool: SAY, input: {}, isRunning: false, isErrored: false, isInterrupted: false, output: r.result } } as any)
  expect((await other.findAll({ type: 'Text' })).map((t: any) => t.text)).toEqual(['BMUZ · script line'])
  await other.unmount()
  // the turn's end counts them as shown: no nudge asking for them again
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(s.w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ missing: [] })
  expect(s.prompts.filter(p => /not written word for word/.test(p))).toEqual([])
  expect(events(s.w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ shown: ['define.pitch'] })
})

// F241 (headless design-sketches 2026-12-05: Haiku skipped "Got your S02 values", wrote its own values for S01, and S02's
// card replaced S01's in the turn's word check, so S01's card never reached the screen): the engine owns those words.
test('F241: "Got your values" carries the engine\'s own words for the values, comes before "Did it answer?", and each sketch\'s card is checked on its own', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  s.w.files['/proj/.planning/research/sketches/S03-x.html'] = '<html></html>'
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Button size":81},"presets":[]}}')
  // "Did it answer?" before "Got your values" is refused
  const early: any = await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any)
  expect(refused(early)).toBe(true)
  expect(why(early)).toMatch(/"design\.sketch\.got" first/)
  // the values are the engine's words, whatever Claude put in the slot
  const got: any = await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02', values: 'speed: 3, size: 2' } } as any)
  expect(said(got).say).toBe('Got your S02 values: Button size 81')
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any))).toBe(false)
  // the next sketch's card in the same turn doesn't stand in for this one's
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: { ...SEND_SLOTS, name: 'S03 X', file: '.planning/research/sketches/S03-x.html', sketch: 'S03' } } as any)
  await $.turn.complete({ answer: 'Got your S02 values: Button size 81', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  const last = events(s.w).filter((j: any) => j.ev === 'said').pop()
  expect(last.missing).toEqual(expect.arrayContaining(['design.sketch.played#S02', 'design.sketch.played#S03']))
})

// ---- F241 review fixes (2026-12-05) ----
test('F241 review 2a: with no "· summary" row this turn, unwritten words still refuse the box, as before', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('session.messages', () => ({ value: [{ role: 'user', text: 'go' }] }))
  const s = sayWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: ['define.pitch', 'define.pitch.how'], tool_use_id: 'toolu_say' } as any)
  const box = boxOf(r)
  const asked: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any)
  expect(refused(asked)).toBe(true)
  expect(why(asked)).toMatch(/write the script's words first/)
  expect(events(s.w).some((j: any) => j.ev === 'show.pending' || j.ev === 'shown')).toBe(false)
})

test('F241 review 2b: words handed to a row that never drew them are not "shown": the turn\'s end asks for them', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('session.messages', () => ({ value: [{ role: 'user', text: 'go' }] }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'User has answered your questions: "How\'s that?"="Keep it"' }))
  const s = sayWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: ['define.pitch', 'define.pitch.how'], tool_use_id: 'toolu_say' } as any)
  const box = boxOf(r)
  const sum = await $.ui.mount({ plugin: 'bmuz', surface: 'terminal', component: 'AssistantMessage', props: { text: 'x', isFirstOfReply: true, isSummary: true } } as any)
  await sum.unmount()
  expect(refused(await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: false, options: box.options }] } as any))).toBe(false)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(events(s.w).filter((j: any) => j.ev === 'said').pop()).toMatchObject({ missing: ['define.pitch'] })
})

test('F241 review 1: "Did it answer?" needs the waiting sketch (matched as the card is) with its values in; it never clears another sketch\'s wait', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  const ask = (sketch: any) => $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch } } as any)
  // nothing waits at all
  expect(refused(await ask('S02'))).toBe(true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  // the creative's own message (now a note) doesn't let it through without values
  await $.prompt.submit({ text: 'skip this one please' } as any)
  expect(refused(await ask('S02'))).toBe(true)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":1},"presets":[]}}')
  await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02' } } as any)
  // another sketch, or a loose spelling of no sketch, never asks it (or clears S02's wait)
  expect(refused(await ask('S03'))).toBe(true)
  expect(refused(await ask(''))).toBe(true)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toMatchObject({ sketch: 'S02' })
  // matched as the card is (trimmed)
  expect(refused(await ask(' S02 '))).toBe(false)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toBe(null)
})

test('F241 review 3: the step ending mid-wait empties send-wait.json (a late press is turned away)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({ sketch: 'S02' })
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  await turn($, 't1')
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({})
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait ?? null).toBe(null)
})

test('F241 review 4: the next card is refused while a sketch waits without values; the same card again keeps the values', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  s.w.files['/proj/.planning/research/sketches/S03-x.html'] = '<html></html>'
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  const next: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: { ...SEND_SLOTS, name: 'S03 X', file: '.planning/research/sketches/S03-x.html', sketch: 'S03' } } as any)
  expect(refused(next)).toBe(true)
  expect(why(next)).toMatch(/S02 still waits for ➤ Send to Claude/)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":1},"presets":[]}}')
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait.got).toEqual({ now: { Speed: 1 }, presets: [] })
})

test('F241 review 5: a listener that dies while a sketch waits is started again (at most 3 times)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sayWorld(on)
  s.w.files.SCRIPT = SCRIPT + String.fromCharCode(10) + SEND_SCRIPT
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = [...p.steps[0].lines, 'design.sketch.played', 'design.sketch.noted', 'design.sketch.got', 'design.sketch.answered']
  p.steps[0].sends = { wait: 'design.sketch.played', noted: 'design.sketch.noted', got: 'design.sketch.got', answer: 'design.sketch.answered' }
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files['/proj/.planning/research/sketches/S02-action-picker.html'] = '<html></html>'
  let spawns = 0
  on('process.spawn', async function* () { spawns += 1; yield { stream: 'stdout', text: 'LISTEN {"port":5000,"token":"t"}' + String.fromCharCode(10) }; return { value: { code: 1, signal: null } } })
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '{}' } }))
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await new Promise(res => setTimeout(res, 150))
  expect(spawns).toBe(4)
  expect(events(s.w).filter((j: any) => j.ev === 'send.restart')).toHaveLength(3)
})

test('F241 review 6: the latest press or paste wins until "Did it answer?" is asked, and "Got your values" is said again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":1},"presets":[]}}')
  expect(said(await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02' } } as any)).say).toBe('Got your S02 values: Speed 1')
  // still waiting for presses until it's asked
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({ sketch: 'S02' })
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":2},"presets":[]}}')
  expect(s.prompts[s.prompts.length - 1]).toMatch(/"values": "Speed 2"/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any))).toBe(true)
  // a paste counts too
  await $.prompt.submit({ text: 'S02: Action picker' + String.fromCharCode(10) + JSON.stringify({ now: { Speed: 3 }, presets: [] }) } as any)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/"values": "Speed 3"/)
  expect(said(await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02' } } as any)).say).toBe('Got your S02 values: Speed 3')
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any))).toBe(false)
})

test('F241 review 7: the engine stops only the listener it started (its own port and token); an orphan is stopped at session start when nothing waits', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  const bodies = s.bodies
  s.w.files['/proj/.bmuz/send.json'] = JSON.stringify({ port: 40000, token: 'orphan' })
  await start($, true)
  await s.settle()
  expect(bodies.some(b => b.startsWith('http://127.0.0.1:40000/quit') && b.includes('orphan'))).toBe(true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await s.settle()
  // another window's listener took over send.json meanwhile
  s.w.files['/proj/.bmuz/send.json'] = JSON.stringify({ port: 59999, token: 'other' })
  bodies.length = 0
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  await turn($, 't1')
  expect(bodies.some(b => b.startsWith('http://127.0.0.1:59999'))).toBe(false)
  expect(bodies.some(b => b.startsWith('http://127.0.0.1:51234/quit') && /token[^a-z]+own[^a-z]/.test(b))).toBe(true)
})

test('F241 review 8: a paste of another sketch\'s values is not a note: it is said to be that sketch\'s, and kept with it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await $.prompt.submit({ text: 'S01: Weather' + String.fromCharCode(10) + JSON.stringify({ now: { Speed: 9 }, presets: [] }) } as any)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/values for S01, not S02/)
  expect(events(s.w).some((j: any) => j.ev === 'sketch.note')).toBe(false)
  expect(s.w.runs.some(a => a[2] === 'sketch-keep' && a[3] === 'S01' && a[4] === 'values')).toBe(true)
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toMatchObject({ sketch: 'S02', got: null })
})

test('F241: the step\'s hand-back carries the values really sent, whatever Claude wrote in it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = sendWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":4},"presets":[]}}')
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no', answers: [{ id: 'S02', answer: 'yes', values: 'speed: 3, size: 2' }] } } as any)
  expect(events(s.w).find((j: any) => j.ev === 'step.done').result.answers).toEqual([{ id: 'S02', answer: 'yes', values: 'Speed 4' }])
})

// ---- F241 tasks 9–12 (Muzzy 2026-12-05 ~22:00, live look L1–L8): rework, the order of work, the page first, the bug line ----
const REWORK_SCRIPT = [
  '## design.sketch.missed · box · added', '? {sketch} missed the mark. What next?', 'header: Missed', "- Rework it — I'll say how I'd rebuild it first, from the GDD and your notes", '- Move on — no values needed; it goes back to Open Questions', '- Something to add — next, type it', '',
  '## design.sketch.rework · say · added', "Here's how I'd rebuild {sketch}, from the GDD and what you said:", '{how}', '',
  '## design.sketch.rework.ok · box · added', '? Rebuild {sketch} this way?', 'header: Rebuild', '- Yes, rebuild it', '- Change it — next, tell me what', '- Move on — no rebuild; it goes back to Open Questions', '',
].join(String.fromCharCode(10))
// The send world with a way back: "prep" (a script, the build) before "ask", which can go back to it.
function reworkWorld(on: any) {
  const s = sendWorld(on)
  s.w.files.SCRIPT = s.w.files.SCRIPT + String.fromCharCode(10) + REWORK_SCRIPT
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps.unshift({ id: 'prep', kind: 'script', run: ['node', 'prep.mjs'], writes: ['built.txt'] })
  p.steps[1] = { ...p.steps[1], needs: ['prep'], lines: [...p.steps[1].lines, 'design.sketch.missed', 'design.sketch.rework', 'design.sketch.rework.ok'], sends: { ...p.steps[1].sends, missed: 'design.sketch.missed' }, againTo: 'prep' }
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'ask', status: 'working', results: {}, resultsBy: { prep: {} }, retries: {}, finished: ['prep'], blocked: null, startedAt: 1 })
  return s
}
const MISSED_NOTE = "it just isn't reflective of what I'm expecting the experience to be like, so I don't think it's useful at all"

test('F241 rework (B010, L4): a note that says the sketch missed leads to the "missed" box, never "Still waiting"; that box needs no values and ends the wait', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = reworkWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await $.turn.complete({ answer: said(r).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await $.prompt.submit({ text: MISSED_NOTE } as any)
  expect(s.prompts[s.prompts.length - 1]).toMatch(/S02 is waiting for ➤ Send to Claude, and the creative's message says it missed the mark\..*"line": "design\.sketch\.missed", "slots": \{"sketch": "S02"\}.*No values and no ➤ Send are needed/)
  expect(events(s.w).find((j: any) => j.ev === 'sketch.note')).toMatchObject({ sketch: 'S02', missed: true })
  const box: any = await $.tool.call({ tool: SAY, line: 'design.sketch.missed', slots: { sketch: 'S02' } } as any)
  expect(refused(box)).toBe(false)
  expect(boxOf(box).question).toBe('S02 missed the mark. What next?')
  expect(boxOf(box).options.map((o: any) => o.label)).toEqual(['Rework it', 'Move on', 'Something to add'])
  // the wait is over: no values, no press
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).sketchWait).toBeNull()
  expect(JSON.parse(s.w.files['/proj/.bmuz/send-wait.json'])).toEqual({})
  expect(events(s.w).find((j: any) => j.ev === 'sketch.missed')).toMatchObject({ sketch: 'S02', got: false, notes: 1 })
})

test('F241 rework (L5): after a note that says it missed, "Did it answer?" (which leads with "Yes, keep these values") is refused, even with values in', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = reworkWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await $.prompt.submit({ text: 'This is pretty off the mark as well' } as any)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Speed":1},"presets":[]}}')
  await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02' } } as any)
  const box: any = await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any)
  expect(refused(box)).toBe(true)
  expect(why(box)).toMatch(/said S02 missed the mark, so "design\.sketch\.answered" .* isn't asked\. Say "design\.sketch\.missed"/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.sketch.missed', slots: { sketch: 'S02' } } as any))).toBe(false)
  // an ordinary note never blocks it
  expect(E.soundsMissed('the X looks too thin')).toBe(false)
})

test('F241 rework (B010, L6): "again" goes back to the build with the rework agreed, keeps the answers so far, and the rebuilt page opens again before its card (L1)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const s = reworkWorld(on)
  await start($, true)
  const card: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  await $.turn.complete({ answer: said(card).say, durationMs: 1, isAborted: false, turnId: 't0', reason: 'answer' } as any)
  await $.prompt.submit({ text: MISSED_NOTE } as any)
  await $.tool.call({ tool: SAY, line: 'design.sketch.missed', slots: { sketch: 'S02' } } as any)
  const how: any = await $.tool.call({ tool: SAY, line: 'design.sketch.rework', slots: { sketch: 'S02', how: ['drag a card onto the Planet', 'no Next button'] } } as any)
  expect(said(how).say).toBe("Here's how I'd rebuild S02, from the GDD and what you said:\n· drag a card onto the Planet\n· no Next button")
  // "again" with no reason in its answers is refused (it would only show the same again)
  const none: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no', answers: [{ id: 'S02', answer: 'no' }], again: true } } as any)
  expect(refused(none)).toBe(true)
  expect(why(none)).toMatch(/Neither is in "answers"/)
  const back: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no', answers: [{ id: 'S02', answer: 'rework', how: ['drag a card onto the Planet'] }], again: true } } as any)
  expect(refused(back)).toBe(false)
  expect(String(back.result)).toMatch(/back to "prep"/)
  expect(events(s.w).find((j: any) => j.ev === 'again')).toMatchObject({ step: 'ask', to: 'prep', rework: ['S02'] })
  let st = JSON.parse(s.w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toEqual([])
  expect(st.againKept.ask.answers).toEqual([{ id: 'S02', answer: 'rework', how: ['drag a card onto the Planet'], values: '' }])
  // the build runs again, then the step: the rebuilt page opens again before its card
  s.w.files['/proj/.planning/research/sketches/S02-action-picker.html'] = '<html>rebuilt</html>'
  await $.turn.complete({ answer: said(how).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  expect(s.w.runs.filter(a => a[1] === 'prep.mjs').length).toBe(1)
  st = JSON.parse(s.w.files['/proj/.bmuz/state.json'])
  expect(st.current).toBe('ask')
  await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS } as any)
  expect(events(s.w).filter((j: any) => j.ev === 'page.open' && j.file === '.planning/research/sketches/S02-action-picker.html').length).toBe(2)
  // the next round's answer replaces the rework (merged by id; the test world's listener is gone, so no values here)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { answers: [{ id: 'S02', answer: 'yes' }] } } as any)
  expect(events(s.w).filter((j: any) => j.ev === 'step.done').pop()).toMatchObject({ step: 'ask', result: { priorArt: 'no', answers: [{ id: 'S02', answer: 'yes' }] } })
  expect(JSON.parse(s.w.files['/proj/.bmuz/state.json']).againKept).toEqual({})
})

test('F241 task 12 (L7): BMUZ\'s own bug line names what BMUZ failed to do; without it the report is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  w.files.SCRIPT = w.files.SCRIPT + NL + '## bug.engine · say · added' + NL + "That one's on BMUZ: it couldn't {failed}. It's logged as {bug} on BMUZ's own bug list and gets fixed there, so we carry on." + NL
  await start($, true)
  const no: any = await $.tool.call({ ...REPORT, title: 'No rework path', level: 'P1', engine: true } as any)
  expect(refused(no)).toBe(true)
  expect(why(no)).toMatch(/add "failed"/)
  const r: any = await $.tool.call({ ...REPORT, title: 'No rework path', level: 'P1', engine: true, failed: "BMUZ couldn't take a 'rework it' answer." } as any)
  expect(JSON.parse(String(r.result)).say).toBe(`That one's on BMUZ: it couldn't take a 'rework it' answer. It's logged as ${B004} on BMUZ's own bug list and gets fixed there, so we carry on.`)
})

test('F241 task 9: the order of work changes mid-stage through the plan tool: checked against the hard rules, journaled, the saved order written again', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, {})
  w.files.PIPELINE = JSON.stringify({ id: 'hello', version: 1, steps: [
    { id: 'plan', kind: 'talk', tools: ['Read'], craft: 'craft/name.md', orders: ['rules', 'look', 'online'], results: ['order'] },
    { id: 'plan-save', kind: 'script', needs: ['plan'], run: ['node', 'save.mjs'] },
    { id: 'rules', kind: 'script', part: 'rules', needs: ['plan-save'], title: 'The Rulebook', run: ['node', 'rules.mjs'] },
    { id: 'look', kind: 'script', part: 'look', needs: ['plan-save', 'rules'], title: 'Look & Sound', run: ['node', 'look.mjs'] },
    { id: 'online', kind: 'talk', part: 'online', needs: ['plan-save'], title: 'Players & Opponents', tools: ['Read'], craft: 'craft/review.md' },
  ] })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'rules', status: 'working', results: {}, resultsBy: { plan: { order: [{ part: 'rules', why: 'fixed rules' }, { part: 'look', why: 'x' }, { part: 'online', why: 'y' }] } }, retries: {}, finished: ['plan', 'plan-save'], blocked: null, startedAt: 1 })
  await start($, true)
  // a part that needs another can't come before it; a started part stays first
  const bad: any = await $.tool.call({ tool: 'mcp__bmuz__plan', order: ['rules', 'look', 'online'].reverse() } as any)
  expect(refused(bad)).toBe(true)
  expect(why(bad)).toMatch(/"rules" is already started|"look" needs "rules" first/)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__plan', order: ['rules', 'online', 'look'], why: 'online play worries you most', said: 'do online before the look' } as any)
  expect(refused(r)).toBe(false)
  expect(JSON.parse(String(r.result)).say).toBe('New order of work: The Rulebook → Players & Opponents → Look & Sound.')
  expect(events(w).find((j: any) => j.ev === 'plan.change')).toMatchObject({ step: 'plan', order: ['rules', 'online', 'look'], change: { from: ['rules', 'look', 'online'], why: 'online play worries you most', said: 'do online before the look' } })
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(E.planOrder(JSON.parse(w.files.PIPELINE), st)).toEqual(['rules', 'online', 'look'])
  expect(st.resultsBy.plan.order[0].why).toBe('fixed rules')
  expect(w.runs.some(a => a[1] === 'save.mjs')).toBe(true)
})

test('F241 core first: a project whose current step now needs a step that has not run (made on an older pipeline) is put back between steps at start, journaled; nothing crashes', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, {})
  w.files.PIPELINE = JSON.stringify({ id: 'hello', version: 1, steps: [
    { id: 'core', kind: 'talk', tools: ['Read'], craft: 'craft/name.md' },
    { id: 'plan', kind: 'talk', needs: ['core'], tools: ['Read'], craft: 'craft/review.md' },
  ] })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'plan', status: 'working', results: {}, resultsBy: {}, retries: {}, finished: [], blocked: null, startedAt: 1 })
  await start($, true)
  expect(events(w).find((j: any) => j.ev === 'step.moved')).toMatchObject({ step: 'plan' })
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.current).not.toBe('plan')
  expect(st.finished).toEqual([])
})

test('F241 core first (review 3): an old state with a step added under finished work (Sirius: sketch-due under sketch-build) counts it as done at start, journaled as a wrap; the current step stays', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, {})
  w.files.PIPELINE = JSON.stringify({ id: 'hello', version: 1, steps: [
    { id: 'list', kind: 'talk', tools: ['Read'], craft: 'craft/name.md' },
    { id: 'due', kind: 'script', needs: ['list'], run: ['node', 'due.mjs'], results: ['wave'] },
    { id: 'build', kind: 'script', needs: ['due'], run: ['node', 'build.mjs'] },
    { id: 'play', kind: 'talk', needs: ['build'], tools: ['Read'], craft: 'craft/review.md' },
  ] })
  w.files['/proj/.bmuz/state.json'] = JSON.stringify({ pipeline: 'hello', current: 'play', status: 'working', results: {}, resultsBy: {}, retries: {}, finished: ['list', 'build'], blocked: null, startedAt: 1 })
  await start($, true)
  expect(events(w).find((j: any) => j.ev === 'wrap')).toMatchObject({ skipped: ['due'] })
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.current).toBe('play')
  expect(st.finished).toContain('due')
  expect(w.runs.some(a => a[1] === 'due.mjs')).toBe(false)
})

// ---- F242: the record checks itself on every change ----
// record.mjs is the record's keeper (node tests); here the fake runs stand in for it: "queue" puts items in
// .bmuz/record.json, "rule" takes them out (or refuses), the way the real script does.
const RECQ = { id: 'q-aaaaaa', kind: 'question', chapter: 9, name: 'Content & Balance', text: 'Which 3 Contraband symbols does each of the 10 Contracts need?', source: 'The core loop, played' }
const RECF = { id: 'f-bbbbbb', kind: 'fixed', chapter: 9, name: 'Content & Balance', text: '"Framed - Move another Smuggler’s Evidence token to this Planet and collect yours." (from Rules)', source: 'The core loop, played' }
const RPIPE = { id: 'hello', version: 1, steps: [
  { id: 'write', kind: 'script', needs: [], title: 'The core loop, played', run: ['node', 'w.mjs'], writes: ['.planning/GDD.md'], reconciles: [8, 9] },
  { id: 'name', kind: 'talk', needs: ['write'], tools: ['AskUserQuestion'], craft: 'craft/name.md', done: { type: 'result-has', key: 'name' } },
] }
function recordWorld(on: any, over: Record<string, unknown>, opts: { pending?: any[], conflicts?: any[], refuse?: string, run?: (argv: string[], w: any) => any } = {}) {
  let w: any = null
  w = world(on, { ...base(over), PIPELINE: JSON.stringify(RPIPE) }, (argv: string[]) => {
    // (a test's own answer for a run comes first)
    const own = opts.run ? opts.run(argv, w) : null
    if (own) return own
    if (/record[.]mjs$/.test(String(argv[1]))) {
      const rec = JSON.parse(w.files['/proj/.bmuz/record.json'] || '{"pending":[]}')
      if (argv[2] === 'queue') {
        const added = (opts.pending ?? [RECQ, RECF]).filter((p: any) => !rec.pending.some((x: any) => x.id === p.id))
        rec.pending.push(...added)
        w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, added, pending: rec.pending }) }
      }
      if (argv[2] === 'rule') {
        if (opts.refuse) return { exitCode: 1, stdout: JSON.stringify({ ok: false, problems: [opts.refuse], say: opts.refuse, left: rec.pending }) }
        const ids = new Set(JSON.parse(argv[3]).rulings.flatMap((r: any) => r.ids || [r.id]))
        rec.pending = rec.pending.filter((p: any) => !ids.has(p.id))
        w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, ruled: ids.size, left: rec.pending, conflicts: opts.conflicts ?? [] }) }
      }
      if (argv[2] === 'answer') return { exitCode: 0, stdout: JSON.stringify({ ok: true, closed: true }) }
    }
    if (/gdd[.]mjs$/.test(String(argv[1])) && argv[2] === 'decision') {
      const rec = JSON.parse(w.files['/proj/.bmuz/record.json'] || '{"pending":[]}')
      rec.pending.push(RECQ)
      w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, added: {}, queued: 1, pending: 1 }) }
    }
    return { exitCode: 0, stdout: '{}' }
  })
  return w
}

test('F242: a step that writes the GDD (or reads material for chapters) queues the record check; the next step waits, and the engine\'s own message names every item with its id', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = recordWorld(on, { current: null, status: 'idle', finished: [], results: {} })
  await start($, true)
  await clock.advance(2000)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't0' } as any)
  const q = w.runs.find((a: string[]) => /record[.]mjs$/.test(String(a[1])) && a[2] === 'queue')
  expect(q).toBeTruthy()
  expect(JSON.parse(String(q?.[3]))).toMatchObject({ checkpoint: '.bmuz/checkpoint-write.json', chapters: [8, 9], step: 'write', source: 'The core loop, played' })
  const ask = prompts.find(p => /^BMUZ engine: record check/.test(p))
  expect(ask).toBeTruthy()
  expect(ask).toContain('q-aaaaaa')
  expect(ask).toContain('f-bbbbbb')
  expect(ask).toContain('answered · open · moot')
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toEqual(['write'])
  expect(st.current).toBe(null) // the talk step hasn't started
  expect(events(w).find((j: any) => j.ev === 'record.ask')).toMatchObject({ items: ['q-aaaaaa', 'f-bbbbbb'] })
  // ruled: the run goes on at the turn's end
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ id: 'q-aaaaaa', ruling: 'answered', answer: 'on each card', source: 'the art' }, { id: 'f-bbbbbb', ruling: 'true' }] } as any)
  expect(refused(r)).toBe(false)
  expect(String(r.result)).toMatch(/end your turn/i)
  await $.turn.complete({ answer: 'Closed 1 open question.', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe('name')
})

test('F242: a turn that ends with items still waiting is asked again (at most 3 times), then the run stops and says so; it never moves on by itself', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = recordWorld(on, { current: null, status: 'idle', finished: [], results: {} })
  await start($, true) // (review fix 5: an auto run carries on instead; its own test)
  await clock.advance(2000)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'go' } as any)
  expect(prompts.filter(p => /^BMUZ engine: record check/.test(p))).toHaveLength(1)
  for (let i = 0; i < 4; i++) await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: `t${i}` } as any)
  expect(prompts.filter(p => /^BMUZ engine: record check/.test(p))).toHaveLength(3)
  expect(prompts.some(p => /record check still waits/.test(p))).toBe(true)
  expect(events(w).some((j: any) => j.ev === 'record.stuck')).toBe(true)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe(null)
})

test('F242: step_done is held while items wait, naming each id and the rulings it takes, and no try is used', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] })
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ pending: [RECQ, RECF] })
  await start($, true)
  const held: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat' } } as any)
  expect(String(held.result ?? held.deny)).toMatch(/record check isn't finished/)
  expect(String(held.result ?? held.deny)).toContain('q-aaaaaa')
  expect(String(held.result ?? held.deny)).toContain('true · conflict')
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.current).toBe('name')
  expect(st.retries.name ?? 0).toBe(0)
  // a bad ruling is refused with the script's reasons, and the items still wait
  const bad: any = await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [] } as any)
  expect(refused(bad)).toBe(true)
  await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ ids: ['q-aaaaaa'], ruling: 'open' }, { id: 'f-bbbbbb', ruling: 'true' }] } as any)
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat' } } as any)
  expect(String(done.result)).toMatch(/^Recorded/)
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toContain('name')
})

test('F242: a refused ruling says why and lists what still waits', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] }, { refuse: 'q-aaaaaa: "answered" needs "answer": what answers it' })
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ pending: [RECQ] })
  await start($, true)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ id: 'q-aaaaaa', ruling: 'answered' }] } as any)
  expect(refused(r)).toBe(true)
  expect(why(r)).toMatch(/needs "answer"/)
  expect(why(r)).toContain('q-aaaaaa')
})

test('F242: a conflict ruled goes to the creative as a numbered question (both sides quoted), written word for word; their answer by number closes it in the GDD', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const conflict = { id: 'f-bbbbbb', key: 'conflict-f-bbbbbb-cccccc', chapter: 9, name: 'Content & Balance', fixed: '"Framed - Move another Smuggler’s Evidence token to this Planet and collect yours."', other: 'Deal Gone Wrong', source: 'the V4 Contraband art', qid: 'q-cccccc' }
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] }, { conflicts: [conflict] })
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ pending: [RECF] })
  await start($, true)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ id: 'f-bbbbbb', ruling: 'conflict', other: 'Deal Gone Wrong', source: 'the V4 Contraband art' }] } as any)
  expect(refused(r)).toBe(false)
  const out = JSON.parse(String(r.result))
  expect(out.say).toMatch(/1\. Content & Balance: the GDD says "Framed - Move another Smuggler’s Evidence token to this Planet and collect yours\.", the V4 Contraband art says "Deal Gone Wrong"\. Which holds\?/)
  const qs = JSON.parse(w.files['/proj/.bmuz/questions.json'])
  expect(qs[0]).toMatchObject({ n: 1, key: 'conflict-f-bbbbbb-cccccc', kind: 'choice', status: 'open' })
  expect(qs[0].options).toEqual(['The GDD: "Framed - Move another Smuggler’s Evidence token to this Planet and collect yours."', 'The V4 Contraband art: "Deal Gone Wrong"'])
  // the creative answers by number: recorded, and at the turn's end the record script applies it to the GDD
  await $.prompt.submit({ text: '1 the art is right' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'a1' } as any)
  const ans = w.runs.find((a: string[]) => /record[.]mjs$/.test(String(a[1])) && a[2] === 'answer')
  expect(JSON.parse(String(ans?.[3]))).toEqual({ key: 'conflict-f-bbbbbb-cccccc', answer: 'the art is right' })
})

test('F242: a decision said in passing names its chapters; what it queued waits for rulings before the step can end', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] })
  w.files.SCRIPT = SCRIPT + NL + '## any.noted · say · added' + NL + 'Noted in your design document: {decision}.' + NL
  await start($, true)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decision', decision: 'Online is friends by invite code only', said: 'friends only', chapters: [11] } as any)
  expect(refused(r)).toBe(false)
  const call = w.runs.find((a: string[]) => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'decision')
  expect(JSON.parse(String(call?.[3]))).toMatchObject({ chapters: [11] })
  expect(JSON.parse(String(r.result)).then).toContain('q-aaaaaa')
  const held: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat' } } as any)
  expect(String(held.result)).toMatch(/record check isn't finished/)
})

// ---- F242 review fix pass (2026-12-06) ----
const RECQS = { ...RECQ, step: 'write' }
const recAsked = async ($: any, clock: any) => {
  await clock.advance(2000)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'go' } as any)
}

test('F242 fix 1: the record turn can read (Read, Grep, Glob; main chat only, no writes), and its message names the GDD and the material the step read', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  recordWorld(on, { current: null, status: 'idle', finished: [], results: {} }, { pending: [RECQS, RECF] })
  await start($, true)
  await recAsked($, clock)
  const ask = prompts.find(p => /^BMUZ engine: record check/.test(p))!
  expect(ask).toContain('.planning/GDD.md')
  expect(ask).toContain('Read, Grep and Glob')
  expect(ask).toContain('reads material for GDD chapters 8, 9')
  for (const tool of ['Read', 'Grep', 'Glob']) {
    const r: any = await $.tool.call({ tool, file_path: '/proj/.planning/GDD.md', pattern: 'x' } as any)
    expect(refused(r)).toBe(false)
  }
  const w: any = await $.tool.call({ tool: 'Write', file_path: '/proj/x.md', content: 'x' } as any)
  expect(refused(w)).toBe(true)
})

test('F242 fix 4: a conflict answered by number is only recorded in the prompt hook; it is applied at the turn\'s end, retried until it is, and a failure is told to Claude', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push([String(e.text), ...(e.context ?? [])].join(NL)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const conflict = { id: 'f-bbbbbb', key: 'conflict-f-bbbbbb-cccccc', chapter: 9, name: 'Content & Balance', fixed: '"Framed"', other: 'Deal Gone Wrong', source: 'the V4 art', qid: 'q-cccccc', options: ['The GDD: "Framed"', 'The V4 art: "Deal Gone Wrong"'] }
  let fail = true
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] }, { conflicts: [conflict], run: (argv: string[]) => (/record[.]mjs$/.test(String(argv[1])) && argv[2] === 'answer' ? (fail ? { exitCode: 1, stdout: JSON.stringify({ ok: false, say: 'the GDD is locked' }) } : { exitCode: 0, stdout: JSON.stringify({ ok: true, closed: true }) }) : null) })
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ pending: [RECF] })
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ id: 'f-bbbbbb', ruling: 'conflict', other: 'Deal Gone Wrong', source: 'the V4 art' }] } as any)
  const answers = () => w.runs.filter((a: string[]) => /record[.]mjs$/.test(String(a[1])) && a[2] === 'answer')
  await $.prompt.submit({ text: '1 The V4 art: "Deal Gone Wrong"' } as any)
  const seen = prompts.length
  expect(answers()).toHaveLength(0) // nothing applied inside the prompt hook
  expect(JSON.parse(w.files['/proj/.bmuz/record-answers.json'])).toMatchObject([{ key: 'conflict-f-bbbbbb-cccccc', answer: 'The V4 art: "Deal Gone Wrong"' }])
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(answers()).toHaveLength(1)
  expect(events(w).find((j: any) => j.ev === 'record.answer')).toMatchObject({ key: 'conflict-f-bbbbbb-cccccc', ok: false })
  expect(JSON.parse(w.files['/proj/.bmuz/record-answers.json'])).toHaveLength(1) // kept, never dropped
  // told to Claude once, with the next message (here the engine's own, at that turn's end)
  await $.prompt.submit({ text: 'what next?' } as any)
  const told = prompts.slice(seen).filter(p => /couldn't be written into the GDD yet: the GDD is locked/.test(p))
  expect(told).toHaveLength(1)
  fail = false
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't2' } as any)
  expect(answers()).toHaveLength(2)
  expect(JSON.parse(w.files['/proj/.bmuz/record-answers.json'] || '[]')).toHaveLength(0)
})

test('F242 fix 5: an auto run never halts on the record check: after 3 asks what still waits is "unruled", noted for the creative with its ids, and the run carries on', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = recordWorld(on, { current: null, status: 'idle', finished: [], results: {} }, { run: (argv: string[], ww: any) => {
    if (!(/record[.]mjs$/.test(String(argv[1])) && argv[2] === 'unruled')) return null
    const rec = JSON.parse(ww.files['/proj/.bmuz/record.json'])
    ww.files['/proj/.bmuz/record.json'] = JSON.stringify({ ...rec, pending: [] })
    return { exitCode: 0, stdout: JSON.stringify({ ok: true, unruled: rec.pending }) }
  } })
  await start($, false)
  await recAsked($, clock)
  for (let i = 0; i < 3; i++) await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: `t${i}` } as any)
  expect(prompts.filter(p => /^BMUZ engine: record check/.test(p))).toHaveLength(3)
  expect(w.runs.some((a: string[]) => a[2] === 'unruled')).toBe(true)
  expect(w.files['/proj/.bmuz/questions.md']).toMatch(/Not checked: .*q-aaaaaa.*f-bbbbbb/)
  expect(events(w).find((j: any) => j.ev === 'record.unruled')).toMatchObject({ items: ['q-aaaaaa', 'f-bbbbbb'] })
  expect(prompts.some(p => /record check still waits/.test(p))).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe('name') // carried on
})

test('F242 fix 8: record.json is checkpointed with a step and put back by an undo', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = recordWorld(on, { current: null, status: 'idle', finished: [], results: {} })
  const was = JSON.stringify({ pending: [], ruled: [{ id: 'q-old', ruling: 'open' }], sweep: null, conflicts: {}, settled: [] })
  w.files['/proj/.bmuz/record.json'] = was
  await start($, true)
  await recAsked($, clock)
  expect(JSON.parse(w.files['/proj/.bmuz/checkpoint-write.json'])['.bmuz/record.json']).toBe(was)
  expect(JSON.parse(w.files['/proj/.bmuz/record.json']).pending.length).toBe(2)
  const undo: any = await $.command.run({ command: 'bmuz-undo', args: 'write' } as any)
  expect(String(undo.text)).toMatch(/went back to before "write"/)
  expect(w.files['/proj/.bmuz/record.json']).toBe(was)
})

test('F242 fix 8: a stage switch archives record.json; the new stage starts with no items, keeping only the clashes still on the card and the ones settled', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: { questions: e.questions, answers: { [e.questions[0].question]: 'On to Define' } } }))
  const { w } = staged(on, 'ideate', { current: 'bricks', status: 'working', finished: ['spark', 'experience'], results: { brief: 'a lighthouse', slug: 'lighthouse' }, resultsBy: { spark: { brief: 'a lighthouse', slug: 'lighthouse' } } })
  const rec = { pending: [], ruled: [{ id: 'q-1', ruling: 'open' }], sweep: { source: 'Ideate', stage: 'ideate', at: '2026-12-06', ids: ['q-1'] }, conflicts: { 'conflict-f-aaaaaa-bbbbbb': { qid: 'q-cccccc' } }, settled: ['f-dddddd|eeeeee'] }
  w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { found: 'a storm' } } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('define')
  expect(JSON.parse(w.files['/proj/.bmuz/stages/1-ideate/record.json'])).toEqual(rec)
  expect(JSON.parse(w.files['/proj/.bmuz/record.json'])).toEqual({ pending: [], ruled: [], sweep: null, conflicts: rec.conflicts, settled: rec.settled })
})

test('F242 fix 8: a bug fix run neither inherits nor is held by the stage\'s waiting items; they are parked and come back with the stage', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  const rec = JSON.stringify({ pending: [RECQ], ruled: [], sweep: null, conflicts: {}, settled: [] })
  w.files['/proj/.bmuz/record.json'] = rec
  await start($, true)
  await $.prompt.submit({ text: 'bmuz bug' } as any)
  await turn($, 't1')
  expect(w.files['/proj/.bmuz/parked/record.json']).toBe(rec)
  expect(w.files['/proj/.bmuz/record.json']).toBeUndefined()
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { files: ['src/score.js'] } } as any)
  expect(String(done.result ?? done.deny)).not.toMatch(/record check/)
  await turn($, 't2')
  expect(w.files['/proj/.bmuz/record.json']).toBe(rec)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).pipeline).toBe('hello')
})

test('F242 fix 12: a damaged record list holds the run (between steps and at step_done) and says so; it is never read as "nothing waits"', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = recordWorld(on, { current: null, status: 'idle', finished: ['write'], results: {} })
  w.files['/proj/.bmuz/record.json'] = '{damaged'
  await start($, true)
  await recAsked($, clock)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).current).toBe(null)
  expect(prompts.some(p => /record\.json can't be read/.test(p))).toBe(true)
  expect(events(w).some((j: any) => j.ev === 'record.broken')).toBe(true)
})

test('F242 fix 12: a damaged record list refuses step_done', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] })
  w.files['/proj/.bmuz/record.json'] = '{damaged'
  await start($, true)
  const held: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat' } } as any)
  expect(String(held.result ?? held.deny)).toMatch(/record\.json can't be read/)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).finished).not.toContain('name')
})

test('F242 fix 12: a decision naming an id that is no longer an open question is told to Claude', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] }, { run: (argv: string[]) => (/gdd[.]mjs$/.test(String(argv[1])) && argv[2] === 'decision' ? { exitCode: 0, stdout: JSON.stringify({ ok: true, added: {}, queued: 0, pending: 0, stale: "q-000000 isn't an open question in the GDD" }) } : null) })
  w.files.SCRIPT = SCRIPT + NL + '## any.noted · say · added' + NL + 'Noted in your design document: {decision}.' + NL
  await start($, true)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decision', decision: 'Youngest first', answers: 'q-000000' } as any)
  expect(refused(r)).toBe(false)
  expect(JSON.parse(String(r.result)).then).toMatch(/q-000000 isn't an open question/)
})

// The Sirius Smugglers shape (2026-12-06): Design resumed past its start, on a pipeline that now opens with the check
const SPIPE = { id: 'hello', version: 1, steps: [
  { id: 'welcome', kind: 'script', needs: [], run: ['node', 'w.mjs'] },
  { id: 'record-sweep', kind: 'script', needs: ['welcome'], run: ['node', '{plugin}/scripts/record.mjs', 'sweep', '{"source": "Design start", "stage": "hello"}'] },
  { id: 'record-table', kind: 'script', needs: ['record-sweep'], run: ['node', '{plugin}/scripts/record.mjs', 'table'] },
  { id: 'sketches', kind: 'script', needs: ['record-table'], run: ['node', 's.mjs'] },
  { id: 'name', kind: 'talk', needs: ['sketches'], tools: ['AskUserQuestion'], craft: 'craft/name.md', done: { type: 'result-has', key: 'name' } },
  { id: 'after', kind: 'talk', needs: ['name'], tools: ['AskUserQuestion'], craft: 'craft/name.md', done: { type: 'result-has', key: 'more' } },
] }
test('F242 fix 13: a stage resumed with no whole-GDD check on record (Sirius, past Design\'s start) runs the sweep and its table once, before the next step', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  const w = world(on, { ...base({ current: 'name', status: 'working', finished: ['welcome', 'sketches'] }), PIPELINE: JSON.stringify(SPIPE) })
  await start($, true)
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.recordResweep).toEqual(['record-sweep', 'record-table'])
  expect(st.finished).not.toContain('record-sweep')
  expect(events(w).some((j: any) => j.ev === 'record.resweep')).toBe(true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { name: 'Moon Goat' } } as any)
  await turn($, 't1')
  const rec = w.runs.filter((a: string[]) => /record[.]mjs$/.test(String(a[1]))).map((a: string[]) => a[2])
  expect(rec).toEqual(['sweep', 'table'])
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toEqual(expect.arrayContaining(['record-sweep', 'record-table', 'name']))
  expect(st.current).toBe('after')
})

test('F242 fix 13: a stage with its sweep on record, or already swept again once, is left as it is', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = world(on, { ...base({ current: 'name', status: 'working', finished: ['welcome', 'sketches'] }), PIPELINE: JSON.stringify(SPIPE) })
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ pending: [], ruled: [], sweep: { source: 'Design start', stage: 'hello', at: '2026-12-06', ids: [] }, conflicts: {}, settled: [] })
  await start($, true)
  const st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.recordResweep).toBeUndefined()
  expect(st.finished).toContain('record-sweep')
})

// ---- F246: a correction reaches every copy (gdd.mjs + record.mjs are tested in node: tests/f246.node.test.mjs; the
// fakes here answer the way they do) ----
test('F246: a decision that replaces an earlier one passes "replaces" to the writer and says what it replaced; a refused one is denied with the reason, nothing noted', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const w = recordWorld(on, { current: 'name', status: 'working', finished: ['write'] }, {
    run: (argv: string[]) => {
      if (!(/gdd[.]mjs$/.test(String(argv[1])) && argv[2] === 'decision')) return null
      const d = JSON.parse(argv[3])
      if (d.replaces === 'face up') return { exitCode: 1, stdout: JSON.stringify({ ok: false, say: 'nothing was written: "face up" is in several Decisions: d-111111 "…"; d-222222 "…". Give the id of the one it replaces' }) }
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, added: {}, queued: 0, pending: 0, replaced: 'd-111111', by: 'd-333333' }) }
    },
  })
  w.files.SCRIPT = SCRIPT + NL + '## any.noted · say · added' + NL + 'Noted in your design document: {decision}.' + NL
  await start($, true)
  const bad: any = await $.tool.call({ tool: 'mcp__bmuz__decision', decision: 'Correction: you win face up or face down', said: 'either way', replaces: 'face up', chapters: [8] } as any)
  expect(refused(bad)).toBe(true)
  expect(why(bad)).toMatch(/several Decisions: d-111111/)
  expect(events(w).some((j: any) => j.ev === 'decision')).toBe(false)
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__decision', decision: 'Correction: you win face up or face down', said: 'either way', replaces: 'd-111111', chapters: [8] } as any)
  expect(refused(r)).toBe(false)
  const calls = w.runs.filter((a: string[]) => /gdd[.]mjs$/.test(String(a[1])) && a[2] === 'decision')
  expect(JSON.parse(String(calls[calls.length - 1]?.[3]))).toMatchObject({ replaces: 'd-111111', chapters: [8] })
  expect(JSON.parse(String(r.result)).then).toMatch(/d-111111 is marked replaced/)
  expect(events(w).find((j: any) => j.ev === 'decision')).toMatchObject({ replaces: 'd-111111', replaced: 'd-111111' })
})

test('F246: a stage switch keeps the replacements and every copy\'s ruling, so a copy ruled in one stage is not asked again in the next', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: { questions: e.questions, answers: { [e.questions[0].question]: 'On to Define' } } }))
  const { w } = staged(on, 'ideate', { current: 'bricks', status: 'working', finished: ['spark', 'experience'], results: { brief: 'a lighthouse', slug: 'lighthouse' }, resultsBy: { spark: { brief: 'a lighthouse', slug: 'lighthouse' } } })
  const rec = { pending: [], ruled: [], sweep: null, conflicts: {}, settled: [], replaced: { 'd-111111': { by: 'd-222222', chapters: [8], at: '2026-12-07' } }, copies: { 'c-aaaaaa': { ruling: 'true', why: 'a different rule', at: '2026-12-07' } } }
  w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
  await start($, true)
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { found: 'a storm' } } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/bmuz.json']).pipeline).toBe('define')
  expect(JSON.parse(w.files['/proj/.bmuz/record.json'])).toEqual({ pending: [], ruled: [], sweep: null, conflicts: {}, settled: [], replaced: rec.replaced, copies: rec.copies })
})

test('F246 review fix 2: a bug fix run starts with the replacements and every copy\'s ruling (nothing waiting), and its own copy rulings come back with the stage', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w } = bugWorld(on, { current: 'name', status: 'working' })
  w.files['PIPELINE:bug'] = JSON.stringify(BUG_PIPE)
  const replaced = { 'd-111111': { by: 'd-222222', chapters: [8], at: '2026-12-07' } }
  const rec = { pending: [RECQ], ruled: [], sweep: null, conflicts: {}, settled: [], replaced, copies: { 'c-aaaaaa': { ruling: 'true', why: 'a different rule', at: '2026-12-07' } } }
  w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
  await start($, true)
  await $.prompt.submit({ text: 'bmuz bug' } as any)
  await turn($, 't1')
  expect(JSON.parse(w.files['/proj/.bmuz/parked/record.json'])).toEqual(rec)
  // (the fix run: nothing waiting, but a copy ruled before is not asked again)
  const side = JSON.parse(w.files['/proj/.bmuz/record.json'] || 'null')
  expect(side).toEqual({ pending: [], ruled: [], sweep: null, conflicts: {}, settled: [], replaced, copies: rec.copies })
  // (a copy ruled in the fix run)
  w.files['/proj/.bmuz/record.json'] = JSON.stringify({ ...side, copies: { ...side.copies, 'c-bbbbbb': { ruling: 'rewritten', now: 'the new line', at: '2026-12-08' } } })
  await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { files: ['src/score.js'] } } as any)
  await turn($, 't2')
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).pipeline).toBe('hello')
  const back = JSON.parse(w.files['/proj/.bmuz/record.json'])
  expect(back.pending).toEqual([RECQ])
  expect(back.copies).toEqual({ ...rec.copies, 'c-bbbbbb': { ruling: 'rewritten', now: 'the new line', at: '2026-12-08' } })
  expect(back.replaced).toEqual(replaced)
})

const RECC = { id: 'c-aaaaaa', kind: 'copy', replaced: 'd-111111', file: '.planning/design/RULEBOOK.md', where: 'RULEBOOK · The Flow', chapter: 8, text: '16. C.2 Order, face up, you hold its 3 Cargo symbols: YOU WIN. This is the only way to win by Order.', rule: 'you only win on an Order already face up', now: 'you win on an Order face up or face down', source: "the rulebook's done-check (rules-done)", step: 'rules-done' }
test('F246: rules-done refused while a copy is left: its retry waits for the record turn (the copy named with its rulings), and runs again once it is ruled', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  on('prompt.submit', (_: any, e: any) => { prompts.push(String(e.text)); return { text: e.text } })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  let shows = 0
  const pipe = { id: 'hello', version: 1, steps: [
    { id: 'rules-done', kind: 'script', needs: [], title: 'The Rulebook', run: ['node', 'rulebook.mjs', 'done-show'] },
    { id: 'name', kind: 'talk', needs: ['rules-done'], tools: ['AskUserQuestion'], craft: 'craft/name.md', done: { type: 'result-has', key: 'name' } },
  ] }
  const w = recordWorld(on, { current: null, status: 'idle', finished: [], results: {} }, {
    run: (argv: string[], w: any) => {
      if (!/rulebook[.]mjs$/.test(String(argv[1]))) return null
      shows += 1
      const rec = JSON.parse(w.files['/proj/.bmuz/record.json'] || '{"pending":[]}')
      if (shows === 1) {
        rec.pending.push(RECC)
        w.files['/proj/.bmuz/record.json'] = JSON.stringify(rec)
        return { exitCode: 1, stdout: '✘ Not done yet: 0 TBD, 0 Rule A / Rule B, 1 copy of a replaced rule still in the rulebook — c-aaaaaa' }
      }
      return { exitCode: 0, stdout: '✔ done: 0 TBD, 0 Rule A / Rule B, 0 copies of a replaced rule left' }
    },
  })
  w.files.PIPELINE = JSON.stringify(pipe)
  await start($, true)
  await clock.advance(2000)
  await $.prompt.submit({ text: 'bmuz go' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't0' } as any)
  expect(shows).toBe(1) // (not run again before the copy is ruled)
  const ask = prompts.find(p => /^BMUZ engine: record check/.test(p))
  expect(ask).toBeTruthy()
  expect(ask).toContain('c-aaaaaa · RULEBOOK · The Flow · copy:')
  expect(ask).toContain('rewritten · true')
  let st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.current).toBe('rules-done')
  expect(st.status).toBe('working')
  const r: any = await $.tool.call({ tool: 'mcp__bmuz__record', rulings: [{ id: 'c-aaaaaa', ruling: 'rewritten', text: 'C.2 Order, face up or face down, you hold its 3 Cargo symbols: YOU WIN.' }] } as any)
  expect(refused(r)).toBe(false)
  await $.turn.complete({ answer: 'Rewrote 1 copy.', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  expect(shows).toBe(2)
  st = JSON.parse(w.files['/proj/.bmuz/state.json'])
  expect(st.finished).toContain('rules-done')
  expect(st.current).toBe('name')
})

// ---- F245: a reply that asks back is not an answer (Sirius Smugglers, Design 3.2 The Rulebook, 2026-12-07: two "what
// question am I answering?" replies were stored as answers to a bare "Is that right?", and Claude's reworded box was
// refused). The replies below are the night's own, word for word (tests/fixtures/f245-sirius-rulebook.json). ----
const RB_SCRIPT = [
  '# Test script', '',
  '## design.rulebook.secret · box · added', "? What's secret, from whom, and until when?", 'header: Secrets', '- Nothing is secret — everyone sees everything', '- Show me your take — from the rules so far', '',
  '## design.rulebook.ok · box · added', '? Is {section} right?', 'show: {lines}', 'header: Rulebook', '- Yes', '- Change something — next, tell me what', '',
  '## design.rulebook.names · box · added', '? What do players call each thing and each action?', 'header: Names', '- Show me your take — one name per thing', "- Keep the rules' words — the names my rules already use", '',
  '## ideate.idea · free', '**Your Idea**', 'Tell me about your game in your own words.', '',
  '## any.chat · say · added', 'Go ahead: type or paste your answer as your next message.', '',
  '## any.wait · say · added', '**Your to-do:** {what}', '',
].join(String.fromCharCode(10))
const RB_LINES = ['Your hand is hidden from other players; only card abilities that say "peek" (Inside Man, Shady Dealings, Blackmail) let someone see a hidden card.', "A face-down card on a Planet is hidden until it's revealed: placed face up, found as a Trap, or found as a Contract.", 'Everything face up is open to everyone.']
const RB_SLOTS = { section: 'Hidden information', lines: RB_LINES }
const SIRIUS_REPLIES = [
  "what question am I answering? reframe the question. you're waiting because you didn't ask anything.",
  "you're getting stuck. you're reading a script without doing any actual thinking. you're on rails, when I want you to be on rails with a flexible brain. i said I didn't understand you, and you just restated things. is it because I'm answering in 3, and not in 4?",
]
const typedBack = (q: string, words: string) => ({ result: `The user answered: "${q}"="${words}". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.` })
function rbWorld(on: any) {
  const s = shown(on)
  const p = JSON.parse(s.w.files.PIPELINE)
  p.steps[0].lines = ['design.rulebook.secret', 'design.rulebook.ok', 'design.rulebook.names', 'ideate.idea']
  s.w.files.PIPELINE = JSON.stringify(p)
  s.w.files.SCRIPT = RB_SCRIPT
  return s
}
const askBox = ($: any, box: any) => $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: box.question, header: box.header, multiSelect: !!box.multiSelect, options: box.options }] } as any)
const answersFor = (w: any, line: string) => events(w).filter((j: any) => j.ev === 'answer' && ((j.lines || []).includes(line) || j.line === line))

test('F245 (Sirius night): ask back twice → Claude\'s ruling, a reworded box naming the section each time, nothing stored as their answer; "Yes" then closes it', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let reply: any = null
  on('tool.call', { tool: 'AskUserQuestion' }, () => reply)
  const { w } = rbWorld(on)
  await start($, true)
  // B014: the check box names and shows what it checks
  const said: any = await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS } as any)
  expect(refused(said)).toBe(false)
  let box = boxOf(said)
  expect(box.question).toMatch(/Is Hidden information right\?/)
  expect(box.question).toContain(RB_LINES[1])
  for (const [i, words] of SIRIUS_REPLIES.entries()) {
    reply = typedBack(box.question, words)
    const r: any = await askBox($, box)
    expect(refused(r)).toBe(false)
    // their words come back unsorted: Claude is told to rule first, and nothing is stored as their answer
    expect((r.context || []).join(' ')).toMatch(/"ruling"/)
    expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(0)
    expect(events(w).filter((j: any) => j.ev === 'reply')).toHaveLength(i + 1)
    // until it is ruled: no other line, no box, no step_done
    expect(why(await $.tool.call({ tool: SAY, line: 'design.rulebook.names' } as any))).toMatch(/ruling/)
    expect(why(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any))).toMatch(/ruling/)
    // the ruling: asked back, with a reword in the same call
    const own = `For your rulebook's Hidden information section (try ${i + 1}): did I write these rules the way your game works?`
    const re: any = await $.tool.call({ tool: SAY, ruling: 'asked back', line: 'design.rulebook.ok', slots: RB_SLOTS, reword: own } as any)
    expect(refused(re)).toBe(false)
    box = boxOf(re)
    expect(box.question).toContain(own)
    expect(box.question).toContain(RB_LINES[0])
    expect(box.options.map((o: any) => o.label)).toEqual(['Yes', 'Change something'])
    const back = events(w).filter((j: any) => j.ev === 'box.askedBack')
    expect(back[back.length - 1]).toMatchObject({ step: 'ask', line: 'design.rulebook.ok', words })
    expect(events(w).filter((j: any) => j.ev === 'box.reworded').pop()).toMatchObject({ line: 'design.rulebook.ok', question: box.question, words })
    // the step stays open while the line is asked back
    expect(why(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any))).toMatch(/asked back/)
  }
  expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(0)
  // the reworded box, answered "Yes": stored, and the step may end
  reply = { result: `Your questions have been answered: "${box.question}"="Yes". You can now continue with these answers in mind.` }
  const yes: any = await askBox($, box)
  expect(refused(yes)).toBe(false)
  expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(1)
  expect(answersFor(w, 'design.rulebook.ok')[0]).toMatchObject({ via: 'box', ruling: 'option' })
  const done: any = await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any)
  expect(String(done.result ?? done.deny)).not.toMatch(/asked back|ruling/)
})

test('F245: without an asked-back ruling the box is never reworded (today\'s refusal stands), and Claude\'s own box is still refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  rbWorld(on)
  await start($, true)
  const re: any = await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS, reword: 'Did I get Hidden information right?' } as any)
  expect(refused(re)).toBe(true)
  expect(why(re)).toMatch(/asked back/)
  const own: any = await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Did I get Hidden information right?', header: 'Rulebook', options: [{ label: 'Yes' }, { label: 'Change something' }] }] } as any)
  expect(refused(own)).toBe(true)
  expect(why(own)).toMatch(/every question box in this step comes from the script/)
  // a ruling with no reply waiting is refused too
  expect(why(await $.tool.call({ tool: SAY, ruling: 'asked back' } as any))).toMatch(/no reply waits/)
})

test('F245 task 3 (B014): design.rulebook.ok without its section and lines is refused', async ($, on) => {
  mock.clock(on, { now: 1000 })
  rbWorld(on)
  await start($, true)
  expect(why(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok' } as any))).toMatch(/\{section\}|\{lines\}/)
  expect(why(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: { section: 'Hidden information' } } as any))).toMatch(/\{lines\}/)
})

test('F245: a picked option needs no ruling; it is stored at once, as before', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: `Your questions have been answered: "${e.questions[0].question}"="Nothing is secret". You can now continue.` }))
  const { w } = rbWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'design.rulebook.secret' } as any))
  const r: any = await askBox($, box)
  expect((r.context || []).join(' ')).not.toMatch(/"ruling"/)
  expect(answersFor(w, 'design.rulebook.secret')).toHaveLength(1)
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.rulebook.names' } as any))).toBe(false)
})

test('F245: a plain chat message answering an open question is held for a ruling; "answer" stores it, "asked back" keeps the question open', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const { w, prompts } = rbWorld(on)
  await start($, true)
  await $.tool.call({ tool: SAY, line: 'ideate.idea' } as any)
  await $.prompt.submit({ text: 'what do you mean by my idea?' } as any)
  expect(prompts[prompts.length - 1]).toMatch(/"ruling"/)
  expect(answersFor(w, 'ideate.idea')).toHaveLength(0)
  expect(events(w).find((j: any) => j.ev === 'reply')).toMatchObject({ line: 'ideate.idea', via: 'typed', text: 'what do you mean by my idea?' })
  const back: any = await $.tool.call({ tool: SAY, ruling: 'asked back' } as any)
  expect(refused(back)).toBe(false)
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask).toMatchObject({ line: 'ideate.idea' })
  expect(events(w).find((j: any) => j.ev === 'box.askedBack')).toMatchObject({ line: 'ideate.idea', words: 'what do you mean by my idea?' })
  // their next message is still the answer; ruled "answer", it is stored with their words
  await $.prompt.submit({ text: 'A smuggling game in space with hidden cards.' } as any)
  const ok: any = await $.tool.call({ tool: SAY, ruling: 'answer' } as any)
  expect(refused(ok)).toBe(false)
  expect(answersFor(w, 'ideate.idea')).toHaveLength(1)
  expect(answersFor(w, 'ideate.idea')[0]).toMatchObject({ via: 'typed', ruling: 'answer', text: 'A smuggling game in space with hidden cards.' })
  expect(JSON.parse(w.files['/proj/.bmuz/state.json']).ask ?? null).toBeNull()
})

test('F245: "Chat about this", then a message that asks back: nothing stored, and the box may be reworded', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: CLARIFY, isError: true }))
  const { w } = rbWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS } as any))
  await askBox($, box)
  await $.prompt.submit({ text: SIRIUS_REPLIES[0] } as any)
  expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(0)
  const re: any = await $.tool.call({ tool: SAY, ruling: 'asked back', line: 'design.rulebook.ok', slots: RB_SLOTS, reword: 'Hidden information, as I wrote it below: does it match your game?' } as any)
  expect(refused(re)).toBe(false)
  expect(boxOf(re).question).toMatch(/^Hidden information, as I wrote it below/)
  expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(0)
})

test('F245: a turn that ends with a reply still unsorted is told to rule it (a gate never treats silence as an answer)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => typedBack(e.questions[0].question, SIRIUS_REPLIES[0]))
  const { w, prompts } = rbWorld(on)
  await start($, true)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS } as any))
  await askBox($, box)
  await turn($, 't1')
  expect(prompts[prompts.length - 1]).toMatch(/BMUZ engine[\s\S]*"ruling"/)
  expect(answersFor(w, 'design.rulebook.ok')).toHaveLength(0)
})

// ---- F245 fix pass (review of 70c8574..b72351e) ----
test('F245 fix 1: "Did it answer?" asked back can be asked again reworded — the guards that let it through the first time let the reword through (no soft lock)', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => typedBack(e.questions[0].question, 'answer which question? I never saw one'))
  const s = sendWorld(on)
  await start($, true)
  const card: any = await $.tool.call({ tool: SAY, line: 'design.sketch.played', slots: SEND_SLOTS, tool_use_id: 'toolu_card' } as any)
  await s.settle()
  await $.turn.complete({ answer: said(card).say, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await s.press('SENT {"sketch":"S02","values":{"now":{"Button size":81},"presets":[]}}')
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.sketch.got', slots: { sketch: 'S02', values: 'Button size 81' } } as any))).toBe(false)
  const box = boxOf(await $.tool.call({ tool: SAY, line: 'design.sketch.answered', slots: { sketch: 'S02' } } as any))
  await askBox($, box)
  const re: any = await $.tool.call({ tool: SAY, ruling: 'asked back', line: 'design.sketch.answered', slots: { sketch: 'S02' }, reword: 'S02, the action picker: playing it, did picking an action feel quick?' } as any)
  expect(refused(re)).toBe(false)
  expect(boxOf(re).question).toMatch(/^S02, the action picker/)
  expect(boxOf(re).options.map((o: any) => o.label)).toEqual(box.options.map((o: any) => o.label))
})

test('F245 fix 2: asking back on one section is cleared only by that section — the next section is asked as written, and its answer leaves the first one open', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let reply: any = null
  on('tool.call', { tool: 'AskUserQuestion' }, () => reply)
  const { w } = rbWorld(on)
  await start($, true)
  const hidden = boxOf(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS } as any))
  reply = typedBack(hidden.question, SIRIUS_REPLIES[0])
  await askBox($, hidden)
  expect(refused(await $.tool.call({ tool: SAY, ruling: 'asked back' } as any))).toBe(false)
  const KW = { section: 'Keywords', lines: ['Seed: a card you plant', 'Bloom: a seed that scores'] }
  // another section is not the box they asked back on: asked in the script's words, and no reword for it
  expect(why(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: KW, reword: 'Are these the words your players use?' } as any))).toMatch(/asked back/)
  const kw: any = await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: KW } as any)
  expect(refused(kw)).toBe(false)
  reply = { result: `Your questions have been answered: "${boxOf(kw).question}"="Yes". You can now continue.` }
  await askBox($, boxOf(kw))
  // Hidden information is still asked back: the step can't end, and that box is still owed in other words
  expect(why(await $.tool.call({ tool: 'mcp__bmuz__step_done', result: { priorArt: 'no' } } as any))).toMatch(/asked back/)
  expect(why(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS } as any))).toMatch(/asked back/)
  expect(refused(await $.tool.call({ tool: SAY, line: 'design.rulebook.ok', slots: RB_SLOTS, reword: 'Your Hidden information rules, below: do they match your game?' } as any))).toBe(false)
  expect(events(w).filter((j: any) => j.ev === 'box.askedBack')).toHaveLength(1)
})

test('F245 fix 4: two boxes in one reply, one asked back: the answer stored for the other holds only its own words', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => ({ result: `The user answered: "${e.questions[0].question}"="what do you mean by secret? secret from who?", "${e.questions[1].question}"="Keep the rules' words". Read the answers carefully.` }))
  const { w } = rbWorld(on)
  await start($, true)
  const r: any = await $.tool.call({ tool: SAY, line: ['design.rulebook.secret', 'design.rulebook.names'] } as any)
  const boxes = JSON.parse(String(r.result)).boxes
  await $.tool.call({ tool: 'AskUserQuestion', questions: boxes.map((b: any) => ({ question: b.question, header: b.header, multiSelect: false, options: b.options })) } as any)
  expect(refused(await $.tool.call({ tool: SAY, ruling: { 'design.rulebook.secret': 'asked back', 'design.rulebook.names': 'answer' } } as any))).toBe(false)
  const a = answersFor(w, 'design.rulebook.names')
  expect(a).toHaveLength(1)
  expect(a[0].lines).toEqual(['design.rulebook.names'])
  expect(a[0].text).toContain(`"${boxes[1].question}"="Keep the rules' words"`)
  expect(a[0].text).not.toMatch(/what do you mean by secret/)
  expect(answersFor(w, 'design.rulebook.secret')).toHaveLength(0)
})
