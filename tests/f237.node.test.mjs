// F237 — Tests written before the build (framework .planning/SPRINT.md): a fresh helper writes the feature's tests from
// the brief and the rulebook only; the engine runs them and records that they fail (tests.red); it locks those files,
// and the proof refuses a build that changed them; a brief with nothing to test skips with tests.skipped.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as E from '../plugin/hooks/engine.js'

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
