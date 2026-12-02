import type { CanvasCaption } from './canvas-playback'

/** Split display captions without changing the audio. Times within each original clip are estimates. */
export function splitDisplayCaptions(captions: readonly CanvasCaption[], limit = 20): CanvasCaption[] {
  return captions.flatMap(caption => {
    const chars = Array.from(caption.text)
    if (chars.length <= limit) return [caption]
    const parts: string[] = []
    let offset = 0
    while (offset < chars.length) {
      let end = Math.min(offset + limit, chars.length)
      if (end < chars.length) {
        const candidates = chars.slice(offset, end).map((char, index) => /[，,、；;：:。！？!?\s]/u.test(char) ? offset + index + 1 : -1).filter(index => index >= offset + Math.floor(limit / 2))
        if (candidates.length) end = candidates[candidates.length - 1]
        else if (/[A-Za-z0-9.]/.test(chars[end - 1]) && /[A-Za-z0-9.]/.test(chars[end])) {
          let boundary = end
          while (boundary > offset && /[A-Za-z0-9.]/.test(chars[boundary - 1])) boundary--
          if (boundary > offset) end = boundary
          else while (end < chars.length && /[A-Za-z0-9.]/.test(chars[end])) end++
        }
      }
      parts.push(chars.slice(offset, end).join('')); offset = end
    }
    let consumed = 0
    return parts.map(text => {
      const start = caption.start + caption.duration * consumed / chars.length
      consumed += Array.from(text).length
      const end = caption.start + caption.duration * consumed / chars.length
      return { text, start, duration: end - start }
    })
  })
}
