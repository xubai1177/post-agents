import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { platforms } from '../../../shared/drafts'
import { isTopicCount } from '../../../shared/topics'
import type { TopicWorkspace } from '../../../shared/topics'
import { canvasVoiceSettingsSchema } from '../../../shared/canvas-project'
import { openWorkspaceDatabase } from '../../infrastructure/workspace-database'
import { removeVerifiedLegacyFile } from '../../infrastructure/legacy-cleanup'

const file = '.post-agents-topics.json'
const empty = (): TopicWorkspace => ({ version: 1, batches: [], tasks: [] })
export function validateTopicWorkspace(value: unknown): TopicWorkspace {
  if (!value || typeof value !== 'object') throw new Error('选题记录格式无效。')
  const input = value as TopicWorkspace
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
  if (input.version !== 1 || !Array.isArray(input.batches) || input.batches.length > 1000 || !Array.isArray(input.tasks) || input.tasks.length > 5000) throw new Error('选题记录格式无效。')
  for (const record of input.batches) {
    const b = record?.batch
    if (!text(record?.id, 80) || !text(record.createdAt, 40) || !b || !text(b.request?.direction, 100) || !text(b.request?.audience, 500) || (b.request?.count !== undefined && !isTopicCount(b.request.count)) || !Array.isArray(b.request?.platforms) || !b.request.platforms.every(p => platforms.includes(p)) || !Array.isArray(b.candidates) || b.candidates.length > 100 || !Array.isArray(b.sources) || b.sources.length > 100 || typeof b.skipped !== 'boolean') throw new Error('选题记录格式无效。')
    for (const c of b.candidates) if (!text(c.title, 200) || !text(c.angle, 4000) || !text(c.reason, 4000) || !Array.isArray(c.platforms) || !c.platforms.every(p => platforms.includes(p)) || !Array.isArray(c.sourceIndexes) || !c.sourceIndexes.every(n => Number.isInteger(n) && n > 0 && n <= b.sources.length) || !Array.isArray(c.pending) || !c.pending.every(v => text(v, 4000))) throw new Error('选题记录格式无效。')
    for (const s of b.sources) if (!text(s.title, 4000) || !text(s.url, 4096) || !text(s.retrievedAt, 100) || typeof s.fetched !== 'boolean') throw new Error('选题记录格式无效。')
  }
  if (input.topicRuns !== undefined) {
    if (!Array.isArray(input.topicRuns) || input.topicRuns.length > 5000) throw new Error('选题任务格式无效。')
    for (const run of input.topicRuns) {
      if (!run || !text(run.id, 80) || !text(run.createdAt, 40) || !run.request || !text(run.request.direction, 100) || !text(run.request.audience, 500) || (run.request.count !== undefined && !isTopicCount(run.request.count)) || !Array.isArray(run.request.platforms) || !run.request.platforms.length || !run.request.platforms.every(p => platforms.includes(p)) || !['queued', 'running', 'waiting', 'done', 'failed', 'interrupted'].includes(run.status) || !['search', 'read', 'generate', 'organize'].includes(run.phase) || (run.message !== undefined && !text(run.message, 10000)) || (run.recordId !== undefined && !text(run.recordId, 80))) throw new Error('选题任务格式无效。')
    }
  }
  if (input.canvasTasks !== undefined) {
    if (!Array.isArray(input.canvasTasks) || input.canvasTasks.length > 5000) throw new Error('画布任务格式无效。')
    for (const t of input.canvasTasks) if (!t || !text(t.id, 80) || !text(t.batchId, 80) || !Number.isInteger(t.index) || t.index < 0 || !text(t.title, 200) || !text(t.topic, 10000) || !canvasVoiceSettingsSchema.safeParse(t.voice).success || !['queued', 'running', 'done', 'failed', 'interrupted'].includes(t.status) || (t.recordId !== undefined && !text(t.recordId, 80)) || (t.projectId !== undefined && !text(t.projectId, 80)) || (t.phase !== undefined && !text(t.phase, 80)) || (t.message !== undefined && !text(t.message, 2000))) throw new Error('画布任务格式无效。')
  }
  for (const t of input.tasks) if (!text(t.id, 80) || !text(t.batchId, 80) || !Number.isInteger(t.index) || t.index < 0 || !text(t.title, 200) || !['running','done','failed','interrupted'].includes(t.status) || (t.draftId !== undefined && !text(t.draftId, 255)) || (t.message !== undefined && !text(t.message, 10000))) throw new Error('选题任务格式无效。')
  return input
}
async function readLegacy(root: string): Promise<TopicWorkspace> {
  if (!root) throw new Error('请先选择工作空间。')
  try { return validateTopicWorkspace(JSON.parse(await readFile(join(root, file), 'utf8')) as unknown) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty(); throw error }
}
const initialization = new Map<string, Promise<void>>()
const cleaned = new Set<string>()
async function initialize(root: string): Promise<void> {
  const existing = initialization.get(root)
  if (existing) return existing
  const pending = (async () => {
    let db = openWorkspaceDatabase(root)
    let migrated: boolean
    try { migrated = !!db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('topics-v1') } finally { db.close() }
    if (migrated) { await cleanupLegacy(root); return }
    const legacy = await readLegacy(root)
    db = openWorkspaceDatabase(root)
    try {
      db.transaction(() => {
        if (db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('topics-v1')) return
        replaceRecords(db, legacy)
        db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run('topics-v1', new Date().toISOString())
      })()
    } finally { db.close() }
    await cleanupLegacy(root)
  })()
  initialization.set(root, pending)
  try { await pending } finally { if (initialization.get(root) === pending) initialization.delete(root) }
}
type TopicDatabase = ReturnType<typeof openWorkspaceDatabase>
function readRecords(db: TopicDatabase): TopicWorkspace {
  const rows = db.prepare('SELECT kind, payload FROM topic_records ORDER BY position').all() as { kind: string; payload: string }[]
  const data: Record<string, unknown> = { version: 1, batches: [], tasks: [] }
  const names: Record<string, string> = { batch: 'batches', article_task: 'tasks', topic_run: 'topicRuns', canvas_task: 'canvasTasks' }
  for (const row of rows) { const key = names[row.kind]; data[key] ??= []; (data[key] as unknown[]).push(JSON.parse(row.payload) as unknown) }
  return validateTopicWorkspace(data)
}
async function cleanupLegacy(root: string): Promise<void> {
  if (cleaned.has(root)) return
  const path = join(root, file)
  let content: string
  try { content = await readFile(path, 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { cleaned.add(root); return }; throw error }
  let old: TopicWorkspace
  try { old = validateTopicWorkspace(JSON.parse(content) as unknown) } catch { cleaned.add(root); return }
  if (Object.keys(old).some(key => !['version', 'batches', 'tasks', 'topicRuns', 'canvasTasks'].includes(key))) { cleaned.add(root); return }
  const db = openWorkspaceDatabase(root)
  let current: TopicWorkspace
  try { current = readRecords(db) } finally { db.close() }
  const normal = (value: TopicWorkspace) => JSON.stringify([value.batches, value.tasks, value.topicRuns ?? [], value.canvasTasks ?? []])
  if (normal(old) === normal(current)) await removeVerifiedLegacyFile(path, content)
  cleaned.add(root)
}
function replaceRecords(db: TopicDatabase, value: TopicWorkspace): void {
  db.prepare('DELETE FROM topic_records').run()
  const insert = db.prepare('INSERT INTO topic_records(kind, position, payload) VALUES (?, ?, ?)')
  for (const [kind, records] of [['batch', value.batches], ['article_task', value.tasks], ['topic_run', value.topicRuns ?? []], ['canvas_task', value.canvasTasks ?? []]] as const) {
    records.forEach((record, index) => insert.run(kind, index, JSON.stringify(record)))
  }
}
export async function readTopicWorkspace(root: string): Promise<TopicWorkspace> {
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  try {
    return readRecords(db)
  } finally { db.close() }
}
const writes = new Map<string, Promise<unknown>>()
async function writeFileAtomic(root: string, value: unknown): Promise<TopicWorkspace> {
  const data = validateTopicWorkspace(value)
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  try { db.transaction(() => replaceRecords(db, data))() } finally { db.close() }
  return data
}
export function updateTopicWorkspace(root: string, update: (data: TopicWorkspace) => TopicWorkspace): Promise<TopicWorkspace> {
  const pending = (writes.get(root) ?? Promise.resolve()).then(async () => { const current = await readTopicWorkspace(root), next = update(current); return next === current ? current : writeFileAtomic(root, next) })
  const settled = pending.catch(() => undefined)
  writes.set(root, settled)
  void settled.then(() => { if (writes.get(root) === settled) writes.delete(root) })
  return pending
}
export function writeTopicWorkspace(root: string, value: unknown): Promise<TopicWorkspace> {
  return updateTopicWorkspace(root, () => validateTopicWorkspace(value))
}
