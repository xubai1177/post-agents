import { app, BrowserWindow, dialog, shell, type WebContents } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, lstat, rm, writeFile, link } from 'node:fs/promises'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { canvasProjectDataSchema } from '../../../shared/canvas-project'
import { lightWoodImage } from '../../../shared/wood-background'
import { canvasPlaybackMedia } from './canvas-voice'
import { loadCanvasProject } from './canvas-project'

type Job = { id: string; child: ChildProcessWithoutNullStreams; done: Promise<boolean>; temp: string; output: string; encoded: string; frames: number; next: number; diagnostic: string; cancelled: boolean; writing: boolean }
const jobs = new Map<number, Job>()
const starting = new Set<number>()
const finished = new Map<number, string>()
function wavAudio(media: Awaited<ReturnType<typeof canvasPlaybackMedia>>): Buffer {
  const bytesPerSecond = 48000, align = 2, total = Math.ceil(media.schedule.duration * 24000) * align
  if (total <= 0 || total > 180_000_000) throw new Error('白板视频：视频时长超过导出限制。')
  const pcm = Buffer.alloc(total)
  for (const panel of media.schedule.panels) {
    const audio = media.media.find(item => item.panelId === panel.panelId)?.audio
    if (!audio) continue
    const wav = Buffer.from(audio.slice('data:audio/wav;base64,'.length), 'base64')
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 24000 || wav.readUInt16LE(34) !== 16 || wav.toString('ascii', 36, 40) !== 'data' || wav.readUInt32LE(40) + 44 > wav.length) throw new Error('白板视频：配音格式无效，请重新生成。')
    const offset = Math.round(panel.start * 24000) * align
    wav.copy(pcm, offset, 44, 44 + Math.min(wav.readUInt32LE(40), total - offset))
  }
  const header = Buffer.alloc(44); header.write('RIFF'); header.writeUInt32LE(total + 36, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(24000, 24); header.writeUInt32LE(bytesPerSecond, 28); header.writeUInt16LE(align, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(total, 40)
  return Buffer.concat([header, pcm])
}
export async function startCanvasMovie(sender: WebContents, root: string, id: string, revision: string, input: unknown, subtitles: boolean) {
  if (jobs.has(sender.id) || starting.has(sender.id)) throw new Error('白板视频：已有视频正在导出。')
  starting.add(sender.id)
  try {
  const data = canvasProjectDataSchema.parse(input), saved = await loadCanvasProject(root, id)
  if (saved.revision !== revision) throw new Error('白板视频：工程已在外部修改，请重新打开后导出。')
  const { id: _id, revision: _revision, updatedAt: _updatedAt, ...snapshot } = saved
  if (JSON.stringify(data) !== JSON.stringify(snapshot)) throw new Error('白板视频：请先保存工程，再导出视频。')
  if (data.panels.some(panel => panel.background.image?.startsWith('asset:') || panel.items.some(item => item.image?.startsWith('asset:')))) throw new Error('白板视频：画布中有缺失的图片，请重新关联后导出。')
  if (data.panels.every(panel => !panel.items.length && !panel.narration.trim() && ((!panel.background.image && panel.background.color.toLowerCase() === '#ffffff') || panel.background.image === lightWoodImage))) throw new Error('白板视频：工程没有内容，请先添加画面或旁白。')
  if (new Set(data.panels.map(panel => panel.ratio)).size !== 1) throw new Error('白板视频：画布比例不一致，请统一横竖比例后导出。')
  const media = await canvasPlaybackMedia(root, id, data, subtitles, true)
  const frames = Math.ceil(media.schedule.duration * 30)
  if (frames <= 0) throw new Error('白板视频：工程时长为零，请设置画面停留时间。')
  if (frames > 112500) throw new Error('白板视频：视频时长超过导出限制。')
  const window = BrowserWindow.fromWebContents(sender); if (!window) throw new Error('白板视频：窗口不可用。')
  const selection = await dialog.showSaveDialog(window, { title: '导出完整视频', defaultPath: `${data.name}.mp4`, filters: [{ name: 'MP4 视频', extensions: ['mp4'] }], properties: ['showOverwriteConfirmation'] })
  if (selection.canceled || !selection.filePath) return null
  try { await lstat(selection.filePath); throw new Error('白板视频：文件已存在，请选择其他名称。') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  const temp = await mkdtemp(join(tmpdir(), 'canvas-movie-'))
  try {
    await writeFile(join(temp, 'audio.wav'), wavAudio(media), { flag: 'wx', mode: 0o600 })
    if (sender.isDestroyed()) throw new Error('白板视频：窗口已关闭，已取消导出。')
    const encoded = join(dirname(selection.filePath), `.${basename(selection.filePath)}.${randomUUID()}.tmp`)
    const ffmpeg = app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), '.cache', 'ffmpeg', 'ffmpeg')
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-vcodec', 'png', '-i', 'pipe:0', '-i', join(temp, 'audio.wav'), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-b:v', '5M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-f', 'mp4', '-y', encoded], { shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    const job: Job = { id: randomUUID(), child, temp, output: selection.filePath, encoded, frames, next: 0, diagnostic: '', cancelled: false, writing: false, done: Promise.resolve(false) }
    child.stdin.on('error', () => {}); child.stdout.resume(); child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk: string) => { job.diagnostic = (job.diagnostic + chunk).slice(-4000) })
    job.done = new Promise(resolve => { child.once('error', () => resolve(false)); child.once('close', code => resolve(code === 0)) })
    jobs.set(sender.id, job); sender.once('destroyed', () => { void cancelCanvasMovie(sender) })
    return { jobId: job.id, frames, media }
  } catch (error) { await rm(temp, { recursive: true, force: true }); throw error }
  } finally { starting.delete(sender.id) }
}
function find(sender: WebContents, id: string): Job { const job = jobs.get(sender.id); if (!job || job.id !== id) throw new Error('白板视频：导出任务不存在。'); return job }
export async function writeCanvasMovieFrame(sender: WebContents, id: string, index: number, input: unknown): Promise<void> {
  const job = find(sender, id)
  if (!Number.isSafeInteger(index) || index !== job.next || index >= job.frames || !(input instanceof Uint8Array) || input.length < 64 || input.length > 16_000_000 || !Buffer.from(input.subarray(0, 8)).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('白板视频：视频帧数据无效。')
  if (job.writing) throw new Error('白板视频：视频帧正在写入。')
  if (job.cancelled || job.child.stdin.destroyed) throw new Error('白板视频：导出已取消或编码器已退出。')
  job.writing = true
  try { await new Promise<void>((resolve, reject) => { job.child.stdin.write(input, error => error ? reject(new Error('白板视频：视频编码失败。')) : resolve()) }); job.next++ } finally { job.writing = false }
}
export async function finishCanvasMovie(sender: WebContents, id: string): Promise<string> {
  const job = find(sender, id)
  try {
    if (job.writing || job.next !== job.frames) throw new Error('白板视频：视频帧不完整。')
    job.child.stdin.end(); if (!await job.done || job.cancelled) { if (job.diagnostic) console.error('画布视频编码：', job.diagnostic); throw new Error('白板视频：视频编码失败或已取消。') }
    try { await link(job.encoded, job.output) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('白板视频：文件已存在，请选择其他名称。'); throw error }
    finished.set(sender.id, job.output); return job.output
  } finally { jobs.delete(sender.id); if (job.child.pid) job.child.kill('SIGTERM'); await rm(job.encoded, { force: true }); await rm(job.temp, { recursive: true, force: true }) }
}
export async function cancelCanvasMovie(sender: WebContents, id?: string): Promise<void> {
  const job = jobs.get(sender.id); if (!job || (id && job.id !== id)) return
  jobs.delete(sender.id); job.cancelled = true; if (job.child.pid) job.child.kill('SIGTERM'); await job.done; await rm(job.encoded, { force: true }); await rm(job.temp, { recursive: true, force: true })
}
export function revealCanvasMovie(sender: WebContents): void { const path = finished.get(sender.id); if (!path) throw new Error('白板视频：没有可显示的导出文件。'); shell.showItemInFolder(path) }
