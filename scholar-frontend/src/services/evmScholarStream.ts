import {
  BrowserProvider,
  Contract,
  Interface,
  JsonRpcProvider,
  formatEther,
  getAddress,
  isAddress,
  parseEther,
  verifyMessage,
} from 'ethers'

export const SEPOLIA_CHAIN_ID = 11_155_111
export const SEPOLIA_CHAIN_HEX = '0xaa36a7'
export const SEPOLIA_EXPLORER = 'https://sepolia.etherscan.io'
const DEFAULT_RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const CONTRACT_STORAGE_KEY = 'scholarstream:evm-contract:v1'
let cachedReadonlyProvider: JsonRpcProvider | null = null

export const SCHOLARSTREAM_ABI = [
  'function MIN_RELEASE_INTERVAL() view returns (uint256)',
  'function MAX_STREAM_DURATION() view returns (uint256)',
  'function EMERGENCY_LIMIT_BPS() view returns (uint256)',
  'function totalOutstanding() view returns (uint256)',
  'function activeStreamCount() view returns (uint256)',
  'function solvent() view returns (bool)',
  'function streamExists(address beneficiary) view returns (bool)',
  'function getStream(address beneficiary) view returns ((address sponsor,address guardian,uint256 totalAmount,uint256 startTime,uint256 durationSeconds,uint256 withdrawnAmount,uint256 emergencyRequested,uint256 emergencyReleased,bool emergencySponsorApproved,bool emergencyGuardianApproved,bool paused,uint256 pauseStarted,uint256 totalPausedSeconds,uint256 releaseIntervalSeconds,bool exists))',
  'function getScheduleStatus(address beneficiary) view returns ((uint256 vestedAmount,uint256 availableAmount,uint256 unlockedReleases,uint256 totalReleases,uint256 nextReleaseTimestamp,uint256 releaseIntervalSeconds,bool paused))',
  'function getSponsorBeneficiaries(address sponsor) view returns (address[])',
  'function getTopUpQuote(address beneficiary,uint256 additionalReleases) view returns (uint256)',
  'function createStream(address beneficiary,address guardian,uint256 durationSeconds,uint256 releaseIntervalSeconds) payable',
  'function withdraw(address beneficiary) returns (uint256)',
  'function topUp(address beneficiary,uint256 additionalReleases) payable',
  'function setPaused(address beneficiary,bool shouldPause)',
  'function changeGuardian(address beneficiary,address newGuardian)',
  'function cancelStream(address beneficiary) returns (uint256)',
  'function requestEmergency(address beneficiary,uint256 amount)',
  'function resolveEmergency(address beneficiary,bool approve) returns (uint256)',
  'event StreamCreated(address indexed beneficiary,address indexed sponsor,address indexed guardian,uint256 totalAmount,uint256 durationSeconds,uint256 releaseIntervalSeconds,uint256 startTime)',
  'event StreamWithdrawn(address indexed beneficiary,address indexed caller,uint256 amount,uint256 cumulativeWithdrawn)',
  'event StreamToppedUp(address indexed beneficiary,address indexed sponsor,uint256 additionalAmount,uint256 additionalReleases,uint256 newTotalAmount,uint256 newDurationSeconds)',
  'event StreamPauseChanged(address indexed beneficiary,address indexed sponsor,bool paused,uint256 totalPausedSeconds)',
  'event GuardianChanged(address indexed beneficiary,address indexed sponsor,address indexed previousGuardian,address newGuardian)',
  'event StreamCancelled(address indexed beneficiary,address indexed sponsor,uint256 beneficiaryPayout,uint256 sponsorRefund,uint256 cumulativeWithdrawn)',
  'event EmergencyRequested(address indexed beneficiary,address indexed requester,uint256 amount)',
  'event EmergencyResolved(address indexed beneficiary,address indexed resolver,bool approved,bool sponsorApproved,bool guardianApproved,uint256 releasedAmount)',
] as const

interface EthereumProvider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>
  on?(event: string, listener: (...args: unknown[]) => void): void
  removeListener?(event: string, listener: (...args: unknown[]) => void): void
}

declare global {
  interface Window { ethereum?: EthereumProvider }
}

export interface EvmStreamRecord {
  sponsor: string
  guardian: string
  totalAmount: bigint
  startTime: number
  durationSeconds: number
  withdrawnAmount: bigint
  emergencyRequested: bigint
  emergencyReleased: bigint
  emergencySponsorApproved: boolean
  emergencyGuardianApproved: boolean
  paused: boolean
  pauseStarted: number
  totalPausedSeconds: number
  releaseIntervalSeconds: number
  exists: boolean
  vestedAmount: bigint
  availableAmount: bigint
  unlockedReleases: number
  totalReleases: number
  nextReleaseTimestamp: number
}

