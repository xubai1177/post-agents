import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { defaultWhiteboardGenerationConfig, whiteboardGenerationConfigSchema } from '../../../shared/whiteboard-generation'
import { canvasVoiceSettingsSchema } from '../../../shared/canvas-project'
import { validateStoryboard } from './storyboard'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const call = z.object({ stage: z.enum(['analysis', 'narration', 'storyboard', 'review', 'alignment']), status: z.enum(['running', 'success', 'failed', 'interrupted']), model: z.string().max(200), inputTokens: z.number().int().nonnegative().nullable(), outputTokens: z.number().int().nonnegative().nullable(), totalTokens: z.number().int().nonnegative().nullable(), durationMs: z.number().int().nonnegative().nullable().default(null) })
const schema = z.object({ version: z.literal(1), id: z.string().uuid(), topic: z.string().min(1).max(25000), voice: canvasVoiceSettingsSchema, generationConfig: whiteboardGenerationConfigSchema.default(defaultWhiteboardGenerationConfig), targetProjectId: z.string().uuid().nullable().default(null), targetRevision: z.string().regex(/^[a-f0-9]{64}$/).nullable().default(null), generatedPanelIds: z.array(z.string().uuid()).max(100).default([]), status: z.enum(['running', 'failed', 'stopped', 'interrupted', 'complete']), stage: z.enum(['analysis', 'narration', 'storyboard', 'review', 'alignment', 'canvas', 'complete']), analysis: z.string().max(100000).nullable(), narration: z.string().max(100000).nullable(), storyboard: z.unknown().nullable(), review: z.string().max(100000).nullable(), reviewRevisionDone: z.boolean().default(false), timings: z.object({ totalMs: z.number().int().nonnegative(), imagesMs: z.number().int().nonnegative(), voiceMs: z.number().int().nonnegative() }).nullable().default(null), warnings: z.array(z.string().max(2000)).max(2000), calls: z.array(call).max(1000), projectId: z.string().uuid().nullable(), updatedAt: z.string().datetime(), error: z.string().max(2000).nullable() })
export type CanvasGenerationRecord = z.infer<typeof schema>
async function directory(root: string): Promise<string> { if (!root) throw new Error('白板视频：请先打开工作区。'); const dir = join(root, '白板生成记录'); await mkdir(dir, { recursive: true }); const stat = await lstat(dir); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('白板视频：生成记录目录无效。'); return dir }
export async function saveGenerationRecord(root: string, input: CanvasGenerationRecord): Promise<void> {
  const record = schema.parse({ ...input, updatedAt: new Date().toISOString() }); const dir = await directory(root), temp = join(dir, `.${randomUUID()}.tmp`); if (record.storyboard) validateStoryboard(record.storyboard)
  try { await writeFile(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600 }); await rename(temp, join(dir, `${record.id}.json`)); input.updatedAt = record.updatedAt } finally { await unlink(temp).catch(() => {}) }
}
export async function loadGenerationRecord(root: string, id: string): Promise<CanvasGenerationRecord> {
  if (!uuid.test(id)) throw new Error('白板视频：生成记录编号无效。')
  const path = join(await directory(root), `${id}.json`), info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > 2_000_000) throw new Error('白板视频：生成记录无效或过大。')
  const record = schema.parse(JSON.parse(await readFile(path, 'utf8'))); if (record.id !== id) throw new Error('白板视频：生成记录无效。'); if (record.storyboard) validateStoryboard(record.storyboard); return record
}
const listings = new Map<string, Promise<CanvasGenerationRecord[]>>()
export async function listGenerationRecords(root: string): Promise<CanvasGenerationRecord[]> {
  const existing = listings.get(root)
  if (existing) return existing
  const listing = readGenerationRecords(root)
  listings.set(root, listing)
  try { return await listing } finally { if (listings.get(root) === listing) listings.delete(root) }
}
async function readGenerationRecords(root: string): Promise<CanvasGenerationRecord[]> {
  const dir = await directory(root), names = (await readdir(dir)).filter(name => name.endsWith('.json') && uuid.test(name.slice(0, -5)))
  const records = await Promise.all(names.map(async name => { try { return await loadGenerationRecord(root, name.slice(0, -5)) } catch { return null } }))
  return records.filter((record): record is CanvasGenerationRecord => record !== null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export function newGenerationRecord(topic: string, voice: CanvasGenerationRecord['voice']): CanvasGenerationRecord { return schema.parse({ version: 1, id: randomUUID(), topic: topic.trim(), voice, status: 'running', stage: 'analysis', analysis: null, narration: null, storyboard: null, review: null, warnings: [], calls: [], projectId: null, updatedAt: new Date().toISOString(), error: null }) }
