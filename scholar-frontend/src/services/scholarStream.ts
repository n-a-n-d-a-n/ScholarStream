import algosdk, { AtomicTransactionComposer, TransactionSigner } from 'algosdk'
import { getAlgodConfigFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'
import contractSpec from '../contracts/ScholarStream.arc56.json'

export const BOX_RESERVE = 85_000
const networkName = import.meta.env.VITE_ALGOD_NETWORK || 'testnet'
const appIdStorageKey = `scholarstream:${networkName}:v5:appId`

function linkedAppId(): number {
  const candidate = Number(new URLSearchParams(window.location.search).get('appId') || 0)
  return Number.isSafeInteger(candidate) && candidate > 0 ? candidate : 0
}

const appIdFromLink = linkedAppId()
export const APP_ID = appIdFromLink || Number(localStorage.getItem(appIdStorageKey) || import.meta.env.VITE_SCHOLARSTREAM_APP_ID || 0)

if (appIdFromLink) localStorage.setItem(appIdStorageKey, String(appIdFromLink))

export interface StreamRecord {
  funder: string
  delegate: string
  totalAmount: number
  startTime: number
  duration: number
  withdrawn: number
  emergencyRequested: number
  emergencyReleased: number
  emergencySponsorApproved: boolean
  emergencyGuardianApproved: boolean
  paused: boolean
  pauseStarted: number
  totalPausedSeconds: number
  releaseInterval: number
}

export interface SponsorStream {
  beneficiary: string
  stream: StreamRecord
}

export interface NetworkReadiness {
  network: string
  lastRound: number
  appId: number
  appVerified: boolean
  appError?: string
  account?: {
    balance: number
    minimumBalance: number
    spendable: number
  }
}

export interface ProtocolDiagnostics {
  network: string
  lastRound: number
  genesisId: string
  minimumFee: number
  appId: number
  appAddress?: string
  appVerified: boolean
  appBalance?: number
  appMinimumBalance?: number
  boxCount?: number
  approvalProgramBytes: number
  clearProgramBytes: number
  abiMethodCount: number
  arc28EventCount: number
  contractVersion?: 'arc28-events' | 'legacy'
  approvalProgramHash?: string
  clearProgramHash?: string
  supportsCancellation?: boolean
  supportsGuardianRotation?: boolean
  streamCount?: number
  outstandingLiability?: number
  escrowSpendable?: number
  escrowSurplus?: number
  coverageRatio?: number
  fullyCollateralized?: boolean
  stateDigest?: string
}

const legacyStreamRecordType = algosdk.ABIType.from('(address,address,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64)')
const streamRecordType = algosdk.ABIType.from('(address,address,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64,uint64)')

function decodeStreamRecord(value: Uint8Array): StreamRecord {
  const decoded = (value.length >= 160 ? streamRecordType : legacyStreamRecordType).decode(value) as unknown[]
  return {
    funder: String(decoded[0]),
    delegate: String(decoded[1]),
    totalAmount: Number(decoded[2]),
    startTime: Number(decoded[3]),
    duration: Number(decoded[4]),
    withdrawn: Number(decoded[5]),
    emergencyRequested: Number(decoded[6]),
    emergencyReleased: Number(decoded[7]),
    emergencySponsorApproved: Number(decoded[8]) === 1,
    emergencyGuardianApproved: Number(decoded[9]) === 1,
    paused: Number(decoded[10]) === 1,
    pauseStarted: Number(decoded[11]),
    totalPausedSeconds: Number(decoded[12]),
    releaseInterval: decoded[13] === undefined ? 86_400 : Number(decoded[13]),
  }
}

function bytesToHex(value: Uint8Array): string {
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function digestBoxState(boxes: Array<{ name: Uint8Array; value: Uint8Array }>): Promise<string> {
  const ordered = [...boxes].sort((left, right) => bytesToHex(left.name).localeCompare(bytesToHex(right.name)))
  const size = ordered.reduce((total, box) => total + 6 + box.name.length + box.value.length, 0)
  const snapshot = new Uint8Array(size)
  const view = new DataView(snapshot.buffer)
  let offset = 0
  for (const box of ordered) {
    view.setUint16(offset, box.name.length)
    offset += 2
    snapshot.set(box.name, offset)
    offset += box.name.length
    view.setUint32(offset, box.value.length)
    offset += 4
    snapshot.set(box.value, offset)
    offset += box.value.length
  }
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', snapshot)))
}

const methods = {
  create: new algosdk.ABIMethod({
    name: 'create_stream',
    args: [
      { type: 'pay', name: 'funding' },
      { type: 'address', name: 'beneficiary' },
      { type: 'address', name: 'delegate' },
      { type: 'uint64', name: 'total_amount' },
      { type: 'uint64', name: 'duration_seconds' },
      { type: 'uint64', name: 'release_interval_seconds' },
    ],
    returns: { type: 'void' },
  }),
  createLegacy: new algosdk.ABIMethod({
    name: 'create_stream',
    args: [
      { type: 'pay', name: 'funding' },
      { type: 'address', name: 'beneficiary' },
      { type: 'address', name: 'delegate' },
      { type: 'uint64', name: 'total_amount' },
      { type: 'uint64', name: 'duration_seconds' },
    ],
    returns: { type: 'void' },
  }),
  withdraw: new algosdk.ABIMethod({
    name: 'withdraw',
    args: [{ type: 'address', name: 'beneficiary' }],
    returns: { type: 'uint64' },
  }),
  requestEmergency: new algosdk.ABIMethod({
    name: 'request_emergency',
    args: [
      { type: 'address', name: 'beneficiary' },
      { type: 'uint64', name: 'amount' },
    ],
    returns: { type: 'void' },
  }),
  resolveEmergency: new algosdk.ABIMethod({
    name: 'resolve_emergency',
    args: [
      { type: 'address', name: 'beneficiary' },
      { type: 'bool', name: 'approve' },
    ],
    returns: { type: 'uint64' },
  }),
  topUp: new algosdk.ABIMethod({
    name: 'top_up',
    args: [
      { type: 'pay', name: 'funding' },
      { type: 'address', name: 'beneficiary' },
      { type: 'uint64', name: 'additional_amount' },
      { type: 'uint64', name: 'additional_releases' },
    ],
    returns: { type: 'void' },
  }),
  setPaused: new algosdk.ABIMethod({
    name: 'set_paused',
    args: [
      { type: 'address', name: 'beneficiary' },
      { type: 'bool', name: 'paused' },
    ],
    returns: { type: 'void' },
  }),
  cancel: new algosdk.ABIMethod({
    name: 'cancel_stream',
    args: [{ type: 'address', name: 'beneficiary' }],
    returns: { type: 'uint64' },
  }),
  changeGuardian: new algosdk.ABIMethod({
    name: 'change_guardian',
    args: [
      { type: 'address', name: 'beneficiary' },
      { type: 'address', name: 'new_guardian' },
    ],
    returns: { type: 'void' },
  }),
}

function client() {
  const config = getAlgodConfigFromViteEnvironment()
  return new algosdk.Algodv2(String(config.token), config.server, config.port)
}

function decodeBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

interface ContractAttestation {
  version: 'arc28-events' | 'legacy'
  approvalHash: string
  clearHash: string
  supportsCancellation: boolean
  supportsGuardianRotation: boolean
}

const verifiedApps = new Map<number, Promise<ContractAttestation>>()

// Applications created before ARC-28 event support remain valid ScholarStream
// deployments. Their exact compiled program hashes are pinned here so an
// arbitrary application can never pass the frontend attestation check.
const pinnedProgramVersions: Array<{
  approval: string
  clear: string
  version: ContractAttestation['version']
  supportsCancellation: boolean
  supportsGuardianRotation: boolean
}> = [{
  approval: '75882b718def5a61a9aaa32ee0b15383c2861636f2f04ac01bd89d75dfe94143',
  clear: 'ed90f0d2da1f1d1abd773c45230651a292a90edbc12a7bf859a493a12a640ce7',
  version: 'legacy',
  supportsCancellation: false,
  supportsGuardianRotation: false,
}, {
  approval: 'af399c5a4ed448a52b0395163a68c3496d9b95945f1268e919248134b7faf6f7',
  clear: 'ed90f0d2da1f1d1abd773c45230651a292a90edbc12a7bf859a493a12a640ce7',
  version: 'arc28-events',
  supportsCancellation: false,
  supportsGuardianRotation: false,
}, {
  approval: '084554bbef93f0aac819ac5484106c769855342edd75c67c491b08e79889b944',
  clear: 'ed90f0d2da1f1d1abd773c45230651a292a90edbc12a7bf859a493a12a640ce7',
  version: 'arc28-events',
  supportsCancellation: true,
  supportsGuardianRotation: false,
}, {
  approval: '19079d277aa9f6bbc44c10b2171fbe5d7cb179ab81d1409e1dd309e58b7eb29d',
  clear: 'ed90f0d2da1f1d1abd773c45230651a292a90edbc12a7bf859a493a12a640ce7',
  version: 'arc28-events',
  supportsCancellation: true,
  supportsGuardianRotation: false,
}, {
  approval: 'f83270471de9d9fb806e11456788760c100c0ebf91f8a49635fd4212c967b1f5',
  clear: 'ed90f0d2da1f1d1abd773c45230651a292a90edbc12a7bf859a493a12a640ce7',
  version: 'arc28-events',
  supportsCancellation: true,
  supportsGuardianRotation: true,
}]

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

async function programHash(program: Uint8Array): Promise<string> {
  const copy = new Uint8Array(program.length)
  copy.set(program)
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', copy)))
}

async function assertScholarStreamApp(): Promise<ContractAttestation> {
  if (!APP_ID) throw new Error('Deploy the ScholarStream contract first.')
  let verification = verifiedApps.get(APP_ID)
  if (!verification) {
    verification = (async () => {
      const application = await client().getApplicationByID(APP_ID).do()
      const expectedApproval = decodeBase64(contractSpec.byteCode.approval)
      const expectedClear = decodeBase64(contractSpec.byteCode.clear)
      const currentProgramsMatch = sameBytes(application.params.approvalProgram, expectedApproval)
        && sameBytes(application.params.clearStateProgram, expectedClear)
      const [approvalHash, clearHash] = await Promise.all([
        programHash(application.params.approvalProgram),
        programHash(application.params.clearStateProgram),
      ])
      const pinnedVersion = pinnedProgramVersions.find((programs) => programs.approval === approvalHash && programs.clear === clearHash)
      if (!currentProgramsMatch && !pinnedVersion) {
        localStorage.removeItem(appIdStorageKey)
        throw new Error('This link does not point to a verified ScholarStream contract. No transaction was created.')
      }
      return {
        version: currentProgramsMatch ? 'arc28-events' : pinnedVersion!.version,
        approvalHash,
        clearHash,
        supportsCancellation: currentProgramsMatch || pinnedVersion!.supportsCancellation,
        supportsGuardianRotation: currentProgramsMatch || pinnedVersion!.supportsGuardianRotation,
      }
    })()
    verifiedApps.set(APP_ID, verification)
  }
  try {
    return await verification
  } catch (error) {
    verifiedApps.delete(APP_ID)
    throw error
  }
}

export async function readNetworkReadiness(address?: string): Promise<NetworkReadiness> {
  const algod = client()
  const [status, account, verification] = await Promise.all([
    algod.status().do(),
    address ? algod.accountInformation(address).do() : Promise.resolve(null),
    APP_ID
      ? assertScholarStreamApp().then(() => ({ verified: true, error: undefined })).catch((reason: unknown) => ({ verified: false, error: reason instanceof Error ? reason.message : 'Contract verification failed.' }))
      : Promise.resolve({ verified: false, error: undefined }),
  ])
  const balance = account ? Number(account.amount) : 0
  const minimumBalance = account ? Number(account.minBalance) : 0
  return {
    network: networkName,
    lastRound: Number(status.lastRound),
    appId: APP_ID,
    appVerified: verification.verified,
    appError: verification.error,
    account: account ? { balance, minimumBalance, spendable: Math.max(balance - minimumBalance, 0) } : undefined,
  }
}

export async function readProtocolDiagnostics(): Promise<ProtocolDiagnostics> {
  const algod = client()
  const [status, suggestedParams, verification] = await Promise.all([
    algod.status().do(),
    algod.getTransactionParams().do(),
    APP_ID
      ? assertScholarStreamApp().catch(() => null)
      : Promise.resolve(null),
  ])
  const base = {
    network: networkName,
    lastRound: Number(status.lastRound),
    genesisId: suggestedParams.genesisID || networkName,
    minimumFee: Number(suggestedParams.minFee),
    appId: APP_ID,
    appVerified: Boolean(verification),
    approvalProgramBytes: decodeBase64(contractSpec.byteCode.approval).length,
    clearProgramBytes: decodeBase64(contractSpec.byteCode.clear).length,
    abiMethodCount: contractSpec.methods.length,
    arc28EventCount: contractSpec.events.length,
    contractVersion: verification?.version,
    approvalProgramHash: verification?.approvalHash,
    clearProgramHash: verification?.clearHash,
    supportsCancellation: verification?.supportsCancellation,
    supportsGuardianRotation: verification?.supportsGuardianRotation,
  }
  if (!APP_ID || !verification) return base

  const appAddress = algosdk.getApplicationAddress(APP_ID)
  const [applicationAccount, boxes] = await Promise.all([
    algod.accountInformation(appAddress).do(),
    algod.getApplicationBoxes(APP_ID).max(1_000).do(),
  ])
  const streamBoxNames = boxes.boxes.map(({ name }) => name).filter(isStreamBox)
  const snapshots: Array<{ name: Uint8Array; value: Uint8Array }> = []
  for (let index = 0; index < streamBoxNames.length; index += 12) {
    const batch = streamBoxNames.slice(index, index + 12)
    const responses = await Promise.all(batch.map(async (name) => {
      try {
        const response = await algod.getApplicationBoxByName(APP_ID, name).do()
        return { name, value: response.value }
      } catch (reason) {
        if ((reason as { status?: number }).status === 404) return null
        throw reason
      }
    }))
    snapshots.push(...responses.filter((response): response is { name: Uint8Array; value: Uint8Array } => response !== null))
  }
  const outstandingLiability = snapshots.reduce((total, box) => {
    const stream = decodeStreamRecord(box.value)
    return total + Math.max(stream.totalAmount - stream.withdrawn, 0)
  }, 0)
  const appBalance = Number(applicationAccount.amount)
  const appMinimumBalance = Number(applicationAccount.minBalance)
  const escrowSpendable = Math.max(appBalance - appMinimumBalance, 0)
  return {
    ...base,
    appAddress: appAddress.toString(),
    appBalance,
    appMinimumBalance,
    boxCount: boxes.boxes.length,
    streamCount: snapshots.length,
    outstandingLiability,
    escrowSpendable,
    escrowSurplus: Math.max(escrowSpendable - outstandingLiability, 0),
    coverageRatio: outstandingLiability > 0 ? escrowSpendable / outstandingLiability : undefined,
    fullyCollateralized: escrowSpendable >= outstandingLiability,
    stateDigest: await digestBoxState(snapshots),
  }
}

async function assertSpendableBalance(address: string, required: number): Promise<void> {
  const account = await client().accountInformation(address).do()
  const spendable = Math.max(Number(account.amount) - Number(account.minBalance), 0)
  if (spendable < required) {
    const shortfall = (required - spendable) / 1_000_000
    throw new Error(`This wallet needs ${shortfall.toFixed(3)} more TestNet ALGO for this action and its network fees.`)
  }
}

export async function deployContract(sender: string, signer: TransactionSigner): Promise<number> {
  const approvalProgram = decodeBase64(contractSpec.byteCode.approval)
  const clearProgram = decodeBase64(contractSpec.byteCode.clear)
  const extraPages = Math.max(Math.ceil((approvalProgram.length + clearProgram.length) / 2_048) - 1, 0)
  await assertSpendableBalance(sender, 302_000 + (extraPages * 100_000))
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const createTxn = algosdk.makeApplicationCreateTxnFromObject({
    sender,
    onComplete: algosdk.OnApplicationComplete.NoOpOC,
    approvalProgram,
    clearProgram,
    numLocalInts: 0,
    numLocalByteSlices: 0,
    numGlobalInts: 0,
    numGlobalByteSlices: 0,
    extraPages,
    suggestedParams,
  })
  const signedCreate = await signer([createTxn], [0])
  const submitted = await algod.sendRawTransaction(signedCreate).do()
  const confirmation = await algosdk.waitForConfirmation(algod, submitted.txid, 6)
  const appId = Number(confirmation.applicationIndex)
  if (!appId) throw new Error('The deployment confirmed without an application ID.')

  const fundingParams = await algod.getTransactionParams().do()
  const fundingTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender,
    receiver: algosdk.getApplicationAddress(appId),
    amount: 200_000,
    suggestedParams: fundingParams,
  })
  const signedFunding = await signer([fundingTxn], [0])
  const fundingResult = await algod.sendRawTransaction(signedFunding).do()
  await algosdk.waitForConfirmation(algod, fundingResult.txid, 6)

  localStorage.setItem(appIdStorageKey, String(appId))
  verifiedApps.delete(appId)
  return appId
}

