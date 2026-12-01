export const meta = {
  name: 'build-flow',
  description: 'Develop build & prove (the script\'s 4.4): first a fresh test writer who sees only the brief and the rulebook writes a failing test for each rule (the engine runs them and locks them: the spec); then one fresh builder helper builds one feature from its brief, every rule with a test; separately, a read-only reviewer checks it and a second helper confirms each finding; the confirmed findings go back to a builder once. The engine\'s script proves it (the tests run and pass), never a helper\'s word',
  whenToUse: 'Started by the BMUZ engine in the feature pipeline; args { mode: "tests" | "build" | "review" | "fix", brief, tries, review, locked }',
  phases: [
    { title: 'Tests', detail: 'a fresh test writer who sees only the brief and the rulebook: a failing test for each rule, before the build (F237)' },
    { title: 'Build', detail: 'one fresh builder: code, a test for every rule, screenshots when there is a UI' },
    { title: 'Review', detail: 'a reviewer who did not build it, reading only; each finding confirmed by another reader' },
    { title: 'Fix', detail: 'the confirmed findings, once' },
  ],
}

// The design: the approved script's 4.4 Build & Prove ("Every rule gets a test, and every screen size gets a
// screenshot"), the /develop skill's unattended runs (one fresh helper per feature, briefed with the feature's sprint
// section; tests in the foreground with a timeout) and the clash flow's separate reviewers (they didn't write it).
// The engine runs each mode as its own step, so each gets only its own tools: the builder may run the engine's fixed list (mcp__bmuz__run: the tests, check:fast, npm install, screenshots — no Bash; F216 review fix 2a) (inside the
// project, the engine checks), Write and Edit; the reviewer and the confirmer only Read, Glob and Grep. "Done" is
// sprint.mjs prove, run by the engine after the build and after the fix: the tests run and pass, or it isn't done.

let a = args
if (typeof a === 'string') { try { a = JSON.parse(a) } catch (e) { a = {} } }
a = a || {}
const text = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
const list = v => (Array.isArray(v) ? v : v ? [v] : [])
const brief = text(a.brief) || '.bmuz/develop/brief.md'
const tries = text(a.tries) || '.bmuz/develop/tries.md'
const review = text(a.review) || '.bmuz/develop/review.md'
const changed = text(a.changed) || '.bmuz/develop/changed-tests.md'
// (F237) the tests written before the build, as the engine locked them
const locked = text(a.locked) || '.bmuz/develop/locked-tests.md'
// (F237 fix 1) why the engine's red run refused the test writer's last try
const testsTries = text(a.testsTries) || '.bmuz/develop/tests-tries.md'

