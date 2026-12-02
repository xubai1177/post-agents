import { randomUUID } from 'node:crypto'
import type { TopicCanvasTask } from '../../../shared/topics'
import { generateCanvasProject } from '../whiteboard/canvas-generate'
import { newGenerationRecord, saveGenerationRecord } from '../whiteboard/canvas-generation-record'
import { updateTopicWorkspace } from './topic-store'

type Job = { root: string; id: string }

export class CanvasQueue {
  private pending: Job[] = []
  private active = 0
  private initialized = new Map<string, Promise<void>>()
  constructor(private changed: (root: string) => void, private limit = 3, private generate: typeof generateCanvasProject = generateCanvasProject) {}

  async load(root: string): Promise<void> {
    let ready = this.initialized.get(root)
    if (!ready) {
      ready = updateTopicWorkspace(root, data => ({ ...data, canvasTasks: (data.canvasTasks ?? []).map(task => task.status === 'queued' || task.status === 'running' ? { ...task, status: 'interrupted', message: '应用退出前任务未完成，请检查已有工程后重试。' } : task) })).then(() => undefined)
      this.initialized.set(root, ready)
      void ready.catch(() => { if (this.initialized.get(root) === ready) this.initialized.delete(root) })
    }
    await ready
  }

  async enqueue(root: string, batchId: string, indexes: number[], voice: TopicCanvasTask['voice']): Promise<{ started: number; skipped: number }> {
    await this.load(root)
    const jobs: Job[] = []
    let skipped = 0
    await updateTopicWorkspace(root, data => {
      const batch = data.batches.find(item => item.id === batchId)
      if (!batch || indexes.some(index => !batch.batch.candidates[index])) throw new Error('选题操作：找不到所选选题。')
      const tasks = [...(data.canvasTasks ?? [])]
      for (const index of indexes) {
        if (tasks.some(task => task.batchId === batchId && task.index === index && ['queued', 'running', 'done'].includes(task.status))) { skipped++; continue }
        const candidate = batch.batch.candidates[index]
        const id = randomUUID()
        tasks.unshift({ id, batchId, index, title: candidate.title, topic: `${candidate.title}\n\n创作角度：${candidate.angle}\n\n目标受众：${batch.batch.request.audience}`, voice, status: 'queued' })
        jobs.push({ root, id })
      }
      return { ...data, canvasTasks: tasks }
    })
    this.pending.push(...jobs); this.changed(root); this.pump()
    return { started: jobs.length, skipped }
  }

  async retry(root: string, id: string): Promise<void> {
    await this.load(root)
    let found = false
    await updateTopicWorkspace(root, data => ({ ...data, canvasTasks: (data.canvasTasks ?? []).map(task => {
      if (task.id !== id) return task
      if (!['failed', 'interrupted'].includes(task.status)) throw new Error('选题操作：该画布任务无法重试。')
      found = true
      return { ...task, status: 'queued', message: undefined }
    }) }))
    if (!found) throw new Error('选题操作：找不到画布任务。')
    this.pending.push({ root, id }); this.changed(root); this.pump()
  }

  private pump(): void {
    while (this.active < this.limit && this.pending.length) {
      const job = this.pending.shift()!
      this.active++
      void this.run(job).catch(error => console.error('画布任务状态保存失败', error)).finally(() => { this.active--; this.pump() })
    }
  }

  private async change(job: Job, change: (task: TopicCanvasTask) => TopicCanvasTask): Promise<TopicCanvasTask> {
    let result: TopicCanvasTask | undefined
    await updateTopicWorkspace(job.root, data => ({ ...data, canvasTasks: (data.canvasTasks ?? []).map(task => task.id === job.id ? (result = change(task)) : task) }))
    if (!result) throw new Error('选题操作：找不到画布任务。')
    this.changed(job.root)
    return result
  }

  private async run(job: Job): Promise<void> {
    try {
      let task = await this.change(job, item => ({ ...item, status: 'running', message: undefined }))
      if (!task.recordId) {
        const record = newGenerationRecord(task.topic, task.voice)
        record.status = 'stopped'
        await saveGenerationRecord(job.root, record)
        task = await this.change(job, item => ({ ...item, recordId: record.id }))
      }
      let updates = Promise.resolve()
      let phase = ''
      const result = await this.generate(job.root, '', progress => {
        if (phase === progress.phase) return
        phase = progress.phase
        const nextPhase = phase
        updates = updates.then(async () => { await this.change(job, item => ({ ...item, phase: nextPhase })) })
        void updates.catch(() => {})
      }, undefined, undefined, task.recordId, undefined, job.id)
      await updates
      await this.change(job, item => ({ ...item, status: 'done', projectId: result.project.id, message: result.warnings.join('；').slice(0, 2000) || undefined }))
    } catch (error) {
      await this.change(job, item => ({ ...item, status: 'failed', message: error instanceof Error ? error.message.slice(0, 2000) : '生成失败，请重试。' }))
    }
  }
}
