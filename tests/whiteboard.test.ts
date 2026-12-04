import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { parseStoryboard, parseStoryboardWithWarnings, validateStoryboard } from '../src/main/features/whiteboard/storyboard'
import { captionTimeline, subtitlesSrt } from '../src/main/features/whiteboard/timeline'
import { compileScene } from '../src/main/features/whiteboard/scene-compiler'
import { canvasOverallProgress } from '../src/renderer/src/features/canvas-overall-progress'
import { canvasProjectUnavailable, queuedCanvasProjects } from '../src/main/features/whiteboard/canvas-queue-view'

test('待生成和生成中的工程不可打开，生成完成后恢复可打开', () => {
  const tasks = [{ id: 'task', title: '主题', status: 'queued' as const, recordId: 'record' }]
  const records = [{ id: 'record', projectId: 'project', targetProjectId: null }]
  assert.equal(queuedCanvasProjects(tasks, records, () => null)[0].projectId, 'project')
  assert.equal(canvasProjectUnavailable('project', tasks, records, () => false), true)
  assert.equal(canvasProjectUnavailable('project', [{ ...tasks[0], status: 'running' }], records, () => false), true)
  assert.equal(canvasProjectUnavailable('project', [{ ...tasks[0], status: 'done' }], records, () => false), false)
  assert.equal(canvasProjectUnavailable('project', [], records, () => true), true)
  assert.deepEqual(queuedCanvasProjects([{ ...tasks[0], status: 'done' }], records, () => null), [])
})

test('工程整体进度随实际阶段推进，并结合图片与配音处理数量', () => {
  assert.equal(canvasOverallProgress(null), 0)
  assert.equal(canvasOverallProgress({ phase: 'analysis' }), 0)
  assert.equal(canvasOverallProgress({ phase: 'narration' }), 16)
  assert.equal(canvasOverallProgress({ phase: 'storyboard' }), 33)
  assert.equal(canvasOverallProgress({ phase: 'review' }), 50)
  assert.equal(canvasOverallProgress({ phase: 'images', images: { completed: 1, total: 2 }, voice: { completed: 1, total: 2 } }), 75)
  assert.equal(canvasOverallProgress({ phase: 'voice', images: { completed: 2, total: 2 }, voice: { completed: 2, total: 2 } }), 83)
  assert.equal(canvasOverallProgress({ phase: 'alignment' }), 83)
  assert.equal(canvasOverallProgress({ phase: 'images', images: { completed: 0, total: 0 }, voice: { completed: 0, total: 0 } }), 83)
})

