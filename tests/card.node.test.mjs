// F247 task 4/6: the card, pure engine (engine.js) — built from the script's own words, read one typed message at a
// time. Muzzy's rules (ROADMAP F247): every question can be answered by typing; a choice is a way to answer by typing
// (its number only points the hint) or a whole answer (number + Enter); nothing answers before Enter; a number may carry
// more words; a way out at any point; the chat box is the answer field.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as E from '../plugin/hooks/engine.js'

const NL = String.fromCharCode(10)
const SCRIPT = E.parseScript([
  '## t.idea · box', '? **Your Idea**', 'What is the game? Half an idea is fine.', 'header: Your idea', 'why: The idea in your words, before anything is decided.',
  '- Tell me about it — hint: Type about the game: what it is, what you love about it',
  '- Share links to my notes — hint: Paste links (Alt+V): Drive, GitHub, or a folder',
  '- Not sure yet — help me find a spark first', '',
  '## t.material · box', '? **Your Material**', 'Anything you already have.', 'header: Your material',
  '- Share links — hint: Paste links (Alt+V): Drive, GitHub, or a folder or file on this PC',
  '- Never mind — no links to share, carry on', '- In this folder — read what I put in this project\'s folder', '',
  '## t.where · box', '? Where should it be playable?', 'header: Holding', 'pick: only', 'many: yes', '- Phone', '- Desktop', '- Tablet', '',
  '## t.styles · box', '? Which style?', 'header: Style', 'pick: only', '- [each styles] {.}', '',
  '## t.check · box', 'show: {lines}', '? Is that right?', 'header: Check', '- Yes', '- Change something — hint: Type what to change', '',
].join(NL))
const card = (ids, slots = {}, opts = {}) => E.cardFrom(ids.map(id => E.renderLine(SCRIPT, id, slots)), { step: 'idea', ...opts })
const typed = (c, ...texts) => texts.reduce((acc, t) => E.cardInput(acc.card, t), { card: c, act: null })

test('the script is in the card format', () => assert.deepEqual([...SCRIPT.problems, ...SCRIPT.cardProblems], []))

test('cardFrom: the card is the engine\'s own words; the first way to answer by typing is pointed at from the start', () => {
  const c = card(['t.idea'])
  assert.equal(c.mode, 'asking')
  assert.equal(c.pointed, 0)
  assert.equal(c.lines[0].question, `**Your Idea**${NL}What is the game? Half an idea is fine.`)
  assert.equal(c.lines[0].why, 'The idea in your words, before anything is decided.')
  assert.deepEqual(c.lines[0].choices.map(x => [x.n, x.label, x.hint ?? null]), [['1', 'Tell me about it', 'Type about the game: what it is, what you love about it'], ['2', 'Share links to my notes', 'Paste links (Alt+V): Drive, GitHub, or a folder'], ['3', 'Not sure yet', null]])
  assert.equal(E.cardPlaceholder(c), 'Type about the game: what it is, what you love about it')
  assert.equal(card(['t.where']).pointed, null)
  assert.match(E.cardPlaceholder(card(['t.where'])), /^Type the numbers/)
})

test('cardInput: close / cancel / stop / not now → closed, nothing sent; the answers are kept', () => {
  for (const w of ['close', 'Cancel', 'stop', 'not now', 'Not now.']) {
    const { card: c, act } = E.cardInput(card(['t.idea', 't.material']), w)
    assert.equal(act.type, 'close', w)
    assert.equal(c.mode, 'closed')
  }
  const r = typed(card(['t.material', 't.where']), '2', 'close')
  assert.deepEqual(r.card.answers[0], { kind: 'pick', labels: ['Never mind'] })
  assert.equal(r.card.mode, 'closed')
  assert.equal(E.cardInput(r.card, 'hello').act.type, 'pass')
})