export async function verifyWalletOwnership(sender: string, signer: TransactionSigner): Promise<string> {
  await assertSpendableBalance(sender, 1_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const proof = `ScholarStream/v1:j${JSON.stringify({ type: 'wallet-verification', address: sender, issuedAt: Date.now(), nonce: crypto.randomUUID() })}`
  const verificationTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender,
    receiver: sender,
    amount: 0,
    note: new TextEncoder().encode(proof),
    suggestedParams,
  })
  const signed = await signer([verificationTxn], [0])
  const submitted = await algod.sendRawTransaction(signed).do()
  await algosdk.waitForConfirmation(algod, submitted.txid, 6)
  return submitted.txid
}

export function streamBoxName(beneficiary: string): Uint8Array {
  const prefix = new TextEncoder().encode('streams')
  const address = algosdk.decodeAddress(beneficiary).publicKey
  const result = new Uint8Array(prefix.length + address.length)
  result.set(prefix)
  result.set(address, prefix.length)
  return result
}

function isStreamBox(name: Uint8Array): boolean {
  const prefix = new TextEncoder().encode('streams')
  return name.length === prefix.length + 32 && prefix.every((value, index) => name[index] === value)
}

function beneficiaryFromBox(name: Uint8Array): string {
  return algosdk.encodeAddress(name.slice(7))
}

