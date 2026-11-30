const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  try {
    const api = require(process.argv[2])
    api.registerWhiteboard(); await api.openCanvasWindow(process.argv[3])
    const window = BrowserWindow.getAllWindows().find(item => api.isCanvasWindow(item.webContents))
    assert.ok(window)
    const invoke = script => window.webContents.executeJavaScript(script, true)
    const item = text => ({ id: randomUUID(), kind: 'text', x: .2, y: .2, w: .4, h: .2, color: '#30343b', lineWidth: 3, size: 44, text, duration: 2 })
    const panel = (name, text) => ({ id: randomUUID(), name, items: [item(text)], background: { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' })
    const data = { version: 1, name: '路由刷新测试', panels: [panel('画布 1', '第一张'), panel('画布 2', '第二张')], assets: [], activePanel: 0, pen: 'pencil' }
    const failures = []
    window.webContents.on('console-message', (_event, _level, message) => { if (message.includes('Maximum update depth exceeded') || message.includes("Cannot read properties of undefined")) failures.push(message) })
    window.webContents.on('render-process-gone', (_event, details) => failures.push(`渲染进程退出：${details.reason}`))
    const saved = await invoke(`window.canvasApi.saveProject(null, null, ${JSON.stringify(data)})`)
    assert.equal(saved.ok, true)
    const waitFor = selector => invoke(`new Promise((resolve, reject) => { const check = () => { const node = document.querySelector(${JSON.stringify(selector)}); if (node) { observer.disconnect(); clearTimeout(timer); resolve(node.textContent) } }; const observer = new MutationObserver(check); observer.observe(document, {childList:true,subtree:true}); const timer = setTimeout(() => {observer.disconnect();reject(new Error('等待界面超时'))},10000); check() })`)
    async function reload() { const loaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve)); window.webContents.reload(); await loaded }
    await reload()
    assert.match(await waitFor('.wb-library-card'), /路由刷新测试/)
    await invoke("document.querySelector('.wb-library-card').click()")
    assert.equal(await waitFor('button[title="修改工程名称"]'), data.name)
    assert.equal(await invoke('window.location.hash'), `#whiteboard-canvas?project=${saved.value.id}`)
    await invoke(`new Promise((resolve, reject) => { const deadline = Date.now() + 10000; const check = () => { const button = document.querySelector('[aria-label="播放当前画布"]'); if (button && !button.disabled) return resolve(); if (Date.now() >= deadline) return reject(new Error('等待播放按钮超时')); setTimeout(check, 25) }; check() })`)
    await invoke(`document.querySelector('[aria-label="播放当前画布"]').click()`)
    await invoke(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
    for (let i = 0; i < 8; i++) {
      const name = i % 2 ? '画布 1' : '画布 2'
      await invoke(`Array.from(document.querySelectorAll('[aria-label="画布面板"] button')).find(button => button.textContent.trim() === ${JSON.stringify(name)}).click()`)
      await invoke(`new Promise(resolve => requestAnimationFrame(resolve))`)
      assert.equal(await waitFor('button[title="修改工程名称"]'), data.name)
    }
    assert.deepEqual(failures, [])
    await reload()
    assert.equal(await waitFor('button[title="修改工程名称"]'), data.name)
    assert.equal(await invoke('window.location.hash'), `#whiteboard-canvas?project=${saved.value.id}`)
    await invoke("Array.from(document.querySelectorAll('button')).find(button => button.textContent.includes('工程列表')).click()")
    await waitFor('.wb-library-card')
    assert.equal(await invoke('window.location.hash'), '#whiteboard-canvas')
    await reload()
    assert.match(await waitFor('.wb-library-card'), /路由刷新测试/)
    window.destroy(); console.log('画布工程路由刷新后恢复对应工程通过。'); app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
})
