const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-timeline-test-'))
const output = join(dir, 'timeline.cjs')
buildSync({ entryPoints: ['src/renderer/src/features/whiteboard-canvas-timeline.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { canvasTimeline, moveCanvasDrawOrder, reorderCanvasDrawOrder, moveCanvasLayer, penTravelProgress } = require(output)
after(() => rmSync(dir, { recursive: true, force: true }))
test('绘制顺序独立于图层，旧数据保留默认时间', () => {
  const layers = [{ id: 'a', duration: 2 }, { id: 'b', duration: 3 }, { id: 'c', duration: 1 }]
  const legacy = canvasTimeline(layers)
  assert.deepEqual(legacy.map(e => e.item.id), ['a', 'b', 'c'])
  assert.deepEqual(legacy.map(e => e.wait), [.3, .45, .45])
  const reordered = moveCanvasDrawOrder(layers, 'c', -1)
  assert.deepEqual(reordered.map(e => e.id), ['a', 'b', 'c'])
  assert.deepEqual(canvasTimeline(reordered).map(e => e.item.id), ['a', 'c', 'b'])
  const layerReordered = [reordered[2], reordered[0], reordered[1]]
  assert.deepEqual(canvasTimeline(layerReordered).map(e => e.item.id), ['a', 'c', 'b'])
})
test('等待和开始结束时间，以及画笔仅在等待末尾移动', () => {
  const schedule = canvasTimeline([{ id: 'a', duration: 2, wait: 0, drawOrder: 0 }, { id: 'b', duration: 1, wait: 1, drawOrder: 1 }, { id: 'c', duration: 2, wait: .2, drawOrder: 2 }])
  assert.deepEqual(schedule.map(e => [e.start, e.end]), [[0, 2], [3, 4], [4.2, 6.2]])
  assert.equal(penTravelProgress(2.4, 2, 3), 0)
  assert.ok(Math.abs(penTravelProgress(2.775, 2, 3) - .5) < 1e-9)
  assert.equal(penTravelProgress(3, 2, 3), 1)
  assert.ok(Math.abs(penTravelProgress(4.1, 4, 4.2) - .5) < 1e-9)
  assert.equal(penTravelProgress(4, 4, 4), 1)
})

test('调整图层只改变遮盖顺序，并保留旧工程的动画顺序和等待', () => {
  const layers = [{ id: 'a', duration: 2 }, { id: 'b', duration: 3 }, { id: 'c', duration: 1 }]
  const moved = moveCanvasLayer(layers, 'a', 1)
  assert.deepEqual(moved.map(item => item.id), ['b', 'a', 'c'])
  assert.deepEqual(canvasTimeline(moved).map(entry => [entry.item.id, entry.wait]), [['a', .3], ['b', .45], ['c', .45]])
  assert.deepEqual(moveCanvasLayer(moved, 'c', 1), moved)
  const animated = moveCanvasDrawOrder(moved, 'c', -1)
  assert.deepEqual(animated.map(item => item.id), ['b', 'a', 'c'])
  assert.deepEqual(canvasTimeline(animated).map(entry => entry.item.id), ['a', 'c', 'b'])
})

test('多画布按绘制和旁白较长者截止，静态画面保留停留时间', () => {
  const { buildCanvasPlaybackSchedule } = require(output)
  const panels = [
    { id: 'a', narration: '旁白', holdSeconds: 2, items: [{ id: 'x', duration: 3, wait: 1 }] },
    { id: 'b', narration: '旁白', holdSeconds: 1, items: [{ id: 'y', duration: 5, wait: 0 }] },
    { id: 'c', narration: '', holdSeconds: 2, items: [] },
    { id: 'd', narration: '', holdSeconds: 0, items: [] }
  ]
  const result = buildCanvasPlaybackSchedule(panels, [{ panelId: 'a', state: 'ready', duration: 6 }, { panelId: 'b', state: 'ready', duration: 2 }])
  assert.equal(result.ok, true)
  assert.deepEqual(result.panels.map(({ panelId, start, drawingEnd, voiceEnd, holdStart, end }) => [panelId, start, drawingEnd, voiceEnd, holdStart, end]), [
    ['a', 0, 4, 6, 6, 6], ['b', 6, 11, 8, 11, 11], ['c', 11, 11, 11, 11, 13], ['d', 13, 13, 13, 13, 13]
  ])
  assert.equal(result.duration, 13)
  assert.deepEqual(result.panels[0].items.map(({ start, end }) => [start, end]), [[1, 4]])
  assert.deepEqual(buildCanvasPlaybackSchedule([panels[2], panels[0]], [{ panelId: 'a', state: 'ready', duration: 6 }]).panels.map(x => [x.panelId, x.start, x.end]), [['c', 0, 2], ['a', 2, 8]])
})

test('生成元素适配旁白片段并报告真实等待，空白字符不会破坏对齐', () => {
  const { buildCanvasPlaybackSchedule } = require(output)
  const narration = '第一句。\n 第二句。'
  const panel = { id: 'a', narration, cueNarration: narration, holdSeconds: 2, items: [
    { id: 'a', duration: 3, wait: .15, cueOffset: 0 },
    { id: 'b', duration: 3, wait: .15, cueOffset: 0 },
    { id: 'c', duration: 3, wait: .15, cueOffset: 6 }
  ] }
  const voice = [{ panelId: 'a', state: 'ready', duration: 4, captions: [{ text: '第一句。', start: 0, duration: 2 }, { text: '第二句。', start: 2, duration: 2 }] }]
  const result = buildCanvasPlaybackSchedule([panel], voice)
  assert.equal(result.ok, true)
  const [a, b, c] = result.panels[0].items
  assert.ok(b.end <= 2 + 1e-9)
  assert.ok(c.start >= 2 && c.end <= 4 + 1e-9)
  assert.ok(Math.abs(c.wait - (c.start - b.end)) < 1e-9)
  assert.ok(a.end - a.start < a.item.duration)
  assert.equal(result.duration, 4)
  const edited = buildCanvasPlaybackSchedule([{ ...panel, narration: '已修改。' }], voice)
  assert.equal(edited.panels[0].items[0].end, 3.15)
})

test('旁白缺少有效音频时返回问题，不输出估算时间', () => {
  const { buildCanvasPlaybackSchedule } = require(output)
  const panel = id => ({ id, narration: '旁白', holdSeconds: 2, items: [] })
  const result = buildCanvasPlaybackSchedule([panel('a'), panel('b'), panel('c'), panel('d')], [{ panelId: 'b', state: 'stale' }, { panelId: 'c', state: 'unavailable' }, { panelId: 'd', state: 'ready', duration: 0 }])
  assert.deepEqual(result, { ok: false, issues: [{ panelId: 'a', reason: 'missing' }, { panelId: 'b', reason: 'stale' }, { panelId: 'c', reason: 'unavailable' }, { panelId: 'd', reason: 'invalid' }] })
})

test('拖动排序可跨多个元素且不改变图层与时间参数', () => {
  const items = [{ id: 'a', duration: 1, wait: .2 }, { id: 'b', duration: 2, wait: .3 }, { id: 'c', duration: 3, wait: .4 }]
  const reordered = reorderCanvasDrawOrder(items, 'a', 'c')
  assert.deepEqual(reordered.map(item => item.id), ['a', 'b', 'c'])
  assert.deepEqual(canvasTimeline(reordered).map(entry => entry.item.id), ['b', 'c', 'a'])
  assert.deepEqual(reordered.map(item => item.wait), [.2, .3, .4])
})

test('切换画布或增删元素时不复用不匹配的预览时间表', () => {
  const { timelineForCanvas } = require(output)
  const oldItems = [{ id: 'old', duration: 1 }], current = [{ id: 'new', duration: 2 }, { id: 'more', duration: 1 }]
  const stale = canvasTimeline(oldItems)
  assert.deepEqual(timelineForCanvas(current, stale), canvasTimeline(current))
  const partial = canvasTimeline([{ id: 'new', duration: 2 }, { id: 'removed', duration: 1 }])
  assert.deepEqual(timelineForCanvas(current, partial), canvasTimeline(current))
  const schedule = canvasTimeline(current, new Map([['new', 4]]))
  assert.equal(timelineForCanvas(current, schedule)[0].start, 4)
  assert.deepEqual(timelineForCanvas([], stale), [])
})

test('相同预览帧不会被当作新的状态，时间或画布改变时可更新', () => {
  const { sameCanvasPreviewFrame } = require(output)
  const timing = [{ item: { id: 'a' }, start: 1, end: 2, previousEnd: 0 }]
  const frame = { panelId: 'panel-a', time: 1, caption: '字幕', timing }
  assert.equal(sameCanvasPreviewFrame(frame, { ...frame, timing: structuredClone(timing) }), true)
  assert.equal(sameCanvasPreviewFrame(frame, { ...frame, panelId: 'panel-b' }), false)
  assert.equal(sameCanvasPreviewFrame(frame, { ...frame, time: 2 }), false)
  assert.equal(sameCanvasPreviewFrame(frame, { ...frame, timing: [{ ...timing[0], start: 1.5 }] }), false)
  assert.equal(sameCanvasPreviewFrame(frame, null), false)
})
