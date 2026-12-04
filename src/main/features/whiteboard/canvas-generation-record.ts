import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { defaultWhiteboardGenerationConfig, whiteboardGenerationConfigSchema } from '../../../shared/whiteboard-generation'
import { canvasVoiceSettingsSchema } from '../../../shared/canvas-project'
import { validateStoryboard } from './storyboard'
import { openWorkspaceDatabase } from '../../infrastructure/workspace-database'
import { fieldsPreserved, removeVerifiedLegacyFile } from '../../infrastructure/legacy-cleanup'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const call = z.object({ stage: z.enum(['analysis', 'narration', 'storyboard', 'review', 'alignment']), status: z.enum(['running', 'success', 'failed', 'interrupted']), model: z.string().max(200), inputTokens: z.number().int().nonnegative().nullable(), outputTokens: z.number().int().nonnegative().nullable(), totalTokens: z.number().int().nonnegative().nullable(), durationMs: z.number().int().nonnegative().nullable().default(null) })
const writing = z.object({ status: z.enum(['draft', 'archived', 'confirmed']), revision: z.number().int().nonnegative(), request: z.string().max(5000), interrupted: z.boolean().default(false), history: z.array(z.object({ request: z.string().max(5000), draft: z.string().max(100000) })).max(200) })
const schema = z.object({ version: z.literal(1), id: z.string().uuid(), topic: z.string().min(1).max(25000), generateImages: z.boolean().default(true), voice: canvasVoiceSettingsSchema, generationConfig: whiteboardGenerationConfigSchema.default(defaultWhiteboardGenerationConfig), writing: writing.nullable().default(null), targetProjectId: z.string().uuid().nullable().default(null), targetRevision: z.string().regex(/^[a-f0-9]{64}$/).nullable().default(null), generatedPanelIds: z.array(z.string().uuid()).max(100).default([]), status: z.enum(['running', 'failed', 'stopped', 'interrupted', 'complete']), stage: z.enum(['analysis', 'narration', 'storyboard', 'review', 'alignment', 'canvas', 'complete']), analysis: z.string().max(100000).nullable(), narration: z.string().max(100000).nullable(), storyboard: z.unknown().nullable(), review: z.string().max(100000).nullable(), reviewRevisionDone: z.boolean().default(false), timings: z.object({ totalMs: z.number().int().nonnegative(), imagesMs: z.number().int().nonnegative(), voiceMs: z.number().int().nonnegative() }).nullable().default(null), warnings: z.array(z.string().max(2000)).max(2000), calls: z.array(call).max(1000), projectId: z.string().uuid().nullable(), updatedAt: z.string().datetime(), error: z.string().max(2000).nullable() })
export type CanvasGenerationRecord = z.infer<typeof schema>
async function directory(root: string): Promise<string> { if (!root) throw new Error('白板视频：请先打开工作区。'); const dir = join(root, '白板生成记录'); await mkdir(dir, { recursive: true }); const stat = await lstat(dir); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('白板视频：生成记录目录无效。'); return dir }
async function readLegacy(dir: string, id: string): Promise<CanvasGenerationRecord> {
  const path = join(dir, `${id}.json`), info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > 2_000_000) throw new Error('白板视频：生成记录无效或过大。')
  const record = schema.parse(JSON.parse(await readFile(path, 'utf8'))); if (record.id !== id) throw new Error('白板视频：生成记录无效。'); if (record.storyboard) validateStoryboard(record.storyboard); return record
}
const initializations = new Map<string, Promise<void>>()
const cleanedLegacyRecords = new Set<string>()
async function initialize(root: string): Promise<void> {
  if (!root) throw new Error('白板视频：请先打开工作区。')
  const existing = initializations.get(root)
  if (existing) return existing
  const pending = (async () => {
    let db = openWorkspaceDatabase(root)
    let migrated: boolean
    try { migrated = !!db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('canvas-generation-v1') } finally { db.close() }
    if (migrated) { await initializeLogs(root); await cleanupLegacyRecords(root); return }
    const dir = await directory(root), names = (await readdir(dir)).filter(name => name.endsWith('.json') && uuid.test(name.slice(0, -5)))
    const records: CanvasGenerationRecord[] = []
    for (const name of names) {
      try { records.push(await readLegacy(dir, name.slice(0, -5))) }
      catch { throw new Error(`白板视频：旧生成记录 ${name} 无法读取，未执行迁移。`) }
    }
    db = openWorkspaceDatabase(root)
    try {
      db.transaction(() => {
        if (db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('canvas-generation-v1')) return
        const insert = db.prepare('INSERT INTO canvas_generation_records(id, updated_at, payload) VALUES (?, ?, ?)')
        for (const record of records) insert.run(record.id, record.updatedAt, JSON.stringify(record))
        db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run('canvas-generation-v1', new Date().toISOString())
      })()
    } finally { db.close() }
    await initializeLogs(root)
    await cleanupLegacyRecords(root)
  })()
  initializations.set(root, pending)
  try { await pending } finally { if (initializations.get(root) === pending) initializations.delete(root) }
}
async function cleanupLegacyRecords(root: string): Promise<void> {
  if (cleanedLegacyRecords.has(root)) return
  const dir = await directory(root), db = openWorkspaceDatabase(root)
  try {
    const query = db.prepare('SELECT payload FROM canvas_generation_records WHERE id = ?')
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json') || !uuid.test(name.slice(0, -5))) continue
      const path = join(dir, name), info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 2_000_000) continue
      const row = query.get(name.slice(0, -5)) as { payload: string } | undefined
      if (!row) continue
      const content = await readFile(path, 'utf8')
      let matches = false
      try {
        const raw: unknown = JSON.parse(content), parsed = schema.parse(raw), current = schema.parse(JSON.parse(row.payload) as unknown)
        matches = fieldsPreserved(raw, parsed) && JSON.stringify(parsed) === JSON.stringify(current)
      } catch { /* Unreadable or changed originals remain available for recovery. */ }
      if (matches) await removeVerifiedLegacyFile(path, content)
    }
  } finally { db.close() }
  cleanedLegacyRecords.add(root)
}
async function initializeLogs(root: string): Promise<void> {
  const db = openWorkspaceDatabase(root)
  let rows: { id: string; payload: string }[]
  try {
    if (db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('canvas-generation-logs-v1')) return
    rows = db.prepare('SELECT id, payload FROM canvas_generation_records').all() as { id: string; payload: string }[]
  } finally { db.close() }
  const dir = await directory(root)
  for (const row of rows) {
    if (!uuid.test(row.id)) throw new Error('白板视频：生成日志编号无效。')
    const file = join(dir, `${row.id}.log`)
    const temp = join(dir, `.log-${randomUUID()}.tmp`)
    try {
      await writeFile(temp, `${JSON.stringify({ event: 'snapshot', record: JSON.parse(row.payload) as unknown })}\n`, { flag: 'wx', mode: 0o600 })
      try { await link(temp, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
      const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink()) throw new Error('白板视频：生成日志文件无效。')
    } finally { await rm(temp, { force: true }) }
  }
  const next = openWorkspaceDatabase(root)
  try { next.prepare('INSERT OR IGNORE INTO migration_state(name, completed_at) VALUES (?, ?)').run('canvas-generation-logs-v1', new Date().toISOString()) } finally { next.close() }
}
const logWrites = new Map<string, Promise<void>>()
async function appendLog(root: string, record: CanvasGenerationRecord, previous: CanvasGenerationRecord | null): Promise<void> {
  const key = join(root, record.id), priorWrite = logWrites.get(key) ?? Promise.resolve()
  const pending = priorWrite.then(async () => {
    const path = join(await directory(root), `${record.id}.log`)
    const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0), 0o600)
    const changes: Record<string, unknown> = {}
    if (!previous) changes.topic = record.topic
    for (const field of ['analysis', 'narration', 'writing', 'storyboard', 'review', 'warnings', 'error', 'projectId', 'targetProjectId', 'timings', 'generateImages'] as const) if (JSON.stringify(record[field]) !== JSON.stringify(previous?.[field])) changes[field] = record[field]
    const calls = record.calls.filter((call, index) => JSON.stringify(call) !== JSON.stringify(previous?.calls[index]))
    try { if (!(await handle.stat()).isFile()) throw new Error('白板视频：生成日志文件无效。'); await handle.writeFile(`${JSON.stringify({ event: 'stage', id: record.id, at: record.updatedAt, stage: record.stage, status: record.status, ...(calls.length && { calls }), ...(Object.keys(changes).length && { changes }) })}\n`) } finally { await handle.close() }
  })
  const settled = pending.catch(() => undefined); logWrites.set(key, settled)
  try { await pending } finally { if (logWrites.get(key) === settled) logWrites.delete(key) }
}
export async function saveGenerationRecord(root: string, input: CanvasGenerationRecord): Promise<void> {
  const record = schema.parse({ ...input, updatedAt: new Date().toISOString() }); if (record.storyboard) validateStoryboard(record.storyboard)
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  let previous: CanvasGenerationRecord | null = null
  try {
    const row = db.prepare('SELECT payload FROM canvas_generation_records WHERE id = ?').get(record.id) as { payload: string } | undefined
    if (row) previous = schema.parse(JSON.parse(row.payload) as unknown)
    db.prepare('INSERT INTO canvas_generation_records(id, updated_at, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload').run(record.id, record.updatedAt, JSON.stringify(record)); input.updatedAt = record.updatedAt
  } finally { db.close() }
  try { await appendLog(root, record, previous) } catch { throw new Error('白板视频：生成状态已保存，但写入生成日志失败，请检查工作区。') }
}
export async function loadGenerationRecord(root: string, id: string): Promise<CanvasGenerationRecord> {
  if (!uuid.test(id)) throw new Error('白板视频：生成记录编号无效。')
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  try {
    const row = db.prepare('SELECT payload FROM canvas_generation_records WHERE id = ?').get(id) as { payload: string } | undefined
    if (!row) throw new Error('白板视频：生成记录不存在。')
    const record = schema.parse(JSON.parse(row.payload) as unknown)
    if (record.id !== id) throw new Error('白板视频：生成记录无效。')
    if (record.storyboard) validateStoryboard(record.storyboard)
    return record
  } finally { db.close() }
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
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  let ids: { id: string }[]
  try { ids = db.prepare('SELECT id FROM canvas_generation_records ORDER BY updated_at DESC, id').all() as { id: string }[] } finally { db.close() }
  const records = await Promise.all(ids.map(async ({ id }) => { try { return await loadGenerationRecord(root, id) } catch { return null } }))
  return records.filter((record): record is CanvasGenerationRecord => record !== null)
}
export function newGenerationRecord(topic: string, voice: CanvasGenerationRecord['voice']): CanvasGenerationRecord { return schema.parse({ version: 1, id: randomUUID(), topic: topic.trim(), voice, status: 'running', stage: 'analysis', analysis: null, narration: null, storyboard: null, review: null, warnings: [], calls: [], projectId: null, updatedAt: new Date().toISOString(), error: null }) }
