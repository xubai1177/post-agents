const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-fonts-')), output = join(dir, 'fonts.cjs')
buildSync({ stdin: { contents: "export * from './src/renderer/src/features/canvas-free-fonts'; export * from './src/renderer/src/features/canvas-subtitles'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { freeCanvasFonts, subtitleFont, loadCanvasFonts, drawCaption } = require(output)
after(() => rmSync(dir, { recursive: true, force: true }))
test('四款字体可选择，字幕字体在播放前加载', async () => {
 for (const label of ['霞鹜漫黑', '小赖字体', '得意黑', '霞鹜文楷屏幕阅读版']) assert.ok(freeCanvasFonts.some(font => font.label === label))
 const calls = []
 global.document = { fonts: { load: async name => { calls.push(name); return [{}] } } }
 try {
  await loadCanvasFonts([{ kind: 'text', fontFamily: subtitleFont }, { kind: 'text', fontFamily: subtitleFont }])
  assert.equal(calls.length, 1); assert.ok(calls[0].includes(subtitleFont))
 } finally { delete global.document }
})
test('字幕绘制使用与加载一致的内置字体', () => {
 const ctx = { save() {}, restore() {}, measureText: text => ({ width: text.length * 20 }), beginPath() {}, roundRect() {}, fill() {}, fillText() {} }
 drawCaption({ width: 1280, height: 720, getContext: () => ctx }, '字幕样式', { fontSize: 3.3, backgroundColor: '#000000', backgroundOpacity: 72, color: '#ffffff', bottom: 5 })
 assert.ok(ctx.font.includes(subtitleFont))
})

test('字幕使用工程指定字体，旧工程保留默认字体', () => {
 const ctx = { save() {}, restore() {}, measureText: text => ({ width: text.length * 20 }), beginPath() {}, roundRect() {}, fill() {}, fillText() {} }
 const style = { fontSize: 3.3, backgroundColor: '#000000', backgroundOpacity: 72, color: '#ffffff', bottom: 5 }
 drawCaption({ width: 1280, height: 720, getContext: () => ctx }, '字幕样式', { ...style, fontFamily: 'Linggao Xiaolai' })
 assert.ok(ctx.font.includes('Linggao Xiaolai'))
 drawCaption({ width: 1280, height: 720, getContext: () => ctx }, '字幕样式', style)
 assert.ok(ctx.font.includes(subtitleFont))
})
