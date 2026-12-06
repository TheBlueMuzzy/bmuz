export const meta = {
  name: 'sketch-flow',
  description: 'Design sketches (the script\'s 3.1 and 3.7): one fresh helper per sketch builds its page from the /sketch starter (knobs, 3 presets, "Copy values for Claude"), a numbers question gets a simulation instead; or, for Look & Sound, the look sketches side by side at real phone size. They decide nothing',
  whenToUse: 'Started by the BMUZ engine in the design pipeline; args { plan, dir } (sketches) or { mode: "look", looks, refs, game, out }',
  phases: [{ title: 'Build', detail: 'one helper per sketch, each alone, writing only its own file' }],
}

// The design: the approved script's 3.1 Variation Sketches ("each sketch is built … and added as a tab on the project
// page"; "a question about numbers or odds gets a simulation or the math instead of a sketch") and 3.7 Look & Sound
// ("look sketches, side by side at real phone size"). Rules from the /sketch skill: start from the starter, keep its
// sketch kit (knobs panel, presets, "Copy values for Claude", the help lines and number boxes); one mechanic per
// sketch (GMTK); decide how you'll know before building (Schell). The pages were copied from the starter by
// design.mjs sketch-prep; each helper changes only its own file.

let a = args
if (typeof a === 'string') { try { a = JSON.parse(a) } catch (e) { a = {} } }
a = a || {}
const text = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const list = v => (Array.isArray(v) ? v : v ? [v] : [])
const safe = (p, ext) => typeof p === 'string' && p.endsWith(ext) && !/^[\/\\]|^[A-Za-z]:|\\/.test(p) &&
  p.split('/').every(x => x && x !== '..' && x !== '.') && p.split('/')[0].toLowerCase() !== '.bmuz'