export interface EvmNetworkStatus {
  blockNumber: number
  contractAddress: string
  contractConfigured: boolean
  contractVerified: boolean
  walletBalance?: bigint
  totalOutstanding?: bigint
  activeStreamCount?: number
  solvent?: boolean
}

export interface EvmActivity {
  id: string
  name: string
  title: string
  detail: string
  txHash: string
  blockNumber: number
  amountWei: bigint
}

const iface = new Interface(SCHOLARSTREAM_ABI)

function injected(): EthereumProvider {
  if (!window.ethereum) throw new Error('MetaMask is not installed. Install the browser extension and try again.')
  return window.ethereum
}

function readonlyProvider(): JsonRpcProvider {
  cachedReadonlyProvider ??= new JsonRpcProvider(
    import.meta.env.VITE_SEPOLIA_RPC_URL || DEFAULT_RPC,
    SEPOLIA_CHAIN_ID,
    { staticNetwork: true },
  )
  return cachedReadonlyProvider
}

function readContract(address = getContractAddress()): Contract {
  if (!address) throw new Error('Enter the ScholarStream contract address deployed from Remix.')
  return new Contract(address, SCHOLARSTREAM_ABI, readonlyProvider())
}

async function writeContract(): Promise<Contract> {
  const provider = new BrowserProvider(injected() as never)
  const network = await provider.getNetwork()
  if (Number(network.chainId) !== SEPOLIA_CHAIN_ID) throw new Error('Switch MetaMask to Sepolia before submitting.')
  const address = getContractAddress()
  if (!address) throw new Error('Connect a deployed ScholarStream contract first.')
  return new Contract(address, SCHOLARSTREAM_ABI, await provider.getSigner())
}

export function getContractAddress(): string {
  const configured = String(import.meta.env.VITE_SCHOLARSTREAM_EVM_ADDRESS || '').trim()
  const stored = localStorage.getItem(CONTRACT_STORAGE_KEY) || ''
  const candidate = configured || stored
  return isAddress(candidate) ? getAddress(candidate) : ''
}

export async function saveAndVerifyContractAddress(value: string): Promise<string> {
  if (!isAddress(value)) throw new Error('Enter a valid EVM contract address beginning with 0x.')
  const address = getAddress(value)
  const provider = readonlyProvider()
  const code = await provider.getCode(address)
  if (code === '0x') throw new Error('No contract is deployed at that Sepolia address.')
  const contract = new Contract(address, SCHOLARSTREAM_ABI, provider)
  const [minimum, duration, emergency] = await Promise.all([
    contract.MIN_RELEASE_INTERVAL() as Promise<bigint>,
    contract.MAX_STREAM_DURATION() as Promise<bigint>,
    contract.EMERGENCY_LIMIT_BPS() as Promise<bigint>,
  ])
  if (minimum !== 60n || duration !== 31_536_000n || emergency !== 2_000n) {
    throw new Error('The address is not a compatible ScholarStream contract.')
  }
  localStorage.setItem(CONTRACT_STORAGE_KEY, address)
  return address
}

export async function connectMetaMask(): Promise<string> {
  const ethereum = injected()
  try {
    await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: SEPOLIA_CHAIN_HEX }] })
  } catch (reason) {
    const code = Number((reason as { code?: number }).code)
    if (code !== 4902) throw reason
    await ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: SEPOLIA_CHAIN_HEX,
        chainName: 'Sepolia',
        nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: [import.meta.env.VITE_SEPOLIA_RPC_URL || DEFAULT_RPC],
        blockExplorerUrls: [SEPOLIA_EXPLORER],
      }],
    })
  }
  const accounts = await ethereum.request({ method: 'eth_requestAccounts' }) as string[]
  if (!accounts[0] || !isAddress(accounts[0])) throw new Error('MetaMask did not return a valid account.')
  return getAddress(accounts[0])
}

export async function currentWallet(): Promise<string> {
  if (!window.ethereum) return ''
  const accounts = await window.ethereum.request({ method: 'eth_accounts' }) as string[]
  return accounts[0] && isAddress(accounts[0]) ? getAddress(accounts[0]) : ''
}

export function watchWallet(onChange: (address: string) => void): () => void {
  const provider = window.ethereum
  if (!provider?.on) return () => undefined
  const handleAccounts = (...values: unknown[]) => {
    const accounts = values[0] as string[] | undefined
    onChange(accounts?.[0] && isAddress(accounts[0]) ? getAddress(accounts[0]) : '')
  }
  const handleChain = () => onChange('')
  provider.on('accountsChanged', handleAccounts)
  provider.on('chainChanged', handleChain)
  return () => {
    provider.removeListener?.('accountsChanged', handleAccounts)
    provider.removeListener?.('chainChanged', handleChain)
  }
}

