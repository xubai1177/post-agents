import { visibleArticles } from '../src/renderer/src/features/visible-articles'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlatform, createTopic, listDrafts, readDraft, saveDraft } from '../src/main/features/drafts/draft-store'
import { generateDrafts } from '../src/main/features/content/generation'

async function withRoot(fn: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'post-agents-test-'))
  try { await fn(root) } finally { await rm(root, { recursive: true, force: true }) }
}
test('本地草稿按主题和平台读取，保存后重新读取', () => withRoot(async (root) => {
  const id = await createTopic(root, '测试主题')
  await createPlatform(root, id, '小红书', '# 原文\n')
  assert.deepEqual(await listDrafts(root), [{ id, title: id, platforms: ['小红书'] }])
  const initial = await readDraft(root, id, '小红书')
  await saveDraft(root, id, '小红书', '# 修改\n', initial.version)
  assert.equal((await readDraft(root, id, '小红书')).content, '# 修改\n')
  await assert.rejects(createTopic(root, '测试主题'), /同名/)
}))
test('外部改动冲突不会覆盖，路径越界被拒绝', () => withRoot(async (root) => {
  const id = await createTopic(root, '主题')
  await createPlatform(root, id, '公众号', '原文')
  const original = await readDraft(root, id, '公众号')
  const file = join(root, id, '公众号', '发布文案.md')
  await writeFile(file, '外部更新')
  await assert.rejects(saveDraft(root, id, '公众号', '本地更新', original.version), /外部修改/)
  assert.equal(await readFile(file, 'utf8'), '外部更新')
  await assert.rejects(readDraft(root, '../other', '公众号'))
}))
test('多平台部分失败时保留成功的文案；全部失败可重新生成', () => withRoot(async (root) => {
  const request = { title: '生成主题', audience: '', platforms: ['小红书', '公众号'] as const }
  const result = await generateDrafts(root, { ...request, platforms: [...request.platforms] }, async (platform) => {
    if (platform === '公众号') throw new Error('service failed')
    return '# 小红书结果'
  })
  assert.deepEqual(result.draft?.platforms, ['小红书'])
  assert.equal(result.failures[0].platform, '公众号')
  assert.equal((await readDraft(root, '生成主题', '小红书')).content, '# 小红书结果\n')
  const failed = await generateDrafts(root, { title: '失败主题', audience: '', platforms: ['公众号'] }, async () => { throw new Error('failed') })
  assert.equal(failed.draft, null)
  await mkdir(join(root, '失败主题'))
}))
test('并发保存旧版本时只接受一次，避免互相覆盖', () => withRoot(async (root) => {
  const id = await createTopic(root, '并发')
  await createPlatform(root, id, '小红书', '初始')
  const version = (await readDraft(root, id, '小红书')).version
  const results = await Promise.allSettled([
    saveDraft(root, id, '小红书', '第一次', version),
    saveDraft(root, id, '小红书', '第二次', version)
  ])
  assert.equal(results[0].status, 'fulfilled')
  assert.equal(results[1].status, 'rejected')
  assert.equal((await readDraft(root, id, '小红书')).content, '第一次')
}))

test('配图按平台隔离、按编号保存且不覆盖已有文件', () => withRoot(async (root) => {
  const { saveImage, listImages } = await import('../src/main/features/images/image-store')
  const id = await createTopic(root, '图片主题')
  await createPlatform(root, id, '小红书', '# 标题')
  await createPlatform(root, id, '公众号', '# 标题')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  const first = await saveImage(root, id, '小红书', 0, png)
  const second = await saveImage(root, id, '小红书', 1, png)
  assert.equal(first.name, '01-封面.png'); assert.equal(second.name, '02-配图1.png')
  assert.deepEqual((await listImages(root, id, '小红书')).map((item) => item.name), [first.name, second.name])
  assert.deepEqual(await listImages(root, id, '公众号'), [])
  await assert.rejects(saveImage(root, id, '公众号', 0, Buffer.from('not an image')))
  const third = await saveImage(root, id, '小红书', 0, png)
  assert.equal(third.name, '03-封面.png')
  assert.deepEqual(await readFile(join(root, id, '小红书', '图片', first.name)), png)
}))
test('删除配图只移动当前平台指定的文件，并拒绝路径越界', () => withRoot(async root => {
  const { saveImage, listImages, removeImage } = await import('../src/main/features/images/image-store')
  const { rename } = await import('node:fs/promises')
  const id = await createTopic(root, '删除配图')
  await createPlatform(root, id, '小红书', '正文')
  await createPlatform(root, id, '公众号', '正文')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  const image = await saveImage(root, id, '小红书', 0, png)
  const other = await saveImage(root, id, '公众号', 0, png)
  const trash = join(root, '回收图片.png')
  await assert.rejects(removeImage(root, id, '小红书', '../其他.png', async () => { throw new Error('不应调用') }), /名称无效/)
  await removeImage(root, id, '小红书', image.name, path => rename(path, trash))
  assert.deepEqual(await listImages(root, id, '小红书'), [])
  assert.equal((await listImages(root, id, '公众号'))[0].name, other.name)
  assert.deepEqual(await readFile(trash), png)
  await assert.rejects(removeImage(root, id, '小红书', image.name, async () => {}), /找不到/)
}))
test('单张和批量下载保留原图，只导出当前平台并保护同名文件', () => withRoot(async root => {
  const { saveImage, downloadImage, downloadImageToDirectory, downloadImages } = await import('../src/main/features/images/image-store')
  const id = await createTopic(root, '下载主题')
  await createPlatform(root, id, '小红书', '正文')
  await createPlatform(root, id, '公众号', '正文')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  const cover = await saveImage(root, id, '小红书', 0, png)
  const illustration = await saveImage(root, id, '小红书', 1, png)
  await saveImage(root, id, '公众号', 2, png)
  const dest = join(root, '下载')
  await mkdir(dest)
  const single = join(dest, cover.name)
  await assert.rejects(downloadImage(root, id, '小红书', '../封面.png', single), /名称无效/)
  await assert.rejects(downloadImage(root, id, '公众号', illustration.name, single), /找不到/)
  assert.deepEqual(await downloadImage(root, id, '小红书', cover.name, single), { saved: 1, failed: 0 })
  assert.deepEqual(await readFile(single), png)
  await assert.rejects(downloadImage(root, id, '小红书', cover.name, single), { code: 'EEXIST' })
  assert.deepEqual(await downloadImageToDirectory(root, id, '小红书', cover.name, dest), { saved: 1, failed: 0 })
  assert.deepEqual(await readFile(join(dest, '01-封面（2）.png')), png)
  assert.deepEqual(await readFile(single), png)

  const batch = join(dest, '下载主题-小红书配图')
  assert.deepEqual(await downloadImages(root, id, '小红书', dest), { saved: 2, failed: 0 })
  assert.deepEqual((await readdir(batch)).sort(), [cover.name, illustration.name])
  await writeFile(join(root, id, '小红书', '图片', illustration.name), '损坏的图片')
  assert.deepEqual(await downloadImages(root, id, '小红书', dest), { saved: 1, failed: 1 })
  assert.deepEqual(await readdir(`${batch}（2）`), [cover.name])
  assert.deepEqual(await readFile(join(batch, illustration.name)), png)
}))
test('图片生成部分失败保留成功文件，文案变化后停止后续生成', () => withRoot(async (root) => {
  const { generateImages } = await import('../src/main/features/images/image-generation')
  const id = await createTopic(root, '配图')
  await createPlatform(root, id, '抖音图文', '# 初稿')
  const version = (await readDraft(root, id, '抖音图文')).version
  const request = { id, platform: '抖音图文' as const, version, count: 3 }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  const partial = await generateImages(root, request, ['one', 'two', 'three'], async (prompt) => { if (prompt === 'two') throw new Error('service failure'); return png })
  assert.equal(partial.images.length, 2); assert.deepEqual(partial.failures.map((f) => f.index), [2])
  let calls = 0
  const changed = await generateImages(root, request, ['one', 'two', 'three'], async () => { calls++; await writeFile(join(root, id, '抖音图文', '发布文案.md'), '# 外部改动'); return png })
  assert.equal(calls, 1); assert.equal(changed.images.length, 0); assert.equal(changed.failures.length, 3)
}))
test('图片接口支持返回 base64，并拒绝无效的响应', async () => {
  const { requestImage } = await import('../src/main/infrastructure/image-provider')
  const original = globalThis.fetch
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  try {
    globalThis.fetch = async (url, options) => { assert.equal(String(url), 'http://127.0.0.1:1234/v1/images/generations'); assert.equal(options?.method, 'POST'); return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] })) }
    assert.deepEqual(await requestImage({ apiUrl: 'http://127.0.0.1:1234/v1', model: 'image', apiKey: 'fake' }, '封面'), png)
    globalThis.fetch = async (_url, options) => { assert.equal(JSON.parse(String(options?.body)).size, '1504x640'); return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] })) }
    assert.deepEqual(await requestImage({ apiUrl: 'http://127.0.0.1:1234/v1', model: 'image', apiKey: 'fake' }, '封面', '1504x640'), png)
    globalThis.fetch = async () => new Response('{}', { status: 400 })
    await assert.rejects(requestImage({ apiUrl: 'http://127.0.0.1:1234/v1', model: 'image', apiKey: 'fake' }, '封面', '1504x640'), /带尺寸的请求/ )
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: '!bad!' }] }))
    await assert.rejects(requestImage({ apiUrl: 'http://127.0.0.1:1234/v1', model: 'image', apiKey: 'fake' }, '封面'))
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ url: 'https://127.0.0.1/image.png' }] }))
    await assert.rejects(requestImage({ apiUrl: 'http://127.0.0.1:1234/v1', model: 'image', apiKey: 'fake' }, '封面'), /图片地址无效/)
  } finally { globalThis.fetch = original }
})

test('检索来源解析去重、保存并可再次读取，来源不进入发布文案', () => withRoot(async (root) => {
  const { saveResearch, readResearch } = await import('../src/main/features/research/research')
  const id = await createTopic(root, '核查')
  await createPlatform(root, id, '小红书', '# 发布内容')
  const results = [{ title: '人社指南', url: 'https://example.gov.cn/guide', retrievedAt: '2026-11-18T00:00:00.000Z', fetched: false }]
  await saveResearch(root, id, { version: 1, status: 'sources_found', checkedAt: '2026-11-18T00:00:00.000Z', sources: results.map(({ title, url, retrievedAt, fetched }) => ({ title, url, retrievedAt, fetched })), pending: ['核对办理入口'], warnings: [] })
  const record = await readResearch(root, id)
  assert.equal(record?.sources[0].title, '人社指南'); assert.deepEqual(record?.pending, ['核对办理入口'])
  assert.equal((await readDraft(root, id, '小红书')).content, '# 发布内容')
  await assert.rejects(saveResearch(root, id, record!))
  await assert.rejects(readResearch(root, '../other'))
}))
test('无逐条来源的联网摘要会再次检索复核周期，失败时保留原摘要并标注', async () => {
  const { researchTopic } = await import('../src/main/features/research/research')
  const config = { apiUrl: 'https://example.com', model: 'test', apiKey: 'key' }
  const source = { title: '原公告', url: 'https://example.com/a', retrievedAt: '2026-11-20', fetched: false, origin: 'model_search_unlinked' as const, text: '', searchSummary: '原摘要' }
  const audit = { ...source, url: 'https://example.com/b', searchSummary: '复核：年度不符' }
  let calls = 0
  const search = async (_config: typeof config, topic: string) => { if (++calls === 1) return [source]; assert.match(topic, /区分本期与往期/); assert.match(topic, /原摘要/); return [audit] }
  const result = await researchTopic(config, '采暖', undefined, search)
  assert.equal(calls, 2); assert.equal(result.length, 2)
  assert.match(result[0].searchSummary ?? '', /复核：年度不符/); assert.match(result[0].searchSummary ?? '', /原摘要/)
  calls = 0
  const fallback = await researchTopic(config, '采暖', undefined, async () => { if (++calls === 1) return [source]; throw new Error('offline') })
  assert.match(fallback[0].searchSummary ?? '', /复核未完成/)
})

test('文章生成兼容 JSON 外层格式，仍拒绝无效和多余内容', async () => {
  const { writeContent } = await import('../src/main/features/content/content-pipeline')
  const value = { title: '标题', content: '正文含 } 字符' }
  const json = JSON.stringify(value)
  const write = (raw: string) => writeContent(async () => raw, '小红书', '主题', { title: '标题规则', body: '正文规则' }, [])
  for (const raw of [json, json + '}', '生成结果：' + json, '```json\n' + json + '\n```']) {
    assert.deepEqual(await write(raw), value)
  }
  for (const raw of [json + '}}', json + '说明', '{"content":"只有正文"}', '{"title":"标题","content":""}']) {
    await assert.rejects(write(raw))
  }
})

test('内容流程在检索失败时停止，返回可识别的错误', () => withRoot(async (root) => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const { ResearchUnavailableError } = await import('../src/main/errors')
  const config = { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'test' }
  const phases: string[] = []
  await assert.rejects(generateContent({ title: '联网失败', audience: '', platforms: ['小红书'], research: 'online' }, config, (phase) => phases.push(phase), {
    research: async () => { throw new Error('offline') },
    saveResearch: async () => { throw new Error('unexpected save') },
    createModel: () => { throw new Error('unexpected model') }
  }), ResearchUnavailableError)
  assert.deepEqual(phases, ['research'])
  assert.deepEqual(await listDrafts(root), [])
}))

test('内容流程保留成功的平台，并在来源记录保存失败时返回警告', () => withRoot(async (root) => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const config = { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'test' }
  const phases: string[] = []
  const result = await generateContent({ title: '流程测试', audience: '', platforms: ['小红书', '公众号'], research: 'skip' }, config, (phase) => phases.push(phase), {
    research: async () => { throw new Error('unexpected research') },
    saveResearch: async () => { throw new Error('disk error') },
    createModel: () => async (_system, user) => {
      if (user.includes('平台：小红书')) return JSON.stringify({ title: '小红书标题', content: '结果' })
      throw new Error('failed')
    }
  })
  assert.deepEqual(result.draft?.platforms, ['小红书'])
  assert.equal(result.failures[0].platform, '公众号')
  assert.ok(result.warnings?.some((warning) => warning.includes('生成记录保存失败')))
  assert.equal((await readDraft(root, '流程测试', '小红书')).content, '结果\n')
  assert.deepEqual(phases, ['write', 'save'])
}))

test('生成记录只保存实际使用的平台规则和生成结果', () => withRoot(async root => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const { readPlatformResearch, savePlatformResearch } = await import('../src/main/features/research/research')
  const oldRequest = { title: '记录测试', audience: '', instruction: '旧版写作要求', platforms: ['小红书' as const], research: 'skip' as const }
  await generateContent(oldRequest, { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'secret', platformPrompts: { 小红书: '自然口吻' }, titlePrompts: { 小红书: '标题写实' } }, () => {}, {
    research: async () => { throw new Error('不应联网') },
    saveResearch: savePlatformResearch,
    createModel: () => async (system, user) => {
      assert.equal(system, '标题规则：\n标题写实\n\n正文规则：\n自然口吻')
      assert.doesNotMatch(user, /旧版写作要求|无联网资料/)
      return JSON.stringify({ title: '标题', content: '正文' })
    }
  })
  const record = await readPlatformResearch(root, '记录测试', '小红书')
  assert.deepEqual(record?.trace, { platformPrompt: '自然口吻', titlePrompt: '标题写实', initialTitle: '标题', finalContent: '正文\n' })
  assert.doesNotMatch(JSON.stringify(record), /secret/)
}))

test('配图生成运行期间拒绝同一平台的重复请求，结束后允许重试', async () => {
  const { generateImageSet } = await import('../src/main/features/images/image-service')
  const config = { draftsDirectory: '/workspace', apiUrl: 'https://example.com', model: 'test', apiKey: 'test' }
  const request = { id: '主题', platform: '小红书' as const, version: 'version', count: 2 }
  let release: (() => void) | undefined
  let started: (() => void) | undefined
  const ready = new Promise<void>((resolve) => { started = resolve })
  const pending = new Promise<void>((resolve) => { release = resolve })
  const deps = {
    getImageSettings: async () => config,
    getRuntimeSettings: async () => config,
    readDraft: async () => ({ content: '文案', version: 'version' }),
    createTextModel: () => async () => JSON.stringify(['封面', '内页']),
    generateImages: async () => { started?.(); await pending; return { images: [], failures: [] } },
    requestImage: async () => Buffer.alloc(0)
  }
  const first = generateImageSet(request, deps)
  await ready
  await assert.rejects(generateImageSet(request, deps), /正在为此平台生成图片/)
  release?.()
  await first
  await assert.doesNotReject(generateImageSet(request, deps))
})

