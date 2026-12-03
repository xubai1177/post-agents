import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { join } from 'node:path'

const projectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const hashPattern = /^[a-f0-9]{64}$/
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const maxBytes = 30_000_000

/** Reads only a content-addressed PNG in a single workspace project. This does not authorize a renderer. */
export async function readCanvasAssetFile(root: string, projectId: string, digest: string): Promise<Buffer> {
  if (!root || !projectIdPattern.test(projectId) || !hashPattern.test(digest)) throw new Error('白板视频：工程素材引用无效。')
  const resolvedRoot = await realpath(root)
  const parent = join(resolvedRoot, '白板画布工程'), folder = join(parent, `${projectId}-assets`), path = join(folder, `${digest}.png`)
  const directories: { path: string; dev: number; ino: number }[] = []
  for (const directory of [parent, folder]) {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) throw new Error('白板视频：工程素材目录无效。')
    directories.push({ path: directory, dev: info.dev, ino: info.ino })
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const before = await handle.stat()
    if (!before.isFile() || before.size < pngSignature.length || before.size > maxBytes) throw new Error('白板视频：工程图片文件无效。')
    const bytes = await handle.readFile(), after = await handle.stat(), current = await lstat(path)
    if (!current.isFile() || current.isSymbolicLink() || current.dev !== before.dev || current.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || bytes.length !== before.size || await realpath(path) !== path) throw new Error('白板视频：工程图片文件在读取期间发生变化。')
    for (const directory of directories) {
      const currentDirectory = await lstat(directory.path)
      if (!currentDirectory.isDirectory() || currentDirectory.isSymbolicLink() || currentDirectory.dev !== directory.dev || currentDirectory.ino !== directory.ino) throw new Error('白板视频：工程素材目录在读取期间发生变化。')
    }
    if (!bytes.subarray(0, pngSignature.length).equals(pngSignature) || createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('白板视频：工程图片文件已损坏。')
    return bytes
  } finally { await handle.close() }
}