export async function readNetworkStatus(wallet?: string): Promise<EvmNetworkStatus> {
  const provider = readonlyProvider()
  const contractAddress = getContractAddress()
  const [blockNumber, walletBalance, code] = await Promise.all([
    provider.getBlockNumber(),
    wallet && isAddress(wallet) ? provider.getBalance(wallet) : Promise.resolve(undefined),
    contractAddress ? provider.getCode(contractAddress) : Promise.resolve('0x'),
  ])
  const status: EvmNetworkStatus = {
    blockNumber,
    contractAddress,
    contractConfigured: Boolean(contractAddress),
    contractVerified: false,
    walletBalance,
  }
  if (!contractAddress || code === '0x') return status
  try {
    const contract = new Contract(contractAddress, SCHOLARSTREAM_ABI, provider)
    const [minimum, duration, emergency, outstanding, activeCount, isSolvent] = await Promise.all([
      contract.MIN_RELEASE_INTERVAL() as Promise<bigint>,
      contract.MAX_STREAM_DURATION() as Promise<bigint>,
      contract.EMERGENCY_LIMIT_BPS() as Promise<bigint>,
      contract.totalOutstanding() as Promise<bigint>,
      contract.activeStreamCount() as Promise<bigint>,
      contract.solvent() as Promise<boolean>,
    ])
    status.contractVerified = minimum === 60n && duration === 31_536_000n && emergency === 2_000n
    status.totalOutstanding = outstanding
    status.activeStreamCount = Number(activeCount)
    status.solvent = isSolvent
  } catch { /* The UI reports an incompatible address without trusting its calls. */ }
  return status
}

export async function readStream(beneficiary: string): Promise<EvmStreamRecord | null> {
  if (!isAddress(beneficiary) || !getContractAddress()) return null
  const contract = readContract()
  const exists = await contract.streamExists(beneficiary) as boolean
  if (!exists) return null
  const [record, status] = await Promise.all([
    contract.getStream(beneficiary),
    contract.getScheduleStatus(beneficiary),
  ])
  return {
    sponsor: getAddress(record.sponsor), guardian: getAddress(record.guardian),
    totalAmount: record.totalAmount, startTime: Number(record.startTime),
    durationSeconds: Number(record.durationSeconds), withdrawnAmount: record.withdrawnAmount,
    emergencyRequested: record.emergencyRequested, emergencyReleased: record.emergencyReleased,
    emergencySponsorApproved: record.emergencySponsorApproved,
    emergencyGuardianApproved: record.emergencyGuardianApproved, paused: record.paused,
    pauseStarted: Number(record.pauseStarted), totalPausedSeconds: Number(record.totalPausedSeconds),
    releaseIntervalSeconds: Number(record.releaseIntervalSeconds), exists: record.exists,
    vestedAmount: status.vestedAmount, availableAmount: status.availableAmount,
    unlockedReleases: Number(status.unlockedReleases), totalReleases: Number(status.totalReleases),
    nextReleaseTimestamp: Number(status.nextReleaseTimestamp),
  }
}

export async function listSponsorStreams(sponsor: string): Promise<EvmStreamRecord[]> {
  if (!isAddress(sponsor) || !getContractAddress()) return []
  const contract = readContract()
  const addresses = await contract.getSponsorBeneficiaries(sponsor) as string[]
  const unique = [...new Set(addresses.map((address) => getAddress(address)))]
  const records = await Promise.all(unique.map(async (beneficiary) => {
    const stream = await readStream(beneficiary)
    return stream ? { ...stream, beneficiary } : null
  }))
  return records.filter((record): record is EvmStreamRecord & { beneficiary: string } => Boolean(record))
}

async function submit(method: string, args: unknown[], value?: bigint): Promise<string> {
  const contract = await writeContract()
  const transaction = await contract[method](...args, ...(value === undefined ? [] : [{ value }]))
  await transaction.wait()
  return transaction.hash as string
}

export function parseEth(value: string): bigint {
  try {
    const parsed = parseEther(value)
    if (parsed <= 0n || parsed > parseEther('10000')) throw new Error()
    return parsed
  } catch { throw new Error('Enter a valid ETH amount greater than zero.') }
}

export async function createStream(args: { beneficiary: string; guardian: string; amountEth: string; releases: number; intervalSeconds: number }): Promise<string> {
  if (!isAddress(args.beneficiary) || !isAddress(args.guardian)) throw new Error('Enter valid beneficiary and guardian addresses.')
  if (!Number.isSafeInteger(args.releases) || args.releases < 1 || args.releases > 10_000) throw new Error('Choose between 1 and 10,000 releases.')
  if (!Number.isSafeInteger(args.intervalSeconds) || args.intervalSeconds < 60) throw new Error('The release interval must be at least one minute.')
  const duration = args.releases * args.intervalSeconds
  if (!Number.isSafeInteger(duration) || duration > 31_536_000) throw new Error('The schedule cannot exceed one year.')
  return submit('createStream', [args.beneficiary, args.guardian, duration, args.intervalSeconds], parseEth(args.amountEth))
}

