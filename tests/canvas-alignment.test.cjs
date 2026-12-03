const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-alignment-')), electron = join(dir, 'electron.cjs'), bundle = join(dir, 'bundle.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/whiteboard/canvas-alignment'; export * from './src/main/features/whiteboard/canvas-project'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['better-sqlite3'], alias: { electron }, outfile: bundle, logLevel: 'silent' })
const api = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const item = (text, offset, order) => ({ id: randomUUID(), kind: 'text', text, x: .1, y: .1, w: .3, h: .1, color: '#222222', lineWidth: 2, size: 30, duration: 1, cueOffset: offset, drawOrder: order })
function input() { return { version: 1, name: '时机', panels: [{ id: randomUUID(), name: '第一张', items: [item('开始', 0, 0), item('结果', 8, 1)], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, narration: '准备开始。然后发生结果。', cueNarration: '准备开始。然后发生结果。', holdSeconds: 0, ratio: 'landscape' }], assets: [], activePanel: 0, pen: 'pencil' } }

test('画面时机建议只更新对应原文并保留图层', () => {
 const project = input(), panel = project.panels[0], [first, second] = panel.items
 const result = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [{ id: second.id, cueText: '然后发生结果' }] }] })
 assert.equal(result.changed, true); assert.equal(result.data.panels[0].items[1].cueOffset, panel.narration.indexOf('然后发生结果'))
 assert.deepEqual(result.data.panels[0].items.map(x => x.id), [first.id, second.id]); assert.equal(project.panels[0].items[1].cueOffset, 8)
})

test('无效、重复原文和非生成元素不会改变时机', () => {
 const project = input(), panel = project.panels[0]; panel.narration = '重复，重复。'; panel.items[1].cueOffset = undefined
 const result = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [{ id: panel.items[0].id, cueText: '重复' }, { id: panel.items[1].id, cueText: '重复，' }] }] })
 assert.equal(result.changed, false); assert.ok(result.warnings.length > 0)
 assert.throws(() => api.applyCanvasCueSuggestions(project, { panels: '错误' }), /格式无效/)
})

test('配音缺失时不调用模型并保留现有工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-align-no-voice-'))
 try {
  const project = await api.saveCanvasProject(root, null, null, input())
  const result = await api.alignGeneratedCanvas(root, project)
  assert.equal(result.changed, false); assert.equal(result.modelInvoked, false); assert.ok(result.warnings.some(value => value.includes('配音时间信息')))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('关联元素的时机同步，互相矛盾的建议不生效', () => {
 const project = input(), panel = project.panels[0], group = randomUUID()
 panel.items[0].cueGroup = group; panel.items[1].cueGroup = group; panel.items[1].cueOffset = 0
 const suggestion = (id, cueText) => ({ id, cueText })
 const moved = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [suggestion(panel.items[1].id, '然后发生结果')] }] })
 assert.deepEqual(moved.data.panels[0].items.map(item => item.cueOffset), [5, 5])
 const conflict = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [suggestion(panel.items[0].id, '准备开始'), suggestion(panel.items[1].id, '然后发生结果')] }] })
 assert.equal(conflict.changed, false); assert.ok(conflict.warnings.some(message => message.includes('不一致')))
})

test('模型可适度调整生成元素的绘制时长，非法数值和手工元素不生效', () => {
 const project = input(), panel = project.panels[0]
 const result = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [{ id: panel.items[0].id, cueText: '准备开始', duration: 2.5 }, { id: panel.items[1].id, cueText: '然后发生结果', duration: 99 }] }] })
 assert.equal(result.data.panels[0].items[0].duration, 2.5)
 assert.equal(result.data.panels[0].items[1].duration, 1)
 assert.ok(result.warnings.some(message => message.includes('时长')))
 panel.items[0].cueOffset = undefined
 const manual = api.applyCanvasCueSuggestions(project, { panels: [{ panelId: panel.id, items: [{ id: panel.items[0].id, cueText: '准备开始', duration: 2.5 }] }] })
 assert.equal(manual.changed, false)
})
