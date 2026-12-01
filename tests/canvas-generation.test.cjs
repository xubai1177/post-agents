const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-generate-bundle-'))
const electron = join(dir, 'electron.cjs'), bundle = join(dir, 'bundle.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/whiteboard/canvas-generate'; export * from './src/main/features/whiteboard/canvas-project'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', alias: { electron }, outfile: bundle, logLevel: 'silent' })
const api = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const plan = { title: '生成测试', scenes: Array.from({ length: 3 }, (_, i) => ({ focus: `场景${i}`, layout: 'list', beats: [{ narration: '这是一句旁白。', sticker: i < 2 ? `图片${i}` : '', elements: [{ type: 'text', text: '这是一段较长下划线文本', emphasis: 'underline' }] }, { narration: '这是第二句。', sticker: '', elements: [{ type: 'text', text: '结束' }] }] })) }
const asset = { name: '图片', original: 'data:image/png;base64,AA==', image: 'data:image/png;base64,AA==', width: 100, height: 100, backgroundRemoved: false }
const model = async () => ({ plan, model: 'text-model', inputTokens: 12, outputTokens: 3, totalTokens: 15 })
const picture = async () => ({ asset, model: 'image-model', usage: { inputTokens: 2, outputTokens: 1, totalTokens: 3, images: 1 } })
test('分镜先保存，图片逐步保存，配音失败不影响其他画布', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-work-')), phases = [], voices = []
 try {
  const deps = { storyboard: model, image: async text => { if (text === '图片1') throw Error('failed'); return picture() }, save: api.saveCanvasProject, voice: async (_root, _id, _revision, panel) => { voices.push(panel); if (voices.length === 2) throw Error('failed') } }
  const result = await api.generateCanvasProject(root, '主题', value => phases.push(value.phase), deps)
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.equal(saved.panels.length, 3); assert.equal(voices.length, 3)
  assert.ok(saved.panels.every(panel => panel.holdSeconds === 0))
  assert.ok(saved.panels[0].items.some(item => item.kind === 'image' && item.image))
  assert.ok(saved.panels[1].items.some(item => item.kind === 'image' && item.pendingDescription === '图片1'))
  assert.deepEqual(saved.panels[1].pendingStickers, ['图片1'])
  assert.ok(saved.panels.flatMap(panel => panel.items).every(item => !item.points || item.points.length <= 16))
  assert.equal(saved.generationUsage.length, 3); assert.ok(result.warnings.some(value => value.includes('配音生成失败')))
  assert.ok(phases.includes('storyboard') && phases.includes('images') && phases.includes('voice'))
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('停止生成时保留已保存的图片和待处理占位', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-cancel-'))
 try {
  let calls = 0
  const deps = { storyboard: model, image: async () => { calls++; api.cancelCanvasGeneration(root); return picture() }, save: api.saveCanvasProject, voice: async () => { throw Error('should not generate voice') } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.equal(calls, 1); assert.ok(saved.panels[0].items.some(item => item.image)); assert.ok(saved.panels[1].items.some(item => item.pendingDescription === '图片1'))
  assert.ok(result.warnings.some(value => value.includes('停止')))
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('后续保存失败时返回此前已经保存的工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-save-fail-'))
 try {
  let saves = 0
  const deps = { storyboard: model, image: picture, voice: async () => {}, save: async (...args) => { if (++saves === 3) throw Error('disk full'); return api.saveCanvasProject(...args) } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.ok(saved.panels[0].items.some(item => item.image)); assert.ok(saved.panels[1].items.some(item => item.pendingDescription))
  assert.ok(result.warnings.some(value => value.includes('无法保存')))
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('自动生成使用选择的配音配置，并贯穿逐次保存', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-voice-'))
 try {
  const chosen = { mode: 'cloud', configId: 'voice-id', speaker: 'voice_1', speed: 1.2 }
  const seen = []
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async (_root, id) => { seen.push((await api.loadCanvasProject(root, id)).voice) } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps, chosen)
  assert.deepEqual(result.project.voice, chosen); assert.equal(seen.length, 3); assert.ok(seen.every(value => JSON.stringify(value) === JSON.stringify(chosen)))
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('首次保存失败返回可处理的工程错误，不暴露底层信息', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-create-fail-'))
 try {
  const deps = { storyboard: model, image: picture, save: async () => { throw Error('private/path secret') }, voice: async () => {} }
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, deps), error => /无法创建画布工程/.test(error.message) && !error.message.includes('secret'))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('分镜修复提醒随画布生成结果返回', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-warning-'))
 try {
  const deps = { storyboard: async () => ({ ...await model(), warnings: ['画布 1：请检查画面出现时间。'] }), image: picture, save: api.saveCanvasProject, voice: async () => {} }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  assert.ok(result.warnings.includes('画布 1：请检查画面出现时间。'))
  assert.equal((await api.loadCanvasProject(root, result.project.id)).panels.length, 3)
 } finally { await rm(root, { recursive: true, force: true }) }
})