const beat = { narration: '第一句。', sticker: '一只手绘蓝色小鸟', elements: [{ type: 'text', text: '重点' }, { type: 'arrow', text: '指向' }] }
const scene = { focus: '画面重点', layout: 'list', beats: [beat, beat] }
const plan = { title: '示例标题', scenes: [scene, scene, scene] }
test('分镜只接受受限结构，并兼容旧场景', () => {
  const result = parseStoryboard(JSON.stringify({ ...plan, script: 'do not execute' }))
  assert.deepEqual(result, plan)
  assert.equal(validateStoryboard({ ...plan, scenes: [scene] }).scenes.length, 1)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, layout: 'script' }, scene, scene] }))
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...beat, elements: [{ type: 'javascript', text: 'x' }] }] }, scene, scene] }))
  assert.throws(() => parseStoryboard('{bad json'))
  const legacy = { focus: '旧场景', narration: '旧旁白。', sticker: '旧贴纸', elements: [{ type: 'text', text: '旧重点' }] }
  const migrated = validateStoryboard({ title: '旧工程', scenes: [legacy, legacy, legacy] })
  assert.equal(migrated.scenes[0].beats[0].sticker, '旧贴纸')
  assert.deepEqual(validateStoryboard(migrated), migrated)
})
test('模型分镜接受单节拍结论和较长旁白，并继续校验上限', () => {
  const longBeat = { ...beat, narration: '字'.repeat(180) }
  const conclusion = { ...scene, layout: 'spotlight', beats: [longBeat] }
  assert.equal(parseStoryboard(JSON.stringify({ ...plan, scenes: [conclusion, scene, scene] })).scenes[0].beats[0].narration.length, 180)
  assert.throws(() => parseStoryboard(JSON.stringify({ ...plan, scenes: [{ ...conclusion, beats: [{ ...longBeat, narration: '字'.repeat(2501) }] }, scene, scene] })), /旁白/)
  assert.throws(() => parseStoryboard(JSON.stringify({ ...plan, scenes: [{ ...scene, beats: [] }, scene, scene] })), /节拍/)
})
test('画面锚点必须指向实际旁白分句并保持旧分镜兼容', () => {
  const anchored = { ...beat, narration: '先休息，再运动。', stickerCue: 1, elements: [{ type: 'text', text: '行动', cue: 1 }] }
  const input = { ...plan, scenes: [{ ...scene, beats: [anchored, beat] }, scene, scene] }
  assert.deepEqual(validateStoryboard(input), input)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...anchored, stickerCue: 2 }] }, scene, scene] }), /旁白片段/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...anchored, elements: [{ ...anchored.elements[0], cue: -1 }] }] }, scene, scene] }), /旁白片段/)
})
test('模型出现时间越界时回退默认时机，用户保存仍严格校验', () => {
  const generated = { ...beat, narration: '先休息，再运动。', stickerCue: 8, elements: [{ type: 'text', text: '行动', cue: 7 }, { type: 'text', text: '开场', cue: -1 }, { type: 'text', text: '未知', cue: '不确定' }, { type: 'text', text: '有效', cue: 1 }] }
  const input = { ...plan, scenes: [{ ...scene, beats: [generated] }, scene, scene] }
  const result = parseStoryboard(JSON.stringify(input)).scenes[0].beats[0]
  assert.equal(result.stickerCue, undefined)
  assert.deepEqual(result.elements.map(element => element.cue), [undefined, undefined, undefined, 1])
  assert.throws(() => validateStoryboard(input), /旁白片段/)
  const noSticker = { ...generated, sticker: '', stickerCue: 0 }
  assert.equal(parseStoryboard(JSON.stringify({ ...plan, scenes: [{ ...scene, beats: [noSticker] }, scene, scene] })).scenes[0].beats[0].stickerCue, undefined)
})
test('生成分镜保留多场景和长内容，并提示自动修正', () => {
  const original = { ...beat, narration: '内容'.repeat(100), stickerCue: 9, elements: [{ type: 'text', text: '较长的画面文字'.repeat(4), color: 'purple', x: 99, y: 2, width: 40, height: 10, cue: 99 }] }
  const input = { title: '标题', scenes: [{ focus: '内容', layout: 'spotlight', beats: [original, beat, beat, beat, beat] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.equal(result.plan.scenes.length, 2)
  assert.equal(result.plan.scenes[0].beats[0].narration, original.narration)
  assert.equal(result.plan.scenes[0].beats[0].elements[0].text, original.elements[0].text)
  assert.equal(result.plan.scenes[0].layout, 'list')
  assert.ok(result.warnings.some(item => item.includes('拆分')))
  assert.ok(result.warnings.some(item => item.includes('出现时间')))
  assert.ok(result.warnings.some(item => item.includes('自动布局')))
  assert.ok(result.warnings.some(item => item.includes('默认颜色')))
})
test('有效关系保留，无效关系只移除对应连线并提示', () => {
  const graph = { ...scene, layout: 'diagram', relations: [{ from: { beat: 0, element: 0 }, to: { beat: 1, element: 0 } }, { from: { beat: 0, element: 0 }, to: { beat: 1, element: 9 } }] }
  const result = parseStoryboardWithWarnings(JSON.stringify({ title: '标题', scenes: [graph] }))
  assert.equal(result.plan.scenes[0].relations?.length, 1)
  assert.ok(result.warnings.some(item => item.includes('连线')))
})
test('编译保留贴纸和文字的各自旁白锚点', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const b = { start: 0, duration: 10, cues: [0, 4, 8], stickerCue: 2, image: { dataURL: 'data:image/png;base64,AA==', width: 100, height: 100 }, elements: [{ type: 'text' as const, text: '稍后', cue: 1 }] }
  const compiled = compileScene({ focus: '标题', layout: 'list', beats: [b] })
  const image = compiled.elements.findIndex(item => item.type === 'image')
  const label = compiled.elements.findIndex(item => item.text === '稍后')
  assert.equal(compiled.cueOf?.[image], 2)
  assert.equal(compiled.cueOf?.[label], 1)
  const legacy = compileScene({ focus: '标题', layout: 'list', beats: [{ ...b, stickerCue: undefined, elements: [{ type: 'text', text: '旧内容' }] }] })
  assert.equal(legacy.cueOf, undefined)
  const withoutSticker = compileScene({ focus: '标题', layout: 'list', beats: [{ ...b, image: undefined, stickerCue: undefined }] })
  assert.equal(withoutSticker.elements.some(item => item.type === 'image'), false)
  const noStickerBeat = { ...beat, sticker: '' }
  assert.equal(validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [noStickerBeat] }, scene, scene] }).scenes[0].beats[0].sticker, '')
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...noStickerBeat, stickerCue: 0 }] }, scene, scene] }), /未使用贴纸/)
})
test('分镜保留受限颜色和位置，兼容自动布局并拒绝越界', () => {
  const placed = { ...beat, elements: [{ type: 'box', text: '重点', color: 'green', x: 10, y: 20, width: 35, height: 12 }] }
  const withPlacement = { ...plan, scenes: [{ ...scene, beats: [placed, beat] }, scene, scene] }
  assert.deepEqual(validateStoryboard(withPlacement), withPlacement)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...placed, elements: [{ ...placed.elements[0], x: 90 }] }] }, scene, scene] }), /位置或尺寸/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...placed, elements: [{ ...placed.elements[0], color: 'url(javascript:bad)' }] }] }, scene, scene] }), /颜色/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...placed, elements: [{ type: 'text', text: '重点', x: 10 }] }] }, scene, scene] }), /位置或尺寸/)
})
test('关系图校验节点引用，并在删除元素或节拍时保持连线指向正确', async () => {
  const { relationsAfterElementRemoval, relationsAfterLastBeatRemoval } = await import('../src/shared/whiteboard-relations')
  const links = [
    { from: { beat: 0, element: 0 }, to: { beat: 0, element: 1 }, label: '影响', style: 'dashed' as const },
    { from: { beat: 0, element: 1 }, to: { beat: 1, element: 0 } }
  ]
  const graph = { ...scene, layout: 'diagram', relations: links }
  assert.deepEqual(validateStoryboard({ ...plan, scenes: [graph, scene, scene] }).scenes[0], graph)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...graph, relations: [...links, links[0]] }, scene, scene] }), /重复/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...graph, relations: [{ from: { beat: 0, element: 9 }, to: { beat: 1, element: 0 } }] }, scene, scene] }), /不存在/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...graph, relations: [{ from: { beat: 0, element: 0 }, to: { beat: 0, element: 0 } }] }, scene, scene] }), /自身/)
  const overlapBeat = { ...beat, elements: [{ type: 'box', text: '甲', x: 5, y: 5, width: 30, height: 20 }, { type: 'box', text: '乙', x: 20, y: 10, width: 30, height: 20 }] }
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...graph, beats: [overlapBeat], relations: [links[0]] }, scene, scene] }), /重叠/)
  const crowdedBeat = { ...beat, elements: Array.from({ length: 7 }, () => ({ type: 'text', text: '节点' })) }
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...graph, beats: [crowdedBeat, crowdedBeat], relations: [] }, scene, scene] }), /12/)

  assert.deepEqual(relationsAfterElementRemoval(links, 0, 0), [{ from: { beat: 0, element: 0 }, to: { beat: 1, element: 0 } }])
  assert.deepEqual(relationsAfterLastBeatRemoval(graph), [links[0]])
})
test('句级字幕按真实音频时长连续排列', () => {
  const timeline = captionTimeline([{ text: '你好。', durationMs: 1325 }, { text: '世界。', durationMs: 2080 }])
  assert.deepEqual(timeline[1], { text: '世界。', startMs: 1325, endMs: 3405 })
  assert.match(subtitlesSrt(timeline), /00:00:01,325 --> 00:00:03,405\n世界。/)
  assert.throws(() => captionTimeline([{ text: '无声', durationMs: 0 }]))
  assert.throws(() => captionTimeline([{ text: '无效\n时间', durationMs: 10 }]))
})

