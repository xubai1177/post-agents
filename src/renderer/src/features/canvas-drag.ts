type Bounds = { x: number; y: number; w: number; h: number }
type Point = { x: number; y: number }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** Resolve a pointer position against the geometry captured at the start of a drag. */
export function canvasDragBounds(item: Bounds, point: Point, offset: Point, resize: boolean): Bounds {
  return resize
    ? { x: item.x, y: item.y, w: clamp(point.x - item.x, .03, 1 - item.x), h: clamp(point.y - item.y, .03, 1 - item.y) }
    : { x: clamp(point.x - offset.x, 0, 1 - item.w), y: clamp(point.y - offset.y, 0, 1 - item.h), w: item.w, h: item.h }
}
