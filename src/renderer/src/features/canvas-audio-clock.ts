/** Keep drawing in step with actual speech, including while audio is buffering. */
export function nextCanvasPlaybackTime(current: number, elapsed: number, total: number, voiceEnd: number, audio?: { currentTime: number; paused: boolean; ended: boolean } | null, expectsVoice = false): number {
  if (expectsVoice && current < voiceEnd && !audio) return current
  if (audio && current < voiceEnd && !audio.ended) {
    if (audio.paused || !Number.isFinite(audio.currentTime)) return current
    return Math.min(total, Math.max(current, audio.currentTime))
  }
  return Math.min(total, current + Math.max(0, elapsed))
}
