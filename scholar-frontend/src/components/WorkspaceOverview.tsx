import { useEffect, useMemo, useState } from 'react'
import { APP_ID } from '../services/scholarStream'
import type { StreamRecord } from '../services/scholarStream'
import { releaseSchedule } from '../services/releaseSchedule'

export type WorkspaceTab = 'overview' | 'allowance' | 'activity' | 'money' | 'protocol' | 'proofs' | 'account'

interface Props {
  stream: StreamRecord | null
  activeAddress?: string | null
  role: 'student' | 'sponsor'
  onOpen: (tab: WorkspaceTab) => void
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(3)} ALGO`

export default function WorkspaceOverview({ stream, activeAddress, role, onOpen }: Props) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1_000))
  const streamClockRunning = Boolean(stream && !stream.paused)
  useEffect(() => {
    if (!streamClockRunning) return
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1_000)), 1_000)
    return () => window.clearInterval(timer)
  }, [streamClockRunning])

  const snapshot = useMemo(() => {
    if (!stream) return null
    const schedule = releaseSchedule(stream, now)
    return { ...schedule, nextSeconds: schedule.nextReleaseSeconds }
  }, [now, stream])

  const nextRelease = snapshot?.nextSeconds
    ? `${String(Math.floor(snapshot.nextSeconds / 3600)).padStart(2, '0')}:${String(Math.floor((snapshot.nextSeconds % 3600) / 60)).padStart(2, '0')}:${String(snapshot.nextSeconds % 60).padStart(2, '0')}`
    : snapshot ? 'Complete' : '—'

  return (
    <div className="workspace-overview">
      <section className="overview-hero-card">
        <div className="overview-hero-copy">
          <span className="eyebrow">Today at a glance</span>
          <h3>{snapshot ? algo(snapshot.available) : activeAddress ? 'No allowance selected' : 'Your wallet is your account'}</h3>
          <p>{snapshot ? snapshot.available ? 'Released funds are ready whenever the student needs them.' : stream?.paused ? 'The schedule is paused; already released funds remain protected.' : 'The current release is settled. The next tranche arrives automatically.' : activeAddress ? role === 'sponsor' ? 'Open Allowance to create or select a real student plan.' : 'Share your wallet address with a sponsor to receive a timed allowance.' : 'Connect once to unlock the live TestNet workspace.'}</p>
          <div className="overview-actions"><button type="button" onClick={() => onOpen(snapshot ? 'allowance' : activeAddress ? 'allowance' : 'account')}>{snapshot ? 'Manage allowance' : activeAddress ? 'Open allowance setup' : 'Open account'}</button><button type="button" className="quiet" onClick={() => onOpen('activity')}>View activity</button></div>
        </div>
        <div className="overview-progress">
          <span>{snapshot ? `Release ${snapshot.releasedReleases}` : activeAddress ? 'Ready' : 'Start'}</span>
          <strong>{snapshot ? `of ${snapshot.totalReleases}` : APP_ID ? 'TestNet' : 'Setup'}</strong>
          <div className="overview-track" role="progressbar" aria-label="Allowance schedule progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(snapshot?.progress || 0)}><i style={{ width: `${snapshot?.progress || 0}%` }} /></div>
        </div>
      </section>

      <section className="overview-metrics" aria-label="Workspace status">
        <article><span>Account</span><strong>{activeAddress ? 'Connected' : 'Not connected'}</strong><small>{activeAddress ? 'Wallet session active' : 'Open the Account tab'}</small></article>
        <article><span>Contract</span><strong>{APP_ID ? `App #${APP_ID}` : 'Setup needed'}</strong><small>{APP_ID ? 'Verified before every action' : 'Deploy from Allowance'}</small></article>
        <article><span>Next release</span><strong>{stream?.paused ? 'Paused' : nextRelease}</strong><small>{snapshot ? `Release ${snapshot.releasedReleases} of ${snapshot.totalReleases}` : 'No active schedule'}</small></article>
        <article className={stream?.emergencyRequested ? 'attention' : ''}><span>Safety</span><strong>{stream?.emergencyRequested ? 'Approval needed' : 'Protected'}</strong><small>{stream ? 'Sponsor + guardian controls' : 'Two-party emergency access'}</small></article>
      </section>

      <section className="quick-launch" aria-label="Workspace sections">
        <div><span className="eyebrow">Workspace</span><h3>Everything in one place.</h3><p>Move between live funds, verified history, planning tools, and account security without losing context.</p></div>
        <button type="button" onClick={() => onOpen('allowance')}><i>A</i><span><strong>Allowance</strong><small>Schedule, withdraw, fund</small></span><b>→</b></button>
        <button type="button" onClick={() => onOpen('activity')}><i>H</i><span><strong>Activity</strong><small>Verified TestNet history</small></span><b>→</b></button>
        <button type="button" onClick={() => onOpen('money')}><i>M</i><span><strong>Money</strong><small>Goals, expenses, insights</small></span><b>→</b></button>
        <button type="button" onClick={() => onOpen('protocol')}><i>P</i><span><strong>Protocol</strong><small>Contract, boxes, telemetry</small></span><b>→</b></button>
        <button type="button" onClick={() => onOpen('proofs')}><i>V</i><span><strong>Proof Lab</strong><small>Capture and verify state</small></span><b>→</b></button>
        <button type="button" onClick={() => onOpen('account')}><i>S</i><span><strong>Account</strong><small>Login and ownership proof</small></span><b>→</b></button>
      </section>
    </div>
  )
}