test('图片响应只传递服务商返回的用量，原有接口仍返回图片', async () => {
  const { requestImage, requestImageWithUsage } = await import('../src/main/infrastructure/image-provider')
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('png').toString('base64') }], usage: { input_tokens: 12, output_tokens: 3 } }), { status: 200 })
    const config = { apiUrl: 'https://example.com/v1', model: 'image', apiKey: 'test' }
    const result = await requestImageWithUsage(config, 'example')
    assert.deepEqual(result.bytes, Buffer.from('png'))
    assert.deepEqual(result.usage, { input_tokens: 12, output_tokens: 3 })
    assert.deepEqual(await requestImage(config, 'example'), Buffer.from('png'))
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('png').toString('base64') }] }), { status: 200 })
    assert.equal((await requestImageWithUsage(config, 'example')).usage, null)
  } finally { globalThis.fetch = original }
})

test('旁白分句保留标点并限制字幕长度', async () => {
  const { splitNarration } = await import('../src/main/features/whiteboard/timeline')
  assert.deepEqual(splitNarration('你好，世界！'), ['你好，', '世界！'])
  assert.equal(splitNarration('字'.repeat(25)).length, 2)
})

test('贴纸抠图仅移除与纯白边缘相连的背景，保留封闭的白色细节', async () => {
  const { removeWhiteBorder } = await import('../src/main/features/whiteboard/sticker-background')
  const width = 9, height = 9, pixels = Buffer.alloc(width * height * 4, 255)
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) if (x === 2 || x === 6 || y === 2 || y === 6) { const i = (y * width + x) * 4; pixels[i] = pixels[i + 1] = pixels[i + 2] = 0 }
  const output = removeWhiteBorder(pixels, width, height)
  assert.ok(output)
  assert.equal(output[3], 0)
  assert.equal(output[(4 * width + 4) * 4 + 3], 255)
  const colored = Buffer.alloc(width * height * 4, 80)
  assert.equal(removeWhiteBorder(colored, width, height), null)
})

test('模型用量汇总保留未提供字段，不把未知数当作零', async () => {
  const { formatUsageSummary, summarizeUsage } = await import('../src/shared/whiteboard-usage')
  assert.equal(formatUsageSummary([]), '暂无调用')
  assert.equal(formatUsageSummary([null]), '未提供')
  assert.equal(formatUsageSummary([3, null, 7]), '已知 10，1 次未提供')
  assert.equal(formatUsageSummary([0, 2]), '2')
  assert.deepEqual(summarizeUsage([NaN, -1, 5]), { known: 5, missing: 2, calls: 3 })
})

test('同心区域限定节拍和元素数量并保留旧分镜', () => {
  const region = { ...scene, layout: 'concentric' }
  assert.deepEqual(validateStoryboard({ ...plan, scenes: [region, scene, scene] }).scenes[0], region)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...region, beats: [beat] }, scene, scene] }), /同心区域/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...region, beats: [{ ...beat, elements: [...beat.elements, ...beat.elements] }, beat] }, scene, scene] }), /同心区域/)
})

test('旧分镜编译为受限 SVG 元素并保留节拍和贴纸', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 100, height: 200 }
  const compiled = compileScene({ focus: '舒适区', layout: 'concentric', beats: [
    { elements: [{ type: 'circle', text: '舒适区', color: 'blue' }], image, start: 0, duration: 5 },
    { elements: [{ type: 'circle', text: '拉伸区', color: 'green' }], image, start: 5, duration: 6 }
  ] })
  assert.deepEqual(compiled.beats, [[0, 5], [5, 11]])
  assert.equal(compiled.elements.filter(element => element.type === 'ellipse').length, 2)
  assert.deepEqual(compiled.beatOf.slice(0, 2), [1, 0])
  assert.equal(compiled.elements.filter(element => element.type === 'image').length, 2)
  for (const element of compiled.elements) {
    assert.ok(element.x >= 0 && element.y >= 0 && element.x + element.width <= 1920 && element.y + element.height <= 960)
    assert.ok(['ellipse', 'rectangle', 'text', 'image', 'line', 'arrow'].includes(element.type))
  }
  assert.equal(compiled.files.image0.dataURL, image.dataURL)
})

test('SVG 关系编译绕过中间节点并保留箭头和标记', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 100, height: 100 }
  const node = (text: string, x: number) => ({ type: 'box' as const, text, x, y: 40, width: 15, height: 10 })
  const result = compileScene({ focus: '关系', layout: 'diagram', beats: [{ elements: [node('甲', 5), node('中间', 40), node('乙', 75)], image, start: 0, duration: 10 }], relations: [{ from: { beat: 0, element: 0 }, to: { beat: 0, element: 2 }, label: '影响', style: 'dashed' }] })
  const arrow = result.elements.find(item => item.type === 'arrow')
  assert.equal(arrow?.strokeStyle, 'dashed')
  assert.equal(arrow?.points?.length, 4)
  assert.ok(result.elements.some(item => item.text === '影响'))
})

test('画布素材仅接收常见图片签名，未知用量不当作零', async () => {
  const { isSafeCanvasImage, isSafeCanvasVideo, canvasImageUsage } = await import('../src/main/features/whiteboard/canvas-validation')
  assert.equal(isSafeCanvasImage(Buffer.from('<svg onload="alert(1)"/>')), false)
  assert.equal(isSafeCanvasImage(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true)
  assert.equal(isSafeCanvasImage(Buffer.from([255, 216, 255, 0])), true)
  assert.equal(isSafeCanvasImage(Buffer.from('RIFFxxxxWEBP')), true)
  assert.equal(isSafeCanvasVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), true)
  assert.equal(isSafeCanvasVideo(Buffer.from('not video')), false)
  assert.deepEqual(canvasImageUsage({ input_tokens: 10, total_tokens: 15 }), { inputTokens: 10, outputTokens: null, totalTokens: 15, images: null })
  assert.deepEqual(canvasImageUsage(null), { inputTokens: null, outputTokens: null, totalTokens: null, images: null })
})

