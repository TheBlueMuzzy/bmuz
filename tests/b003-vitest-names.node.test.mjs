// B003: Develop's proof (sprint.mjs proofProblem) and the bug pipeline (bugs.mjs repro / verify / hits) read each test's
// real name and result from vitest and jest too, not only from node --test. Every Muzzy web game runs vitest, and before
// this fix a vitest run came back as "test 1" … "test n", so no named test ever matched and no feature could be proven.
// The engine now runs vitest with its JSON reporter (and jest with --json) written to a file it reads back.
// Sources: https://vitest.dev/guide/reporters (JSON reporter, outputFile, several reporters at once) and
// https://jestjs.io/docs/cli (--json, --outputFile).
// tests/fixtures/vitest-report/score-4.1.12.json is a real report from vitest 4.1.12 (the turn-based starter's version);
// the live tests run real vitest when a copy is found on this machine (BMUZ_VITEST_MODULES, else the turn-based
// starter's node_modules) and say they were skipped otherwise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as B from '../plugin/scripts/bugs.mjs'
import * as S from '../plugin/scripts/sprint.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const recorded = JSON.parse(readFileSync(join(here, 'fixtures', 'vitest-report', 'score-4.1.12.json'), 'utf8'))
const allPassing = { ...recorded, testResults: recorded.testResults.map(t => ({ ...t, status: 'passed', assertionResults: t.assertionResults.filter(a => a.status === 'passed') })) }

function project(testScript) {
  const dir = mkdtempSync(join(tmpdir(), 'bmuz-b003-'))
  mkdirSync(join(dir, 'tests'))
  mkdirSync(join(dir, '.bmuz'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: testScript } }))
  writeFileSync(join(dir, 'tests/score.test.js'), '// a test file\n')
  return dir
}

test('B003: a vitest or jest project\'s tests run with a JSON report the engine reads; node --test runs as before', () => {
  const v = B.testCommand(project('vitest run'), 'tests/score.test.js')
  assert.deepEqual(v.slice(0, 5), ['npx', '--no-install', 'vitest', 'run', 'tests/score.test.js'])
  assert.ok(v.includes('--reporter=default') && v.includes('--reporter=json') && v.includes(`--outputFile.json=${B.TEST_REPORT}`), v.join(' '))
  const j = B.testCommand(project('jest'), 'tests/score.test.js')
  assert.deepEqual(j, ['npx', '--no-install', 'jest', 'tests/score.test.js', '--json', `--outputFile=${B.TEST_REPORT}`])
  assert.deepEqual(B.testCommand(project('node --test'), 'tests/score.test.js'), [process.execPath, '--test', '--test-reporter=tap', 'tests/score.test.js'])
})

test('B003: the names come from the report — the full name (describe + test) for passing and failing tests alike', () => {
  const argv = B.testCommand(project('vitest run'), 'tests/score.test.js')
  assert.deepEqual(B.passedTests(argv, { exitCode: 0, all: ' Tests  2 passed (2)', report: allPassing }), ['score adds two dice', 'top level works'])
  assert.deepEqual(B.failedTests(argv, { exitCode: 1, all: ' Tests  1 failed | 2 passed (3)', report: recorded }), ['score fails on purpose'])
  assert.equal(B.reproProblem('tests/score.test.js', argv, { exitCode: 1, all: 'AssertionError', out: '', report: recorded }), null)
  // (a file that failed to load: the report names no test, so nothing ran and failed)
  const broken = { testResults: [{ name: '/project/tests/score.test.js', status: 'failed', message: 'SyntaxError: Unexpected token', assertionResults: [] }] }
  assert.match(B.reproProblem('tests/score.test.js', argv, { exitCode: 1, all: 'Test Files  1 failed', out: '', report: broken }), /no test in tests\/score.test.js ran and failed/)
  // jest's report has the same shape (its testResultsProcessor result)
  const jest = { testResults: [{ assertionResults: [{ ancestorTitles: ['turn'], title: 'passes to the next player', fullName: 'turn passes to the next player', status: 'passed' }] }] }
  assert.deepEqual(B.passedTests(['npx', '--no-install', 'jest', 'x', '--json', `--outputFile=${B.TEST_REPORT}`], { exitCode: 0, all: '', report: jest }), ['turn passes to the next player'])
  // node --test is read from its TAP lines, as before
  assert.deepEqual(B.passedTests([process.execPath, '--test'], { exitCode: 0, all: 'ok 1 - every row counts\nok 2 - tests\\x.test.mjs' }), ['every row counts'])
})

