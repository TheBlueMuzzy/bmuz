export type BmuzBand = { text: string; status: string }

// F247: BMUZ's own question card, as drawn (engine.js cardFrom makes it; state.card in .bmuz/state.json is its record).
export type BmuzChoice = { n: string; label: string; description: string; hint?: string }
export type BmuzCardLine = { id: string; key: string; question: string; header: string; parts: string; choices: BmuzChoice[]; many: boolean; pickOnly: boolean; why: string; slots: Record<string, unknown> }
export type BmuzAnswer = { kind: 'pick'; labels: string[]; more?: string } | { kind: 'typed'; text: string } | { kind: 'skip' }
export type BmuzCard = {
  step: string | null
  kind: 'step' | 'gate' | 'stepin' | 'offer'
  stepin?: string
  lines: BmuzCardLine[]
  i: number
  answers: (BmuzAnswer | null)[]
  mode: 'asking' | 'reading' | 'review' | 'closed' | 'done'
  pointed: number | null
  under?: BmuzCard
  handoffWaits?: boolean
  decided?: { line: string; names?: string }
}

declare module 'claude-code' {
  interface PluginState {
    bmuz: { band: BmuzBand | null; card: BmuzCard | null }
  }
}