test('画布视频导出不覆盖同名文件并清理临时文件', async () => {
  const { mkdtemp, readFile, readdir, rm, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { saveCanvasVideo } = await import('../src/main/features/whiteboard/canvas-export')
  const dir = await mkdtemp(join(tmpdir(), 'whiteboard-export-test-'))
  try {
    const file = join(dir, '动画.webm'), original = Buffer.from('已有视频'), video = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1])
    await writeFile(file, original)
    await assert.rejects(saveCanvasVideo(file, video), { code: 'EEXIST' })
    assert.deepEqual(await readFile(file), original)
    assert.deepEqual(await readdir(dir), ['动画.webm'])
    const next = join(dir, '新动画.webm'); await saveCanvasVideo(next, video)
    assert.deepEqual(await readFile(next), video)
    assert.deepEqual((await readdir(dir)).sort(), ['动画.webm', '新动画.webm'].sort())
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('强调仅允许受限文字样式，旧分镜仍保持原样', async () => {
  const marked = { ...beat, elements: [{ type: 'text', text: '先行动', emphasis: 'underline' }] }
  const input = { ...plan, scenes: [{ ...scene, beats: [marked, beat] }, scene, scene] }
  assert.deepEqual(validateStoryboard(input), input)
  for (const element of [{ type: 'text', text: '错误', emphasis: 'script' }, { type: 'box', text: '错误', emphasis: 'circle' }]) {
    assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...beat, elements: [element] }] }, scene, scene] }), /强调/)
  }
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 100, height: 100 }
  const centered = compileScene({ focus: '区域', layout: 'concentric', beats: [
    { elements: [{ type: 'text', text: '舒适区', emphasis: 'underline' }], image, start: 0, duration: 5 },
    { elements: [{ type: 'text', text: '拉伸区' }], image, start: 5, duration: 5 }
  ] })
  assert.ok(centered.elements.some(item => item.type === 'line'), '同心区域的中心文字也应显示强调')
  for (const [emphasis, kind] of [['highlight', 'rectangle'], ['circle', 'ellipse'], ['underline', 'line']] as const) {
    const result = compileScene({ focus: '结论', layout: 'list', beats: [{ elements: [{ type: 'text', text: '先行动', emphasis }], image, start: 0, duration: 8 }] })
    assert.ok(result.elements.some(item => item.type === kind))
    assert.ok(result.elements.every(item => item.x >= 0 && item.y >= 0 && item.x + item.width <= 1920 && item.y + item.height <= 960))
  }
})

test('通栏结论支持节拍式排版并拒绝过多内容', async () => {
  const section = { ...scene, layout: 'spotlight' }
  assert.equal(validateStoryboard({ ...plan, scenes: [section, scene, scene] }).scenes[0].layout, 'spotlight')
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...section, beats: [beat, beat, beat, beat] }, scene, scene] }), /重点结论/)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...section, beats: [{ ...beat, elements: [...beat.elements, beat.elements[0]] }] }, scene, scene] }), /重点结论/)
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 400, height: 600 }
  for (const count of [1, 2, 3]) {
    const result = compileScene({ focus: '重点', layout: 'spotlight', beats: Array.from({ length: count }, (_, i) => ({ elements: [{ type: 'text' as const, text: '重要结论'.repeat(5) }, { type: 'text' as const, text: '说明' }], image, start: i * 5, duration: 5 })) })
    const labels = result.elements.filter(el => el.type === 'text').slice(1), images = result.elements.filter(el => el.type === 'image')
    assert.ok(labels.every(el => el.textAlign === 'center'))
    assert.ok(labels.every(el => el.y + el.height <= Math.min(...images.map(image => image.y))))
    assert.ok(result.elements.every(el => el.x >= 0 && el.y >= 0 && el.x + el.width <= 1920 && el.y + el.height <= 960))
  }
})

test('自动图文和分栏布局按节拍对齐并保持字幕安全区', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 400, height: 400 }
  for (const layout of ['list', 'columns', 'steps'] as const) for (const count of [1, 2, 3, 4]) {
    const result = compileScene({ focus: '重点', layout, beats: Array.from({ length: count }, (_, i) => ({ elements: [{ type: 'text' as const, text: '内容' }], image, start: i * 5, duration: 5 })) })
    assert.ok(result.elements.every(el => el.x >= 0 && el.y >= 0 && el.x + el.width <= 1920 && el.y + el.height <= 960))
    if (layout !== 'list') assert.ok(result.elements.filter(el => el.type === 'text').slice(1).every(el => el.textAlign === 'center'))
  }
})

test('贴纸自定义位置经过边界校验并按比例进入画布', async () => {
  const placed = { ...beat, stickerPosition: { x: 50, y: 10, width: 30, height: 40 } }
  const input = { ...plan, scenes: [{ ...scene, beats: [placed, beat] }, scene, scene] }
  assert.deepEqual(validateStoryboard(input), input)
  assert.throws(() => validateStoryboard({ ...plan, scenes: [{ ...scene, beats: [{ ...placed, stickerPosition: { x: 90, y: 0, width: 30, height: 30 } }] }, scene, scene] }), /贴纸位置/)
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 100, height: 100 }
  const result = compileScene({ focus: '重点', layout: 'list', beats: [{ ...placed, elements: [{ type: 'text', text: '文字' }], image, start: 0, duration: 5 }] })
  const sticker = result.elements.find(el => el.type === 'image')
  assert.ok(sticker && sticker.x >= 960 && sticker.x + sticker.width <= 1476 && sticker.y >= 261 && sticker.y + sticker.height <= 548)
})

test('独立画布使用受信任页面的路由片段，不放宽页面来源', async () => {
  const { isTrustedRendererUrl } = await import('../src/main/ipc/trusted-url')
  const file = 'file:///app/renderer/index.html'
  assert.equal(isTrustedRendererUrl(`${file}#whiteboard-canvas`, file, false), true)
  assert.equal(isTrustedRendererUrl('file:///app/renderer/other.html#whiteboard-canvas', file, false), false)
  assert.equal(isTrustedRendererUrl('file:///app/renderer/index.html?other=1#whiteboard-canvas', file, false), false)
  assert.equal(isTrustedRendererUrl('http://127.0.0.1:5173/#whiteboard-canvas', 'http://127.0.0.1:5173/', true), true)
  assert.equal(isTrustedRendererUrl('http://127.0.0.1:5174/#whiteboard-canvas', 'http://127.0.0.1:5173/', true), false)
})

test('布局避让固定贴纸和文字，保留自定义坐标并报告不可解决的固定碰撞', async () => {
  const { solveLayout } = await import('../src/main/features/whiteboard/layout-solver')
  const fixed = { id: '固定贴纸', box: { x: 400, y: 300, w: 300, h: 260 }, fixed: true, kind: 'image' as const }
  const auto = { id: '自动文字', box: { x: 440, y: 340, w: 350, h: 75 }, fixed: false, kind: 'text' as const }
  const result = solveLayout([auto, fixed])
  assert.deepEqual(result.boxes[fixed.id], fixed.box)
  const a = result.boxes[auto.id], b = result.boxes[fixed.id]
  assert.ok(a.x+a.w <= b.x || b.x+b.w <= a.x || a.y+a.h <= b.y || b.y+b.h <= a.y)
  assert.deepEqual(result.issues, [])
  assert.deepEqual(solveLayout([auto, fixed]), result, '布局应与运行次数无关')
  const locked = { ...auto, id: '固定文字', fixed: true }
  assert.deepEqual(solveLayout([fixed, locked]).issues, [{ first: '固定文字', second: '固定贴纸' }])
})

