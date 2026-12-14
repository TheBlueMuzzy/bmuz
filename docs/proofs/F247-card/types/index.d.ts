export type Answer = { kind: 'pick' | 'typed' | 'skip'; text: string }

export type Card = {
  mode: 'asking' | 'review' | 'sent'
  i: number
  answers: (Answer | null)[]
  flash: number | null
  opened: number | null
  askedBack: number
}

declare module 'claude-code' {
  interface PluginState {
    'bmuz-card': { card: Shaped<Card | null> }
  }
}