export const withdraw = (beneficiary: string) => submit('withdraw', [beneficiary])
export const setPaused = (beneficiary: string, paused: boolean) => submit('setPaused', [beneficiary, paused])
export const changeGuardian = (beneficiary: string, guardian: string) => {
  if (!isAddress(guardian)) throw new Error('Enter a valid guardian address.')
  return submit('changeGuardian', [beneficiary, guardian])
}
export const cancelStream = (beneficiary: string) => submit('cancelStream', [beneficiary])
export const requestEmergency = (beneficiary: string, amountEth: string) => submit('requestEmergency', [beneficiary, parseEth(amountEth)])
export const resolveEmergency = (beneficiary: string, approve: boolean) => submit('resolveEmergency', [beneficiary, approve])

export async function quoteTopUp(beneficiary: string, releases: number): Promise<bigint> {
  if (!Number.isSafeInteger(releases) || releases < 1) throw new Error('Enter at least one additional release.')
  return readContract().getTopUpQuote(beneficiary, releases) as Promise<bigint>
}

export async function topUp(beneficiary: string, releases: number): Promise<string> {
  const quote = await quoteTopUp(beneficiary, releases)
  return submit('topUp', [beneficiary, releases], quote)
}

export async function signAccountProof(address: string): Promise<{ message: string; signature: string }> {
  const provider = new BrowserProvider(injected() as never)
  const signer = await provider.getSigner()
  if (getAddress(await signer.getAddress()) !== getAddress(address)) throw new Error('The selected MetaMask account changed.')
  const message = `ScholarStream account proof\nAddress: ${getAddress(address)}\nChain: Sepolia (${SEPOLIA_CHAIN_ID})\nIssued: ${new Date().toISOString()}`
  return { message, signature: await signer.signMessage(message) }
}

export function verifyAccountProof(address: string, message: string, signature: string): boolean {
  try { return getAddress(verifyMessage(message, signature)) === getAddress(address) }
  catch { return false }
}

export async function readActivity(address: string): Promise<EvmActivity[]> {
  const contractAddress = getContractAddress()
  if (!contractAddress || !isAddress(address)) return []
  const provider = readonlyProvider()
  const latest = await provider.getBlockNumber()
  let logs
  try {
    logs = await provider.getLogs({ address: contractAddress, fromBlock: Math.max(0, latest - 100_000), toBlock: latest })
  } catch {
    logs = await provider.getLogs({ address: contractAddress, fromBlock: Math.max(0, latest - 10_000), toBlock: latest })
  }
  const normalized = getAddress(address)
  const items: EvmActivity[] = []
  for (const log of logs) {
    try {
      const parsed = iface.parseLog(log)
      if (!parsed) continue
      const values = Array.from(parsed.args).filter((value): value is string => typeof value === 'string' && isAddress(value)).map(getAddress)
      if (!values.includes(normalized)) continue
      const amount = ['totalAmount', 'amount', 'additionalAmount', 'beneficiaryPayout', 'releasedAmount']
        .map((name) => parsed.args[name]).find((value) => typeof value === 'bigint') as bigint | undefined
      const titles: Record<string, string> = {
        StreamCreated: 'Allowance created', StreamWithdrawn: 'Released funds withdrawn',
        StreamToppedUp: 'Allowance topped up', StreamPauseChanged: parsed.args.paused ? 'Allowance paused' : 'Allowance resumed',
        GuardianChanged: 'Guardian changed', StreamCancelled: 'Allowance cancelled',
        EmergencyRequested: 'Emergency funds requested', EmergencyResolved: parsed.args.approved ? 'Emergency decision approved' : 'Emergency request declined',
      }
      items.push({
        id: `${log.transactionHash}:${log.index}`, name: parsed.name,
        title: titles[parsed.name] || parsed.name,
        detail: `Block ${log.blockNumber.toLocaleString()}`,
        txHash: log.transactionHash, blockNumber: log.blockNumber, amountWei: amount || 0n,
      })
    } catch { /* Ignore logs that do not match the ScholarStream ABI. */ }
  }
  return items.sort((left, right) => right.blockNumber - left.blockNumber).slice(0, 40)
}

export function shortAddress(value: string, width = 5): string {
  return value ? `${value.slice(0, width + 2)}…${value.slice(-width)}` : '—'
}

export function displayEth(value?: bigint, digits = 4): string {
  if (value === undefined) return '—'
  const formatted = Number(formatEther(value))
  return `${formatted.toLocaleString(undefined, { maximumFractionDigits: digits })} ETH`
}