test('场景自动布局避开自定义贴纸并保持所有画面元素可见', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 300, height: 200 }
  const result = compileScene({ focus: '排版', layout: 'list', beats: [
    { image, stickerPosition: { x: 10, y: 30, width: 40, height: 40 }, elements: [{ type: 'text', text: '重要内容' }], start: 0, duration: 5 },
    { image, elements: [{ type: 'text', text: '后续内容' }], start: 5, duration: 5 }
  ] })
  assert.equal(result.layoutIssues.length, 0)
  const picture = result.elements.find(el => el.type === 'image')!, label = result.elements.find(el => el.text === '重要内容')!
  assert.ok(picture.x+picture.width <= label.x || label.x+label.width <= picture.x || picture.y+picture.height <= label.y || label.y+label.height <= picture.y)
})

test('短文案与贴纸按同一视觉组收拢并保持文字对齐', async () => {
  const { compileScene } = await import('../src/main/features/whiteboard/scene-compiler')
  const image = { dataURL: 'data:image/png;base64,AA==', width: 300, height: 300 }
  const result = compileScene({ focus: '画面', layout: 'list', beats: [
    { image, elements: [{ type: 'text', text: '行动' }], start: 0, duration: 5 },
    { image, elements: [{ type: 'text', text: '从小处开始' }], start: 5, duration: 5 }
  ] })
  const labels=result.elements.filter(el=>el.type==='text').slice(1), pictures=result.elements.filter(el=>el.type==='image')
  assert.equal(labels[0].x, labels[1].x)
  assert.ok(pictures[0].x-(labels[1].x+labels[1].width) <= 150)
  assert.equal(result.layoutIssues.length, 0)
})

test('空间不足和包含区域允许的标签有明确处理', async () => {
  const { solveLayout } = await import('../src/main/features/whiteboard/layout-solver')
  const wall = { id: '固定贴纸', box: { x: 100, y: 190, w: 1720, h: 715 }, fixed: true, kind: 'image' as const }
  const label = { id: '自动文字', box: { x: 300, y: 300, w: 400, h: 80 }, fixed: false, kind: 'text' as const }
  const blocked = solveLayout([wall, label])
  assert.ok(blocked.boxes[label.id])
  assert.ok(blocked.issues.some(issue => issue.first === label.id))
  const nested = solveLayout([{ ...label, fixed: true, protectedRegion: 'region' }], [{ id: 'region', box: { x: 250, y: 250, w: 600, h: 400 } }])
  assert.deepEqual(nested.issues, [], '区域标签应允许放在其所属区域内')
})

test('分镜转换为可独立编辑的画布元素并保留旁白', async () => {
  const { storyboardToCanvas } = await import('../src/main/features/whiteboard/canvas-generate')
  const input = validateStoryboard({ title: '示例', scenes: [0, 1, 2].map(() => ({ focus: '示例画面', layout: 'diagram', beats: [
    { narration: '先讲原因。', sticker: '', elements: [{ type: 'box', text: '原因', color: 'green' }] },
    { narration: '再讲结果。', sticker: '', elements: [{ type: 'circle', text: '结果', color: 'blue' }] }
  ], relations: [{ from: { beat: 0, element: 0 }, to: { beat: 1, element: 0 }, label: '导致', style: 'dashed' }] })) })
  const { data } = storyboardToCanvas(input, new Map())
  assert.equal(data.panels.length, 3)
  const panel = data.panels[0]
  assert.equal(panel.narration, '先讲原因。再讲结果。')
  assert.ok(panel.items.some(item => item.kind === 'rect'))
  assert.ok(panel.items.some(item => item.kind === 'text' && item.text === '原因'))
  assert.ok(panel.items.some(item => item.kind === 'arrow' && item.strokeStyle === 'dashed' && item.points?.length))
  assert.ok(panel.items.some(item => item.kind === 'text' && item.text === '导致'))
  assert.equal(new Set(panel.items.map(item => item.id)).size, panel.items.length)
})

test('生成画布按当前配音字幕安排元素，旁白修改后回退手动顺序', async () => {
  const { buildCanvasPlaybackSchedule } = await import('../src/shared/canvas-timeline')
  const panel = { id: 'panel', narration: '第一句。第二句。', cueNarration: '第一句。第二句。', holdSeconds: 1, items: [{ id: 'a', duration: 1, wait: 0, cueOffset: 0 }, { id: 'b', duration: 1, wait: 0, cueOffset: 4 }] }
  const voice = [{ panelId: 'panel', state: 'ready' as const, duration: 6, captions: [{ text: '第一句。', start: 0, duration: 3 }, { text: '第二句。', start: 3, duration: 3 }] }]
  const anchored = buildCanvasPlaybackSchedule([panel], voice)
  assert.equal(anchored.ok && anchored.panels[0].items[1].start, 3)
  const edited = buildCanvasPlaybackSchedule([{ ...panel, narration: '修改了。' }], voice)
  assert.equal(edited.ok && edited.panels[0].items[1].start, 1)
})

test('分镜校验和模型服务错误提供安全、可定位的提示', async () => {
  const { StoryboardValidationError, parseStoryboard } = await import('../src/main/features/whiteboard/storyboard')
  const { storyboardRequestError } = await import('../src/main/features/whiteboard/storyboard-generation')
  assert.throws(() => parseStoryboard('invalid'), StoryboardValidationError)
  assert.match(storyboardRequestError({ status: 401, message: 'secret' }).message, /认证失败/)
  assert.match(storyboardRequestError({ status: 429 }).message, /额度/)
  assert.match(storyboardRequestError({ code: 'ETIMEDOUT' }).message, /超时/)
  assert.doesNotMatch(storyboardRequestError({ message: 'private secret' }).message, /secret/)
})

