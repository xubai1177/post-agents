const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readFile, rename, writeFile } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { buildSync } = require('esbuild')
const bundleDir = mkdtempSync(join(tmpdir(), 'canvas-voice-bundle-'))
const bundle = join(bundleDir, 'voice.cjs')
const electronStub = join(bundleDir, 'electron.cjs'); writeFileSync(electronStub, 'module.exports = {}')
buildSync({ stdin: { contents: `export * from './src/main/features/whiteboard/canvas-voice'; export * from './src/main/features/whiteboard/canvas-project'; export * from './src/main/features/whiteboard/local-voice'; export * from './src/main/features/workspace/stream-backup'`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['better-sqlite3'], alias: { electron: electronStub }, outfile: bundle, logLevel: 'silent' })
const api = require(bundle)
const Database = require('better-sqlite3')
function readIndex(root, projectId, panelId) { const db = new Database(join(root, '.linggao.sqlite')); try { return db.prepare("SELECT payload FROM canvas_voice_records WHERE project_id = ? AND panel_id = ? AND digest = ''").get(projectId, panelId).payload } finally { db.close() } }
function writeIndex(root, projectId, panelId, payload) { const db = new Database(join(root, '.linggao.sqlite')); try { db.prepare("UPDATE canvas_voice_records SET payload = ? WHERE project_id = ? AND panel_id = ? AND digest = ''").run(payload, projectId, panelId) } finally { db.close() } }
after(() => rm(bundleDir, { recursive: true, force: true }))
function wav() { const data = Buffer.alloc(4800), h = Buffer.alloc(44); h.write('RIFF'); h.writeUInt32LE(data.length + 36, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40); return Buffer.concat([h, data]) }
const input = () => ({ version: 1, name: '测试', voice: { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }, panels: ['第一段旁白。', '第二段旁白。', ''].map((narration, i) => ({ id: randomUUID(), name: `画布 ${i + 1}`, narration, holdSeconds: 2, items: [], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' })), assets: [], activePanel: 0, pen: 'pencil' })
test('旧配音索引与字幕时间迁移至 SQLite，验证后删除旧索引', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-voice-migrate-'))
  try {
    const project = await api.saveCanvasProject(root, null, null, input()), panel = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => wav())
    const content = readIndex(root, project.id, panel.id), path = join(root, '白板画布工程', `${project.id}-voice`, `${panel.id}.json`)
    await writeFile(path, content)
    const db = new Database(join(root, '.linggao.sqlite'))
    try { db.prepare('DELETE FROM canvas_voice_records WHERE project_id = ?').run(project.id); db.prepare('DELETE FROM migration_state WHERE name = ?').run(`canvas-voice-v1:${project.id}`) } finally { db.close() }
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
    await assert.rejects(readFile(path), { code: 'ENOENT' })
    assert.deepEqual(JSON.parse(readIndex(root, project.id, panel.id)), JSON.parse(content))
    const copy = await api.duplicateCanvasProject(root, project.id)
    assert.equal((await api.canvasVoiceStatuses(root, copy.id, copy))[0].state, 'ready')
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('备份与恢复保留数据库字幕和配音音频', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-voice-backup-')), restored = await mkdtemp(join(tmpdir(), 'canvas-voice-restore-'))
  const backup = join(bundleDir, `${randomUUID()}.backup`)
  try {
    const project = await api.saveCanvasProject(root, null, null, input()), panel = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => wav())
    const original = await api.previewCanvasVoice(root, project.id, project, panel.id)
    await api.exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, '')
    await api.restoreStreamBackup(backup, '', restored)
    const loaded = await api.loadCanvasProject(restored, project.id)
    assert.equal(await api.previewCanvasVoice(restored, project.id, loaded, panel.id), original)
    assert.equal((await api.canvasVoiceStatuses(restored, project.id, loaded))[0].state, 'ready')
  } finally { await rm(root, { recursive: true, force: true }); await rm(restored, { recursive: true, force: true }) }
})
test('从废纸篓放回工程和配音后可恢复字幕及音频', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-trash-restore-')), trash = await mkdtemp(join(tmpdir(), 'canvas-trash-items-'))
  try {
    const project = await api.saveCanvasProject(root, null, null, input()), panel = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => wav())
    const original = await api.previewCanvasVoice(root, project.id, project, panel.id), moved = []
    await api.deleteCanvasProject(root, project.id, async path => { const destination = join(trash, String(moved.length)); await rename(path, destination); moved.push({ path, destination }) })
    for (const item of moved) await rename(item.destination, item.path)
    assert.ok((await api.listCanvasProjects(root)).some(item => item.id === project.id))
    const restored = await api.loadCanvasProject(root, project.id)
    assert.equal(await api.previewCanvasVoice(root, project.id, restored, panel.id), original)
  } finally { await rm(root, { recursive: true, force: true }); await rm(trash, { recursive: true, force: true }) }
})
test('损坏的旧配音索引不删除，修复后可迁移', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-voice-invalid-'))
  try {
    const project = await api.saveCanvasProject(root, null, null, input()), panel = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => wav())
    const content = readIndex(root, project.id, panel.id), path = join(root, '白板画布工程', `${project.id}-voice`, `${panel.id}.json`)
    await writeFile(path, '{invalid')
    const db = new Database(join(root, '.linggao.sqlite'))
    try { db.prepare('DELETE FROM canvas_voice_records WHERE project_id = ?').run(project.id); db.prepare('DELETE FROM migration_state WHERE name = ?').run(`canvas-voice-v1:${project.id}`) } finally { db.close() }
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'missing')
    assert.equal(await readFile(path, 'utf8'), '{invalid')
    await writeFile(path, content)
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
    await assert.rejects(readFile(path), { code: 'ENOENT' })
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('单个损坏的旧索引不会阻止其他画布配音迁移与新生成', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-voice-partial-'))
  try {
    const project = await api.saveCanvasProject(root, null, null, input()), [first, second] = project.panels
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => wav())
    const content = readIndex(root, project.id, first.id), dir = join(root, '白板画布工程', `${project.id}-voice`)
    const good = join(dir, `${first.id}.json`), bad = join(dir, `${second.id}.json`)
    await writeFile(good, content); await writeFile(bad, '{invalid')
    const db = new Database(join(root, '.linggao.sqlite'))
    try { db.prepare('DELETE FROM canvas_voice_records WHERE project_id = ?').run(project.id); db.prepare('DELETE FROM migration_state WHERE name = ?').run(`canvas-voice-v1:${project.id}`) } finally { db.close() }
    const statuses = await api.canvasVoiceStatuses(root, project.id, project)
    assert.deepEqual(statuses.map(item => item.state), ['ready', 'missing', 'empty'])
    await api.generateCanvasVoice(root, project.id, project.revision, second.id, async () => wav())
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[1].state, 'ready')
    assert.equal(await readFile(bad, 'utf8'), '{invalid')
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('独立生成、变更后过期与失败保留成功配音', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-voice-test-'))
  try {
    let project = await api.saveCanvasProject(root, null, null, input())
    const [first, second] = project.panels
    assert.deepEqual((await api.canvasVoiceStatuses(root, project.id, project)).map(x => x.state), ['missing', 'missing', 'empty'])
    const incomplete = await api.canvasPlaybackSchedule(root, project.id, project)
    assert.equal(incomplete.ok, false); assert.deepEqual(incomplete.issues.map(issue => issue.reason), ['missing', 'missing'])
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => wav())
    await api.generateCanvasVoice(root, project.id, project.revision, second.id, async () => wav())
    assert.deepEqual((await api.canvasVoiceStatuses(root, project.id, project)).map(x => x.state), ['ready', 'ready', 'empty'])
    const schedule = await api.canvasPlaybackSchedule(root, project.id, project)
    assert.equal(schedule.ok, true); assert.ok(Math.abs(schedule.panels[0].voiceEnd - 0.1) < 1e-9); assert.ok(Math.abs(schedule.duration - 2.2) < 1e-9)
    const media = await api.canvasPlaybackMedia(root, project.id, project, true)
    assert.deepEqual(media.media.map(item => item.captions.map(caption => [caption.text, caption.start, caption.duration])), [[['第一段旁白。', 0, 0.1]], [['第二段旁白。', 0, 0.1]]])
    const originalIndex = readIndex(root, project.id, first.id), legacyIndex = JSON.parse(originalIndex)
    delete legacyIndex.captions; writeIndex(root, project.id, first.id, JSON.stringify(legacyIndex))
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].captionIssue, '缺少字幕时间')
    await assert.rejects(api.canvasPlaybackMedia(root, project.id, project, true), /缺少字幕时间/)
    assert.equal((await api.canvasPlaybackMedia(root, project.id, project, false)).media[0].captions.length, 0)
    writeIndex(root, project.id, first.id, originalIndex)
    const before = await api.previewCanvasVoice(root, project.id, project, first.id)
    await assert.rejects(api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => { throw new Error('模拟失败') }))
    assert.equal(await api.previewCanvasVoice(root, project.id, project, first.id), before)
    project = await api.saveCanvasProject(root, project.id, project.revision, { ...project, panels: project.panels.map((p, i) => i === 0 ? { ...p, narration: '修改后的旁白。' } : p) })
    assert.deepEqual((await api.canvasVoiceStatuses(root, project.id, project)).map(x => x.state), ['stale', 'ready', 'empty'])
    await assert.rejects(api.previewCanvasVoice(root, project.id, project, first.id), /需要更新/)
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => wav())
    assert.deepEqual((await api.canvasVoiceStatuses(root, project.id, { ...project, voice: { ...project.voice, speed: 1.2 } })).map(x => x.state), ['stale', 'stale', 'empty'])
    await assert.rejects(api.generateCanvasVoice(root, project.id, '0'.repeat(64), first.id, async () => wav()), /外部修改/)
    const oldRevision = project.revision
    await assert.rejects(api.generateCanvasVoice(root, project.id, oldRevision, first.id, async () => {
      project = await api.saveCanvasProject(root, project.id, project.revision, { ...project, name: '生成时修改' })
      return wav()
    }), /生成期间工程已修改/)
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('真实 macOS 系统语音可为画布生成并读取配音', { skip: process.env.CANVAS_REAL_VOICE !== '1' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-real-voice-test-'))
  try {
    const source = input(); source.panels[0].narration = '你好，欢迎观看。接下来开始讲解。'
    const project = await api.saveCanvasProject(root, null, null, source), first = project.panels[0]; let calls = 0
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async (...args) => { calls++; return api.synthesizeLocalVoice(...args) })
    assert.equal(calls, 2)
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
    assert.match(await api.previewCanvasVoice(root, project.id, project, first.id), /^data:audio\/wav;base64,/)
    const one = { ...project, panels: [first], activePanel: 0 }
    const media = await api.canvasPlaybackMedia(root, project.id, one, true)
    assert.ok(media.media[0].captions.length > 0); assert.ok(media.media[0].captions.every(caption => caption.duration > 0))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('句子合成为一条音频，字幕使用各片段实际时长', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-segments-'))
  try {
    const source = input(); source.panels[0].narration = '你好，欢迎观看。接下来开始讲解！'
    const project = await api.saveCanvasProject(root, null, null, source); const calls = []
    await api.generateCanvasVoice(root, project.id, project.revision, project.panels[0].id, async text => { calls.push(text); return wav() })
    assert.deepEqual(calls, ['你好，欢迎观看。', '接下来开始讲解！'])
    const media = await api.canvasPlaybackMedia(root, project.id, { ...project, panels: [project.panels[0]], activePanel: 0 }, true)
    assert.deepEqual(media.media[0].captions.map(c => [c.text, c.start, c.duration]), [['你好，欢迎观看。', 0, .1], ['接下来开始讲解！', .1, .1]])
    const bytes = Buffer.from(media.media[0].audio.split(',')[1], 'base64')
    assert.equal(bytes.readUInt32LE(40), 9600)
    const before = await api.previewCanvasVoice(root, project.id, project, project.panels[0].id)
    let attempts = 0
    await assert.rejects(api.generateCanvasVoice(root, project.id, project.revision, project.panels[0].id, async () => { if (++attempts === 2) throw new Error('模拟第二段失败'); return wav() }), /模拟第二段失败/)
    assert.equal(await api.previewCanvasVoice(root, project.id, project, project.panels[0].id), before)
    assert.deepEqual(api.splitCanvasNarration('你好，世界。再见！'), ['你好，世界。', '再见！'])
    assert.ok(api.splitCanvasNarration('长'.repeat(210)).every(part => part.length <= 100))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('人工调整字幕时间不修改音频，过期及重叠修改被拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-caption-times-'))
  try {
    const source = input(); source.panels[0].narration = '你好。世界。'
    const project = await api.saveCanvasProject(root, null, null, source), id = project.panels[0].id
    await api.generateCanvasVoice(root, project.id, project.revision, id, async () => wav())
    const one = { ...project, panels: [project.panels[0]], activePanel: 0 }, before = await api.previewCanvasVoice(root, project.id, project, id)
    const expected = (await api.canvasPlaybackMedia(root, project.id, one, true)).media[0].captions
    const adjusted = [{ ...expected[0], duration: .03 }, { ...expected[1], start: .04, duration: .06 }]
    await api.updateCanvasCaptionTimes(root, project.id, project.revision, id, expected, adjusted)
    assert.deepEqual((await api.canvasPlaybackMedia(root, project.id, one, true)).media[0].captions, adjusted)
    assert.equal(await api.previewCanvasVoice(root, project.id, project, id), before)
    await assert.rejects(api.updateCanvasCaptionTimes(root, project.id, project.revision, id, expected, adjusted), /字幕已改变/)
    await assert.rejects(api.updateCanvasCaptionTimes(root, project.id, project.revision, id, adjusted, [{ ...adjusted[0], duration: .09 }, adjusted[1]]), /时间无效/)
    await assert.rejects(api.updateCanvasCaptionTimes(root, project.id, project.revision, id, adjusted, [{ ...adjusted[0], start: -.0000001 }, adjusted[1]]), /时间无效/)
    assert.deepEqual((await api.canvasPlaybackMedia(root, project.id, one, true)).media[0].captions, adjusted)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('缺失或过期配音时允许无声时间表，严格模式仍要求有效配音', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-silent-preview-'))
  try {
    let project = await api.saveCanvasProject(root, null, null, input())
    const [first, second] = project.panels
    const silent = await api.canvasPlaybackMedia(root, project.id, project, true, true)
    assert.deepEqual(silent.silentPanels, [first.id, second.id])
    assert.equal(silent.media.length, 0)
    assert.deepEqual(silent.schedule.panels.map(panel => panel.panelId), project.panels.map(panel => panel.id))
    await assert.rejects(api.canvasPlaybackMedia(root, project.id, project, true), /配音未生成或需要更新/)
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => wav())
    const mixed = await api.canvasPlaybackMedia(root, project.id, project, true, true)
    assert.deepEqual(mixed.silentPanels, [second.id])
    assert.deepEqual(mixed.media.map(value => value.panelId), [first.id])
    project = await api.saveCanvasProject(root, project.id, project.revision, { ...project, panels: project.panels.map((panel, i) => i ? panel : { ...panel, narration: '已经修改。' }) })
    const stale = await api.canvasPlaybackMedia(root, project.id, project, true, true)
    assert.deepEqual(stale.silentPanels, [first.id, second.id])
    assert.equal(stale.media.length, 0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('未保存旁白和新画布可生成配音，旧版本配音仍可恢复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-draft-voice-'))
  try {
    const project = await api.saveCanvasProject(root, null, null, input())
    const first = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => wav())
    const draftPanel = { id: randomUUID(), narration: '新画布的旁白。' }
    const snapshot = { voice: { ...project.voice, speed: 1.2 }, panels: [{ id: first.id, narration: '尚未保存的新旁白。' }, draftPanel] }
    const spoken = []
    await api.generateCanvasVoice(root, project.id, project.revision, first.id, async text => { spoken.push(text); return wav() }, snapshot)
    await api.generateCanvasVoice(root, project.id, project.revision, draftPanel.id, async text => { spoken.push(text); return wav() }, snapshot)
    assert.deepEqual(spoken, ['尚未保存的新旁白。', '新画布的旁白。'])
    assert.deepEqual((await api.canvasVoiceStatuses(root, project.id, snapshot)).map(status => status.state), ['ready', 'ready'])
    assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
    assert.match(await api.previewCanvasVoice(root, project.id, snapshot, first.id), /^data:audio\/wav;base64,/)
    assert.equal((await api.loadCanvasProject(root, project.id)).panels[0].narration, first.narration)
    await assert.rejects(api.generateCanvasVoice(root, project.id, '0'.repeat(64), first.id, async () => wav(), snapshot), /外部修改/)
    await assert.rejects(api.generateCanvasVoice(root, project.id, project.revision, first.id, async () => { throw new Error('模拟失败') }, snapshot), /模拟失败/)
    assert.equal((await api.canvasVoiceStatuses(root, project.id, snapshot))[0].state, 'ready')
  } finally { await rm(root, { recursive: true, force: true }) }
})


test('自动生成配音允许图片更新，但拒绝生成期间修改旁白', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-voice-overlap-'))
 try {
  let project = await api.saveCanvasProject(root, null, null, input()), panel = project.panels[0]
  const snapshot = { voice: project.voice, panels: project.panels.map(({ id, narration }) => ({ id, narration })) }
  await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => {
   project = await api.saveCanvasProject(root, project.id, project.revision, { ...project, name: '图片已更新' }); return wav()
  }, snapshot, true)
  assert.equal((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
  await assert.rejects(api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => {
   project = await api.saveCanvasProject(root, project.id, project.revision, { ...project, panels: project.panels.map(p => p.id === panel.id ? { ...p, narration: '新的旁白。' } : p) }); return wav()
  }, snapshot, true), /生成期间工程已修改/)
  assert.notEqual((await api.canvasVoiceStatuses(root, project.id, project))[0].state, 'ready')
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('旧长字幕读取时分段，人工调整后保留时间且不改配音', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-old-caption-'))
  try {
    const data = input()
    data.panels[0].narration = '打开公积金服务平台，输入身份证号码和密码，然后查询每个月的缴存记录。'
    const project = await api.saveCanvasProject(root, null, null, data)
    const panel = project.panels[0]
    await api.generateCanvasVoice(root, project.id, project.revision, panel.id, async () => wav())
    const record = JSON.parse(readIndex(root, project.id, panel.id))
    record.captions = [{ text: panel.narration, start: 0, duration: record.duration }]
    writeIndex(root, project.id, panel.id, JSON.stringify(record))
    const one = { ...project, panels: [panel], activePanel: 0 }
    const before = await api.canvasPlaybackMedia(root, project.id, one, true)
    const captions = before.media[0].captions
    assert.ok(captions.length > 1)
    assert.equal(captions.map(item => item.text).join(''), panel.narration)
    const next = captions.map((item, index) => index === 0 ? { ...item, duration: item.duration / 2 } : item)
    await api.updateCanvasCaptionTimes(root, project.id, project.revision, panel.id, captions, next)
    const after = await api.canvasPlaybackMedia(root, project.id, one, true)
    assert.deepEqual(after.media[0].captions, next)
    assert.equal(after.media[0].audio, before.media[0].audio)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('图层隐藏和播放消失时间保存后重新读取，旧元素默认可见', async () => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-item-visibility-'))
  try {
    const data = input()
    const item = { id: randomUUID(), kind: 'text', x: .1, y: .1, w: .3, h: .2, color: '#333333', lineWidth: 2, size: 30, text: '示例', duration: 2 }
    data.panels[0].items = [item, { ...item, id: randomUUID(), hidden: true, hideAt: 3.5 }]
    const saved = await api.saveCanvasProject(root, null, null, data)
    const loaded = await api.loadCanvasProject(root, saved.id)
    assert.equal(loaded.panels[0].items[0].hidden, undefined)
    assert.equal(loaded.panels[0].items[1].hidden, true)
    assert.equal(loaded.panels[0].items[1].hideAt, 3.5)
  } finally { await rm(root, { recursive: true, force: true }) }
})
