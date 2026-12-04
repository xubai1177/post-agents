const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const Database = require('better-sqlite3')

test('Electron MCP 创建工程并生成本地配音', { skip: process.platform !== 'darwin', timeout: 180000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'linggao-mcp-live-'))
  const env = { ...process.env, LINGGAO_WORKSPACE: root }; delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [process.cwd(), '--canvas-mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = createInterface({ input: child.stdout })
  let next = 0, diagnostic = ''
  const pending = new Map()
  child.stderr.on('data', chunk => { diagnostic += chunk.toString() })
  child.on('exit', code => { for (const { reject } of pending.values()) reject(new Error(`Electron 已退出 (${code}): ${diagnostic}`)); pending.clear() })
  lines.on('line', line => { const reply = JSON.parse(line); const callback = pending.get(reply.id); if (callback) { pending.delete(reply.id); callback.resolve(reply) } })
  const call = (method, params) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`) })
  const tool = async (name, args) => { const reply = await call('tools/call', { name, arguments: args }); assert.ok(!reply.error, JSON.stringify(reply.error)); assert.ok(!reply.result.isError, reply.result.content[0].text); return JSON.parse(reply.result.content[0].text) }
  try {
    assert.equal((await call('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18')
    const available = await tool('get_canvas_generation_options', { search: 'Vivi', limit: 2 })
    assert.ok(available.voices.some(voice => voice.id === 'zh_female_vv_uranus_bigtts'))
    const withImage = process.env.LINGGAO_MCP_LIVE_IMAGE === '1'
    const storyboard = { title: 'MCP 语音测试', scenes: [{ focus: '第一幕', layout: withImage ? 'image-single' : 'list', beats: [{ narration: '这是画布语音测试。', sticker: withImage ? '一只手绘风格的小咖啡杯，白色背景' : '', elements: [{ type: 'text', text: '测试' }] }] }] }
    const created = await tool('create_canvas_project', { storyboard, ratio: 'vertical', voice: { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 } })
    let result
    for (let i = 0; i < (withImage ? 600 : 100); i++) {
      result = await tool('get_canvas_generation_status', { jobId: created.jobId })
      if (result.status !== 'running') break
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    assert.equal(result.status, 'complete', JSON.stringify(result))
    assert.equal(result.voice[0].state, 'ready', JSON.stringify(result))
    if (withImage) assert.equal(result.pendingImages, 0, JSON.stringify(result))
    const db = new Database(join(root, '.linggao.sqlite'), { readonly: true })
    try {
      const row = db.prepare('SELECT payload FROM canvas_projects WHERE id = ?').get(result.projectId)
      const project = JSON.parse(row.payload)
      assert.equal(project.panels[0].ratio, 'vertical')
      assert.equal(project.panels[0].narration, storyboard.scenes[0].beats[0].narration)
    } finally { db.close() }
  } finally { child.stdin.end(); child.kill(); rmSync(root, { recursive: true, force: true }) }
})