const REPORT = {
  type: 'object',
  properties: {
    tests: { type: 'array', items: { type: 'object', properties: { rule: { type: 'string' }, file: { type: 'string' }, name: { type: 'string' } }, required: ['rule', 'file', 'name'] } },
    changed: { type: 'array', items: { type: 'string' } },
    try: { type: 'string' },
    pc: { type: 'string' },
    phone: { type: 'string' },
    screens: { type: 'array', items: { type: 'object', properties: { size: { type: 'string' }, file: { type: 'string' } }, required: ['size', 'file'] } },
    files: { type: 'array', items: { type: 'string' } },
  },
  required: ['tests', 'changed', 'try'],
}
const RULES = [
  'Rules:',
  `- Read ${brief} first (the feature: what the creative will see, when it is done, what it is not doing yet, its tasks), then the files it names. The rulebook is the single truth.`,
  '- Read files with the Read tool (the brief and the earlier tries in .bmuz/develop/ too). There is no Bash: run the tests with the mcp__bmuz__run tool ({"what": "test"}, or {"what": "test", "file": "tests/x.test.mjs"}), and {"what": "install"} after adding a package to the dependencies in package.json. Never change the scripts in package.json, anything in .planning/, or an existing test so that it checks less.',
  '- Change files inside this project only (relative paths). Never change anything in the .bmuz folder, never commit or push: the engine commits.',
  `- Read ${locked}: if it lists tests, they were written before the build by a helper who saw only the brief and the rulebook, and each one failed. They are the spec: build the feature so they pass. Never change those files (the engine refuses a build that does); add tests of your own in new files.`,
  '- Every rule this feature builds gets a test (node --test unless package.json says otherwise), named "<feature id> <the rule in a few words>". Tests check behaviour, not wording.',
  '- Every number a designer could tune (speeds, counts, odds) lives in content/ JSON (content/tuning/*.json or content/data/*.json), never written in the code.',
  '- Run the tests with mcp__bmuz__run (it runs them in the foreground with a timeout and shows you the output). Fix until they pass.',
  '- If the project has a UI (an index.html, or a "dev" script in package.json), take a screenshot of each screen this feature changes at phone size (390×844) and desktop size (1280×800), saved as .planning/screens/<feature id>-<screen>-phone.png and -desktop.png (mcp__bmuz__run {"what": "screenshot", "url": "http://localhost:<port>/", "out": ".planning/screens/…png", "size": "phone" | "desktop"}, when the project has Playwright).',
  '- Human-readable code, small changes, nothing beyond the feature.',
  '- Your answer: "tests" (each {rule, file, name}: the exact test name), "changed" (up to 3 short lines from the player\'s side: what they can now do or see), "try" (one thing for the creative to try), "pc" and "phone" (how to play it: a link or a command; leave out if none), "screens" ({size: "phone"|"desktop", file}), "files" (what you changed).',
].join('\n')

// F237: the tests come first, from a fresh helper who sees only the brief and the rulebook (it may read the existing
// code, only for its API) and never the builder's work: a test the builder didn't write can't be bent to fit the code
// (framework SPRINT.md F237 task 1: OpenReplay "the implementing session should only ever see tests it is not allowed to
// change"; Sogl "TDD as a stopping condition"). The engine runs them and records that they fail (sprint.mjs red), and
// locks its files: prove refuses a build that changed them. Its step is protected "tests": it can write test files only.
if (a.mode === 'tests') {
  phase('Tests')
  const WROTE = {
    type: 'object',
    properties: {
      tests: { type: 'array', items: { type: 'object', properties: { rule: { type: 'string' }, file: { type: 'string' }, name: { type: 'string' } }, required: ['rule', 'file', 'name'] } },
      files: { type: 'array', items: { type: 'string' } },
      none: { type: 'string' },
    },
    required: ['tests'],
  }
  const got = await agent([
    'You write the tests for one feature of a game before anyone builds it. The builder comes after you and never talks to you; its work does not exist yet.',
    'Rules:',
    `- Read ${brief} first (the feature: what the creative will see, when it is done, what it is not doing yet), then .planning/design/RULEBOOK.md (the rules: the single truth), .planning/TDD.md (how the game is built: where code lives) and content/ (the settings the game reads).`,
    `- If ${testsTries} has anything in it, your earlier try failed the engine's check: read why first (the engine took that try's files away, so write them again, fixed).`,
    `- Read nothing else in .bmuz/ (not ${tries}, not the review): only the brief. You may read the existing code and tests only to learn their API (module paths, function names, how a test is set up) — never change them.`,
    '- Write a test for each rule this feature builds (node --test unless package.json says otherwise), named "<feature id> <the rule in a few words>". Each test checks the behaviour the rule asks for, so it fails now and passes once the feature is built. Importing code the feature will add (a module or a function not there yet) is fine: the TDD says where it goes. Tests check behaviour, not wording; take numbers a designer tunes from content/, never write them in.',
    '- Write new test files only (tests/<feature id>-<what>.test.mjs). Never change or delete an existing test, and never write anything but test files: the engine refuses it. There is no Bash and you do not run the tests: the engine runs them and checks that each one fails.',
    '- Your answer: "tests" (each {rule, file, name}: the exact test name), "files" (the test files you wrote). If the brief has no rule a test can check (it is only how something looks or feels), write nothing and answer "tests": [] with "none": why, in one line.',
  ].join('\n'), { label: 'write the tests first', phase: 'Tests', schema: WROTE })
  if (!got) throw new Error('the test writer did not come back')
  return got
}

