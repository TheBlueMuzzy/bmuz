// F247 proof (2026-12-14): BMUZ draws its own question card above the chat box; the chat box is the answer field.
// Muzzy's picks: 1.a a receipt in the chat in his name, 2.a several questions end on a summary + "Send answers".
// Feedback in three moments: the press (the pick flashes ✓), the receipt (chat line), what's next (the next card).
// Rule (Muzzy 2026-12-14, rounds 3-4): "any time you need an answer from the user, you have to give them the
// opportunity to actually type that in, and the explanation/expectation should be clear" + "don't do multiple steps
// to get 1 piece of info". So a choice is one of two things, never a step:
//   · a WAY TO ANSWER BY TYPING (talk about it, paste links, type the name): its number only points the chat box's
//     hint at it; whatever is typed is the answer. The first one is pointed at from the start, so typing just works.
//   · a WHOLE ANSWER: its number + Enter answers with the choice's own words.
// Type /bmuz-card to show it. Throwaway: the real one goes into the BMUZ engine.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import type { Card, Answer } from '../types'

const card = atom({ plugin: 'bmuz-card', key: 'card' } as const, null, { shape: 'card-4' })

// `hint` = a way to answer by typing (what the chat box tells you to type); no hint = the label is the whole answer.
type Choice = { n: string; label: string; hint?: string }
type Question = { id: string; title: string; q: string; choices: Choice[]; why: string }

const QUESTIONS: Question[] = [
  {
    id: 'idea', title: 'Your Idea',
    q: 'What is the game? What you love about it, anything you remember. Half an idea is fine.',
    choices: [
      { n: '1', label: 'Tell me about it', hint: 'Type about the game: what it is, what you love about it' },
      { n: '2', label: 'Share links to my notes', hint: 'Paste links to your notes (Alt+V): Drive, GitHub, or a folder' },
      { n: '3', label: 'Not sure yet, help me find a spark' },
    ],
    why: 'This is the first thing BMUZ gathers: the idea in your words, before anything is decided.',
  },
  {
    id: 'material', title: 'Your Material',
    q: 'Anything else you already have about the game: rules, sketches, old prototypes.',
    choices: [
      { n: '1', label: 'Share links', hint: 'Paste links (Alt+V): Drive, GitHub, or a folder on this computer' },
      { n: '2', label: 'Nothing to share' },
      { n: '3', label: "Read this project's folder" },
    ],
    why: 'BMUZ reads everything you already have before it suggests anything.',
  },
  {
    id: 'name', title: 'The Name',
    q: 'Does the game have a name? A working title is fine; it can change any time.',
    choices: [
      { n: '1', label: 'Type the name', hint: "Type the game's name" },
      { n: '2', label: 'No name yet, suggest some later' },
    ],
    why: 'A name makes the project easy to talk about; it can change any time.',
  },
]

const FLASH_MS = 900
const firstTyping = (q: Question) => { const k = q.choices.findIndex(ch => ch.hint); return k === -1 ? null : k }
const fresh = (): Card => ({ mode: 'asking', i: 0, answers: [], flash: null, opened: firstTyping(QUESTIONS[0]!), askedBack: 0 })
const short = (s: string, n = 50) => (s.length > n ? `${s.slice(0, n)}…` : s)
const shownAnswer = (a: Answer | null | undefined) => (!a ? '' : a.kind === 'skip' ? '(skipped for now)' : a.text)

// A taken answer is a dropped prompt, and Claude Code leaves a dropped prompt's text in the chat box:
// empty it once the drop has settled, so every answer starts on an empty box (Muzzy, round 5).
async function clearBox($: any) {
  await $.clock.sleep(60)
  await $.prompt.fill({ text: '', mode: 'replace' })
}

let note: string | null = null // hidden words for Claude, attached to the next receipt this mod sends

// One answer for the current question: the press first (a flash), then the card moves to what's next.
async function answer($: any, a: Answer, flash: number | null) {
  const c = await read($, card)
  if (!c || c.mode !== 'asking') return
  if (flash !== null) {
    await update($, card, x => ({ ...x!, flash } as Card))
    await $.clock.sleep(FLASH_MS)
  }
  await update($, card, (x): Card => {
    const answers = [...x!.answers]
    answers[x!.i] = a
    const nextOpen = QUESTIONS.findIndex((_, k) => k > x!.i && !answers[k])
    const firstOpen = QUESTIONS.findIndex((_, k) => !answers[k])
    const i = nextOpen !== -1 ? nextOpen : firstOpen
    return i === -1
      ? { ...x!, answers, flash: null, opened: null, mode: 'review' }
      : { ...x!, answers, flash: null, opened: firstTyping(QUESTIONS[i]!), i }
  })
}

