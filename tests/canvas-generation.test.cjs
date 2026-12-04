const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, readFile, writeFile, rm } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-generate-bundle-'))
const electron = join(dir, 'electron.cjs'), bundle = join(dir, 'bundle.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/whiteboard/canvas-generate'; export * from './src/main/features/whiteboard/canvas-project'; export * from './src/main/features/whiteboard/canvas-generation-record'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', alias: { electron }, external: ['better-sqlite3'], outfile: bundle, logLevel: 'silent' })
const api = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const plan = { title: '生成测试', scenes: Array.from({ length: 3 }, (_, i) => ({ focus: `场景${i}`, layout: 'list', beats: [{ narration: '这是一句旁白。', sticker: i < 2 ? `图片${i}` : '', elements: [{ type: 'text', text: '这是一段较长下划线文本', emphasis: 'underline' }] }, { narration: '这是第二句。', sticker: '', elements: [{ type: 'text', text: '结束' }] }] })) }
const asset = { name: '图片', original: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aKsAAAAASUVORK5CYII=', image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aKsAAAAASUVORK5CYII=', width: 100, height: 100, backgroundRemoved: false }
const model = async () => ({ plan, model: 'text-model', inputTokens: 12, outputTokens: 3, totalTokens: 15 })
const picture = async () => ({ asset, model: 'image-model', usage: { inputTokens: 2, outputTokens: 1, totalTokens: 3, images: 1 } })
test('外部图片和软件生成图片可混用并保留到最终工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-external-image-'))
 try {
  const calls = [], snapshots = [], provided = { ...asset, name: '外部图片' }
  const deps = { storyboard: model, image: async text => { calls.push(text); return picture() }, voice: async () => {}, providedImages: new Map([['0:0', provided]]), save: async (...args) => { const saved = await api.saveCanvasProject(...args); snapshots.push(saved); return saved } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  assert.deepEqual(calls, ['图片1'])
  assert.ok(snapshots[0].panels[0].items.some(item => item.kind === 'image' && item.image))
  assert.deepEqual(snapshots[0].panels[1].pendingStickers, ['图片1'])
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.ok(saved.panels[0].items.some(item => item.kind === 'image' && item.image))
  assert.ok(saved.panels[1].items.some(item => item.kind === 'image' && item.image))
  assert.equal(saved.assets.length, 2)
  assert.equal(saved.panels[0].pendingStickers, undefined)
  assert.equal(saved.panels[1].pendingStickers, undefined)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('所有分镜图片均由外部提供时不调用图片服务', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-all-external-'))
 try {
  const deps = { storyboard: model, image: async () => { throw new Error('不应调用图片服务') }, voice: async () => {}, providedImages: new Map([['0:0', asset], ['1:0', asset]]), save: api.saveCanvasProject }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.equal(saved.assets.length, 2)
  assert.ok(saved.panels.slice(0, 2).every(panel => panel.items.some(item => item.kind === 'image' && item.image)))
  assert.ok(!result.warnings.some(warning => warning.includes('图片生成失败')))
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('白板生成记录迁移后可独立更新并清理旧文件', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-record-migration-'))
 try {
  const voice = { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }
  const record = api.newGenerationRecord('原始主题', voice), legacyDir = join(root, '白板生成记录'), path = join(legacyDir, `${record.id}.json`)
  await mkdir(legacyDir); const content = JSON.stringify(record); await writeFile(path, content)
  assert.equal((await api.loadGenerationRecord(root, record.id)).topic, '原始主题')
  record.topic = '更新主题'; await api.saveGenerationRecord(root, record)
  assert.equal((await api.loadGenerationRecord(root, record.id)).topic, '更新主题')
  await assert.rejects(readFile(path), { code: 'ENOENT' })
  assert.equal((await api.listGenerationRecords(root)).length, 1)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('损坏的白板生成记录不会被忽略，修复后可以重试迁移', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-record-invalid-'))
 try {
  const record = api.newGenerationRecord('主题', { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }), legacyDir = join(root, '白板生成记录'), path = join(legacyDir, `${record.id}.json`)
  await mkdir(legacyDir); await writeFile(path, '{invalid')
  await assert.rejects(api.listGenerationRecords(root), /未执行迁移/)
  await writeFile(path, JSON.stringify(record))
  assert.equal((await api.listGenerationRecords(root))[0].id, record.id)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('后台生成记录只在实际运行时显示为生成中', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-active-work-'))
 try {
  const voice = { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }
  const record = api.newGenerationRecord('主题', voice); record.status = 'stopped'; await api.saveGenerationRecord(root, record)
  let started, release
  const ready = new Promise(resolve => { started = resolve })
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async (_root, _record, progress) => { progress({ phase: 'images', images: { completed: 1, total: 3 }, voice: { completed: 2, total: 4 } }); started(); await new Promise(resolve => { release = resolve }); return model() } }
  const result = api.generateCanvasProject(root, '', () => {}, deps, undefined, record.id, undefined, 'queue-job')
  await ready
  assert.equal(api.isCanvasGenerationActive(root, record.id), true)
  assert.deepEqual(api.getCanvasGenerationProgress(root, record.id), { phase: 'images', images: { completed: 1, total: 3 }, voice: { completed: 2, total: 4 } })
  release(); await result
  assert.equal(api.isCanvasGenerationActive(root, record.id), false)
  assert.equal(api.getCanvasGenerationProgress(root, record.id), null)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('分镜先保存，图片逐步保存，配音失败不影响其他画布', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-work-')), phases = [], voices = []
 try {
  const deps = { storyboard: model, image: async text => { if (text === '图片1') throw Error('failed'); return picture() }, save: api.saveCanvasProject, voice: async (_root, _id, _revision, panel) => { voices.push(panel); if (voices.length === 2) throw Error('failed') } }
  const result = await api.generateCanvasProject(root, '主题', value => phases.push(value), deps)
  const saved = await api.loadCanvasProject(root, result.project.id)
  assert.equal(saved.panels.length, 3); assert.equal(voices.length, 3)
  assert.ok(saved.panels.every(panel => panel.holdSeconds === 0))
  assert.ok(saved.panels[0].items.some(item => item.kind === 'image' && item.image))
  assert.ok(saved.panels[1].items.some(item => item.kind === 'image' && item.pendingDescription === '图片1'))
  assert.deepEqual(saved.panels[1].pendingStickers, ['图片1'])
  assert.ok(saved.panels.flatMap(panel => panel.items).every(item => !item.points || item.points.length <= 16))
  assert.equal(saved.generationUsage.length, 3); assert.ok(result.warnings.some(value => value.includes('配音生成失败')))
  assert.ok(['storyboard', 'images', 'voice'].every(phase => phases.some(entry => entry.phase === phase)))
  assert.deepEqual(phases.filter(entry => entry.phase === 'images').at(-1).images, { completed: 2, total: 2 })
  assert.deepEqual(phases.filter(entry => entry.phase === 'voice').at(-1).voice, { completed: 3, total: 3 })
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

test('在指定工程替换画布，保留工程配置并支持恢复', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-append-'))
 try {
  const original = api.storyboardToCanvas(plan, new Map()).data
  original.name = '我的工程'; original.generationConfig.analysis = '仅属于这个工程的策划要求'; original.panels.forEach(panel => { panel.ratio = 'vertical' })
  const first = await api.saveCanvasProject(root, null, null, original)
  const before = await api.loadCanvasProject(root, first.id)
  let captured, savedRecord, calls = 0
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async (_root, record) => { calls++; savedRecord = record; captured = record.generationConfig.analysis; return { ...await model(), warnings: [] } } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps, first.voice, undefined, { id: first.id, revision: first.revision })
  const saved = await api.loadCanvasProject(root, first.id)
  const backups = (await api.listCanvasProjects(root)).filter(project => project.id !== first.id)
  assert.equal(backups.length, 1)
  const backup = await api.loadCanvasProject(root, backups[0].id)
  assert.equal(backup.name, '我的工程 副本')
  assert.deepEqual(backup.panels, before.panels)
  assert.deepEqual(backup.assets, before.assets)
  assert.equal(result.project.id, first.id); assert.equal(captured, '仅属于这个工程的策划要求'); assert.equal(saved.panels.length, plan.scenes.length)
  assert.ok(saved.panels.every(panel => !before.panels.some(old => old.id === panel.id))); assert.equal(saved.name, '我的工程'); assert.equal(saved.generationConfig.analysis, captured); assert.ok(saved.panels.every(panel => panel.ratio === 'vertical')); assert.equal(saved.activePanel, 0)
  const timing = (await api.loadGenerationRecord(root, savedRecord.id)).timings
  assert.ok(timing && timing.totalMs >= timing.imagesMs && timing.totalMs >= timing.voiceMs)
  savedRecord.projectId = null; savedRecord.status = 'interrupted'; await api.saveGenerationRecord(root, savedRecord)
  const restored = await api.generateCanvasProject(root, '', () => {}, deps, undefined, savedRecord.id)
  assert.equal(restored.project.panels.length, saved.panels.length); assert.equal(calls, 1)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('生成前备份失败时保留原工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-backup-fail-'))
 try {
  const first = await api.saveCanvasProject(root, null, null, api.storyboardToCanvas(plan, new Map()).data)
  const before = await api.loadCanvasProject(root, first.id)
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async () => ({ ...await model(), warnings: [] }), duplicate: async () => { throw new Error('磁盘不可用') } }
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, deps, first.voice, undefined, { id: first.id, revision: first.revision }), /无法备份工程/)
  const current = await api.loadCanvasProject(root, first.id)
  assert.equal(current.revision, first.revision)
  assert.deepEqual(current.panels, before.panels)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('继续生成只填补未完成的图片和配音，保留手工修改', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-resume-assets-'))
 try {
  const voice = { mode: 'local', configId: '', speaker: 'voice', speed: 1 }
  const data = api.storyboardToCanvas(plan, new Map()).data
  data.panels[0].name = '手工修改的画布'
  const original = await api.saveCanvasProject(root, null, null, data)
  const record = api.newGenerationRecord('主题', voice)
  record.status = 'stopped'; record.stage = 'canvas'; record.projectId = original.id
  await api.saveGenerationRecord(root, record)
  const calls = [], voices = []
  const deps = { storyboard: model, image: async description => { calls.push(description); return picture() }, save: api.saveCanvasProject, voice: async (_root, _id, _revision, panelId) => { voices.push(panelId) }, voiceStatuses: async () => original.panels.map((panel, index) => ({ panelId: panel.id, state: index === 0 ? 'missing' : 'ready' })), workflow: async () => { throw new Error('不应重新生成分镜') } }
  const result = await api.generateCanvasProject(root, '', () => {}, deps, undefined, record.id)
  assert.deepEqual(calls, ['图片0', '图片1'])
  assert.deepEqual(voices, [original.panels[0].id])
  assert.equal(result.project.panels[0].name, '手工修改的画布')
  assert.ok(result.project.panels.slice(0, 2).every(panel => panel.items.some(item => item.image)))
  assert.equal((await api.loadGenerationRecord(root, record.id)).status, 'complete')
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('生成期间工程被修改时不追加、不覆盖，阶段记录仍可恢复', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-conflict-'))
 try {
  const first = await api.saveCanvasProject(root, null, null, api.storyboardToCanvas(plan, new Map()).data)
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async () => { await api.saveCanvasProject(root, first.id, first.revision, { ...first, name: '外部修改' }); return { ...await model(), warnings: [] } } }
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, deps, first.voice, undefined, { id: first.id, revision: first.revision }), /工程已修改/)
  const current = await api.loadCanvasProject(root, first.id); assert.equal(current.name, '外部修改'); assert.equal(current.panels.length, first.panels.length)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('替换画布前分镜失败或首次保存失败时保留原工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-replace-failure-'))
 try {
  const original = await api.saveCanvasProject(root, null, null, api.storyboardToCanvas(plan, new Map()).data)
  const before = await api.loadCanvasProject(root, original.id)
  const common = { storyboard: model, image: picture, voice: async () => {} }
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, { ...common, save: api.saveCanvasProject, workflow: async () => { throw new Error('分镜失败') } }, original.voice, undefined, { id: original.id, revision: original.revision }), /分镜失败/)
  assert.deepEqual((await api.loadCanvasProject(root, original.id)).panels, before.panels)
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, { ...common, save: async () => { throw new Error('模拟写入失败') }, workflow: async () => ({ ...await model(), warnings: [] }) }, original.voice, undefined, { id: original.id, revision: original.revision }), /无法创建画布工程/)
  assert.deepEqual((await api.loadCanvasProject(root, original.id)).panels, before.panels)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('图片请求受限并发，乱序完成后依次保存且保留所有结果', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-parallel-'))
 try {
  const pending = [], started = []
  const deps = { storyboard: model, image: text => new Promise(resolve => { started.push(text); pending.push(resolve) }), save: api.saveCanvasProject, voice: async () => {} }
  const run = api.generateCanvasProject(root, '主题', () => {}, deps)
  while (started.length < 2) await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(started, ['图片0', '图片1'])
  pending[1](await picture()); pending[0](await picture())
  const result = await run, saved = await api.loadCanvasProject(root, result.project.id)
  assert.ok(saved.panels[0].items.some(item => item.image))
  assert.ok(saved.panels[1].items.some(item => item.image))
  assert.equal(saved.generationUsage.filter(entry => entry.stage === 'image').length, 2)
 } finally { await rm(root, { recursive: true, force: true }) }
})


test('图片与配音同时生成并报告各自进度', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-overlap-'))
 try {
  let releaseImage, releaseVoice, imageStarted = false, voiceStarted = false
  const progress = []
  const imageGate = new Promise(resolve => { releaseImage = resolve }), voiceGate = new Promise(resolve => { releaseVoice = resolve })
  const deps = { storyboard: model, image: async () => { imageStarted = true; await imageGate; return picture() }, save: api.saveCanvasProject, voice: async () => { voiceStarted = true; await voiceGate } }
  const running = api.generateCanvasProject(root, '主题', value => progress.push(value), deps)
  for (let i = 0; i < 100 && (!imageStarted || !voiceStarted); i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(imageStarted && voiceStarted, '图片和配音应在对方完成前启动')
  releaseImage(); releaseVoice(); await running
  const last = progress.filter(value => value.images && value.voice).at(-1)
  assert.deepEqual(last.images, { completed: 2, total: 2 }); assert.deepEqual(last.voice, { completed: 3, total: 3 })
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('竖屏分镜使用竖向布局、保持图片比例并保留关系与时间', () => {
 const scene = { focus: '作息', layout: 'steps', beats: [0, 1].map(i => ({ narration: `步骤${i}。`, sticker: `图片${i}`, stickerCue: 0, elements: [{ type: 'text', text: `内容${i}`, cue: 0 }] })) }
 const images = new Map([['0:0', asset], ['0:1', asset]])
 const result = api.storyboardToCanvas({ title: '竖屏', scenes: [scene] }, images, 'vertical')
 const panel = result.data.panels[0], pictures = panel.items.filter(item => item.kind === 'image')
 assert.equal(panel.ratio, 'vertical'); assert.equal(pictures.length, 2)
 assert.ok(pictures[1].y > pictures[0].y + pictures[0].h)
 for (const image of pictures) assert.ok(Math.abs(image.w * 720 - image.h * 1280) < 1)
 assert.ok(panel.items.some(item => item.kind === 'arrow' && item.points?.length === 2))
 assert.ok(panel.items.every(item => item.x >= 0 && item.y >= 0 && item.x + item.w <= 1.001 && item.y + item.h <= 1.001))
 assert.ok(pictures.every(item => typeof item.cueOffset === 'number'))
})

test('竖屏关系图与同心图保留连线和圆形比例', () => {
 const diagram = { focus: '关系', layout: 'diagram', beats: [{ narration: '原因导致结果。', sticker: '', elements: [{ type: 'box', text: '原因' }, { type: 'box', text: '结果' }] }], relations: [{ from: { beat: 0, element: 0 }, to: { beat: 0, element: 1 }, label: '导致' }] }
 const concentric = { focus: '范围', layout: 'concentric', beats: ['内部', '外部'].map(text => ({ narration: `${text}。`, sticker: '', elements: [{ type: 'text', text }] })) }
 const { data } = api.storyboardToCanvas({ title: '竖屏', scenes: [diagram, concentric] }, new Map(), 'vertical')
 assert.ok(data.panels[0].items.some(item => item.kind === 'arrow'))
 const circles = data.panels[1].items.filter(item => item.kind === 'circle')
 assert.equal(circles.length, 2)
 assert.ok(circles.every(item => Math.abs(item.w * 720 - item.h * 1280) < 1))
})

test('替换竖屏工程时初始画布和图片生成后的画布均使用竖屏布局', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-vertical-'))
 try {
  const original = api.storyboardToCanvas(plan, new Map(), 'vertical').data
  const source = await api.saveCanvasProject(root, null, null, original)
  const saves = []
  const deps = { storyboard: model, image: picture, voice: async () => {}, workflow: async () => ({ ...await model(), warnings: [] }), save: async (...args) => { const saved = await api.saveCanvasProject(...args); saves.push(saved); return saved } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps, source.voice, undefined, { id: source.id, revision: source.revision })
  assert.ok(saves.length >= 2 && saves.every(project => project.panels.every(panel => panel.ratio === 'vertical')))
  const panel = result.project.panels[0], image = panel.items.find(item => item.kind === 'image' && item.image)
  assert.ok(image); assert.ok(Math.abs(image.w * 720 - image.h * 1280) < 1)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('故事布局以主图为中心，支持无文字并保留补充图的出现时间', () => {
 const images = new Map([['0:0', asset], ['0:1', asset]])
 const scene = { focus: '演示中的意外', layout: 'story', beats: [
  { narration: '投影无法连接。', sticker: '主场景', stickerCue: 0, elements: [] },
  { narration: '提前检查。', sticker: '检查连接', stickerCue: 0, elements: [{ type: 'text', text: '提前检查', cue: 0 }] }
 ] }
 for (const ratio of ['landscape', 'vertical']) {
  const result = api.storyboardToCanvas({ title: '故事', scenes: [scene] }, images, ratio)
  const items = result.data.panels[0].items, pictures = items.filter(item => item.kind === 'image')
  assert.equal(pictures.length, 2); assert.ok(pictures[0].w * pictures[0].h > pictures[1].w * pictures[1].h)
  assert.ok(ratio === 'vertical' ? pictures[1].y > pictures[0].y : pictures[1].x > pictures[0].x)
  assert.ok(pictures[1].cueOffset > pictures[0].cueOffset)
  assert.equal(items.filter(item => item.kind === 'text').length, 1)
  assert.equal(result.data.panels[0].name, scene.focus)
  assert.equal(result.warnings.filter(message => message.includes('重叠')).length, 0)
 }
})

test('单图多列尊重模型选择，不按数量替换布局', () => {
 const scene = { focus: '对比', layout: 'columns', beats: [
  { narration: '第一。', sticker: '', elements: [{ type: 'text', text: '第一' }] },
  { narration: '第二。', sticker: '', elements: [{ type: 'text', text: '第二' }] },
  { narration: '第三。', sticker: '图片', elements: [] }
 ] }
 const items = api.storyboardToCanvas({ title: '分镜', scenes: [scene] }, new Map([['0:2', asset]])).data.panels[0].items
 assert.ok(items.some(item => item.kind === 'line'))
 assert.deepEqual(items.filter(item => item.kind === 'text').map(item => item.text), ['第一', '第二'])
})

test('有真实关系和自定义位置时保留原本分栏', () => {
 const scene = { focus: '对比', layout: 'columns', beats: [
  { narration: '左。', sticker: '', elements: [{ type: 'text', text: '左', x: 5, y: 20, width: 20, height: 10 }] },
  { narration: '中。', sticker: '', elements: [{ type: 'text', text: '中' }] },
  { narration: '右。', sticker: '图片', elements: [] }
 ] }
 const result = api.storyboardToCanvas({ title: '分镜', scenes: [scene] }, new Map([['0:2', asset]]))
 assert.ok(!result.data.panels[0].items.some(item => item.kind === 'line'))
 const first = result.data.panels[0].items.find(item => item.kind === 'text' && item.text === '左')
 assert.ok(first && Math.abs(first.x - (100 + 5 * 17.2) / 1920) < .001)
})

test('模型指定多个图片位置时，不自动添加图片间的连线', () => {
 const images = new Map([['0:0', asset], ['0:1', asset]])
 const plan = { title: '对比', scenes: [{ focus: '两种情况', layout: 'story', beats: [
  { narration: '第一种。', sticker: '第一幅', stickerPosition: { x: 5, y: 10, width: 35, height: 50 }, elements: [] },
  { narration: '第二种。', sticker: '第二幅', stickerPosition: { x: 60, y: 10, width: 35, height: 50 }, elements: [] }
 ] }] }
 const items = api.storyboardToCanvas(plan, images).data.panels[0].items
 assert.equal(items.filter(item => item.kind === 'image').length, 2)
 assert.ok(!items.some(item => item.kind === 'arrow'))
})

test('完整生成在配音后执行时机检查并安全保存调整', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-align-'))
 try {
  let record, aligned = 0; const phases = []
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async (_root, value) => { record = value; return { ...await model(), warnings: [] } }, voiceStatuses: async () => [], align: async (_root, project, usage) => {
   aligned++; usage({ inputTokens: 11, outputTokens: 4, totalTokens: 15 })
   return { data: { ...project, panels: project.panels.map((panel, i) => i ? panel : { ...panel, items: panel.items.map((item, j) => j ? item : { ...item, cueOffset: 1 }) }) }, changed: true, warnings: [], voiceSnapshot: [], modelInvoked: true }
  } }
  const result = await api.generateCanvasProject(root, '主题', x => phases.push(x.phase), deps, { mode: 'local', configId: '', speaker: 'voice', speed: 1 })
  const saved = await api.loadCanvasProject(root, result.project.id), stored = await api.loadGenerationRecord(root, record.id)
  assert.equal(aligned, 1); assert.ok(phases.includes('alignment')); assert.equal(saved.panels[0].items[0].cueOffset, 1)
  assert.equal(stored.calls.at(-1).stage, 'alignment'); assert.equal(stored.calls.at(-1).status, 'success'); assert.equal(stored.calls.at(-1).totalTokens, 15)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('配音状态变化时不写入时机建议', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-align-conflict-'))
 try {
  let record
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async (_root, value) => { record = value; return { ...await model(), warnings: [] } }, voiceStatuses: async () => [{ panelId: 'other', state: 'empty' }], align: async (_root, project) => ({ data: { ...project, name: '不可写入的修改' }, changed: true, warnings: [], voiceSnapshot: [], modelInvoked: true }) }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps, { mode: 'local', configId: '', speaker: 'voice', speed: 1 })
  assert.notEqual((await api.loadCanvasProject(root, result.project.id)).name, '不可写入的修改')
  assert.ok(result.warnings.some(value => value.includes('画面时机检查未完成')))
  assert.equal((await api.loadGenerationRecord(root, record.id)).calls.at(-1).status, 'failed')
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('停止时机检查后丢弃模型建议并保留已生成内容', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-gen-align-cancel-'))
 try {
  let record
  const deps = { storyboard: model, image: picture, save: api.saveCanvasProject, voice: async () => {}, workflow: async (_root, value) => { record = value; return { ...await model(), warnings: [] } }, voiceStatuses: async () => [], align: async (_root, project) => {
   api.cancelCanvasGeneration(root)
   return { data: { ...project, name: '不应写入' }, changed: true, warnings: [], voiceSnapshot: [], modelInvoked: true }
  } }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps, { mode: 'local', configId: '', speaker: 'voice', speed: 1 })
  assert.notEqual((await api.loadCanvasProject(root, result.project.id)).name, '不应写入')
  const saved = await api.loadGenerationRecord(root, record.id)
  assert.equal(saved.status, 'stopped'); assert.equal(saved.calls.at(-1).status, 'interrupted')
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('生成画布保留名称但不额外绘制标题，元素和字幕字体随结果保存', () => {
 const modelPlan = { title: '风格', subtitleFont: 'xiaolai', scenes: [{ focus: '标题', titleFont: 'marker', layout: 'list', beats: [{ narration: '讲解重点。', sticker: '', elements: [{ type: 'text', text: '重点', font: 'smiley' }, { type: 'text', text: '说明', font: 'wenkai' }] }] }] }
 const { data } = api.storyboardToCanvas(modelPlan, new Map())
 const text = data.panels[0].items.filter(item => item.kind === 'text')
 assert.equal(data.panels[0].name, '标题')
 assert.equal(text.some(item => item.text === '标题'), false)
 assert.equal(text.find(item => item.text === '重点').fontFamily, 'Linggao Smiley Sans')
 assert.equal(text.find(item => item.text === '说明').fontFamily, 'Linggao LXGW WenKai Screen')
 assert.equal(data.subtitles.fontFamily, 'Linggao Xiaolai')
 const fallback = api.storyboardToCanvas(plan, new Map()).data
 assert.equal(fallback.subtitles.fontFamily, 'Linggao LXGW WenKai Screen')
 assert.equal(fallback.subtitles.color, '#302a24')
 assert.equal(fallback.subtitles.backgroundColor, '#fffaf1')
 assert.ok(fallback.panels.every(panel => panel.background.name === '浅木纹' && panel.background.image?.startsWith('data:image/png;base64,')))
})

test('多次重新生成及图片保存失败时保留工程已有素材', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-preserve-assets-'))
 try {
  const original = api.storyboardToCanvas(plan, new Map()).data
  original.assets = [{ ...asset, name: '原有素材' }]
  let project = await api.saveCanvasProject(root, null, null, original)
  let sequence = 0
  const deps = { storyboard: model, image: async () => ({ ...await picture(), asset: { ...asset, name: `新素材${++sequence}` } }), save: api.saveCanvasProject, voice: async () => {}, workflow: async () => model() }
  for (let i = 0; i < 2; i++) {
   await api.generateCanvasProject(root, '主题', () => {}, deps, project.voice, undefined, { id: project.id, revision: project.revision })
   project = await api.loadCanvasProject(root, project.id)
  }
  assert.deepEqual(project.assets.map(value => value.name), ['原有素材', '新素材1', '新素材2', '新素材3', '新素材4'])
  let saves = 0
  const failing = { ...deps, save: async (...args) => { if (++saves === 2) throw Error('模拟保存失败'); return api.saveCanvasProject(...args) } }
  await api.generateCanvasProject(root, '主题', () => {}, failing, project.voice, undefined, { id: project.id, revision: project.revision })
  const reopened = await api.loadCanvasProject(root, project.id)
  assert.deepEqual(reopened.assets.map(value => value.name), project.assets.map(value => value.name))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('图片异常汇总为安全提示，原始错误和敏感内容不进入生成记录', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-safe-image-error-'))
 try {
  const deps = { storyboard: model, image: async () => { throw Error('secret-token http://private-host') }, save: api.saveCanvasProject, voice: async () => {} }
  const result = await api.generateCanvasProject(root, '主题', () => {}, deps)
  assert.ok(result.warnings.some(value => value.includes('图片生成失败 2 次')))
  assert.ok(result.warnings.every(value => !value.includes('secret-token') && !value.includes('private-host')))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('关闭图片生成时保留占位与旁白配音，且不请求图片服务', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-no-images-'))
 try {
  const voice = { mode: 'local', configId: '', speaker: 'voice', speed: 1 }, phases = [], spoken = []
  const deps = { storyboard: model, image: async () => { throw Error('不得请求图片服务') }, save: api.saveCanvasProject, voice: async (_root, _id, _revision, panelId) => spoken.push(panelId), workflow: async () => ({ ...await model(), warnings: [] }) }
  const result = await api.generateCanvasProject(root, '主题', progress => phases.push(progress), deps, voice, undefined, undefined, undefined, { generateImages: false })
  const saved = await api.loadCanvasProject(root, result.project.id), records = await api.listGenerationRecords(root)
  const placeholders = saved.panels.flatMap(panel => panel.items).filter(item => item.pendingDescription)
  assert.equal(records[0].generateImages, false); assert.equal(placeholders.length, 2); assert.equal(spoken.length, 3)
  assert.ok(placeholders.every(item => !item.image && item.w > 0 && item.h > 0))
  assert.ok(saved.panels[0].pendingStickers.includes('图片0'))
  assert.ok(!result.warnings.some(warning => warning.includes('图片生成失败')))
  assert.ok(phases.some(progress => progress.phase === 'voice' && progress.images.total === 0))
  assert.ok(!saved.generationUsage.some(usage => usage.stage === 'image'))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('失败后继续使用生成记录中的图片选项', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-no-images-resume-'))
 try {
  const voice = { mode: 'local', configId: '', speaker: 'voice', speed: 1 }; let calls = 0, imageCalls = 0
  const deps = { storyboard: model, image: async () => { imageCalls++; return picture() }, save: api.saveCanvasProject, voice: async () => {}, workflow: async () => { if (++calls === 1) throw Error('分镜服务异常'); return { ...await model(), warnings: [] } } }
  await assert.rejects(api.generateCanvasProject(root, '主题', () => {}, deps, voice, undefined, undefined, undefined, { generateImages: false }), /分镜服务异常/)
  const record = (await api.listGenerationRecords(root))[0]; assert.equal(record.generateImages, false)
  const resumed = await api.generateCanvasProject(root, '', () => {}, deps, undefined, record.id)
  assert.equal(imageCalls, 0); assert.ok(resumed.project.panels[0].items.some(item => item.pendingDescription))
 } finally { await rm(root, { recursive: true, force: true }) }
})
