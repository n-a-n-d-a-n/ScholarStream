const INDEXER_URL = import.meta.env.VITE_INDEXER_SERVER || 'https://testnet-idx.algonode.cloud'

interface IndexerPayment {
  amount?: number
  receiver?: string
}

interface IndexerTransaction {
  id: string
  sender: string
  'round-time'?: number
  'payment-transaction'?: IndexerPayment
}

interface IndexerResponse {
  transactions?: IndexerTransaction[]
}

export interface WalletPayment {
  id: string
  direction: 'sent' | 'received'
  amount: number
  counterparty: string
  timestamp: number
}

export interface WalletInsights {
  payments: WalletPayment[]
  summary: {
    transactionCount: number
    spentMicroalgos: number
    receivedMicroalgos: number
    largestExpenseMicroalgos: number
  }
  advice: string[]
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(2)} ALGO`

export async function fetchWalletInsights(address: string, limit = 25): Promise<WalletInsights> {
  const endpoint = `${INDEXER_URL}/v2/accounts/${encodeURIComponent(address)}/transactions?tx-type=pay&limit=${limit}`
  const response = await fetch(endpoint)
  if (!response.ok) throw new Error('Algorand activity is temporarily unavailable.')
  const body = await response.json() as IndexerResponse
  const payments = (body.transactions || []).flatMap<WalletPayment>((transaction) => {
    const payment = transaction['payment-transaction']
    if (!payment?.amount || !payment.receiver) return []
    const sent = transaction.sender === address
    return [{
      id: transaction.id,
      direction: sent ? 'sent' : 'received',
      amount: payment.amount,
      counterparty: sent ? payment.receiver : transaction.sender,
      timestamp: (transaction['round-time'] || 0) * 1000,
    }]
  })

  const sent = payments.filter((payment) => payment.direction === 'sent')
  const received = payments.filter((payment) => payment.direction === 'received')
  const spentMicroalgos = sent.reduce((total, payment) => total + payment.amount, 0)
  const receivedMicroalgos = received.reduce((total, payment) => total + payment.amount, 0)
  const largestExpenseMicroalgos = sent.reduce((largest, payment) => Math.max(largest, payment.amount), 0)
  const advice: string[] = []

  if (!payments.length) {
    advice.push('No payments yet. Decide today’s essentials before making the first withdrawal.')
    advice.push('Keep part of each release unspent so unexpected costs do not become emergencies.')
  } else {
    const net = receivedMicroalgos - spentMicroalgos
    advice.push(net >= 0
      ? `Recent cash flow is positive by ${algo(net)} across ${payments.length} payments.`
      : `Recent outgoing payments exceed incoming funds by ${algo(Math.abs(net))}; slow the next discretionary purchase.`)
    if (largestExpenseMicroalgos) advice.push(`Your largest recent payment was ${algo(largestExpenseMicroalgos)}. Compare purchases of that size with the next scheduled release before confirming.`)
    advice.push('A 10% buffer from each release creates breathing room without blocking everyday spending.')
  }

  return {
    payments,
    summary: { transactionCount: payments.length, spentMicroalgos, receivedMicroalgos, largestExpenseMicroalgos },
    advice: advice.slice(0, 3),
  }
}
