import { useEffect, useState } from 'react'
import { StreamRecord } from '../services/scholarStream'
import { releaseSchedule } from '../services/releaseSchedule'

export default function NotificationCenter({ stream }: { stream: StreamRecord | null }) {
  const [permission, setPermission] = useState<NotificationPermission>(() => typeof Notification === 'undefined' ? 'denied' : Notification.permission)

  useEffect(() => {
    if (!stream || permission !== 'granted' || stream.paused) return
    const schedule = releaseSchedule(stream)
    if (!schedule.nextReleaseSeconds) return
    const targetTime = Date.now() + schedule.nextReleaseSeconds * 1_000
    let timer = 0
    const waitForRelease = () => {
      const remaining = targetTime - Date.now()
      if (remaining <= 0) {
        new Notification('A ScholarStream release is ready', { body: 'Open ScholarStream to view or withdraw the new timed release.' })
        return
      }
      timer = window.setTimeout(waitForRelease, Math.min(remaining, 2_147_000_000))
    }
    waitForRelease()
    return () => window.clearTimeout(timer)
  }, [permission, stream])

  const enable = async () => {
    if (typeof Notification === 'undefined') return
    setPermission(await Notification.requestPermission())
  }

  return <button className="notification-button" onClick={enable} disabled={permission === 'granted'}>{permission === 'granted' ? '✓ Release alerts enabled' : 'Enable release alerts'}</button>
}
