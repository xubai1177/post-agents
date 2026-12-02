import { createHash, randomUUID } from 'node:crypto'
import { copyFile, link, lstat, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { canvasProjectDataSchema, type CanvasProject, type CanvasProjectSummary } from '../../../shared/canvas-project'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const locks = new Set<string>()
const projectSummaries = new Map<string, { signature: string; summary: CanvasProjectSummary }>()
const listings = new Map<string, Promise<CanvasProjectSummary[]>>()
async function directory(root: string): Promise<string> {
  const dir = join(root, '白板画布工程')
  await mkdir(dir, { recursive: true })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：画布工程目录无效。')
  return dir
}
export async function withCanvasProjectLock<T>(root: string, id: string, work: () => Promise<T>): Promise<T> {
  if (!uuid.test(id)) throw new Error('白板视频：工程编号无效。')
  const key = join(await directory(root), id)
  if (locks.has(key)) throw new Error('白板视频：工程正在保存，请稍后重试。')
  locks.add(key)
  try { return await work() } finally { locks.delete(key) }
}
async function loadFrom(dir: string, id: string): Promise<CanvasProject> {
  if (!uuid.test(id)) throw new Error('白板视频：工程编号无效。')
  const path = join(dir, `${id}.json`), info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size > 100_000_000) throw new Error('白板视频：工程文件无效或过大。')
  const content = await readFile(path, 'utf8')
  const raw: unknown = JSON.parse(content)
  if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== id || !('revision' in raw) || typeof raw.revision !== 'string' || !uuid.test(raw.revision) || !('updatedAt' in raw) || typeof raw.updatedAt !== 'string' || Number.isNaN(Date.parse(raw.updatedAt))) throw new Error('白板视频：工程数据无效。')
  const data = canvasProjectDataSchema.parse(raw)
  return { ...data, id, revision: createHash('sha256').update(content).digest('hex'), updatedAt: raw.updatedAt }
}
export async function listCanvasProjects(root: string): Promise<CanvasProjectSummary[]> {
  const dir = await directory(root)
  const existing = listings.get(dir)
  if (existing) return existing
  const listing = (async () => {
    const names = (await readdir(dir)).filter(name => name.endsWith('.json') && uuid.test(name.slice(0, -5)))
    const present = new Set(names.map(name => join(dir, name)))
    for (const key of projectSummaries.keys()) if (dirname(key) === dir && !present.has(key)) projectSummaries.delete(key)
    const records = await Promise.all(names.map(async name => {
      const path = join(dir, name)
      try {
        const info = await lstat(path)
        if (!info.isFile() || info.isSymbolicLink() || info.size > 100_000_000) { projectSummaries.delete(path); return null }
        const signature = JSON.stringify([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs])
        const cached = projectSummaries.get(path)
        if (cached?.signature === signature) return cached.summary
        const p = await loadFrom(dir, name.slice(0, -5))
        const summary = { id: p.id, name: p.name, updatedAt: p.updatedAt }
        projectSummaries.set(path, { signature, summary })
        return summary
      } catch { projectSummaries.delete(path); return null }
    }))
    return records.filter((p): p is CanvasProjectSummary => p !== null).map(summary => ({ ...summary })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  })()
  listings.set(dir, listing)
  try { return await listing } finally { if (listings.get(dir) === listing) listings.delete(dir) }
}
export async function loadCanvasProject(root: string, id: string): Promise<CanvasProject> { return loadFrom(await directory(root), id) }
export async function duplicateCanvasProject(root: string, id: string): Promise<CanvasProject> {
  return withCanvasProjectLock(root, id, async () => {
    const dir = await directory(root), source = await loadFrom(dir, id), newId = randomUUID()
    const sourceVoice = join(dir, `${id}-voice`), targetVoice = join(dir, `${newId}-voice`)
    let createdVoice = false
    try {
      let voiceExists = false
      try { const info = await lstat(sourceVoice); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：配音目录无效。'); voiceExists = true } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      if (voiceExists) {
        await mkdir(targetVoice, { mode: 0o700 })
        createdVoice = true
        for (const entry of await readdir(sourceVoice, { withFileTypes: true })) {
          if (entry.isDirectory() && entry.name.startsWith('build-')) continue
          if (!entry.isFile() || !/^(?:[a-f0-9-]+(?:-[a-f0-9]{64})?\.json|[a-f0-9-]+\.wav)$/i.test(entry.name)) throw new Error('白板视频：配音目录包含无效文件。')
          await copyFile(join(sourceVoice, entry.name), join(targetVoice, entry.name))
        }
      }
      return await saveCanvasProject(root, null, null, { ...source, name: `${source.name.slice(0, 77)} 副本` }, newId)
    } catch (error) { if (createdVoice) await rm(targetVoice, { recursive: true, force: true }); throw error }
  })
}
export async function deleteCanvasProject(root: string, id: string, trash: (path: string) => Promise<void>): Promise<void> {
  await withCanvasProjectLock(root, id, async () => {
    const dir = await directory(root); await loadFrom(dir, id)
    await trash(join(dir, `${id}.json`))
    const voice = join(dir, `${id}-voice`)
    try { const info = await lstat(voice); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('配音目录无效'); await trash(voice) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('工程已移到废纸篓，但配音目录未能删除，请检查工作区。') }
  })
}
export async function saveCanvasProject(root: string, id: string | null, revision: string | null, input: unknown, creationId?: string): Promise<CanvasProject> {
  const data = canvasProjectDataSchema.parse(input), dir = await directory(root), projectId = id ?? creationId ?? randomUUID(), key = join(dir, projectId)
  if (id !== null && creationId !== undefined) throw new Error('白板视频：工程编号无效。')
  if (!uuid.test(projectId) || (id !== null && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)))) throw new Error('白板视频：工程编号无效。')
  if (locks.has(key)) throw new Error('白板视频：工程正在保存，请稍后重试。')
  locks.add(key)
  let temp = ''
  try {
    if (id !== null && (await loadFrom(dir, id)).revision !== revision) throw new Error('白板视频：工程已在外部修改，请重新打开后再保存。')
    const project: CanvasProject = { ...data, id: projectId, revision: randomUUID(), updatedAt: new Date().toISOString() }
    const serialized = JSON.stringify(project)
    if (Buffer.byteLength(serialized) > 100_000_000) throw new Error('白板视频：工程超过 100 MB，请减少素材后重试。')
    temp = join(dir, `.${randomUUID()}.tmp`)
    await writeFile(temp, serialized, { flag: 'wx', mode: 0o600 })
    if (id === null && creationId !== undefined) { await link(temp, join(dir, `${projectId}.json`)); await unlink(temp); temp = '' }
    else { await rename(temp, join(dir, `${projectId}.json`)); temp = '' }
    return { ...project, revision: createHash('sha256').update(serialized).digest('hex') }
  } finally { if (temp) await unlink(temp).catch(() => {}); locks.delete(key) }
}
