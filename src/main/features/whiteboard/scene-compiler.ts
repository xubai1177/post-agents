import { solveLayout, type LayoutItem, type LayoutBox } from './layout-solver'
import { canvasImageLayoutCell, isCanvasImageLayout } from '../../../shared/canvas-image-layout'
import { whiteboardFonts, defaultWhiteboardFont } from '../../../shared/whiteboard-fonts'
import type { WhiteboardFontId } from '../../../shared/whiteboard-fonts'
import type { StoryboardElement, StoryboardRelation, SceneLayout, StickerPosition } from '../../../shared/whiteboard'

interface Box { x: number; y: number; w: number; h: number }
interface ImageData { dataURL: string; width: number; height: number }
export interface CompileBeat { elements: StoryboardElement[]; image?: ImageData; start: number; duration: number; cues?: number[]; stickerCue?: number; stickerPosition?: StickerPosition }
export interface CompileScene { titleFont?: WhiteboardFontId; focus: string; layout: SceneLayout; beats: CompileBeat[]; relations?: StoryboardRelation[] }
type ShapeType = 'rectangle' | 'ellipse' | 'text' | 'image' | 'line' | 'arrow'
interface RenderElement { id: string; type: ShapeType; x: number; y: number; width: number; height: number; strokeColor: string; backgroundColor: string; fillStyle: string; strokeWidth: number; strokeStyle: string; roughness: number; opacity: number; seed: number; roundness: { type: number } | null; text?: string; fontFamily?: string; fontSize?: number; lineHeight?: number; textAlign?: string; textEmphasis?: StoryboardElement['emphasis']; fitText?: boolean; fileId?: string; points?: number[][]; endArrowhead?: string | null; startArrowhead?: string | null }
const ink: Record<string, string> = { ink: '#1e1e1e', green: '#2f9e44', blue: '#1971c2', red: '#e03131', orange: '#f08c00' }
const fill: Record<string, string> = { ink: '#e9ecef', green: '#b2f2bb', blue: '#a5d8ff', red: '#ffc9c9', orange: '#ffec99' }