// A number: a way to answer by typing only points the chat box at it; a whole answer counts at once, in its words.
async function choose($: any, k: number) {
  const c = await read($, card)
  if (!c || c.mode !== 'asking') return
  const ch = QUESTIONS[c.i]!.choices[k]!
  if (ch.hint) { await update($, card, x => ({ ...x!, opened: k } as Card)); return }
  await answer($, { kind: 'pick', text: ch.label }, k)
}

async function send($: any) {
  const c = await read($, card)
  if (!c || c.mode !== 'review') return
  await update($, card, x => ({ ...x!, mode: 'sent' } as Card))
  const lines = QUESTIONS.map((q, k) => `• ${q.title}: ${shownAnswer(c.answers[k])}`)
  note = `[BMUZ card proof] These are the creative's answers, sent from the BMUZ card with "Send answers". Reply in two short plain lines: first that you have them, then what BMUZ does next with them (for example: reading the notes they pointed to). No questions. Then end your turn.`
  await $.prompt.submit({ text: `My answers:\n${lines.join('\n')}`, asUser: true })
}

// A click on a choice never answers by itself (round 9, Muzzy: "it shouldn't auto send"): it puts the number in the
// chat box, so more words can follow before Enter. A way to answer by typing also points the hint at itself.
async function pickIntoBox($: any, k: number) {
  const c = await read($, card)
  if (!c || c.mode !== 'asking') return
  const ch = QUESTIONS[c.i]!.choices[k]!
  if (ch.hint) { await update($, card, x => ({ ...x!, opened: k } as Card)); return }
  await $.prompt.fill({ text: `${ch.n} `, mode: 'replace' })
}

