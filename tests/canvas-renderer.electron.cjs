const { app, BrowserWindow } = require('electron')
const { readFileSync } = require('node:fs')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try {
    await win.loadURL('data:text/html,<html><body></body></html>')
    await win.webContents.executeJavaScript(readFileSync(process.argv[2], 'utf8'))
    const result = await win.webContents.executeJavaScript(`(async () => {
      const { paint, LeaferCanvasRenderer } = canvasBenchmark
      const a = document.createElement('canvas'), b = document.createElement('canvas')
      a.width = b.width = 1280; a.height = b.height = 720
      const images = new Map(), background = { color: '#ffffff', image: null, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }
      const source = document.createElement('canvas'); source.width = source.height = 32; source.getContext('2d').fillStyle = '#2670ad'; source.getContext('2d').fillRect(0, 0, 32, 32); const image = new Image(); image.src = source.toDataURL(); await image.decode(); images.set(image.src, image)
      const base = { color: '#30343b', lineWidth: 3, size: 32, text: '测试画布 ABC', duration: 2, x: .1, y: .1, w: .3, h: .15 }
      let items = [{ ...base, id: 'text', kind: 'text' }, { ...base, id: 'shape', kind: 'rect', x: .2, y: .15, fillColor: '#e5e5e5', opacity: .8 }, { ...base, id: 'arrow', kind: 'arrow', x: .4, y: .5 }, { ...base, id: 'image', kind: 'image', x: .65, y: .2, image: image.src }]
      let ready; const wait = new Promise(resolve => { ready = resolve })
      const engine = new LeaferCanvasRenderer(1280, 720, ready)
      await Promise.race([wait, new Promise((_, reject) => setTimeout(() => reject(new Error('Leafer 未就绪')), 5000))])
      const check = label => {
        paint(a, items, images, null, null, 'none', background)
        if (!engine.render(b, items, images, background, null)) throw new Error(label + '：Leafer 未绘制')
        const left = a.getContext('2d').getImageData(0, 0, 1280, 720).data, right = b.getContext('2d').getImageData(0, 0, 1280, 720).data
        let difference = 0, max = 0; for (let i = 0; i < left.length; i++) { const delta = Math.abs(left[i] - right[i]); if (delta > 4) difference++; max = Math.max(max, delta) }
        if (difference > 1500) { const indices = []; for (let i = 0; i < left.length && indices.length < 5; i += 4) if (Math.abs(left[i] - right[i]) > 4) indices.push([i / 4 % 1280, Math.floor(i / 4 / 1280), left[i], right[i]]); throw new Error(label + '：有 ' + difference + ' 个颜色分量不同，最大差异 ' + max + ' ' + JSON.stringify(indices)) }
      }
      check('初始画面')
      const unselected = b.getContext('2d').getImageData(0, 0, 1280, 720).data
      if (!engine.render(b, items, images, background, 'text')) throw new Error('选中时未绘制')
      const selectedPixels = b.getContext('2d').getImageData(0, 0, 1280, 720).data
      if (selectedPixels.every((value, i) => value === unselected[i])) throw new Error('选框未显示')
      if (!engine.render(b, items, images, background, null)) throw new Error('取消选中时未绘制')
      const deselected = b.getContext('2d').getImageData(0, 0, 1280, 720).data
      if (!deselected.every((value, i) => value === unselected[i])) throw new Error('取消选中后画布内容发生变化')
      items = items.map(item => item.id === 'text' ? { ...item, x: .2317, y: .3753 } : item); check('移动文字')
      items = items.map(item => item.id === 'text' ? { ...item, text: '修改后的中文', w: .4 } : item); check('编辑文字')
      items = [items[2], items[1], items[0], items[3]]; check('调整图层')
      items = items.filter(item => item.id !== 'shape'); check('删除图形')
      engine.destroy(); return 'Leafer 静态渲染与原画布的像素差异在容许范围内'
    })()`)
    console.log(result); win.destroy(); app.exit(0)
  } catch (error) { console.error(error); win.destroy(); app.exit(1) }
})
