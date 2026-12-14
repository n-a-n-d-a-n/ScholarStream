import algosdk from 'algosdk'
import contractSpec from '../contracts/ScholarStream.arc56.json'
import { APP_ID } from './scholarStream'

const indexerUrl = import.meta.env.VITE_INDEXER_SERVER || 'https://testnet-idx.algonode.cloud'

interface IndexerApplicationTransaction {
  'application-id'?: number
  'application-args'?: string[]
}

interface IndexerTransaction {
  id: string
  sender: string
  fee?: number
  group?: string
  'confirmed-round'?: number
  'round-time'?: number
  'application-transaction'?: IndexerApplicationTransaction
  logs?: string[]
}

interface IndexerHistoryResponse {
  transactions?: IndexerTransaction[]
}

export interface AccountHistoryEvent {
  txId: string
  method: string
  title: string
  detail: string
  sender: string
  fee: number
  groupId?: string
  round: number
  timestamp: number
}

const methodLabels: Record<string, { title: string; detail: string }> = {
  create_stream: { title: 'Allowance created', detail: 'Atomic funding payment and stream creation were confirmed.' },
  withdraw: { title: 'Released funds withdrawn', detail: 'The contract calculated vested funds and issued an inner payment.' },
  top_up: { title: 'Allowance topped up', detail: 'The sponsor atomically added funds and extended the schedule.' },
  set_paused: { title: 'Release schedule updated', detail: 'The sponsor changed the on-chain pause state.' },
  cancel_stream: { title: 'Allowance cancelled', detail: 'The contract paid vested funds, refunded the unvested balance, and closed the stream box.' },
  request_emergency: { title: 'Emergency funds requested', detail: 'An authorized account opened a two-party emergency request.' },
  resolve_emergency: { title: 'Emergency decision recorded', detail: 'A sponsor or guardian approval decision was recorded on-chain.' },
  get_stream: { title: 'Allowance state read', detail: 'The application record was read through its ARC-4 interface.' },
  available_to_withdraw: { title: 'Available balance calculated', detail: 'The contract calculated the currently vested amount.' },
}

const selectorToMethod = new Map(
  contractSpec.methods.map((method) => {
    const selector = new algosdk.ABIMethod(method).getSelector()
    return [Array.from(selector).join(','), method.name] as const
  }),
)
selectorToMethod.set(
  Array.from(new algosdk.ABIMethod({
    name: 'create_stream',
    args: [
      { type: 'pay', name: 'funding' },
      { type: 'address', name: 'beneficiary' },
      { type: 'address', name: 'delegate' },
      { type: 'uint64', name: 'total_amount' },
      { type: 'uint64', name: 'duration_seconds' },
    ],
    returns: { type: 'void' },
  }).getSelector()).join(','),
  'create_stream',
)

const eventSelectors: Record<string, string> = {
  StreamCreated: '4570f61a',
  StreamWithdrawn: '392a6839',
  StreamToppedUp: '5490d8ba',
  StreamPauseChanged: 'fc67b284',
  GuardianChanged: 'df55a6a1',
  StreamCancelled: '0de36980',
  EmergencyRequested: '72e19109',
  EmergencyResolved: '01df1f8e',
}

const eventBySelector = new Map<string, { name: string; decoder: algosdk.ABIType }>(
  contractSpec.events.map((event) => [
    eventSelectors[event.name],
    {
      name: event.name,
      decoder: algosdk.ABIType.from(`(${event.args.map((argument) => argument.type).join(',')})`),
    },
  ]),
)
eventBySelector.set('6e9d8544', {
  name: 'StreamCreatedLegacy',
  decoder: algosdk.ABIType.from('(address,address,address,uint64,uint64,uint64)'),
})

const microalgos = (value: unknown) => `${(Number(value) / 1_000_000).toFixed(3)} ALGO`
const shortAddress = (value: unknown) => typeof value === 'string' ? `${value.slice(0, 6)}…${value.slice(-4)}` : 'account'

