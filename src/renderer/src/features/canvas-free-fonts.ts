/** Bundled SIL OFL fonts; the original license files are shipped in canvas-font-licenses. */
export const freeCanvasFonts = [
  { name: 'Linggao Ma Shan Zheng', label: '马善政楷体', description: '书写 · 楷体' },
  { name: 'Linggao ZCOOL XiaoWei', label: '站酷小薇体', description: '古雅 · 宋体' },
  { name: 'Linggao ZCOOL KuaiLe', label: '站酷快乐体', description: '活泼 · 标题' },
  { name: 'Linggao Long Cang', label: '龙藏体', description: '自然 · 手写' },
  { name: 'Linggao Zhi Mang Xing', label: '志莽行书', description: '洒脱 · 行书' },
  { name: 'Linggao Liu Jian Mao Cao', label: '刘建毛草', description: '笔墨 · 草书' }
] as const

export async function loadCanvasFonts(items: readonly { kind: string; fontFamily?: string }[]): Promise<void> {
  const names = new Set(items.filter(item => item.kind === 'text' && freeCanvasFonts.some(font => font.name === item.fontFamily)).map(item => item.fontFamily!))
  await Promise.all([...names].map(async name => {
    const loaded = await document.fonts.load(`16px ${JSON.stringify(name)}`)
    if (!loaded.length) throw new Error('内置字体加载失败，请重试。')
  }))
}
