import type { WalletInsights } from './algorandInsights'
import type { StreamRecord } from './scholarStream'
import { releaseSchedule } from './releaseSchedule'

export interface AiMentorResult {
  advice: string[]
  model: string
  generatedAt: number
}

function allowanceContext(stream: StreamRecord | null, now: number) {
  if (!stream) return null
  const schedule = releaseSchedule(stream, now)
  return {
    totalMicroalgos: stream.totalAmount,
    availableMicroalgos: schedule.available,
    perReleaseMicroalgos: Math.floor(stream.totalAmount / schedule.totalReleases),
    releasedReleases: schedule.releasedReleases,
    totalReleases: schedule.totalReleases,
    releaseIntervalSeconds: schedule.interval,
    nextReleaseSeconds: schedule.nextReleaseSeconds,
    paused: stream.paused,
  }
}

export async function requestAiMentor(summary: WalletInsights['summary'], stream: StreamRecord | null): Promise<AiMentorResult> {
  const response = await fetch('/api/mentor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary, allowance: allowanceContext(stream, Math.floor(Date.now() / 1_000)) }),
  })
  const body = await response.json() as Partial<AiMentorResult> & { error?: string }
  if (!response.ok || !Array.isArray(body.advice) || typeof body.model !== 'string' || typeof body.generatedAt !== 'number') {
    throw new Error(body.error || 'The AI mentor is temporarily unavailable.')
  }
  return body as AiMentorResult
}
