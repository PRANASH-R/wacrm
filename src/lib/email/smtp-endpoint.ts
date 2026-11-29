import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { isPrivateOrReservedIp } from '@/lib/webhooks/ssrf'

export const isPrivateOrReservedAddress = isPrivateOrReservedIp

function envList(name: string) {
  return (process.env[name] ?? '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean)
}

export async function resolveSmtpEndpoint(host: string, port: number) {
  const name = host.trim().toLowerCase().replace(/\.$/, '')
  if (!isIP(name) && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) {
    throw new Error('SMTP host must be a valid hostname or IP address')
  }
  const ports = envList('SMTP_ALLOWED_PORTS')
  const permittedPorts = ports.length ? ports.map(Number) : [465, 587]
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !permittedPorts.includes(port)) {
    throw new Error('SMTP port is outside the operator policy')
  }
  const allowed = envList('SMTP_ALLOWED_HOSTS').includes(name)
  const addresses = isIP(name) ? [{ address: name }] : await lookup(name, { all: true })
  if (!addresses.length || (!allowed && addresses.some(({ address }) => isPrivateOrReservedAddress(address)))) {
    throw new Error('SMTP host resolves to a private, loopback, or reserved address')
  }
  return { address: addresses[0].address, servername: isIP(name) ? undefined : name }
}
