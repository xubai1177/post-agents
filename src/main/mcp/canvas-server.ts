import { createInterface } from 'node:readline'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { app } from 'electron'
import { validateStoryboard } from '../features/whiteboard/storyboard'
import { generateCanvasProject } from '../features/whiteboard/canvas-generate'
import { loadCanvasProject, saveCanvasProject } from '../features/whiteboard/canvas-project'
import { decodeCanvasAsset, generateCanvasAsset } from '../features/whiteboard/canvas-assets'
import { generateCanvasVoice, canvasVoiceStatuses } from '../features/whiteboard/canvas-voice'
import { alignGeneratedCanvas } from '../features/whiteboard/canvas-alignment'
import { generateStoryboard } from '../features/whiteboard/storyboard-generation'
import { getDraftsDirectory, getImageSettings } from '../features/settings/settings'
import { listVoiceConfigs } from '../features/whiteboard/voice-config'
import { canvasVoiceSettingsSchema } from '../../shared/canvas-project'
import { loadGenerationRecord, newGenerationRecord, saveGenerationRecord } from '../features/whiteboard/canvas-generation-record'
import type { CanvasAsset, CanvasGenerationProgress, Storyboard } from '../../shared/whiteboard'
import catalog from '../../shared/volcengine-voices.json'

const protocolVersions = new Set(['2024-11-05', '2025-03-26', '2025-06-18'])
const tools = [{
  name: 'create_canvas_project',
  description: '根据分镜创建可编辑画布工程。可通过 images 提供 Agent 自己生成的图片；其余图片由灵稿 AI 的图片服务生成，配音使用所选软件语音服务。先调用 get_canvas_generation_options 选择音色，返回任务编号后查询状态。',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['storyboard', 'voice'], properties: {
      voice: { type: 'object', required: ['mode', 'configId', 'speaker', 'speed'], properties: { mode: { type: 'string', enum: ['local', 'cloud'] }, configId: { type: 'string', description: '云语音配置 ID；本地语音填空字符串。' }, speaker: { type: 'string', description: '从音色列表选择；本地语音填 zh_female_vv_uranus_bigtts。' }, speed: { type: 'number', minimum: 0.6, maximum: 1.6 } } },
      ratio: { type: 'string', enum: ['landscape', 'vertical'], description: '横屏或竖屏，默认横屏。' },
      images: { type: 'array', maxItems: 20, description: '可选的外部图片，按从 0 开始的场景和节拍索引对应分镜。每项提供 PNG、JPEG 或 WebP 的 base64 data URL；必须为对应节拍填写非空 sticker 描述。未提供的图片交由灵稿 AI 生成。单张最多 15 MiB，所有图片的编码数据总计最多 30 MiB。', items: { type: 'object', additionalProperties: false, required: ['sceneIndex', 'beatIndex', 'dataUrl'], properties: { sceneIndex: { type: 'integer', minimum: 0 }, beatIndex: { type: 'integer', minimum: 0 }, dataUrl: { type: 'string', description: 'data:image/png;base64,...、data:image/jpeg;base64,... 或 data:image/webp;base64,...' } } } },
      storyboard: { type: 'object', additionalProperties: false, required: ['title', 'scenes'], properties: {
        title: { type: 'string', minLength: 1, maxLength: 80 },
        scenes: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', required: ['focus', 'layout', 'beats'], properties: {
          focus: { type: 'string', minLength: 1, maxLength: 80 },
          layout: { type: 'string', enum: ['list', 'columns', 'steps', 'diagram', 'concentric', 'spotlight', 'story', 'image-single', 'image-pair', 'image-feature', 'image-triad', 'image-strip', 'image-grid'], description: 'story 需要图片；image 布局要求图片数量与模板一致。' },
          beats: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', required: ['narration', 'sticker', 'elements'], properties: {
            narration: { type: 'string', minLength: 1, maxLength: 2500 },
            sticker: { type: 'string', maxLength: 300, description: '图片描述；不需要图片时填写空字符串。' },
            elements: { type: 'array', maxItems: 32, items: { type: 'object', required: ['type', 'text'], properties: {
              type: { type: 'string', enum: ['text', 'arrow', 'box', 'circle'] }, text: { type: 'string', maxLength: 120 },
              color: { type: 'string', enum: ['ink', 'green', 'blue', 'red', 'orange'] },
              x: { type: 'number', minimum: 0, maximum: 100 }, y: { type: 'number', minimum: 0, maximum: 100 }, width: { type: 'number', minimum: 5, maximum: 100 }, height: { type: 'number', minimum: 3, maximum: 100 }
            } } }
          } } }
        } } }
      } }
    }
  }
}, {
  name: 'get_canvas_generation_options', description: '获取应用已配置的图片服务状态、语音配置和可选音色；不返回密钥。可用 search 搜索音色名称、语言或用途。',
  inputSchema: { type: 'object', properties: { search: { type: 'string', maxLength: 100 }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } } }
}, {
  name: 'get_canvas_generation_status', description: '查询画布生成任务进度、最终工程、图片和配音失败情况。',
  inputSchema: { type: 'object', required: ['jobId'], properties: { jobId: { type: 'string' } } }
}]

