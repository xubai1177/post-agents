import type { TopicCanvasTask } from '../../../shared/topics'
import type { CanvasGenerationProgress, CanvasQueuedProject } from '../../../shared/whiteboard'
import type { CanvasGenerationRecord } from './canvas-generation-record'

type RecordLink = Pick<CanvasGenerationRecord, 'id' | 'projectId' | 'targetProjectId'>
type TaskLink = Pick<TopicCanvasTask, 'id' | 'title' | 'status' | 'projectId' | 'recordId'>
const pending = (task: TaskLink) => task.status === 'queued' || task.status === 'running'

export function queuedCanvasProjects(tasks: TaskLink[], records: RecordLink[], progress: (id: string) => CanvasGenerationProgress | null): CanvasQueuedProject[] {
  return tasks.filter(pending).map(task => {
    const record = records.find(item => item.id === task.recordId)
    return { id: task.id, title: task.title, status: task.status as 'queued' | 'running', projectId: record?.projectId ?? task.projectId ?? null, recordId: task.recordId ?? null, progress: task.recordId ? progress(task.recordId) : null }
  })
}

export function canvasProjectUnavailable(id: string, tasks: TaskLink[], records: RecordLink[], active: (id: string) => boolean): boolean {
  const unfinished = tasks.filter(pending)
  return unfinished.some(task => task.projectId === id) || records.some(record => (record.projectId === id || record.targetProjectId === id) && (active(record.id) || unfinished.some(task => task.recordId === record.id)))
}
