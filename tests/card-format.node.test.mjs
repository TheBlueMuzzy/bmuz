// F247 task 2: the card line format (docs/card-format.md) and its check, cardLineProblems. Runs without Claude.
// Muzzy 2026-12-14: "any time you need an answer from the user, you have to give them the opportunity to actually type
// that in, and the explanation/expectation should be clear" + "don't do multiple steps to get 1 piece of info".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../plugin/hooks/engine.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const NL = String.fromCharCode(10)
const card = (id, body) => `## ${id} · box${NL}${body.join(NL)}${NL}`
const parse = (...cards) => E.parseScript(cards.join(NL))
const problemsOf = (...cards) => parse(...cards).cardProblems

test('the format: "hint:" makes a way to answer by typing; "pick: only" and "why:" are read; the header may be 24 long', () => {
  const s = parse(card('x.idea', [
    '? **Your Idea**',
    'Tell me about your game: what it is, what you love about it.',
    'header: Your idea in a few words',
    'why: This is the first thing BMUZ gathers: the idea in your words.',
    '- Tell me about it — hint: Type about the game: what it is, what you love about it',
    '- Share links to my notes — hint: Paste links (Alt+V): Drive, GitHub, or a folder',
    '- Not sure yet — help me find a spark first',
  ]), card('x.scope', ['? Must, should, could or won\'t?', 'header: Scope', 'pick: only', '- Must', '- Should', '- Could', '- Won\'t']))
  assert.deepEqual(s.problems, [])
  const b = s.lines['x.idea'].box
  assert.equal(b.question, `**Your Idea**${NL}Tell me about your game: what it is, what you love about it.`)
  assert.equal(b.header, 'Your idea in a few words')
  assert.equal(b.why, 'This is the first thing BMUZ gathers: the idea in your words.')
  assert.deepEqual(b.options[0], { label: 'Tell me about it', description: '', hint: 'Type about the game: what it is, what you love about it' })
  assert.deepEqual(b.options[2], { label: 'Not sure yet', description: 'help me find a spark first' })
  assert.equal(!!b.pickOnly, false)
  assert.equal(s.lines['x.scope'].box.pickOnly, true)
  assert.deepEqual(s.cardProblems, [])
})

test('the format: a header over 24, and more than 9 choices before [each], are refused', () => {
  const long = parse(card('x.long', ['? Q', 'header: A header far longer than it fits', '- Tell me — hint: Type it']))
  assert.match(long.problems.join(), /"header:" of 24 characters at most/)
  const nine = Array.from({ length: 9 }, (_, i) => `- C${i + 1}`)
  assert.deepEqual(parse(card('x.nine', ['? Q', 'header: H', 'pick: only', ...nine])).problems, [])
  assert.match(parse(card('x.ten', ['? Q', 'header: H', 'pick: only', ...nine, '- C10'])).problems.join(), /more than 9 choices/)
  // an [each] choice makes one per item, counted when the card is drawn (20 at most), not here
  assert.deepEqual(parse(card('x.each', ['? Q', 'header: H', 'pick: only', ...nine.slice(0, 8), '- [each styles] {.}'])).problems, [])
})

test('rule (a): a choice that is a step ("next, tell me…") is refused: make it a way to answer by typing', () => {
  const p = problemsOf(card('x.ok', ['? Is it right?', 'header: Check', '- Yes', '- Change something — next, tell me what']))
  assert.equal(p.length, 2)
  assert.match(p[0], /card "x\.ok": the choice "Change something — next, tell me what" is a step/)
  assert.match(p[1], /no way to answer by typing/)
  assert.deepEqual(problemsOf(card('x.ok', ['? Is it right?', 'header: Check', '- Yes', '- Change something — hint: Type what to change'])), [])
})

test('rule (b): a whole answer that stands in for typing is refused', () => {
  for (const o of ['- I\'ll paste it — then you read it', '- It\'s in my notes — read what I share next instead', '- Type it here', '- Write my own — in my own words', '- Something — tell me what you want instead']) {
    const p = problemsOf(card('x.b', ['? Q', 'header: H', '- Tell me — hint: Type it', o]))
    assert.equal(p.length, 1, o)
    assert.match(p[0], /stands in for typing but is a whole answer/, o)
  }
})

test('rule (c): Claude Code\'s own stand-ins ("Type something", "Chat about this", "Other") are refused', () => {
  for (const o of ['- Type something', '- Chat about this', '- Other', '- Something else.']) {
    const p = problemsOf(card('x.c', ['? Q', 'header: H', '- Tell me — hint: Type it', o]))
    assert.equal(p.length, 1, o)
    assert.match(p[0], /Claude Code's built-in box/, o)
  }
})

test('rule (d): a card with no way to answer by typing must say "pick: only"; "pick: only" with one is refused', () => {
  assert.match(problemsOf(card('x.d', ['? Q', 'header: H', '- Yes', '- No'])).join(), /no way to answer by typing/)
  assert.deepEqual(problemsOf(card('x.d', ['? Q', 'header: H', 'pick: only', '- Yes', '- No'])), [])
  assert.match(problemsOf(card('x.d', ['? Q', 'header: H', 'pick: only', '- Yes', '- Other — hint: Type it'])).join(), /"pick: only" with a way to answer by typing/)
})

test('rule (e): a hint fits the chat box\'s one line (70 characters); an empty hint is refused', () => {
  const long = `Type ${'a'.repeat(70)}`
  assert.match(problemsOf(card('x.e', ['? Q', 'header: H', `- Tell me — hint: ${long}`])).join(), /75 characters; the chat box shows 70 at most/)
  assert.match(problemsOf(card('x.e', ['? Q', 'header: H', '- Tell me — hint:'])).join(), /with nothing after it/)
})

test('rule (f), the ideate.material regression kept forever: links are never a whole answer; "no links" is', () => {
  const before = card('ideate.material', ['? **Your Material**', 'Links to anything you have.', 'header: Material', '- Tell me — hint: Type it', '- Share my links — Drive or GitHub'])
  assert.match(problemsOf(before).join(), /about links or pasting, but is a whole answer/)
  const after = card('ideate.material', ['? **Your Material**', 'Links to anything you have.', 'header: Material',
    '- Share links — hint: Paste links (Alt+V): Drive, GitHub, or a folder or file on this PC',
    '- Never mind — no links to share, carry on',
    '- In this folder — read what I put in this project\'s folder'])
  assert.deepEqual(problemsOf(after), [])
})

test('the rule is listed for the real script while it is rewritten (CARD_RULES_ON false), and refused once it is on', () => {
  const real = E.parseScript(readFileSync(join(here, '..', 'plugin', 'script.md'), 'utf8'))
  assert.ok(Array.isArray(real.cardProblems))
  if (E.CARD_RULES_ON) assert.deepEqual(real.cardProblems, [])
  else assert.deepEqual(real.problems.filter(p => /^card "/.test(p)), [])
})