type Job = { status: 'running' | 'complete' | 'failed'; progress: CanvasGenerationProgress | null; projectId?: string; name?: string; warnings?: string[]; pendingImages?: number; voice?: unknown; error?: string }
const jobs = new Map<string, Job>()
function readProvidedImages(input: unknown, plan: Storyboard): Map<string, CanvasAsset> {
  const images = new Map<string, CanvasAsset>()
  if (input === undefined) return images
  if (!Array.isArray(input) || input.length > 20) throw new Error('外部图片最多 20 张。')
  let encodedLength = 0
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('外部图片格式无效。')
    const item = raw as Record<string, unknown>, { sceneIndex, beatIndex, dataUrl } = item
    if (typeof sceneIndex !== 'number' || !Number.isSafeInteger(sceneIndex) || sceneIndex < 0 || typeof beatIndex !== 'number' || !Number.isSafeInteger(beatIndex) || beatIndex < 0 || typeof dataUrl !== 'string') throw new Error('外部图片的场景、节拍或数据无效。')
    const beat = plan.scenes[sceneIndex]?.beats[beatIndex], key = `${sceneIndex}:${beatIndex}`
    if (!beat?.sticker) throw new Error('外部图片必须对应存在且填写了图片描述的分镜节拍。')
    if (images.has(key)) throw new Error('同一个分镜节拍不能提供多张图片。')
    encodedLength += dataUrl.length
    if (encodedLength > 30 * 1024 * 1024 || dataUrl.length > 21 * 1024 * 1024) throw new Error('外部图片数据过大。')
    const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
    if (!match || match[1].length % 4 !== 0) throw new Error('外部图片必须是有效的 PNG、JPEG 或 WebP base64 数据。')
    const bytes = Buffer.from(match[1], 'base64')
    if (bytes.toString('base64') !== match[1]) throw new Error('外部图片 base64 数据无效。')
    images.set(key, decodeCanvasAsset(bytes, beat.sticker))
  }
  return images
}
async function createProject(input: unknown): Promise<unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('工具参数无效。')
  const args = input as Record<string, unknown>
  if (args.ratio !== undefined && args.ratio !== 'landscape' && args.ratio !== 'vertical') throw new Error('画布比例无效。')
  if (Buffer.byteLength(JSON.stringify({ ...args, images: undefined })) > 500_000) throw new Error('分镜数据超过 500 KB。')
  const chosen = process.env.LINGGAO_WORKSPACE || await getDraftsDirectory()
  if (!chosen || !isAbsolute(chosen)) throw new Error('请先在灵稿 AI 中打开工作区。')
  const root = await realpath(chosen)
  if (!(await lstat(root)).isDirectory()) throw new Error('工作区目录无效。')
  const plan = validateStoryboard(args.storyboard)
  const providedImages = readProvidedImages(args.images, plan)
  const parsedVoice = canvasVoiceSettingsSchema.safeParse(args.voice)
  if (!parsedVoice.success) throw new Error('配音设置无效，请先查询可用配音。')
  const voice = parsedVoice.data
  if (voice.mode === 'local' && process.platform !== 'darwin') throw new Error('本地配音仅支持 macOS，请选择云语音。')
  if (voice.mode === 'cloud' && !(await listVoiceConfigs()).some(item => item.id === voice.configId && item.hasKey)) throw new Error('语音配置不可用，请在软件中配置。')
  const needsImages = plan.scenes.some((scene, si) => scene.beats.some((beat, bi) => beat.sticker && !providedImages.has(`${si}:${bi}`)))
  if (needsImages) { const imageConfig = await getImageSettings(); if (!imageConfig.apiKey || !imageConfig.apiUrl || !imageConfig.model) throw new Error('请先在灵稿 AI 设置中配置图片模型。') }
  const record = newGenerationRecord(plan.title, voice)
  record.storyboard = plan
  record.status = 'stopped'
  await saveGenerationRecord(root, record)
  const jobId = record.id, job: Job = { status: 'running', progress: null }; jobs.set(jobId, job)
  const deps = { storyboard: generateStoryboard, image: generateCanvasAsset, save: saveCanvasProject, voice: generateCanvasVoice, align: alignGeneratedCanvas, voiceStatuses: canvasVoiceStatuses, providedImages,
    workflow: async () => ({ plan, warnings: [], model: '外部 Agent', inputTokens: null, outputTokens: null, totalTokens: null }) }
  void generateCanvasProject(root, plan.title, value => { job.progress = value }, deps, voice, jobId, undefined, jobId, { generateImages: true, ratio: args.ratio === 'vertical' ? 'vertical' : 'landscape' }).then(async ({ project, warnings }) => {
    job.projectId = project.id; job.name = project.name; job.warnings = warnings
    job.pendingImages = project.panels.reduce((sum, panel) => sum + (panel.pendingStickers?.length ?? 0), 0)
    try { job.voice = await canvasVoiceStatuses(root, project.id, { voice: project.voice, panels: project.panels.map(({ id, narration }) => ({ id, narration })) }) } catch { job.warnings.push('无法查询配音状态，请在应用中检查。') }
    job.status = 'complete'
  }).catch(async error => { try { const saved = await loadGenerationRecord(root, jobId); if (saved.projectId) { await loadCanvasProject(root, saved.projectId); job.projectId = saved.projectId } } catch { /* Preserve the original failure. */ }; job.status = 'failed'; job.error = error instanceof Error ? error.message : '生成失败，请检查应用配置。' })
  return { jobId, status: 'running', message: '生成中，请用 get_canvas_generation_status 查询。' }
}

