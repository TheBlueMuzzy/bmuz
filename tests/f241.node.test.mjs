// F241 — Send to Claude (2026-12-05; bugs B007 + B008). No-Claude tests, one block per task; the motor's side (the
// listener started and stopped, the press waking the chat, notes while waiting, the engine showing its own words on the
// say row) is in plugin/tests/engine.test.tsx, "F241".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const plugin = join(here, '..', 'plugin')
const NL = String.fromCharCode(10)
const script = E.parseScript(readFileSync(join(plugin, 'script.md'), 'utf8'))
const DESIGN = JSON.parse(readFileSync(join(plugin, 'pipelines', 'design.json'), 'utf8'))

// ---- task 2: the listener (plugin/scripts/sketch-listen.mjs) ----
// Starts it in a scratch project; resolves { child, port, token, lines } once it says LISTEN.
function listen(dir) {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [join(plugin, 'scripts', 'sketch-listen.mjs'), dir], { stdio: ['pipe', 'pipe', 'pipe'] })
    const lines = []
    let buf = ''
    const t = setTimeout(() => rej(new Error('the listener never said LISTEN')), 10000)
    child.on('exit', code => { clearTimeout(t); rej(new Error(`the listener ended (${code})`)) })
    child.stdout.on('data', d => {
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        lines.push(l)
        if (l.startsWith('LISTEN ')) {
          clearTimeout(t)
          child.removeAllListeners('exit')
          const at = JSON.parse(l.slice(7))
          res({ child, port: at.port, lines })
        }
      }
    })
  })
}
const stop = child => new Promise(res => { if (child.exitCode !== null) return res(); child.on('exit', () => res()); child.kill() })
const post = (port, body, method = 'POST') => fetch(`http://127.0.0.1:${port}/send`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) })
const scratchProject = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f241-'))
  mkdirSync(join(dir, '.bmuz'), { recursive: true })
  return dir
}
const sendJs = dir => {
  const t = readFileSync(join(dir, '.bmuz', 'send.js'), 'utf8')
  return JSON.parse(t.match(/window\.BMUZ_SEND\s*=\s*(\{.*\})/)[1])
}

