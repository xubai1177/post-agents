import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { openWorkspaceDatabase } from '../../infrastructure/workspace-database'
import { removeVerifiedLegacyFile } from '../../infrastructure/legacy-cleanup'

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const pattern = new RegExp(`^(${uuid})(?:-([a-f0-9]{64}))?\\.json$`, 'i')
const initializations = new Map<string, Promise<void>>()
const cleaned = new Set<string>()
function location(dir: string): { root: string; projectId: string } {
  const name = basename(dir), projectId = name.endsWith('-voice') ? name.slice(0, -6) : ''
  if (!new RegExp(`^${uuid}$`, 'i').test(projectId)) throw new Error('白板视频：配音工程编号无效。')
  return { root: dirname(dirname(dir)), projectId }
}
function valid(value: unknown): value is { signature: string; audio: string; duration: number; captions?: { text: string; start: number; duration: number }[]; captionIssue?: string } {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.signature === 'string' && /^[a-f0-9]{64}$/.test(item.signature) && typeof item.audio === 'string' && /^[a-f0-9-]{36}\.wav$/i.test(item.audio) && typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
}
export async function ensureVoiceRecords(dir: string): Promise<void> {
  const existing = initializations.get(dir); if (existing) return existing
  const pending = (async () => {
    const { root, projectId } = location(dir), marker = `canvas-voice-v1:${projectId}`
    let db = openWorkspaceDatabase(root)
    let migrated: boolean
    try { migrated = !!db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get(marker) } finally { db.close() }
    if (migrated) { await cleanupMigrated(dir); return }
    const records: { path: string; hash: string; panelId: string; digest: string; payload: string }[] = []
    let incomplete = false
    for (const name of await readdir(dir)) {
      const match = pattern.exec(name); if (!match) continue
      try {
        const path = join(dir, name), info = await lstat(path)
        if (!info.isFile() || info.isSymbolicLink() || info.size > 200_000) throw new Error('invalid index')
        const content = await readFile(path, 'utf8'), value: unknown = JSON.parse(content)
        if (!valid(value)) throw new Error('invalid index')
        const audio = await lstat(join(dir, value.audio))
        if (!audio.isFile() || audio.isSymbolicLink() || audio.size < 256 || audio.size > 30_000_000) throw new Error('invalid audio')
        records.push({ path, hash: createHash('sha256').update(content).digest('hex'), panelId: match[1], digest: match[2] ?? '', payload: JSON.stringify(value) })
      } catch { incomplete = true; console.warn(`白板视频：旧配音索引 ${name} 无法迁移，已保留原文件。`) }
    }
    for (const item of records) if (createHash('sha256').update(await readFile(item.path)).digest('hex') !== item.hash) throw new Error('白板视频：旧配音索引在迁移期间发生变化，请重试。')
    db = openWorkspaceDatabase(root)
    try { db.transaction(() => {
      if (db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get(marker)) return
      const insert = db.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, panel_id, digest) DO NOTHING')
      for (const item of records) insert.run(projectId, item.panelId, item.digest, item.payload)
      if (!incomplete) db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run(marker, new Date().toISOString())
    })() } finally { db.close() }
    cleaned.delete(dir)
    await cleanupMigrated(dir)
    if (incomplete) cleaned.delete(dir)
  })()
  initializations.set(dir, pending)
  try { await pending } finally { if (initializations.get(dir) === pending) initializations.delete(dir) }
}
async function cleanupMigrated(dir: string): Promise<void> {
  if (cleaned.has(dir)) return
  const { root, projectId } = location(dir), db = openWorkspaceDatabase(root)
  try {
    const query = db.prepare('SELECT payload FROM canvas_voice_records WHERE project_id = ? AND panel_id = ? AND digest = ?')
    for (const name of await readdir(dir)) {
      const match = pattern.exec(name); if (!match) continue
      const row = query.get(projectId, match[1], match[2] ?? '') as { payload: string } | undefined
      if (!row) continue
      const path = join(dir, name), info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 200_000) continue
      const content = await readFile(path, 'utf8')
      let same = false
      try { same = JSON.stringify(JSON.parse(content) as unknown) === row.payload } catch { /* Preserve unreadable files. */ }
      if (same) await removeVerifiedLegacyFile(path, content)
    }
  } finally { db.close() }
  cleaned.add(dir)
}
export async function readVoiceRecord(dir: string, panelId: string, digest = ''): Promise<ReturnType<typeof parse> | null> {
  await ensureVoiceRecords(dir)
  const { root, projectId } = location(dir), db = openWorkspaceDatabase(root)
  try {
    const row = db.prepare('SELECT payload FROM canvas_voice_records WHERE project_id = ? AND panel_id = ? AND digest = ?').get(projectId, panelId, digest) as { payload: string } | undefined
    return row ? parse(row.payload) : null
  } finally { db.close() }
}
function parse(payload: string) { const value: unknown = JSON.parse(payload); if (!valid(value)) throw new Error('白板视频：配音记录无效。'); return value }
export async function writeVoiceRecord(dir: string, panelId: string, digest: string, value: unknown, removeDigest?: string): Promise<void> {
  if (!valid(value)) throw new Error('白板视频：配音记录无效。')
  await ensureVoiceRecords(dir)
  const { root, projectId } = location(dir), db = openWorkspaceDatabase(root)
  try { db.transaction(() => {
    db.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, panel_id, digest) DO UPDATE SET payload = excluded.payload').run(projectId, panelId, digest, JSON.stringify(value))
    if (removeDigest !== undefined && removeDigest !== digest) db.prepare('DELETE FROM canvas_voice_records WHERE project_id = ? AND panel_id = ? AND digest = ?').run(projectId, panelId, removeDigest)
  })() } finally { db.close() }
}
