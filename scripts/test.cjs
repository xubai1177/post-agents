const { buildSync } = require('esbuild')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const dir = mkdtempSync(join(tmpdir(), 'post-agents-tests-'))
try {
  const output = join(dir, 'drafts.test.cjs')
  buildSync({ entryPoints: ['tests/drafts.test.ts', 'tests/whiteboard.test.ts', 'tests/whiteboard-builtins.test.ts', 'tests/whiteboard-volcengine.test.ts', 'tests/whiteboard-voice-preview.test.ts'], bundle: true, tsconfig: 'tsconfig.web.json', platform: 'node', format: 'cjs', jsx: 'automatic', external: ['electron', 'better-sqlite3'], outdir: dir, logLevel: 'silent' })
  const env = { ...process.env, NODE_PATH: [join(process.cwd(), 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(require('node:path').delimiter) }
  const result = spawnSync(require('electron'), ['--test', '--test-concurrency=1', output.replace('.cjs', '.js'), join(dir, 'whiteboard.test.js'), join(dir, 'whiteboard-builtins.test.js'), join(dir, 'whiteboard-volcengine.test.js'), join(dir, 'whiteboard-voice-preview.test.js'), join(process.cwd(), 'tests/canvas-visibility-caption.test.cjs'), join(process.cwd(), 'tests/topic-canvas-queue.test.cjs'), join(process.cwd(), 'tests/canvas-generation.test.cjs'), join(process.cwd(), 'tests/canvas-generation-warnings.test.cjs'), join(process.cwd(), 'tests/canvas-generation-topic.test.cjs'), join(process.cwd(), 'tests/canvas-storyboard-workflow.test.cjs'), join(process.cwd(), 'tests/canvas-sqlite-storage.test.cjs'), join(process.cwd(), 'tests/canvas-asset-file.test.cjs'), join(process.cwd(), 'tests/canvas-project.test.cjs'), join(process.cwd(), 'tests/canvas-voice.test.cjs'), join(process.cwd(), 'tests/canvas-alignment.test.cjs'), join(process.cwd(), 'tests/canvas-movie.test.cjs')], { stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally { rmSync(dir, { recursive: true, force: true }) }
