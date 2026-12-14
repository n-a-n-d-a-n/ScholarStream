import { useEffect, useMemo, useState } from 'react'
import algosdk from 'algosdk'
import { StreamRecord } from '../services/scholarStream'
import { formatInterval, releaseSchedule } from '../services/releaseSchedule'

interface Props {
  stream: StreamRecord
  beneficiary: string
  activeAddress?: string | null
  role: 'student' | 'sponsor'
  withdrawing: boolean
  emergencyBusy: boolean
  sponsorBusy: boolean
  canCancel: boolean
  canRotateGuardian: boolean
  onWithdraw: () => void
  onEmergencyRequest: (amount: number) => void
  onEmergencyResolve: (approve: boolean) => void
  onPause: (paused: boolean) => void
  onTopUp: (amount: number, releases: number) => void
  onRotateGuardian: (newGuardian: string) => void
  onCancel: () => void
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(3)} ALGO`

export default function StreamDisplay({ stream, beneficiary, activeAddress, role, withdrawing, emergencyBusy, sponsorBusy, canCancel, canRotateGuardian, onWithdraw, onEmergencyRequest, onEmergencyResolve, onPause, onTopUp, onRotateGuardian, onCancel }: Props) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const [emergencyAmount, setEmergencyAmount] = useState('0.5')
  const [topUpReleases, setTopUpReleases] = useState('')
  const [newGuardian, setNewGuardian] = useState('')
  const [reviewingCancellation, setReviewingCancellation] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const data = useMemo(() => releaseSchedule(stream, now), [now, stream])

  const hours = Math.floor(data.nextReleaseSeconds / 3600)
  const minutes = Math.floor((data.nextReleaseSeconds % 3600) / 60)
  const seconds = data.nextReleaseSeconds % 60
  const countdown = [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':')
  const emergencyCapRemaining = Math.max(Math.floor(stream.totalAmount / 5) - stream.emergencyReleased, 0)
  const mayRequest = Boolean(role === 'student' && activeAddress && (activeAddress === beneficiary || activeAddress === stream.delegate))
  const mayResolve = Boolean(activeAddress && (activeAddress === stream.funder || activeAddress === stream.delegate))
  const isFunder = Boolean(activeAddress && activeAddress === stream.funder)
  const hasApproved = Boolean(activeAddress && ((activeAddress === stream.funder && stream.emergencySponsorApproved) || (activeAddress === stream.delegate && stream.emergencyGuardianApproved)))
  const requestedAlgo = Number(emergencyAmount)
  const validEmergencyAmount = requestedAlgo > 0 && requestedAlgo * 1_000_000 <= emergencyCapRemaining
  const sponsorRefund = Math.max(stream.totalAmount - stream.withdrawn - data.available, 0)
  const guardianValid = algosdk.isValidAddress(newGuardian)
    && newGuardian !== stream.funder
    && newGuardian !== beneficiary
    && newGuardian !== stream.delegate
  const quotedReleaseCount = Number(topUpReleases)
  const quotedTopUp = Number.isSafeInteger(quotedReleaseCount) && quotedReleaseCount > 0
    ? Math.floor((stream.totalAmount * quotedReleaseCount) / data.totalReleases)
    : 0
  const topUpValid = quotedTopUp > 0
    && data.totalReleases + quotedReleaseCount <= 10_000
    && stream.duration + (stream.releaseInterval * quotedReleaseCount) <= 31_536_000
    && stream.totalAmount + quotedTopUp <= 10_000_000_000

  return (
    <section className="stream-card" aria-labelledby="stream-title">
      <div className="card-heading">
        <div><span className="eyebrow">Active allowance</span><h2 id="stream-title">Your money, arriving steadily.</h2></div>
        <span className={`live-pill ${stream.paused ? 'paused' : ''}`}><i /> {stream.paused ? 'Paused' : 'Active'}</span>
      </div>

      <div className="balance-panel">
        <span>Available now</span><strong>{algo(data.available)}</strong>
        <small>{algo(stream.totalAmount - data.vested)} is reserved for future releases</small>
      </div>

      <div className={`live-stream-clock ${stream.paused ? 'paused' : ''}`} aria-live="polite">
        <div><i /><span><strong>Real-time stream monitor</strong><small>Contract-derived countdown · updates every second</small></span></div>
        <div><span>{stream.paused ? 'Schedule paused' : data.nextReleaseSeconds ? 'Next timed release' : 'Stream complete'}</span><strong>{stream.paused ? '—' : data.nextReleaseSeconds ? countdown : 'Released'}</strong></div>
      </div>

      <div className="progress-track"><span style={{ width: `${Math.min(data.progress, 100)}%` }} /></div>
      <div className="progress-labels"><span>Release {data.releasedReleases} of {data.totalReleases}</span><span>{stream.paused ? 'Timed releases are paused' : data.nextReleaseSeconds ? `Next release in ${hours}h ${minutes}m ${seconds}s` : 'Fully released'}</span></div>

      <div className="metric-grid">
        <div><span>Total allowance</span><strong>{algo(stream.totalAmount)}</strong></div>
        <div><span>Already withdrawn</span><strong>{algo(stream.withdrawn)}</strong></div>
        <div><span>Per release</span><strong>{algo(stream.totalAmount / data.totalReleases)}</strong><small>Every {formatInterval(data.interval)}</small></div>
      </div>

      <button className="primary-button" disabled={!mayRequest || !data.available || withdrawing} onClick={onWithdraw}>
        {!mayRequest ? 'Only the student or delegate can withdraw' : withdrawing ? 'Confirming withdrawal…' : data.available ? `Withdraw ${algo(data.available)}` : 'The current release is already withdrawn'}
      </button>

      <div className="emergency-panel">
        <div className="emergency-copy">
          <span className="eyebrow">Emergency access</span>
          <h3>{stream.emergencyRequested ? 'A request is waiting' : 'Safety without breaking the plan.'}</h3>
          <p>Up to 20% can be released early after both the sponsor and guardian approve on-chain.</p>
        </div>
        {stream.emergencyRequested ? (
          <div className="emergency-pending">
            <div><span>Requested now</span><strong>{algo(stream.emergencyRequested)}</strong></div>
            {mayResolve ? (
              <div className="emergency-actions">
                <button className="emergency-decline" disabled={emergencyBusy} onClick={() => onEmergencyResolve(false)}>Decline</button>
                <button className="emergency-approve" disabled={emergencyBusy || hasApproved} onClick={() => onEmergencyResolve(true)}>{emergencyBusy ? 'Confirming…' : activeAddress === stream.funder && !stream.emergencySponsorApproved ? 'Approve as sponsor' : activeAddress === stream.delegate && !stream.emergencyGuardianApproved ? 'Approve as guardian' : 'Approval recorded'}</button>
              </div>
            ) : <small>Requires both sponsor and guardian approval. Sponsor: {stream.emergencySponsorApproved ? 'approved' : 'waiting'} · Guardian: {stream.emergencyGuardianApproved ? 'approved' : 'waiting'}.</small>}
          </div>
        ) : mayRequest ? (
          <div className="emergency-form">
            <label><span>Amount</span><div className="input-unit"><input type="number" min="0.001" step="0.001" value={emergencyAmount} onChange={(event) => setEmergencyAmount(event.target.value)} /><b>ALGO</b></div></label>
            <button disabled={emergencyBusy || !validEmergencyAmount} onClick={() => onEmergencyRequest(Math.round(requestedAlgo * 1_000_000))}>{emergencyBusy ? 'Requesting…' : 'Request early release'}</button>
            <small>{algo(emergencyCapRemaining)} remains within your emergency cap.</small>
          </div>
        ) : (
          <div className="emergency-status"><span>Released so far</span><strong>{algo(stream.emergencyReleased)}</strong><small>Only the student or delegate can create a request.</small></div>
        )}
      </div>

      {role === 'sponsor' && isFunder && <div className="sponsor-controls">
        <div><span className="eyebrow">Sponsor controls</span><h3>Adjust the plan safely.</h3><p>Pause stops future timed releases without taking back funds already unlocked.</p><button className={stream.paused ? 'resume-button' : 'pause-button'} disabled={sponsorBusy} onClick={() => onPause(!stream.paused)}>{sponsorBusy ? 'Confirming…' : stream.paused ? 'Resume timed releases' : 'Pause future releases'}</button></div>
        <div className="topup-form"><label><span>Rate-preserving amount</span><div className="input-unit"><input type="text" readOnly value={quotedTopUp ? (quotedTopUp / 1_000_000).toFixed(6) : ''} placeholder="Calculated on-chain rate" /><b>ALGO</b></div></label><label><span>Add releases</span><div className="input-unit"><input type="number" min="1" max="10000" step="1" required value={topUpReleases} placeholder="Choose release count" onChange={(event) => setTopUpReleases(event.target.value)} /><b>RELEASES</b></div></label><button disabled={sponsorBusy || !topUpValid} onClick={() => onTopUp(quotedTopUp, quotedReleaseCount)}>Fund and extend at same rate</button><small>The contract derives the required amount from the current per-release rate, so elapsed releases never change value.</small></div>
        <div className={`guardian-control ${canRotateGuardian ? '' : 'unavailable'}`}>
          <div><span>Guardian rotation</span><strong>{canRotateGuardian ? 'Replace a lost or compromised emergency delegate.' : 'Available in the current contract release.'}</strong><small>{canRotateGuardian ? `Current guardian: ${stream.delegate.slice(0, 8)}…${stream.emergencyRequested ? ' Resolve the pending emergency before rotating.' : ''}` : 'This verified deployment keeps its existing guardian. Deploy the current contract for on-chain rotation.'}</small></div>
          {canRotateGuardian ? <div className="guardian-form"><input aria-label="New guardian address" placeholder="New Algorand guardian address" value={newGuardian} onChange={(event) => setNewGuardian(event.target.value.trim())} /><button type="button" disabled={sponsorBusy || !guardianValid || Boolean(stream.emergencyRequested)} onClick={() => onRotateGuardian(newGuardian)}>Rotate guardian</button></div> : null}
        </div>
        {canCancel ? <div className="cancel-control"><div><span>Protected cancellation</span><strong>Close the stream without taking earned funds.</strong><small>The student receives {algo(data.available)}. The sponsor receives {algo(sponsorRefund)} plus the 0.085 ALGO box reserve.</small></div>{reviewingCancellation ? <div className="cancel-confirm"><button type="button" onClick={() => setReviewingCancellation(false)} disabled={sponsorBusy}>Keep stream</button><button type="button" className="cancel-final" onClick={onCancel} disabled={sponsorBusy}>{sponsorBusy ? 'Confirming…' : 'Confirm on-chain cancellation'}</button></div> : <button type="button" className="cancel-review" onClick={() => setReviewingCancellation(true)} disabled={sponsorBusy}>Review cancellation</button>}</div> : <div className="cancel-control unavailable"><div><span>Protected cancellation</span><strong>Available in the current contract release.</strong><small>This verified deployment predates atomic vested-fund settlement. Existing stream controls remain available.</small></div></div>}
      </div>}
    </section>
  )
}
