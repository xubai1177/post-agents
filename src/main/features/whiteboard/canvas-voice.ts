import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { canvasVoiceSnapshotSchema, type CanvasProjectData, type CanvasVoiceStatus } from '../../../shared/canvas-project'
import { buildCanvasPlaybackSchedule } from '../../../shared/canvas-timeline'
import { splitDisplayCaptions } from '../../../shared/canvas-caption-segmentation'
import { canvasProjectDataSchema } from '../../../shared/canvas-project'
import { loadCanvasProject, withCanvasProjectLock } from './canvas-project'
import { prepareAudioTimeline } from './audio-timeline'
import { resolveVoiceConfig } from './voice-config'
import { synthesizeLocalVoice } from './local-voice'
import { synthesizeVolcengine } from './volcengine-voice'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const running = new Set<string>()
type Config = Awaited<ReturnType<typeof resolveVoiceConfig>> | null
async function folder(root: string, projectId: string): Promise<string> {
  if (!uuid.test(projectId)) throw new Error('白板视频：工程编号无效。')
  const parent = join(root, '白板画布工程'), dir = join(parent, `${projectId}-voice`)
  for (const path of [parent, dir]) { await mkdir(path, { recursive: true }); const info = await lstat(path); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('白板视频：配音目录无效。') }
  return dir
}
async function configFor(voice: CanvasProjectData['voice']): Promise<Config> { return voice.mode === 'local' ? null : resolveVoiceConfig(voice.configId) }
function signature(text: string, voice: CanvasProjectData['voice'], config: Config): string {
  return createHash('sha256').update(JSON.stringify([text, voice.mode, voice.speed, voice.mode === 'cloud' ? voice.speaker : '', config?.cacheId ?? '', config?.provider ?? ''])).digest('hex')
}
type RecordFile = { signature: string; audio: string; duration: number; captions?: { text: string; start: number; duration: number }[]; captionIssue?: string }
async function record(dir: string, id: string, digest?: string): Promise<RecordFile | null> {
  try {
    const path = join(dir, digest ? `${id}-${digest}.json` : `${id}.json`), info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 200_000) throw new Error('invalid')
    const data: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!data || typeof data !== 'object' || !('signature' in data) || typeof data.signature !== 'string' || !/^[a-f0-9]{64}$/.test(data.signature) || !('audio' in data) || typeof data.audio !== 'string' || !/^[a-f0-9-]{36}\.wav$/i.test(data.audio) || !('duration' in data) || typeof data.duration !== 'number' || !Number.isFinite(data.duration) || data.duration <= 0) throw new Error('invalid')
    const audioInfo = await lstat(join(dir, data.audio)); if (!audioInfo.isFile() || audioInfo.isSymbolicLink() || audioInfo.size < 256 || audioInfo.size > 30_000_000) throw new Error('invalid')
    const audioDuration = data.duration
    let captions: RecordFile['captions']
    if ('captions' in data && Array.isArray(data.captions) && data.captions.every(c => c && typeof c.text === 'string' && c.text.length <= 200 && typeof c.start === 'number' && Number.isFinite(c.start) && c.start >= 0 && typeof c.duration === 'number' && Number.isFinite(c.duration) && c.duration > 0 && c.start + c.duration <= audioDuration + .001)) captions = splitDisplayCaptions(data.captions)
    return { signature: data.signature, audio: data.audio, duration: data.duration, captions, captionIssue: 'captionIssue' in data && typeof data.captionIssue === 'string' ? data.captionIssue.slice(0, 500) : undefined }
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw new Error('白板视频：配音文件损坏，请重新生成。') }
}
async function matchingRecord(dir: string, id: string, digest: string): Promise<RecordFile | null> {
  return await record(dir, id, digest) ?? await record(dir, id)
}
export async function canvasVoiceStatuses(root: string, id: string, input: unknown): Promise<CanvasVoiceStatus[]> {
  const data = canvasVoiceSnapshotSchema.parse(input); await loadCanvasProject(root, id)
  const dir = await folder(root, id); let config: Config = null, unavailable = false
  try { config = await configFor(data.voice) } catch { unavailable = true }
  return Promise.all(data.panels.map(async panel => {
    if (!panel.narration.trim()) return { panelId: panel.id, state: 'empty' as const }
    let saved: RecordFile | null
    try { saved = unavailable ? await record(dir, panel.id) : await matchingRecord(dir, panel.id, signature(panel.narration, data.voice, config)) } catch { return { panelId: panel.id, state: 'missing' as const } }
    if (!saved) return { panelId: panel.id, state: 'missing' as const }
    if (unavailable) return { panelId: panel.id, state: 'unavailable' as const }
    if (saved.signature !== signature(panel.narration, data.voice, config)) return { panelId: panel.id, state: 'stale' as const }
    return { panelId: panel.id, state: 'ready' as const, duration: saved.duration, captions: saved.captions, ...(!saved.captions?.length ? { captionIssue: '缺少字幕时间' } : {}) }
  }))
}
export function splitCanvasNarration(text: string): string[] {
  const result: string[] = []
  let part = ''
  for (const char of text) {
    part += char
    if ('。！？!?；;'.includes(char) || (part.length >= 40 && '，,、'.includes(char)) || part.length >= 100) {
      if (part.trim()) result.push(part.trim())
      part = ''
    }
  }
  if (part.trim()) result.push(part.trim())
  return result
}
export async function generateCanvasVoice(root: string, id: string, revision: string, panelId: string, localSynthesis: typeof synthesizeLocalVoice = synthesizeLocalVoice, input?: unknown, generation = false): Promise<void> {
  if (!uuid.test(panelId) || !/^[a-f0-9]{64}$/.test(revision)) throw new Error('白板视频：画布或工程版本无效。')
  const lock = `${root}:${id}`; if (running.has(lock)) throw new Error('白板视频：配音正在生成，请稍后重试。'); running.add(lock)
  let temp = ''
  try {
    const project = await loadCanvasProject(root, id)
    const draft = input === undefined ? null : canvasVoiceSnapshotSchema.parse(input)
    if (project.revision !== revision && !generation) throw new Error('白板视频：工程已在外部修改，请重新打开后再生成。')
    if (generation && !draft) throw new Error('白板视频：缺少配音生成快照。')
    const panel = (draft ?? project).panels.find(item => item.id === panelId); if (!panel?.narration.trim()) throw new Error('白板视频：请先输入旁白。')
    const voice = draft?.voice ?? project.voice
    const config = await configFor(voice), dir = await folder(root, id), digest = signature(panel.narration, voice, config)
    const matchesCurrent = async (current: typeof project) => {
      const currentPanel = current.panels.find(item => item.id === panelId)
      return !!currentPanel && signature(currentPanel.narration, current.voice, await configFor(current.voice)) === digest
    }
    if (generation && !await matchesCurrent(project)) throw new Error('白板视频：旁白或配音设置已更改，请重新生成。')
    temp = join(dir, `build-${randomUUID()}`); await mkdir(temp, { mode: 0o700 })
    const text = panel.narration.replace(/[\r\n\t]+/g, ' ').trim()
    const parts = splitCanvasNarration(text)
    const segments: { text: string; audioPath: string }[] = new Array(parts.length)
    let nextPart = 0
    const synthesize = async () => {
      while (nextPart < parts.length) {
        const index = nextPart++, part = parts[index]
        const sound = config ? await synthesizeVolcengine(config.provider, part, voice.speaker, voice.speed, new AbortController().signal, fetch, async () => config.key, config.url) : await localSynthesis(part, voice.speed, temp, new AbortController().signal)
        const audioPath = join(temp, `voice-${index}.wav`)
        await writeFile(audioPath, sound, { flag: 'wx', mode: 0o600 })
        segments[index] = { text: part, audioPath }
      }
    }
    // Settle all workers before deleting their temporary files if one fails.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(config ? 3 : 1, parts.length) }, () => synthesize()))
    const failed = workers.find(result => result.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
    const timeline = await prepareAudioTimeline([{ beats: [{ segments }] }], temp), audioInfo = await lstat(timeline.audioPath)
    if (audioInfo.size > 30_000_000) throw new Error('白板视频：配音超过大小限制，请缩短旁白。')
    const wav = await readFile(timeline.audioPath), duration = wav.readUInt32LE(40) / wav.readUInt32LE(28)
    const captions = splitDisplayCaptions(timeline.segments.map(({ text, start, duration }) => ({ text, start, duration })))
    await withCanvasProjectLock(root, id, async () => {
      const current = await loadCanvasProject(root, id)
      if (generation ? !await matchesCurrent(current) : current.revision !== revision) throw new Error('白板视频：生成期间工程已修改，请重新打开后重试。')
      if (signature(panel.narration, voice, await configFor(voice)) !== digest) throw new Error('白板视频：语音配置已改变，请重新生成。')
      const supersededDraft = draft ? null : await record(dir, panelId, digest).catch(() => null)
      const previous = await record(dir, panelId, draft ? digest : undefined).catch(() => null), audio = `${randomUUID()}.wav`, audioPath = join(dir, audio), indexTemp = join(temp, 'index.json')
      await writeFile(indexTemp, JSON.stringify({ signature: digest, audio, duration, captions }), { flag: 'wx', mode: 0o600 })
      await rename(timeline.audioPath, audioPath)
      try { await rename(indexTemp, join(dir, draft ? `${panelId}-${digest}.json` : `${panelId}.json`)) } catch (error) { await rm(audioPath, { force: true }); throw error }
      if (supersededDraft) await rm(join(dir, `${panelId}-${digest}.json`), { force: true }).then(async () => { if (supersededDraft.audio !== previous?.audio) await rm(join(dir, supersededDraft.audio), { force: true }) }).catch(() => {})
      if (previous && previous.audio !== audio) await rm(join(dir, previous.audio), { force: true }).catch(() => {})
    })
  } finally { if (temp) await rm(temp, { recursive: true, force: true }); running.delete(lock) }
}
export async function previewCanvasVoice(root: string, id: string, input: unknown, panelId: string): Promise<string> {
  if (!uuid.test(panelId)) throw new Error('白板视频：画布编号无效。')
  const states = await canvasVoiceStatuses(root, id, input), state = states.find(item => item.panelId === panelId)
  if (state?.state !== 'ready') throw new Error('白板视频：配音尚未生成或需要更新。')
  const data = canvasVoiceSnapshotSchema.parse(input), panel = data.panels.find(item => item.id === panelId)
  if (!panel) throw new Error('白板视频：画布不存在。')
  const dir = await folder(root, id), saved = await matchingRecord(dir, panelId, signature(panel.narration, data.voice, await configFor(data.voice))); if (!saved) throw new Error('白板视频：配音文件不存在，请重新生成。')
  return `data:audio/wav;base64,${(await readFile(join(dir, saved.audio))).toString('base64')}`
}

/** Derive a complete schedule only when every spoken canvas has current audio. */
export async function canvasPlaybackSchedule(root: string, id: string, input: unknown) {
  const data = canvasProjectDataSchema.parse(input)
  const voices = await canvasVoiceStatuses(root, id, { voice: data.voice, panels: data.panels.map(({ id, narration }) => ({ id, narration })) })
  return buildCanvasPlaybackSchedule(data.panels, voices)
}

export async function canvasPlaybackMedia(root: string, id: string, input: unknown, subtitles: boolean, allowSilent = false) {
  const data = canvasProjectDataSchema.parse(input)
  const voices = await canvasVoiceStatuses(root, id, { voice: data.voice, panels: data.panels.map(({ id, narration }) => ({ id, narration })) })
  const schedule = buildCanvasPlaybackSchedule(data.panels, voices, allowSilent)
  const ready = new Set(voices.filter(voice => voice.state === 'ready').map(voice => voice.panelId))
  const silentPanels = data.panels.filter(panel => panel.narration.trim() && !ready.has(panel.id)).map(panel => panel.id)
  if (!schedule.ok) throw new Error(`白板视频：${schedule.issues.map(issue => data.panels.find(panel => panel.id === issue.panelId)?.name ?? '画布').join('、')}的配音未生成或需要更新。`)
  const dir = await folder(root, id), config = ready.size ? await configFor(data.voice) : null
  let totalBytes = 0
  const media: { panelId: string; audio: string; captions: { text: string; start: number; duration: number }[] }[] = []
  for (const panel of data.panels) {
    if (!panel.narration.trim() || !ready.has(panel.id)) continue
    const saved = await matchingRecord(dir, panel.id, signature(panel.narration, data.voice, config))
    if (!saved) throw new Error(`白板视频：${panel.name}的配音不存在，请重新生成。`)
    if (saved.signature !== signature(panel.narration, data.voice, config)) throw new Error(`白板视频：${panel.name}的配音已改变，请重新生成。`)
    if (subtitles && !saved.captions?.length) throw new Error(`白板视频：${panel.name}的配音缺少字幕时间，请重新生成配音或关闭字幕后预览。`)
    const bytes = await readFile(join(dir, saved.audio)); totalBytes += bytes.length
    if (totalBytes > 150_000_000) throw new Error('白板视频：配音总大小超过预览限制，请减少画布或旁白。')
    media.push({ panelId: panel.id, audio: `data:audio/wav;base64,${bytes.toString('base64')}`, captions: saved.captions ?? [] })
  }
  return { schedule, media, silentPanels }
}

/** Save manual timing corrections against the exact audio and caption version shown to the user. */
export async function updateCanvasCaptionTimes(root: string, id: string, revision: string, panelId: string, expected: unknown, next: unknown): Promise<void> {
  if (!uuid.test(panelId) || !/^[a-f0-9]{64}$/.test(revision) || !Array.isArray(expected) || !Array.isArray(next) || expected.length === 0 || expected.length !== next.length || expected.length > 1000) throw new Error('白板视频：字幕时间数据无效。')
  await withCanvasProjectLock(root, id, async () => {
    const project = await loadCanvasProject(root, id)
    if (project.revision !== revision) throw new Error('白板视频：工程已更改，请重新打开后调整字幕。')
    const panel = project.panels.find(item => item.id === panelId)
    if (!panel) throw new Error('白板视频：画布不存在。')
    const dir = await folder(root, id), digest = signature(panel.narration, project.voice, await configFor(project.voice)), draftRecord = await record(dir, panelId, digest), saved = draftRecord ?? await record(dir, panelId)
    if (!saved || !saved.captions || saved.signature !== signature(panel.narration, project.voice, await configFor(project.voice))) throw new Error('白板视频：配音已改变，请刷新后重新调整字幕。')
    if (JSON.stringify(saved.captions) !== JSON.stringify(expected)) throw new Error('白板视频：字幕已改变，请刷新后重新调整。')
    let end = 0
    const captions = next.map((item, index) => {
      if (!item || typeof item !== 'object' || !('text' in item) || item.text !== saved.captions![index].text || !('start' in item) || typeof item.start !== 'number' || !Number.isFinite(item.start) || item.start < 0 || !('duration' in item) || typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration <= 0 || item.start < end - .000001 || item.start + item.duration > saved.duration + .000001) throw new Error('白板视频：字幕时间无效，请确保不重叠且不超出配音。')
      end = item.start + item.duration
      return { text: item.text, start: item.start, duration: item.duration }
    })
    const temp = join(dir, `.caption-${randomUUID()}.json`)
    try { await writeFile(temp, JSON.stringify({ signature: saved.signature, audio: saved.audio, duration: saved.duration, captions }), { flag: 'wx', mode: 0o600 }); await rename(temp, join(dir, draftRecord ? `${panelId}-${digest}.json` : `${panelId}.json`)) } finally { await rm(temp, { force: true }).catch(() => {}) }
  })
}
