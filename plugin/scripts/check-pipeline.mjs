// Checks pipeline files before they ship: the same check the engine runs at session start,
// plus that every file a pipeline names exists in the plugin.
// node plugin/scripts/check-pipeline.mjs [pipeline.json ...]   (no files = every file in plugin/pipelines/)
// --card: lists each script line that breaks the F247 card format while it isn't enforced yet
// Prints each problem in plain words; exits 1 if there are any.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as E from '../hooks/engine.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const plugin = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8')).name
// Unattended runs must never stop at Claude Code's own "run this workflow?" question: each workflow is pre-approved there.
const autoAllow = JSON.parse(readFileSync(join(root, 'settings', 'auto-run.json'), 'utf8')).permissions.allow

export function checkFile(file) {
  let p
  try {
    p = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return [`can't be read as JSON: ${err.message}`]
  }
  const problems = E.checkPipeline(p)
  const name = basename(file, '.json')
  if (p && p.id !== undefined && p.id !== name) problems.push(`its id "${p.id}" must match its file name "${name}"`)
  for (const f of E.pluginFiles(p)) if (!existsSync(join(root, f))) problems.push(`the craft note ${f} is missing`)
  // F232: every script line its steps say is in the script, and the script itself reads
  const script = E.parseScript(existsSync(join(root, 'script.md')) ? readFileSync(join(root, 'script.md'), 'utf8') : '')
  problems.push(...script.problems.map(x => `script.md: ${x}`), ...E.checkLines(p, script))
  // F235 task 8: a line that asks something is a question box, never a free line
  problems.push(...E.freeQuestionProblems(p, script))
  // F236 task 4: a hand-back with something to open or do carries it in the box's card
  problems.push(...E.handbackProblems(p, script))
  // F241: a step that waits for ➤ Send to Claude names its card, note, got and answer lines
  problems.push(...E.sendsProblems(p, script))
  // A fixed "next" with a fixed "at": that step must exist in the next stage's pipeline (when it's on the engine).
  const nx = p && p.next
  if (nx && typeof nx.pipeline === 'string' && E.NAME_RE.test(nx.pipeline) && typeof nx.at === 'string' && E.NAME_RE.test(nx.at)) {
    const file = join(root, 'pipelines', `${nx.pipeline}.json`)
    if (existsSync(file) && !JSON.parse(readFileSync(file, 'utf8')).steps.some(s => s.id === nx.at)) problems.push(`"next" "at" "${nx.at}" isn't a step of ${nx.pipeline}`)
  }
  for (const s of Array.isArray(p && p.steps) ? p.steps : []) {
    if (s && s.kind === 'flow' && typeof s.workflow === 'string' && s.workflow.startsWith(`${plugin}:`)) {
      const wf = s.workflow.slice(plugin.length + 1)
      if (!existsSync(join(root, 'workflows', `${wf}.js`))) problems.push(`step "${s.id}": the workflow ${s.workflow} has no file workflows/${wf}.js`)
    }
    if (s && s.kind === 'flow' && typeof s.workflow === 'string' && !autoAllow.includes(`Workflow(${s.workflow})`)) {
      problems.push(`step "${s.id}": add "Workflow(${s.workflow})" to settings/auto-run.json's permissions.allow, or an overnight run stops at Claude Code's "run this workflow?" question`)
    }
    // A script step's command and a "script-ok" done-check's command: a {plugin}/ script they name must exist.
    const commands = [s && s.kind === 'script' && s.run, s && s.done && s.done.type === 'script-ok' && s.done.run].filter(Array.isArray)
    for (const run of commands) {
      for (const arg of run) {
        const m = typeof arg === 'string' && arg.match(/^\{plugin\}\/(.+)$/)
        if (m && !existsSync(join(root, m[1]))) problems.push(`step "${s.id}": the script ${m[1]} is missing`)
      }
    }
  }
  return problems
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter(a => !a.startsWith('--'))
  const files = args.length ? args : readdirSync(join(root, 'pipelines')).filter(f => f.endsWith('.json')).map(f => join(root, 'pipelines', f))
  let bad = 0
  for (const file of files) {
    const problems = checkFile(file)
    if (problems.length) {
      bad++
      console.log(`✘ ${basename(file)}: ${problems.length} problem${problems.length > 1 ? 's' : ''}`)
      for (const x of problems) console.log(`  - ${x}`)
    } else {
      console.log(`✔ ${basename(file)}`)
    }
  }
  // F235 task 11: the lines the engine says itself when the creative steps in (no pipeline lists them): a question is a box
  const script = E.parseScript(existsSync(join(root, 'script.md')) ? readFileSync(join(root, 'script.md'), 'utf8') : '')
  const stepIn = E.stepInQuestionProblems(script)
  if (stepIn.length) {
    bad++
    console.log(`✘ script.md (step-in lines): ${stepIn.length} problem${stepIn.length > 1 ? 's' : ''}`)
    for (const x of stepIn) console.log(`  - ${x}`)
  } else {
    console.log('✔ script.md (step-in lines)')
  }
  // F236 task 2: no bare wait — the wait line says what it waits for, and every option that leads to one says "next, …"
  const waits = E.waitProblems(script)
  if (waits.length) {
    bad++
    console.log(`✘ script.md (waits): ${waits.length} problem${waits.length > 1 ? 's' : ''}`)
    for (const x of waits) console.log(`  - ${x}`)
  } else {
    console.log('✔ script.md (waits)')
  }
  // F247: the card rules (docs/card-format.md): listed while script.md is rewritten to the format, refused once
  // engine.js CARD_RULES_ON is true (parseScript then puts them in its problems, which fail every pipeline above)
  if (!E.CARD_RULES_ON) {
    const n = script.cardProblems.length
    console.log(n ? `… script.md (card format, not enforced yet): ${n} problem${n > 1 ? 's' : ''} (--card lists them)` : '✔ script.md (card format)')
    if (process.argv.includes('--card')) for (const x of script.cardProblems) console.log(`  - ${x}`)
  }
  process.exit(bad ? 1 : 0)
}
