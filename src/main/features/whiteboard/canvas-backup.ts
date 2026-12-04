import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { canvasProjectDataSchema, type CanvasProject } from '../../../shared/canvas-project'
import { openWorkspaceDatabase } from '../../infrastructure/workspace-database'
import { loadCanvasProject, saveCanvasProject, withCanvasProjectLock } from './canvas-project'
import { ensureVoiceRecords } from './canvas-voice-store'

const maxBackupBytes = 250_000_000
const wavName = /^[a-f0-9-]{36}\.wav$/i
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const digestPattern = /^(?:|[a-f0-9]{64})$/
type VoiceRow = { panel_id: string; digest: string; payload: string }
type VoiceData = { signature: string; audio: string; duration: number; captions?: unknown; captionIssue?: unknown }
function parseVoice(payload: unknown): VoiceData {
  if (!payload || typeof payload !== 'object') throw new Error('白板视频：备份中的配音记录无效。')
  const row = payload as Record<string, unknown>
  if (typeof row.signature !== 'string' || !/^[a-f0-9]{64}$/.test(row.signature) || typeof row.audio !== 'string' || !wavName.test(row.audio) || typeof row.duration !== 'number' || !Number.isFinite(row.duration) || row.duration <= 0) throw new Error('白板视频：备份中的配音记录无效。')
  return { signature: row.signature, audio: row.audio, duration: row.duration, ...(row.captions === undefined ? {} : { captions: row.captions }), ...(row.captionIssue === undefined ? {} : { captionIssue: row.captionIssue }) }
}
function validAudio(bytes: Buffer): boolean { return bytes.length >= 256 && bytes.length <= 30_000_000 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE' }
function hasMissingImages(data: ReturnType<typeof canvasProjectDataSchema.parse>): boolean {
  return data.panels.some(panel => panel.background.image?.startsWith('asset:') || panel.items.some(item => item.image?.startsWith('asset:'))) || data.assets.some(asset => asset.image.startsWith('asset:') || asset.original.startsWith('asset:'))
}
export async function exportCanvasBackup(root: string, id: string): Promise<Buffer> {
  return withCanvasProjectLock(root, id, async () => {
    const project = await loadCanvasProject(root, id)
    if (hasMissingImages(project)) throw new Error('白板视频：工程有缺失的图片，请重新关联后再备份。')
    const dir = join(root, '白板画布工程', `${id}-voice`)
    try { const info = await lstat(dir); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：配音目录无效。'); await ensureVoiceRecords(dir) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    const db = openWorkspaceDatabase(root)
    let rows: VoiceRow[]
    try { rows = db.prepare('SELECT panel_id, digest, payload FROM canvas_voice_records WHERE project_id = ?').all(id) as VoiceRow[] } finally { db.close() }
    const panelIds = new Set(project.panels.map(panel => panel.id))
    rows = rows.filter(row => panelIds.has(row.panel_id))
    const audio: Record<string, string> = {}
    for (const row of rows) {
      const value = parseVoice(JSON.parse(row.payload))
      if (audio[value.audio]) continue
      const path = join(dir, value.audio), info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 30_000_000) throw new Error('白板视频：配音文件无效。')
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      let bytes: Buffer
      try {
        const before = await file.stat()
        if (!before.isFile() || before.dev !== info.dev || before.ino !== info.ino || before.size !== info.size) throw new Error('白板视频：配音文件读取期间发生变化。')
        bytes = await file.readFile(); const after = await file.stat()
        if (bytes.length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('白板视频：配音文件读取期间发生变化。')
      } finally { await file.close() }
      if (!validAudio(bytes)) throw new Error('白板视频：配音文件无效。')
      audio[value.audio] = bytes.toString('base64')
    }
    const { id: _id, revision: _revision, updatedAt: _updatedAt, ...data } = project
    const result = Buffer.from(JSON.stringify({ format: 'linggao-canvas', version: 1, project: data, voices: rows, audio }))
    if (result.length > maxBackupBytes) throw new Error('白板视频：工程备份超过 250 MB。')
    return result
  })
}
export async function importCanvasBackup(root: string, input: Buffer): Promise<CanvasProject> {
  if (input.length > maxBackupBytes || !input.length) throw new Error('白板视频：工程备份无效或超过 250 MB。')
  let raw: unknown
  try { raw = JSON.parse(input.toString('utf8')) } catch { throw new Error('白板视频：工程备份格式无效。') }
  if (!raw || typeof raw !== 'object') throw new Error('白板视频：工程备份格式无效。')
  const archive = raw as Record<string, unknown>
  if (archive.format !== 'linggao-canvas' || archive.version !== 1 || !Array.isArray(archive.voices) || archive.voices.length > 1000 || !archive.audio || typeof archive.audio !== 'object' || Array.isArray(archive.audio)) throw new Error('白板视频：工程备份格式无效。')
  const parsed = canvasProjectDataSchema.safeParse(archive.project)
  if (!parsed.success || hasMissingImages(parsed.data)) throw new Error('白板视频：备份中的工程数据无效。')
  const data = parsed.data, panelIds = new Set(data.panels.map(panel => panel.id)), audioInput = archive.audio as Record<string, unknown>, sounds = new Map<string, Buffer>(), rows: VoiceRow[] = [], keys = new Set<string>()
  for (const inputRow of archive.voices) {
    if (!inputRow || typeof inputRow !== 'object') throw new Error('白板视频：备份中的配音记录无效。')
    const row = inputRow as Record<string, unknown>
    if (typeof row.panel_id !== 'string' || !uuid.test(row.panel_id) || !panelIds.has(row.panel_id) || typeof row.digest !== 'string' || !digestPattern.test(row.digest) || typeof row.payload !== 'string' || row.payload.length > 200_000) throw new Error('白板视频：备份中的配音记录无效。')
    const key = `${row.panel_id}:${row.digest}`; if (keys.has(key)) throw new Error('白板视频：备份中的配音记录重复。'); keys.add(key)
    let value: VoiceData
    try { value = parseVoice(JSON.parse(row.payload)) } catch { throw new Error('白板视频：备份中的配音记录无效。') }
    const encoded = audioInput[value.audio]
    if (typeof encoded !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new Error('白板视频：备份中的配音文件无效。')
    const bytes = Buffer.from(encoded, 'base64'); if (!validAudio(bytes)) throw new Error('白板视频：备份中的配音文件无效。')
    sounds.set(value.audio, bytes); rows.push({ panel_id: row.panel_id, digest: row.digest, payload: JSON.stringify(value) })
  }
  const id = randomUUID(), parent = join(root, '白板画布工程'), voiceDir = join(parent, `${id}-voice`), assetDir = join(parent, `${id}-assets`)
  let created = false
  try {
    const project = await saveCanvasProject(root, null, null, data, id); created = true
    if (rows.length) {
      await mkdir(voiceDir, { mode: 0o700 })
      for (const [name, bytes] of sounds) await writeFile(join(voiceDir, name), bytes, { flag: 'wx', mode: 0o600 })
      const db = openWorkspaceDatabase(root)
      try { db.transaction(() => {
        const insert = db.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) VALUES (?, ?, ?, ?)')
        for (const row of rows) insert.run(id, row.panel_id, row.digest, row.payload)
        db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-voice-v1:${id}`, new Date().toISOString())
      })() } finally { db.close() }
    }
    return project
  } catch (error) {
    if (created) { const db = openWorkspaceDatabase(root); try { db.prepare('DELETE FROM canvas_projects WHERE id = ?').run(id) } finally { db.close() }; await rm(voiceDir, { recursive: true, force: true }); await rm(assetDir, { recursive: true, force: true }) }
    throw error
  }
}