const dir = safe(`${a.dir || ''}/x.html`, '.html') ? a.dir : '.planning/research/sketches'
// (the same names design.mjs sketch-prep gave the files)
const slug = s => text(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sketch'
const RULES = [
  'Rules:',
  '- Change only the one file named here. Plain HTML, CSS and JavaScript in that one file; nothing loaded from the network.',
  '- The person who plays it is a game designer, not an engineer: on-screen words are short and plain.',
  '- Use the Read tool, then the Write tool (the whole file) or the Edit tool. Reply with just the word built.',
].join('\n')
// (the look sketches are phone-sized frames side by side; a page sketch is played the way the GDD's Platform & Play says —
// F241 task 11, L2: S03 was built with buttons and a Next button for a game played first with a mouse)
const ANY_SIZE = '- It must work on a phone (touch) and on a desktop (mouse) at any size.'
const LOOK_RULES = RULES.replace('\n- Use the Read tool', `\n${ANY_SIZE}\n- Use the Read tool`)

phase('Build')
if (a.mode === 'look') {
  const out = safe(a.out, '.html') ? a.out : `${dir}/look-sketches.html`
  const looks = list(a.looks).map(l => (l && typeof l === 'object' ? { id: text(l.id), name: text(l.name), describe: text(l.description || l.describe) } : { id: '', name: text(l), describe: '' })).filter(l => l.name)
  if (!looks.length) throw new Error('the look sketches need "looks": the 3 looks to show')
  const said = await agent([
    `Write a new file ${out}: ${looks.length} look sketches for the game "${text(a.game) || 'this game'}", side by side, each one a phone-sized frame (390 × 844 CSS pixels, scaled down to fit when the window is narrower) showing the same moment of play in a different visual style.`,
    `The looks:\n${looks.map((l, i) => `${l.id || String.fromCharCode(65 + i)}: ${l.name}${l.describe ? ` — ${l.describe}` : ''}`).join('\n')}`,
    list(a.refs).length || text(a.refs) ? `The designer's references: ${list(a.refs).map(text).join('; ') || text(a.refs)}` : '',
    'Each frame is a <section data-look="A"> (B, C…) with the look\'s letter and name above it, drawn with CSS shapes, gradients and system fonts (no images, no network), showing the game\'s main pieces at their real size so the designer can judge readability.',
    LOOK_RULES,
  ].filter(Boolean).join('\n\n'), { label: 'build the look sketches', phase: 'Build' })
  return { out, looks: looks.length, said: text(said) }
}

const plan = list(a.plan).filter(x => x && text(x.name))
const jobs = plan.map((x, i) => {
  const id = /^S\d{2,}$/.test(text(x.id)) ? text(x.id) : `S${String(i + 1).padStart(2, '0')}`
  const base = `${dir}/${id}-${slug(x.name)}`
  const numbers = x.numbers === true || /^(yes|true)$/i.test(text(x.numbers))
  const knobs = list(x.knobs).map(text).filter(Boolean)
  if (numbers) {
    return { id, label: `simulate ${id}`, prompt: [
      `Write the file ${base}.sim.mjs (replace what is there): a Node.js script with no packages that answers this numbers question by simulation or exact math: "${text(x.question)}". It is for the game "${text(a.game) || 'this game'}"; read .planning/design/RULEBOOK.md and .planning/GDD.md (the rules) with the Read tool first, if they exist.`,
      'It must run in under 30 seconds and print, as its LAST line, one line of JSON: {"how": "<what was run, like 10,000 simulated games>", "found": "<the answer in one plain sentence, with the numbers>"}.',
      RULES,
    ].join('\n\n') }
  }
  // (F241 task 11: the brief says what to read first — the GDD's rules for this moment, Platform & Play — and how it is played)
  const page = safe(text(x.file), '.html') ? text(x.file) : `${base}.html`
  const reads = list(x.reads).map(text).filter(Boolean)
  const rules = list(x.rules).map(text).filter(Boolean)
  const core = text(x.kind).toLowerCase() === 'core'
  const rework = x.rework && typeof x.rework === 'object' ? x.rework : null
  const how = rework ? list(rework.how).map(text).filter(Boolean) : []
  const notes = rework ? list(rework.notes).map(text).filter(Boolean) : []
  const platform = String(x.platform == null ? '' : x.platform).trim()
  return { id, label: `${rework ? 'rebuild' : 'build'} ${id}`, prompt: [
    rework ? `Rebuild the sketch in ${page}. Read it first: keep its sketch kit, change what it shows.` : `Build the sketch in ${page}. It is a copy of the BMUZ sketch starter: read it first.`,
    `The sketch: ${id} ${text(x.name)}, for the game "${text(a.game) || 'this game'}". It answers one question: "${text(x.question)}". How we'll know: ${text(x.test) || 'the designer can tell by playing it'}.`,
    reads.length ? `Read these first, before you build anything:\n${reads.map(r => `- ${r}`).join('\n')}` : 'Read .planning/design/RULEBOOK.md and .planning/GDD.md with the Read tool for what the game is, if they exist.',
    platform ? `Who plays it, and on what (the GDD's Platform & Play):\n${platform}` : '',
    text(x.input) ? `So it is played with ${text(x.input)}. Build the controls for that, the way the game itself will be played, never buttons standing in for it.` : ANY_SIZE.slice(2),
    rules.length ? `The rules for this moment, from the GDD:\n${rules.map(r => `- ${r}`).join('\n')}\nThe sketch follows them exactly; where they say nothing, keep it simple and say so on the page.` : '',
    core ? 'This is the core loop, loose and playable: the whole game\'s loop in one page, not one question. Use the game\'s real art where the project has it (board, cards, tokens; look under .planning/research and the material the GDD came from). In this order: lay out the board; all the cards and decks; the setup deal; a starting hand; the action buttons; then one player takes several turns in a row, with the pieces that move and every main action working. Leave out card abilities firing and special effects (traps and the like), and enforce the rules only loosely. No polish and no feel knobs: the creative plays it and says how it feels and works; full rules, flow and polish sketches come after.' : '',
    rework ? `This is a REBUILD: the last version missed. What the creative said: ${notes.join(' / ') || '(see the notes in the sketch list)'}\nHow it works now, as agreed with them:\n${how.map(h => `- ${h}`).join('\n')}` : '',
    `Replace the demo (the goo blob: the GOO values, KNOBS, KNOB_HELP and the part marked "The sketch itself (replace this demo)") with a small playable mock of just this question.${knobs.length ? ` Its knobs: ${knobs.join(', ')} (each with a sensible min, max and step and a one-line help in KNOB_HELP).` : core ? ' Give it no knobs, or at most 2 that matter to the loop.' : ' Give it 2 to 6 knobs that change what the question is about.'} Rename GOO if you like, but keep the knobs in one object.`,
    'KEEP the sketch kit exactly as it is: the top bar, the Knobs panel, the 3 presets, the "Copy values for Claude" button, the "➤ Send to Claude" button (the block marked "bmuz send" before </body>), the knob help lines and the number boxes, and window.sketch with its readKnobs at the end. Set the <title> to "' + id + ': ' + text(x.name) + '" and the description meta to what to look for when playing.',
    RULES,
  ].filter(Boolean).join('\n\n') }
})
if (!jobs.length) return { built: 0 }
const got = await parallel(jobs.map(j => () => agent(j.prompt, { label: j.label, phase: 'Build' })))
const failed = jobs.filter((_, i) => !got[i]).map(j => j.id)
if (failed.length) log(`no answer from: ${failed.join(', ')}`)
return { built: jobs.length - failed.length, failed }