test('cardInput: 0 skips; a typing choice\'s number alone only points the hint; with words, the words are the answer', () => {
  assert.equal(E.cardInput(card(['t.idea']), '0').act.type, 'skip')
  const p = E.cardInput(card(['t.idea']), '2')
  assert.deepEqual(p.act, { type: 'point', k: 1 })
  assert.equal(E.cardPlaceholder(p.card), 'Paste links (Alt+V): Drive, GitHub, or a folder')
  // (F247 review fix 1: "1 a game about…" reads two ways — choice 1 plus words, or their words — so Claude rules it; his
  // text stays whole. "1: a game…" names the choice clearly: the words are the answer, through it.)
  const w = E.cardInput(card(['t.idea']), '1 a game about cats who run a bakery')
  assert.deepEqual(w.act, { type: 'typed', i: 0, line: 't.idea', text: '1 a game about cats who run a bakery', choice: 'Tell me about it', numbered: { k: 0, labels: ['Tell me about it'], typing: true, more: 'a game about cats who run a bakery' } })
  assert.deepEqual(E.cardInput(card(['t.idea']), '1: a game about cats who run a bakery').act, { type: 'typed', i: 0, line: 't.idea', text: 'a game about cats who run a bakery', choice: 'Tell me about it' })
  assert.equal(w.card.mode, 'reading')
  assert.equal(E.cardPlaceholder(w.card), 'Claude is reading your answer…')
})

test('cardInput: a whole answer is picked in its own words; "2 but only on weekends" keeps the words; a one-question card is done', () => {
  const a = E.cardInput(card(['t.idea']), '3')
  assert.deepEqual(a.act, { type: 'pick', i: 0, line: 't.idea', answer: { kind: 'pick', labels: ['Not sure yet'] } })
  assert.equal(a.card.mode, 'done')
  const b = E.cardInput(card(['t.material']), '2, but there is a GitHub repo later')
  assert.deepEqual(b.act.answer, { kind: 'pick', labels: ['Never mind'], more: 'but there is a GitHub repo later' })
  assert.equal(E.cardShown(b.act.answer), 'Never mind — but there is a GitHub repo later')
  // (F247 review fix 1: with a plain space, on a card that has a typing choice, Claude rules which it is)
  assert.equal(E.cardInput(card(['t.material']), '2 but there is a GitHub repo later').act.numbered.labels[0], 'Never mind')
})

test('cardInput: "1 3" on a pick-any card picks both; 10+ on an [each] card; a number that is no choice is their words', () => {
  const m = E.cardInput(card(['t.where']), '1 3')
  assert.deepEqual(m.act.answer, { kind: 'pick', labels: ['Phone', 'Tablet'] })
  const styles = Array.from({ length: 12 }, (_, k) => `Style ${k + 1}`)
  const s = E.cardInput(card(['t.styles'], { styles }), '11')
  assert.deepEqual(s.act.answer, { kind: 'pick', labels: ['Style 11'] })
  const n = E.cardInput(card(['t.idea']), '4 players, co-op')
  assert.deepEqual(n.act, { type: 'typed', i: 0, line: 't.idea', text: '4 players, co-op', choice: 'Tell me about it' })
  // (a closed card has no typing: plain chat beside it, the card stays)
  assert.equal(E.cardInput(card(['t.where']), 'what do you mean?').act.type, 'chat')
})

test('cardInput: a /command, "bmuz go" and an empty message are never answers', () => {
  for (const w of ['/exit', 'bmuz go', '   ', '']) assert.equal(E.cardInput(card(['t.idea']), w).act.type, 'pass', JSON.stringify(w))
})

test('a group: one card, each answer moves to the next; then the summary, "change 1", and submit', () => {
  let r = typed(card(['t.material', 't.where']), '2')
  assert.equal(r.card.i, 1)
  assert.equal(r.card.mode, 'asking')
  r = typed(r.card, '1 2')
  assert.equal(r.card.mode, 'review')
  assert.equal(E.cardPlaceholder(r.card), 'Type "submit" (or click Submit answers), then Enter')
  assert.deepEqual(E.cardSummary(r.card).map(x => [x.header, x.shown]), [['Your material', 'Never mind'], ['Holding', 'Phone, Desktop']])
  assert.equal(E.cardReceipt(r.card), `My answers:${NL}• Your material: Never mind${NL}• Holding: Phone, Desktop`)
  const ch = E.cardInput(r.card, 'change 1')
  assert.deepEqual(ch.act, { type: 'change', i: 0 })
  assert.equal(ch.card.mode, 'asking')
  assert.equal(ch.card.pointed, 0)
  assert.equal(E.cardInput(r.card, 'submit').act.type, 'submit')
  assert.equal(E.cardInput(r.card, 'Send answers').act.type, 'submit')
  assert.equal(E.cardInput(r.card, 'hmm').act.type, 'chat')
})