test('选题流程报告真实来源，过滤无效来源和重复候选并保留输入', async () => {
  const { generateTopics } = await import('../src/main/features/topics/topic-service')
  const source = { title: '来源', url: 'https://example.com/a', retrievedAt: '2026-11-18', fetched: false, text: '资料摘要' }
  const phases: string[] = []
  const request = { direction: '社保', audience: '离职者', platforms: ['公众号', '小红书'] as ('公众号' | '小红书')[] }
  const result = await generateTopics(request, false, 'run1', (event) => phases.push(event.phase), {
    research: async (_query, progress) => { progress?.('read', [source]); return [source] },
    call: async (_system, input) => {
      assert.match(input, /资料摘要/)
      return JSON.stringify([
        { title: '如何查询', angle: '查询方法', reason: '方便读者', platforms: ['小红书', '无效'], sourceIndexes: [1, 2, 1], pending: ['核查入口'] },
        { title: '如何查询！', angle: '重复', reason: '重复' },
        { title: '无角度', angle: '', reason: '无效' }
      ])
    }
  })
  assert.equal(result.status, 'completed')
  if (result.status !== 'completed') return
  assert.deepEqual(phases, ['search', 'read', 'generate', 'organize'])
  assert.deepEqual(result.batch.request.platforms, ['公众号', '小红书'])
  assert.deepEqual(result.batch.candidates[0].platforms, ['小红书'])
  assert.deepEqual(result.batch.candidates[0].sourceIndexes, [1])
  assert.equal(result.batch.candidates.length, 1)
  assert.ok(result.warning)
})

test('选题搜索失败可选择跳过并生成，空结果不视为成功', async () => {
  const { generateTopics } = await import('../src/main/features/topics/topic-service')
  const request = { direction: '社保', audience: '', platforms: ['小红书' as const] }
  let calls = 0
  const deps = { research: async () => { throw new Error('offline') }, call: async () => { calls++; return JSON.stringify([{ title: '主题', angle: '角度', reason: '理由', sourceIndexes: [1] }]) } }
  const failed = await generateTopics(request, false, 'r1', () => {}, deps)
  assert.equal(failed.status, 'research_failed'); assert.equal(calls, 0)
  const skipped = await generateTopics(request, true, 'r1', () => {}, deps)
  assert.equal(skipped.status, 'completed')
  if (skipped.status === 'completed') { assert.equal(skipped.batch.skipped, true); assert.deepEqual(skipped.batch.candidates[0].sourceIndexes, []) }
  await assert.rejects(generateTopics(request, true, 'r2', () => {}, { ...deps, call: async () => '[]' }))
})

test('工作区迁移未分类文章并保存默认目录与选题批次文件夹', () => withRoot(async root => {
  const { ensureWorkspaceIndex, changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const article = await createTopic(root, '原有文章'); await createPlatform(root, article, '小红书', '正文')
  let index = await ensureWorkspaceIndex(root)
  const fallback = index.defaultFolderId!
  assert.equal(index.assignments[article], fallback); assert.equal(index.generationFolderId, fallback)
  index = await changeWorkspaceIndex(root, { type: 'create', name: '选题集', parentId: fallback })
  index = await changeWorkspaceIndex(root, { type: 'setGenerationFolder', id: fallback })
  index = await changeWorkspaceIndex(root, { type: 'ensureTopicFolder', batchId: 'batch-1', parentId: fallback, name: '选题集' })
  const folder = index.topicFolders?.['batch-1']; assert.ok(folder)
  assert.equal(index.folders.find(f => f.id === folder)?.name, '选题集（2）')
  const again = await changeWorkspaceIndex(root, { type: 'ensureTopicFolder', batchId: 'batch-1', parentId: fallback, name: '选题集' })
  assert.equal(again.topicFolders?.['batch-1'], folder)
  assert.equal((await readWorkspaceIndex(root)).generationFolderId, fallback)
  assert.equal((await readDraft(root, article, '小红书')).content, '正文')
}))

test('包含文章的目录不能通过旧操作删除', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const id = await createTopic(root, '分类草稿')
  await createPlatform(root, id, '小红书', '正文')
  let index = await changeWorkspaceIndex(root, { type: 'create', name: '文章', parentId: null })
  const parent = index.folders[0].id
  index = await changeWorkspaceIndex(root, { type: 'create', name: '子目录', parentId: parent })
  const child = index.folders[1].id
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: id, folderId: child })
  await assert.rejects(changeWorkspaceIndex(root, { type: 'create', name: '文章', parentId: null }), /同级/)
  await changeWorkspaceIndex(root, { type: 'rename', id: child, name: '新名称' })
  await assert.rejects(changeWorkspaceIndex(root, { type: 'delete', id: parent }), /包含文章/)
  assert.equal((await readDraft(root, id, '小红书')).content, '正文')
  assert.equal((await readWorkspaceIndex(root)).assignments[id], child)
}))

test('批量永久删除计算所有后代、去重，并拒绝过期范围和生成中文章', () => withRoot(async root => {
  const { changeWorkspaceIndex, readWorkspaceIndex, previewDeleteNodes, deleteWorkspaceNodes } = await import('../src/main/features/workspace/workspace-index')
  const first = await createTopic(root, '目录文章一'), second = await createTopic(root, '目录文章二')
  await createPlatform(root, first, '小红书', '正文一'); await createPlatform(root, second, '公众号', '正文二')
  let index = await changeWorkspaceIndex(root, { type: 'create', name: '父目录', parentId: null })
  const parent = index.folders[0].id
  index = await changeWorkspaceIndex(root, { type: 'create', name: '子目录', parentId: parent })
  const child = index.folders[1].id
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: first, folderId: parent })
  const oldPlan = await previewDeleteNodes(root, [`folder:${parent}`, `folder:${child}`, `article:${first}`])
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: second, folderId: child })
  await assert.rejects(deleteWorkspaceNodes(root, oldPlan, () => false), /范围已变化/)
  const plan = await previewDeleteNodes(root, [`folder:${parent}`, `folder:${child}`, `article:${first}`])
  assert.equal(plan.folderIds.length, 2); assert.deepEqual(new Set(plan.articleIds), new Set([first, second]))
  await assert.rejects(deleteWorkspaceNodes(root, plan, id => id === second), /正在生成/)
  assert.equal((await readDraft(root, first, '小红书')).content, '正文一')
  const result = await deleteWorkspaceNodes(root, plan, () => false)
  assert.equal(result.errors.length, 0); assert.equal(result.deletedFolderIds.length, 2)
  assert.deepEqual(new Set(result.deletedArticleIds), new Set([first, second]))
  assert.equal((await listDrafts(root)).length, 0); assert.deepEqual((await readWorkspaceIndex(root)).folders, [])
}))

test('批量删除期间文章开始生成时保留失败项和文件夹', () => withRoot(async root => {
  const { changeWorkspaceIndex, previewDeleteNodes, deleteWorkspaceNodes } = await import('../src/main/features/workspace/workspace-index')
  const first = await createTopic(root, '先删除'), second = await createTopic(root, '保留文章')
  await createPlatform(root, first, '小红书', '正文'); await createPlatform(root, second, '小红书', '正文')
  const index = await changeWorkspaceIndex(root, { type: 'create', name: '文件夹', parentId: null }), folder = index.folders[0].id
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: first, folderId: folder }); await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: second, folderId: folder })
  const plan = await previewDeleteNodes(root, [`folder:${folder}`]); let checks = 0
  const result = await deleteWorkspaceNodes(root, plan, id => { checks++; return checks > plan.articleIds.length && id === second })
  assert.deepEqual(result.deletedArticleIds, [first]); assert.equal(result.deletedFolderIds.length, 0)
  assert.ok(result.errors.some(error => error.includes('相关文件夹已保留')))
  assert.equal((await readDraft(root, second, '小红书')).content, '正文')
  assert.ok(result.index.folders.some(item => item.id === folder))
}))

test('批量移动保持文件夹层级并拒绝循环和同名冲突', () => withRoot(async root => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const article = await createTopic(root, '批量文章')
  await createPlatform(root, article, '小红书', '正文')
  let index = await changeWorkspaceIndex(root, { type: 'create', name: '来源', parentId: null })
  const source = index.folders[0].id
  index = await changeWorkspaceIndex(root, { type: 'create', name: '子目录', parentId: source })
  const child = index.folders[1].id
  index = await changeWorkspaceIndex(root, { type: 'create', name: '目标', parentId: null })
  const target = index.folders[2].id
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: article, folderId: child })
  await assert.rejects(changeWorkspaceIndex(root, { type: 'moveNodes', nodes: [`folder:${source}`], folderId: child }), /自身或其子文件夹/)
  index = await changeWorkspaceIndex(root, { type: 'moveNodes', nodes: [`folder:${source}`, `folder:${child}`, `article:${article}`], folderId: target })
  assert.equal(index.folders.find(f => f.id === source)?.parentId, target)
  assert.equal(index.folders.find(f => f.id === child)?.parentId, source)
  assert.equal(index.assignments[article], child)
  await changeWorkspaceIndex(root, { type: 'create', name: '来源', parentId: null })
  const before = await readWorkspaceIndex(root)
  await assert.rejects(changeWorkspaceIndex(root, { type: 'moveNodes', nodes: [`folder:${source}`, `article:${article}`], folderId: null }), /同名/)
  assert.deepEqual(await readWorkspaceIndex(root), before)
}))

test('同级文件夹与文章可混排，顺序持久保存，跨级排序被拒绝', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex, deleteWorkspaceArticle } = await import('../src/main/features/workspace/workspace-index')
  const { workspaceChildren } = await import('../src/shared/workspace')
  const draftId = await createTopic(root, '第一篇文章')
  await createPlatform(root, draftId, '小红书', '正文')
  const drafts = await listDrafts(root)
  const first = (await changeWorkspaceIndex(root, { type: 'create', name: '甲', parentId: null })).folders[0].id
  const second = (await changeWorkspaceIndex(root, { type: 'create', name: '乙', parentId: null })).folders[1].id
  const child = (await changeWorkspaceIndex(root, { type: 'create', name: '子目录', parentId: first })).folders[2].id
  const ids = (index: Awaited<ReturnType<typeof readWorkspaceIndex>>, parent: string | null = null) =>
    workspaceChildren(index, drafts, parent).map(node => node.id)
  const article = `article:${draftId}` as const
  assert.deepEqual(ids(await readWorkspaceIndex(root)), [`folder:${first}`, `folder:${second}`, article])
  await changeWorkspaceIndex(root, { type: 'reorder', parentId: null, node: article, target: `folder:${first}`, position: 'before' })
  await changeWorkspaceIndex(root, { type: 'reorder', parentId: null, node: `folder:${second}`, target: article, position: 'before' })
  await assert.rejects(changeWorkspaceIndex(root, { type: 'reorder', parentId: null, node: `folder:${child}`, target: article, position: 'after' }), /同级/)
  await changeWorkspaceIndex(root, { type: 'rename', id: second, name: '改名后的乙' })
  let index = await readWorkspaceIndex(root)
  assert.deepEqual(ids(index), [`folder:${second}`, article, `folder:${first}`])
  assert.deepEqual(ids(index, first), [`folder:${child}`])
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId, folderId: first })
  index = await changeWorkspaceIndex(root, { type: 'reorder', parentId: first, node: article, target: `folder:${child}`, position: 'before' })
  assert.deepEqual(ids(index, first), [article, `folder:${child}`])
  assert.deepEqual(ids(index), [`folder:${second}`, `folder:${first}`])
  await deleteWorkspaceArticle(root, draftId)
  index = await changeWorkspaceIndex(root, { type: 'delete', id: first })
  assert.deepEqual(index.order, [`folder:${second}`])
}))

test('加密备份完整恢复文件，错误密码与篡改不能读取', () => withRoot(async (root) => {
  const { createBackup, decodeBackup, restoreBackup } = await import('../src/main/features/workspace/backup')
  const source = join(root, 'source'), destination = join(root, 'destination')
  await mkdir(join(source, '主题', '图片'), { recursive: true }); await mkdir(destination)
  await writeFile(join(source, '主题', '发布文案.md'), '内容')
  await writeFile(join(source, '主题', '图片', '图.png'), Buffer.from([0, 1, 255]))
  const settings = { apiUrl: 'https://example.com', model: 'model', apiKey: 'secret', imageService: 'shared' as const, imageApiUrl: '', imageModel: '', imageApiKey: '' }
  const bytes = await createBackup(source, settings, 'test-password')
  assert.equal(bytes.includes(Buffer.from('secret')), false)
  await assert.rejects(decodeBackup(bytes, 'wrong-password'), /密码错误/)
  const changed = Buffer.from(bytes); changed[changed.length - 1] ^= 1
  await assert.rejects(decodeBackup(changed, 'test-password'), /密码错误/)
  const snapshot = await decodeBackup(bytes, 'test-password'); assert.equal(snapshot.settings.apiKey, 'secret')
  await restoreBackup(snapshot, destination)
  assert.equal(await readFile(join(destination, '主题', '发布文案.md'), 'utf8'), '内容')
  assert.deepEqual(await readFile(join(destination, '主题', '图片', '图.png')), Buffer.from([0, 1, 255]))
}))

test('工作空间目录彼此隔离，旧草稿默认未分类', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const one = join(root, 'one'), two = join(root, 'two'); await mkdir(one); await mkdir(two)
  const draft = await createTopic(one, '已有草稿'); await createPlatform(one, draft, '小红书', '正文')
  const before = await readWorkspaceIndex(one); assert.equal(before.assignments[draft], undefined)
  await changeWorkspaceIndex(one, { type: 'create', name: '分类', parentId: null })
  assert.equal((await readWorkspaceIndex(one)).folders.length, 1)
  assert.equal((await readWorkspaceIndex(two)).folders.length, 0)
}))

test('备份拒绝符号链接，防止读取工作空间外文件', () => withRoot(async (root) => {
  const { symlink } = await import('node:fs/promises')
  const { createBackup } = await import('../src/main/features/workspace/backup')
  const source = join(root, 'source'); await mkdir(source); await symlink(root, join(source, 'link'))
  const settings = { apiUrl: '', model: '', apiKey: '', imageService: 'shared' as const, imageApiUrl: '', imageModel: '', imageApiKey: '' }
  await assert.rejects(createBackup(source, settings, 'test-password'), /符号链接/)
}))

test('空白文章按所选平台创建并保留同名保护', () => withRoot(async (root) => {
  const { safeTitle } = await import('../src/main/features/drafts/draft-store')
  const request = { title: '我的文章', audience: '', platforms: ['小红书', '公众号'] as ('小红书' | '公众号')[], research: 'skip' as const }
  const result = await generateDrafts(root, request, async () => `# ${safeTitle(request.title)}`)
  assert.deepEqual(result.draft?.platforms, ['小红书', '公众号'])
  assert.equal((await readDraft(root, '我的文章', '公众号')).content, '# 我的文章\n')
  await assert.rejects(generateDrafts(root, request, async () => '# 内容'), /同名/)
}))

test('新建文章可以归入选定目录，创建失败不会覆盖已有文章', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const folder = (await changeWorkspaceIndex(root, { type: 'create', name: '项目', parentId: null })).folders[0]
  const request = { title: '目录文章', audience: '', platforms: ['小红书'] as '小红书'[], research: 'skip' as const }
  const result = await generateDrafts(root, request, async () => '# 目录文章')
  assert.ok(result.draft)
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: result.draft.id, folderId: folder.id })
  assert.equal((await readWorkspaceIndex(root)).assignments[result.draft.id], folder.id)
  await assert.rejects(generateDrafts(root, request, async () => '# 重复'), /同名/)
  assert.equal((await readDraft(root, '目录文章', '小红书')).content, '# 目录文章\n')
}))