export async function readStream(beneficiary: string): Promise<StreamRecord | null> {
  if (!APP_ID) return null
  try {
    await assertScholarStreamApp()
    const response = await client().getApplicationBoxByName(APP_ID, streamBoxName(beneficiary)).do()
    return decodeStreamRecord(response.value)
  } catch (error) {
    const status = (error as { status?: number }).status
    if (status === 404) return null
    throw error
  }
}

export async function supportsStreamCancellation(): Promise<boolean> {
  if (!APP_ID) return false
  return (await assertScholarStreamApp()).supportsCancellation
}

export async function supportsGuardianRotation(): Promise<boolean> {
  if (!APP_ID) return false
  return (await assertScholarStreamApp()).supportsGuardianRotation
}

export async function listSponsorStreams(funder: string): Promise<SponsorStream[]> {
  await assertScholarStreamApp()
  const boxes = await client().getApplicationBoxes(APP_ID).max(200).do()
  const beneficiaries = boxes.boxes.map(({ name }) => name).filter(isStreamBox).map(beneficiaryFromBox)
  const matches: SponsorStream[] = []

  for (let index = 0; index < beneficiaries.length; index += 8) {
    const batch = beneficiaries.slice(index, index + 8)
    const records = await Promise.all(batch.map(async (beneficiary) => ({ beneficiary, stream: await readStream(beneficiary) })))
    for (const record of records) {
      if (record.stream?.funder === funder) matches.push({ beneficiary: record.beneficiary, stream: record.stream })
    }
  }

  return matches.sort((left, right) => {
    const emergencyDifference = Number(Boolean(right.stream.emergencyRequested)) - Number(Boolean(left.stream.emergencyRequested))
    return emergencyDifference || right.stream.startTime - left.stream.startTime
  })
}

