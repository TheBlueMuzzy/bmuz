// F237 — Tests written before the build (framework .planning/SPRINT.md): a fresh helper writes the feature's tests from
// the brief and the rulebook only; the engine runs them and records that they fail (tests.red); it locks those files,
// and the proof refuses a build that changed them; a brief with nothing to test skips with tests.skipped.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'
import * as S from '../plugin/scripts/sprint.mjs'

test('F237 task 2: the test writer\'s step is protected "tests": it may write new test files only — no code, no existing test changed', () => {
  assert.equal(E.protectProblem('tests/F01-seeds.test.mjs', null, 'test(1)', 'tests'), null)
  assert.match(E.protectProblem('src/garden.js', null, 'export const x = 1', 'tests'), /writes tests only/)
  assert.match(E.protectProblem('content/tuning/garden.json', '{}', '{"a":1}', 'tests'), /writes tests only/)
  assert.match(E.protectProblem('tests/turn.test.mjs', 'test(1)', 'test(2)', 'tests'), /existing test/)
  // (what protect: true refuses still holds)
  assert.match(E.protectProblem('.planning/SPRINT.md', 'x', 'y', 'tests'), /plan file/)
  // (a builder's protect: true is as it was: code and new or changed tests go through)
  assert.equal(E.protectProblem('src/garden.js', null, 'x'), null)
  assert.equal(E.protectProblem('tests/turn.test.mjs', 'test(1)', 'test(2)'), null)
  // the pipeline format takes "tests" as well as true / false
  const pipe = protect => ({ id: 'p', version: 1, steps: [{ id: 'f', kind: 'flow', needs: [], workflow: 'bmuz:build-flow', agentTools: ['Read'], protect }] })
  assert.deepEqual(E.checkPipeline(pipe('tests')), [])
  assert.match(E.checkPipeline(pipe('code')).join(' '), /"protect" must be true, false or "tests"/)
})

