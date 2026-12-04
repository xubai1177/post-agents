import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { publicAddress } from './public-network'

export class ImageSizeRequestError extends Error {
  constructor() { super('图片服务拒绝了带尺寸的请求，请检查模型、尺寸及服务配置。'); this.name = 'ImageSizeRequestError' }
}

export class ImageProviderError extends Error {
  constructor(public readonly reason: 'auth' | 'not-found' | 'limited' | 'service' | 'request' | 'connection' | 'timeout' | 'response') {
    super(({ auth: '图片服务认证失败，请检查账号和密钥。', 'not-found': '图片模型或接口不存在，请检查图片服务地址和模型。', limited: '图片服务请求受限，请检查额度或稍后重试。', service: '图片服务暂时不可用，请稍后重试。', request: '图片服务拒绝请求，请检查模型配置。', connection: '无法连接图片服务，请检查服务和网络。', timeout: '图片服务请求超时，请稍后重试。', response: '图片服务返回的数据无法读取，请检查服务。' } as const)[reason])
    this.name = 'ImageProviderError'
  }
}

const maxBytes = 15 * 1024 * 1024
async function download(urlString: string): Promise<Buffer> {
  const url = new URL(urlString)
  if (url.protocol !== 'https:' || url.username || url.password || isIP(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('图片地址无效。')
  const records = await lookup(url.hostname, { all: true })
  if (!records.length || records.some((item) => !publicAddress(item.address, item.family))) throw new Error('图片地址无效。')
  const chosen = records[0]
  return new Promise((resolve, reject) => {
    const req = request(url, { timeout: 30000, lookup: (_hostname, _options, callback) => callback(null, chosen.address, chosen.family) }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('下载图片失败。')); return }
      const chunks: Buffer[] = []; let total = 0
      res.on('data', (chunk: Buffer) => { total += chunk.length; if (total > maxBytes) { res.destroy(new Error('图片过大。')); return } chunks.push(chunk) })
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('下载超时。')))
    req.on('error', reject); req.end()
  })
}
export async function requestImageWithUsage(config: { apiUrl: string; model: string; apiKey: string }, prompt: string, onUsage?: (usage: unknown) => void, size?: string): Promise<{ bytes: Buffer; usage: unknown }> {
  const base = new URL(config.apiUrl.endsWith('/') ? config.apiUrl : `${config.apiUrl}/`)
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('图片服务地址无效。')
  const endpoint = new URL('images/generations', base)
  let response: Response
  try { response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` }, body: JSON.stringify({ model: config.model, prompt, n: 1, ...(size && { size }) }), signal: AbortSignal.timeout(120000), redirect: 'error' }) } catch (error) { throw new ImageProviderError(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'connection') }
  if (!response.ok && size && (response.status === 400 || response.status === 422)) throw new ImageSizeRequestError()
  if (!response.ok) throw new ImageProviderError(response.status === 401 || response.status === 403 ? 'auth' : response.status === 404 ? 'not-found' : response.status === 429 ? 'limited' : response.status >= 500 ? 'service' : 'request')
  if (!response.body) throw new ImageProviderError('response')
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0
  while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > maxBytes * 2) { await reader.cancel(); throw new Error('图片响应过大。') }; chunks.push(value) }
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ImageProviderError('response') }
  if (!parsed || typeof parsed !== 'object' || !('data' in parsed) || !Array.isArray(parsed.data) || !parsed.data[0] || typeof parsed.data[0] !== 'object') throw new Error('图片服务响应无效。')
  onUsage?.('usage' in parsed ? parsed.usage : null)
  const entry: Record<string, unknown> = parsed.data[0]
  if (typeof entry.b64_json === 'string') { if (entry.b64_json.length > maxBytes * 1.4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(entry.b64_json)) throw new Error('图片数据无效。'); return { bytes: Buffer.from(entry.b64_json, 'base64'), usage: 'usage' in parsed ? parsed.usage : null } }
  if (typeof entry.url === 'string' && entry.url.length < 8192) return { bytes: await download(entry.url), usage: 'usage' in parsed ? parsed.usage : null }
  throw new Error('图片服务未返回图片。')
}

export async function requestImage(config: { apiUrl: string; model: string; apiKey: string }, prompt: string, size?: string): Promise<Buffer> { return (await requestImageWithUsage(config, prompt, undefined, size)).bytes }