test('task 2: the listener says where it is (send.js for the page, send.json for the next one), answers CORS with private-network access', async () => {
  const dir = scratchProject()
  const l = await listen(dir)
  try {
    const page = sendJs(dir)
    assert.equal(page.port, l.port)
    // (review 7: the motor keeps the token of the listener it started, from its LISTEN line)
    assert.equal(JSON.parse(l.lines.find(x => x.startsWith('LISTEN ')).slice(7)).token, page.token)
    assert.match(page.token, /^[0-9a-f]{32}$/)
    const rec = JSON.parse(readFileSync(join(dir, '.bmuz', 'send.json'), 'utf8'))
    assert.equal(rec.port, l.port)
    const pre = await fetch(`http://127.0.0.1:${l.port}/send`, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' } })
    assert.equal(pre.status, 204)
    assert.equal(pre.headers.get('access-control-allow-origin'), '*')
    assert.equal(pre.headers.get('access-control-allow-private-network'), 'true')
  } finally { await stop(l.child); rmSync(dir, { recursive: true, force: true }) }
})

test('task 2: a press reaches BMUZ only while that sketch waits and with the page\'s token; otherwise the page is told why', async () => {
  const dir = scratchProject()
  const l = await listen(dir)
  try {
    const { token } = sendJs(dir)
    const values = { now: { 'Button size': 81 }, presets: [] }
    let r = await post(l.port, { token, sketch: 'S02', values })
    assert.equal(r.status, 409)
    assert.match((await r.json()).why, /isn't waiting for a sketch right now/)
    writeFileSync(join(dir, '.bmuz', 'send-wait.json'), JSON.stringify({ sketch: 'S02' }))
    r = await post(l.port, { token, sketch: 'S01', values })
    assert.equal(r.status, 409)
    assert.match((await r.json()).why, /waiting for S02, not S01/)
    r = await post(l.port, { token: 'nope', sketch: 'S02', values })
    assert.equal(r.status, 403)
    r = await post(l.port, { token, sketch: 'S02', values: 'not an object' })
    assert.equal(r.status, 400)
    assert.equal(l.lines.filter(x => x.startsWith('SENT ')).length, 0)
    r = await post(l.port, { token, sketch: 'S02', values })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { ok: true })
    await new Promise(res => setTimeout(res, 100))
    const sent = l.lines.filter(x => x.startsWith('SENT '))
    assert.equal(sent.length, 1)
    assert.deepEqual(JSON.parse(sent[0].slice(5)), { sketch: 'S02', values })
  } finally { await stop(l.child); rmSync(dir, { recursive: true, force: true }) }
})

test('task 2: one port per project — the next listener takes over the same port and stops the old one; send.js goes with it', async () => {
  const dir = scratchProject()
  const a = await listen(dir)
  let b = null
  try {
    b = await listen(dir)
    assert.equal(b.port, a.port)
    await new Promise(res => (a.child.exitCode !== null ? res() : a.child.on('exit', res)))
    assert.notEqual(a.child.exitCode, null)
    // the motor stops it the same way (a kill on Windows runs no clean-up)
    const r = await fetch(`http://127.0.0.1:${b.port}/quit`, { method: 'POST', body: JSON.stringify({ token: sendJs(dir).token }) })
    assert.equal(r.status, 200)
    await new Promise(res => (b.child.exitCode !== null ? res() : b.child.on('exit', res)))
    assert.equal(existsSync(join(dir, '.bmuz', 'send.js')), false)
  } finally { await stop(a.child); if (b) await stop(b.child); rmSync(dir, { recursive: true, force: true }) }
})

// ---- task 3: every sketch page gets ➤ Send to Claude, beside Copy values for Claude ----
test('task 3: sketch-prep puts the Send kit in each page (its send.js path from the page), sketches-check refuses a page that lost it', async () => {
  const D = await import('../plugin/scripts/design.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f241-'))
  try {
    const starter = join(dir, 'starter.html')
    writeFileSync(starter, '<html><head><title>S1: Sketch name</title><meta name="description" content="x"></head><body><button id="bCopy">Copy values for Claude</button><script>window.sketch = {}</script>' + NL + '</body></html>')
    mkdirSync(join(dir, '.bmuz'), { recursive: true })
    const m = D.sketchPrep(dir, [{ id: 'S02', name: 'Action picker', question: 'Quick?', knobs: ['Button size'] }], starter)
    const page = readFileSync(join(dir, m.sketches[0].file), 'utf8')
    assert.match(page, /<!-- bmuz send \(F241\)/)
    assert.match(page, /➤ Send to Claude/)
    assert.match(page, /✔ Sent — go back to the chat/)
    assert.match(page, /✘ not sent: /)
    assert.match(page, /'\.\.\/\.\.\/\.\.\/\.bmuz\/send\.js'/)
    assert.ok(page.indexOf('bmuz send (F241)') < page.indexOf('</body>'))
    // once is enough: the kit isn't added twice
    assert.equal(D.addSendKit(page, '.planning/research/sketches/x.html'), page)
    // a page that lost it is refused
    writeFileSync(join(dir, m.sketches[0].file), page.replace(/<!-- bmuz send \(F241\)[\s\S]*<!-- \/bmuz send -->/, '') + ' built')
    assert.match(D.sketchesCheck(dir).join(' '), /the "➤ Send to Claude" button is gone/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('task 3: the sketch flow tells each helper to keep the Send button', () => {
  const flow = readFileSync(join(plugin, 'workflows', 'sketch-flow.js'), 'utf8')
  assert.match(flow, /KEEP the sketch kit exactly as it is: .*the "➤ Send to Claude" button/)
})

// ---- task 4: the script and the step: no "Played it?" box; press Send; notes while waiting; then "Did it answer?" ----
test('task 4: the card says press ➤ Send to Claude (no box), and the new lines read word for word', () => {
  const l = script.lines['design.sketch.played']
  assert.ok(l && l.kind === 'say' && l.added)
  assert.deepEqual(Object.keys(l.card), ['done', 'try', 'todo'])
  const r = E.renderLine(script, 'design.sketch.played', { name: 'S02 Action picker', question: 'Is picking quick?', file: 'file:///p/S02.html (open in your browser now)', knobs: 'Button size and Picker position', sketch: 'S02' })
  assert.equal(r.kind, 'say')
  assert.equal(r.text, [
    '**Done:** **S02 Action picker** is ready. It answers: Is picking quick?',
    '**Try it:** file:///p/S02.html (open in your browser now)',
    '**Your to-do:** Try moving: Button size and Picker position. When it feels right, press ➤ Send to Claude. Want to tell me something first? Just type it here any time.',
  ].join(NL))
  assert.equal(E.renderLine(script, 'design.sketch.noted', { note: 'the X looks too thin' }).text, 'Noted: the X looks too thin. Still waiting for ➤ Send to Claude.')
  assert.equal(E.renderLine(script, 'design.sketch.got', { sketch: 'S02', values: 'Button size 81 · Locked look 2' }).text, 'Got your S02 values: Button size 81 · Locked look 2')
  for (const id of ['design.sketch.noted', 'design.sketch.got', 'design.sketch.answered']) assert.ok(script.lines[id].added, `${id} is marked added`)
  const a = E.renderLine(script, 'design.sketch.answered', { sketch: 'S02' })
  assert.equal(a.box.question, 'Did S02 answer its question?')
  assert.deepEqual(a.box.options.map(o => o.label), ['Yes, keep these values', 'Partly', "No, it didn't answer it", 'Something to add'])
  assert.deepEqual(a.box.options.map(o => E.waitWhat(o.description)), [null, "tell me what's off", null, 'type it'])
})

test('task 4: a say line may carry a card (done/try/todo); its "try" must name what BMUZ opens', () => {
  const s = E.parseScript(['# t', '', '## t.card · say · added', 'done: **{name}** is ready.', 'try: {file}', 'todo: Press it.', ''].join(NL))
  assert.deepEqual(s.problems, [])
  assert.deepEqual(s.lines['t.card'].card, { done: '**{name}** is ready.', try: '{file}', todo: 'Press it.' })
  assert.match(E.renderLine(s, 't.card', { name: 'S01' }).error, /needs \{file\}/)
  const p = { id: 'x', version: 1, steps: [{ id: 's', kind: 'talk', tools: [], craft: 'craft/x.md', lines: ['t.card'] }] }
  assert.deepEqual(E.handbackProblems(p, s), [])
  const bad = E.parseScript(['# t', '', '## t.card · say', 'done: ready.', 'try: open the page', ''].join(NL))
  assert.match(E.handbackProblems(p, bad).join(' '), /its card's "try" must name what BMUZ opens/)
})

test('task 4: Design\'s sketch-play waits for a Send (its "sends"), no "follows", no Played? box', () => {
  const play = E.stepById(DESIGN, 'sketch-play')
  assert.deepEqual(play.lines, ['design.sketch.played', 'design.sketch.noted', 'design.sketch.got', 'design.sketch.answered', 'design.sketch.sim', 'design.sketch.missed', 'design.sketch.rework', 'design.sketch.rework.ok'])
  // (F241 task 10: and the box for a sketch that missed the mark)
  assert.deepEqual(play.sends, { wait: 'design.sketch.played', noted: 'design.sketch.noted', got: 'design.sketch.got', answer: 'design.sketch.answered', missed: 'design.sketch.missed' })
  assert.equal(play.follows, undefined)
  assert.deepEqual(E.checkPipeline(DESIGN), [])
  assert.deepEqual(E.sendsProblems(DESIGN, script), [])
  // "sends" is checked: its lines are the step's own, the wait a card that names {sketch}, the answer a box
  const p = JSON.parse(JSON.stringify(DESIGN))
  E.stepById(p, 'sketch-play').sends = { wait: 'design.sketch.sim', noted: 'design.sketch.noted', got: 'nope', answer: 'design.sketch.got' }
  const why = [...E.checkPipeline(p), ...E.sendsProblems(p, script)].join(' ')
  assert.match(why, /"sends": "nope" isn't one of its "lines"/)
  assert.match(why, /"sends"\.wait "design\.sketch\.sim" must be a say line with a card/)
  assert.match(why, /"sends"\.answer "design\.sketch\.got" must be a box/)
  const craft = readFileSync(join(plugin, 'craft', 'design-sketch-play.md'), 'utf8')
  assert.doesNotMatch(craft, /Here are my values|I played it|Not yet/)
  assert.match(craft, /➤ Send to Claude/)
  assert.match(craft, /"notes"/)
})

test('task 4: a paste from "Copy values for Claude" counts as the values; anything else is a note', () => {
  const copied = `S02: Action picker${NL}${JSON.stringify({ now: { 'Button size': 81, 'Locked look': 2 }, presets: [{ name: 'Preset 1', values: { 'Button size': 60 } }] }, null, 1)}`
  assert.deepEqual(E.pastedValues(copied), { sketch: 'S02', values: { now: { 'Button size': 81, 'Locked look': 2 }, presets: [{ name: 'Preset 1', values: { 'Button size': 60 } }] } })
  assert.deepEqual(E.pastedValues(`  ${JSON.stringify({ now: { Speed: 3 } })}  `), { sketch: null, values: { now: { Speed: 3 } } })
  assert.equal(E.pastedValues('the X looks too thin'), null)
  assert.equal(E.pastedValues('{"not": "values"}'), null)
  assert.equal(E.valuesWords({ now: { 'Button size': 81, 'Locked look': 2, Confirm: true }, presets: [] }), 'Button size 81 · Locked look 2 · Confirm true')
  assert.ok(E.valuesWords({ now: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`Knob ${i}`, i])) }).length <= 280)
})

// ---- task 5 (B008): words Claude Code summarised are shown by the engine itself, on the say call's own row ----
test('task 5: the lines not written as text are grouped by the tool row that handed them out; lines with no row are refused as before', () => {
  const lines = [{ id: 'bug.engine', text: 'That is a bug.', at: 'toolu_1' }, { id: 'design.sketch.got', text: 'Got your S02 values: x', at: 'toolu_2' }, { id: 'design.sketch.got#2', text: 'Again.', at: 'toolu_2' }, { id: 'any.x', text: 'From a message.' }]
  const r = E.engineShows(lines)
  assert.deepEqual(r.rows, { toolu_1: 'That is a bug.', toolu_2: `Got your S02 values: x${NL}${NL}Again.` })
  assert.deepEqual(r.refuse.map(l => l.id), ['any.x'])
  assert.deepEqual(E.engineShows([]), { rows: {}, refuse: [] })
})

// ---- F241 review fixes (2026-12-05) ----
test('review 3: a step that ends, or is undone, takes its sketch wait with it (no stale wait comes back)', () => {
  const p = { id: 'x', version: 1, steps: [{ id: 'a', kind: 'talk', needs: [], tools: [], craft: 'craft/x.md' }, { id: 'b', kind: 'talk', needs: ['a'], tools: [], craft: 'craft/x.md' }] }
  const waiting = { pipeline: 'x', current: 'a', status: 'working', results: {}, retries: {}, finished: [], startedAt: 1, sketchWait: { step: 'a', sketch: 'S02', notes: [], got: null } }
  assert.equal(E.finish(waiting, p.steps[0], {}).sketchWait, null)
  const done = { ...E.finish(waiting, p.steps[0], {}), sketchWait: { step: 'a', sketch: 'S02', notes: [], got: null } }
  const undone = E.undoTo(p, done, 'a')
  assert.equal((undone.state || undone).sketchWait, null)
})

// (headless 2026-12-05, after the review: the lines said "test 1", but Haiku handed back "speed: 3, size: 2")
test('the hand-back\'s values are the ones really sent (or none), never Claude\'s own', () => {
  const answers = [{ id: 'S01', answer: 'yes', values: 'speed: 3, size: 2' }, { id: 'S02', answer: 'yes', values: 'made up' }, { id: 'S03', answer: 'simulated' }]
  assert.deepEqual(E.ownValues(answers, { S01: { now: { test: 1 }, presets: [] } }), [
    { id: 'S01', answer: 'yes', values: 'test 1' },
    { id: 'S02', answer: 'yes', values: '' },
    { id: 'S03', answer: 'simulated', values: '' },
  ])
  assert.equal(E.ownValues('not a list', {}), 'not a list')
})