async function generationOptions(input: unknown): Promise<unknown> {
  const params = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const search = typeof params.search === 'string' ? params.search.trim().toLowerCase().slice(0, 100) : ''
  const offset = typeof params.offset === 'number' && Number.isSafeInteger(params.offset) && params.offset >= 0 ? params.offset : 0
  const limit = typeof params.limit === 'number' && Number.isSafeInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 100) : 50
  const voices = catalog.voices.filter(item => `${item.name} ${item.id} ${item.category} ${item.language}`.toLowerCase().includes(search))
  const configs = (await listVoiceConfigs()).map(({ id, name, provider, hasKey }) => ({ id, name, provider, hasKey }))
  const image = await getImageSettings()
  return { imageConfigured: Boolean(image.apiKey && image.apiUrl && image.model), imageModel: image.model, localVoiceAvailable: process.platform === 'darwin', voiceConfigs: configs, voices: voices.slice(offset, offset + limit), totalVoices: voices.length, nextOffset: offset + limit < voices.length ? offset + limit : null }
}

type Request = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
function send(value: unknown): void { process.stdout.write(`${JSON.stringify(value)}\n`) }
function response(id: unknown, result: unknown): void { send({ jsonrpc: '2.0', id, result }) }
function failure(id: unknown, code: number, message: string): void { send({ jsonrpc: '2.0', id, error: { code, message } }) }
async function handle(line: string): Promise<void> {
  let request: Request
  try { request = JSON.parse(line) as Request } catch { failure(null, -32700, 'Parse error'); return }
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') { failure(null, -32600, 'Invalid Request'); return }
  if (request.id === undefined) return
  if (!(typeof request.id === 'string' || (typeof request.id === 'number' && Number.isInteger(request.id)))) { failure(null, -32600, 'Invalid Request'); return }
  const params = request.params && typeof request.params === 'object' && !Array.isArray(request.params) ? request.params as Record<string, unknown> : {}
  if (request.method === 'initialize') {
    const version = typeof params.protocolVersion === 'string' && protocolVersions.has(params.protocolVersion) ? params.protocolVersion : '2025-06-18'
    response(request.id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'linggao-canvas', version: '1.0.0' } }); return
  }
  if (request.method === 'ping') { response(request.id, {}); return }
  if (request.method === 'tools/list') { response(request.id, { tools }); return }
  if (request.method === 'tools/call') {
    if (!['create_canvas_project', 'get_canvas_generation_options', 'get_canvas_generation_status'].includes(String(params.name))) { failure(request.id, -32602, 'Unknown tool'); return }
    try {
      let result: unknown
      if (params.name === 'create_canvas_project') result = await createProject(params.arguments)
      else if (params.name === 'get_canvas_generation_options') result = await generationOptions(params.arguments)
      else {
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments as Record<string, unknown> : {}
        if (typeof args.jobId !== 'string' || !jobs.has(args.jobId)) throw new Error('生成任务不存在或 MCP 服务已重启。')
        result = { jobId: args.jobId, ...jobs.get(args.jobId) }
      }
      response(request.id, { content: [{ type: 'text', text: JSON.stringify(result) }] })
    }
    catch (error) { response(request.id, { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : '创建工程失败。' }] }) }
    return
  }
  failure(request.id, -32601, 'Method not found')
}

export function startCanvasMcp(): void {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let queue = Promise.resolve()
  input.on('line', line => { queue = queue.then(() => handle(line)).catch(error => { console.error('MCP 请求处理失败', error) }) })
  input.on('close', () => { void queue.finally(() => app.quit()) })
}
