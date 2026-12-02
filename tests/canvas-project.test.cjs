const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readFile, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { buildSync } = require('esbuild')
const { mkdtempSync } = require('node:fs')
const bundleDir = mkdtempSync(join(tmpdir(), 'canvas-project-bundle-'))
const bundle = join(bundleDir, 'canvas-project.cjs')
buildSync({ entryPoints: ['src/main/features/whiteboard/canvas-project.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' })
const store = require(bundle)
const { after } = require('node:test')
after(() => rm(bundleDir, { recursive: true, force: true }))
const data = () => ({ version: 1, name: '测试工程', panels: [{ id: randomUUID(), name: '画布 1', items: [{ id: randomUUID(), kind: 'text', x: .2, y: .2, w: .4, h: .2, color: '#30343b', lineWidth: 3, size: 44, text: '你好', duration: 2, wait: 0, drawOrder: 1 }], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' }, { id: randomUUID(), name: '画布 2', items: [], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'vertical' }], assets: [], activePanel: 1, pen: 'pencil' })
test('工程保存、重新读取、多画布和版本冲突保护', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-test-'))
  try {
    const input = data(), first = await store.saveCanvasProject(root, null, null, input)
    assert.deepEqual((await store.loadCanvasProject(root, first.id)).panels, input.panels.map(panel => ({ ...panel, holdSeconds: 2, narration: '' })))
    const oldInput = data(); delete oldInput.panels[0].items[0].wait; delete oldInput.panels[0].items[0].drawOrder
    const old = await store.saveCanvasProject(root, null, null, oldInput)
    assert.equal((await store.loadCanvasProject(root, old.id)).panels[0].items[0].wait, undefined)
    assert.ok((await store.listCanvasProjects(root)).some(project => project.id === first.id && project.name === input.name))
    const second = await store.saveCanvasProject(root, first.id, first.revision, { ...input, name: '更新工程' })
    await assert.rejects(store.saveCanvasProject(root, first.id, first.revision, input), /外部修改/)
    assert.equal((await store.loadCanvasProject(root, first.id)).revision, second.revision)
    const path = join(root, '白板画布工程', `${first.id}.json`), original = await readFile(path, 'utf8')
    await writeFile(path, original.replace('更新工程', '外部修改'))
    await assert.rejects(store.saveCanvasProject(root, first.id, second.revision, input), /外部修改/)
    await writeFile(path, original)
    await assert.rejects(store.saveCanvasProject(root, first.id, second.revision, { ...input, activePanel: 9 }))
    assert.equal(await readFile(path, 'utf8'), original)
    await writeFile(path, '{broken')
    await assert.rejects(store.loadCanvasProject(root, first.id))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('工程列表缓存识别外部修改、损坏和删除', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-list-'))
  try {
    const project = await store.saveCanvasProject(root, null, null, data())
    const file = join(root, '白板画布工程', `${project.id}.json`)
    assert.equal((await store.listCanvasProjects(root))[0].name, '测试工程')
    assert.equal((await store.listCanvasProjects(root))[0].name, '测试工程')
    const original = await readFile(file, 'utf8')
    const changed = JSON.parse(original); changed.name = '外部修改后的工程'
    await writeFile(file, JSON.stringify(changed))
    assert.equal((await store.listCanvasProjects(root))[0].name, '外部修改后的工程')
    await writeFile(file, '{broken')
    assert.deepEqual(await store.listCanvasProjects(root), [])
    await writeFile(file, original)
    assert.equal((await store.listCanvasProjects(root))[0].name, '测试工程')
    await rm(file)
    assert.deepEqual(await store.listCanvasProjects(root), [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('旧工程默认停留两秒，并保留画布顺序和独立停留时间', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-hold-'))
  try {
    const input = data(), first = await store.saveCanvasProject(root, null, null, input)
    const path = join(root, '白板画布工程', `${first.id}.json`), raw = JSON.parse(await readFile(path, 'utf8'))
    raw.panels.forEach(panel => delete panel.holdSeconds)
    await writeFile(path, JSON.stringify(raw))
    const legacy = await store.loadCanvasProject(root, first.id)
    assert.deepEqual(legacy.panels.map(panel => panel.holdSeconds), [2, 2])
    const updated = await store.saveCanvasProject(root, legacy.id, legacy.revision, { ...legacy, panels: [{ ...legacy.panels[1], holdSeconds: 0 }, { ...legacy.panels[0], holdSeconds: 3.5 }], activePanel: 0 })
    const restored = await store.loadCanvasProject(root, updated.id)
    assert.deepEqual(restored.panels.map(panel => panel.id), [legacy.panels[1].id, legacy.panels[0].id])
    assert.deepEqual(restored.panels.map(panel => panel.holdSeconds), [0, 3.5])
    await assert.rejects(store.saveCanvasProject(root, restored.id, restored.revision, { ...restored, panels: [{ ...restored.panels[0], holdSeconds: 61 }] }))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('旁白按画布保存、空文字兼容旧工程', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-narration-'))
  try {
    const input = data(), first = await store.saveCanvasProject(root, null, null, input)
    const path = join(root, '白板画布工程', `${first.id}.json`), raw = JSON.parse(await readFile(path, 'utf8'))
    raw.panels.forEach(panel => delete panel.narration)
    await writeFile(path, JSON.stringify(raw))
    const legacy = await store.loadCanvasProject(root, first.id)
    assert.deepEqual(legacy.panels.map(panel => panel.narration), ['', ''])
    const changed = { ...legacy, panels: [{ ...legacy.panels[0], narration: '第一段\n第二行' }, { ...legacy.panels[1], narration: '' }] }
    const saved = await store.saveCanvasProject(root, legacy.id, legacy.revision, changed)
    const restored = await store.loadCanvasProject(root, saved.id)
    assert.deepEqual(restored.panels.map(panel => panel.narration), ['第一段\n第二行', ''])
    const reordered = await store.saveCanvasProject(root, saved.id, saved.revision, { ...restored, panels: [restored.panels[1], restored.panels[0]], activePanel: 0 })
    assert.deepEqual((await store.loadCanvasProject(root, reordered.id)).panels.map(panel => panel.narration), ['', '第一段\n第二行'])
    await assert.rejects(store.saveCanvasProject(root, reordered.id, reordered.revision, { ...restored, panels: [{ ...restored.panels[0], narration: '字'.repeat(10001) }] }))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('字幕样式兼容旧工程，设置保存后可恢复并校验范围', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-subtitles-'))
  try {
    const first = await store.saveCanvasProject(root, null, null, data())
    const path = join(root, '白板画布工程', `${first.id}.json`), raw = JSON.parse(await readFile(path, 'utf8'))
    delete raw.subtitles
    await writeFile(path, JSON.stringify(raw))
    const legacy = await store.loadCanvasProject(root, first.id)
    assert.deepEqual(legacy.subtitles, { enabled: true, fontSize: 3.3, color: '#ffffff', backgroundColor: '#000000', backgroundOpacity: 72, bottom: 5 })
    const subtitles = { enabled: false, fontSize: 4.5, color: '#ffeecc', backgroundColor: '#223344', backgroundOpacity: 45, bottom: 12 }
    const saved = await store.saveCanvasProject(root, legacy.id, legacy.revision, { ...legacy, subtitles })
    assert.deepEqual((await store.loadCanvasProject(root, saved.id)).subtitles, subtitles)
    await assert.rejects(store.saveCanvasProject(root, saved.id, saved.revision, { ...legacy, subtitles: { ...subtitles, bottom: 41 } }))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('预留工程编号创建失败后可恢复，重复创建不会覆盖已有画布', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-reserved-project-'))
  try {
    const id = randomUUID(), first = await store.saveCanvasProject(root, null, null, data(), id)
    assert.equal(first.id, id)
    await assert.rejects(store.saveCanvasProject(root, null, null, { ...data(), name: '不可覆盖' }, id))
    assert.equal((await store.loadCanvasProject(root, id)).name, '测试工程')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('旧工程获得默认提示词，工程之间的生成配置独立保存', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-generation-config-'))
  try {
    const one = await store.saveCanvasProject(root, null, null, data())
    const two = await store.saveCanvasProject(root, null, null, data())
    assert.ok(one.generationConfig.analysis.includes('内容策划'))
    const updated = await store.saveCanvasProject(root, one.id, one.revision, { ...one, generationConfig: { ...one.generationConfig, analysis: '面向孩子讲解' } })
    assert.equal((await store.loadCanvasProject(root, updated.id)).generationConfig.analysis, '面向孩子讲解')
    assert.notEqual((await store.loadCanvasProject(root, two.id)).generationConfig.analysis, '面向孩子讲解')
    await assert.rejects(store.saveCanvasProject(root, updated.id, updated.revision, { ...updated, generationConfig: { ...updated.generationConfig, analysis: '  ' } }))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('文字字体与排版属性保存后恢复，并校验取值', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-text-'))
  try {
    const input = data(), item = input.panels[0].items[0]
    Object.assign(item, { fontFamily: '思源黑体', fontWeight: 'bold', lineHeight: 1.6, textAlign: 'right', fontItalic: true, underline: true, strikethrough: true, verticalText: true, letterSpacing: 4, listStyle: 'bullet', highlightColor: '#fff09a' })
    const saved = await store.saveCanvasProject(root, null, null, input)
    const restored = (await store.loadCanvasProject(root, saved.id)).panels[0].items[0]
    assert.deepEqual([restored.fontFamily, restored.fontWeight, restored.lineHeight, restored.textAlign], ['思源黑体', 'bold', 1.6, 'right'])
    assert.deepEqual([restored.fontItalic, restored.underline, restored.strikethrough, restored.verticalText, restored.letterSpacing, restored.listStyle, restored.highlightColor], [true, true, true, true, 4, 'bullet', '#fff09a'])
    item.lineHeight = 4
    await assert.rejects(store.saveCanvasProject(root, saved.id, saved.revision, input))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('复制工程包含独立配音，删除只处理指定工程', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-project-actions-'))
  try {
    const { mkdir } = require('node:fs/promises')
    const original = await store.saveCanvasProject(root, null, null, data())
    const voice = join(root, '白板画布工程', `${original.id}-voice`)
    await mkdir(voice)
    const audio = `${randomUUID()}.wav`
    await writeFile(join(voice, audio), 'voice')
    const copy = await store.duplicateCanvasProject(root, original.id)
    assert.notEqual(copy.id, original.id)
    assert.equal(copy.name, '测试工程 副本')
    assert.deepEqual(copy.panels, original.panels)
    assert.equal(await readFile(join(root, '白板画布工程', `${copy.id}-voice`, audio), 'utf8'), 'voice')
    await store.deleteCanvasProject(root, original.id, path => rm(path, { recursive: true }))
    await assert.rejects(store.loadCanvasProject(root, original.id))
    assert.equal((await store.loadCanvasProject(root, copy.id)).name, copy.name)
    assert.equal(await readFile(join(root, '白板画布工程', `${copy.id}-voice`, audio), 'utf8'), 'voice')
    await assert.rejects(store.deleteCanvasProject(root, '../invalid', path => rm(path, { recursive: true })), /编号无效/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
