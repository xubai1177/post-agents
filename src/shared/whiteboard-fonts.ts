/** Font identifiers are shared by the model, persisted projects and the renderer. */
export const whiteboardFonts = {
  marker: 'Linggao LXGW Marker Gothic',
  xiaolai: 'Linggao Xiaolai',
  smiley: 'Linggao Smiley Sans',
  wenkai: 'Linggao LXGW WenKai Screen'
} as const
export type WhiteboardFontId = keyof typeof whiteboardFonts
export const defaultWhiteboardFont = whiteboardFonts.wenkai
export function isWhiteboardFontId(value: unknown): value is WhiteboardFontId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(whiteboardFonts, value)
}
