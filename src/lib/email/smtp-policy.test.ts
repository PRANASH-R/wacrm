import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }))

import { lookup } from 'node:dns/promises'
import { isPrivateOrReservedAddress, resolveSmtpEndpoint } from './smtp-endpoint'

const mockedLookup = vi.mocked(lookup as (host: string, options: { all: true }) =>
  Promise<{ address: string; family: number }[]>)

afterEach(() => {
  delete process.env.SMTP_ALLOWED_HOSTS
  delete process.env.SMTP_ALLOWED_PORTS
  mockedLookup.mockReset()
})

describe('SMTP endpoint policy', () => {
  it.each(['127.0.0.1', '10.0.0.8', '172.20.0.1', '192.168.1.2', '::1', 'fe80::1'])(
    'recognizes %s as private or reserved',
    (address) => expect(isPrivateOrReservedAddress(address)).toBe(true),
  )

  it('rejects private direct addresses', async () => {
    await expect(resolveSmtpEndpoint('127.0.0.1', 587)).rejects.toThrow('private')
  })

  it('rejects hostnames which resolve privately', async () => {
    mockedLookup.mockResolvedValue([{ address: '10.0.0.8', family: 4 }])
    await expect(resolveSmtpEndpoint('mail.internal', 587)).rejects.toThrow('private')
  })

  it('rejects a host with both a public and a private DNS answer', async () => {
    mockedLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.8', family: 4 }])
    await expect(resolveSmtpEndpoint('mail.example.com', 587)).rejects.toThrow('private')
  })

  it('allows a public SMTP host on an approved port', async () => {
    mockedLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
    await expect(resolveSmtpEndpoint('smtp.example.com', 587)).resolves.toEqual({
      address: '8.8.8.8', servername: 'smtp.example.com',
    })
  })

  it('permits an operator-approved private host', async () => {
    process.env.SMTP_ALLOWED_HOSTS = 'mail.internal'
    mockedLookup.mockResolvedValue([{ address: '10.0.0.8', family: 4 }])
    await expect(resolveSmtpEndpoint('mail.internal', 465)).resolves.toEqual({
      address: '10.0.0.8', servername: 'mail.internal',
    })
  })

  it('rejects ports outside the operator policy', async () => {
    await expect(resolveSmtpEndpoint('203.0.113.10', 25)).rejects.toThrow('SMTP port')
  })
})
