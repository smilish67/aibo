import { expect, it } from 'vitest'
import { amadeusStatus, parseAmadeusInstallation } from './amadeus-installation'

it('accepts a canonical WSL workspace only in the selected distribution', () => {
  const parse = (workspace: string) =>
    parseAmadeusInstallation({ distribution: 'Ubuntu-24.04', workspace })
  expect(parse(String.raw`\\wsl.localhost\Ubuntu-24.04\home\test\혼합 이름`)).toEqual({
    distribution: 'Ubuntu-24.04',
    directory: '/home/test/혼합 이름'
  })
  expect(parse(String.raw`\\wsl$\Other\home\test`)).toBeUndefined()
  expect(parse(String.raw`\\wsl.localhost.example\Ubuntu-24.04\home\test`)).toBeUndefined()
  expect(parse(String.raw`\\wsl$\Ubuntu-24.04\home\test\..\other`)).toBeUndefined()
  expect(parse(String.raw`\\wsl$\Ubuntu-24.04\home\test/../other`)).toBeUndefined()
})

it('keeps the same opaque profile across code changes but invalidates prior consent', () => {
  const installed = { distribution: 'Ubuntu-24.04', directory: '/home/test/혼합 이름' }
  const status = (digest: string) =>
    amadeusStatus(installed, {
      digest,
      page: 'c'.repeat(64),
      app: 'd'.repeat(64),
      floating: 'e'.repeat(64)
    })
  const profileId = 'c6b9c98ac99f6cb1119ce4c49c131ce0987f3d2d7302858662e6eb9c7f0ca09e'
  expect(status('a'.repeat(64))).toEqual({
    available: true,
    profileId,
    fingerprint: '729b11a71bdf687fb7006f18c735c028a9c5e18b4b0d95895958dda6e800cbe5'
  })
  expect(status('b'.repeat(64))).toEqual({
    available: true,
    profileId,
    fingerprint: '7fc444a3430f91edfee6df584a39d92d6adc9d4cce90f0fe2ea85f3c2019a34a'
  })
})