test('the journal keeps "q"="label" (deliver.mjs boxPick reads it); his added words go apart, in "more"', () => {
  const c = card(['t.material'])
  const { act } = E.cardInput(c, '2 — but later maybe')
  const text = E.cardAnswerText(c.lines[0], act.answer)
  assert.equal(text, `"**Your Material**${NL}Anything you already have."="Never mind"`)
  // the reader's own match (deliver.mjs boxPick): the question as handed out, then the label and its closing quote
  const asked = `"${c.lines[0].question}"="`
  assert.ok(text.slice(text.lastIndexOf(asked) + asked.length).startsWith('Never mind"'))
  assert.equal(E.cardReceipt(E.cardAnswer(c, 0, act.answer)), 'Never mind — but later maybe')
})

test('a long "show:" doesn\'t fit above the chat box: the card says it is shown in the chat', () => {
  const long = Array.from({ length: 14 }, (_, k) => `Rule ${k + 1}: something`).join(NL)
  const c = card(['t.check'], { lines: long })
  assert.equal(c.lines[0].question, `Is that right?${NL}(shown above, in the chat)`)
  const short = card(['t.check'], { lines: 'Rule 1: one' })
  assert.equal(short.lines[0].question, `Rule 1: one${NL}Is that right?`)
})

test('cardOpen: a step\'s card belongs to the step running now; closed is held, not open', () => {
  const c = card(['t.idea'])
  assert.equal(E.cardOpen({ current: 'idea', card: c }), c)
  assert.equal(E.cardOpen({ current: 'other', card: c }), null)
  const closed = { ...c, mode: 'closed' }
  assert.equal(E.cardOpen({ current: 'idea', card: closed }), null)
  assert.equal(E.cardHeld({ current: 'idea', card: closed }), closed)
  assert.equal(E.cardLeft(closed), 1)
})

// ---- F247 task 6: Ideate through the card, on the real script and pipeline ----
test('Ideate through the card: every box line of the real ideate.json draws as a card — an answer by typing or "pick: only", the step row name fits', async () => {
  const { readFileSync } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const plugin = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin')
  const script = E.parseScript(readFileSync(join(plugin, 'script.md'), 'utf8'))
  const ideate = JSON.parse(readFileSync(join(plugin, 'pipelines', 'ideate.json'), 'utf8'))
  assert.deepEqual(script.cardProblems, [])
  const ids = [...new Set(ideate.steps.flatMap(s => s.lines || []))].filter(id => script.lines[id] && script.lines[id].kind === 'box')
  assert.ok(ids.length >= 8, `ideate box lines: ${ids.length}`)
  let drawn = 0
  for (const id of ids) {
    // (lines that need the game's own slots are drawn with a stand-in for each)
    const want = [...String(JSON.stringify(script.lines[id])).matchAll(/\{(\w+)#?\}/g)].map(m => m[1])
    const slots = Object.fromEntries(want.map(k => [k, ['sketches', 'moments', 'items', 'found'].includes(k) ? [{ name: 'S01 Seeds', question: 'Is it quick?' }] : 'the garden race']))
    const r = E.renderLine(script, id, slots)
    if (r.error) continue
    const card = E.cardFrom([r], { step: 'x' })
    const line = card.lines[0]
    assert.ok(line.choices.length >= 1 && line.choices.length <= E.CARD_EACH_MAX, id)
    assert.ok(line.pickOnly || line.choices.some(c => c.hint !== undefined), `${id}: no way to answer by typing and not "pick: only"`)
    assert.ok(line.header.length <= E.CARD_HEADER_MAX, id)
    assert.ok(E.cardPlaceholder(card), id)
    drawn++
  }
  assert.ok(drawn >= ids.length - 2, `drawn ${drawn} of ${ids.length}`)
  // no step lists Claude Code's question box
  assert.ok(!ideate.steps.some(s => (s.tools || []).includes('AskUserQuestion')))
})