// Typed "submit" arrives inside a prompt.submit hook, which can't submit a prompt itself (it would wait on its own
// turn): send once the typed one has been dropped.
async function sendLater($: any) {
  await $.clock.sleep(120)
  await send($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'bmuz-card', description: 'F247 proof: show the BMUZ question card' })
    return next(e)
  })

  on('command.run', { command: 'bmuz-card' }, async $ => {
    await update($, card, () => fresh())
    return { text: 'The BMUZ card is above the chat box.' }
  })

  on('prompt.submit', async ($, e, next) => {
    const origin = (e as any).origin
    // The receipt this mod sent: attach the hidden words for Claude.
    if (origin?.kind === 'plugin' && origin?.name === 'bmuz-card' && note) {
      const words = note
      note = null
      return next({ ...e, context: [...((e as any).context ?? []), words] })
    }
    const c = await read($, card)
    // typed by the person = origin absent or 'composer' (PromptOrigin); everything else passes untouched
    if (!c || (origin && origin.kind !== 'composer')) return next(e)
    const text = String(e.text).trim()
    if (text.startsWith('/')) return next(e) // a command is never an answer
    // a way out at any point: the card goes, nothing is sent (the real BMUZ keeps the answers; "bmuz go" reopens it)
    if (c.mode !== 'sent' && /^(close|cancel|stop|not now)$/i.test(text)) {
      await update($, card, () => null)
      void clearBox($)
      return { drop: 'Card closed. Nothing was sent.' }
    }
    if (c.mode === 'review') {
      if (/^(submit|send)( answers)?$/i.test(text)) { void sendLater($); void clearBox($); return { drop: 'Submitting your answers…' } }
      return next(e)
    }
    if (c.mode !== 'asking') return next(e)
    const q = QUESTIONS[c.i]!
    if (/\?\s*$/.test(text)) {
      await update($, card, x => ({ ...x!, askedBack: x!.askedBack + 1 } as Card))
      return next({ ...e, text: `${e.text}\n\n[BMUZ card proof: this was asked back about the card "${q.title}", not an answer. Answer it briefly; the card stays up waiting for the real answer. Then end your turn.]` })
    }
    if (text === '0') { void answer($, { kind: 'skip', text: '' }, null); void clearBox($); return { drop: `Skipped "${q.title}" for now.` } }
    // A number with more words after it (round 9, Muzzy: "what if I wanted to type a number, but provide more
    // information?"): the choice plus his words. A whole answer keeps its words and adds his; a way to answer by
    // typing takes his words as the answer.
    const more = /^(\d)(?:\s*[.:,)\-–—]\s*|\s+)([\s\S]+)$/.exec(text)
    const km = more ? q.choices.findIndex(ch => ch.n === more[1]) : -1
    if (more && km !== -1) {
      const ch = q.choices[km]!
      const extra = more[2]!.trim()
      void answer($, ch.hint ? { kind: 'typed', text: extra } : { kind: 'pick', text: `${ch.label}. ${extra}` }, km)
      void clearBox($); return { drop: `${ch.n}: ${ch.label} + your words` }
    }
    const k = q.choices.findIndex(ch => ch.n === text)
    if (k !== -1) {
      const ch = q.choices[k]!
      void choose($, k)
      void clearBox($); return { drop: ch.hint ? `${ch.n}: ${ch.label}. Now type below.` : `${ch.n}: ${ch.label}` }
    }
    void answer($, { kind: 'typed', text }, null)
    void clearBox($); return { drop: `Saved for "${q.title}": ${short(text, 60)}` }
  })

  on('ui.render', { component: 'Placeholder' }, async ($, e, next) => {
    const c = await read($, card)
    if (!c || c.mode === 'sent') return next(e)
    let text = 'Type "submit", or click Submit answers'
    if (c.mode === 'asking') {
      const q = QUESTIONS[c.i]!
      text = c.opened !== null ? q.choices[c.opened]!.hint! : 'Type a number (and more words if you like), then Enter'
    }
    return next({ ...e, props: { ...e.props, text } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const c = await read($, card)
    if (!c || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)

    if (c.mode === 'sent') {
      return (
        <Box>
          <Text color="green">✓ Answers sent · BMUZ takes it from here  </Text>
          <Button key="again" label="Start over" onPress={() => update($, card, () => fresh())} />
          <Text> </Text>
          <Button key="close" label="Close" onPress={() => update($, card, () => null)} />
        </Box>
      )
    }

    // The step row: ✓ answered · ● now · ○ still to come
    const steps = (
      <Box>
        {QUESTIONS.map((q, k) => {
          const done = !!c.answers[k]
          const now = c.mode === 'asking' && k === c.i
          return (
            <Text key={`step:${q.id}`} color={now ? 'cyan' : done ? 'green' : undefined} bold={now} dimColor={!now && !done}>
              {done ? '✓' : now ? '●' : '○'} {q.title}{k < QUESTIONS.length - 1 ? '  ·  ' : ''}
            </Text>
          )
        })}
        <Text>     </Text>
        <Button key="close-card" plain dimColor label="✕ close (nothing is sent)" onPress={() => update($, card, () => null)} />
      </Box>
    )

    if (c.mode === 'review') {
      return (
        <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
          {steps}
          <Text> </Text>
          <Text bold>Check your answers. Nothing goes to BMUZ until you submit.</Text>
          {QUESTIONS.map((q, k) => (
            <Box key={`sum:${q.id}`}>
              <Text color="green">✓ {q.title}: </Text>
              <Text>{short(shownAnswer(c.answers[k]))}  </Text>
              <Button key={`change:${q.id}`} plain dimColor label="change" onPress={() => update($, card, x => ({ ...x!, mode: 'asking', i: k, opened: firstTyping(q) } as Card))} />
            </Box>
          ))}
          <Text> </Text>
          <Box>
            <Button key="submit" plain label="Submit answers" onPress={() => send($)}>
              <Text backgroundColor="green" color="black" bold> Submit answers </Text>
            </Button>
            <Text dimColor>  or type "submit"</Text>
          </Box>
        </Box>
      )
    }

    const q = QUESTIONS[c.i]!
    const prev = c.i > 0 ? c.answers[c.i - 1] : null
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        {steps}
        {prev ? <Text dimColor>✓ {QUESTIONS[c.i - 1]!.title}: {short(shownAnswer(prev))}</Text> : null}
        <Text> </Text>
        <Text color="cyan" bold>{q.title}</Text>
        <Text>{q.q}</Text>
        <Text> </Text>
        {q.choices.map((ch, k) => {
          const picked = c.flash === k
          const faded = c.flash !== null && !picked
          const pointed = c.flash === null && c.opened === k
          return (
            <Box key={`row:${q.id}:${ch.n}`}>
              {picked
                ? <Text color="green" bold>✓ {ch.n}: {ch.label}</Text>
                : <Button key={`pick:${q.id}:${ch.n}`} plain dimColor={faded} label={ch.label} onPress={() => pickIntoBox($, k)}>
                    <Text color="cyan">{ch.n}: </Text>{ch.label}
                  </Button>}
              {pointed ? <Text color="yellow" bold>   ← type it in the chat box below</Text> : null}
            </Box>
          )
        })}
        <Text> </Text>
        <Box>
          <Text dimColor>0 skip for now · ask me anything about it · </Text>
          <Button key="why" plain label="What's this for?" onPress={() => $.prompt.submit({ text: `[BMUZ card proof] The creative clicked "What's this for?" on the card "${q.title}". Tell them in one or two plain lines what this question is for: ${q.why} Say the card is still waiting. Then end your turn.` })}>
            <Text backgroundColor="cyan" color="black"> What's this for? </Text>
          </Button>
          {c.askedBack ? <Text dimColor>  · still waiting (you asked back {c.askedBack}×)</Text> : null}
        </Box>
      </Box>
    )
  })
}
