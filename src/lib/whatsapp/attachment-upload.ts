import { throwMetaError, META_API_BASE } from './meta-api'

export async function uploadWhatsAppAttachment(
  phoneNumberId: string, accessToken: string, file: Blob, filename: string,
): Promise<string> {
  const body = new FormData()
  body.append('messaging_product', 'whatsapp')
  if (file.type) body.append('type', file.type)
  body.append('file', file, filename)
  const response = await fetch(`${META_API_BASE}/${phoneNumberId}/media`, {
    method: 'POST',
    body,
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) await throwMetaError(response, 'WhatsApp attachment upload failed')
  const data = await response.json()
  if (typeof data.id !== 'string' || !data.id) throw new Error('WhatsApp did not return a media ID')
  return data.id
}