function decodeContractEvent(encoded?: string): { name: string; title: string; detail: string } | null {
  if (!encoded) return null
  try {
    const log = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
    if (log.length < 4) return null
    const selector = Array.from(log.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const event = eventBySelector.get(selector)
    if (!event) return null
    const values = event.decoder.decode(log.slice(4)) as unknown[]

    switch (event.name) {
      case 'StreamCreated':
        return { name: event.name, title: 'Allowance created', detail: `${microalgos(values[3])} locked for ${shortAddress(values[0])} across ${Math.ceil(Number(values[4]) / Number(values[5]))} timed releases.` }
      case 'StreamCreatedLegacy':
        return { name: event.name, title: 'Allowance created', detail: `${microalgos(values[3])} locked for ${shortAddress(values[0])} across ${Math.ceil(Number(values[4]) / 86_400)} daily releases.` }
      case 'StreamWithdrawn':
        return { name: event.name, title: 'Released funds withdrawn', detail: `${microalgos(values[2])} released to ${shortAddress(values[0])}; ${microalgos(values[3])} withdrawn in total.` }
      case 'StreamToppedUp':
        return { name: event.name, title: 'Allowance topped up', detail: `${microalgos(values[2])} added with ${Number(values[3])} extra release${Number(values[3]) === 1 ? '' : 's'}; new principal is ${microalgos(values[4])}.` }
      case 'StreamPauseChanged':
        return { name: event.name, title: values[2] ? 'Allowance paused' : 'Allowance resumed', detail: `Sponsor ${shortAddress(values[1])} ${values[2] ? 'paused timed vesting' : 'resumed the release schedule'} on-chain.` }
      case 'GuardianChanged':
        return { name: event.name, title: 'Guardian rotated', detail: `Sponsor ${shortAddress(values[1])} replaced guardian ${shortAddress(values[2])} with ${shortAddress(values[3])}.` }
      case 'StreamCancelled':
        return { name: event.name, title: 'Allowance cancelled safely', detail: `${microalgos(values[2])} in vested funds paid to ${shortAddress(values[0])}; ${microalgos(values[3])} in unvested funds refunded to sponsor ${shortAddress(values[1])}.` }
      case 'EmergencyRequested':
        return { name: event.name, title: 'Emergency funds requested', detail: `${microalgos(values[2])} requested for ${shortAddress(values[0])}; sponsor and guardian approval are required.` }
      case 'EmergencyResolved': {
        const released = Number(values[5])
        const title = !values[2] ? 'Emergency request denied' : released > 0 ? 'Emergency funds released' : 'Emergency approval recorded'
        const detail = released > 0
          ? `${microalgos(released)} released after sponsor and guardian quorum.`
          : !values[2]
            ? `Resolver ${shortAddress(values[1])} denied and cleared the pending request.`
            : `Approval recorded: sponsor ${values[3] ? 'approved' : 'pending'}, guardian ${values[4] ? 'approved' : 'pending'}.`
        return { name: event.name, title, detail }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

function methodName(application?: IndexerApplicationTransaction): string {
  const encoded = application?.['application-args']?.[0]
  if (!encoded) return 'application_call'
  try {
    const selector = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
    return selectorToMethod.get(Array.from(selector).join(',')) || 'application_call'
  } catch { return 'application_call' }
}

export async function fetchAccountContractHistory(address: string, limit = 50): Promise<AccountHistoryEvent[]> {
  if (!APP_ID) return []
  const endpoint = `${indexerUrl}/v2/transactions?address=${encodeURIComponent(address)}&application-id=${APP_ID}&tx-type=appl&limit=${limit}`
  const response = await fetch(endpoint)
  if (!response.ok) throw new Error('Could not load the account contract history from TestNet.')
  const body = await response.json() as IndexerHistoryResponse
  return (body.transactions || []).flatMap<AccountHistoryEvent>((transaction) => {
    if (transaction['application-transaction']?.['application-id'] !== APP_ID) return []
    const method = methodName(transaction['application-transaction'])
    const contractEvent = decodeContractEvent(transaction.logs?.[0])
    const label = contractEvent || methodLabels[method] || { title: 'Contract call confirmed', detail: 'A ScholarStream application call changed or read on-chain state.' }
    return [{
      txId: transaction.id,
      method: contractEvent ? `ARC-28 · ${contractEvent.name}` : method,
      title: label.title,
      detail: label.detail,
      sender: transaction.sender,
      fee: transaction.fee || 0,
      groupId: transaction.group,
      round: transaction['confirmed-round'] || 0,
      timestamp: (transaction['round-time'] || 0) * 1_000,
    }]
  })
}
