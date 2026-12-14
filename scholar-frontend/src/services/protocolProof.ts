import algosdk from 'algosdk'
import type { TransactionSigner } from 'algosdk'
import { APP_ID, readProtocolDiagnostics } from './scholarStream'
import { getAlgodConfigFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'

const proofFormat = 'scholarstream-live-proof/v1' as const
const anchorPrefix = 'ScholarStream/proof/v1:'
const indexerUrl = import.meta.env.VITE_INDEXER_SERVER || 'https://testnet-idx.algonode.cloud'

export interface ProtocolProofAnchor {
  txId: string
  signer: string
  confirmedRound: number
}

export interface ProtocolProof {
  format: typeof proofFormat
  network: string
  genesisId: string
  appId: number
  appAddress: string
  capturedAt: string
  observedRounds: { start: number; end: number }
  contract: {
    version: 'arc28-events' | 'legacy'
    approvalSha256: string
    clearSha256: string
    abiMethods: number
    arc28Events: number
  }
  escrow: { balance: number; minimumBalance: number; spendable: number }
  state: {
    boxCount: number
    streamCount: number
    outstandingLiability: number
    commitmentSha256: string
  }
  subject?: {
    beneficiary: string
    boxNameBase64: string
    boxValueBase64: string
    boxValueSha256: string
  }
  proofSha256: string
  anchor?: ProtocolProofAnchor
}

export interface ProtocolProofVerification {
  proofValid: boolean
  liveStateMatches: boolean
  checkedRound: number
  checks: {
    documentIntegrity: boolean
    configuredNetwork: boolean
    configuredApplication: boolean
    verifiedContract: boolean
    liveState: boolean
    liveEscrow: boolean
    subjectIntegrity?: boolean
    subjectCurrent?: boolean
    anchor?: boolean
  }
}

interface IndexerTransactionResponse {
  transaction?: {
    id?: string
    sender?: string
    note?: string
    'confirmed-round'?: number
    'payment-transaction'?: { amount?: number; receiver?: string }
  }
}

function algodClient() {
  const config = getAlgodConfigFromViteEnvironment()
  return new algosdk.Algodv2(String(config.token), config.server, config.port)
}

function bytesToBase64(value: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < value.length; index += 1) binary += String.fromCharCode(value[index])
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function streamBoxName(address: string): Uint8Array {
  const prefix = new TextEncoder().encode('streams')
  const publicKey = algosdk.decodeAddress(address).publicKey
  const name = new Uint8Array(prefix.length + publicKey.length)
  name.set(prefix)
  name.set(publicKey, prefix.length)
  return name
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

async function sha256Bytes(value: Uint8Array): Promise<string> {
  const copy = new Uint8Array(value.length)
  copy.set(value)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copy))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function proofDigest(proof: Omit<ProtocolProof, 'proofSha256' | 'anchor'>): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(canonicalJson(proof)))
}

function proofPayload(proof: ProtocolProof): Omit<ProtocolProof, 'proofSha256' | 'anchor'> {
  const { proofSha256: _proofSha256, anchor: _anchor, ...payload } = proof
  return payload
}

function assertProof(value: unknown): asserts value is ProtocolProof {
  if (!value || typeof value !== 'object') throw new Error('The selected file is not a ScholarStream proof.')
  const proof = value as Partial<ProtocolProof>
  if (proof.format !== proofFormat || !Number.isSafeInteger(proof.appId) || !proof.proofSha256 || !proof.contract || !proof.escrow || !proof.state) {
    throw new Error('The selected file does not use the ScholarStream live-proof format.')
  }
}

export async function createProtocolProof(beneficiary?: string): Promise<ProtocolProof> {
  const diagnostics = await readProtocolDiagnostics()
  if (!APP_ID || !diagnostics.appVerified || !diagnostics.appAddress || !diagnostics.contractVersion || !diagnostics.approvalProgramHash || !diagnostics.clearProgramHash || !diagnostics.stateDigest) {
    throw new Error('A verified ScholarStream application is required before creating a proof.')
  }
  if (diagnostics.appBalance === undefined || diagnostics.appMinimumBalance === undefined || diagnostics.escrowSpendable === undefined || diagnostics.outstandingLiability === undefined) {
    throw new Error('The live escrow snapshot is incomplete. Refresh and try again.')
  }

  const algod = algodClient()
  let subject: ProtocolProof['subject']
  if (beneficiary) {
    if (!algosdk.isValidAddress(beneficiary)) throw new Error('Enter a valid Algorand beneficiary address.')
    try {
      const name = streamBoxName(beneficiary)
      const box = await algod.getApplicationBoxByName(APP_ID, name).do()
      subject = {
        beneficiary,
        boxNameBase64: bytesToBase64(name),
        boxValueBase64: bytesToBase64(box.value),
        boxValueSha256: await sha256Bytes(box.value),
      }
    } catch (reason) {
      if ((reason as { status?: number }).status !== 404) throw reason
      throw new Error('No active allowance box exists for that beneficiary.')
    }
  }

  const endStatus = await algod.status().do()
  const payload: Omit<ProtocolProof, 'proofSha256' | 'anchor'> = {
    format: proofFormat,
    network: diagnostics.network,
    genesisId: diagnostics.genesisId,
    appId: APP_ID,
    appAddress: diagnostics.appAddress,
    capturedAt: new Date().toISOString(),
    observedRounds: { start: diagnostics.lastRound, end: Number(endStatus.lastRound) },
    contract: {
      version: diagnostics.contractVersion,
      approvalSha256: diagnostics.approvalProgramHash,
      clearSha256: diagnostics.clearProgramHash,
      abiMethods: diagnostics.abiMethodCount,
      arc28Events: diagnostics.arc28EventCount,
    },
    escrow: {
      balance: diagnostics.appBalance,
      minimumBalance: diagnostics.appMinimumBalance,
      spendable: diagnostics.escrowSpendable,
    },
    state: {
      boxCount: diagnostics.boxCount || 0,
      streamCount: diagnostics.streamCount || 0,
      outstandingLiability: diagnostics.outstandingLiability,
      commitmentSha256: diagnostics.stateDigest,
    },
    ...(subject ? { subject } : {}),
  }
  return { ...payload, proofSha256: await proofDigest(payload) }
}

