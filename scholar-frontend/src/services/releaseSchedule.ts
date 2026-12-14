import type { StreamRecord } from './scholarStream'

export interface ReleaseScheduleSnapshot {
  interval: number
  totalReleases: number
  releasedReleases: number
  vested: number
  available: number
  nextReleaseSeconds: number
  progress: number
}

export function releaseSchedule(stream: StreamRecord, now = Math.floor(Date.now() / 1_000)): ReleaseScheduleSnapshot {
  const interval = Math.max(stream.releaseInterval || 86_400, 60)
  const totalReleases = Math.max(Math.floor(stream.duration / interval), 1)
  const effectiveNow = stream.paused ? stream.pauseStarted : now
  const elapsed = Math.max(effectiveNow - stream.startTime - stream.totalPausedSeconds, 0)
  const releasedReleases = Math.min(Math.floor(elapsed / interval) + 1, totalReleases)
  const vested = Math.floor((stream.totalAmount * releasedReleases) / totalReleases)
  return {
    interval,
    totalReleases,
    releasedReleases,
    vested,
    available: Math.max(vested - stream.withdrawn, 0),
    nextReleaseSeconds: releasedReleases < totalReleases ? interval - (elapsed % interval) : 0,
    progress: (releasedReleases / totalReleases) * 100,
  }
}

export function formatInterval(seconds: number): string {
  if (seconds % 86_400 === 0) {
    const value = seconds / 86_400
    return `${value} day${value === 1 ? '' : 's'}`
  }
  if (seconds % 3_600 === 0) {
    const value = seconds / 3_600
    return `${value} hour${value === 1 ? '' : 's'}`
  }
  const value = Math.max(Math.round(seconds / 60), 1)
  return `${value} minute${value === 1 ? '' : 's'}`
}

export function cadenceLabel(stream: StreamRecord): string {
  const snapshot = releaseSchedule(stream)
  return `${snapshot.totalReleases} releases · every ${formatInterval(snapshot.interval)}`
}