test('修改文章标题保留原有内容与目录，检查重名和外部标题变更', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex, assertAvailableArticleTitle } = await import('../src/main/features/workspace/workspace-index')
  const first = await createTopic(root, '原始文章'); await createPlatform(root, first, '小红书', '保留的内容')
  const second = await createTopic(root, '另一篇'); await createPlatform(root, second, '公众号', '第二篇内容')
  const folder = (await changeWorkspaceIndex(root, { type: 'create', name: '目录', parentId: null })).folders[0]
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: first, folderId: folder.id })
  const updated = await changeWorkspaceIndex(root, { type: 'renameArticle', draftId: first, title: '新的标题', expectedTitle: '原始文章' })
  assert.equal(updated.titles[first], '新的标题'); assert.equal(updated.assignments[first], folder.id)
  assert.equal((await readDraft(root, first, '小红书')).content, '保留的内容')
  assert.equal((await readWorkspaceIndex(root)).titles[first], '新的标题')
  await assert.rejects(changeWorkspaceIndex(root, { type: 'renameArticle', draftId: first, title: '别的标题', expectedTitle: '原始文章' }), /其他位置修改/)
  await assert.rejects(changeWorkspaceIndex(root, { type: 'renameArticle', draftId: first, title: '另一篇', expectedTitle: '新的标题' }), /同名/)
  await assert.rejects(assertAvailableArticleTitle(root, '新的标题'), /同名/)
  assert.equal((await readWorkspaceIndex(root)).titles[first], '新的标题')
}))

test('图片策划按文章决定四至六张正文图并贯彻所选风格', async () => {
  const { generateImageSet } = await import('../src/main/features/images/image-service')
  const config = { draftsDirectory: '/workspace', apiUrl: 'https://example.com', model: 'test', apiKey: 'test' }
  let modelPrompt = '', sentPrompt = '', planned = 0
  const deps = {
    getImageSettings: async () => config, getRuntimeSettings: async () => config,
    readDraft: async () => ({ content: '文章内容', version: 'version' }),
    createTextModel: () => async (system: string) => { modelPrompt = system; return JSON.stringify(['封面', '正文一', '正文二', '正文三', '正文四', '正文五']) },
    generateImages: async (_root: string, _request: unknown, prompts: string[], generate: (prompt: string, index: number) => Promise<Buffer>) => { planned = prompts.length; await generate(prompts[0], 0); return { images: [], failures: [] } },
    requestImage: async (_config: unknown, prompt: string) => { sentPrompt = prompt; return Buffer.alloc(0) }
  }
  await generateImageSet({ id: '风格测试', platform: '小红书', version: 'version', style: 'watercolor' }, deps)
  assert.equal(planned, 6); assert.match(modelPrompt, /4 至 6 张正文配图/); assert.match(modelPrompt, /水彩/); assert.match(sentPrompt, /水彩/)
  await generateImageSet({ id: '杂志风格测试', platform: '小红书', version: 'version', style: 'magazine' }, deps)
  assert.match(modelPrompt, /黑白杂志/); assert.match(sentPrompt, /黑白杂志/); assert.match(sentPrompt, /文字与提供的文案一致/); assert.doesNotMatch(sentPrompt, /仅作插画示意/)
  const tooFew = { ...deps, createTextModel: () => async () => JSON.stringify(['封面', '一', '二', '三']) }
  await assert.rejects(generateImageSet({ id: '数量测试', platform: '小红书', version: 'version', style: 'flat' }, tooFew), /配图方案生成失败/)
  const tooMany = { ...deps, createTextModel: () => async () => JSON.stringify(Array.from({ length: 8 }, (_, i) => `图片${i}`)) }
  await assert.rejects(generateImageSet({ id: '数量上限', platform: '小红书', version: 'version', style: 'flat' }, tooMany), /配图方案生成失败/)
})

test('各平台的自定义风格提示词用于对应平台配图', async () => {
  const { generateImageSet } = await import('../src/main/features/images/image-service')
  const { defaultPlatformImageStyles, isPlatformImageStyles } = await import('../src/shared/image-styles')
  const lists = defaultPlatformImageStyles()
  lists.小红书.push({ id: 'custom-one', name: '纸雕', prompt: '蓝色纸雕竖版封面' })
  lists.公众号.push({ id: 'custom-one', name: '木刻', prompt: '黑白木刻竖版封面' })
  assert.equal(isPlatformImageStyles(lists), true)
  assert.equal(isPlatformImageStyles({ ...lists, 小红书: [...lists.小红书, lists.小红书[0]] }), false)
  const config = { draftsDirectory: '/workspace', apiUrl: 'https://example.com', model: 'test', apiKey: 'test', platformImageStyles: lists }
  const prompts: string[] = []
  const deps = {
    getImageSettings: async () => config, getRuntimeSettings: async () => config,
    readDraft: async () => ({ content: '文章内容', version: 'version' }),
    createTextModel: () => async (system: string) => { prompts.push(system); return JSON.stringify(['封面', '一', '二', '三', '四']) },
    generateImages: async (_root: string, _request: unknown, plans: string[], generate: (prompt: string, index: number) => Promise<Buffer>) => { await generate(plans[0], 0); return { images: [], failures: [] } },
    requestImage: async (_config: unknown, prompt: string) => { prompts.push(prompt); return Buffer.alloc(0) }
  }
  await generateImageSet({ id: '测试', platform: '小红书', version: 'version', style: 'custom-one' }, deps)
  await generateImageSet({ id: '测试', platform: '公众号', version: 'version', style: 'custom-one' }, deps)
  assert.match(prompts[0], /蓝色纸雕竖版封面/); assert.match(prompts[1], /蓝色纸雕竖版封面/)
  assert.match(prompts[2], /黑白木刻竖版封面/); assert.match(prompts[3], /黑白木刻竖版封面/)
  assert.doesNotMatch(prompts[2], /不设固定画幅|横版/); assert.doesNotMatch(prompts[3], /仅作插画示意|横版/)
  await assert.rejects(generateImageSet({ id: '测试', platform: '抖音图文', version: 'version', style: 'custom-one' }, deps), /所选图片风格已不存在/)
})

test('平台默认图片提示词升级时保留用户编辑、自定义风格和预览', async () => {
  const { defaultPlatformImageStyles, upgradeLegacyPlatformImageStyles, isPlatformImageStyles } = await import('../src/shared/image-styles')
  const defaults = defaultPlatformImageStyles()
  assert.equal(isPlatformImageStyles(defaults), true)
  assert.notEqual(defaults.小红书[0].prompt, defaults.公众号[0].prompt)
  assert.notEqual(defaults.公众号[0].prompt, defaults.抖音图文[0].prompt)
  for (const styles of Object.values(defaults)) for (const style of styles) {
    assert.match(style.prompt, /封面/)
    assert.doesNotMatch(style.prompt, /固定画幅/)
    assert.match(style.prompt, /封面画幅比例：/)
  }
  const old = '清新扁平插画：温暖柔和色彩、清晰轮廓和简洁版式。'
  const prior = defaultPlatformImageStyles()
  prior.小红书[0] = { id: 'flat', name: '我的名称', prompt: old, preview: 'data:image/png;base64,AA==' }
  prior.公众号[0] = { id: 'flat', name: '清新扁平', prompt: '我自己编写的风格' }
  prior.抖音图文.push({ id: 'mine', name: '我的风格', prompt: '自定义要求' })
  const updated = upgradeLegacyPlatformImageStyles(prior)
  assert.equal(updated.小红书[0].prompt, defaults.小红书[0].prompt)
  assert.equal(updated.小红书[0].name, '我的名称')
  assert.equal(updated.小红书[0].preview, 'data:image/png;base64,AA==')
  assert.equal(updated.公众号[0].prompt, '我自己编写的风格')
  assert.deepEqual(updated.抖音图文.at(-1), prior.抖音图文.at(-1))
  assert.equal(prior.小红书[0].prompt, old)
  const v1 = defaultPlatformImageStyles()
  v1.公众号[0].prompt = v1.公众号[0].prompt.replace('封面画幅比例：2.35:1。', '')
  assert.equal(upgradeLegacyPlatformImageStyles(v1).公众号[0].prompt, defaults.公众号[0].prompt)
  assert.match(defaults.小红书[0].prompt, /封面画幅比例：3:4/); assert.match(defaults.抖音图文[0].prompt, /封面画幅比例：3:4/); assert.match(defaults.公众号[0].prompt, /封面画幅比例：2.35:1/)
})

test('测试图片使用编辑中的风格要求，不按平台强制画幅', async () => {
  const { buildStyleTestPrompt } = await import('../src/main/features/images/image-prompts')
  for (const platform of ['小红书', '公众号', '抖音图文']) {
    const prompt = buildStyleTestPrompt(platform, '水彩，竖版 3:4')
    assert.match(prompt, /水彩，竖版 3:4/)
    assert.doesNotMatch(prompt, /横版|不设固定画幅|仅作插画示意/)
  }
})

test('风格选择器收到预览更新后重新读取，忽略过期请求和已关闭页面', async () => {
  const { observeImageStyles, imageStylesChangedEvent } = await import('../src/renderer/src/features/image-style-events')
  const { defaultPlatformImageStyles } = await import('../src/shared/image-styles')
  type Styles = ReturnType<typeof defaultPlatformImageStyles>
  type Response = { ok: true; value: { platformImageStyles: Styles } }
  const target = new EventTarget(), pending: ((value: Response) => void)[] = [], seen: string[] = [], errors: string[] = []
  const initial = defaultPlatformImageStyles(), updated = defaultPlatformImageStyles()
  updated.公众号[0].preview = 'data:image/png;base64,AA=='
  const stop = observeImageStyles(target, '公众号', () => new Promise(resolve => pending.push(resolve)), styles => seen.push(styles[0].preview ?? '初始预览'), message => errors.push(message))
  await Promise.resolve()
  target.dispatchEvent(new Event(imageStylesChangedEvent)); await Promise.resolve()
  assert.equal(pending.length, 2)
  pending[1]({ ok: true, value: { platformImageStyles: updated } }); await Promise.resolve(); await Promise.resolve()
  pending[0]({ ok: true, value: { platformImageStyles: initial } }); await Promise.resolve(); await Promise.resolve()
  assert.deepEqual(seen, ['data:image/png;base64,AA==']); assert.deepEqual(errors, [''])
  target.dispatchEvent(new Event(imageStylesChangedEvent)); await Promise.resolve(); assert.equal(pending.length, 3)
  stop(); pending[2]({ ok: true, value: { platformImageStyles: initial } }); await Promise.resolve(); await Promise.resolve()
  target.dispatchEvent(new Event(imageStylesChangedEvent)); assert.equal(pending.length, 3)
  assert.deepEqual(seen, ['data:image/png;base64,AA=='])
})

test('保存风格预览只更新目标平台和目标风格，保留其他未提交设置', async () => {
  const { defaultPlatformImageStyles, imageStylePreview, replacePlatformStylePreview } = await import('../src/shared/image-styles')
  const saved = defaultPlatformImageStyles()
  const oldPrompt = saved.小红书[0].prompt, oldName = saved.小红书[0].name
  const image = 'data:image/png;base64,AA=='
  const next = replacePlatformStylePreview(saved, '小红书', { ...saved.小红书[0], name: '未保存的名称', prompt: '未保存的提示词', preview: image })
  assert.equal(imageStylePreview(next.小红书[0]), image)
  assert.equal(next.小红书[0].name, oldName); assert.equal(next.小红书[0].prompt, oldPrompt)
  assert.deepEqual(next.公众号, saved.公众号)
  assert.equal(saved.小红书[0].preview, undefined)
  const custom = replacePlatformStylePreview(next, '公众号', { id: 'my-style', name: '自定义', prompt: '自定义提示词', preview: image })
  assert.equal(imageStylePreview(custom.公众号.at(-1)!), image)
  assert.equal(custom.小红书[0].preview, image)
  assert.throws(() => replacePlatformStylePreview(saved, '小红书', { ...saved.小红书[0], preview: 'https://example.com/image.png' }), /预览无效/)
  assert.throws(() => replacePlatformStylePreview(saved, '公众号', { id: 'new', name: '', prompt: '', preview: image }), /预览无效/)
})

test('内置封面示例按提示词比例显示，自定义预览优先', async () => {
  const { defaultPlatformImageStyles, imageStylePreview } = await import('../src/shared/image-styles')
  const defaults = defaultPlatformImageStyles()
  assert.equal(imageStylePreview(defaults.公众号[0]), './image-style-previews/wechat/flat.webp')
  assert.equal(imageStylePreview(defaults.小红书[0]), './image-style-previews/flat.webp')
  assert.equal(imageStylePreview({ ...defaults.公众号[0], preview: 'data:image/png;base64,AA==' }), 'data:image/png;base64,AA==')
})

test('封面尺寸从明确配置的比例推导，只对已识别的图片模型生效', async () => {
  const { coverSizeForStyle } = await import('../src/main/features/images/cover-size')
  const local = { apiUrl: 'http://127.0.0.1:3425/v1', model: 'codex/gpt-image-2' }
  const direct = { apiUrl: 'https://api.openai.com/v1', model: 'gpt-image-2' }
  for (const config of [local, direct]) {
    for (const [ratio, expected] of [['3:4', 3 / 4], ['2.35:1', 2.35], ['16:9', 16 / 9]] as const) {
      const size = coverSizeForStyle(config, `示例风格。封面画幅比例：${ratio}。`)
      assert.ok(size)
      const [width, height] = size.split('x').map(Number)
      assert.equal(width % 16, 0); assert.equal(height % 16, 0)
      assert.ok(width * height >= 655360 && width * height <= 8294400)
      assert.ok(Math.abs(width / height - expected) < 0.00001)
    }
    assert.equal(coverSizeForStyle(config, '没有指定封面画幅比例'), undefined)
    assert.equal(coverSizeForStyle(config, '封面画幅比例：3:4。封面画幅比例：16:9。'), undefined)
    assert.equal(coverSizeForStyle(config, '封面画幅比例：0:4。'), undefined)
  }
  assert.equal(coverSizeForStyle({ ...local, model: 'other-model' }, '封面画幅比例：3:4。'), undefined)
  assert.equal(coverSizeForStyle({ ...direct, apiUrl: 'https://third-party.example/v1' }, '封面画幅比例：3:4。'), undefined)
})

test('正式配图只对封面传递选中风格的尺寸', async () => {
  const { generateImageSet } = await import('../src/main/features/images/image-service')
  const { defaultPlatformImageStyles } = await import('../src/shared/image-styles')
  const config = { draftsDirectory: '/workspace', apiUrl: 'http://127.0.0.1:3425/v1', model: 'codex/gpt-image-2', apiKey: 'test', platformImageStyles: defaultPlatformImageStyles() }
  const sizes: (string | undefined)[] = []
  const deps = {
    getImageSettings: async () => config, getRuntimeSettings: async () => config,
    readDraft: async () => ({ content: '文章内容', version: 'version' }),
    createTextModel: () => async () => JSON.stringify(['封面', '正文一', '正文二', '正文三', '正文四']),
    generateImages: async (_root: string, _request: unknown, plans: string[], generate: (prompt: string, index: number) => Promise<Buffer>) => { await generate(plans[0], 0); await generate(plans[1], 1); return { images: [], failures: [] } },
    requestImage: async (_config: unknown, _prompt: string, size?: string) => { sizes.push(size); return Buffer.alloc(0) }
  }
  await generateImageSet({ id: '测试', platform: '公众号', version: 'version', style: 'flat' }, deps)
  assert.deepEqual(sizes, ['1504x640', undefined])
})

test('图片风格在文章元数据中保存且兼容旧工作空间', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const id = await createTopic(root, '图片风格'); await createPlatform(root, id, '小红书', '内容')
  assert.deepEqual(Object.keys((await readWorkspaceIndex(root)).imageStyles), [])
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, style: 'handdrawn' })
  assert.equal((await readWorkspaceIndex(root)).imageStyles[id], 'handdrawn')
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, style: 'magazine' })
  assert.equal((await readWorkspaceIndex(root)).imageStyles[id], 'magazine')
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, platform: '小红书', style: 'custom-one' })
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, platform: '公众号', style: 'watercolor' })
  const restored = await readWorkspaceIndex(root)
  assert.equal(restored.imageStyles[id], 'magazine')
  assert.equal(restored.platformImageStylesByArticle?.[id]?.['小红书'], 'custom-one')
  assert.equal(restored.platformImageStylesByArticle?.[id]?.['公众号'], 'watercolor')
}))

