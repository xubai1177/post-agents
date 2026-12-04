const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-workflow-bundle-')), electron = join(dir, 'electron.cjs'), bundle = join(dir, 'bundle.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/whiteboard/canvas-storyboard-workflow'; export * from './src/main/features/whiteboard/canvas-generation-record'; export { StoryboardOutputError } from './src/main/features/whiteboard/storyboard-generation'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', alias: { electron }, external: ['better-sqlite3'], outfile: bundle, logLevel: 'silent' })
const api = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const voice = { mode: 'local', configId: '', speaker: 'voice', speed: 1 }
const plan = { title: '示例', scenes: [{ focus: '画面', layout: 'list', beats: [{ narration: '解释。', sticker: '', elements: [{ type: 'text', text: '重点' }] }] }] }
test('分镜失败后保留分析和讲解稿，继续时不重复前面的模型调用', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-workflow-'))
 try {
  const record = api.newGenerationRecord('主题', voice), called = [], phases = []; let fail = true
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { called.push('text'); return { text: called.length === 1 ? '分析' : called.length === 2 ? '解释。' : '检查', usage_metadata: { input_tokens: 5, output_tokens: 2, total_tokens: 7 } } } }), storyboard: async (_root, _topic, _settings, usage) => { called.push('storyboard'); usage({ inputTokens: 3, outputTokens: 4, totalTokens: 7 }); if (fail) throw Error('invalid'); return { plan, warnings: [], model: 'model', inputTokens: 3, outputTokens: 4, totalTokens: 7 } } }
  await assert.rejects(api.runStoryboardWorkflow(root, record, x => phases.push(x.phase), () => false, deps), /invalid/)
  const saved = await api.loadGenerationRecord(root, record.id); assert.equal(saved.analysis, '分析'); assert.equal(saved.narration, '解释。'); assert.equal(saved.calls[2].status, 'failed'); assert.equal(saved.calls[2].totalTokens, 7); assert.ok(saved.calls.every(call => typeof call.durationMs === 'number' && call.durationMs >= 0))
  fail = false; const result = await api.runStoryboardWorkflow(root, saved, x => phases.push(x.phase), () => false, deps)
  assert.deepEqual(result.plan, plan); assert.deepEqual(called, ['text', 'text', 'storyboard', 'storyboard', 'text', 'storyboard']); assert.equal((await api.loadGenerationRecord(root, record.id)).review, '检查')
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('检查失败保留分镜并明确提示检查未完成', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-review-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '讲解稿'; record.storyboard = plan
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('network') } }), storyboard: async () => { throw Error('unexpected') } }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.deepEqual(result.plan, plan); assert.ok(result.warnings.some(item => item.includes('检查未完成'))); assert.equal((await api.loadGenerationRecord(root, record.id)).calls[0].status, 'failed')
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('各阶段使用生成记录中的工程提示词快照', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-role-prompts-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.generationConfig = { analysis: '策划专属', narration: '讲解专属', storyboard: '分镜专属', review: '检查专属' }
  const prompts = [], deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async messages => { prompts.push(messages[0].content); return { text: prompts.length === 2 ? '解释。' : '阶段结果' } } }), storyboard: async (_root, _topic, _settings, _usage, _context, prompt) => { prompts.push(prompt); return { plan, warnings: [], model: 'model', inputTokens: null, outputTokens: null, totalTokens: null } } }
  await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.deepEqual(prompts.map((text, i) => text.includes(['策划专属', '讲解专属', '分镜专属', '检查专属', '分镜专属'][i])), [true, true, true, true, true])
  assert.equal((await api.loadGenerationRecord(root, record.id)).generationConfig.storyboard, '分镜专属')
 } finally { await rm(root, { recursive: true, force: true }) }
})


