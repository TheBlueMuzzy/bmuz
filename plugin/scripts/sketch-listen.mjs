// F241 — Send to Claude: while a sketch waits, BMUZ listens on 127.0.0.1 for the sketch page's "➤ Send to Claude".
//   node sketch-listen.mjs <project dir>
// The BMUZ motor (register.tsx) starts it with $.process.spawn while a sketch waits and ends it when the step ends (the
// hooks module has no Node of its own, so it can't listen itself). It writes:
//   .bmuz/send.json   { port, token, pid, at }: the next listener takes this port over (one port per project)
//   .bmuz/send.js     window.BMUZ_SEND = { port, token }: the sketch page loads it at the press, so it knows where to send
// It reads .bmuz/send-wait.json ({ sketch }, written by the motor) at each press: only the sketch that waits is taken.
// Stdout, one line each: LISTEN {"port", "token"} once it listens · SENT {"sketch", "values"} for a press BMUZ takes.
// The page is a file:// page, so its origin is "null": CORS answers * and allows private-network access (Chrome asks
// before a public or file page may reach 127.0.0.1); the token in send.js keeps any other page out.
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] || process.cwd()
const bmuz = join(dir, '.bmuz')
const RECORD = join(bmuz, 'send.json')
const PAGE = join(bmuz, 'send.js')
const WAIT = join(bmuz, 'send-wait.json')
const MAX_BODY = 64 * 1024
// (a listener left behind, its chat closed without the step ending, goes by itself)
const MAX_LIFE_MS = 12 * 60 * 60 * 1000
const token = randomBytes(16).toString('hex')

const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch (e) { return null } }
const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Private-Network': 'true',
}
const answer = (res, status, body) => {
  res.writeHead(status, { ...HEADERS, 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

function handle(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(204, HEADERS); return res.end() }
  if (req.method !== 'POST' || !['/send', '/quit'].includes(req.url)) return answer(res, 404, { ok: false, why: 'not here' })
  let body = ''
  let tooBig = false
  req.on('data', d => { body += d; if (body.length > MAX_BODY) { tooBig = true; req.destroy() } })
  req.on('end', () => {
    if (tooBig) return
    let got = null
    try { got = JSON.parse(body) } catch (e) { got = null }
    if (!got || typeof got !== 'object') return answer(res, 400, { ok: false, why: 'the page sent something BMUZ can\'t read' })
    if (got.token !== token) return answer(res, 403, { ok: false, why: 'this page is from an older BMUZ session: reload it and press again' })
    if (req.url === '/quit') { answer(res, 200, { ok: true }); return quit() }
    const sketch = String(got.sketch || '')
    if (!/^S\d{2,}$/.test(sketch)) return answer(res, 400, { ok: false, why: 'the page doesn\'t say which sketch it is (its title starts "S01: …")' })
    if (!got.values || typeof got.values !== 'object' || Array.isArray(got.values)) return answer(res, 400, { ok: false, why: 'the page sent no values' })
    const wait = readJson(WAIT)
    if (!wait || !wait.sketch) return answer(res, 409, { ok: false, why: 'BMUZ isn\'t waiting for a sketch right now. Copy values for Claude and paste them in the chat' })
    if (wait.sketch !== sketch) return answer(res, 409, { ok: false, why: `BMUZ is waiting for ${wait.sketch}, not ${sketch}` })
    process.stdout.write(`SENT ${JSON.stringify({ sketch, values: got.values })}\n`)
    answer(res, 200, { ok: true })
  })
}

let server = null
function quit() {
  // (only this listener's own send.js goes: a newer one may have written its own)
  try { if (existsSync(PAGE) && readFileSync(PAGE, 'utf8').includes(token)) rmSync(PAGE, { force: true }) } catch (e) { /* gone already */ }
  if (server) server.close()
  setTimeout(() => process.exit(0), 50)
}
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, quit)
setTimeout(quit, MAX_LIFE_MS).unref()

// The port this project used last: an older listener still on it is asked to stop first.
async function takeOver(old) {
  if (!old || !old.port || !old.token) return
  try {
    await fetch(`http://127.0.0.1:${old.port}/quit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: old.token }), signal: AbortSignal.timeout(2000) })
    await new Promise(res => setTimeout(res, 150))
  } catch (e) { /* nothing listening there */ }
}

function start(port) {
  return new Promise((res, rej) => {
    const s = http.createServer(handle)
    s.once('error', rej)
    s.listen(port, '127.0.0.1', () => res(s))
  })
}

const old = readJson(RECORD)
await takeOver(old)
try { server = await start(old && old.port ? old.port : 0) } catch (e) { server = await start(0) }
const port = server.address().port
mkdirSync(bmuz, { recursive: true })
writeFileSync(RECORD, JSON.stringify({ port, token, pid: process.pid, at: new Date().toISOString() }, null, 2) + '\n')
writeFileSync(PAGE, `// BMUZ Send to Claude (F241): where the sketch page sends its values. Written by sketch-listen.mjs; gone when it stops.\nwindow.BMUZ_SEND = ${JSON.stringify({ port, token })};\n`)
// (the token too: the motor stops this listener with it, never a newer one another window started — F241 review 7)
process.stdout.write(`LISTEN ${JSON.stringify({ port, token })}\n`)