test('文章优化只返回候选，外部版本变化时拒绝结果', async () => {
  const { optimizeContent } = await import('../src/main/features/content/optimize')
  const input = { id: '主题', platform: '公众号' as const, version: 'v1', content: '原文', instruction: '更简洁' }
  let calls = 0
  const result = await optimizeContent(input, { read: async () => ({ content: '原文', version: 'v1' }), call: async (_system, user) => { assert.match(user, /更简洁/); return '候选' } })
  assert.equal(result, '候选\n')
  await assert.rejects(optimizeContent(input, { read: async () => ({ content: '原文', version: ++calls === 1 ? 'v1' : 'v2' }), call: async () => '候选' }), /外部修改/)
})

test('优化要求留空时按平台规则整体优化，填写时以本次要求为重点', async () => {
  const { optimizeContent } = await import('../src/main/features/content/optimize')
  const calls: { system: string; user: string }[] = []
  const deps = { read: async () => ({ content: '原文', version: 'v1' }), platformPrompts: { 小红书: '使用自然口吻和表情', 公众号: '公众号写作规则' }, call: async (system: string, user: string) => { calls.push({ system, user }); return '候选' } }
  const input = { id: '文章', platform: '小红书' as const, version: 'v1', content: '原文', instruction: '' }
  await optimizeContent(input, deps)
  await optimizeContent({ ...input, instruction: '  不使用表情  ' }, deps)
  assert.match(calls[0].system, /根据平台规则优化原文/)
  assert.match(calls[0].user, /平台写作要求：使用自然口吻和表情/)
  assert.doesNotMatch(calls[0].user, /本次优化要求/)
  assert.doesNotMatch(calls[0].user, /公众号写作规则/)
  assert.match(calls[1].system, /根据本次优化要求修改原文/)
  assert.match(calls[1].system, /与平台规则冲突时，本次要求优先/)
  assert.match(calls[1].user, /本次优化要求：不使用表情/)
  assert.match(calls[1].user, /原文：\n原文/)
})

test('点击文章先保存两侧未保存内容，再读取目标各平台', async () => {
  const { prepareArticleOpen } = await import('../src/renderer/src/features/reopen-article')
  let docs: Record<string, { content: string; savedContent: string; version: string }> = { '当前:小红书': { content: '本地', savedContent: '旧', version: 'v1' }, '目标:公众号': { content: '目标编辑', savedContent: '旧目标', version: 'v2' } }
  const calls: string[] = []
  await prepareArticleOpen('当前', { id: '目标', title: '目标', platforms: ['公众号', '小红书'] }, {
    getDocuments: () => docs, updateDocuments: (f) => { docs = f(docs) },
    save: async (id, platform, content) => { calls.push(`save:${id}:${platform}`); return { ok: true, value: { content, version: 'new' } } },
    read: async (id, platform) => { calls.push(`read:${id}:${platform}`); return { ok: true, value: { content: `${platform}最新`, version: 'read' } } }
  })
  assert.deepEqual(calls.slice(0, 2), ['save:当前:小红书', 'save:目标:公众号'])
  assert.equal(docs['当前:小红书'].savedContent, '本地'); assert.equal(docs['目标:公众号'].content, '公众号最新'); assert.equal(docs['目标:小红书'].version, 'read')
})

test('点击文章保存失败或读取期间出现修改时，不替换目标内容', async () => {
  const { prepareArticleOpen } = await import('../src/renderer/src/features/reopen-article')
  let docs: Record<string, { content: string; savedContent: string; version: string }> = { '当前:小红书': { content: '未保存', savedContent: '旧', version: 'v1' }, '目标:公众号': { content: '目标原样', savedContent: '目标原样', version: 'v2' } }
  const target = { id: '目标', title: '目标', platforms: ['公众号' as const] }
  const update = (f: (value: typeof docs) => typeof docs) => { docs = f(docs) }
  await assert.rejects(prepareArticleOpen('当前', target, { getDocuments: () => docs, updateDocuments: update, save: async () => ({ ok: false, error: '版本冲突' }), read: async () => { throw new Error('不应读取') } }), /版本冲突/)
  assert.equal(docs['当前:小红书'].content, '未保存'); assert.equal(docs['目标:公众号'].content, '目标原样')
  docs['当前:小红书'].savedContent = '未保存'
  await assert.rejects(prepareArticleOpen('当前', target, { getDocuments: () => docs, updateDocuments: update, save: async () => { throw new Error('不应保存') }, read: async () => { docs['目标:公众号'].content = '读取期间编辑'; return { ok: true, value: { content: '磁盘内容', version: 'v3' } } } }), /新的修改/)
  assert.equal(docs['目标:公众号'].content, '读取期间编辑')
})

test('旧工作空间元数据可读取并新增图片风格', () => withRoot(async (root) => {
  const { changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const id = await createTopic(root, '旧文章'); await createPlatform(root, id, '小红书', '原文')
  await writeFile(join(root, '.post-agents-workspace.json'), JSON.stringify({ version: 1, folders: [], assignments: {}, titles: { [id]: '旧标题' } }))
  assert.equal((await readWorkspaceIndex(root)).titles[id], '旧标题')
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, style: 'minimal' })
  const index = await readWorkspaceIndex(root); assert.equal(index.titles[id], '旧标题'); assert.equal(index.imageStyles[id], 'minimal')
  await assert.rejects(readFile(join(root, '.post-agents-workspace.json'), 'utf8'), { code: 'ENOENT' })
}))

test('无效的旧工作空间索引不会被迁移为空数据，修复后可重试', () => withRoot(async root => {
  const { readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const path = join(root, '.post-agents-workspace.json')
  await writeFile(path, '{invalid')
  await assert.rejects(readWorkspaceIndex(root))
  await writeFile(path, JSON.stringify({ version: 1, folders: [], assignments: {}, titles: {} }))
  assert.deepEqual((await readWorkspaceIndex(root)).folders, [])
}))

test('各平台规则支持默认值、单独覆盖、恢复默认及长度校验', async () => {
  const { defaultPlatformPrompts, resolvePlatformPrompts, compactPlatformPrompts, isPlatformPrompts } = await import('../src/shared/platform-prompts')
  const prompts = resolvePlatformPrompts({ 小红书: '简洁清单', 公众号: '   ' })
  assert.equal(prompts.小红书, '简洁清单'); assert.equal(prompts.公众号, defaultPlatformPrompts.公众号)
  assert.deepEqual(compactPlatformPrompts({ 小红书: defaultPlatformPrompts.小红书, 公众号: ' 自定义规则 ' }), { 公众号: '自定义规则' })
  assert.equal(isPlatformPrompts({ 小红书: 'x'.repeat(4001) }), false)
  assert.equal(isPlatformPrompts({ 不存在: '规则' }), false)
  assert.equal(isPlatformPrompts({ 公众号: '正常规则' }), true)
})

test('加密备份保存平台自定义规则，旧备份仍可读取', () => withRoot(async (root) => {
  const { createBackup, decodeBackup } = await import('../src/main/features/workspace/backup')
  const base = { apiUrl: '', model: '', apiKey: '', imageService: 'shared' as const, imageApiUrl: '', imageModel: '', imageApiKey: '' }
  const { defaultPlatformImageStyles } = await import('../src/shared/image-styles')
  const imageStyles = defaultPlatformImageStyles(); imageStyles.公众号.push({ id: 'custom', name: '自定义', prompt: '黑白纸雕', preview: 'data:image/png;base64,AA==' })
  const current = await decodeBackup(await createBackup(root, { ...base, platformPrompts: { 公众号: '自定义规则' }, titlePrompts: { 公众号: '标题规则' }, platformImageStyles: imageStyles }, 'test-password'), 'test-password')
  assert.equal(current.settings.platformPrompts?.公众号, '自定义规则')
  assert.equal(current.settings.titlePrompts?.公众号, '标题规则')
  assert.deepEqual(current.settings.platformImageStyles?.公众号.at(-1), imageStyles.公众号.at(-1))
  const legacy = await decodeBackup(await createBackup(root, base, 'test-password'), 'test-password')
  assert.equal(legacy.settings.platformPrompts, undefined)
}))

test('文章生成后只为成功的平台依次配图，失败保留其他平台结果', async () => {
  const { generateCreatedArticleImages } = await import('../src/main/features/images/article-images')
  const steps: string[] = [], requests: { platform: string; version: string; style?: string; count?: number }[] = []
  const notices: { count: number; partial: boolean }[] = []
  const result = await generateCreatedArticleImages({ id: '主题', title: '主题', platforms: ['小红书', '公众号', '抖音图文'] }, 'watercolor', {
    onProgress: (message) => { steps.push(message) },
    imageStylesByPlatform: { 小红书: 'custom-style', 抖音图文: 'magazine' },
    onComplete: (count, partial) => { notices.push({ count, partial }) },
    read: async (_id, platform) => platform === '公众号' ? { ok: false, error: '读取失败' } : { ok: true, value: { content: '文章', version: `version-${platform}` } },
    generate: async (request) => {
      requests.push(request)
      return request.platform === '小红书' ? { ok: true, value: { images: [{ name: '封面', dataUrl: 'data:image/png;base64,AA==' }], failures: [{ index: 2, error: '失败' }] } } : { ok: true, value: { images: [], failures: [] } }
    }
  })
  assert.equal(steps.length, 3); assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(({ platform, version, style, count }) => ({ platform, version, style, count })), [
    { platform: '小红书', version: 'version-小红书', style: 'custom-style', count: undefined },
    { platform: '抖音图文', version: 'version-抖音图文', style: 'magazine', count: undefined }
  ])
  assert.match(result[0], /已保存 1 张/); assert.match(result[0], /第 2 张/); assert.match(result[1], /读取失败/); assert.match(result[2], /已保存 0 张/)
  assert.deepEqual(notices, [{ count: 1, partial: true }])
})

test('生成通知区分部分成功，并且没有结果时不提示成功', async () => {
  const { generationNoticeText } = await import('../src/main/features/generation-notifications')
  assert.equal(generationNoticeText({ kind: 'topics', count: 0, partial: false }), null)
  assert.equal(generationNoticeText({ kind: 'article', count: 0, partial: true }), null)
  assert.equal(generationNoticeText({ kind: 'images', count: 0, partial: true }), null)
  assert.match(generationNoticeText({ kind: 'topics', count: 3, partial: false })!.title, /生成完成/)
  assert.match(generationNoticeText({ kind: 'article', count: 1, partial: true })!.title, /部分完成/)
  assert.match(generationNoticeText({ kind: 'images', count: 2, partial: true })!.body, /2 张/)
  assert.match(generationNoticeText({ kind: 'optimization' })!.body, /确认后再应用/)
})

test('看板统计按任务去重并按选题记录日期和平台归类', async () => {
  const { platformCounts, recentTopicDays, taskCounts } = await import('../src/renderer/src/features/dashboard-data')
  const drafts = [{ id: 'a', title: '文章', platforms: ['小红书' as const, '公众号' as const] }]
  assert.deepEqual(platformCounts(drafts).map(item => item.count), [1, 1, 0])
  const request = { direction: '主题', audience: '', platforms: ['小红书' as const] }
  const batch = { request, candidates: [], sources: [], skipped: false }
  const date = new Date(2026, 10, 25, 12)
  const topics: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [{ id: 'b1', createdAt: new Date(2026, 10, 25, 10).toISOString(), batch }, { id: 'b2', createdAt: new Date(2026, 10, 18, 10).toISOString(), batch }], tasks: [{ id: 't1', batchId: 'b1', index: 0, title: '文章', status: 'running', draftId: 'a' }, { id: 't2', batchId: 'b1', index: 1, title: '失败', status: 'failed' }] }
  const run = { id: 'a', request: { title: '文章', audience: '', platforms: ['小红书' as const], research: 'online' as const }, versions: {}, status: 'running' as const, imageStyle: 'flat' as const, generateImages: false }
  assert.deepEqual(taskCounts([run], topics, [{ id: 'a', platform: '公众号', status: 'done' }]), { active: 1, attention: 1, done: 1 })
  const days = recentTopicDays(topics, date); assert.equal(days.length, 7); assert.equal(days[6].count, 1); assert.equal(days.reduce((sum, day) => sum + day.count, 0), 1)
})

test('最近修改时间取各平台正文文件的最新时间', () => withRoot(async root => {
  const { listDraftActivity } = await import('../src/main/features/drafts/draft-store')
  const { utimes } = await import('node:fs/promises')
  const first = await createTopic(root, '第一篇'), second = await createTopic(root, '第二篇')
  await createPlatform(root, first, '小红书', '正文'); await createPlatform(root, first, '公众号', '正文'); await createPlatform(root, second, '小红书', '正文')
  const older = new Date('2025-01-01T01:00:00Z'), newer = new Date('2025-01-03T01:00:00Z'), middle = new Date('2025-01-02T01:00:00Z')
  await utimes(join(root, first, '小红书', '发布文案.md'), older, older); await utimes(join(root, first, '公众号', '发布文案.md'), newer, newer); await utimes(join(root, second, '小红书', '发布文案.md'), middle, middle)
  const activity = await listDraftActivity(root)
  assert.deepEqual(activity.map(item => item.id), [first, second]); assert.equal(activity[0].updatedAt, newer.toISOString())
}))

test('启动首页显示工作区与真实文章，空工作区提供打开入口', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { WorkspaceHome } = await import('../src/renderer/src/features/WorkspaceHome')
  const props = { workspace: '我的工作区', drafts: [{ id: 'a', title: '文章原名', platforms: ['小红书' as const] }], titles: { a: '文章新标题' }, loading: false, busy: false, onCreate: () => {}, onTopics: () => {}, onOpen: () => {}, onOpenWorkspace: () => {} }
  const populated = renderToStaticMarkup(createElement(WorkspaceHome, props))
  assert.match(populated, /我的工作区/); assert.match(populated, /文章总数/); assert.match(populated, /平台分布/); assert.match(populated, /小红书/)
  assert.match(populated, /新建文章/); assert.match(populated, /生成选题/)
  const empty = renderToStaticMarkup(createElement(WorkspaceHome, { ...props, workspace: '', drafts: [], titles: {} }))
  assert.match(empty, /打开工作区/); assert.doesNotMatch(empty, /文章新标题/)
})

test('新建文章默认不生成配图，勾选后显示五种风格预览', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { Create } = await import('../src/renderer/src/features/Create')
  const base = { title: '', angle: '', audience: '', platforms: ['小红书' as const], imageStyle: 'flat' as const, generateImages: false }
  const props = { folderIndex: { version: 1 as const, folders: [{ id: 'folder', name: '未分类', parentId: null }], assignments: {}, titles: {}, imageStyles: {} }, folderId: 'folder', onFolderChange: () => {}, onIndexChange: () => {}, availablePlatforms: ['小红书' as const], onChange: () => {}, onBack: () => {}, onCreate: async () => null, busy: false, researchFailed: false, progress: null, imageProgress: '' }
  const initial = renderToStaticMarkup(createElement(Create, { ...props, form: base }))
  assert.match(initial, /type="checkbox"/); assert.doesNotMatch(initial, /class="image-style-card"/); assert.match(initial, /小红书/); assert.doesNotMatch(initial, /公众号/)
  const selected = renderToStaticMarkup(createElement(Create, { ...props, form: { ...base, generateImages: true } }))
  assert.equal((selected.match(/class="image-style-card"/g) ?? []).length, 5)
  assert.match(selected, /黑白杂志/); assert.match(selected, /清新扁平/); assert.match(selected, /手绘插画/); assert.match(selected, /水彩/); assert.match(selected, /极简信息图/)
  assert.doesNotMatch(initial, /创建空白文章/); assert.doesNotMatch(selected, /创建空白文章/)
})

test('自动配图服务异常后仍继续处理其余平台', async () => {
  const { generateCreatedArticleImages } = await import('../src/main/features/images/article-images')
  const platformsSeen: string[] = []
  const result = await generateCreatedArticleImages({ id: '主题', title: '主题', platforms: ['小红书', '公众号'] }, 'flat', {
    onProgress: () => {}, read: async () => ({ ok: true, value: { content: '正文', version: 'v1' } }),
    generate: async (request) => { platformsSeen.push(request.platform); if (request.platform === '小红书') throw new Error('服务不可用'); return { ok: true, value: { images: [{ name: '封面', dataUrl: 'data:image/png;base64,AA==' }], failures: [] } } }
  })
  assert.deepEqual(platformsSeen, ['小红书', '公众号']); assert.match(result[0], /生成失败/); assert.match(result[1], /已保存 1 张/)
})

