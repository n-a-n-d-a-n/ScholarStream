import { useEffect, useMemo, useState } from 'react'
import { listSponsorStreams, SponsorStream } from '../services/scholarStream'
import { ellipseAddress } from '../utils/ellipseAddress'
import { releaseSchedule } from '../services/releaseSchedule'

interface Props {
  funder: string
  selectedBeneficiary: string
  refreshToken: number
  onSelect: (beneficiary: string) => void
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(2)} ALGO`

function streamSnapshot(item: SponsorStream) {
  const schedule = releaseSchedule(item.stream)
  const finished = item.stream.withdrawn >= item.stream.totalAmount
  const status = item.stream.emergencyRequested ? 'Needs approval' : item.stream.paused ? 'Paused' : finished ? 'Complete' : 'On schedule'
  return { ...schedule, status, finished }
}

export default function SponsorPortfolio({ funder, selectedBeneficiary, refreshToken, onSelect }: Props) {
  const [streams, setStreams] = useState<SponsorStream[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [manualRefresh, setManualRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    void listSponsorStreams(funder)
      .then((items) => { if (!cancelled) setStreams(items) })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load sponsor allowances.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [funder, refreshToken, manualRefresh])

  const totals = useMemo(() => streams.reduce((summary, item) => {
    const snapshot = streamSnapshot(item)
    summary.committed += item.stream.totalAmount
    summary.available += snapshot.available
    if (!snapshot.finished) summary.active += 1
    if (item.stream.emergencyRequested) summary.attention += 1
    return summary
  }, { committed: 0, available: 0, active: 0, attention: 0 }), [streams])

  return (
    <section className="portfolio-panel" aria-labelledby="portfolio-title">
      <div className="portfolio-heading">
        <div><span className="eyebrow">Sponsor portfolio</span><h3 id="portfolio-title">Every student, one clear view.</h3></div>
        <button type="button" onClick={() => setManualRefresh((value) => value + 1)} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>

      {loading && !streams.length ? <div className="portfolio-state">Finding allowances funded by this wallet…</div> : error ? <div className="portfolio-state error-message">{error}</div> : !streams.length ? (
        <div className="portfolio-state"><strong>No funded allowances yet</strong><span>Create the first plan below. It will appear here automatically after confirmation.</span></div>
      ) : (
        <>
          <div className="portfolio-metrics">
            <div><span>Students</span><strong>{streams.length}</strong></div>
            <div><span>Active plans</span><strong>{totals.active}</strong></div>
            <div><span>Total committed</span><strong>{algo(totals.committed)}</strong></div>
            <div className={totals.attention ? 'attention' : ''}><span>Needs attention</span><strong>{totals.attention}</strong></div>
          </div>
          <div className="portfolio-list">
            {streams.map((item) => {
              const snapshot = streamSnapshot(item)
              return <button type="button" key={item.beneficiary} className={selectedBeneficiary === item.beneficiary ? 'selected' : ''} onClick={() => onSelect(item.beneficiary)} aria-pressed={selectedBeneficiary === item.beneficiary}>
                <span className={`portfolio-status ${item.stream.emergencyRequested ? 'attention' : item.stream.paused ? 'paused' : ''}`}><i /> {snapshot.status}</span>
                <strong>{ellipseAddress(item.beneficiary, 7)}</strong>
                <small>{algo(snapshot.available)} available · Release {snapshot.releasedReleases} of {snapshot.totalReleases}</small>
                <span className="portfolio-open">Open →</span>
              </button>
            })}
          </div>
        </>
      )}
    </section>
  )
}
