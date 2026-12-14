import { useEffect, useState } from 'react'
import type { TransactionItem } from '../services/transactions'

interface Props {
  items: TransactionItem[]
  onClearSettled: () => void
}

const explorer = (txId: string) => `https://sepolia.etherscan.io/tx/${txId}`

function elapsedLabel(startedAt: number, now: number): string {
  const seconds = Math.max(Math.floor((now - startedAt) / 1000), 0)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

export default function TransactionCenter({ items, onClearSettled }: Props) {
  const pendingCount = items.filter((item) => item.status === 'pending').length
  const failedCount = items.filter((item) => item.status === 'failed').length
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (pendingCount || failedCount) setOpen(true)
  }, [pendingCount, failedCount])

  useEffect(() => {
    if (!pendingCount) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pendingCount])

  const recentItems = items.slice(0, 8)
  const settledCount = items.length - pendingCount

  return <aside className={`transaction-center ${open ? 'open' : ''}`} aria-label="Transaction center">
    <button className="transaction-trigger" type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
      <span className={pendingCount ? 'transaction-pulse' : failedCount ? 'transaction-alert' : 'transaction-check'}>{pendingCount ? '' : failedCount ? '!' : '✓'}</span>
      <span>{pendingCount ? `${pendingCount} confirming` : failedCount ? `${failedCount} needs attention` : 'Transactions'}</span>
    </button>
    {open ? <div className="transaction-panel">
      <div className="transaction-heading"><div><span className="eyebrow">Sepolia testnet activity</span><h3>Transaction center</h3></div><button type="button" onClick={() => setOpen(false)} aria-label="Close transaction center">×</button></div>
      {!recentItems.length ? <div className="transaction-empty">Wallet actions and confirmations will appear here.</div> : <div className="transaction-list" aria-live="polite">{recentItems.map((item) => <article key={item.id} className={item.status}>
        <i />
        <div><strong>{item.title}</strong><p>{item.detail}</p>{item.status === 'pending' && now - item.startedAt > 45_000 ? <small>TestNet is taking longer than usual. Do not submit the same action again.</small> : null}</div>
        <div className="transaction-meta"><span>{item.status === 'pending' ? elapsedLabel(item.startedAt, now) : item.status}</span>{item.txId ? <a href={explorer(item.txId)} target="_blank" rel="noreferrer">Explorer ↗</a> : null}</div>
      </article>)}</div>}
      <div className="transaction-footer"><span>On-chain confirmation is the source of truth.</span>{settledCount ? <button type="button" onClick={onClearSettled}>Clear completed</button> : null}</div>
    </div> : null}
  </aside>
}