test('自动配图按平台转发策划和逐张生成进度', async () => {
  const { generateCreatedArticleImages } = await import('../src/main/features/images/article-images')
  const steps: string[] = []
  await generateCreatedArticleImages({ id: '主题', platforms: ['小红书', '公众号'] }, 'flat', {
    onProgress: message => steps.push(message),
    read: async () => ({ ok: true, value: { content: '正文', version: 'v1' } }),
    generate: async (_request, progress) => {
      progress({ phase: 'planning' })
      progress({ phase: 'generating', current: 2, total: 5, completed: 1 })
      return { ok: true, value: { images: [], failures: [] } }
    }
  })
  assert.ok(steps.includes('小红书：正在策划配图'))
  assert.ok(steps.includes('小红书：正在生成第 2 / 5 张，已处理 1 张'))
  assert.ok(steps.includes('公众号：正在生成第 2 / 5 张，已处理 1 张'))
})

test('删除文章会移除所有平台及图片来源，清理元数据并保留其他文件', () => withRoot(async (root) => {
  const { deleteWorkspaceArticle, changeWorkspaceIndex, readWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const { symlink, lstat } = await import('node:fs/promises')
  const id = await createTopic(root, '待删除'); await createPlatform(root, id, '小红书', '正文'); await createPlatform(root, id, '公众号', '其他平台')
  await mkdir(join(root, id, '小红书', '图片')); await writeFile(join(root, id, '小红书', '图片', '封面.png'), '图片')
  await writeFile(join(root, id, '.research.json'), '{"来源":"记录"}')
  const other = await createTopic(root, '保留文章'); await createPlatform(root, other, '小红书', '不能删除')
  await symlink(join(root, other), join(root, id, '外部链接'))
  const folder = (await changeWorkspaceIndex(root, { type: 'create', name: '目录', parentId: null })).folders[0]
  await changeWorkspaceIndex(root, { type: 'moveDraft', draftId: id, folderId: folder.id })
  await changeWorkspaceIndex(root, { type: 'renameArticle', draftId: id, title: '显示名称', expectedTitle: id })
  await changeWorkspaceIndex(root, { type: 'setImageStyle', draftId: id, style: 'watercolor' })
  const result = await deleteWorkspaceArticle(root, id)
  assert.equal(result.warning, undefined); await assert.rejects(lstat(join(root, id)), { code: 'ENOENT' })
  assert.equal((await readDraft(root, other, '小红书')).content, '不能删除')
  const index = await readWorkspaceIndex(root); assert.equal(index.assignments[id], undefined); assert.equal(index.titles[id], undefined); assert.equal(index.imageStyles[id], undefined)
  assert.deepEqual((await listDrafts(root)).map((draft) => draft.id), [other])
  await assert.rejects(deleteWorkspaceArticle(root, '../保留文章'), /路径无效/)
}))

test('删除文章时目录记录写入失败会恢复原文件，清理失败会报告剩余路径', () => withRoot(async (root) => {
  const { deleteWorkspaceArticle, changeWorkspaceIndex, readWorkspaceIndex, writeWorkspaceIndex } = await import('../src/main/features/workspace/workspace-index')
  const { readdir } = await import('node:fs/promises')
  const id = await createTopic(root, '待恢复'); await createPlatform(root, id, '小红书', '不能丢失')
  await changeWorkspaceIndex(root, { type: 'renameArticle', draftId: id, title: '名称', expectedTitle: id })
  await assert.rejects(deleteWorkspaceArticle(root, id, { writeIndex: async () => { throw new Error('write failed') }, removeTree: async () => { throw new Error('不应清理') } }), /资源已保留/)
  assert.equal((await readDraft(root, id, '小红书')).content, '不能丢失'); assert.equal((await readWorkspaceIndex(root)).titles[id], '名称')
  assert.equal((await readdir(root)).some((name) => name.startsWith('.post-agents-delete-')), false)
  const failCleanup = await deleteWorkspaceArticle(root, id, { writeIndex: writeWorkspaceIndex, removeTree: async () => { throw new Error('permission denied') } })
  assert.match(failCleanup.warning ?? '', /部分本地资源未删除/)
  const staging = (await readdir(root)).find((name) => name.startsWith('.post-agents-delete-')); assert.ok(staging)
  assert.equal(await readFile(join(root, staging, 'article', '小红书', '发布文案.md'), 'utf8'), '不能丢失')
  assert.equal((await readWorkspaceIndex(root)).titles[id], undefined)
}))

test('选题记录和任务保存在各自的工作空间，旧工作空间可直接读取', async () => {
  const { readTopicWorkspace, writeTopicWorkspace } = await import('../src/main/features/topics/topic-store')
  await withRoot(async root => withRoot(async other => {
    assert.deepEqual(await readTopicWorkspace(root), { version: 1, batches: [], tasks: [] })
    const data = { version: 1 as const, batches: [{ id: 'batch-1', createdAt: '2026-11-19T00:00:00Z', batch: { request: { direction: '方向', audience: '', platforms: ['小红书' as const] }, candidates: [{ title: '选题', angle: '角度', reason: '理由', platforms: ['小红书' as const], sourceIndexes: [], pending: ['核查'] }], sources: [], skipped: true } }], tasks: [{ id: 'task-1', batchId: 'batch-1', index: 0, title: '选题', status: 'done' as const, draftId: '文章' }] }
    await writeTopicWorkspace(root, data)
    assert.deepEqual(await readTopicWorkspace(root), data)
    assert.deepEqual(await readTopicWorkspace(other), { version: 1, batches: [], tasks: [] })
    await assert.rejects(writeTopicWorkspace(root, { ...data, tasks: [{ ...data.tasks[0], status: 'invalid' }] }), /格式无效/)
    assert.deepEqual(await readTopicWorkspace(root), data)
  }))
})

test('选题数量影响模型请求、结果上限和不足提示，旧请求仍默认五条', async () => {
  const { generateTopics } = await import('../src/main/features/topics/topic-service')
  const { isTopicCount } = await import('../src/shared/topics')
  const candidates = Array.from({ length: 8 }, (_, index) => ({ title: `选题 ${index + 1}`, angle: '角度', reason: '理由' }))
  let prompt = ''
  const deps = { research: async () => [], call: async (system: string) => { prompt = system; return JSON.stringify(candidates) } }
  const request = { direction: '方向', audience: '', platforms: ['小红书' as const], count: 3 }
  const limited = await generateTopics(request, true, 'count-3', () => {}, deps)
  assert.match(prompt, /提出3个/)
  assert.equal(limited.status, 'completed')
  if (limited.status === 'completed') { assert.equal(limited.batch.candidates.length, 3); assert.equal(limited.warning, undefined); assert.equal(limited.batch.request.count, 3) }
  const short = await generateTopics({ ...request, count: 10 }, true, 'count-10', () => {}, deps)
  assert.equal(short.status, 'completed')
  if (short.status === 'completed') { assert.equal(short.batch.candidates.length, 8); assert.match(short.warning ?? '', /仅有 8 条/) }
  const legacy = await generateTopics({ direction: '方向', audience: '', platforms: ['小红书'] }, true, 'legacy', () => {}, deps)
  if (legacy.status === 'completed') assert.equal(legacy.batch.candidates.length, 5)
  for (const value of [0, 21, 1.5, '5']) assert.equal(isTopicCount(value), false)
  assert.equal(isTopicCount(1), true); assert.equal(isTopicCount(20), true)
  await assert.rejects(generateTopics({ ...request, count: 21 }, true, 'invalid', () => {}, deps), /数量无效/)
})

test('模型联网搜索使用已配置的服务和密钥，并仅接受带引用的真实搜索结果', async () => {
  const { researchWithModel } = await import('../src/main/infrastructure/model-search')
  const config = { apiUrl: 'https://model.example/v1', model: 'model-a', apiKey: 'test-key' }
  const text = '官方文件说明适用条件。'
  const payload = { status: 'completed', output: [
    { type: 'web_search_call', status: 'completed' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [
      { type: 'url_citation', url: 'https://example.gov.cn/policy', title: '政策文件', start_index: 0, end_index: text.length },
      { type: 'url_citation', url: 'https://example.gov.cn/policy', title: '重复', start_index: 0, end_index: text.length },
      { type: 'url_citation', url: 'javascript:alert(1)', title: '无效', start_index: 0, end_index: text.length },
      { type: 'url_citation', url: 'http://127.0.0.1/private', title: '本地地址', start_index: 0, end_index: text.length }
    ] }] }
  ] }
  const request: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://model.example/v1/responses')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-key')
    const body = JSON.parse(String(init?.body)) as { model: string; tools: { type: string }[]; input: string; include: string[] }
    assert.equal(body.model, 'model-a'); assert.equal(body.tools[0].type, 'web_search'); assert.deepEqual(body.include, ['web_search_call.action.sources']); assert.match(body.input, /社保/)
    assert.equal(init?.redirect, 'error')
    return new Response(JSON.stringify(payload), { status: 200 })
  }
  const sources = await researchWithModel(config, '社保', request)
  assert.equal(sources.length, 1); assert.equal(sources[0].url, 'https://example.gov.cn/policy')
  assert.equal(sources[0].text, text); assert.equal(sources[0].origin, 'model_search'); assert.equal(sources[0].fetched, false)
  await assert.rejects(researchWithModel(config, '社保', async () => new Response('', { status: 404 })), /未接受联网搜索/)
  await assert.rejects(researchWithModel(config, '社保', async () => new Response('', { status: 401 })), /鉴权失败/)
  await assert.rejects(researchWithModel(config, '社保', async () => new Response(JSON.stringify({ status: 'completed', output: payload.output.slice(1) }))), /未返回可核查/)
  await assert.rejects(researchWithModel(config, '社保', async () => { throw new Error('offline') }), /无法连接/)
})


test('无逐条引用时保留搜索服务来源，并将综合摘要标为未对应来源', async () => {
  const { parseModelSearch } = await import('../src/main/infrastructure/model-search')
  const { evidenceText } = await import('../src/main/features/content/content-pipeline')
  const payload = { status: 'completed', output: [
    { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [{ type: 'url', url: 'https://example.gov.cn/policy' }, { type: 'url', url: 'https://other.example/info' }] } },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '模型整理的综合摘要，需要核查。', annotations: [] }] }
  ] }
  const sources = parseModelSearch(payload, '2026-11-19T00:00:00Z')
  assert.equal(sources.length, 2); assert.equal(sources[0].origin, 'model_search_unlinked')
  assert.equal(sources[0].text, ''); assert.equal(sources[1].text, '')
  assert.match(evidenceText(sources), /未逐条关联来源/)
  assert.match(evidenceText(sources), /模型整理的综合摘要/)
  assert.throws(() => parseModelSearch({ ...payload, output: payload.output.slice(0, 1) }, 'now'), /未返回可核查/)
})

test('页面路由保留带特殊字符的文章与平台，并安全处理无效参数', async () => {
  const { formatRoute, parseRoute } = await import('../src/renderer/src/features/routes')
  const route = { page: 'detail' as const, draftId: '文章 & #1 / 生活', platform: '公众号' as const }
  assert.deepEqual(parseRoute(formatRoute(route)), route)
  assert.deepEqual(parseRoute('#settings'), { page: 'settings', draftId: '', platform: null })
  assert.deepEqual(parseRoute('#tasks'), { page: 'tasks', draftId: '', platform: null })
  assert.deepEqual(parseRoute('#unknown?draft=x&platform=不存在'), { page: 'detail', draftId: 'x', platform: null })
  assert.equal(formatRoute({ page: 'topics', draftId: '', platform: '小红书' }), '#topics')
})

test('选题任务等待用户处理时可重新发起，生成中的任务不会被覆盖', async () => {
  const { startTopicTask } = await import('../src/main/features/topics/topic-run-registry')
  const tasks = new Map<number, import('../src/main/features/topics/topic-run-registry').TopicTask>()
  const request = { direction: '方向', audience: '', platforms: ['小红书' as const], count: 5 }
  const first = { runId: 'first', request, state: 'waiting' as const }
  const next = { runId: 'next', request, state: 'running' as const }
  assert.equal(startTopicTask(tasks, 1, first), true)
  assert.equal(startTopicTask(tasks, 1, next), true)
  assert.equal(tasks.get(1)?.runId, 'next')
  assert.equal(startTopicTask(tasks, 1, first), false)
  assert.equal(tasks.get(1)?.runId, 'next')
  assert.equal(startTopicTask(tasks, 2, first), true)
})

test('选题生成任务在提交时持久化，完成后关联记录，重启时中断未完成任务', () => withRoot(async root => {
  const { writeTopicWorkspace, readTopicWorkspace } = await import('../src/main/features/topics/topic-store')
  const { markInterruptedTopicTasks } = await import('../src/shared/topics')
  const request = { direction: '新方向', audience: '', platforms: ['小红书' as const], count: 5 }
  const task = { id: 'run-1', request, createdAt: '2026-11-19T00:00:00.000Z', status: 'running' as const, phase: 'search' as const }
  const initial = { version: 1 as const, batches: [], tasks: [], topicRuns: [task] }
  await writeTopicWorkspace(root, initial)
  assert.equal((await readTopicWorkspace(root)).topicRuns?.[0].status, 'running')
  const completed = { ...initial, batches: [{ id: 'record-1', createdAt: task.createdAt, batch: { request, candidates: [], sources: [], skipped: false } }], topicRuns: [{ ...task, status: 'done' as const, recordId: 'record-1' }, { ...task, id: 'run-2', status: 'waiting' as const }] }
  await writeTopicWorkspace(root, completed)
  const restored = markInterruptedTopicTasks(await readTopicWorkspace(root))
  assert.equal(restored.topicRuns?.[0].status, 'done'); assert.equal(restored.topicRuns?.[0].recordId, 'record-1')
  assert.equal(restored.topicRuns?.[1].status, 'interrupted')
  assert.deepEqual(markInterruptedTopicTasks({ version: 1, batches: [], tasks: [] }).topicRuns, [])
  await assert.rejects(writeTopicWorkspace(root, { ...initial, topicRuns: [{ ...task, status: 'unknown' }] }), /格式无效/)
  assert.equal((await readTopicWorkspace(root)).topicRuns?.[0].status, 'done')
}))

test('选题队列最多并行三个，第四个排队并在完成后自动开始', async () => {
  const { TopicQueue } = await import('../src/main/features/topics/topic-queue')
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [], tasks: [] }
  const started: string[] = [], releases = new Map<string, () => void>(); let active = 0, peak = 0
  const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check(), '等待队列状态超时') }
  const queue = new TopicQueue({
    read: async () => structuredClone(data), update: async (_root, change) => { data = change(structuredClone(data)); return structuredClone(data) }, changed: () => {},
    generate: async (request, _skip, _id, progress) => {
      started.push(request.direction); active++; peak = Math.max(peak, active); progress({ runId: request.direction, phase: 'generate' })
      await new Promise<void>(resolve => releases.set(request.direction, resolve)); active--
      return { status: 'completed', batch: { request, candidates: [], sources: [], skipped: false } }
    }
  })
  for (let i = 1; i <= 4; i++) await queue.enqueue('/workspace', { direction: `主题${i}`, audience: '', platforms: ['小红书'], count: 1 })
  await waitFor(() => started.length === 3)
  assert.equal(peak, 3); assert.deepEqual(started, ['主题1', '主题2', '主题3'])
  const reloadedView = await queue.load('/workspace')
  assert.equal(reloadedView.topicRuns?.find(t => t.request.direction === '主题1')?.status, 'running')
  assert.equal(data.topicRuns?.find(t => t.request.direction === '主题4')?.status, 'queued')
  releases.get('主题1')?.(); await waitFor(() => started.length === 4)
  assert.equal(peak, 3)
  for (const name of ['主题2', '主题3', '主题4']) releases.get(name)?.()
  await waitFor(() => data.topicRuns?.every(t => t.status === 'done') === true)
  assert.equal(data.batches.length, 4); assert.equal(peak, 3)
})