test('B003: runIn reads the report the run wrote, and never one left over from an earlier run', () => {
  const dir = project('vitest run')
  writeFileSync(join(dir, 'fake-runner.mjs'), `import { writeFileSync } from 'node:fs'\nif (process.argv[2] === 'write') writeFileSync(${JSON.stringify(B.TEST_REPORT)}, ${JSON.stringify(JSON.stringify(allPassing))})\n`)
  const r = B.runIn(dir, [process.execPath, 'fake-runner.mjs', 'write', `--outputFile.json=${B.TEST_REPORT}`])
  assert.equal(r.exitCode, 0)
  assert.deepEqual(r.report.testResults[0].assertionResults.map(a => a.fullName), ['score adds two dice', 'top level works'])
  assert.equal(existsSync(join(dir, B.TEST_REPORT)), false, 'the report is cleared once read')
  writeFileSync(join(dir, B.TEST_REPORT), JSON.stringify(allPassing))
  assert.equal(B.runIn(dir, [process.execPath, 'fake-runner.mjs', 'skip', `--outputFile.json=${B.TEST_REPORT}`]).report, null)
})

// ---- Live: real vitest ----
const vitestModules = [process.env.BMUZ_VITEST_MODULES, join(homedir(), 'Documents', 'dev', 'framework', 'starters', 'turn-based', 'node_modules')]
  .find(d => d && existsSync(join(d, 'vitest', 'package.json')))
const skip = vitestModules ? false : 'no vitest on this machine (set BMUZ_VITEST_MODULES to a node_modules folder that has it)'

function vitestGame() {
  const dir = project('vitest run')
  // (a link to an installed copy, never removed by this test: a recursive delete could follow it)
  symlinkSync(vitestModules, join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(dir, 'tests/score.test.js'), "import { describe, it, expect } from 'vitest'\ndescribe('score', () => {\n  it('adds two dice', () => { console.log('a test that logs'); expect(1 + 2).toBe(3) })\n})\nit('top level works', () => { expect(true).toBe(true) })\n")
  return dir
}

test('B003 live: Develop proves a vitest game\'s named tests, and names the real tests when one is missing', { skip, timeout: 240000 }, () => {
  const dir = vitestGame()
  const p = S.proofProblem(dir, { tests: [{ rule: 'dice add up', file: 'tests/score.test.js', name: 'adds two dice' }, { rule: 'the top level', file: 'tests/score.test.js', name: 'top level works' }] })
  assert.equal(typeof p, 'object', String(p))
  assert.equal(p.passed, 2)
  const missing = S.proofProblem(dir, { tests: [{ rule: 'a rule', file: 'tests/score.test.js', name: 'no such test' }] })
  assert.match(missing, /the runner reported "score adds two dice", "top level works"/)
  assert.equal(existsSync(join(dir, B.TEST_REPORT)), false)
})

test('B003 live: the bug pipeline sees a vitest test fail by name, and pass by name', { skip, timeout: 240000 }, () => {
  const dir = vitestGame()
  writeFileSync(join(dir, 'tests/b001.test.js'), "import { it, expect } from 'vitest'\nit('B001: every row counts', () => { expect(1).toBe(2) })\n")
  let argv = B.testCommand(dir, 'tests/b001.test.js')
  let ran = B.runIn(dir, argv, 120000)
  assert.equal(ran.exitCode, 1, ran.out)
  assert.deepEqual(B.failedTests(argv, ran), ['B001: every row counts'])
  assert.equal(B.reproProblem('tests/b001.test.js', argv, ran), null)
  writeFileSync(join(dir, 'tests/b001.test.js'), "import { it, expect } from 'vitest'\nit('B001: every row counts', () => { expect(2).toBe(2) })\n")
  argv = B.testCommand(dir, 'tests/b001.test.js')
  ran = B.runIn(dir, argv, 120000)
  assert.equal(ran.exitCode, 0, ran.out)
  assert.deepEqual(B.passedTests(argv, ran), ['B001: every row counts'])
})
