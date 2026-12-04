import type { CanvasGenerationRecordView } from '../../../shared/whiteboard'

/** Records are returned newest first; match both new and replacement generations. */
export function latestCanvasGenerationTopic(records: CanvasGenerationRecordView[], projectId: string): string | undefined {
  return records.find(record => (record.projectId === projectId || record.targetProjectId === projectId) && record.topic.trim())?.topic
}
