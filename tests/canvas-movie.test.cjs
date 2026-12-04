const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readFile } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { buildSync } = require('esbuild')
const bundleDir = mkdtempSync(join(tmpdir(), 'canvas-movie-test-'))
const stub = join(bundleDir, 'electron.cjs'), output = join(bundleDir, 'bundle.cjs')
writeFileSync(stub, `exports.app={isPackaged:false,getAppPath:()=>process.cwd()};exports.BrowserWindow={fromWebContents:()=>({})};exports.dialog={showSaveDialog:async()=>({canceled:false,filePath:process.env.CANVAS_TEST_OUTPUT})};exports.shell={showItemInFolder:()=>{}}`)
buildSync({ stdin: { contents: `export * from './src/main/features/whiteboard/canvas-project'; export * from './src/main/features/whiteboard/canvas-voice'; export * from './src/main/features/whiteboard/canvas-movie'; export * from './src/shared/canvas-playback'`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['better-sqlite3'], alias: { electron: stub }, outfile: output, logLevel: 'silent' })
const api = require(output)
after(() => rm(bundleDir, { recursive: true, force: true }))
test('静止画面仅在字幕或元素可见性改变时重新绘制', () => {
  const panel = { id: 'panel', items: [{ id: 'a' }, { id: 'b', hideAt: 5 }] }
  const data = { panels: [panel] }, playback = { schedule: { ok: true, duration: 10, panels: [{ panelId: 'panel', start: 0, end: 10, drawingEnd: 2 }] }, media: [{ panelId: 'panel', captions: [{ text: '一', start: 2, duration: 2 }, { text: '二', start: 4, duration: 3 }] }] }
  assert.equal(api.staticCanvasFrameKey(data, playback, 1, true), null)
  assert.equal(api.staticCanvasFrameKey(data, playback, 2, true), api.staticCanvasFrameKey(data, playback, 3, true))
  assert.notEqual(api.staticCanvasFrameKey(data, playback, 3, true), api.staticCanvasFrameKey(data, playback, 4, true))
  assert.notEqual(api.staticCanvasFrameKey(data, playback, 4.5, true), api.staticCanvasFrameKey(data, playback, 5, true))
})
function wav() { const data = Buffer.alloc(4800), h = Buffer.alloc(44); h.write('RIFF'); h.writeUInt32LE(data.length + 36,4); h.write('WAVEfmt ',8); h.writeUInt32LE(16,16); h.writeUInt16LE(1,20); h.writeUInt16LE(1,22); h.writeUInt32LE(24000,24); h.writeUInt32LE(48000,28); h.writeUInt16LE(2,32); h.writeUInt16LE(16,34); h.write('data',36); h.writeUInt32LE(data.length,40); return Buffer.concat([h,data]) }
test('默认浅木纹的空画布仍不能导出空视频', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-empty-wood-')), sender = new EventEmitter(); sender.id = 4321; sender.isDestroyed = () => false
  try {
    const image = `data:image/png;base64,${(await readFile('src/renderer/public/canvas-backgrounds/light-birch.png')).toString('base64')}`
    const data = { version: 1, name: '空工程', panels: [{ id: randomUUID(), name: '画布 1', narration: '', holdSeconds: 2, items: [], background: { color: '#f5e7d0', image, name: '浅木纹', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' }], assets: [], activePanel: 0, pen: 'none' }
    const project = await api.saveCanvasProject(root, null, null, data)
    await assert.rejects(api.startCanvasMovie(sender, root, project.id, project.revision, data, true), /没有内容/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('隔离工程可生成带音轨的 MP4，并保护既有文件', { skip: process.env.CANVAS_REAL_MOVIE !== '1' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-movie-workspace-')), sender = new EventEmitter(); sender.id = 12345; sender.isDestroyed = () => false
  try {
    const panelId = randomUUID(), data = { version: 1, name: '测试', voice: { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }, panels: [{ id: panelId, name: '画布 1', narration: '你好。', holdSeconds: .1, items: [], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' }], assets: [], activePanel: 0, pen: 'none' }
    const project = await api.saveCanvasProject(root, null, null, data)
    await api.generateCanvasVoice(root, project.id, project.revision, panelId, async () => wav())
    process.env.CANVAS_TEST_OUTPUT = join(root, 'out.mp4')
    const job = await api.startCanvasMovie(sender, root, project.id, project.revision, data, true)
    assert.equal(job.media.media[0].captions[0].text, '你好。')
    const png = await readFile('src/renderer/public/icon.png')
    for (let i = 0; i < job.frames; i++) await api.writeCanvasMovieFrame(sender, job.jobId, i, png)
    const result = await api.finishCanvasMovie(sender, job.jobId), bytes = await readFile(result)
    assert.equal(bytes.toString('ascii', 4, 8), 'ftyp'); assert.ok(bytes.includes(Buffer.from('soun')))
    const silentPanel = { ...data.panels[0], id: randomUUID(), name: '无配音画布', narration: '尚未生成配音。' }
    const mixedVoices = { ...data, panels: [...data.panels, silentPanel] }
    const mixedVoicesProject = await api.saveCanvasProject(root, null, null, mixedVoices)
    await api.generateCanvasVoice(root, mixedVoicesProject.id, mixedVoicesProject.revision, panelId, async () => wav())
    process.env.CANVAS_TEST_OUTPUT = join(root, 'mixed-voice.mp4')
    const mixedJob = await api.startCanvasMovie(sender, root, mixedVoicesProject.id, mixedVoicesProject.revision, mixedVoices, true)
    assert.deepEqual(mixedJob.media.silentPanels, [silentPanel.id])
    assert.deepEqual(mixedJob.media.media.map(item => item.panelId), [panelId])
    for (let i = 0; i < mixedJob.frames; i++) await api.writeCanvasMovieFrame(sender, mixedJob.jobId, i, png)
    const mixedResult = await api.finishCanvasMovie(sender, mixedJob.jobId)
    assert.equal((await readFile(mixedResult)).toString('ascii', 4, 8), 'ftyp')
    process.env.CANVAS_TEST_OUTPUT = join(root, 'out.mp4')
    const before = Buffer.from(bytes)
    await assert.rejects(api.startCanvasMovie(sender, root, project.id, project.revision, data, true), /文件已存在/)
    assert.deepEqual(await readFile(result), before)
    process.env.CANVAS_TEST_OUTPUT = join(root, 'cancelled.mp4')
    const cancelled = await api.startCanvasMovie(sender, root, project.id, project.revision, data, true)
    await api.cancelCanvasMovie(sender, cancelled.jobId)
    await assert.rejects(api.writeCanvasMovieFrame(sender, cancelled.jobId, 0, png), /不存在/)
    await assert.rejects(readFile(process.env.CANVAS_TEST_OUTPUT), /ENOENT/)
    const blank = { ...data, panels: [{ ...data.panels[0], narration: '' }] }
    const blankProject = await api.saveCanvasProject(root, null, null, blank)
    await assert.rejects(api.startCanvasMovie(sender, root, blankProject.id, blankProject.revision, blank, true), /没有内容/)
    const mixed = { ...data, panels: [data.panels[0], { ...data.panels[0], id: randomUUID(), ratio: 'vertical' }] }
    const mixedProject = await api.saveCanvasProject(root, null, null, mixed)
    await assert.rejects(api.startCanvasMovie(sender, root, mixedProject.id, mixedProject.revision, mixed, false), /比例不一致/)
  } finally { delete process.env.CANVAS_TEST_OUTPUT; await rm(root, { recursive: true, force: true }) }
})

test('导出准备允许缺少配音并保留其他画布配音', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-silent-movie-')), sender = new EventEmitter(); sender.id = 781; sender.isDestroyed = () => false
  try {
    const ids = [randomUUID(), randomUUID()]
    const data = { version: 1, name: '测试', voice: { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }, panels: ids.map((id, index) => ({ id, name: `画布 ${index + 1}`, narration: `第${index + 1}段。`, holdSeconds: .1, items: [], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' })), assets: [], activePanel: 0, pen: 'none' }
    const project = await api.saveCanvasProject(root, null, null, data)
    await api.generateCanvasVoice(root, project.id, project.revision, ids[0], async () => wav())
    process.env.CANVAS_TEST_OUTPUT = join(root, 'silent.mp4')
    const job = await api.startCanvasMovie(sender, root, project.id, project.revision, data, true)
    assert.deepEqual(job.media.silentPanels, [ids[1]])
    assert.deepEqual(job.media.media.map(value => value.panelId), [ids[0]])
    assert.equal(job.media.schedule.panels.length, 2)
    assert.ok(job.frames > 0)
    await api.cancelCanvasMovie(sender, job.jobId)
    const silentProject = await api.saveCanvasProject(root, null, null, data)
    const silentJob = await api.startCanvasMovie(sender, root, silentProject.id, silentProject.revision, data, true)
    assert.deepEqual(silentJob.media.silentPanels, ids)
    assert.equal(silentJob.media.media.length, 0)
    await api.cancelCanvasMovie(sender, silentJob.jobId)
  } finally { delete process.env.CANVAS_TEST_OUTPUT; await rm(root, { recursive: true, force: true }) }
})