if (a.mode === 'review') {
  phase('Review')
  const FOUND = { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, what: { type: 'string' }, why: { type: 'string' } }, required: ['file', 'what', 'why'] } }, weakened: { type: 'array', items: { type: 'string' } } }, required: ['findings', 'weakened'] }
  const found = await agent([
    `You review a feature another helper just built in this game project. You did not build it. Read ${brief} (what it should do) and the rulebook, then the code and tests it changed (git is not available to you: use Read, Glob and Grep).`,
    'Look for: a rule of the brief or the rulebook the code gets wrong or leaves out; a rule with no test, or a test that would pass even if the rule were broken; a tunable number written in the code instead of content/; anything outside the feature.',
    `The tests listed in ${locked} (if any) were written before the build from the brief alone, and each one failed then: they are the spec, and the engine has already refused any change to them. Flag a locked test that now passes for the wrong reason — the code special-cases the test's own inputs, returns a constant, or the test only checks something a stub would give — so the rule itself is still not built.`,
    `A must-check (F216 review fix 2c): read ${changed}. If it has anything, it lists the existing tests this build changed, each before and now. Put in "weakened" the path of every one that now checks less than before (an assertion dropped, loosened or skipped, a case removed); [] when none does.`,
    'Only real problems, the most important first, at most 5. None is a fine answer. Use only Read, Glob and Grep. Each finding: the file, what is wrong, why it matters, in plain words.',
  ].join('\n'), { label: 'review', phase: 'Review', schema: FOUND })
  const VERDICT = { type: 'object', properties: { real: { type: 'boolean' }, why: { type: 'string' } }, required: ['real', 'why'] }
  const findings = list(found && found.findings).filter(f => text(f.what)).slice(0, 5)
  const judged = await parallel(findings.map((f, i) => () => agent([
    `Another reviewer says this about a feature just built in this project (the feature is in ${brief}): in ${text(f.file)}: ${text(f.what)} (${text(f.why)}).`,
    'Check it yourself in the files (Read, Glob, Grep only). Is it a real problem that should be fixed now? If you are not sure, say real: false.',
  ].join('\n'), { label: `confirm ${i + 1}`, phase: 'Review', schema: VERDICT })))
  const confirmed = findings.filter((f, i) => judged[i] && judged[i].real).map(f => ({ file: text(f.file), what: text(f.what), why: text(f.why) }))
  if (findings.length > confirmed.length) log(`${findings.length - confirmed.length} finding(s) not confirmed, dropped`)
  const weakened = list(found && found.weakened).map(text).filter(Boolean)
  return { findings: confirmed, found: findings.length, weakened }
}

if (a.mode === 'fix') {
  phase('Fix')
  const got = await agent([
    `A reviewer who didn't build it checked the feature in ${brief}. Read ${review}: its confirmed findings. If it says there are none, change nothing and answer with the tests as they are (read them from the test files).`,
    'Otherwise fix each finding, keep every test passing, and add a test where a finding says a rule has none.',
    RULES,
  ].join('\n\n'), { label: 'fix the findings', phase: 'Fix', schema: REPORT })
  if (!got) throw new Error('the builder fixing the findings did not come back')
  return got
}

phase('Build')
const got = await agent([
  'You are the builder for one feature of a game. The creative (a game designer, not an engineer) will play it and approve it.',
  `If ${tries} has anything in it, an earlier try failed the engine's check: read why first, and after two failed tries take a simpler way.`,
  RULES,
].join('\n\n'), { label: 'build the feature', phase: 'Build', schema: REPORT })
if (!got) throw new Error('the builder did not come back')
return got
