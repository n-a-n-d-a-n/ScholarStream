export interface AccountVerificationRecord {
  address: string
  txId: string
  verifiedAt: number
}

const key = (address: string) => `scholarstream:account-verification:v1:${address}`
const indexerUrl = import.meta.env.VITE_INDEXER_SERVER || 'https://testnet-idx.algonode.cloud'

interface IndexerProof {
  transaction?: {
    id?: string
    sender?: string
    note?: string
    'confirmed-round'?: number
    'round-time'?: number
    'payment-transaction'?: { amount?: number; receiver?: string }
  }
}

interface IndexerProofSearch {
  transactions?: NonNullable<IndexerProof['transaction']>[]
}

const proofPrefix = 'ScholarStream/v1:j'

function verificationFromTransaction(
  transaction: NonNullable<IndexerProof['transaction']>,
  expectedAddress: string,
): AccountVerificationRecord | null {
  const payment = transaction['payment-transaction']
  let note = ''
  try { note = transaction.note ? atob(transaction.note) : '' }
  catch { return null }
  if (!note.startsWith(proofPrefix)) return null
  let proof: { type?: string; address?: string; issuedAt?: number } = {}
  try { proof = JSON.parse(note.slice(proofPrefix.length)) as typeof proof }
  catch { return null }
  if (!transaction.id
    || !transaction['confirmed-round']
    || transaction.sender !== expectedAddress
    || payment?.receiver !== expectedAddress
    || payment.amount !== 0
    || proof.type !== 'wallet-verification'
    || proof.address !== expectedAddress) return null
  return {
    address: expectedAddress,
    txId: transaction.id,
    verifiedAt: (transaction['round-time'] || 0) * 1_000 || proof.issuedAt || Date.now(),
  }
}

export function getAccountVerification(address?: string | null): AccountVerificationRecord | null {
  if (!address) return null
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key(address)) || 'null')
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as Partial<AccountVerificationRecord>
    return record.address === address && typeof record.txId === 'string' && typeof record.verifiedAt === 'number'
      ? record as AccountVerificationRecord
      : null
  } catch { return null }
}

export function saveAccountVerification(address: string, txId: string): AccountVerificationRecord {
  const record = { address, txId, verifiedAt: Date.now() }
  try { localStorage.setItem(key(address), JSON.stringify(record)) }
  catch { /* The proof remains on-chain even when browser storage is unavailable. */ }
  return record
}

export async function validateAccountVerification(record: AccountVerificationRecord): Promise<boolean> {
  const response = await fetch(`${indexerUrl}/v2/transactions/${encodeURIComponent(record.txId)}`)
  if (!response.ok) return false
  const { transaction } = await response.json() as IndexerProof
  return Boolean(transaction && verificationFromTransaction({ ...transaction, id: record.txId }, record.address))
}

export async function discoverAccountVerification(address: string): Promise<AccountVerificationRecord | null> {
  const notePrefix = encodeURIComponent(btoa(proofPrefix))
  const endpoint = `${indexerUrl}/v2/transactions?address=${encodeURIComponent(address)}&address-role=sender&tx-type=pay&note-prefix=${notePrefix}&limit=20`
  const response = await fetch(endpoint)
  if (!response.ok) throw new Error('Could not search TestNet for an ownership proof.')
  const body = await response.json() as IndexerProofSearch
  for (const transaction of body.transactions || []) {
    const record = verificationFromTransaction(transaction, address)
    if (record) return record
  }
  return null
}
