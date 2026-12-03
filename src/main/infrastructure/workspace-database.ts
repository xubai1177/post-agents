import Database from 'better-sqlite3'
import { join } from 'node:path'
import { closeSync, lstatSync, openSync } from 'node:fs'

/** The database belongs to one workspace; callers close it after each operation. */
export const workspaceDatabaseFilename = '.linggao.sqlite'

export function openWorkspaceDatabase(root: string): Database.Database {
  if (!root) throw new Error('请先打开工作区。')
  const path = join(root, workspaceDatabaseFilename)
  try { closeSync(openSync(path, 'wx', 0o600)) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  const info = lstatSync(path)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('工作区数据库文件无效。')
  const database = new Database(path, { fileMustExist: true })
  try {
    database.pragma('foreign_keys = ON')
    database.pragma('busy_timeout = 5000')
    const version = database.pragma('user_version', { simple: true })
    if (typeof version !== 'number' || version > 5) throw new Error('工作区数据库版本不受支持，请使用较新版本的应用。')
    if (version === 0) {
      database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS migration_state (
            name TEXT PRIMARY KEY NOT NULL,
            completed_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS topic_records (
            kind TEXT NOT NULL CHECK(kind IN ('batch', 'article_task', 'topic_run', 'canvas_task')),
            position INTEGER NOT NULL CHECK(position >= 0),
            payload TEXT NOT NULL CHECK(json_valid(payload)),
            PRIMARY KEY(kind, position)
          );
          PRAGMA user_version = 1;
        `)
      })()
    }
    if (version < 2) {
      database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS workspace_index (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            payload TEXT NOT NULL CHECK(json_valid(payload))
          );
          PRAGMA user_version = 2;
        `)
      })()
    }
    if (version < 3) {
      database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS canvas_generation_records (
            id TEXT PRIMARY KEY NOT NULL,
            updated_at TEXT NOT NULL,
            payload TEXT NOT NULL CHECK(json_valid(payload))
          );
          CREATE INDEX IF NOT EXISTS canvas_generation_updated ON canvas_generation_records(updated_at DESC, id);
          PRAGMA user_version = 3;
        `)
      })()
    }
    if (version < 4) {
      database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS canvas_projects (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            revision TEXT NOT NULL,
            payload TEXT NOT NULL CHECK(json_valid(payload))
          );
          CREATE INDEX IF NOT EXISTS canvas_projects_updated ON canvas_projects(updated_at DESC, id);
          PRAGMA user_version = 4;
        `)
      })()
    }
    if (version < 5) {
      database.transaction(() => {
        database.exec(`
          CREATE TABLE IF NOT EXISTS canvas_voice_records (
            project_id TEXT NOT NULL REFERENCES canvas_projects(id) ON DELETE CASCADE,
            panel_id TEXT NOT NULL,
            digest TEXT NOT NULL,
            payload TEXT NOT NULL CHECK(json_valid(payload)),
            PRIMARY KEY(project_id, panel_id, digest)
          );
          PRAGMA user_version = 5;
        `)
      })()
    }
    return database
  } catch (error) {
    database.close()
    throw error
  }
}
