import { useCallback, useEffect, useRef, useState } from 'react'
import { APP_ID, readNetworkReadiness } from '../services/scholarStream'
import type { NetworkReadiness as Readiness } from '../services/scholarStream'

interface Props {
  address?: string | null
  onRefresh?: () => void
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(3)} ALGO`

export default function NetworkReadiness({ address, onRefresh }: Props) {
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [updatedAt, setUpdatedAt] = useState(0)
  const requestSequence = useRef(0)

  const refresh = useCallback(async (showProgress = false) => {
    const requestId = ++requestSequence.current
    if (showProgress) setRefreshing(true)
    try {
      const next = await readNetworkReadiness(address || undefined)
      if (requestId !== requestSequence.current) return
      setReadiness(next)
      setError('')
      setUpdatedAt(Date.now())
      onRefresh?.()
    } catch (reason) {
      if (requestId !== requestSequence.current) return
      setError(reason instanceof Error ? reason.message : 'Could not reach Algorand TestNet.')
    } finally {
      if (showProgress && requestId === requestSequence.current) setRefreshing(false)
    }
  }, [address, onRefresh])

  useEffect(() => {
    setReadiness(null)
    setError('')
    setUpdatedAt(0)
    void refresh()
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      requestSequence.current += 1
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refresh])

  const networkOnline = Boolean(readiness && !error)
  const statusLabel = error
    ? 'Network unavailable'
    : !readiness
      ? 'Checking live network'
      : !address
        ? 'Network online · connect wallet'
        : !APP_ID
          ? 'Wallet ready · deploy contract'
          : readiness.appVerified
            ? 'Ready for real transactions'
            : 'Contract needs attention'
  const contractLabel = !APP_ID ? 'Setup needed' : readiness?.appVerified ? `Verified #${APP_ID}` : readiness?.appError ? 'Verification failed' : 'Checking…'

  return (
    <section className={`readiness-panel ${error || readiness?.appError ? 'attention' : ''}`} aria-label="TestNet readiness">
      <div className="readiness-primary">
        <span className={`readiness-signal ${networkOnline ? 'healthy' : ''}`} />
        <div><span>Algorand {readiness?.network || 'TestNet'}</span><strong aria-live="polite">{statusLabel}</strong></div>
      </div>
      <div className="readiness-metric"><span>Spendable wallet balance</span><strong>{address ? readiness?.account ? algo(readiness.account.spendable) : 'Checking…' : 'Connect wallet'}</strong>{readiness?.account ? <small>{algo(readiness.account.minimumBalance)} held as network minimum</small> : null}</div>
      <div className="readiness-metric"><span>Verified contract</span><strong>{contractLabel}</strong>{readiness?.lastRound ? <small>Latest block {readiness.lastRound.toLocaleString()}</small> : null}</div>
      <div className="readiness-refresh"><button type="button" onClick={() => void refresh(true)} disabled={refreshing}>{refreshing ? 'Checking…' : 'Refresh status'}</button><small>{error || readiness?.appError || (updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Connecting to TestNet…')}</small></div>
    </section>
  )
}
