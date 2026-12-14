export type TransactionStatus = 'pending' | 'confirmed' | 'failed'

export interface TransactionItem {
  id: string
  title: string
  detail: string
  status: TransactionStatus
  startedAt: number
  updatedAt: number
  txId?: string
}

const STORAGE_KEY = 'scholarstream:transactions:v1'
const STALE_AFTER_MS = 15 * 60 * 1000
let memoryItems: TransactionItem[] | null = null

function readStored(): TransactionItem[] {
  if (memoryItems) return memoryItems
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    memoryItems = Array.isArray(parsed) ? parsed as TransactionItem[] : []
  } catch { memoryItems = [] }
  return memoryItems
}

function write(items: TransactionItem[]): TransactionItem[] {
  const next = items.slice(0, 12)
  memoryItems = next
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) }
  catch { /* Storage can be unavailable in private browsing; in-memory state still works. */ }
  return next
}

export function getTransactionHistory(): TransactionItem[] {
  const now = Date.now()
  const items = readStored().map((item) => item.status === 'pending' && now - item.startedAt > STALE_AFTER_MS ? {
    ...item,
    status: 'failed' as const,
    detail: 'This browser stopped waiting. Check your wallet or the TestNet explorer before submitting again.',
    updatedAt: now,
  } : item)
  return write(items)
}

export function startTransaction(title: string, detail: string): { id: string; history: TransactionItem[] } {
  const now = Date.now()
  const item: TransactionItem = { id: crypto.randomUUID(), title, detail, status: 'pending', startedAt: now, updatedAt: now }
  return { id: item.id, history: write([item, ...readStored()]) }
}

export function settleTransaction(id: string, status: Exclude<TransactionStatus, 'pending'>, detail: string, txId?: string): TransactionItem[] {
  return write(readStored().map((item) => item.id === id ? { ...item, status, detail, txId, updatedAt: Date.now() } : item))
}

export function clearSettledTransactions(): TransactionItem[] {
  return write(readStored().filter((item) => item.status === 'pending'))
}