test('选题搜索失败释放位置并可手动跳过重试，重启后未完成记录保留', async () => {
  const { TopicQueue } = await import('../src/main/features/topics/topic-queue')
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [], tasks: [] }; let calls = 0
  const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }
  const deps: ConstructorParameters<typeof TopicQueue>[0] = {
    read: async () => structuredClone(data), update: async (_root, change) => { data = change(structuredClone(data)); return structuredClone(data) }, changed: () => {},
    generate: async (request, skip) => { calls++; return skip ? { status: 'completed', batch: { request, candidates: [], sources: [], skipped: true } } : { status: 'research_failed', error: '搜索不可用' } }
  }
  const queue = new TopicQueue(deps)
  await queue.enqueue('/workspace', { direction: '测试', audience: '', platforms: ['公众号'] })
  await waitFor(() => data.topicRuns?.[0].status === 'waiting')
  const id = data.topicRuns![0].id
  await queue.retry('/workspace', id, 'skip')
  await waitFor(() => data.topicRuns?.[0].status === 'done')
  assert.equal(calls, 2); assert.equal(data.batches[0].batch.skipped, true)
  data.topicRuns!.push({ id: 'old', request: { direction: '中断', audience: '', platforms: ['小红书'] }, createdAt: '2026-11-19', status: 'running', phase: 'search' })
  const restarted = new TopicQueue(deps)
  const loaded = await restarted.load('/workspace')
  assert.equal(loaded.topicRuns?.find(t => t.id === 'old')?.status, 'interrupted')
  assert.equal(loaded.topicRuns?.find(t => t.id === id)?.status, 'done')
})

test('结果保存失败时重试只保存已有结果，不重复调用模型', async () => {
  const { TopicQueue } = await import('../src/main/features/topics/topic-queue')
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [], tasks: [] }, failSave = true, calls = 0
  const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }
  const notices: number[] = []
  const queue = new TopicQueue({ read: async () => structuredClone(data), update: async (_root, change) => { const next = change(structuredClone(data)); if (failSave && next.batches.length) { failSave = false; throw new Error('disk') }; data = next; return structuredClone(data) }, changed: () => {}, completed: (count) => { notices.push(count) }, generate: async (request) => { calls++; return { status: 'completed', batch: { request, candidates: [], sources: [], skipped: false } } } })
  await queue.enqueue('/workspace', { direction: '保存测试', audience: '', platforms: ['小红书'] })
  await waitFor(() => data.topicRuns?.[0].status === 'failed')
  assert.deepEqual(notices, [])
  await queue.retry('/workspace', data.topicRuns![0].id, 'retry')
  assert.equal(data.topicRuns?.[0].status, 'done'); assert.equal(data.batches.length, 1); assert.equal(calls, 1)
  assert.deepEqual(notices, [0])
})

test('正式应用信任同一页面的路由片段，同时拒绝其他页面和查询参数', async () => {
  const { isTrustedRendererUrl } = await import('../src/main/ipc/trusted-url')
  const root = 'file:///app/renderer/index.html'
  assert.equal(isTrustedRendererUrl(`${root}#topics`, root, false), true)
  assert.equal(isTrustedRendererUrl('file:///app/renderer/other.html#topics', root, false), false)
  assert.equal(isTrustedRendererUrl(`${root}?x=1#topics`, root, false), false)
  assert.equal(isTrustedRendererUrl('https://example.com/#topics', root, false), false)
})

test('选题状态和文章任务同时保存时不会互相覆盖', () => withRoot(async root => {
  const { updateTopicWorkspace, readTopicWorkspace } = await import('../src/main/features/topics/topic-store')
  const request = { direction: '并发保存', audience: '', platforms: ['小红书' as const] }
  await Promise.all([
    updateTopicWorkspace(root, data => ({ ...data, topicRuns: [{ id: 'run', request, createdAt: '2026-11-19', status: 'queued', phase: 'search' }] })),
    updateTopicWorkspace(root, data => ({ ...data, tasks: [{ id: 'article', batchId: 'batch', index: 0, title: '文章', status: 'running' }] }))
  ])
  const data = await readTopicWorkspace(root)
  assert.equal(data.topicRuns?.[0].id, 'run'); assert.equal(data.tasks[0].id, 'article')
}))

test('无法写入任务状态时仍显示失败，并保留结果供重试保存', async () => {
  const { TopicQueue } = await import('../src/main/features/topics/topic-queue')
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [], tasks: [] }, diskFailed = false
  let release: (() => void) | undefined
  const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }
  const queue = new TopicQueue({ read: async () => structuredClone(data), update: async (_root, change) => { if (diskFailed) throw new Error('disk'); data = change(structuredClone(data)); return structuredClone(data) }, changed: () => {}, generate: async (request) => { await new Promise<void>(resolve => { release = resolve }); return { status: 'completed', batch: { request, candidates: [], sources: [], skipped: false } } } })
  await queue.enqueue('/workspace', { direction: '磁盘异常', audience: '', platforms: ['小红书'] })
  await waitFor(() => Boolean(release)); diskFailed = true; release?.()
  await waitFor(() => Boolean(release) && data.topicRuns?.[0].status === 'running')
  let visible = await queue.load('/workspace')
  for (let i = 0; i < 100 && visible.topicRuns?.[0].status !== 'failed'; i++) { await new Promise(resolve => setTimeout(resolve, 5)); visible = await queue.load('/workspace') }
  assert.equal(visible.topicRuns?.[0].status, 'failed'); assert.match(visible.topicRuns?.[0].message ?? '', /保存失败/)
  diskFailed = false
  await queue.retry('/workspace', visible.topicRuns![0].id, 'retry')
  assert.equal(data.topicRuns?.[0].status, 'done'); assert.equal(data.batches.length, 1)
})

test('切换平台或离开文章时，未保存内容只有在确认后才丢弃', async () => {
  const { discardUnsavedDocument } = await import('../src/renderer/src/features/document-guard')
  const original = { content: '本地修改', savedContent: '已保存内容', version: 'v1' }
  assert.equal(discardUnsavedDocument(original, () => false), null)
  assert.deepEqual(original, { content: '本地修改', savedContent: '已保存内容', version: 'v1' })
  assert.deepEqual(discardUnsavedDocument(original, () => true), { content: '已保存内容', savedContent: '已保存内容', version: 'v1' })
  const clean = { content: '已保存内容', savedContent: '已保存内容', version: 'v1' }
  assert.equal(discardUnsavedDocument(clean, () => { throw new Error('无需确认') }), clean)
})

test('新文章先创建并入队，最多三篇并行，切换页面不影响后台生成', () => withRoot(async root => {
  const { ArticleQueue } = await import('../src/main/features/content/article-queue')
  const releases: (() => void)[] = []; let active = 0, peak = 0
  const queue = new ArticleQueue({
    changed: () => {}, completed: () => {}, images: async () => [],
    generate: async (dir, request, progress, existing) => {
      active++; peak = Math.max(peak, active); progress('write')
      await new Promise<void>(resolve => { releases.push(resolve) })
      const result = await generateDrafts(dir, request, async () => '# 完成', undefined, existing)
      active--; return result
    }
  })
  const options = (title: string) => ({ request: { title, audience: '', platforms: ['小红书' as const], research: 'skip' as const }, imageStyle: 'flat' as const, imageStylesByPlatform: { 小红书: 'custom-style' }, generateImages: false, folderId: null })
  const drafts = []
  for (let i = 0; i < 4; i++) drafts.push(await queue.start(root, options(`任务${i}`)))
  const waitFor = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }
  await waitFor(() => releases.length === 3)
  assert.equal((await listDrafts(root)).length, 4); assert.equal(peak, 3)
  let queuedRuns = await queue.load(root)
  const queuedDeadline = Date.now() + 10_000
  while (!queuedRuns.some(run => run.status === 'queued') && Date.now() < queuedDeadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
    queuedRuns = await queue.load(root)
  }
  assert.equal(queuedRuns.filter(run => run.status === 'queued').length, 1,
    queuedRuns.map(run => `${run.request.title} ${run.status} ${run.message ?? ''}`).join('\n'))
  releases.shift()!(); await waitFor(() => releases.length === 3)
  while (releases.length) releases.shift()!()
  const deadline = Date.now() + 10_000
  const queueIsIdle = () => drafts.every(draft => !queue.isActive(root, draft.id))
  while (!queueIsIdle() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(queueIsIdle(), '等待四篇文章完成并保存任务状态超时')
  const runs = await queue.load(root)
  assert.equal(runs[0].imageStylesByPlatform?.小红书, 'custom-style')
  assert.equal(runs.filter(run => run.status === 'done').length, 4,
    runs.map(run => `${run.request.title} ${run.status} ${run.message ?? ''}`).join('\n'))
}))

test('排队任务使用创建时的规则快照', () => withRoot(async root => {
  const { ArticleQueue } = await import('../src/main/features/content/article-queue')
  let rule = '原规则', release: (() => void) | undefined
  const used: string[] = []
  const queue = new ArticleQueue({ changed: () => {}, completed: () => {}, images: async () => [], snapshot: async () => ({ platformPrompts: { 小红书: rule }, titlePrompts: {} }), generate: async (dir, request, _progress, existing, snapshot) => {
    used.push(snapshot?.platformPrompts.小红书 ?? '')
    if (request.title === '第一篇') await new Promise<void>(resolve => { release = resolve })
    return generateDrafts(dir, request, async () => '正文', undefined, existing)
  } }, 1)
  const options = (title: string) => ({ request: { title, audience: '', platforms: ['小红书' as const], research: 'skip' as const }, imageStyle: 'flat' as const, generateImages: false, folderId: null })
  await queue.start(root, options('第一篇'))
  for (let i = 0; i < 200 && !release; i++) await new Promise(resolve => setTimeout(resolve, 5))
  await queue.start(root, options('第二篇'))
  rule = '新规则'
  release!()
  for (let i = 0; i < 200 && queue.isActive(root, '第二篇'); i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(used, ['原规则', '原规则'])
  assert.equal((await queue.load(root)).find(run => run.id === '第二篇')?.promptSnapshot?.platformPrompts.小红书, '原规则')
}))

test('后台文章生成保留用户的外部修改并显示失败', () => withRoot(async root => {
  const { ArticleQueue } = await import('../src/main/features/content/article-queue')
  let release: (() => void) | undefined
  const queue = new ArticleQueue({ changed: () => {}, completed: () => {}, images: async () => [], generate: async (dir, request, _progress, existing) => { await new Promise<void>(resolve => { release = resolve }); return generateDrafts(dir, request, async () => '# 模型内容', undefined, existing) } })
  const draft = await queue.start(root, { request: { title: '冲突文章', audience: '', platforms: ['公众号'], research: 'skip' }, imageStyle: 'flat', generateImages: false, folderId: null })
  for (let i = 0; i < 200 && !release; i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(release)
  await writeFile(join(root, draft.id, '公众号', '发布文案.md'), '用户修改')
  release()
  for (let i = 0; i < 200 && queue.isActive(root, draft.id); i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal((await readDraft(root, draft.id, '公众号')).content, '用户修改')
  assert.equal((await queue.load(root))[0].status, 'failed')
}))

test('文章任务中断后显示重试，联网失败可跳过联网继续', () => withRoot(async root => {
  const { ArticleQueue } = await import('../src/main/features/content/article-queue')
  const { ResearchUnavailableError } = await import('../src/main/errors')
  let attempts = 0
  const deps: ConstructorParameters<typeof ArticleQueue>[0] = {
    changed: () => {}, completed: () => {}, images: async () => [],
    generate: async (dir, request, _progress, existing) => { attempts++; if (request.research === 'online') throw new ResearchUnavailableError(); return generateDrafts(dir, request, async () => '# 已完成', undefined, existing) }
  }
  const queue = new ArticleQueue(deps)
  const draft = await queue.start(root, { request: { title: '联网失败', audience: '', platforms: ['公众号'], research: 'online' }, imageStyle: 'flat', generateImages: false, folderId: null })
  const wait = async (instance: InstanceType<typeof ArticleQueue>) => { for (let i = 0; i < 200 && instance.isActive(root, draft.id); i++) await new Promise(resolve => setTimeout(resolve, 5)) }
  await wait(queue)
  assert.equal((await queue.load(root))[0].status, 'waiting')
  const reopened = new ArticleQueue(deps)
  assert.equal((await reopened.load(root))[0].status, 'interrupted')
  await reopened.retry(root, draft.id, false); await wait(reopened)
  assert.equal((await reopened.load(root))[0].status, 'waiting')
  await reopened.retry(root, draft.id, true); await wait(reopened)
  assert.equal((await reopened.load(root))[0].status, 'done')
  assert.equal((await readDraft(root, draft.id, '公众号')).content, '# 已完成\n')
  assert.equal(attempts, 3)
}))

test('外观跟随系统，显式浅色或深色不受系统外观变化影响', async () => {
  const { resolveAppearance } = await import('../src/renderer/src/features/appearance')
  const { isAppearanceMode } = await import('../src/shared/settings')
  assert.equal(resolveAppearance('system', false), 'light')
  assert.equal(resolveAppearance('system', true), 'dark')
  assert.equal(resolveAppearance('light', true), 'light')
  assert.equal(resolveAppearance('dark', false), 'dark')
  assert.equal(isAppearanceMode(['light']), false)
})

test('内置主题以已有主色字段保存，大小写兼容并保留旧自定义色', async () => {
  const { defaultAccentColor, themePresetForColor, themePresets } = await import('../src/shared/settings')
  assert.equal(themePresetForColor(defaultAccentColor)?.id, 'iris')
  assert.equal(new Set(themePresets.map(theme => theme.color)).size, themePresets.length)
  for (const preset of themePresets) assert.equal(themePresetForColor(preset.color.toUpperCase()), preset)
  assert.equal(themePresetForColor('#653bed'), undefined)
  assert.equal(themePresetForColor(''), undefined)
})


test('联网文章用创作信息检索一次，资料只作为写作输入', () => withRoot(async root => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const config = { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'test', platformPrompts: { 公众号: '使用问答' }, titlePrompts: { 公众号: '标题简短' } }
  const searches: string[] = []
  const calls: { system: string; user: string }[] = []
  const source = { title: '参考指南', url: 'https://example.com/guide', retrievedAt: '2026-11-18', fetched: true, text: '原始参考内容' }
  const result = await generateContent({ title: '社保', angle: '异地转移', audience: '年轻人', platforms: ['公众号'], research: 'online' }, config, () => {}, {
    research: async query => { searches.push(query); return [source] },
    saveResearch: async (_root, _id, _platform, record) => { assert.equal(record.sources[0]?.url, source.url) },
    createModel: () => async (system, user) => {
      calls.push({ system, user })
      return JSON.stringify({ title: '平台标题', content: '文案' })
    }
  })
  assert.ok(result.draft)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(searches, ['主题：社保\n受众：年轻人\n创作角度：异地转移'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].system, '标题规则：\n标题简短\n\n正文规则：\n使用问答')
  assert.match(calls[0].user, /原始参考内容/)
}))

test('平台来源按各自文章保存，旧记录兼容且平台重试不覆盖其他记录', () => withRoot(async root => {
  const { saveResearch, readPlatformResearch, savePlatformResearch } = await import('../src/main/features/research/research')
  const id = await createTopic(root, '来源兼容')
  const old = { version: 1 as const, status: 'sources_found' as const, checkedAt: '2026-11-20', sources: [{ title: '旧来源', url: 'https://example.com/old', retrievedAt: '2026-11-20', fetched: false }], pending: [], warnings: [] }
  await saveResearch(root, id, old)
  assert.equal((await readPlatformResearch(root, id, '公众号'))?.legacy, true)
  const a = { ...old, articleVersion: 'a', searchPlan: '原计划' }
  const b = { ...old, articleVersion: 'b', searchPlan: '新计划', sources: [{ ...old.sources[0], title: '新来源' }] }
  await savePlatformResearch(root, id, '公众号', a)
  await savePlatformResearch(root, id, '小红书', b)
  await savePlatformResearch(root, id, '小红书', { ...b, searchPlan: '重试计划' })
  assert.equal((await readPlatformResearch(root, id, '公众号'))?.searchPlan, '原计划')
  assert.equal((await readPlatformResearch(root, id, '小红书'))?.searchPlan, '重试计划')
  assert.equal((await readPlatformResearch(root, id, '抖音图文'))?.legacy, true)
}))

test('文章联网搜索使用通用来源要求，选题搜索维持原有策略', async () => {
  const { researchWithModel } = await import('../src/main/infrastructure/model-search')
  const inputs: string[] = []
  const payload = { status: 'completed', output: [ { type: 'web_search_call', status: 'completed', action: { sources: [{ url: 'https://example.com/a', title: '资料' }] } }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '整理结果' }] } ] }
  const fakeFetch: typeof fetch = async (_input, init) => { const body = JSON.parse(String(init?.body)); inputs.push(body.input); return new Response(JSON.stringify(payload), { status: 200 }) }
  const config = { apiUrl: 'https://example.com/v1', model: 'test', apiKey: 'test' }
  await researchWithModel(config, '摄影构图', fakeFetch, 'article')
  await researchWithModel(config, '社保', fakeFetch)
  assert.match(inputs[0], /摄影构图/); assert.match(inputs[0], /涉及政策时/); assert.doesNotMatch(inputs[0], /优先查找官方原始公告/)
  assert.match(inputs[1], /优先查找官方原始公告/)
})


