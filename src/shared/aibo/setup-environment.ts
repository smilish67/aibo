/** The desktop running Aibo, independent of the selected workspace's host. */
export type SetupEnvironment = {
  host: 'local'
  platform: string
  arch: string
  memoryBytes: number
  gpus: string[]
  wslDistros: string[] | null
  amadeusManifest: boolean | null
}
