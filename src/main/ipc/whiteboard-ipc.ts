import { BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { constants } from 'node:fs'
import { lstat, open, readFile, rm, stat } from 'node:fs/promises'
import { listCanvasFonts } from '../features/whiteboard/canvas-fonts'
import { canvasVoiceSettingsSchema } from '../../shared/canvas-project'
import { upgradeDefaultWhiteboardGenerationConfig } from '../../shared/whiteboard-generation'
import { generateCanvasProject, cancelCanvasGeneration, isCanvasGenerationActive, getCanvasGenerationProgress, activeCanvasGenerationIds } from '../features/whiteboard/canvas-generate'
import { listGenerationRecords, loadGenerationRecord, newGenerationRecord, saveGenerationRecord } from '../features/whiteboard/canvas-generation-record'
import { canvasProjectMigrationWarnings, canvasProjectThumbnail, deleteCanvasProject, duplicateCanvasProject, listCanvasProjects, loadCanvasProject, saveCanvasProject } from '../features/whiteboard/canvas-project'
import { canvasPlaybackMedia, canvasPlaybackSchedule, canvasVoiceStatuses, generateCanvasVoice, previewCanvasVoice, updateCanvasCaptionTimes } from '../features/whiteboard/canvas-voice'
import { startCanvasMovie, writeCanvasMovieFrame, finishCanvasMovie, cancelCanvasMovie, revealCanvasMovie } from '../features/whiteboard/canvas-movie'
import { saveCanvasVideo } from '../features/whiteboard/canvas-export'
import { decodeCanvasAsset, generateCanvasAsset } from '../features/whiteboard/canvas-assets'
import { listLocalBackgrounds, readLocalBackground } from '../features/whiteboard/local-backgrounds'
import { isSafeCanvasVideo } from '../features/whiteboard/canvas-validation'
import { closeCanvasWindow, confirmCloseCanvasWindow, isCanvasWindow, openCanvasWindow, canvasWorkspace } from '../features/whiteboard/canvas-window'
import { getDraftsDirectory, loadSettings } from '../features/settings/settings'
import { respond } from './security'
import { validateStoryboard } from '../features/whiteboard/storyboard'
import { listVoiceConfigs, saveVoiceConfig, deleteVoiceConfig } from '../features/whiteboard/voice-config'
import { previewCloudVoice } from '../features/whiteboard/voice-preview'
import { canvasQueue } from './topics-ipc'
import { readTopicWorkspace } from '../features/topics/topic-store'
import { canvasProjectUnavailable, queuedCanvasProjects } from '../features/whiteboard/canvas-queue-view'
import { exportCanvasBackup, importCanvasBackup } from '../features/whiteboard/canvas-backup'

export function registerWhiteboard(): void {
  const safe = <T>(event: Electron.IpcMainInvokeEvent, work: () => Promise<T>) => respond(event, async () => {
    if (process.platform !== 'darwin') throw new Error('白板视频：当前仅支持 macOS。')
    return work()
  })
  ipcMain.handle('whiteboard:voice-config-list', event => safe(event, listVoiceConfigs))
  ipcMain.handle('whiteboard:voice-config-save', (event, input: unknown) => safe(event, () => { if (isCanvasWindow(event.sender)) throw new Error('白板视频：请在主窗口设置语音服务。'); return saveVoiceConfig(input) }))
  ipcMain.handle('whiteboard:voice-config-delete', (event, id: unknown) => safe(event, () => { if (isCanvasWindow(event.sender)) throw new Error('白板视频：请在主窗口设置语音服务。'); return deleteVoiceConfig(id) }))
  ipcMain.handle('whiteboard:voice-preview', (event, configId: unknown, speaker: unknown, text: unknown, speed: unknown) => safe(event, () => previewCloudVoice(configId, speaker, text, speed)))
  ipcMain.handle('whiteboard:canvas-fonts', event => safe(event, async () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); return listCanvasFonts() }))
  ipcMain.handle('whiteboard:canvas-open', event => safe(event, async () => { if (isCanvasWindow(event.sender)) throw new Error('白板视频：画布已打开。'); await openCanvasWindow(await getDraftsDirectory()) }))
  ipcMain.handle('whiteboard:canvas-voice-configs', event => safe(event, async () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); return listVoiceConfigs() }))
  ipcMain.handle('whiteboard:canvas-voice-sample', (event, configId: unknown, speaker: unknown, text: unknown, speed: unknown) => safe(event, () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); return previewCloudVoice(configId, speaker, text, speed) }))
  ipcMain.handle('whiteboard:canvas-movie-start', (event, id: unknown, revision: unknown, data: unknown, subtitles: unknown) => safe(event, () => { if (typeof id !== 'string' || typeof revision !== 'string' || typeof subtitles !== 'boolean') throw new Error('白板视频：导出设置无效。'); return startCanvasMovie(event.sender, canvasWorkspace(event.sender), id, revision, data, subtitles) }))
  ipcMain.handle('whiteboard:canvas-movie-frame', (event, id: unknown, index: unknown, bytes: unknown) => safe(event, () => { canvasWorkspace(event.sender); if (typeof id !== 'string' || typeof index !== 'number') throw new Error('白板视频：导出任务无效。'); return writeCanvasMovieFrame(event.sender, id, index, bytes) }))
  ipcMain.handle('whiteboard:canvas-movie-finish', (event, id: unknown) => safe(event, () => { canvasWorkspace(event.sender); if (typeof id !== 'string') throw new Error('白板视频：导出任务无效。'); return finishCanvasMovie(event.sender, id) }))
  ipcMain.handle('whiteboard:canvas-movie-cancel', (event, id: unknown) => safe(event, () => { canvasWorkspace(event.sender); if (typeof id !== 'string') throw new Error('白板视频：导出任务无效。'); return cancelCanvasMovie(event.sender, id) }))
  ipcMain.handle('whiteboard:canvas-movie-reveal', event => safe(event, async () => { canvasWorkspace(event.sender); revealCanvasMovie(event.sender) }))
  ipcMain.handle('whiteboard:canvas-playback-media', (event, id: unknown, data: unknown, subtitles: unknown) => safe(event, () => { if (typeof id !== 'string' || typeof subtitles !== 'boolean') throw new Error('白板视频：播放设置无效。'); return canvasPlaybackMedia(canvasWorkspace(event.sender), id, data, subtitles, true) }))
  ipcMain.handle('whiteboard:canvas-playback-schedule', (event, id: unknown, data: unknown) => safe(event, () => { if (typeof id !== 'string') throw new Error('白板视频：工程编号无效。'); return canvasPlaybackSchedule(canvasWorkspace(event.sender), id, data) }))
  ipcMain.handle('whiteboard:canvas-voice-status', (event, id: unknown, data: unknown) => safe(event, () => { if (typeof id !== 'string') throw new Error('白板视频：工程编号无效。'); return canvasVoiceStatuses(canvasWorkspace(event.sender), id, data) }))
  ipcMain.handle('whiteboard:canvas-caption-times', (event, id: unknown, revision: unknown, panelId: unknown, expected: unknown, next: unknown) => safe(event, () => { if (typeof id !== 'string' || typeof revision !== 'string' || typeof panelId !== 'string') throw new Error('白板视频：工程编号无效。'); return updateCanvasCaptionTimes(canvasWorkspace(event.sender), id, revision, panelId, expected, next) }))
  ipcMain.handle('whiteboard:canvas-voice-generate', (event, id: unknown, revision: unknown, panelId: unknown, snapshot: unknown) => safe(event, () => { if (typeof id !== 'string' || typeof revision !== 'string' || typeof panelId !== 'string') throw new Error('白板视频：工程编号无效。'); return generateCanvasVoice(canvasWorkspace(event.sender), id, revision, panelId, undefined, snapshot) }))
  ipcMain.handle('whiteboard:canvas-voice-audio', (event, id: unknown, data: unknown, panelId: unknown) => safe(event, () => { if (typeof id !== 'string' || typeof panelId !== 'string') throw new Error('白板视频：工程编号无效。'); return previewCanvasVoice(canvasWorkspace(event.sender), id, data, panelId) }))
  ipcMain.handle('whiteboard:canvas-project-generate', (event, topic: unknown, voice: unknown, target: unknown, options: unknown) => safe(event, async () => {
    const root = canvasWorkspace(event.sender); if (typeof topic !== 'string') throw new Error('白板视频：主题无效。')
    if (!target || typeof target !== 'object' || !('id' in target) || !('revision' in target) || typeof target.id !== 'string' || typeof target.revision !== 'string') throw new Error('白板视频：工程无效。')
    if (options !== undefined && (!options || typeof options !== 'object' || !('generateImages' in options) || typeof options.generateImages !== 'boolean')) throw new Error('白板视频：图片生成选项无效。')
    const generateImages = options === undefined ? true : (options as { generateImages: boolean }).generateImages
    const parsedVoice = canvasVoiceSettingsSchema.safeParse(voice); if (!parsedVoice.success) throw new Error('白板视频：配音设置无效，请重新选择配音方式、音色和语速。'); const settings = parsedVoice.data; if (settings.mode === 'cloud' && !settings.configId) throw new Error('白板视频：请选择语音配置。')
    const onDestroyed = () => cancelCanvasGeneration(root)
    event.sender.once('destroyed', onDestroyed)
    try { return await generateCanvasProject(root, topic, value => { if (!event.sender.isDestroyed()) event.sender.send('whiteboard:canvas-generation-progress', value) }, undefined, settings, undefined, { id: target.id, revision: target.revision }, undefined, { generateImages }) }
    finally { event.sender.removeListener('destroyed', onDestroyed) }
  }))
  ipcMain.handle('whiteboard:canvas-generation-cancel', event => safe(event, async () => { cancelCanvasGeneration(canvasWorkspace(event.sender)) }))
  ipcMain.handle('whiteboard:canvas-generation-list', event => safe(event, async () => {
    const workspace = canvasWorkspace(event.sender)
    return Promise.all((await listGenerationRecords(workspace)).map(async ({ storyboard, voice: _voice, ...record }) => {
      let projectAvailable = false
      const projectId = record.projectId ?? record.targetProjectId
      if (projectId) { try { const project = await loadCanvasProject(workspace, projectId); projectAvailable = Boolean(record.projectId || (record.generatedPanelIds.length && record.generatedPanelIds.every(id => project.panels.some(panel => panel.id === id)))) } catch { /* The record can still be resumed if creation did not finish. */ } }
      return { ...record, active: isCanvasGenerationActive(workspace, record.id), progress: getCanvasGenerationProgress(workspace, record.id), storyboard: storyboard ? validateStoryboard(storyboard) : null, projectAvailable }
    }))
  }))
  ipcMain.handle('whiteboard:canvas-queued-projects', event => safe(event, async () => {
    const root = canvasWorkspace(event.sender)
    await canvasQueue.load(root)
    const workspace = await readTopicWorkspace(root)
    const recordIds = [...new Set((workspace.canvasTasks ?? []).filter(task => task.status === 'queued' || task.status === 'running').flatMap(task => task.recordId ? [task.recordId] : []))]
    const records = (await Promise.all(recordIds.map(id => loadGenerationRecord(root, id).catch(() => null)))).filter((record): record is NonNullable<typeof record> => record !== null)
    return queuedCanvasProjects(workspace.canvasTasks ?? [], records, id => getCanvasGenerationProgress(root, id))
  }))
  ipcMain.handle('whiteboard:canvas-active-generations', event => safe(event, async () => {
    const root = canvasWorkspace(event.sender)
    const records = (await Promise.all(activeCanvasGenerationIds(root).map(id => loadGenerationRecord(root, id).catch(() => null)))).filter((record): record is NonNullable<typeof record> => record !== null)
    return records.filter(record => isCanvasGenerationActive(root, record.id)).map(record => ({ id: record.id, active: true as const, projectId: record.projectId, targetProjectId: record.targetProjectId, progress: getCanvasGenerationProgress(root, record.id) }))
  }))
  ipcMain.handle('whiteboard:canvas-generation-resume', (event, id: unknown) => safe(event, async () => {
    const workspace = canvasWorkspace(event.sender); if (typeof id !== 'string') throw new Error('白板视频：生成记录编号无效。')
    const onDestroyed = () => cancelCanvasGeneration(workspace); event.sender.once('destroyed', onDestroyed)
    try { return await generateCanvasProject(workspace, '', value => { if (!event.sender.isDestroyed()) event.sender.send('whiteboard:canvas-generation-progress', value) }, undefined, undefined, id) }
    finally { event.sender.removeListener('destroyed', onDestroyed) }
  }))
  ipcMain.handle('whiteboard:canvas-generation-from-narration', (event, id: unknown, narration: unknown) => safe(event, async () => {
    const workspace = canvasWorkspace(event.sender)
    if (typeof id !== 'string' || typeof narration !== 'string' || !narration.trim() || narration.length > 100000) throw new Error('白板视频：讲解稿为空或过长。')
    const original = await loadGenerationRecord(workspace, id)
    if (!original.analysis) throw new Error('白板视频：该记录缺少内容分析，无法继续生成。')
    const next = newGenerationRecord(original.topic, original.voice); next.analysis = original.analysis; next.narration = narration.trim(); next.generationConfig = upgradeDefaultWhiteboardGenerationConfig(original.generationConfig); next.generateImages = original.generateImages; next.status = 'stopped'; next.stage = 'storyboard'
    const targetId = original.targetProjectId ?? original.projectId
    if (targetId) { const targetProject = await loadCanvasProject(workspace, targetId); next.targetProjectId = targetProject.id; next.targetRevision = targetProject.revision; next.generationConfig = upgradeDefaultWhiteboardGenerationConfig(targetProject.generationConfig); next.voice = targetProject.voice }
    await saveGenerationRecord(workspace, next)
    const onDestroyed = () => cancelCanvasGeneration(workspace); event.sender.once('destroyed', onDestroyed)
    try { return await generateCanvasProject(workspace, '', value => { if (!event.sender.isDestroyed()) event.sender.send('whiteboard:canvas-generation-progress', value) }, undefined, undefined, next.id) }
    finally { event.sender.removeListener('destroyed', onDestroyed) }
  }))
  ipcMain.handle('whiteboard:canvas-project-list', event => safe(event, () => listCanvasProjects(canvasWorkspace(event.sender))))
  ipcMain.handle('whiteboard:canvas-project-thumbnail', (event, id: unknown) => safe(event, async () => {
    if (typeof id !== 'string') throw new Error('白板视频：工程编号无效。')
    const bytes = await canvasProjectThumbnail(canvasWorkspace(event.sender), id)
    if (!bytes) return null
    const image = nativeImage.createFromBuffer(bytes)
    return image.isEmpty() ? null : image.resize({ width: 240, quality: 'good' }).toDataURL()
  }))
  ipcMain.handle('whiteboard:canvas-project-migration-warnings', event => safe(event, async () => canvasProjectMigrationWarnings(canvasWorkspace(event.sender))))
  const activeProjectRecords = async (root: string) => {
    const workspace = await readTopicWorkspace(root)
    const ids = new Set(activeCanvasGenerationIds(root))
    for (const task of workspace.canvasTasks ?? []) if ((task.status === 'queued' || task.status === 'running') && task.recordId) ids.add(task.recordId)
    const records = (await Promise.all([...ids].map(id => loadGenerationRecord(root, id).catch(() => null)))).filter((record): record is NonNullable<typeof record> => record !== null)
    return { records, workspace }
  }
  const availableProject = async (root: string, id: unknown): Promise<string> => {
    if (typeof id !== 'string') throw new Error('白板视频：工程编号无效。')
    await canvasQueue.load(root)
    const { records, workspace } = await activeProjectRecords(root)
    if (canvasProjectUnavailable(id, workspace.canvasTasks ?? [], records, recordId => isCanvasGenerationActive(root, recordId))) throw new Error('白板视频：工程正在生成或等待生成，请稍后再操作。')
    return id
  }
  ipcMain.handle('whiteboard:canvas-project-copy', (event, id: unknown) => safe(event, async () => { const root = canvasWorkspace(event.sender); return duplicateCanvasProject(root, await availableProject(root, id)) }))
  ipcMain.handle('whiteboard:canvas-project-export', (event, id: unknown) => safe(event, async () => {
    const root = canvasWorkspace(event.sender), projectId = await availableProject(root, id), window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('白板视频：窗口不可用。')
    const project = await loadCanvasProject(root, projectId)
    const result = await dialog.showSaveDialog(window, { title: '导出画布工程', defaultPath: `${project.name}.canvasbackup`, filters: [{ name: '画布工程备份', extensions: ['canvasbackup'] }] })
    if (result.canceled || !result.filePath) return false
    const bytes = await exportCanvasBackup(root, projectId)
    let file: Awaited<ReturnType<typeof open>>
    try { file = await open(result.filePath, 'wx', 0o600) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('白板视频：备份文件已存在，请选择其他名称。'); throw error }
    try { await file.writeFile(bytes); await file.close() } catch (error) { await file.close().catch(() => {}); await rm(result.filePath, { force: true }); throw error }
    return true
  }))
  ipcMain.handle('whiteboard:canvas-project-import', event => safe(event, async () => {
    const root = canvasWorkspace(event.sender), window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('白板视频：窗口不可用。')
    const result = await dialog.showOpenDialog(window, { title: '导入画布工程', properties: ['openFile'], filters: [{ name: '画布工程备份', extensions: ['canvasbackup'] }] })
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0], info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 250_000_000) throw new Error('白板视频：工程备份无效或超过 250 MB。')
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const before = await file.stat()
      if (!before.isFile() || before.dev !== info.dev || before.ino !== info.ino || before.size !== info.size) throw new Error('白板视频：工程备份读取期间发生变化。')
      const bytes = await file.readFile(), after = await file.stat()
      if (bytes.length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('白板视频：工程备份读取期间发生变化。')
      return importCanvasBackup(root, bytes)
    } finally { await file.close() }
  }))
  ipcMain.handle('whiteboard:canvas-project-delete', (event, id: unknown) => safe(event, async () => { const root = canvasWorkspace(event.sender); await deleteCanvasProject(root, await availableProject(root, id), path => shell.trashItem(path)) }))
  ipcMain.handle('whiteboard:canvas-project-load', (event, id: unknown) => safe(event, async () => {
    if (typeof id !== 'string') throw new Error('白板视频：工程编号无效。')
    const root = canvasWorkspace(event.sender)
    await canvasQueue.load(root)
    const { records, workspace } = await activeProjectRecords(root)
    if (canvasProjectUnavailable(id, workspace.canvasTasks ?? [], records, recordId => isCanvasGenerationActive(root, recordId))) throw new Error('白板视频：工程正在生成或等待生成，请完成后打开。')
    return loadCanvasProject(root, id)
  }))
  ipcMain.handle('whiteboard:canvas-project-save', (event, id: unknown, revision: unknown, data: unknown) => safe(event, () => { if (!(id === null || typeof id === 'string') || !(revision === null || typeof revision === 'string')) throw new Error('白板视频：工程编号无效。'); return saveCanvasProject(canvasWorkspace(event.sender), id, revision, data) }))
  ipcMain.handle('whiteboard:canvas-close', event => safe(event, async () => { closeCanvasWindow(event.sender) }))
  ipcMain.handle('whiteboard:canvas-confirm-close', event => safe(event, async () => { confirmCloseCanvasWindow(event.sender) }))
  ipcMain.handle('whiteboard:canvas-appearance', event => safe(event, async () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); const { appearance, accentColor, panelOpacity } = await loadSettings(undefined); return { appearance, accentColor, panelOpacity } }))
  ipcMain.handle('whiteboard:canvas-local-backgrounds', event => safe(event, async () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); return listLocalBackgrounds() }))
  ipcMain.handle('whiteboard:canvas-local-background', (event, group: unknown, filename: unknown) => safe(event, async () => { if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。'); return readLocalBackground(group, filename) }))
  ipcMain.handle('whiteboard:canvas-import', event => safe(event, async () => {
    if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。')
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('白板视频：窗口不可用。')
    const result = await dialog.showOpenDialog(window, { title: '选择图片素材', properties: ['openFile'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    if (result.canceled || !result.filePaths[0]) return null
    const file = result.filePaths[0], info = await stat(file)
    if (!info.isFile() || info.size > 15 * 1024 * 1024) throw new Error('白板视频：图片无效或超过 15 MB。')
    const { basename } = await import('node:path')
    return decodeCanvasAsset(await readFile(file), basename(file))
  }))
  ipcMain.handle('whiteboard:canvas-generate', (event, description: unknown, purpose: unknown, ratio: unknown) => safe(event, async () => {
    if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。')
    if (typeof description !== 'string') throw new Error('白板视频：素材描述无效。')
    if (purpose !== undefined && purpose !== 'sticker' && purpose !== 'background') throw new Error('白板视频：素材类型无效。')
    if (ratio !== undefined && ratio !== 'landscape' && ratio !== 'vertical') throw new Error('白板视频：画布比例无效。')
    return generateCanvasAsset(description, purpose, ratio)
  }))
  ipcMain.handle('whiteboard:canvas-save-video', (event, data: unknown) => safe(event, async () => {
    if (!isCanvasWindow(event.sender)) throw new Error('白板视频：窗口无效。')
    if (!isSafeCanvasVideo(data)) throw new Error('白板视频：视频数据无效或超过 200 MB。')
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('白板视频：窗口不可用。')
    const result = await dialog.showSaveDialog(window, { title: '保存无声动画', defaultPath: '白板动画.webm', filters: [{ name: 'WebM 视频', extensions: ['webm'] }], properties: ['showOverwriteConfirmation'] })
    if (result.canceled || !result.filePath) return null
    try { await saveCanvasVideo(result.filePath, data) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('白板视频：文件已存在，请选择其他名称。'); throw new Error('白板视频：保存视频失败，请检查目录权限。') }
    return result.filePath
  }))
}
