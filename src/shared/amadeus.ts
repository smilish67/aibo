export type AmadeusStatus = {
  present: boolean
  voiceEnabled: boolean
  profile?: string
  name?: string
}

export type AmadeusPreview = {
  token: string
  distribution: string
  avatar: string | null
  speech: boolean
  agent: boolean
}

export type AmadeusSetup = {
  token: string
  name: string
  appearance: boolean
  agent: boolean
  microphone: boolean
  speaker: 'off' | 'ja' | 'en'
  approved: true
}