/** Compile only trusted, validated storyboard data into the skill's rendering primitives. */
export function compileScene(scene: CompileScene, ratio: 'landscape' | 'vertical' = 'landscape', options?: { showTitle?: boolean; canvasTypography?: boolean }) {
  const vertical = ratio === 'vertical', aspectScale = vertical ? (9 / 16) / (16 / 9) : 1
  const elements: RenderElement[] = [], beatOf: number[] = [], cueOf: (number | null)[] = [], groupOf: (string | null)[] = [], files: Record<string, { dataURL: string }> = {}
  let activeCue: number | null = null, activeGroup: string | null = null, activeFont = defaultWhiteboardFont as string
  const add = (beat: number, type: ShapeType, box: Box, options: Partial<RenderElement> = {}) => {
    const id = `e${elements.length}`, color = options.strokeColor ?? ink.ink
    elements.push({ id, type, x: box.x, y: box.y, width: box.w, height: box.h, strokeColor: color, backgroundColor: 'transparent', fillStyle: 'hachure', strokeWidth: 3, strokeStyle: 'solid', roughness: 1, opacity: 100, seed: elements.length * 9173 + 27, roundness: null, ...options }); beatOf.push(beat); cueOf.push(activeCue); groupOf.push(activeGroup)
  }
  const text = (beat: number, value: string, box: Box, color: string, size = 44, align: 'left' | 'center' = 'left') => {
    if (!value.trim()) return
    const length = Math.max(1, [...value].length), fontSize = Math.max(10, Math.min(size, box.h / 1.3, box.w / length * 1.05))
    add(beat, 'text', box, { text: value, fontFamily: activeFont, strokeColor: color, fontSize, lineHeight: 1.25, textAlign: align, roughness: 0 })
  }
  const hasImages = scene.beats.some(beat => !!beat.image)
  const beatHasImage = (index: number) => !!scene.beats[index].image
  const imageBeats = scene.beats.map((beat, index) => beat.image ? index : -1).filter(index => index >= 0)
  const hasExplicitPositions = scene.beats.some(beat => !!beat.stickerPosition || beat.elements.some(element => element.x !== undefined))
  const imageTemplate = isCanvasImageLayout(scene.layout)
  const textGroups = scene.beats.map((beat, bi) => beat.elements.map((element, ei) => ({ element, id: `element:${bi}:${ei}` }))).filter(group => group.length > 0)
  const orderedText = textGroups.flat()
  const comparisonGroups = scene.layout === 'columns' && orderedText.length === 2 ? orderedText.map(item => [item]) : textGroups
  const comparison = scene.layout === 'columns' && comparisonGroups.length >= 2 && comparisonGroups.every(group => group.length <= 2)
  const textLayout = options?.canvasTypography && !hasImages && !scene.relations?.length
    && ['list', 'columns', 'spotlight'].includes(scene.layout) && orderedText.length >= 1 && (comparison || orderedText.length <= 6)
    && orderedText.every(({ element }) => element.type === 'text')
  const textBoxes = new Map<string, Box>()
  const displaySizes = new Map<string, number>()
  if (textLayout) {
    const groups = comparison ? comparisonGroups : orderedText.map(item => [item])
    const columnCount = comparison && !vertical ? 2 : 1
    const rowCount = Math.ceil(groups.length / columnCount)
    const width = columnCount === 2 ? 715 : 1520
    const columnGap = 170
    const rowHeight = Math.min(comparison ? 255 : vertical ? 216 : 196, 570 / rowCount)
    const top = 520 - rowHeight * rowCount / 2
    const displaySize = rowCount > 3 && !comparison ? 64 : comparison ? (vertical ? 136 : 103) : (vertical ? 145 : rowCount === 1 ? 122 : 96)
    groups.forEach((group, index) => {
      const row = Math.floor(index / columnCount), column = index % columnCount
      const inRow = Math.min(columnCount, groups.length - row * columnCount)
      const x = (1920 - inRow * width - (inRow - 1) * columnGap) / 2 + column * (width + columnGap)
      const height = (rowHeight - 16) / group.length
      group.forEach(({ id }, indexInGroup) => {
        textBoxes.set(id, { x, y: top + row * rowHeight + indexInGroup * height, w: width, h: height - (group.length > 1 ? 12 : 0) })
        displaySizes.set(id, group.length > 1 && indexInGroup === 0 ? displaySize * .68 : displaySize)
      })
    })
  }
  const geometry = (bi: number, ei: number): { item: Box; image: Box } => {
    const n = scene.beats.length, count = scene.beats[bi].elements.length
    if (imageTemplate) {
      const index = Math.max(0, imageBeats.indexOf(bi)), countImages = imageBeats.length
      const cell = canvasImageLayoutCell(isCanvasImageLayout(scene.layout) ? scene.layout : 'image-single', index, vertical)
      const labels = Math.max(1, count), labelHeight = Math.min(45, 110 / labels), reserve = count ? labelHeight * count + 10 : 0
      return { image: { ...cell, h: cell.h - reserve }, item: { x: cell.x, y: cell.y + cell.h - reserve + ei * labelHeight, w: cell.w, h: labelHeight - 4 } }
    }
    if (scene.layout === 'story') {
      const imageIndex = imageBeats.indexOf(bi), secondaryCount = Math.max(1, imageBeats.length - 1)
      const elementIndex = scene.beats.slice(0, bi).reduce((sum, beat) => sum + beat.elements.length, 0) + ei
      if (vertical) {
        const main = { x: 130, y: 205, w: 1660, h: imageBeats.length > 1 ? 330 : 550 }
        const secondaryHeight = 200 / secondaryCount
        const secondary = { x: 260, y: 570 + Math.max(0, imageIndex - 1) * secondaryHeight, w: 1400, h: secondaryHeight - 14 }
        return { image: imageIndex <= 0 ? main : secondary, item: { x: 250, y: 810 + elementIndex * 44, w: 1420, h: 40 } }
      }
      const main = imageBeats.length > 1 ? { x: 120, y: 205, w: 1110, h: 585 } : { x: 200, y: 205, w: 1520, h: 585 }
      const secondaryHeight = 470 / secondaryCount
      const secondary = { x: 1330, y: 230 + Math.max(0, imageIndex - 1) * secondaryHeight, w: 410, h: secondaryHeight - 18 }
      return { image: imageIndex <= 0 ? main : secondary, item: { x: imageBeats.length > 1 ? 1250 : 400, y: 760 + elementIndex * 48, w: imageBeats.length > 1 ? 500 : 1120, h: 44 } }
    }
    if (vertical && scene.layout !== 'concentric' && scene.layout !== 'diagram') {
      const row = 715 / n, top = 190 + bi * row, gap = 12
      const available = row - gap * 2, imageHeight = beatHasImage(bi) ? Math.min(260, available * .58) : 0
      const contentHeight = available - (imageHeight ? imageHeight + gap : 0)
      const itemHeight = Math.min(64, contentHeight / Math.max(count, 1))
      const textTop = top + gap + (imageHeight ? imageHeight + gap : (available - itemHeight * count) / 2)
      return { item: { x: 180, y: textTop + ei * itemHeight, w: 1560, h: Math.max(20, itemHeight - 5) }, image: { x: 180, y: top + gap, w: 1560, h: Math.max(20, imageHeight) } }
    }
    if (vertical && scene.layout === 'concentric') {
      const radii = n === 2 ? [55, 160] : [40, 100, 160], r = radii[bi]
      return { item: ei === 0 ? { x: 700, y: bi === 0 ? 375 : 390-r+8, w: 520, h: 35 } : { x: 140, y: 595+bi*100+(ei-1)*42, w: 1060, h: 36 }, image: { x: 1250, y: 590+bi*100, w: 500, h: 80 } }
    }
    if (scene.layout === 'spotlight') {
      const top=hasImages?(n===1?260:n===2?215:200):(n===1?470:n===2?410:340), spacing=n===3?140:170, itemHeight=n===3?60:78, itemGap=n===3?64:82
      const gap=60,w=Math.min(440,(1440-gap*(n-1))/n),start=960-(n*w+(n-1)*gap)/2
      return { item:{x:200,y:top+bi*spacing+ei*itemGap,w:1520,h:itemHeight},image:{x:start+bi*(w+gap),y:n===3?650:570,w,h:n===3?240:310} }
    }
    if (scene.layout === 'concentric') {
      const radii = n === 2 ? [160, 305] : [115, 210, 305], r = radii[bi]
      return { item: ei === 0 ? { x: 530, y: bi === 0 ? 510 : 550-r+30, w: 240, h: 60 } : { x: 1050, y: 235+bi*220+(ei-1)*58, w: 490, h: 52 }, image: { x: 1570, y: 220+bi*220, w: 225, h: 200 } }
    }
    if (vertical && scene.layout === 'diagram') {
      const total = scene.beats.reduce((sum, beat) => sum + beat.elements.length, 0)
      const index = scene.beats.slice(0, bi).reduce((sum, beat) => sum + beat.elements.length, 0) + ei
      const cols = Math.min(2, total), rows = Math.ceil(total / cols), gap = 30
      const width = (1480 - gap * (cols - 1)) / cols
      const availableHeight = hasImages ? 450 : 620, rowHeight = availableHeight / rows
      const row = Math.floor(index / cols), col = index % cols, count = Math.min(cols, total - row * cols)
      const x = 220 + (cols - count) * (width + gap) / 2 + col * (width + gap)
      const h = Math.min(70, rowHeight - 12)
      const imageCols = Math.min(2, n), imageRows = Math.ceil(n / imageCols), imageWidth = (1480 - 30 * (imageCols - 1)) / imageCols
      return { item: { x, y: 205 + row * rowHeight + (rowHeight - h) / 2, w: width, h }, image: { x: 220 + (bi % imageCols) * (imageWidth + 30), y: 675 + Math.floor(bi / imageCols) * (210 / imageRows), w: imageWidth, h: 210 / imageRows - 12 } }
    }
    if (scene.layout === 'diagram') {
      const total = scene.beats.reduce((a,b) => a+b.elements.length,0), index = scene.beats.slice(0,bi).reduce((a,b) => a+b.elements.length,0)+ei
      const cols = vertical ? Math.min(2,total) : total<=3?total:total<=9?3:4, rows=Math.ceil(total/cols), cellW=(1240-100*(cols-1))/cols, cellH=(660-55*(rows-1))/rows
      const row=Math.floor(index/cols), col=index%cols, inRow=Math.min(cols,total-row*cols), offset=(cols-inRow)*(cellW+100)/2, h=Math.min(110,cellH)
      return { item: { x:(hasImages?105:340)+offset+col*(cellW+100), y:210+row*(cellH+55)+(cellH-h)/2, w:cellW, h }, image:{x:1430+(bi%2)*175,y:230+Math.floor(bi/2)*300,w:165,h:250} }
    }
    if (scene.layout === 'columns' || scene.layout === 'steps') {
      const steps=scene.layout==='steps', gap=steps?40:30, w=(1720-gap*(n-1))/n, left=100+bi*(w+gap), h=Math.min(steps?84:92,(steps?300:390)/Math.max(count,1))
      return { item:{x:left+22,y:(hasImages?570:550-count*h/2)+ei*h,w:w-44,h:h-10}, image:{x:left+35,y:225,w:w-70,h:300} }
    }
    const row=700/n,h=Math.min(82,(row-20)/Math.max(count,1)),top=205+bi*row,contentHeight=count*h
    return { item:{x:210,y:top+(row-contentHeight)/2+ei*h,w:780,h:h-8},image:{x:1060,y:top+10,w:540,h:row-20} }
  }
  const layoutItems: LayoutItem[] = []
  const protectedAreas = scene.layout === 'concentric' ? [{ id:'region', box:vertical ? { x:454,y:230,w:1012,h:320 } : { x:345,y:245,w:610,h:610 } }] : []
  scene.beats.forEach((beat,bi) => {
    if (beat.image) {
      const area=!imageTemplate && beat.stickerPosition?{x:100+beat.stickerPosition.x*17.2,y:190+beat.stickerPosition.y*7.15,w:beat.stickerPosition.width*17.2,h:beat.stickerPosition.height*7.15}:geometry(bi,0).image
      const effectiveWidth=beat.image.width/aspectScale, scale=Math.min(area.w/effectiveWidth,area.h/beat.image.height),w=effectiveWidth*scale,h=beat.image.height*scale
      layoutItems.push({id:`image:${bi}`,box:{x:area.x+(area.w-w)/2,y:area.y+(area.h-h)/2,w,h},fixed:!imageTemplate && !!beat.stickerPosition,kind:'image',group:`beat:${bi}`})
    }
    beat.elements.forEach((el,ei) => {
      const explicit=!imageTemplate && el.x!==undefined && el.y!==undefined && el.width!==undefined && el.height!==undefined
      const displayBox = explicit ? undefined : textBoxes.get(`element:${bi}:${ei}`)
      let box: LayoutBox = displayBox ?? (explicit ? {x:100+el.x!*17.2,y:190+el.y!*7.15,w:el.width!*17.2,h:el.height!*7.15}:geometry(bi,ei).item)
      const regionLabel=scene.layout==='concentric' && ei===0
      if (!displayBox && !explicit && el.type==='text' && !regionLabel) {
        const centered=vertical||imageTemplate||scene.layout==='story'||scene.layout==='spotlight'||scene.layout==='columns'||scene.layout==='steps'
        const targetSize=scene.layout==='spotlight'?(bi===0&&ei===0?76:56):centered?48:50
        const size=Math.max(10,Math.min(targetSize,box.h/1.3,box.w/Math.max(1,[...el.text].length)*1.05))
        const width=Math.min(box.w,Math.max(size,[...el.text].reduce((sum,ch)=>sum+(/[\u2e80-\u9fff]/.test(ch)?size:size*.6),0))+24)
        box={...box,x:centered?box.x+(box.w-width)/2:box.x,w:width}
      }
      layoutItems.push({id:`element:${bi}:${ei}`,box,fixed:explicit||regionLabel,kind:el.type==='text'?'text':'shape',protectedRegion:regionLabel?'region':undefined,group:`beat:${bi}`})
    })
  })
  // Treat each list beat as a visual group and share column axes across beats.
  // Custom coordinates remain authoritative; the solver handles any remaining collisions.
  if (!textLayout && !vertical && scene.layout === 'list' && layoutItems.every(item => !item.fixed)) {
    const labels=layoutItems.filter(item => item.id.startsWith('element:')), pictures=layoutItems.filter(item => item.kind==='image')
    const labelWidth=Math.max(0,...labels.map(item=>item.box.w)), imageWidth=Math.max(0,...pictures.map(item=>item.box.w)), gap=pictures.length ? 110 : 0
    const left=960-(labelWidth+gap+imageWidth)/2
    for (const item of labels) item.box.x=left
    for (const item of pictures) item.box.x=left+labelWidth+gap+(imageWidth-item.box.w)/2
  }
  const layout = solveLayout(layoutItems, protectedAreas)
  const boxFor = (bi: number, ei: number): Box => layout.boxes[`element:${bi}:${ei}`]
  // Back-to-front drawing order preserves inner rings while beatOf keeps their animation time.
  if (scene.layout === 'concentric') for (let bi=scene.beats.length-1;bi>=0;bi--) {
    activeCue = scene.beats[bi].elements[0].cue ?? null
    const r=(vertical ? (scene.beats.length===2?[55,160]:[40,100,160]) : (scene.beats.length===2?[160,305]:[115,210,305]))[bi], key=scene.beats[bi].elements[0].color ?? (bi===0?'blue':'green')
    add(bi,'ellipse',vertical ? {x:960-r/aspectScale,y:390-r,w:r*2/aspectScale,h:r*2} : {x:650-r,y:550-r,w:r*2,h:r*2},{strokeColor:ink[key],backgroundColor:fill[key],fillStyle:bi===0?'solid':'hachure',strokeWidth:4})
  }
  activeGroup = null
  activeCue = 0
  activeFont = scene.titleFont ? whiteboardFonts[scene.titleFont] : defaultWhiteboardFont
  if (options?.showTitle !== false) text(0,scene.focus,{x:105,y:60,w:1450,h:100},ink.green,76)
  scene.beats.forEach((beat,bi) => {
    activeGroup = null
    activeCue = 0
    if (bi > 0 && scene.layout === 'columns' && !textLayout && !hasExplicitPositions && (beat.image || beat.elements.length > 0)) {
      const gap=30, width=(1720-gap*(scene.beats.length-1))/scene.beats.length, x=100+bi*(width+gap)-gap/2, y=190+bi*715/scene.beats.length
      if (vertical) add(bi,'line',{x:250,y,w:1420,h:0},{strokeColor:'#868e96',strokeStyle:'dashed',strokeWidth:2,points:[[0,0],[1420,0]]})
      else add(bi,'line',{x,y:210,w:0,h:690},{strokeColor:'#868e96',strokeStyle:'dashed',strokeWidth:2,points:[[0,0],[0,690]]})
    }
    if (bi > 0 && scene.layout === 'steps' && !hasExplicitPositions && (beat.image || beat.elements.length > 0)) {
      const gap=40,width=(1720-gap*(scene.beats.length-1))/scene.beats.length,x=100+bi*(width+gap)-gap+4
      if (vertical) { const y=190+bi*715/scene.beats.length-10; add(bi,'arrow',{x:960,y,w:0,h:20},{strokeColor:ink.green,points:[[0,0],[0,20]],endArrowhead:'arrow'}) }
      else add(bi,'arrow',{x,y:500,w:gap-8,h:0},{strokeColor:ink.green,points:[[0,0],[gap-8,0]],endArrowhead:'arrow'})
    }
    const fileId=`image${bi}`
    activeCue = beat.stickerCue ?? null
    if (beat.image) { files[fileId]={dataURL:beat.image.dataURL};add(bi,'image',layout.boxes[`image:${bi}`],{fileId,roughness:0}) }
    beat.elements.forEach((el,ei) => {
      activeGroup = `element:${bi}:${ei}`
      activeFont = el.font ? whiteboardFonts[el.font] : defaultWhiteboardFont
      activeCue = el.cue ?? null
      const box=boxFor(bi,ei),color=ink[el.color??'ink'], bg=fill[el.color??'blue']
      if(el.type==='text' || (scene.layout==='concentric' && ei===0)) {
        const centered=vertical || imageTemplate || scene.layout==='story' || (scene.layout==='concentric' && ei===0) || scene.layout==='spotlight' || ((scene.layout==='columns' || scene.layout==='steps') && el.x===undefined)
        const targetSize=scene.layout==='spotlight'?(bi===0&&ei===0?76:56):centered?48:50
        if (options?.canvasTypography && el.type === 'text') {
          const displaySize = displaySizes.get(`element:${bi}:${ei}`)
          const isDisplay = displaySize !== undefined
          const size = displaySize ?? Math.min(targetSize, box.h / 1.3, box.w / Math.max(1, [...el.text].length) * 1.05)
          const displayColor = { ink: '#29231e', green: '#21663a', blue: '#174b84', red: '#a1252d', orange: '#8a4814' }
          add(bi, 'text', box, {
            text: el.text, fontFamily: activeFont, strokeColor: isDisplay ? displayColor[el.color ?? 'ink'] : color,
            fontSize: Math.max(10, size), lineHeight: isDisplay ? 1.2 : 1.25, textAlign: isDisplay || centered ? 'center' : 'left',
            textEmphasis: el.emphasis, fitText: isDisplay || undefined, roughness: 0
          })
          return
        }
        const fontSize=Math.max(10,Math.min(targetSize,box.h/1.3,box.w/Math.max(1,[...el.text].length)*1.05))
        const measured=Math.min(box.w,Math.max(fontSize,[...el.text].reduce((sum,ch)=>sum+(/[\u2e80-\u9fff]/.test(ch)?fontSize:fontSize*.6),0)))
        const markWidth=Math.min(box.w,measured+16),markHeight=Math.min(box.h,fontSize*1.2),markX=centered?box.x+(box.w-markWidth)/2:box.x
        if(el.emphasis==='highlight') add(bi,'rectangle',{x:markX,y:box.y+markHeight*.47,w:markWidth,h:Math.max(8,markHeight*.4)},{strokeColor:'#ffec99',backgroundColor:'#ffec99',fillStyle:'solid',roughness:1.2,opacity:80,strokeWidth:2})
        text(bi,el.text,box,color,targetSize,centered?'center':'left')
        if(el.emphasis==='circle') add(bi,'ellipse',{x:markX,y:box.y,w:markWidth,h:markHeight},{strokeColor:color,strokeWidth:3})
        if(el.emphasis==='underline') {const length=markWidth,count=Math.max(2,Math.ceil(length/16)+1),points=Array.from({length:count},(_,n)=>{const x=n*length/(count-1);return [x,4+Math.sin(x/12)*4]});add(bi,'line',{x:markX,y:box.y+Math.max(0,markHeight-8),w:length,h:8},{strokeColor:color,strokeWidth:3,points,roundness:{type:2}})}
      }
      else if(el.type==='box'||el.type==='circle') {
        add(bi,el.type==='box'?'rectangle':'ellipse',box,{strokeColor:color,backgroundColor:bg,roundness:el.type==='box'?{type:3}:null})
        text(bi,el.text,{x:box.x+12,y:box.y+box.h*.23,w:Math.max(1,box.w-24),h:box.h*.55},color,48,'center')
      } else {
        const w=Math.min(105,box.w*.22),y=box.y+box.h/2
        add(bi,'arrow',{x:box.x,y,w,h:0},{strokeColor:color,points:[[0,0],[w,0]],endArrowhead:'arrow'})
        text(bi,el.text,{x:box.x+w+15,y:box.y,w:Math.max(1,box.w-w-15),h:box.h},color)
      }
    })
  })
  for (const [relationIndex, rel] of (scene.relations ?? []).entries()) {
    activeGroup = `relation:${relationIndex}`
    activeFont = rel.font ? whiteboardFonts[rel.font] : defaultWhiteboardFont
    activeCue = rel.from.beat === rel.to.beat ? Math.max(scene.beats[rel.from.beat].elements[rel.from.element].cue ?? 0, scene.beats[rel.to.beat].elements[rel.to.element].cue ?? 0) : scene.beats[Math.max(rel.from.beat, rel.to.beat)].elements[rel.from.beat > rel.to.beat ? rel.from.element : rel.to.element].cue ?? null
    const a=boxFor(rel.from.beat,rel.from.element), b=boxFor(rel.to.beat,rel.to.element), ac={x:a.x+a.w/2,y:a.y+a.h/2},bc={x:b.x+b.w/2,y:b.y+b.h/2}, dx=bc.x-ac.x,dy=bc.y-ac.y
    const bound=(box:Box)=>Math.min(Math.abs(dx)<.001?Infinity:box.w/2/Math.abs(dx),Math.abs(dy)<.001?Infinity:box.h/2/Math.abs(dy))
    const first=bound(a),last=1-bound(b);if(!Number.isFinite(first)||first>=last)continue
    const x1=ac.x+dx*first,y1=ac.y+dy*first,x2=ac.x+dx*last,y2=ac.y+dy*last,bi=Math.max(rel.from.beat,rel.to.beat), color=ink[rel.color??'green']
    const others=scene.beats.flatMap((beat,i)=>beat.elements.map((_,j)=>({beat:i,element:j}))).filter(ref=>!(ref.beat===rel.from.beat&&ref.element===rel.from.element)&&!(ref.beat===rel.to.beat&&ref.element===rel.to.element)).map(ref=>boxFor(ref.beat,ref.element))
    const obstructed=others.some(box=>Array.from({length:79},(_,i)=>(i+1)/80).some(f=>{const x=x1+(x2-x1)*f,y=y1+(y2-y1)*f;return x>box.x-8&&x<box.x+box.w+8&&y>box.y-8&&y<box.y+box.h+8}))
    const reverse=(scene.relations??[]).some(other=>other!==rel&&other.from.beat===rel.to.beat&&other.from.element===rel.to.element&&other.to.beat===rel.from.beat&&other.to.element===rel.from.element)
    const fromOrder=rel.from.beat*8+rel.from.element,toOrder=rel.to.beat*8+rel.to.element
    let route=[[x1,y1],[x2,y2]]
    if(obstructed||(reverse&&fromOrder>toOrder)){
      const boxes=[a,b,...others], top=Math.min(...boxes.map(box=>box.y)),bottom=Math.max(...boxes.map(box=>box.y+box.h))
      if(top>=250){const y=top-45;route=[[ac.x,a.y],[ac.x,y],[bc.x,y],[bc.x,b.y]]}
      else if(bottom<=865){const y=bottom+45;route=[[ac.x,a.y+a.h],[ac.x,y],[bc.x,y],[bc.x,b.y+b.h]]}
    }
    const x=Math.min(...route.map(p=>p[0])),y=Math.min(...route.map(p=>p[1])),w=Math.max(...route.map(p=>p[0]))-x,h=Math.max(...route.map(p=>p[1]))-y
    add(bi,'arrow',{x,y,w,h},{strokeColor:color,strokeStyle:rel.style??'solid',points:route.map(p=>[p[0]-x,p[1]-y]),endArrowhead:'arrow'})
    if(rel.label){const middle=Math.floor((route.length-1)/2),p=route[middle],q=route[middle+1];text(bi,rel.label,{x:(p[0]+q[0])/2-100,y:(p[1]+q[1])/2-35,w:200,h:32},color,26,'center')}
  }
  const anchored = scene.beats.some(beat => beat.stickerCue !== undefined || beat.elements.some(element => element.cue !== undefined))
  return { elements, beatOf, groupOf, cueOf: anchored ? cueOf : undefined, files, layoutIssues: layout.issues, beats: scene.beats.map(b => [b.start,b.start+b.duration] as [number,number]), cues: scene.beats.map(b => b.cues ?? []) }
}

export function describeLayoutIssues(issues: { first: string; second: string }[]): string[] {
  const label = (id: string): string => {
    const p=id.split(':')
    if (p[0]==='image') return `节拍 ${Number(p[1])+1} 的贴纸`
    if (p[0]==='element') return `节拍 ${Number(p[1])+1} 的元素 ${Number(p[2])+1}`
    return id==='region'?'同心区域':id
  }
  return issues.map(issue=>`${label(issue.first)}与${label(issue.second)}重叠或超出可用空间，请调整自定义位置或减少内容。`)
}
