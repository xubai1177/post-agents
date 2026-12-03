import { lstat, readFile, rm } from 'node:fs/promises'

/** Delete only a regular legacy file that still contains the data we verified. */
export async function removeVerifiedLegacyFile(path: string, expected: string): Promise<void> {
  try {
    const before = await lstat(path)
    if (!before.isFile() || before.isSymbolicLink()) return
    if (await readFile(path, 'utf8') !== expected) return
    const after = await lstat(path)
    if (after.dev === before.dev && after.ino === before.ino && after.size === before.size && after.mtimeMs === before.mtimeMs && after.ctimeMs === before.ctimeMs) await rm(path)
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

export function fieldsPreserved(source: unknown, parsed: unknown): boolean {
  if (Array.isArray(source)) return Array.isArray(parsed) && source.length === parsed.length && source.every((item, index) => fieldsPreserved(item, parsed[index]))
  if (source && typeof source === 'object') return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.entries(source).every(([key, value]) => Object.hasOwn(parsed, key) && fieldsPreserved(value, (parsed as Record<string, unknown>)[key]))
  return source === parsed
}