// ---- task 3: the engine runs the test writer's tests (red), locks them, and the proof refuses a build that changed them ----
const here = fileURLToPath(new URL('.', import.meta.url))
const plugin = join(here, '..', 'plugin')
const script = E.parseScript(readFileSync(join(plugin, 'script.md'), 'utf8'))
const NOW = new Date('2026-12-01T10:05:00')
const read = (dir, f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null)
const put = (dir, f, text) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text) }
const journal = (dir, rows) => writeFileSync(join(dir, '.bmuz/journal.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')
const state = (dir, s) => writeFileSync(join(dir, '.bmuz/state.json'), JSON.stringify({ pipeline: 'develop', finished: [], results: {}, retries: {}, ...s }, null, 2))
const card = id => ({ id, see: `you see ${id} work`, done: `${id} works by the rulebook`, notYet: 'animations', needs: 'nothing', tasks: [1, 2, 3].map(i => ({ who: '🤖', text: `task ${i} of ${id}` })), check: `node --test proves ${id}` })
function building() {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-f237-'))
  cpSync(join(here, 'fixtures', 'garden-designed'), dir, { recursive: true })
  mkdirSync(join(dir, '.bmuz'), { recursive: true })
  S.propose(dir)
  state(dir, { resultsBy: { plan: { features: [card('F01'), card('F02')], goal: 'a turn' } } })
  S.planWrite(dir, script, NOW)
  state(dir, { pipeline: 'feature', given: { feature: 'F01' } })
  S.featureStart(dir, script, NOW)
  return dir
}
const HEAD = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"
// a rule whose function the feature will add (not there yet), and one checked by an assertion that fails today
const T_MISSING = HEAD + "import { passTurn } from '../src/garden.js'\ntest('F01 the turn passes to the other player', () => { assert.equal(passTurn({ turn: 0 }).turn, 1) })\n"
const T_ASSERT = HEAD + "import { newGame } from '../src/garden.js'\ntest('F01 a new game starts with a dealt hand', () => { assert.ok(newGame().players[0].hand.length > 0) })\n"
const WROTE = { tests: [
  { rule: 'the turn passes', file: 'tests/F01-turn.test.mjs', name: 'F01 the turn passes to the other player' },
  { rule: 'a hand is dealt', file: 'tests/F01-hand.test.mjs', name: 'F01 a new game starts with a dealt hand' },
], files: ['tests/F01-turn.test.mjs', 'tests/F01-hand.test.mjs'] }
const wrote = (dir, r) => journal(dir, [{ ev: 'step.start', step: 'tests' }, { ev: 'flow.result', step: 'tests', result: r }])
const setType = (dir, type) => { const rec = S.readRecord(dir); rec.features.find(x => x.id === 'F01').type = type; writeFileSync(join(dir, S.RECORD), JSON.stringify(rec, null, 2)) }
// the files the tests step's own calls wrote, as the engine records them (.bmuz/own.json)
const owned = (dir, files) => writeFileSync(join(dir, '.bmuz/own.json'), JSON.stringify({ steps: { tests: Object.fromEntries(files.map(f => [f, { after: E.textSha(read(dir, f)), keys: null, created: true }])) } }))

test('F237 task 3: red — the test writer\'s tests run and fail (an assertion, or code not written yet); recorded, listed for the builder, locked', () => {
  const dir = building()
  put(dir, 'tests/F01-turn.test.mjs', T_MISSING)
  put(dir, 'tests/F01-hand.test.mjs', T_ASSERT)
  wrote(dir, WROTE)
  const r = S.red(dir, NOW)
  assert.equal(r.red.length, 2)
  const turn = r.red.find(t => t.file === 'tests/F01-turn.test.mjs')
  assert.match(turn.why, /isn't written yet/)
  assert.match(turn.why, /passTurn/)
  const hand = r.red.find(t => t.file === 'tests/F01-hand.test.mjs')
  assert.match(hand.why, /failed/)
  // the journal line the engine writes from the check's last line
  assert.equal(r.journal.ev, 'tests.red')
  assert.deepEqual(r.journal.tests.map(t => t.name).sort(), WROTE.tests.map(t => t.name).sort())
  // locked: the record holds each file's fingerprint
  const f = S.readRecord(dir).features.find(x => x.id === 'F01')
  assert.deepEqual(Object.keys(f.locked).sort(), ['tests/F01-hand.test.mjs', 'tests/F01-turn.test.mjs'])
  assert.equal(f.locked['tests/F01-turn.test.mjs'], E.textSha(T_MISSING))
  // the builder and the reviewer read them as the spec
  assert.match(read(dir, S.LOCKED), /F01 the turn passes to the other player/)
  assert.match(read(dir, S.LOCKED), /tests\/F01-hand\.test\.mjs/)
})

test('F237 task 3: not red — a test that passes before the build, a syntax error in the test itself, a named test that never ran, a file that is not a test; nothing and no reason', () => {
  const dir = building()
  put(dir, 'tests/F01-turn.test.mjs', T_MISSING)
  put(dir, 'tests/F01-hand.test.mjs', HEAD + "test('F01 a new game starts with a dealt hand', () => { assert.ok(true) })\n")
  wrote(dir, WROTE)
  assert.throws(() => S.red(dir, NOW), /"F01 a new game starts with a dealt hand" passes before anything is built/)
  put(dir, 'tests/F01-hand.test.mjs', HEAD + "test('F01 a new game starts with a dealt hand', () => { if ( })\n")
  assert.throws(() => S.red(dir, NOW), /tests\/F01-hand\.test\.mjs has a syntax error/)
  put(dir, 'tests/F01-hand.test.mjs', T_ASSERT)
  wrote(dir, { tests: [WROTE.tests[1], { rule: 'x', file: 'tests/F01-hand.test.mjs', name: 'F01 not a test in the file' }] })
  assert.throws(() => S.red(dir, NOW), /"F01 not a test in the file" didn't run/)
  wrote(dir, { tests: [{ rule: 'x', file: 'src/garden.js', name: 'F01 x' }] })
  assert.throws(() => S.red(dir, NOW), /src\/garden\.js isn't a test file/)
  wrote(dir, { tests: [] })
  assert.throws(() => S.red(dir, NOW), /no tests, and no "none"/)
  // nothing locked by a red that was refused
  assert.deepEqual(S.readRecord(dir).features.find(x => x.id === 'F01').locked, {})
})

test('F237 task 3: a brief with nothing to test (look/feel only) skips the step and says so (tests.skipped)', () => {
  const dir = building()
  wrote(dir, { tests: [], none: 'only how the sprout looks when it grows' })
  // (fix 4: the writer alone can't decide there is nothing to test — F01 is a 🧱 feature, it builds rules)
  assert.throws(() => S.red(dir, NOW), /F01 is a 🧱 feature: it builds rules/)
  // a ✨ feature (polish: how it looks and feels) may have none
  setType(dir, '✨')
  const r = S.red(dir, NOW)
  assert.deepEqual(r.red, [])
  assert.deepEqual(r.journal, { ev: 'tests.skipped', why: 'only how the sprout looks when it grows' })
  assert.match(read(dir, S.LOCKED), /No tests were written before the build: only how the sprout looks/)
  // the command line hands the journal line back as its last line
  wrote(dir, { tests: [], none: 'only the look' })
  const cli = spawnSync(process.execPath, [join(plugin, 'scripts', 'sprint.mjs'), 'red'], { cwd: dir, encoding: 'utf8' })
  assert.equal(cli.status, 0, cli.stdout + cli.stderr)
  const last = cli.stdout.trim().split('\n').pop()
  assert.deepEqual(JSON.parse(last), { journal: { ev: 'tests.skipped', why: 'only the look' } })
  assert.deepEqual(E.journalFrom({ id: 'tests' }, cli.stdout), [{ ev: 'tests.skipped', step: 'tests', why: 'only the look' }])
})

test('F237 task 3: the engine journals a check\'s line only under the step\'s own name (tests.red from the tests step), never one of its own events', () => {
  assert.deepEqual(E.journalFrom({ id: 'tests' }, 'ok\n{"journal": {"ev": "tests.red", "tests": [{"name": "F01 x"}]}}'), [{ ev: 'tests.red', step: 'tests', tests: [{ name: 'F01 x' }] }])
  assert.deepEqual(E.journalFrom({ id: 'tests' }, '{"journal": {"ev": "step.done"}}'), [])
  assert.deepEqual(E.journalFrom({ id: 'build' }, '{"journal": {"ev": "tests.red"}}'), [])
  assert.deepEqual(E.journalFrom({ id: 'tests' }, 'no json here'), [])
  assert.deepEqual(E.journalFrom({ id: 'tests' }, '{"journal": {"ev": "tests.red", "step": "build"}}'), [{ ev: 'tests.red', step: 'tests' }])
})

test('F237 task 3: the proof — the locked tests must pass now, and a build that changed one is refused; new tests of the builder\'s own are fine', () => {
  const dir = building()
  put(dir, 'tests/F01-turn.test.mjs', T_MISSING)
  put(dir, 'tests/F01-hand.test.mjs', T_ASSERT)
  wrote(dir, WROTE)
  S.red(dir, NOW)
  const built = { tests: [{ rule: 'the turn passes', file: 'tests/F01-extra.test.mjs', name: 'F01 passing twice comes back' }], changed: ['you can pass the turn'], try: 'pass' }
  const result = () => journal(dir, [{ ev: 'flow.result', step: 'tests', result: WROTE }, { ev: 'flow.result', step: 'build', result: built }])
  // the builder builds passTurn and adds a test of its own, but leaves the dealt hand unbuilt: a locked test still fails
  const garden = read(dir, 'src/garden.js')
  put(dir, 'src/garden.js', garden + '\nexport function passTurn(g) { return { ...g, turn: 1 - g.turn } }\n')
  put(dir, 'tests/F01-extra.test.mjs', HEAD + "import { passTurn } from '../src/garden.js'\ntest('F01 passing twice comes back', () => { assert.equal(passTurn(passTurn({ turn: 0 })).turn, 0) })\n")
  result()
  assert.throws(() => S.prove(dir, script, NOW), /tests\/F01-hand\.test\.mjs fails/)
  // it "fixes" that by changing the locked test: refused
  put(dir, 'tests/F01-hand.test.mjs', T_ASSERT.replace('> 0', '>= 0'))
  assert.throws(() => S.prove(dir, script, NOW), /changed tests\/F01-hand\.test\.mjs.*locked/)
  // put back, and the rule built: proven, the locked tests among the proof's
  put(dir, 'tests/F01-hand.test.mjs', T_ASSERT)
  put(dir, 'src/garden.js', garden.replace('hand: []', 'hand: [seeds[0]]') + '\nexport function passTurn(g) { return { ...g, turn: 1 - g.turn } }\n')
  const proof = S.prove(dir, script, NOW)
  assert.deepEqual(proof.tests.map(t => t.name).sort(), ['F01 a new game starts with a dealt hand', 'F01 passing twice comes back', 'F01 the turn passes to the other player'])
  // a new feature run starts unlocked
  S.featureStart(dir, script, NOW)
  assert.deepEqual(S.readRecord(dir).features.find(x => x.id === 'F01').locked, {})
  assert.equal(read(dir, S.LOCKED), '')
})

test('F237 task 3: feature.json — the tests step comes before the build: build-flow "tests", protected "tests", no run tool, sent back once, its check is sprint.mjs red', () => {
  const FEAT = JSON.parse(readFileSync(join(plugin, 'pipelines', 'feature.json'), 'utf8'))
  const ids = FEAT.steps.map(s => s.id)
  assert.equal(ids.indexOf('tests'), ids.indexOf('start') + 1)
  const t = FEAT.steps.find(s => s.id === 'tests')
  assert.equal(t.kind, 'flow')
  assert.equal(t.workflow, 'bmuz:build-flow')
  assert.equal(t.args.mode, 'tests')
  assert.equal(t.protect, 'tests')
  assert.equal(t.retries, 1)
  assert.deepEqual(t.needs, ['start'])
  assert.ok(!t.agentTools.includes(E.RUN_TOOL) && !t.agentTools.includes('Bash'))
  assert.ok(t.agentTools.includes('StructuredOutput') && t.agentTools.includes('Write'))
  assert.deepEqual(t.done.run.slice(-1), ['red'])
  assert.deepEqual(FEAT.steps.find(s => s.id === 'build').needs, ['tests'])
  assert.deepEqual(E.checkPipeline(FEAT), [])
})

// ---- the fix pass (a fresh review of F237) ----
test('F237 fix 1: why red refused the tests reaches the test writer on its retry (.bmuz/develop/tests-tries.md, like the builder\'s tries.md); a new feature run starts it empty', () => {
  const dir = building()
  put(dir, 'tests/F01-hand.test.mjs', HEAD + "test('F01 a new game starts with a dealt hand', () => { assert.ok(true) })\n")
  wrote(dir, { tests: [WROTE.tests[1]] })
  assert.throws(() => S.red(dir, NOW), /passes before anything is built/)
  assert.match(read(dir, S.TESTS_TRIES), /^Try 1 failed the engine's check: "F01 a new game starts with a dealt hand" passes before anything is built/)
  assert.throws(() => S.red(dir, NOW))
  assert.match(read(dir, S.TESTS_TRIES), /\nTry 2 failed the engine's check: /)
  S.featureStart(dir, script, NOW)
  assert.equal(read(dir, S.TESTS_TRIES), '')
})

test('F237 fix 2: every file the tests step wrote is locked — a helper its test imports too — and a build that changed one is refused', () => {
  const dir = building()
  put(dir, 'tests/helpers/F01-deal.mjs', 'export const dealt = g => g.players[0].hand.length\n')
  put(dir, 'tests/F01-hand.test.mjs', HEAD + "import { newGame } from '../src/garden.js'\nimport { dealt } from './helpers/F01-deal.mjs'\ntest('F01 a new game starts with a dealt hand', () => { assert.ok(dealt(newGame()) > 0) })\n")
  owned(dir, ['tests/F01-hand.test.mjs', 'tests/helpers/F01-deal.mjs'])
  wrote(dir, { tests: [WROTE.tests[1]] })
  S.red(dir, NOW)
  assert.deepEqual(Object.keys(S.readRecord(dir).features.find(x => x.id === 'F01').locked).sort(), ['tests/F01-hand.test.mjs', 'tests/helpers/F01-deal.mjs'])
  assert.match(read(dir, S.LOCKED), /tests\/helpers\/F01-deal\.mjs/)
  // the builder "passes" the locked test by changing its helper: refused
  put(dir, 'tests/helpers/F01-deal.mjs', 'export const dealt = () => 1\n')
  journal(dir, [{ ev: 'flow.result', step: 'tests', result: { tests: [WROTE.tests[1]] } }, { ev: 'flow.result', step: 'build', result: { tests: [], changed: ['x'] } }])
  assert.throws(() => S.prove(dir, script, NOW), /changed tests\/helpers\/F01-deal\.mjs.*locked/)
})

test('F237 fix 3: a file that can\'t load yet (code not written) is red only for the names it really holds — a claimed name not in the file is refused', () => {
  const dir = building()
  put(dir, 'tests/F01-turn.test.mjs', T_MISSING)
  wrote(dir, { tests: [WROTE.tests[0], { rule: 'x', file: 'tests/F01-turn.test.mjs', name: 'F01 a name that is nowhere in the file' }] })
  assert.throws(() => S.red(dir, NOW), /"F01 a name that is nowhere in the file" isn't in tests\/F01-turn\.test\.mjs/)
  wrote(dir, { tests: [WROTE.tests[0]] })
  assert.equal(S.red(dir, NOW).red.length, 1)
})

test('F237 fix 5: a step the run already went past (a finished step needs it) — a feature built before F237 reaching the new tests step — is found, so the engine skips it', () => {
  const FEAT = JSON.parse(readFileSync(join(plugin, 'pipelines', 'feature.json'), 'utf8'))
  const tests = FEAT.steps.find(s => s.id === 'tests')
  assert.deepEqual(E.passedBy(FEAT, { finished: ['start', 'build', 'review'] }, tests), ['build'])
  assert.deepEqual(E.passedBy(FEAT, { finished: ['start'] }, tests), [])
  assert.deepEqual(E.passedBy(FEAT, { finished: ['start', 'tests', 'build'] }, FEAT.steps.find(s => s.id === 'review')), [])
})

test('F237 fix 6: a done-check\'s journal line can\'t set the engine\'s own time or session', () => {
  assert.deepEqual(E.journalFrom({ id: 'tests' }, '{"journal": {"ev": "tests.red", "t": 1, "session": "fake", "tests": []}}'), [{ ev: 'tests.red', step: 'tests', tests: [] }])
})
