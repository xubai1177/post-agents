/** Compare projects without repeatedly serializing their embedded image payloads. */
export function createCanvasFingerprint(): (value: unknown) => string {
  const images = new Map<string, number>()
  return value => JSON.stringify(value, (_key, entry: unknown) => {
    if (typeof entry !== 'string' || !entry.startsWith('data:image/png;base64,')) return entry
    let id = images.get(entry)
    if (id === undefined) { id = images.size; images.set(entry, id) }
    return { __canvasImage: id }
  })
}
