import { contextBridge, ipcRenderer } from 'electron'
import type { CanvasWindowApi } from '../shared/whiteboard'

window.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.windowPlatform = process.platform })
const canvas: CanvasWindowApi = {
  listFonts: () => ipcRenderer.invoke('whiteboard:canvas-fonts'),
  cancelGeneration: () => ipcRenderer.invoke('whiteboard:canvas-generation-cancel'),
  onGenerationProgress: callback => { const handler = (_event: Electron.IpcRendererEvent, value: import('../shared/whiteboard').CanvasGenerationProgress) => callback(value); ipcRenderer.on('whiteboard:canvas-generation-progress', handler); return () => ipcRenderer.removeListener('whiteboard:canvas-generation-progress', handler) },
  generateProject: (topic, voice, target) => ipcRenderer.invoke('whiteboard:canvas-project-generate', topic, voice, target),
  listGenerationRecords: () => ipcRenderer.invoke('whiteboard:canvas-generation-list'),
  listActiveGenerations: () => ipcRenderer.invoke('whiteboard:canvas-active-generations'),
  listQueuedProjects: () => ipcRenderer.invoke('whiteboard:canvas-queued-projects'),
  resumeGeneration: id => ipcRenderer.invoke('whiteboard:canvas-generation-resume', id),
  generateFromNarration: (id, narration) => ipcRenderer.invoke('whiteboard:canvas-generation-from-narration', id, narration),
  listVoiceConfigs: () => ipcRenderer.invoke('whiteboard:canvas-voice-configs'),
  previewCloudVoice: (configId, speaker, text, speed) => ipcRenderer.invoke('whiteboard:canvas-voice-sample', configId, speaker, text, speed),
  movieStart: (id, revision, data, subtitles) => ipcRenderer.invoke('whiteboard:canvas-movie-start', id, revision, data, subtitles),
  movieFrame: (jobId, index, bytes) => ipcRenderer.invoke('whiteboard:canvas-movie-frame', jobId, index, bytes),
  movieFinish: jobId => ipcRenderer.invoke('whiteboard:canvas-movie-finish', jobId),
  movieCancel: jobId => ipcRenderer.invoke('whiteboard:canvas-movie-cancel', jobId),
  movieReveal: () => ipcRenderer.invoke('whiteboard:canvas-movie-reveal'),
  updateCaptionTimes: (id, revision, panelId, expected, next) => ipcRenderer.invoke('whiteboard:canvas-caption-times', id, revision, panelId, expected, next),
  playbackMedia: (id, data, subtitles) => ipcRenderer.invoke('whiteboard:canvas-playback-media', id, data, subtitles),
  playbackSchedule: (id, data) => ipcRenderer.invoke('whiteboard:canvas-playback-schedule', id, data),
  voiceStatuses: (id, data) => ipcRenderer.invoke('whiteboard:canvas-voice-status', id, data),
  generateVoice: (id, revision, panelId, snapshot) => ipcRenderer.invoke('whiteboard:canvas-voice-generate', id, revision, panelId, snapshot),
  previewVoice: (id, data, panelId) => ipcRenderer.invoke('whiteboard:canvas-voice-audio', id, data, panelId),
  listProjects: () => ipcRenderer.invoke('whiteboard:canvas-project-list'),
  projectMigrationWarnings: () => ipcRenderer.invoke('whiteboard:canvas-project-migration-warnings'),
  copyProject: id => ipcRenderer.invoke('whiteboard:canvas-project-copy', id),
  deleteProject: id => ipcRenderer.invoke('whiteboard:canvas-project-delete', id),
  loadProject: id => ipcRenderer.invoke('whiteboard:canvas-project-load', id),
  saveProject: (id, revision, data) => ipcRenderer.invoke('whiteboard:canvas-project-save', id, revision, data),
  close: () => ipcRenderer.invoke('whiteboard:canvas-close'),
  appearance: () => ipcRenderer.invoke('whiteboard:canvas-appearance'),
  listLocalBackgrounds: () => ipcRenderer.invoke('whiteboard:canvas-local-backgrounds'),
  readLocalBackground: (group, filename) => ipcRenderer.invoke('whiteboard:canvas-local-background', group, filename),
  importImage: () => ipcRenderer.invoke('whiteboard:canvas-import'),
  generateImage: (description, purpose, ratio) => ipcRenderer.invoke('whiteboard:canvas-generate', description, purpose, ratio),
  saveVideo: bytes => ipcRenderer.invoke('whiteboard:canvas-save-video', bytes)
}
contextBridge.exposeInMainWorld('canvasApi', canvas)