test('模型提供旁白原文时由程序计算画面锚点，重复或不存在的原文给出提示', () => {
  const input = { title: '同步', scenes: [{ focus: '例子', layout: 'list', beats: [{ narration: '想早睡，可继续刷手机。', sticker: '手机', stickerCueText: '可继续刷手机', elements: [{ type: 'text', text: '早睡', cueText: '想早睡' }, { type: 'text', text: '刷手机', cueText: '可继续刷手机' }] }] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.equal(result.plan.scenes[0].beats[0].stickerCue, 1)
  assert.deepEqual(result.plan.scenes[0].beats[0].elements.map(element => element.cue), [0, 1])
  const ambiguous = { title: '同步', scenes: [{ focus: '例子', layout: 'list', beats: [{ narration: '手机响了，手机亮了。', sticker: '', elements: [{ type: 'text', text: '手机', cueText: '手机' }, { type: 'text', text: '不存在', cueText: '没有这句' }] }] }] }
  const fallback = parseStoryboardWithWarnings(JSON.stringify(ambiguous))
  assert.ok(fallback.warnings.some(message => message.includes('无法唯一定位')))
  assert.ok(fallback.plan.scenes[0].beats[0].elements.every(element => element.cue === undefined))
})

test('故事布局支持纯图片节拍和承接旁白，列表布局也允许空元素', () => {
  const beat = { narration: '演示开始，投影仪无法连接。', sticker: '焦急的讲解者、笔记本、断开的线和投影仪', stickerCueText: '投影仪无法连接', elements: [] }
  const input = { title: '演示', scenes: [{ focus: '演示中的意外', layout: 'story', beats: [beat, { narration: '这时可以提前检查。', sticker: '', elements: [] }] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.equal(result.plan.scenes[0].layout, 'story'); assert.equal(result.plan.scenes[0].beats[0].stickerCue, 1)
  assert.deepEqual(result.plan.scenes[0].beats[1].elements, [])
  assert.equal(validateStoryboard({ ...input, scenes: [{ ...input.scenes[0], layout: 'list' }] }).scenes[0].beats[0].elements.length, 0)
  assert.throws(() => validateStoryboard({ ...input, scenes: [{ ...input.scenes[0], beats: [{ ...beat, sticker: '', stickerCueText: undefined }] }] }), /至少一张图片/)
})

test('各布局允许图片或旁白节拍无文字，同心图和空关系图安全回退', () => {
  const imageBeat = { narration: '这是图片。', sticker: '一个人物', elements: [] }
  const narrationBeat = { narration: '继续讲解。', sticker: '', elements: [] }
  for (const layout of ['list', 'columns', 'steps', 'spotlight', 'diagram', 'concentric']) {
    const raw = JSON.stringify({ title: '测试', scenes: [{ focus: '画面', layout, beats: [imageBeat, narrationBeat] }] })
    const result = parseStoryboardWithWarnings(raw), scene = result.plan.scenes[0]
    assert.equal(scene.beats[0].sticker, '一个人物')
    assert.equal(scene.beats[1].narration, '继续讲解。')
    assert.deepEqual(scene.beats.map(beat => beat.elements), [[], []])
    if (layout === 'diagram' || layout === 'concentric') assert.equal(scene.layout, 'list')
    assert.doesNotThrow(() => compileScene({ ...scene, beats: scene.beats.map(beat => ({ ...beat, image: beat.sticker ? { dataURL: 'x', width: 100, height: 100 } : undefined, start: 0, duration: 1 })) }))
  }
})

test('模型遗漏元素数组或拆分故事时保留图片和纯旁白', () => {
  const beats = Array.from({ length: 5 }, (_, index) => ({ narration: `旁白${index}。`, sticker: index === 0 ? '人物' : '', ...(index === 1 ? {} : { elements: [] }) }))
  const result = parseStoryboardWithWarnings(JSON.stringify({ title: '测试', scenes: [{ focus: '故事', layout: 'story', beats }] }))
  assert.equal(result.plan.scenes.length, 2)
  assert.equal(result.plan.scenes[0].layout, 'story')
  assert.equal(result.plan.scenes[1].layout, 'list')
  assert.equal(result.plan.scenes[1].beats[0].narration, '旁白4。')
  assert.deepEqual(result.plan.scenes[0].beats[1].elements, [])
  assert.ok(result.warnings.some(message => message.includes('未提供绘制元素')))
  assert.throws(() => parseStoryboardWithWarnings(JSON.stringify({ title: '测试', scenes: [{ focus: '画面', layout: 'list', beats: [{ narration: '旁白。', sticker: '', elements: '错误' }] }] })), /元素必须是数组/)
})

test('重新生成时升级旧默认提示词并保留自定义提示词', async () => {
  const { defaultWhiteboardGenerationConfig, previousGenerationConfig, previousIntentGenerationConfig, previousDefaultAnalysisPrompt, previousDefaultNarrationPrompt, previousDefaultReviewPrompt, upgradeDefaultWhiteboardGenerationConfig } = await import('../src/shared/whiteboard-generation')
  const { defaultStoryboardPrompt, previousThreeTemplateStoryboardPrompt, previousImageLedStoryboardPrompt, previousNarrationStoryboardPrompt, previousIntentStoryboardPrompt, previousDefaultCreativeStoryboardPrompt, previousEmptyBeatStoryboardPrompt } = await import('../src/shared/whiteboard-storyboard-default')
  const saved = { ...defaultWhiteboardGenerationConfig, storyboard: previousEmptyBeatStoryboardPrompt }
  assert.equal(upgradeDefaultWhiteboardGenerationConfig(saved).storyboard, defaultStoryboardPrompt)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...saved, storyboard: '我的自定义要求' }).storyboard, '我的自定义要求')
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...saved, review: previousDefaultReviewPrompt }).review, defaultWhiteboardGenerationConfig.review)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...saved, review: '自定义审阅要求' }).review, '自定义审阅要求')
  const legacy = { ...saved, analysis: previousDefaultAnalysisPrompt, narration: previousDefaultNarrationPrompt }
  assert.equal(upgradeDefaultWhiteboardGenerationConfig(legacy).analysis, defaultWhiteboardGenerationConfig.analysis)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig(legacy).narration, defaultWhiteboardGenerationConfig.narration)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...legacy, analysis: '自定义策划', narration: '自定义讲解' }).analysis, '自定义策划')
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...legacy, analysis: '自定义策划', narration: '自定义讲解' }).narration, '自定义讲解')
  const recent = { ...previousGenerationConfig, storyboard: previousDefaultCreativeStoryboardPrompt }
  assert.deepEqual(upgradeDefaultWhiteboardGenerationConfig(recent), defaultWhiteboardGenerationConfig)
  assert.equal(recent.storyboard, previousDefaultCreativeStoryboardPrompt)
  const intent = { ...previousIntentGenerationConfig, storyboard: previousIntentStoryboardPrompt }
  assert.deepEqual(upgradeDefaultWhiteboardGenerationConfig(intent), defaultWhiteboardGenerationConfig)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...defaultWhiteboardGenerationConfig, storyboard: previousNarrationStoryboardPrompt }).storyboard, defaultStoryboardPrompt)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...defaultWhiteboardGenerationConfig, storyboard: previousImageLedStoryboardPrompt }).storyboard, defaultStoryboardPrompt)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...defaultWhiteboardGenerationConfig, storyboard: previousThreeTemplateStoryboardPrompt }).storyboard, defaultStoryboardPrompt)
  assert.equal(upgradeDefaultWhiteboardGenerationConfig({ ...intent, narration: '保留我自定义的旁白要求' }).narration, '保留我自定义的旁白要求')
  assert.equal(saved.storyboard, previousEmptyBeatStoryboardPrompt)
})

