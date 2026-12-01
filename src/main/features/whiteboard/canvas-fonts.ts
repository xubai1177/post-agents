import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
let cache: string[] | undefined

export async function listCanvasFonts(): Promise<string[]> {
  if (cache) return cache
  const { stdout } = await run('/usr/sbin/system_profiler', ['SPFontsDataType', '-json'], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 })
  const data: unknown = JSON.parse(stdout)
  if (!data || typeof data !== 'object' || !('SPFontsDataType' in data) || !Array.isArray(data.SPFontsDataType)) throw new Error('无法读取系统字体。')
  const names = new Set<string>()
  for (const font of data.SPFontsDataType) {
    if (!font || typeof font !== 'object' || font.enabled === 'no' || !Array.isArray(font.typefaces)) continue
    for (const face of font.typefaces) {
      if (face && typeof face.family === 'string' && face.enabled !== 'no' && face.family.length <= 100 && !face.family.startsWith('.')) names.add(face.family)
    }
  }
  cache = [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  return cache
}
