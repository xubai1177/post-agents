const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-free-fonts-'))
const output = join(dir, 'fonts.cjs')
buildSync({ entryPoints: ['src/renderer/src/features/canvas-free-fonts.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { freeCanvasFonts, loadCanvasFonts } = require(output)
after(() => { delete global.document; rmSync(dir, { recursive: true, force: true }) })
test('离线字体及其授权文件齐备', () => {
  const files = ['MaShanZheng', 'ZCOOLXiaoWei', 'ZCOOLKuaiLe', 'LongCang', 'ZhiMangXing', 'LiuJianMaoCao']
  assert.equal(freeCanvasFonts.length, files.length)
  for (const file of files) {
    const font = readFileSync(`src/renderer/src/assets/canvas-fonts/${file}-Regular.ttf`)
    assert.equal(font.readUInt32BE(0), 0x00010000)
    assert.match(readFileSync(`src/renderer/public/canvas-font-licenses/${file}-Regular-OFL.txt`, 'utf8'), /SIL Open Font License, Version 1\.1/)
  }
})
test('只加载画布使用的内置字体，去重并报告加载失败', async () => {
  const calls = []
  global.document = { fonts: { load: async font => { calls.push(font); return [{}] } } }
  await loadCanvasFonts([{ kind: 'text', fontFamily: freeCanvasFonts[0].name }, { kind: 'text', fontFamily: freeCanvasFonts[0].name }, { kind: 'text', fontFamily: 'Arial' }, { kind: 'image', fontFamily: freeCanvasFonts[1].name }])
  assert.deepEqual(calls, [`16px "${freeCanvasFonts[0].name}"`])
  global.document.fonts.load = async () => []
  await assert.rejects(loadCanvasFonts([{ kind: 'text', fontFamily: freeCanvasFonts[0].name }]), /内置字体加载失败/)
})