test('素材透明边界只移除完全透明的边缘并保留所有可见像素', async () => {
  const { visibleBitmapBounds } = await import('../src/main/features/whiteboard/sticker-background')
  const width = 8, height = 6, pixels = Buffer.alloc(width * height * 4)
  pixels[(2 * width + 3) * 4 + 3] = 255
  pixels[(4 * width + 6) * 4 + 3] = 1
  assert.deepEqual(visibleBitmapBounds(pixels, width, height), { x: 3, y: 2, width: 4, height: 3 })
  assert.equal(visibleBitmapBounds(Buffer.alloc(4 * 4 * 4), 4, 4), null)
  assert.equal(visibleBitmapBounds(Buffer.alloc(1), 4, 4), null)
})

test('空图形保留，空文字移除后关系索引仍指向原节点', () => {
  const input = { title: '测试', scenes: [{ focus: '关系', layout: 'diagram', beats: [{ narration: '先后顺序。', sticker: '', elements: [{ type: 'text', text: '' }, { type: 'box', text: '开始' }, { type: 'arrow', text: '' }, { type: 'circle' }] }], relations: [{ from: { beat: 0, element: 1 }, to: { beat: 0, element: 3 } }] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.deepEqual(result.plan.scenes[0].beats[0].elements.map(item => item.text), ['开始', '', ''])
  assert.deepEqual(result.plan.scenes[0].relations?.[0].from, { beat: 0, element: 0 })
  assert.deepEqual(result.plan.scenes[0].relations?.[0].to, { beat: 0, element: 2 })
  assert.ok(result.warnings.some(message => message.includes('空文字')))
  const compiled = compileScene({ ...result.plan.scenes[0], beats: result.plan.scenes[0].beats.map(item => ({ ...item, start: 0, duration: 5 })) })
  assert.equal(compiled.elements.some(item => item.type === 'text' && !item.text), false)
})

test('同一个分镜元素生成的文字和强调标记具有同一组标识', () => {
  const compiled = compileScene({ focus: '标题', layout: 'list', beats: [{ start: 0, duration: 3, elements: [{ type: 'text', text: '重点', emphasis: 'highlight' }, { type: 'box', text: '节点' }] }] })
  const mark = compiled.elements.findIndex(item => item.type === 'rectangle' && item.backgroundColor === '#ffec99')
  const text = compiled.elements.findIndex(item => item.text === '重点')
  assert.ok(compiled.groupOf[mark]); assert.equal(compiled.groupOf[mark], compiled.groupOf[text])
  assert.notEqual(compiled.groupOf[text], compiled.groupOf[compiled.elements.findIndex(item => item.text === '节点')])
})

test('模型字体只接受内置字体，未知字体降级并提示', () => {
  const input = { title: '测试', subtitleFont: 'wenkai', scenes: [{ focus: '标题', titleFont: 'marker', layout: 'list', beats: [{ narration: '讲解内容。', sticker: '', elements: [{ type: 'text', text: '重点', font: 'smiley' }, { type: 'text', text: '说明', font: 'xiaolai' }] }] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.equal(result.plan.subtitleFont, 'wenkai'); assert.equal(result.plan.scenes[0].titleFont, 'marker')
  assert.deepEqual(result.plan.scenes[0].beats[0].elements.map(item => item.font), ['smiley', 'xiaolai'])
  const bad = structuredClone(input); bad.subtitleFont = 'unknown'; bad.scenes[0].titleFont = 'unknown'; bad.scenes[0].beats[0].elements[0].font = 'unknown'
  const fallback = parseStoryboardWithWarnings(JSON.stringify(bad))
  assert.equal(fallback.plan.subtitleFont, undefined); assert.equal(fallback.plan.scenes[0].titleFont, undefined)
  assert.equal(fallback.plan.scenes[0].beats[0].elements[0].font, undefined); assert.ok(fallback.warnings.length >= 3)
})

test('六种图片模板支持横竖画布并保持图片可见', () => {
  const picture = { dataURL: 'x', width: 100, height: 100 }
  for (const [layout, count] of [['image-single', 1], ['image-pair', 2], ['image-feature', 2], ['image-triad', 3], ['image-strip', 3], ['image-grid', 4]] as const) for (const ratio of ['landscape', 'vertical'] as const) {
    const beats = Array.from({ length: count }, (_, i) => ({ narration: `内容${i}。`, sticker: `图片${i}`, elements: [] }))
    assert.equal(validateStoryboard({ title: '测试', scenes: [{ focus: '画面', layout, beats }] }).scenes[0].layout, layout)
    const rendered = compileScene({ focus: '画面', layout, beats: beats.map(item => ({ ...item, image: picture, start: 0, duration: 2 })) }, ratio, { showTitle: false })
    const images = rendered.elements.filter(item => item.type === 'image')
    assert.equal(images.length, count); assert.equal(rendered.layoutIssues.length, 0)
    assert.ok(images.every(item => item.width > 200 && item.height > 100))
    if (layout === 'image-triad') { assert.ok(images[0].y < images[1].y); assert.ok(images[1].x < images[2].x) }
  }
})

test('模板图片数量不符时根据实际图片调整，超过四张拆分且保留旁白', () => {
  const beats = Array.from({ length: 5 }, (_, i) => ({ narration: `第${i}句。`, sticker: `图片${i}`, elements: [] }))
  const result = parseStoryboardWithWarnings(JSON.stringify({ title: '测试', scenes: [{ focus: '场景', layout: 'image-pair', beats }] }))
  assert.deepEqual(result.plan.scenes.map(item => item.layout), ['image-grid', 'image-single'])
  assert.equal(result.plan.scenes.flatMap(item => item.beats).map(item => item.narration).join(''), beats.map(item => item.narration).join(''))
  assert.equal(result.plan.scenes.flatMap(item => item.beats).length, 5)
})

test('图片服务错误区分状态并隐藏响应内容', async () => {
  const { requestImageWithUsage, ImageProviderError } = await import('../src/main/infrastructure/image-provider')
  const old = globalThis.fetch
  try {
    for (const [status, reason] of [[401, 'auth'], [404, 'not-found'], [429, 'limited'], [503, 'service']] as const) {
      globalThis.fetch = async () => new Response('secret', { status })
      await assert.rejects(requestImageWithUsage({ apiUrl: 'https://example.com/v1', apiKey: 'secret', model: 'test' }, '提示词'), error => error instanceof ImageProviderError && error.reason === reason && !error.message.includes('secret'))
    }
  } finally { globalThis.fetch = old }
})

test('默认分镜中旧故事布局回退到图片模板，保留历史及自定义布局', () => {
  const raw = JSON.stringify({ title: '测试', scenes: [{ focus: '画面', layout: 'story', beats: [{ narration: '开场。', sticker: '开场图', elements: [] }, { narration: '变化。', sticker: '后续图', elements: [] }] }] })
  assert.equal(parseStoryboardWithWarnings(raw).plan.scenes[0].layout, 'story')
  assert.equal(parseStoryboardWithWarnings(raw, { imageTemplates: true }).plan.scenes[0].layout, 'image-pair')
})

test('分镜保留模型所选的同数量布局，而不是按图片张数覆盖', () => {
  for (const layout of ['image-pair', 'image-feature', 'image-triad', 'image-strip', 'image-grid'] as const) {
    const count = layout === 'image-grid' ? 4 : layout === 'image-triad' || layout === 'image-strip' ? 3 : 2
    const beats = Array.from({ length: count }, (_, i) => ({ narration: `内容${i}。`, sticker: `图${i}`, elements: [] }))
    assert.equal(parseStoryboardWithWarnings(JSON.stringify({ title: '主题', scenes: [{ focus: '画面', layout, beats }] }), { imageTemplates: true }).plan.scenes[0].layout, layout)
  }
})

test('分镜旁白允许保留换行和制表符，画面锚点仍能对应原文', () => {
  const narration = '开场说明。\n\n接下来\t继续讲解。'
  const input = { title: '主题', scenes: [{ focus: '画面', layout: 'image-single', beats: [{ narration, sticker: '画面', stickerCueText: '接下来\t继续讲解', elements: [] }] }] }
  const result = parseStoryboardWithWarnings(JSON.stringify(input))
  assert.equal(result.plan.scenes[0].beats[0].narration, narration)
  assert.equal(result.plan.scenes[0].beats[0].stickerCue, 1)
  const compiled = compileScene({ ...result.plan.scenes[0], beats: result.plan.scenes[0].beats.map(beat => ({ ...beat, image: { dataURL: 'x', width: 100, height: 100 }, start: 0, duration: 5 })) }, 'landscape', { showTitle: false })
  assert.equal(compiled.cueOf?.find(value => value !== null), 1)
})

test('生成画布放大主文字并根据横竖画幅对齐对照，强调附着在文字上', () => {
  const make = (ratio: 'landscape' | 'vertical') => compileScene({ focus: '对比', layout: 'columns', beats: [{ start: 0, duration: 5, elements: [{ type: 'text', text: '大家：活' }, { type: 'text', text: '他：整体', emphasis: 'circle' }] }] }, ratio, { showTitle: false, canvasTypography: true })
  const horizontal = make('landscape'), vertical = make('vertical')
  for (const result of [horizontal, vertical]) {
    assert.deepEqual(result.elements.map(element => element.type), ['text', 'text'])
    assert.ok(result.elements.every(element => (element.fontSize ?? 0) > 76 && element.fitText))
    assert.equal(result.elements[1].textEmphasis, 'circle')
    assert.deepEqual(result.layoutIssues, [])
  }
  assert.equal(horizontal.elements[0].y, horizontal.elements[1].y)
  assert.ok(horizontal.elements[0].x + horizontal.elements[0].width < horizontal.elements[1].x)
  assert.equal(vertical.elements[0].x, vertical.elements[1].x)
  assert.ok(vertical.elements[0].y + vertical.elements[0].height < vertical.elements[1].y)
})

test('数字对比把标签和带单位的数值放在同一组，保留清晰的字号层次', () => {
  const beats = ['18 分钟', '10 分钟'].map((value, index): Parameters<typeof compileScene>[0]['beats'][number] => ({
    start: index, duration: 1, elements: [{ type: 'text', text: index === 0 ? '人工整理' : '使用模板' }, { type: 'text', text: value }]
  }))
  for (const ratio of ['landscape', 'vertical'] as const) {
    const result = compileScene({ focus: '用时对比', layout: 'columns', beats }, ratio, { showTitle: false, canvasTypography: true })
    const [firstLabel, firstValue, secondLabel, secondValue] = result.elements
    assert.equal(firstValue.text, '18 分钟')
    assert.equal(secondValue.text, '10 分钟')
    assert.equal(firstLabel.x, firstValue.x)
    assert.equal(secondLabel.x, secondValue.x)
    assert.ok((firstValue.fontSize ?? 0) > (firstLabel.fontSize ?? 0))
    assert.ok((secondValue.fontSize ?? 0) > (secondLabel.fontSize ?? 0))
    assert.ok(secondValue.y + secondValue.height < 900)
    assert.deepEqual(result.layoutIssues, [])
  }
})

test('分镜旁白错误标明画布、片段和原因，拒绝有害控制字符', () => {
  const make = (narration: string) => JSON.stringify({ title: '主题', scenes: [{ focus: '画面', layout: 'list', beats: [{ narration, sticker: '', elements: [] }] }] })
  assert.throws(() => parseStoryboardWithWarnings(make(' \n\t ')), /画布 1，讲解片段 1：旁白为空/)
  assert.throws(() => parseStoryboardWithWarnings(make('字'.repeat(2501))), /画布 1，讲解片段 1：旁白超过 2500 字/)
  assert.throws(() => parseStoryboardWithWarnings(make('前\u0000后')), /画布 1，讲解片段 1：旁白包含无效字符/)
})
