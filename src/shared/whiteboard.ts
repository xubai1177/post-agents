import type { Result } from './settings'
import type { WhiteboardFontId } from './whiteboard-fonts'
export type DrawingKind = 'text' | 'arrow' | 'box' | 'circle'
export type SceneLayout = 'image-single' | 'image-pair' | 'image-feature' | 'image-triad' | 'image-strip' | 'image-grid' | 'story' | 'list' | 'columns' | 'steps' | 'diagram' | 'concentric' | 'spotlight'
export type DrawingColor = 'ink' | 'green' | 'blue' | 'red' | 'orange'
export type DrawingEmphasis = 'highlight' | 'circle' | 'underline'
export interface StoryboardElement { font?: WhiteboardFontId; type: DrawingKind; text: string; emphasis?: DrawingEmphasis; color?: DrawingColor; cue?: number; x?: number; y?: number; width?: number; height?: number }
export interface StickerPosition { x: number; y: number; width: number; height: number }
export interface StoryboardBeat { narration: string; elements: StoryboardElement[]; sticker: string; stickerCue?: number; stickerPosition?: StickerPosition }
export interface ElementRef { beat: number; element: number }
export interface StoryboardRelation { font?: WhiteboardFontId; from: ElementRef; to: ElementRef; label?: string; color?: DrawingColor; style?: 'solid' | 'dashed' }
export interface StoryboardScene { titleFont?: WhiteboardFontId; focus: string; layout: SceneLayout; beats: StoryboardBeat[]; relations?: StoryboardRelation[] }
export interface Storyboard { subtitleFont?: WhiteboardFontId; title: string; scenes: StoryboardScene[] }
export type CloudVoiceProvider = 'volcengine' | 'agent-plan'
export interface VoiceConfig { id: string; name: string; provider: CloudVoiceProvider; url: string; hasKey: boolean }
export interface VoiceConfigInput { id?: string; name: string; provider: CloudVoiceProvider; url: string; key: string }
export type VoiceOptions = { mode: 'local'; speed: number } | { mode?: 'cloud'; configId: string; speaker: string; speed: number }
export interface CanvasAsset { name: string; original: string; image: string; width: number; height: number; backgroundRemoved: boolean }
export type LocalBackgroundGroup = '可爱手帐' | '木质纹理'
export interface LocalBackgroundItem { group: LocalBackgroundGroup; filename: string; name: string; thumbnail: string }
export interface CanvasImageUsage { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; images: number | null }
export interface CanvasAssetGeneration { asset: CanvasAsset; model: string; usage: CanvasImageUsage }
export interface CanvasGenerationProgress { phase: 'analysis' | 'narration' | 'storyboard' | 'review' | 'images' | 'voice' | 'alignment'; completed?: number; total?: number; images?: { completed: number; total: number }; voice?: { completed: number; total: number } }
export interface CanvasGenerationOptions { generateImages: boolean; ratio?: 'landscape' | 'vertical' }
export interface CanvasGenerationRecordView {
  active: boolean
  progress: CanvasGenerationProgress | null
  id: string; topic: string; generateImages: boolean; status: 'running' | 'failed' | 'stopped' | 'interrupted' | 'complete'; stage: CanvasGenerationProgress['phase'] | 'canvas' | 'complete'; analysis: string | null; narration: string | null; storyboard: Storyboard | null; review: string | null; warnings: string[]; projectId: string | null; targetProjectId: string | null; projectAvailable: boolean; generationConfig: import('./whiteboard-generation').WhiteboardGenerationConfig; updatedAt: string; error: string | null
  timings: { totalMs: number; imagesMs: number; voiceMs: number } | null
  calls: { stage: 'analysis' | 'narration' | 'storyboard' | 'review' | 'alignment'; status: 'running' | 'success' | 'failed' | 'interrupted'; model: string; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; durationMs: number | null }[]
}
export interface CanvasQueuedProject { id: string; title: string; status: 'queued' | 'running'; projectId: string | null; recordId: string | null; progress: CanvasGenerationProgress | null }
export interface CanvasActiveGeneration { id: string; active: true; projectId: string | null; targetProjectId: string | null; progress: CanvasGenerationProgress | null }
export interface CanvasWindowApi {
  listFonts: () => Promise<Result<string[]>>
  cancelGeneration: () => Promise<Result<void>>
  onGenerationProgress: (callback: (progress: CanvasGenerationProgress) => void) => () => void
  generateProject: (topic: string, voice: import('./canvas-project').CanvasProjectData['voice'], target: { id: string; revision: string }, options?: CanvasGenerationOptions) => Promise<Result<{ project: import('./canvas-project').CanvasProject; warnings: string[] }>>
  listGenerationRecords: () => Promise<Result<CanvasGenerationRecordView[]>>
  listActiveGenerations: () => Promise<Result<CanvasActiveGeneration[]>>
  listQueuedProjects: () => Promise<Result<CanvasQueuedProject[]>>
  resumeGeneration: (id: string) => Promise<Result<{ project: import('./canvas-project').CanvasProject; warnings: string[] }>>
  generateFromNarration: (id: string, narration: string) => Promise<Result<{ project: import('./canvas-project').CanvasProject; warnings: string[] }>>
  listVoiceConfigs: () => Promise<Result<VoiceConfig[]>>
  previewCloudVoice: (configId: string, speaker: string, text: string, speed: number) => Promise<Result<string>>
  movieStart: (id: string, revision: string, data: import('./canvas-project').CanvasProjectData, subtitles: boolean) => Promise<Result<{ jobId: string; frames: number; media: import('./canvas-playback').CanvasPlaybackMedia } | null>>
  movieFrame: (jobId: string, index: number, bytes: Uint8Array) => Promise<Result<void>>
  movieFinish: (jobId: string) => Promise<Result<string>>
  movieCancel: (jobId: string) => Promise<Result<void>>
  movieReveal: () => Promise<Result<void>>
  updateCaptionTimes: (id: string, revision: string, panelId: string, expected: import('./canvas-playback').CanvasCaption[], next: import('./canvas-playback').CanvasCaption[]) => Promise<Result<void>>
  playbackMedia: (id: string, data: import('./canvas-project').CanvasProjectData, subtitles: boolean) => Promise<Result<import('./canvas-playback').CanvasPlaybackMedia>>
  playbackSchedule: (id: string, data: import('./canvas-project').CanvasProjectData) => Promise<Result<import('./canvas-timeline').CanvasPlaybackSchedule>>
  voiceStatuses: (id: string, data: import('./canvas-project').CanvasVoiceSnapshot) => Promise<Result<import('./canvas-project').CanvasVoiceStatus[]>>
  generateVoice: (id: string, revision: string, panelId: string, snapshot?: import('./canvas-project').CanvasVoiceSnapshot) => Promise<Result<void>>
  previewVoice: (id: string, data: import('./canvas-project').CanvasVoiceSnapshot, panelId: string) => Promise<Result<string>>
  listProjects: () => Promise<Result<import('./canvas-project').CanvasProjectSummary[]>>
  projectThumbnail: (id: string) => Promise<Result<string | null>>
  projectMigrationWarnings: () => Promise<Result<string[]>>
  copyProject: (id: string) => Promise<Result<import('./canvas-project').CanvasProject>>
  exportProject: (id: string) => Promise<Result<boolean>>
  importProject: () => Promise<Result<import('./canvas-project').CanvasProject | null>>
  deleteProject: (id: string) => Promise<Result<void>>
  loadProject: (id: string) => Promise<Result<import('./canvas-project').CanvasProject>>
  saveProject: (id: string | null, revision: string | null, data: import('./canvas-project').CanvasProjectData) => Promise<Result<import('./canvas-project').CanvasProject>>
  listLocalBackgrounds: () => Promise<Result<LocalBackgroundItem[]>>
  readLocalBackground: (group: LocalBackgroundGroup, filename: string) => Promise<Result<CanvasAsset>>
  close: () => Promise<Result<void>>
  confirmClose: () => Promise<Result<void>>
  onCloseBlocked: (callback: () => void) => () => void
  appearance: () => Promise<Result<{ appearance: import('./settings').AppearanceMode; accentColor: string; panelOpacity: number }>>
  importImage: () => Promise<Result<CanvasAsset | null>>
  generateImage: (description: string, purpose?: 'sticker' | 'background', ratio?: 'landscape' | 'vertical') => Promise<Result<CanvasAssetGeneration>>
  saveVideo: (bytes: Uint8Array) => Promise<Result<string | null>>
}
export interface WhiteboardApi {
  listVoiceConfigs: () => Promise<Result<VoiceConfig[]>>
  saveVoiceConfig: (input: VoiceConfigInput) => Promise<Result<VoiceConfig[]>>
  deleteVoiceConfig: (id: string) => Promise<Result<VoiceConfig[]>>
  previewVoice: (configId: string, speaker: string, text: string, speed: number) => Promise<Result<string>>
  canvasOpen: () => Promise<Result<void>>
}
