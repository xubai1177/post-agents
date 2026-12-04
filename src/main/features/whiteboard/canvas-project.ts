import { createHash, randomUUID } from 'node:crypto'
import { copyFile, link, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { canvasProjectDataSchema, type CanvasProject, type CanvasProjectData, type CanvasProjectSummary } from '../../../shared/canvas-project'
import { openWorkspaceDatabase } from '../../infrastructure/workspace-database'
import { fieldsPreserved, removeVerifiedLegacyFile } from '../../infrastructure/legacy-cleanup'
import { ensureVoiceRecords } from './canvas-voice-store'
import { readCanvasAssetFile } from './canvas-asset-file'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const digestPattern = /^asset:([a-f0-9]{64})$/
const locks = new Set<string>()
const initializations = new Map<string, Promise<void>>()
const cleanedLegacyProjects = new Set<string>()
const migrationWarnings = new Map<string, string[]>()
const recoveryWarnings = new Map<string, string[]>()
const recoveries = new Map<string, Promise<void>>()
async function directory(root: string): Promise<string> {
  if (!root) throw new Error('白板视频：请先打开工作区。')
  const dir = join(root, '白板画布工程')
  await mkdir(dir, { recursive: true })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：画布工程目录无效。')
  return dir
}
async function assetDirectory(root: string, id: string): Promise<string> {
  const dir = join(await directory(root), `${id}-assets`)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：工程素材目录无效。')
  return dir
}
export async function withCanvasProjectLock<T>(root: string, id: string, work: () => Promise<T>): Promise<T> {
  if (!uuid.test(id)) throw new Error('白板视频：工程编号无效。')
  const key = join(await directory(root), id)
  if (locks.has(key)) throw new Error('白板视频：工程正在保存，请稍后重试。')
  locks.add(key)
  try { return await work() } finally { locks.delete(key) }
}
async function transformImages(root: string, id: string, data: CanvasProjectData, mode: 'store' | 'load', allowedReferences: ReadonlySet<string> = new Set()): Promise<CanvasProjectData> {
  const result = structuredClone(data)
  const dir = await assetDirectory(root, id)
  const cache = new Map<string, string>()
  async function transform(value: string): Promise<string> {
    const cached = cache.get(value); if (cached) return cached
    if (mode === 'store') {
      if (digestPattern.test(value)) {
        if (!allowedReferences.has(value)) throw new Error('白板视频：工程图片引用无效。')
        return value
      }
      if (!value.startsWith('data:image/png;base64,')) throw new Error('白板视频：工程图片无效。')
      const bytes = Buffer.from(value.slice('data:image/png;base64,'.length), 'base64')
      const hash = createHash('sha256').update(bytes).digest('hex'), path = join(dir, `${hash}.png`)
      try {
        await lstat(path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        const temp = join(dir, `.${randomUUID()}.tmp`)
        try { await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 }); try { await link(temp, path) } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause } }
        finally { await rm(temp, { force: true }) }
      }
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || createHash('sha256').update(await readFile(path)).digest('hex') !== hash) throw new Error('白板视频：工程图片文件无效。')
      const reference = `asset:${hash}`; cache.set(value, reference); return reference
    }
    const match = digestPattern.exec(value)
    if (!match) throw new Error('白板视频：工程图片引用无效。')
    let bytes: Buffer
    try { bytes = await readCanvasAssetFile(root, id, match[1]) }
    catch { cache.set(value, value); return value }
    const image = `data:image/png;base64,${bytes.toString('base64')}`; cache.set(value, image); return image
  }
  for (const panel of result.panels) {
    if (panel.background.image) panel.background.image = await transform(panel.background.image)
    for (const item of panel.items) if (item.image) item.image = await transform(item.image)
  }
  for (const asset of result.assets) { asset.original = await transform(asset.original); asset.image = await transform(asset.image) }
  return result
}
async function legacyProject(dir: string, id: string): Promise<CanvasProject> {
  const path = join(dir, `${id}.json`), info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size > 100_000_000) throw new Error('白板视频：工程文件无效或过大。')
  const content = await readFile(path, 'utf8'), raw: unknown = JSON.parse(content)
  if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id || !('revision' in raw) || typeof raw.revision !== 'string' || !uuid.test(raw.revision) || !('updatedAt' in raw) || typeof raw.updatedAt !== 'string' || Number.isNaN(Date.parse(raw.updatedAt))) throw new Error('白板视频：工程数据无效。')
  return { ...canvasProjectDataSchema.parse(raw), id, revision: createHash('sha256').update(content).digest('hex'), updatedAt: raw.updatedAt }
}
async function initialize(root: string): Promise<void> {
  const current = initializations.get(root); if (current) return current
  const pending = (async () => {
    let db = openWorkspaceDatabase(root)
    let migrated: boolean
    try { migrated = !!db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get('canvas-projects-v1') } finally { db.close() }
    if (migrated) { await cleanupLegacyProjects(root); return }
    const dir = await directory(root), names = (await readdir(dir)).filter(name => name.endsWith('.json') && uuid.test(name.slice(0, -5)))
    const failed: string[] = []
    for (const name of names) {
      try {
        const project = await legacyProject(dir, name.slice(0, -5))
        const data = await transformImages(root, project.id, project, 'store')
        const current = await legacyProject(dir, project.id)
        if (current.revision !== project.revision) throw new Error('旧工程在迁移期间发生变化')
        db = openWorkspaceDatabase(root)
        try { db.transaction(() => {
          const inserted = db.prepare('INSERT INTO canvas_projects(id, name, updated_at, revision, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING').run(project.id, project.name, project.updatedAt, project.revision, JSON.stringify(data))
          if (inserted.changes === 1) db.prepare('INSERT OR IGNORE INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-project-v1:${project.id}`, new Date().toISOString())
        })() } finally { db.close() }
      } catch { failed.push(name) }
    }
    if (failed.length) migrationWarnings.set(root, failed)
    else {
      migrationWarnings.delete(root)
      db = openWorkspaceDatabase(root)
      try { db.prepare('INSERT OR IGNORE INTO migration_state(name, completed_at) VALUES (?, ?)').run('canvas-projects-v1', new Date().toISOString()) } finally { db.close() }
    }
    cleanedLegacyProjects.delete(root)
    await cleanupLegacyProjects(root)
  })()
  initializations.set(root, pending)
  try { await pending } finally { if (initializations.get(root) === pending) initializations.delete(root) }
}
export function canvasProjectMigrationWarnings(root: string): string[] { return [...(migrationWarnings.get(root) ?? []), ...(recoveryWarnings.get(root) ?? [])] }
async function recoverTrashedProjects(root: string): Promise<void> {
  const current = recoveries.get(root); if (current) return current
  const pending = (async () => {
    const dir = await directory(root), failed: string[] = []
    for (const name of await readdir(dir)) {
      const match = /^\.deleted-([0-9a-f-]{36})-([0-9a-f-]{36})\.json$/i.exec(name)
      if (!match || !uuid.test(match[1]) || !uuid.test(match[2])) continue
      const id = match[1], path = join(dir, name)
      if (locks.has(join(dir, id))) continue
      try {
        const info = await lstat(path)
        if (!info.isFile() || info.isSymbolicLink() || info.size > 100_000_000) throw new Error('invalid recovery')
        const content = await readFile(path, 'utf8'), conflict = `canvas-recovery-conflict:${id}:${createHash('sha256').update(content).digest('hex')}`
        const db = openWorkspaceDatabase(root)
        try {
          if (db.prepare('SELECT 1 FROM canvas_projects WHERE id = ?').get(id)) {
            db.prepare('INSERT OR IGNORE INTO migration_state(name, completed_at) VALUES (?, ?)').run(conflict, new Date().toISOString())
            failed.push(name); continue
          }
          if (db.prepare('SELECT 1 FROM migration_state WHERE name = ?').get(conflict)) { failed.push(name); continue }
        } finally { db.close() }
        const raw: unknown = JSON.parse(content)
        if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id || !('updatedAt' in raw) || typeof raw.updatedAt !== 'string' || Number.isNaN(Date.parse(raw.updatedAt))) throw new Error('invalid recovery')
        const data = canvasProjectDataSchema.parse(raw)
        const voiceItems = 'voiceRecords' in raw ? raw.voiceRecords : []
        if (!Array.isArray(voiceItems) || voiceItems.length > 10000) throw new Error('invalid recovery')
        const rows: { panelId: string; digest: string; payload: string }[] = []
        for (const item of voiceItems) {
          if (!item || typeof item !== 'object' || !('panelId' in item) || typeof item.panelId !== 'string' || !uuid.test(item.panelId) || !('digest' in item) || typeof item.digest !== 'string' || !/^(?:|[a-f0-9]{64})$/.test(item.digest) || !('data' in item) || !item.data || typeof item.data !== 'object' || !('audio' in item.data) || typeof item.data.audio !== 'string' || !/^[a-f0-9-]{36}\.wav$/i.test(item.data.audio) || !('signature' in item.data) || typeof item.data.signature !== 'string' || !/^[a-f0-9]{64}$/.test(item.data.signature) || !('duration' in item.data) || typeof item.data.duration !== 'number' || !Number.isFinite(item.data.duration) || item.data.duration <= 0) throw new Error('invalid voice record')
          const voiceDir = join(dir, `${id}-voice`), voiceInfo = await lstat(voiceDir), audioInfo = await lstat(join(voiceDir, item.data.audio))
          if (!voiceInfo.isDirectory() || voiceInfo.isSymbolicLink() || !audioInfo.isFile() || audioInfo.isSymbolicLink() || audioInfo.size < 256 || audioInfo.size > 30_000_000) throw new Error('missing voice')
          rows.push({ panelId: item.panelId, digest: item.digest, payload: JSON.stringify(item.data) })
        }
        const stored = await transformImages(root, id, data, 'store')
        if (await readFile(path, 'utf8') !== content) throw new Error('recovery changed')
        const db2 = openWorkspaceDatabase(root), revision = createHash('sha256').update(randomUUID()).digest('hex')
        try { db2.transaction(() => {
          db2.prepare('INSERT INTO canvas_projects(id, name, updated_at, revision, payload) VALUES (?, ?, ?, ?, ?)').run(id, data.name, raw.updatedAt as string, revision, JSON.stringify(stored))
          const insert = db2.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) VALUES (?, ?, ?, ?)')
          for (const row of rows) insert.run(id, row.panelId, row.digest, row.payload)
          if (rows.length) db2.prepare('INSERT OR REPLACE INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-voice-v1:${id}`, new Date().toISOString())
          db2.prepare('INSERT OR REPLACE INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-recovery:${id}`, new Date().toISOString())
        })() } finally { db2.close() }
        await removeVerifiedLegacyFile(path, content)
      } catch { failed.push(name) }
    }
    if (failed.length) recoveryWarnings.set(root, failed); else recoveryWarnings.delete(root)
  })()
  recoveries.set(root, pending)
  try { await pending } finally { if (recoveries.get(root) === pending) recoveries.delete(root) }
}
async function cleanupLegacyProjects(root: string): Promise<void> {
  if (cleanedLegacyProjects.has(root)) return
  const dir = await directory(root), db = openWorkspaceDatabase(root)
  try {
    const query = db.prepare('SELECT revision FROM canvas_projects WHERE id = ?')
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json') || !uuid.test(name.slice(0, -5))) continue
      const path = join(dir, name), info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 100_000_000) continue
      const row = query.get(name.slice(0, -5)) as { revision: string } | undefined
      if (!row) continue
      const content = await readFile(path)
      if (createHash('sha256').update(content).digest('hex') !== row.revision) continue
      try {
        const raw: unknown = JSON.parse(content.toString('utf8'))
        if (!raw || typeof raw !== 'object' || !('id' in raw) || !('revision' in raw) || !('updatedAt' in raw)) continue
        if (!fieldsPreserved(raw, { ...canvasProjectDataSchema.parse(raw), id: raw.id, revision: raw.revision, updatedAt: raw.updatedAt })) continue
      } catch { continue }
      const after = await lstat(path)
      if (after.ino === info.ino && after.dev === info.dev && after.size === info.size && after.mtimeMs === info.mtimeMs) await rm(path)
    }
    cleanedLegacyProjects.add(root)
  } finally { db.close() }
}
export async function listCanvasProjects(root: string): Promise<CanvasProjectSummary[]> {
  await initialize(root)
  await recoverTrashedProjects(root)
  const db = openWorkspaceDatabase(root)
  try { return db.prepare('SELECT id, name, updated_at AS updatedAt FROM canvas_projects ORDER BY updated_at DESC, id').all() as CanvasProjectSummary[] } finally { db.close() }
}
export async function canvasProjectThumbnail(root: string, id: string): Promise<Buffer | null> {
  if (!uuid.test(id)) throw new Error('白板视频：工程编号无效。')
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  let row: { payload: string } | undefined
  try { row = db.prepare('SELECT payload FROM canvas_projects WHERE id = ?').get(id) as typeof row } finally { db.close() }
  if (!row) return null
  const data = JSON.parse(row.payload) as CanvasProjectData
  const panel = data.panels?.[0]
  const image = panel?.items.find(item => item.kind === 'image' && item.image)?.image ?? panel?.background.image ?? data.assets?.[0]?.image
  const match = typeof image === 'string' ? digestPattern.exec(image) : null
  if (!match) return null
  try { return await readCanvasAssetFile(root, id, match[1]) } catch { return null }
}
export async function loadCanvasProject(root: string, id: string): Promise<CanvasProject> {
  if (!uuid.test(id)) throw new Error('白板视频：工程编号无效。')
  await initialize(root)
  const db = openWorkspaceDatabase(root)
  let row: { payload: string; revision: string; updated_at: string } | undefined
  try { row = db.prepare('SELECT payload, revision, updated_at FROM canvas_projects WHERE id = ?').get(id) as typeof row } finally { db.close() }
  if (!row) throw Object.assign(new Error('白板视频：工程不存在。'), { code: 'ENOENT' })
  const data = await transformImages(root, id, JSON.parse(row.payload) as CanvasProjectData, 'load')
  return { ...canvasProjectDataSchema.parse(data), id, revision: row.revision, updatedAt: row.updated_at }
}
export async function duplicateCanvasProject(root: string, id: string): Promise<CanvasProject> {
  return withCanvasProjectLock(root, id, async () => {
    const dir = await directory(root), source = await loadCanvasProject(root, id), newId = randomUUID()
    const sourceVoice = join(dir, `${id}-voice`), targetVoice = join(dir, `${newId}-voice`)
    let createdVoice = false
    try {
      let voiceExists = false
      try { const info = await lstat(sourceVoice); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：配音目录无效。'); voiceExists = true } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      if (voiceExists) {
        await ensureVoiceRecords(sourceVoice)
        await mkdir(targetVoice, { mode: 0o700 }); createdVoice = true
        for (const entry of await readdir(sourceVoice, { withFileTypes: true })) {
          if (entry.isDirectory() && entry.name.startsWith('build-')) continue
          if (!entry.isFile() || !/^(?:[a-f0-9-]+(?:-[a-f0-9]{64})?\.json|[a-f0-9-]+\.wav)$/i.test(entry.name)) throw new Error('白板视频：配音目录包含无效文件。')
          await copyFile(join(sourceVoice, entry.name), join(targetVoice, entry.name))
        }
      }
      const created = await saveCanvasProject(root, null, null, { ...source, name: `${source.name.slice(0, 77)} 副本` }, newId)
      if (voiceExists) {
        const db = openWorkspaceDatabase(root)
        try { db.transaction(() => {
          db.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) SELECT ?, panel_id, digest, payload FROM canvas_voice_records WHERE project_id = ?').run(newId, id)
          db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-voice-v1:${newId}`, new Date().toISOString())
        })() } catch (error) {
          db.prepare('DELETE FROM canvas_projects WHERE id = ?').run(newId)
          await rm(join(dir, `${newId}-assets`), { recursive: true, force: true })
          throw error
        } finally { db.close() }
      }
      return created
    } catch (error) { if (createdVoice) await rm(targetVoice, { recursive: true, force: true }); throw error }
  })
}
export async function deleteCanvasProject(root: string, id: string, trash: (path: string) => Promise<void>): Promise<void> {
  await withCanvasProjectLock(root, id, async () => {
    const dir = await directory(root), project = await loadCanvasProject(root, id)
    const voiceDir = join(dir, `${id}-voice`)
    try { const info = await lstat(voiceDir); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：配音目录无效。'); await ensureVoiceRecords(voiceDir) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    const recovery = join(dir, `.deleted-${id}-${randomUUID()}.json`)
    const snapshotDb = openWorkspaceDatabase(root)
    let voiceRecords: { panel_id: string; digest: string; payload: string }[]
    try { voiceRecords = snapshotDb.prepare('SELECT panel_id, digest, payload FROM canvas_voice_records WHERE project_id = ?').all(id) as typeof voiceRecords } finally { snapshotDb.close() }
    await writeFile(recovery, JSON.stringify({ ...project, revision: randomUUID(), voiceRecords: voiceRecords.map(record => ({ panelId: record.panel_id, digest: record.digest, data: JSON.parse(record.payload) as unknown })) }), { flag: 'wx', mode: 0o600 })
    try { await trash(recovery) } catch (error) { await rm(recovery, { force: true }); throw error }
    const db = openWorkspaceDatabase(root)
    try { db.transaction(() => {
      if (db.prepare('DELETE FROM canvas_projects WHERE id = ? AND revision = ?').run(id, project.revision).changes !== 1) throw new Error('白板视频：工程已变化，请重新打开后重试。')
      db.prepare('DELETE FROM migration_state WHERE name = ?').run(`canvas-voice-v1:${id}`)
    })() } finally { db.close() }
    for (const path of [join(dir, `${id}-voice`), join(dir, `${id}-assets`), join(dir, `${id}.json`)]) {
      try { const info = await lstat(path); if (info.isSymbolicLink()) throw new Error('invalid'); await trash(path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('工程已移到废纸篓，但部分资源未能删除，请检查工作区。') }
    }
  })
}
export async function saveCanvasProject(root: string, id: string | null, revision: string | null, input: unknown, creationId?: string): Promise<CanvasProject> {
  const data = canvasProjectDataSchema.parse(input), projectId = id ?? creationId ?? randomUUID()
  if ((id !== null && creationId !== undefined) || !uuid.test(projectId) || (id !== null && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)))) throw new Error('白板视频：工程编号无效。')
  if (Buffer.byteLength(JSON.stringify(data)) > 100_000_000) throw new Error('白板视频：工程超过 100 MB，请减少素材后重试。')
  await initialize(root)
  return withCanvasProjectLock(root, projectId, async () => {
    const references = new Set<string>()
    if (id !== null) {
      const database = openWorkspaceDatabase(root)
      try {
        const row = database.prepare('SELECT payload, revision FROM canvas_projects WHERE id = ?').get(id) as { payload: string; revision: string } | undefined
        if (!row || row.revision !== revision) throw new Error('白板视频：工程已在外部修改，请重新打开后再保存。')
        const visit = (value: unknown): void => {
          if (typeof value === 'string' && digestPattern.test(value)) references.add(value)
          else if (Array.isArray(value)) value.forEach(visit)
          else if (value && typeof value === 'object') Object.values(value).forEach(visit)
        }
        visit(JSON.parse(row.payload))
      } finally { database.close() }
    }
    const stored = await transformImages(root, projectId, data, 'store', references), updatedAt = new Date().toISOString(), newRevision = createHash('sha256').update(randomUUID()).digest('hex')
    const db = openWorkspaceDatabase(root)
    try {
      if (id === null) db.prepare('INSERT INTO canvas_projects(id, name, updated_at, revision, payload) VALUES (?, ?, ?, ?, ?)').run(projectId, data.name, updatedAt, newRevision, JSON.stringify(stored))
      else if (db.prepare('UPDATE canvas_projects SET name = ?, updated_at = ?, revision = ?, payload = ? WHERE id = ? AND revision = ?').run(data.name, updatedAt, newRevision, JSON.stringify(stored), id, revision).changes !== 1) throw new Error('白板视频：工程已在外部修改，请重新打开后再保存。')
    } finally { db.close() }
    return { ...data, id: projectId, revision: newRevision, updatedAt }
  })
}