export async function anchorProtocolProof(proof: ProtocolProof, sender: string, signer: TransactionSigner): Promise<ProtocolProof> {
  if (!algosdk.isValidAddress(sender)) throw new Error('Connect a valid Algorand wallet before anchoring.')
  if (proof.anchor) return proof
  const algod = algodClient()
  const suggestedParams = await algod.getTransactionParams().do()
  const transaction = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender,
    receiver: sender,
    amount: 0,
    note: new TextEncoder().encode(`${anchorPrefix}${proof.proofSha256}`),
    suggestedParams,
  })
  const signed = await signer([transaction], [0])
  const submitted = await algod.sendRawTransaction(signed).do()
  const confirmation = await algosdk.waitForConfirmation(algod, submitted.txid, 6)
  return {
    ...proof,
    anchor: { txId: submitted.txid, signer: sender, confirmedRound: Number(confirmation.confirmedRound || 0) },
  }
}

async function verifyAnchor(proof: ProtocolProof): Promise<boolean | undefined> {
  if (!proof.anchor) return undefined
  const response = await fetch(`${indexerUrl}/v2/transactions/${encodeURIComponent(proof.anchor.txId)}`)
  if (!response.ok) return false
  const body = await response.json() as IndexerTransactionResponse
  const transaction = body.transaction
  if (!transaction) return false
  const payment = transaction['payment-transaction']
  const note = transaction.note ? new TextDecoder().decode(base64ToBytes(transaction.note)) : ''
  return transaction.id === proof.anchor.txId
    && transaction.sender === proof.anchor.signer
    && payment?.receiver === proof.anchor.signer
    && Number(payment?.amount || 0) === 0
    && note === `${anchorPrefix}${proof.proofSha256}`
    && Number(transaction['confirmed-round'] || 0) > 0
}

export async function verifyProtocolProof(value: unknown): Promise<{ proof: ProtocolProof; verification: ProtocolProofVerification }> {
  assertProof(value)
  const proof = value
  const [documentDigest, diagnostics, anchor] = await Promise.all([
    proofDigest(proofPayload(proof)),
    readProtocolDiagnostics(),
    verifyAnchor(proof),
  ])
  const configuredNetwork = proof.network === diagnostics.network && proof.genesisId === diagnostics.genesisId
  const configuredApplication = proof.appId === APP_ID && proof.appAddress === diagnostics.appAddress
  const verifiedContract = Boolean(diagnostics.appVerified
    && proof.contract.approvalSha256 === diagnostics.approvalProgramHash
    && proof.contract.clearSha256 === diagnostics.clearProgramHash)
  const liveState = proof.state.commitmentSha256 === diagnostics.stateDigest
    && proof.state.boxCount === diagnostics.boxCount
    && proof.state.streamCount === diagnostics.streamCount
    && proof.state.outstandingLiability === diagnostics.outstandingLiability
  const liveEscrow = proof.escrow.balance === diagnostics.appBalance
    && proof.escrow.minimumBalance === diagnostics.appMinimumBalance
    && proof.escrow.spendable === diagnostics.escrowSpendable

  let subjectIntegrity: boolean | undefined
  let subjectCurrent: boolean | undefined
  if (proof.subject) {
    const name = base64ToBytes(proof.subject.boxNameBase64)
    const valueBytes = base64ToBytes(proof.subject.boxValueBase64)
    subjectIntegrity = algosdk.isValidAddress(proof.subject.beneficiary)
      && sameBytes(name, streamBoxName(proof.subject.beneficiary))
      && await sha256Bytes(valueBytes) === proof.subject.boxValueSha256
    try {
      const liveBox = await algodClient().getApplicationBoxByName(proof.appId, name).do()
      subjectCurrent = sameBytes(liveBox.value, valueBytes)
    } catch {
      subjectCurrent = false
    }
  }

  const checks: ProtocolProofVerification['checks'] = {
    documentIntegrity: documentDigest === proof.proofSha256,
    configuredNetwork,
    configuredApplication,
    verifiedContract,
    liveState,
    liveEscrow,
    ...(subjectIntegrity === undefined ? {} : { subjectIntegrity }),
    ...(subjectCurrent === undefined ? {} : { subjectCurrent }),
    ...(anchor === undefined ? {} : { anchor }),
  }
  const proofValid = checks.documentIntegrity && configuredNetwork && configuredApplication && verifiedContract
    && subjectIntegrity !== false && anchor !== false
  return {
    proof,
    verification: {
      proofValid,
      liveStateMatches: proofValid && liveState && liveEscrow && subjectCurrent !== false,
      checkedRound: diagnostics.lastRound,
      checks,
    },
  }
}

export function downloadProtocolProof(proof: ProtocolProof): void {
  const file = new Blob([JSON.stringify(proof, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = `scholarstream-proof-app-${proof.appId}-${proof.observedRounds.end}.json`
  link.click()
  URL.revokeObjectURL(url)
}