test('审阅提出问题后修订分镜，失败时保留原分镜', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-revision-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '讲解稿'; record.storyboard = plan; record.review = '图片没有说明动作'
  let attempts = 0
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard: async (_root, _topic, _settings, _usage, context) => { attempts++; assert.match(context, /图片没有说明动作/); throw Error('network') } }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.deepEqual(result.plan, plan); assert.ok(result.warnings.some(item => item.includes('修订未完成')))
  const saved = await api.loadGenerationRecord(root, record.id); assert.equal(saved.reviewRevisionDone, true); assert.equal(saved.calls.at(-1).status, 'failed')
  await api.runStoryboardWorkflow(root, saved, () => {}, () => false, deps); assert.equal(attempts, 1)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('文字画面不因缺图触发修订', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-visual-review-'))
 try {
  const sparse = { title: '测试', scenes: [plan.scenes[0], { focus: '提示', layout: 'columns', beats: [
   { narration: '第一句。', sticker: '', elements: [{ type: 'text', text: '第一点' }] },
   { narration: '第二句。', sticker: '', elements: [{ type: 'text', text: '第二点' }] },
   { narration: '第三句。', sticker: '解释画面', elements: [] }
  ] }] }
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '讲解'; record.storyboard = sparse
  let revised = 0, reviewInput = ''
  let revisionInput = ''
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async messages => { reviewInput = messages[1].content; return { text: '未发现明显问题，请人工核查事实和画面。' } } }), storyboard: async (_root, _topic, _settings, _usage, context) => { revised++; revisionInput = context; throw Error('修订失败') } }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.equal(revised, 0); assert.equal(revisionInput, ''); assert.ok(!result.warnings.some(item => item.includes('缺少图片'))); assert.match(reviewInput, /预计排版/); assert.match(reviewInput, /第一点/); assert.match(reviewInput, /"width"/); assert.match(reviewInput, /图片按临时 3:2 比例估算/)
  assert.deepEqual(result.plan, sparse)
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('分镜校验失败时仅重试一次，记录两次用量并保留原讲解稿', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-storyboard-repair-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '解释。'; record.review = '未发现明显问题'; record.reviewRevisionDone = true
  let attempts = 0, retryContext = ''
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard: async (_root, _topic, _settings, usage, context) => { attempts++; usage({ inputTokens: attempts, outputTokens: 1, totalTokens: attempts + 1 }); if (attempts === 1) throw new api.StoryboardOutputError('画布 1，讲解片段 1：旁白为空。'); retryContext = context; return { plan, warnings: [], model: 'model', inputTokens: null, outputTokens: null, totalTokens: null } } }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.deepEqual(result.plan, plan); assert.equal(attempts, 2); assert.match(retryContext, /旁白为空/); assert.match(retryContext, /解释。/)
  const saved = await api.loadGenerationRecord(root, record.id); assert.equal(saved.narration, '解释。'); assert.deepEqual(saved.calls.map(call => [call.status, call.inputTokens]), [['failed', 1], ['success', 2]])
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('分镜修复重试仍失败时停止，不循环请求', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-storyboard-repair-fail-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '讲解稿'; let attempts = 0
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard: async () => { attempts++; throw new api.StoryboardOutputError('旁白为空。') } }
  await assert.rejects(api.runStoryboardWorkflow(root, record, () => {}, () => false, deps), /旁白为空/)
  assert.equal(attempts, 2); assert.deepEqual((await api.loadGenerationRecord(root, record.id)).calls.map(call => call.status), ['failed', 'failed'])
 } finally { await rm(root, { recursive: true, force: true }) }
})


test('旁白遗漏触发一次修复，空白变化允许且修订不能损坏原稿', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-narration-preservation-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '第一句。\n第二句。'; record.review = '调整画面'
  const make = text => ({ ...plan, scenes: [{ ...plan.scenes[0], beats: [{ ...plan.scenes[0].beats[0], narration: text }] }] })
  let calls = 0
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard: async () => ({ plan: make(++calls === 1 ? '第一句。' : calls === 2 ? '第一句。 第二句。' : '被改写。'), warnings: [], model: 'model', inputTokens: null, outputTokens: null, totalTokens: null }) }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.equal(calls, 3); assert.equal(result.plan.scenes[0].beats[0].narration, '第一句。 第二句。'); assert.ok(result.warnings.some(x => x.includes('修订未完成')))
  assert.deepEqual((await api.loadGenerationRecord(root, record.id)).calls.map(call => call.status), ['failed', 'success', 'failed'])
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('整个场景为空时触发检查而非静默通过', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-empty-visual-'))
 try {
  const record = api.newGenerationRecord('主题', voice); record.analysis = '分析'; record.narration = '解释。'; record.storyboard = { ...plan, scenes: [{ ...plan.scenes[0], beats: [{ narration: '解释。', sticker: '', elements: [] }] }] }; record.review = '未发现明显问题'
  let revised = 0
  const deps = { settings: async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' }), createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard: async () => { revised++; throw Error('修订失败') } }
  const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, deps)
  assert.equal(revised, 1); assert.ok(result.warnings.some(x => x.includes('没有画面元素')))
 } finally { await rm(root, { recursive: true, force: true }) }
})

test('审阅修订不能引入开场空白，已存在的空白可用图形修复', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-opening-visual-'))
 try {
  const scene = plan.scenes[0]
  const beat = { ...scene.beats[0], narration: '先听开场。后面才揭晓。' }
  const withOpening = { ...plan, scenes: [{ ...scene, beats: [beat] }] }
  const delayed = { ...plan, scenes: [{ ...scene, beats: [{ ...beat, sticker: '反转画面', stickerCue: 1, elements: [] }] }] }
  const fixed = { ...plan, scenes: [{ ...scene, beats: [{ ...delayed.scenes[0].beats[0], elements: [{ type: 'box', text: '开场' }] }] }] }
  const cases = [[withOpening, delayed, withOpening, 'failed'], [delayed, fixed, fixed, 'success']]
  for (const [original, revision, expected, status] of cases) {
   const record = api.newGenerationRecord('主题', voice)
   Object.assign(record, { analysis: '分析', narration: beat.narration, storyboard: original, review: '调整构图' })
   const settings = async () => ({ draftsDirectory: root, apiKey: 'key', model: 'model', apiUrl: 'https://example.com' })
   const storyboard = async () => ({ plan: revision, warnings: [], model: 'model', inputTokens: null, outputTokens: null, totalTokens: null })
   const result = await api.runStoryboardWorkflow(root, record, () => {}, () => false, { settings, createModel: () => ({ invoke: async () => { throw Error('unexpected') } }), storyboard })
   assert.deepEqual(result.plan, expected)
   assert.equal((await api.loadGenerationRecord(root, record.id)).calls.at(-1).status, status)
   assert.equal(result.warnings.some(value => value.includes('已保留原分镜')), status === 'failed')
  }
 } finally { await rm(root, { recursive: true, force: true }) }
})
