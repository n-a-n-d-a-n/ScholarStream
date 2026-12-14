import { useEffect, useMemo, useState } from 'react'
import { ActivityItem } from '../services/activity'
import { fetchAccountContractHistory } from '../services/accountHistory'
import type { AccountHistoryEvent } from '../services/accountHistory'
import { fetchWalletInsights, WalletPayment } from '../services/algorandInsights'
import { ellipseAddress } from '../utils/ellipseAddress'

interface Props {
  items: ActivityItem[]
  address?: string
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(3)} ALGO`

export default function ActivityTimeline({ items, address }: Props) {
  const [payments, setPayments] = useState<WalletPayment[]>([])
  const [contractEvents, setContractEvents] = useState<AccountHistoryEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!address) { setPayments([]); setContractEvents([]); return }
    let cancelled = false
    setLoading(true)
    setError('')
    void Promise.allSettled([fetchWalletInsights(address, 20), fetchAccountContractHistory(address, 50)])
      .then(([paymentResult, contractResult]) => {
        if (cancelled) return
        setPayments(paymentResult.status === 'fulfilled' ? paymentResult.value.payments : [])
        setContractEvents(contractResult.status === 'fulfilled' ? contractResult.value : [])
        if (paymentResult.status === 'rejected' && contractResult.status === 'rejected') setError('Could not load TestNet account history.')
        else if (paymentResult.status === 'rejected' || contractResult.status === 'rejected') setError('Part of the TestNet history is temporarily unavailable.')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [address])

  const chainIds = useMemo(() => new Set([...payments.map((payment) => payment.id), ...contractEvents.map((event) => event.txId)]), [contractEvents, payments])
  const localItems = useMemo(() => items.filter((item) => !item.txId || !chainIds.has(item.txId)), [chainIds, items])

  return (
    <section className="feature-card activity-card">
      <div className="feature-heading">
        <div><span className="eyebrow">Authenticated account</span><h2>On-chain history</h2></div>
        <span className="privacy-pill">Stored on TestNet</span>
      </div>
      {address ? <div className="history-account"><i /><span><strong>{ellipseAddress(address, 9)}</strong><small>{contractEvents.length} contract calls · {payments.length} payments loaded from Algorand Indexer</small></span></div> : null}
      {loading && <div className="activity-loading">Reading permanent account history from the blockchain…</div>}
      {error && <p className="activity-error" role="status">{error} Confirmed records remain safely stored on TestNet.</p>}
      {(contractEvents.length || payments.length || localItems.length) ? <div className="activity-list">
        {contractEvents.map((event) => (
          <article className="contract-event" key={`contract-${event.txId}`}>
            <i />
            <div>
              <span className="activity-method">{event.method}</span>
              <strong>{event.title}</strong>
              <p>{event.detail}</p>
              <small>{event.timestamp ? new Date(event.timestamp).toLocaleString() : `Confirmed in round ${event.round.toLocaleString()}`} · sender {ellipseAddress(event.sender, 5)} · {event.fee.toLocaleString()} µALGO fee</small>
            </div>
            <a href={`https://testnet.explorer.perawallet.app/tx/${event.txId}`} target="_blank" rel="noreferrer">View call ↗</a>
          </article>
        ))}
        {payments.map((payment) => (
          <article key={payment.id}>
            <i className={payment.direction} />
            <div>
              <strong>{payment.direction === 'sent' ? 'Payment sent' : 'Payment received'}</strong>
              <p>{algo(payment.amount)} {payment.direction === 'sent' ? 'to' : 'from'} {ellipseAddress(payment.counterparty, 5)}</p>
              <small>{payment.timestamp ? new Date(payment.timestamp).toLocaleString() : 'Confirmed on TestNet'}</small>
            </div>
            <a href={`https://testnet.explorer.perawallet.app/tx/${payment.id}`} target="_blank" rel="noreferrer">View transaction ↗</a>
          </article>
        ))}
        {localItems.map((item) => (
          <article key={item.id}><i /><div><strong>{item.title}</strong><p>{item.detail}</p><small>{new Date(item.timestamp).toLocaleString()}</small></div>{item.txId && <a href={`https://testnet.explorer.perawallet.app/tx/${item.txId}`} target="_blank" rel="noreferrer">View transaction ↗</a>}</article>
        ))}
      </div> : !loading && <div className="feature-empty">{address ? 'No confirmed ScholarStream calls or payments were found for this account.' : 'Sign in with a wallet to load its permanent TestNet history.'}</div>}
    </section>
  )
}