test('平台标题单独保存，旧文章保持原文并检查并发修改', () => withRoot(async root => {
  const { createTopic, createPlatform, readPlatformTitle, savePlatformTitle, readDraft } = await import('../src/main/features/drafts/draft-store')
  const id = await createTopic(root, '旧文章')
  await createPlatform(root, id, '公众号', '# 旧标题\n\n原文')
  assert.equal(await readPlatformTitle(root, id, '公众号'), null)
  assert.equal(await savePlatformTitle(root, id, '公众号', '新标题', null), '新标题')
  await assert.rejects(savePlatformTitle(root, id, '公众号', '冲突标题', null))
  assert.equal(await readPlatformTitle(root, id, '公众号'), '新标题')
  assert.equal((await readDraft(root, id, '公众号')).content, '# 旧标题\n\n原文')
}))


test('各平台生成独立标题并按各自规则写入，正文不包含标题', () => withRoot(async root => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const { readPlatformTitle } = await import('../src/main/features/drafts/draft-store')
  const calls: string[] = []
  const config = { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'test', titlePrompts: { 小红书: '简短活泼', 公众号: '严谨深入' }, platformPrompts: { 小红书: '短段落', 公众号: '详细解释' } }
  const result = await generateContent({ title: '主题', audience: '', platforms: ['小红书', '公众号'], research: 'skip' }, config, () => {}, {
    research: async () => [], saveResearch: async () => {},
    createModel: () => async (system, user) => {
      calls.push(system)
      return JSON.stringify(user.includes('平台：小红书') ? { title: '小红书标题', content: '**小红书标题**\n\n正文内容' } : { title: '公众号标题', content: '# 公众号标题\n\n# 正文小标题\n正文内容' })
    }
  })
  assert.deepEqual(result.draft?.platforms, ['小红书', '公众号'])
  assert.equal(await readPlatformTitle(root, '主题', '小红书'), '小红书标题')
  assert.equal(await readPlatformTitle(root, '主题', '公众号'), '公众号标题')
  assert.equal((await readDraft(root, '主题', '小红书')).content, '正文内容\n')
  assert.equal((await readDraft(root, '主题', '公众号')).content, '# 正文小标题\n正文内容\n')
  assert.deepEqual(calls, ['标题规则：\n简短活泼\n\n正文规则：\n短段落', '标题规则：\n严谨深入\n\n正文规则：\n详细解释'])
}))

test('生成平台标题使用最新规则并返回五个候选', async () => {
  const { generateTitles } = await import('../src/main/features/content/titles')
  const input = { id: '主题', platform: '公众号' as const, version: 'v1', content: '文章正文' }
  const result = await generateTitles(input, { read: async () => ({ content: '原文', version: 'v1' }), titlePrompts: { 公众号: '保持简短' }, call: async (system, user) => { assert.equal(system, '保持简短'); assert.match(user, /文章正文/); return '["标题一","标题二","标题三","标题四","标题五"]' } })
  assert.equal(result.length, 5)
})
test('生成标题拒绝无效结果并检测文章变更', async () => {
  const { generateTitles } = await import('../src/main/features/content/titles')
  const input = { id: '主题', platform: '小红书' as const, version: 'v1', content: '文章正文' }
  await assert.rejects(generateTitles(input, { read: async () => ({ content: '', version: 'v1' }), call: async () => '["标题一"]' }), /5 个有效标题/)
  let count = 0
  await assert.rejects(generateTitles(input, { read: async () => ({ content: '', version: ++count === 1 ? 'v1' : 'v2' }), call: async () => '["一","二","三","四","五"]' }), /外部修改/)
})

test('按最新平台标题重新生成只替换该平台正文并保留标题', () => withRoot(async root => {
  const { generateContent } = await import('../src/main/features/content/content-service')
  const { readPlatformTitle, savePlatformTitle } = await import('../src/main/features/drafts/draft-store')
  const id = await createTopic(root, '原主题')
  await createPlatform(root, id, '公众号', '公众号原文')
  await createPlatform(root, id, '小红书', '小红书原文')
  await savePlatformTitle(root, id, '公众号', '最新标题', null)
  const version = (await readDraft(root, id, '公众号')).version
  const calls: { system: string; user: string }[] = []
  const config = { draftsDirectory: root, apiUrl: 'https://example.com', model: 'test', apiKey: 'test', platformPrompts: { 公众号: '最新的正文配置' }, titlePrompts: { 公众号: '标题规则不参与' } }
  const result = await generateContent({ title: '最新标题', audience: '', platforms: ['公众号'], research: 'skip' }, config, () => {}, {
    research: async () => { throw new Error('不应联网') }, saveResearch: async () => {},
    createModel: () => async (system, user) => {
      calls.push({ system, user })
      return JSON.stringify({ content: '最新标题\n\n新正文' })
    }
  }, { id, versions: { 公众号: version }, expectedTitle: '最新标题' })
  assert.ok(result.draft)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].system, '最新的正文配置')
  assert.match(calls[0].user, /主题：最新标题/)
  assert.doesNotMatch(calls[0].user, /公众号原文|标题规则不参与|"title"/)
  assert.equal((await readDraft(root, id, '公众号')).content, '新正文\n')
  assert.equal(await readPlatformTitle(root, id, '公众号'), '最新标题')
  assert.equal((await readDraft(root, id, '小红书')).content, '小红书原文')
}))

test('重新生成期间正文或标题变化时保留原有内容', () => withRoot(async root => {
  const { savePlatformTitle } = await import('../src/main/features/drafts/draft-store')
  const id = await createTopic(root, '冲突测试')
  await createPlatform(root, id, '公众号', '原文')
  await savePlatformTitle(root, id, '公众号', '标题', null)
  const version = (await readDraft(root, id, '公众号')).version
  const req = { title: '标题', audience: '', platforms: ['公众号' as const], research: 'skip' as const }
  const changedTitle = await generateDrafts(root, req, async () => { await savePlatformTitle(root, id, '公众号', '新标题', '标题'); return '新正文' }, undefined, { id, versions: { 公众号: version }, expectedTitle: '标题' })
  assert.equal(changedTitle.draft, null)
  assert.equal((await readDraft(root, id, '公众号')).content, '原文')
  const changedBody = await generateDrafts(root, req, async () => { await saveDraft(root, id, '公众号', '其他修改', version); return '新正文' }, undefined, { id, versions: { 公众号: version }, expectedTitle: '新标题' })
  assert.equal(changedBody.draft, null)
  assert.equal((await readDraft(root, id, '公众号')).content, '其他修改')
}))

test('重新打开文章时，正在生成的平台保留内存内容，其他平台正常读取', async () => {
  const { prepareArticleOpen } = await import('../src/renderer/src/features/reopen-article')
  let documents = { '文章:公众号': { content: '当前正文', savedContent: '当前正文', version: 'old' }, '文章:小红书': { content: '旧内容', savedContent: '旧内容', version: 'old' } }
  const read: string[] = []
  await prepareArticleOpen('', { id: '文章', title: '文章', platforms: ['公众号', '小红书'] }, {
    getDocuments: () => documents,
    updateDocuments: fn => { documents = fn(documents) as typeof documents },
    save: async () => { throw new Error('无需保存') },
    read: async (_id, platform) => { read.push(platform); return { ok: true as const, value: { content: '重新读取', version: 'new' } } },
    isLocked: key => key === '文章:公众号'
  })
  assert.deepEqual(read, ['小红书'])
  assert.equal(documents['文章:公众号'].content, '当前正文')
  assert.equal(documents['文章:小红书'].content, '重新读取')
})

test('后台生成完成后，迟到的文章读取不会覆盖新内容', async () => {
  const { prepareArticleOpen } = await import('../src/renderer/src/features/reopen-article')
  let documents: Record<string, { content: string; savedContent: string; version: string }> = { '文章:公众号': { content: '旧内容', savedContent: '旧内容', version: 'old' } }
  await prepareArticleOpen('', { id: '文章', title: '文章', platforms: ['公众号'] }, {
    getDocuments: () => documents, updateDocuments: fn => { documents = fn(documents) },
    save: async () => { throw new Error('无需保存') },
    read: async () => { documents = { '文章:公众号': { content: '生成的新内容', savedContent: '生成的新内容', version: 'new' } }; return { ok: true as const, value: { content: '过时的读取', version: 'old' } } }
  })
  assert.equal(documents['文章:公众号'].content, '生成的新内容')
})

test('批量文章交给后台队列并根据文章任务展示最新状态', async () => {
  const { startBatchArticles, taskWithArticleRun } = await import('../src/main/features/topics/batch-articles')
  const request = { direction: '选题', audience: '读者', platforms: ['小红书' as const] }
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [{ id: 'batch', createdAt: '2026-01-01', batch: { request, candidates: [{ title: '主题一', angle: '角度', reason: '', platforms: [], sourceIndexes: [], pending: [] }, { title: '主题二', angle: '', reason: '', platforms: [], sourceIndexes: [], pending: [] }], sources: [], skipped: false } }], tasks: [] }
  const started: import('../src/shared/drafts').StartArticleRequest[] = []
  await startBatchArticles('root', { batchId: 'batch', indexes: [0, 1], platforms: ['小红书'], imageStyle: 'flat', generateImages: true, folderId: 'parent' }, {
    loadRuns: async () => [],
    ensureFolder: async () => 'group', assignFolder: async () => {},
    update: async (_root, change) => { data = change(data); return data }, assertTitle: async (_root, title) => { if (title === '主题二') throw new Error('已有同名主题，请更换主题名称。') },
    start: async (_root, options) => { started.push(options); return { id: options.request.title, title: options.request.title, platforms: options.request.platforms } }
  })
  assert.equal(started.length, 1); assert.equal(started[0].request.angle, '角度'); assert.equal(started[0].generateImages, true); assert.equal(started[0].folderId, 'group')
  assert.equal(data.tasks[0].draftId, '主题一'); assert.equal(data.tasks[1].status, 'failed')
  const run = { id: '主题一', request: started[0].request, versions: {}, status: 'running' as const, phase: 'images' as const, imageProgress: '正在生成第 2 张', imageStyle: 'flat' as const, generateImages: true }
  assert.equal(taskWithArticleRun(data.tasks[0], [run]).phase, '正在生成第 2 张')
  assert.equal(taskWithArticleRun(data.tasks[0], [{ ...run, status: 'done' }]).status, 'done')
  assert.equal(taskWithArticleRun(data.tasks[0], [{ ...run, status: 'waiting' }]).waiting, true)
  assert.equal(taskWithArticleRun(data.tasks[0], []).status, 'interrupted')
})

test('批量文章目录关联失败时保留文章并显示警告', async () => {
  const { startBatchArticles, taskWithArticleRun } = await import('../src/main/features/topics/batch-articles')
  const request = { direction: '选题', audience: '', platforms: ['小红书' as const] }
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [{ id: 'batch', createdAt: '2026-01-01', batch: { request, candidates: [{ title: '文章', angle: '', reason: '', platforms: [], sourceIndexes: [], pending: [] }], sources: [], skipped: false } }], tasks: [] }
  await startBatchArticles('root', { batchId: 'batch', indexes: [0], platforms: ['小红书'], imageStyle: 'flat', generateImages: false, folderId: 'parent' }, {
    loadRuns: async () => [],
    update: async (_root, change) => { data = change(data); return data }, assertTitle: async () => {}, ensureFolder: async () => 'group',
    start: async () => ({ id: '文章', title: '文章', platforms: ['小红书'] }), assignFolder: async () => { throw new Error('目录不可用') }
  })
  assert.equal(data.tasks[0].draftId, '文章'); assert.match(data.tasks[0].message ?? '', /手动移动/)
  const run = { id: '文章', request: { title: '文章', audience: '', platforms: ['小红书' as const], research: 'online' as const }, versions: {}, status: 'done' as const, imageStyle: 'flat' as const, generateImages: false }
  assert.match(taskWithArticleRun(data.tasks[0], [run]).message ?? '', /手动移动/)
})

test('批量创建跳过已完成和进行中的选题，仍处理未加入及失败的选题', async () => {
  const { startBatchArticles } = await import('../src/main/features/topics/batch-articles')
  const request = { direction: '方向', audience: '', platforms: ['小红书' as const], research: 'online' as const }
  const candidates = ['已完成', '进行中', '未加入', '失败'].map(title => ({ title, angle: '', reason: '', platforms: [], sourceIndexes: [], pending: [] }))
  let data: import('../src/shared/topics').TopicWorkspace = { version: 1, batches: [{ id: 'batch', createdAt: '2026-01-01', batch: { request, candidates, sources: [], skipped: false } }], tasks: [
    { id: 'done', batchId: 'batch', index: 0, title: '已完成', status: 'running', draftId: 'done' },
    { id: 'active', batchId: 'batch', index: 1, title: '进行中', status: 'running', draftId: 'active' },
    { id: 'failed', batchId: 'batch', index: 3, title: '失败', status: 'running', draftId: 'failed' }
  ] }
  const runs = (['done', 'active', 'failed'] as const).map(id => ({ id, request, versions: {}, status: id === 'active' ? 'running' as const : id === 'done' ? 'done' as const : 'failed' as const, imageStyle: 'flat' as const, generateImages: false }))
  const started: string[] = []
  const deps = { loadRuns: async () => runs, update: async (_root: string, change: (value: typeof data) => typeof data) => { data = change(data); return data }, ensureFolder: async () => 'group', assignFolder: async () => {}, assertTitle: async () => {}, start: async (_root: string, options: import('../src/shared/drafts').StartArticleRequest) => { started.push(options.request.title); return { id: options.request.title, title: options.request.title, platforms: options.request.platforms } } }
  assert.deepEqual(await startBatchArticles('root', { batchId: 'batch', indexes: [0, 1, 2, 3], platforms: ['小红书'], imageStyle: 'flat', generateImages: false, folderId: 'parent' }, deps), { started: 2, skipped: 2, failed: 0 })
  assert.deepEqual(started, ['未加入', '失败'])
  assert.deepEqual(await startBatchArticles('root', { batchId: 'batch', indexes: [0, 1], platforms: ['小红书'], imageStyle: 'flat', generateImages: false, folderId: 'parent' }, deps), { started: 0, skipped: 2, failed: 0 })
})

test('平台链接校验内置平台、自定义名称和安全的网页地址', async () => {
  const { defaultPlatformLinks, validPlatformLinks } = await import('../src/shared/platform-links')
  const builtins = defaultPlatformLinks()
  assert.equal(validPlatformLinks(builtins), true)
  assert.equal(validPlatformLinks(builtins.map((item, index) => ({ ...item, enabled: index !== 0 }))), true)
  assert.equal(validPlatformLinks([...builtins, { name: '知乎', url: '', enabled: 'no' }]), false)
  assert.equal(validPlatformLinks([...builtins, { name: '知乎', url: 'https://www.zhihu.com/' }]), true)
  assert.equal(validPlatformLinks([...builtins, { name: '小红书', url: '' }]), false)
  assert.equal(validPlatformLinks([...builtins, { name: '知乎', url: 'javascript:alert(1)' }]), false)
  assert.equal(validPlatformLinks([...builtins, { name: '知乎', url: 'https://user:pass@example.com/' }]), false)
  assert.equal(validPlatformLinks(builtins.slice(1)), false)
})

test('内置平台默认链接补全旧配置并保留用户地址', async () => {
  const { defaultPlatformLinks, fillDefaultPlatformLinks } = await import('../src/shared/platform-links')
  const defaults = defaultPlatformLinks()
  assert.deepEqual(defaults.map(link => link.url), ['https://creator.xiaohongshu.com/', 'https://mp.weixin.qq.com/', 'https://creator.douyin.com/'])
  const old = [{ name: '小红书', url: '', enabled: false }, { name: '公众号', url: 'https://example.com/' }, { name: '抖音图文', url: '' }, { name: '自定义', url: '' }]
  assert.deepEqual(fillDefaultPlatformLinks(old), [defaults[0] && { ...defaults[0], enabled: false }, old[1], defaults[2], old[3]])
})

