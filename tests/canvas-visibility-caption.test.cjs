const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-visibility-'))
const output = join(dir, 'helpers.cjs')
buildSync({ stdin: { contents: "export * from './src/shared/canvas-timeline'; export * from './src/shared/canvas-caption-segmentation'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { canvasItemVisible, buildCanvasPlaybackSchedule, splitDisplayCaptions } = require(output)
after(() => rmSync(dir, { recursive: true, force: true }))
test('隐藏元素不参与时间表，指定时间只影响播放并且按画布局部时间计算', () => {
  const item = { id: 'a', duration: 2, wait: 0, hideAt: 1.5 }
  assert.equal(canvasItemVisible(item, null), true)
  assert.equal(canvasItemVisible(item, 1.49), true)
  assert.equal(canvasItemVisible(item, 1.5), false)
  assert.equal(canvasItemVisible({ ...item, hidden: true }, null), false)
  const panels = [{ id: 'p', narration: '', holdSeconds: 0, items: [{ id: 'hidden', duration: 12, hidden: true }, item] }]
  const schedule = buildCanvasPlaybackSchedule(panels, [])
  assert.equal(schedule.ok, true)
  assert.deepEqual(schedule.panels[0].items.map(entry => entry.item.id), ['a'])
  assert.equal(schedule.duration, 2)
})
test('长字幕按语义分段并复用原始音频时间，保留完整文字与片段边界', () => {
  const text = '打开公积金服务平台，输入身份证号码和密码，然后查询每个月的缴存记录。'
  const original = { text, start: 2, duration: 10 }
  const parts = splitDisplayCaptions([original])
  assert.ok(parts.length > 1)
  assert.equal(parts.map(part => part.text).join(''), text)
  assert.ok(parts.every(part => Array.from(part.text).length <= 20 && part.duration > 0))
  assert.equal(parts[0].start, 2)
  assert.equal(parts.at(-1).start + parts.at(-1).duration, 12)
  for (let index = 1; index < parts.length; index++) assert.ok(Math.abs(parts[index].start - parts[index - 1].start - parts[index - 1].duration) < 1e-9)
  assert.deepEqual(splitDisplayCaptions(parts), parts)
})
test('数字和英文词尽可能不在中间断开', () => {
  const text = '查询账户号码123456789012345678901234结束'
  const parts = splitDisplayCaptions([{ text, start: 0, duration: 4 }])
  assert.equal(parts.map(value => value.text).join(''), text)
  assert.ok(parts.some(value => value.text.includes('123456789012345678901234')))
})