export async function createStream(args: {
  sender: string
  beneficiary: string
  delegate: string
  amount: number
  duration: number
  releaseInterval: number
  signer: TransactionSigner
}): Promise<string> {
  const attestation = await assertScholarStreamApp()
  const isCurrentContract = attestation.supportsCancellation
  if (!isCurrentContract && args.releaseInterval !== 86_400) {
    throw new Error('This older contract supports daily releases only. Deploy the current contract to use minutes or hours.')
  }
  const boxReserve = isCurrentContract ? BOX_RESERVE : 80_000
  await assertSpendableBalance(args.sender, args.amount + boxReserve + 2_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const funding = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender: args.sender,
    receiver: algosdk.getApplicationAddress(APP_ID),
    amount: args.amount + boxReserve,
    suggestedParams,
  })
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: isCurrentContract ? methods.create : methods.createLegacy,
    methodArgs: isCurrentContract
      ? [{ txn: funding, signer: args.signer }, args.beneficiary, args.delegate, args.amount, args.duration, args.releaseInterval]
      : [{ txn: funding, signer: args.signer }, args.beneficiary, args.delegate, args.amount, args.duration],
    sender: args.sender,
    signer: args.signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(args.beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[result.txIDs.length - 1]
}

export async function withdrawStream(beneficiary: string, sender: string, signer: TransactionSigner): Promise<string> {
  await assertScholarStreamApp()
  await assertSpendableBalance(sender, 2_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  suggestedParams.flatFee = true
  suggestedParams.fee = 2_000n
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.withdraw,
    methodArgs: [beneficiary],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}

export async function requestEmergency(
  beneficiary: string,
  amount: number,
  sender: string,
  signer: TransactionSigner,
): Promise<string> {
  await assertScholarStreamApp()
  await assertSpendableBalance(sender, 1_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.requestEmergency,
    methodArgs: [beneficiary, amount],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}

export async function resolveEmergency(
  beneficiary: string,
  approve: boolean,
  sender: string,
  signer: TransactionSigner,
): Promise<string> {
  await assertScholarStreamApp()
  await assertSpendableBalance(sender, 2_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  suggestedParams.flatFee = true
  suggestedParams.fee = 2_000n
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.resolveEmergency,
    methodArgs: [beneficiary, approve],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}

export async function topUpStream(args: {
  beneficiary: string
  amount: number
  releases: number
  sender: string
  signer: TransactionSigner
}): Promise<string> {
  await assertScholarStreamApp()
  await assertSpendableBalance(args.sender, args.amount + 2_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const funding = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender: args.sender,
    receiver: algosdk.getApplicationAddress(APP_ID),
    amount: args.amount,
    suggestedParams,
  })
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.topUp,
    methodArgs: [{ txn: funding, signer: args.signer }, args.beneficiary, args.amount, args.releases],
    sender: args.sender,
    signer: args.signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(args.beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[result.txIDs.length - 1]
}

export async function setStreamPaused(
  beneficiary: string,
  paused: boolean,
  sender: string,
  signer: TransactionSigner,
): Promise<string> {
  await assertScholarStreamApp()
  await assertSpendableBalance(sender, 1_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.setPaused,
    methodArgs: [beneficiary, paused],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}

export async function changeStreamGuardian(
  beneficiary: string,
  newGuardian: string,
  sender: string,
  signer: TransactionSigner,
): Promise<string> {
  const attestation = await assertScholarStreamApp()
  if (!attestation.supportsGuardianRotation) {
    throw new Error('This deployed ScholarStream version predates guardian rotation. Deploy the current contract to use it.')
  }
  await assertSpendableBalance(sender, 1_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.changeGuardian,
    methodArgs: [beneficiary, newGuardian],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}

export async function cancelStream(
  beneficiary: string,
  sender: string,
  signer: TransactionSigner,
): Promise<string> {
  const attestation = await assertScholarStreamApp()
  if (!attestation.supportsCancellation) {
    throw new Error('This deployed ScholarStream version predates protected cancellation. Deploy the current contract to use it.')
  }
  await assertSpendableBalance(sender, 3_000)
  const algod = client()
  const suggestedParams = await algod.getTransactionParams().do()
  suggestedParams.flatFee = true
  suggestedParams.fee = 3_000n
  const composer = new AtomicTransactionComposer()
  composer.addMethodCall({
    appID: APP_ID,
    method: methods.cancel,
    methodArgs: [beneficiary],
    sender,
    signer,
    suggestedParams,
    boxes: [{ appIndex: 0, name: streamBoxName(beneficiary) }],
  })
  const result = await composer.execute(algod, 4)
  return result.txIDs[0]
}