test('更新检查读取并校验更新服务器的版本信息', async () => {
  const { fetchLatestRelease } = await import('../src/main/features/updates/release-source')
  const result = await fetchLatestRelease(async () => new Response(JSON.stringify({ version: '0.0.6', notes: '更新说明' }), { status: 200 }))
  assert.deepEqual(result, { version: '0.0.6', notes: '更新说明' })
  await assert.rejects(fetchLatestRelease(async () => new Response(JSON.stringify({ version: '../bad', notes: '' }), { status: 200 })))
  await assert.rejects(fetchLatestRelease(async () => new Response('', { status: 503 })))
})


test('文章目录只显示已完成任务及普通草稿，失败结果仍可保留', () => {
  const drafts = ['blank', 'queued', 'running', 'waiting', 'failed', 'interrupted', 'done'].map(id => ({ id }))
  const runs = [
    { id: 'queued', status: 'queued' }, { id: 'running', status: 'running' },
    { id: 'waiting', status: 'waiting' }, { id: 'failed', status: 'failed' },
    { id: 'interrupted', status: 'interrupted' }, { id: 'done', status: 'done' }
  ] as const
  assert.deepEqual(visibleArticles(drafts, [...runs]).map(draft => draft.id), ['blank', 'done'])
  assert.equal(drafts.length, 7)
})


test('工作区历史保留旧目录并将当前目录置顶且去重', async () => {
  const { rememberWorkspace } = await import('../src/shared/recent-workspaces')
  assert.deepEqual(rememberWorkspace(['/one', '/two'], '/three'), ['/three', '/one', '/two'])
  assert.deepEqual(rememberWorkspace(['/one', '/two'], '/two'), ['/two', '/one'])
  assert.deepEqual(rememberWorkspace(['/one'], ''), ['/one'])
})


test('无密码备份可恢复文件和规则，但不会写入模型密钥', () => withRoot(async root => {
  const { createBackup, decodeBackup, restoreBackup } = await import('../src/main/features/workspace/backup')
  const source = join(root, 'source'), target = join(root, 'target')
  await mkdir(source); await mkdir(target); await writeFile(join(source, '文章.md'), '文章内容')
  const settings = { apiUrl: 'https://example.com/v1', model: 'text', apiKey: 'text-secret', imageService: 'custom' as const, imageApiUrl: 'https://example.com/v1', imageModel: 'image', imageApiKey: 'image-secret', platformPrompts: { 公众号: '规则' } }
  const bytes = await createBackup(source, settings, '')
  assert.equal(bytes.includes(Buffer.from('text-secret')), false)
  assert.equal(bytes.includes(Buffer.from('image-secret')), false)
  const snapshot = await decodeBackup(bytes, '')
  assert.equal(snapshot.settings.credentialsIncluded, false)
  assert.equal(snapshot.settings.apiKey, '')
  assert.equal(snapshot.settings.imageApiKey, '')
  assert.equal(snapshot.settings.platformPrompts?.公众号, '规则')
  const forged = Buffer.from(bytes.toString('utf8').replace('\"apiKey\":\"\"', '\"apiKey\":\"injected\"'))
  await assert.rejects(decodeBackup(forged, ''), /密钥设置无效/)
  await restoreBackup(snapshot, target)
  assert.equal(await readFile(join(target, '文章.md'), 'utf8'), '文章内容')
  await assert.rejects(createBackup(source, settings, 'short'), /密码/)
  const encrypted = await createBackup(source, settings, 'test-password')
  await assert.rejects(decodeBackup(encrypted, ''), /请输入备份密码/)
  assert.equal((await decodeBackup(encrypted, 'test-password')).settings.apiKey, 'text-secret')
}))

test('平台规则分别复用正文与候选标题生成逻辑', async () => {
  const { testPlatformPrompt } = await import('../src/main/features/content/content-service')
  const body = await testPlatformPrompt({ kind: 'body', platform: '公众号', topic: ' 测试主题 ', rule: '正文规则' }, async (system, user) => {
    assert.equal(system, '正文规则'); assert.match(user, /主题：测试主题/)
    return JSON.stringify({ content: '测试正文' })
  })
  assert.deepEqual(body, { kind: 'body', content: '测试正文' })
  const titles = await testPlatformPrompt({ kind: 'title', platform: '公众号', content: '测试正文', rule: '标题规则' }, async (system, user) => {
    assert.equal(system, '标题规则'); assert.match(user, /测试正文/)
    return JSON.stringify(['一', '二', '三', '四', '五'])
  })
  assert.deepEqual(titles, { kind: 'title', titles: ['一', '二', '三', '四', '五'] })
})

test('流式备份支持跨块文件、加密校验和旧备份兼容', () => withRoot(async root => {
  const { exportStreamBackup, isStreamBackup, verifyStreamBackup, restoreStreamBackup } = await import('../src/main/features/workspace/stream-backup')
  const { createBackup } = await import('../src/main/features/workspace/backup')
  const source = join(root, 'source'); await mkdir(join(source, '空目录'), { recursive: true })
  const content = Buffer.alloc(3 * 1024 * 1024 + 7, 0xab); await writeFile(join(source, '大文件'), content)
  const { defaultPlatformImageStyles } = await import('../src/shared/image-styles')
  const platformImageStyles = defaultPlatformImageStyles()
  for (const style of platformImageStyles.小红书) style.preview = 'data:image/jpeg;base64,' + 'A'.repeat(240000)
  const settings = { apiUrl: 'https://example.com', model: 'model', apiKey: 'secret', imageService: 'shared' as const, imageApiUrl: '', imageModel: '', imageApiKey: '', platformImageStyles }
  for (const password of ['', 'test-password']) {
    const backup = join(root, password ? 'encrypted.postbackup' : 'plain.postbackup'), target = join(root, password ? 'encrypted' : 'plain')
    const progress: import('../src/shared/workspace').BackupExportProgress[] = []
    await exportStreamBackup(source, backup, settings, password, update => progress.push(update)); assert.equal(await isStreamBackup(backup), true)
    assert.equal(progress[0].phase, 'preparing'); assert.ok(progress.some(update => update.phase === 'writing'))
    assert.deepEqual(progress.at(-1), { phase: 'finishing', files: 1, bytes: content.length })
    await verifyStreamBackup(backup, password); await mkdir(target)
    const restored = await restoreStreamBackup(backup, password, target)
    assert.equal(restored.apiKey, password ? 'secret' : '')
    assert.equal(restored.platformImageStyles?.小红书[0].preview?.length, platformImageStyles.小红书[0].preview?.length)
    assert.deepEqual(await readFile(join(target, '大文件')), content)
    assert.equal((await readdir(target)).includes('空目录'), true)
    if (password) {
      await assert.rejects(verifyStreamBackup(backup, 'wrong-password'), /密码错误/)
      const bytes = await readFile(backup); bytes[bytes.length - 20] ^= 1; await writeFile(backup, bytes)
      await assert.rejects(verifyStreamBackup(backup, password), /密码错误/)
    }
  }
  const old = join(root, 'old.postbackup'); await writeFile(old, await createBackup(source, settings, 'test-password'))
  assert.equal(await isStreamBackup(old), false)
}))

test('流式备份失败时清理未完成文件并保留已有文件', () => withRoot(async root => {
  const { symlink } = await import('node:fs/promises')
  const { exportStreamBackup } = await import('../src/main/features/workspace/stream-backup')
  const source = join(root, 'source'), backup = join(root, 'backup'); await mkdir(source); await symlink(root, join(source, 'link'))
  const settings = { apiUrl: '', model: '', apiKey: '', imageService: 'shared' as const, imageApiUrl: '', imageModel: '', imageApiKey: '' }
  await assert.rejects(exportStreamBackup(source, backup, settings, ''), /符号链接/)
  await assert.rejects(readFile(backup), /ENOENT/)
  await writeFile(backup, 'existing')
  await assert.rejects(exportStreamBackup(source, backup, settings, ''))
  assert.equal(await readFile(backup, 'utf8'), 'existing')
}))

test('发现结果只接受有效帖子并保留搜索访问参数', async () => {
  const { parseFeeds } = await import('../src/main/features/discovery/parse')
  const result = parseFeeds([{ id: 'abcdef123456', xsecToken: 'ABC_123=', noteCard: { displayTitle: '测试帖子', user: { nickname: '作者' }, interactInfo: { likedCount: '12' } } }, { id: '../../bad', xsecToken: 'A', noteCard: { displayTitle: '不安全' } }, { id: 'abcdef123456', xsecToken: 'ABC', noteCard: { displayTitle: '重复' } }])
  assert.deepEqual(result.items, [{ id: 'abcdef123456', title: '测试帖子', author: '作者', likes: '12', hasCover: false }])
  assert.equal(new URL(result.urls.get('abcdef123456')!).hostname, 'www.xiaohongshu.com')
  assert.equal(new URL(result.urls.get('abcdef123456')!).searchParams.get('xsec_token'), 'ABC_123=')
})
test('帖子改写要求正文且只返回候选，不进行保存', async () => {
  const { rewriteDiscovery } = await import('../src/main/features/discovery/rewrite')
  let system = '', user = ''
  const result = await rewriteDiscovery({ title: '参考标题', content: '参考正文' }, async (a, b) => { system = a; user = b; return ' 改写候选 ' })
  assert.equal(result, '改写候选'); assert.match(system, /不可信/); assert.match(user, /参考正文/)
  await assert.rejects(rewriteDiscovery({ title: '标题', content: ' ' }, async () => '结果'), /正文为空/)
  await assert.rejects(rewriteDiscovery({ title: '标题', content: '正文' }, async () => ' '), /结果为空/)
})


test('小红书搜索地址直接使用带斜杠的 HTTPS 路径，避免不安全的重定向', async () => {
  const { buildSearchUrl } = await import('../src/main/features/discovery/parse')
  const url = new URL(buildSearchUrl('北京周末 & 亲子'))
  assert.equal(url.origin, 'https://www.xiaohongshu.com')
  assert.equal(url.pathname, '/search_result/')
  assert.equal(url.searchParams.get('keyword'), '北京周末 & 亲子')
})


test('小红书图片只允许可信 CDN 主机且不会接受伪造域名', async () => {
  const { imageUrl } = await import('../src/main/features/discovery/media')
  assert.equal(imageUrl('http://sns-webpic-qc.xhscdn.com/a.webp'), 'https://sns-webpic-qc.xhscdn.com/a.webp')
  assert.equal(imageUrl('https://xhscdn.com.evil.test/a'), null)
  assert.equal(imageUrl('https://user@xhscdn.com/a'), null)
  assert.equal(imageUrl('https://127.0.0.1/a'), null)
})

test('搜索结果保留可验证的封面标记而不返回远程地址', async () => {
  const { parseFeeds } = await import('../src/main/features/discovery/parse')
  const result = parseFeeds([{ id: 'abcdef123456', xsecToken: 'ABC', noteCard: { displayTitle: '封面', cover: { urlDefault: 'https://sns-webpic-qc.xhscdn.com/a.webp' } } }])
  assert.equal(result.items[0].hasCover, true)
  assert.equal(result.covers.get('abcdef123456'), 'https://sns-webpic-qc.xhscdn.com/a.webp')
  assert.equal(JSON.stringify(result.items).includes('xhscdn.com'), false)
})

test('参考帖子图片生成候选，并防止变更后的文案误用旧图片', async () => {
  const { generateReferenceImage, referenceImageForSave, clearReferenceImage } = await import('../src/main/features/discovery/reference-image')
  const input = { id: '12345678', index: 1, title: '新标题', content: '改写后的正文' }
  const bytes = Buffer.from('89504e470d0a1a0a00000000', 'hex')
  let sentReference = '', sentPrompt = ''
  const result = await generateReferenceImage(input, {
    readImage: async (id, index) => { assert.equal(id, input.id); assert.equal(index, 1); return 'data:image/png;base64,reference' },
    describe: async image => { sentReference = image; return '蓝色的简洁插画' },
    generate: async prompt => { sentPrompt = prompt; return bytes }
  })
  assert.equal(sentReference, 'data:image/png;base64,reference')
  assert.match(sentPrompt, /蓝色的简洁插画/)
  assert.match(sentPrompt, /改写后的正文/)
  assert.match(result.dataUrl, /^data:image\/png;base64,/)
  assert.deepEqual(referenceImageForSave(result.token, input), bytes)
  assert.throws(() => referenceImageForSave(result.token, { ...input, content: '已修改' }), /重新生成/)
  assert.throws(() => referenceImageForSave(result.token, { ...input, id: '87654321' }), /重新生成/)
  clearReferenceImage(result.token)
  assert.throws(() => referenceImageForSave(result.token, input), /重新生成/)
})

test('参考图片无法读取或模型不支持图片理解时不会调用图片生成', async () => {
  const { generateReferenceImage } = await import('../src/main/features/discovery/reference-image')
  const input = { id: '12345678', index: 0, title: '标题', content: '正文' }
  let called = false
  const generate = async () => { called = true; return Buffer.alloc(0) }
  await assert.rejects(generateReferenceImage(input, { readImage: async () => null, describe: async () => '', generate }), /参考图片加载失败/)
  await assert.rejects(generateReferenceImage(input, { readImage: async () => 'data:image/png;base64,x', describe: async () => { throw new Error('unsupported') }, generate }), /支持图片理解/)
  assert.equal(called, false)
})

test('单独改图无需文案，支持独立保存且不覆盖同名图片', () => withRoot(async root => {
  const { rewriteImage, standaloneImage, downloadStandaloneImage } = await import('../src/main/features/discovery/reference-image')
  const input = { id: '12345678', index: 2 }
  const bytes = Buffer.from('89504e470d0a1a0a00000000', 'hex')
  let prompt = ''
  const result = await rewriteImage(input, { readImage: async (id, index) => { assert.equal(id, input.id); assert.equal(index, input.index); return 'data:image/png;base64,reference' }, describe: async () => '蓝色插画', generate: async text => { prompt = text; return bytes } })
  assert.match(prompt, /蓝色插画/)
  assert.match(prompt, /不使用帖子正文或改写文案/)
  assert.deepEqual(standaloneImage(result.token, input.id), bytes)
  assert.throws(() => standaloneImage(result.token, '87654321'), /失效/)
  assert.equal(await downloadStandaloneImage(root, result.token, input.id), '改写图片.png')
  assert.equal(await downloadStandaloneImage(root, result.token, input.id), '改写图片（2）.png')
  assert.deepEqual(await readFile(join(root, '改写图片.png')), bytes)
}))

test('帖子导出为独立目录，重名不覆盖并保留部分成功结果', () => withRoot(async root => {
  const { exportBundle } = await import('../src/main/features/discovery/export-bundle')
  const input = { title: '帖子/示例', content: '# 正文\n内容', images: [
    { name: '图片01', read: async () => ({ bytes: Buffer.from('image'), ext: 'png' }) },
    { name: '图片02', read: async () => null }
  ] }
  const first = await exportBundle(root, input)
  assert.deepEqual(first, { folder: '帖子 示例', savedImages: 1, failedImages: 1 })
  assert.equal(await readFile(join(root, first.folder, '内容.md'), 'utf8'), input.content)
  assert.equal(await readFile(join(root, first.folder, '图片01.png'), 'utf8'), 'image')
  const second = await exportBundle(root, { ...input, content: '另一份', images: [] })
  assert.equal(second.folder, '帖子 示例（2）')
  assert.equal(await readFile(join(root, first.folder, '内容.md'), 'utf8'), input.content)
  assert.equal(await readFile(join(root, second.folder, '内容.md'), 'utf8'), '另一份')
}))

test('保存原帖正文和全部原图，来源链接不包含临时访问参数', () => withRoot(async root => {
  const { exportOriginalPost } = await import('../src/main/features/discovery/export-bundle')
  const post = { id: '12345678', title: '原帖标题', author: '作者', content: '原帖正文', imageCount: 3 }
  const indexes: number[] = []
  const result = await exportOriginalPost(root, post, async (id, index) => {
    assert.equal(id, post.id); indexes.push(index)
    return index === 1 ? null : `data:image/${index === 0 ? 'jpeg' : 'webp'};base64,aGVsbG8=`
  })
  assert.deepEqual(indexes, [0, 1, 2])
  assert.equal(result.savedImages, 2)
  assert.equal(result.failedImages, 1)
  const text = await readFile(join(root, result.folder, '内容.md'), 'utf8')
  assert.match(text, /原帖正文/)
  assert.match(text, /xiaohongshu\.com\/explore\/12345678/)
  assert.doesNotMatch(text, /xsec_token/)
  assert.deepEqual((await readdir(join(root, result.folder))).sort(), ['内容.md', '图片01.jpg', '图片03.webp'].sort())
}))
