import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { isAddress } from 'ethers'
import { useSnackbar } from 'notistack'
import TransactionCenter from './components/TransactionCenter'
import { clearSettledTransactions, getTransactionHistory, settleTransaction, startTransaction } from './services/transactions'
import {
  SEPOLIA_CHAIN_ID, SEPOLIA_EXPLORER, cancelStream, changeGuardian, connectMetaMask,
  createStream, currentWallet, displayEth, getContractAddress, quoteTopUp, readActivity,
  readNetworkStatus, readStream, requestEmergency, resolveEmergency,
  saveAndVerifyContractAddress, setPaused, shortAddress, signAccountProof, topUp,
  verifyAccountProof, watchWallet, withdraw,
} from './services/evmScholarStream'
import type { EvmActivity, EvmNetworkStatus, EvmStreamRecord } from './services/evmScholarStream'

type DashboardTab = 'overview' | 'allowance' | 'activity' | 'mentor' | 'protocol' | 'account'
type Role = 'student' | 'sponsor'
const tabs: { id: DashboardTab; label: string; description: string }[] = [
  { id: 'overview', label: 'Overview', description: 'Today' },
  { id: 'allowance', label: 'Allowance', description: 'Funds' },
  { id: 'activity', label: 'Activity', description: 'Events' },
  { id: 'mentor', label: 'AI Mentor', description: 'Guidance' },
  { id: 'protocol', label: 'Protocol', description: 'Solidity' },
  { id: 'account', label: 'Account', description: 'Verify' },
]

function errorMessage(reason: unknown, fallback: string): string {
  if (reason && typeof reason === 'object') {
    const value = reason as { shortMessage?: string; reason?: string; message?: string }
    const message = value.shortMessage || value.reason || value.message
    if (message) return message.replace(/^execution reverted:\s*/i, '')
  }
  return fallback
}

function intervalLabel(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? '' : 's'}`
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hour${seconds === 3_600 ? '' : 's'}`
  return `${seconds / 60} minute${seconds === 60 ? '' : 's'}`
}

export default function EvmHome() {
  const { enqueueSnackbar } = useSnackbar()
  const linkedAddress = new URLSearchParams(window.location.search).get('beneficiary') || ''
  const [account, setAccount] = useState('')
  const [role, setRole] = useState<Role>('student')
  const [tab, setTab] = useState<DashboardTab>('overview')
  const [network, setNetwork] = useState<EvmNetworkStatus | null>(null)
  const [streamAddress, setStreamAddress] = useState(isAddress(linkedAddress) ? linkedAddress : '')
  const [streamSearch, setStreamSearch] = useState(isAddress(linkedAddress) ? linkedAddress : '')
  const [stream, setStream] = useState<EvmStreamRecord | null>(null)
  const [activity, setActivity] = useState<EvmActivity[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState('')
  const [transactions, setTransactions] = useState(getTransactionHistory)
  const [contractInput, setContractInput] = useState(getContractAddress())
  const [beneficiary, setBeneficiary] = useState('')
  const [guardian, setGuardian] = useState('')
  const [amount, setAmount] = useState('')
  const [releaseCount, setReleaseCount] = useState('')
  const [intervalValue, setIntervalValue] = useState('')
  const [intervalUnit, setIntervalUnit] = useState<'minutes' | 'hours' | 'days'>('minutes')
  const [topUpReleases, setTopUpReleases] = useState('')
  const [topUpQuote, setTopUpQuote] = useState<bigint | null>(null)
  const [emergencyAmount, setEmergencyAmount] = useState('')
  const [newGuardian, setNewGuardian] = useState('')
  const [proof, setProof] = useState<{ message: string; signature: string } | null>(null)
  const [mentorAdvice, setMentorAdvice] = useState<string[]>([])
  const [mentorModel, setMentorModel] = useState('')
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))

  const refreshNetwork = useCallback(async () => {
    try { setNetwork(await readNetworkStatus(account || undefined)) }
    catch (reason) { enqueueSnackbar(errorMessage(reason, 'Could not reach Sepolia.'), { variant: 'error' }) }
  }, [account, enqueueSnackbar])

  const refreshStream = useCallback(async (address = streamAddress, quiet = false) => {
    if (!address || !isAddress(address) || !getContractAddress()) { setStream(null); return }
    if (!quiet) setLoading(true)
    try { setStream(await readStream(address)) }
    catch (reason) {
      setStream(null)
      if (!quiet) enqueueSnackbar(errorMessage(reason, 'Could not read this stream.'), { variant: 'error' })
    } finally { if (!quiet) setLoading(false) }
  }, [enqueueSnackbar, streamAddress])

  const refreshActivity = useCallback(async () => {
    if (!account || !getContractAddress()) { setActivity([]); return }
    try { setActivity(await readActivity(account)) } catch { setActivity([]) }
  }, [account])

  useEffect(() => { void currentWallet().then(setAccount); return watchWallet(setAccount) }, [])
  useEffect(() => {
    if (!streamAddress && account) {
      setStreamAddress(account); setStreamSearch(account)
    }
  }, [account, streamAddress])
  useEffect(() => { void refreshNetwork() }, [refreshNetwork])
  useEffect(() => { void refreshStream() }, [refreshStream])
  useEffect(() => { void refreshActivity() }, [refreshActivity])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!account) { setProof(null); return }
    try {
      const value = JSON.parse(localStorage.getItem(`scholarstream:evm-proof:${account}`) || 'null') as { message: string; signature: string } | null
      setProof(value && verifyAccountProof(account, value.message, value.signature) ? value : null)
    } catch { setProof(null) }
  }, [account])

  const connect = async () => {
    setBusy('connect')
    try {
      const address = await connectMetaMask(); setAccount(address)
      if (!streamAddress) { setStreamAddress(address); setStreamSearch(address) }
      enqueueSnackbar('MetaMask connected to Sepolia.', { variant: 'success' })
    } catch (reason) { enqueueSnackbar(errorMessage(reason, 'Could not connect MetaMask.'), { variant: 'error' }) }
    finally { setBusy('') }
  }

  const runTransaction = async (title: string, detail: string, action: () => Promise<string>, success: string) => {
    if (!account) { await connect(); return }
    const pending = startTransaction(title, detail); setTransactions(pending.history); setBusy(title)
    try {
      const hash = await action()
      setTransactions(settleTransaction(pending.id, 'confirmed', success, hash))
      enqueueSnackbar(success, { variant: 'success' })
      await Promise.all([refreshStream(streamAddress, true), refreshNetwork(), refreshActivity()])
    } catch (reason) {
      const message = errorMessage(reason, `${title} failed.`)
      setTransactions(settleTransaction(pending.id, 'failed', message)); enqueueSnackbar(message, { variant: 'error' })
    } finally { setBusy('') }
  }

  const saveContract = async (event: FormEvent) => {
    event.preventDefault(); setBusy('contract')
    try {
      const verified = await saveAndVerifyContractAddress(contractInput.trim()); setContractInput(verified)
      enqueueSnackbar('Remix contract verified on Sepolia.', { variant: 'success' })
      await Promise.all([refreshNetwork(), refreshStream(streamAddress)])
    } catch (reason) { enqueueSnackbar(errorMessage(reason, 'Could not verify the contract.'), { variant: 'error' }) }
    finally { setBusy('') }
  }

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault()
    const unitSeconds = intervalUnit === 'days' ? 86_400 : intervalUnit === 'hours' ? 3_600 : 60
    const target = beneficiary
    await runTransaction('Creating allowance', `Approve ${amount} ETH for ${releaseCount} releases.`, () => createStream({ beneficiary: target, guardian, amountEth: amount, releases: Number(releaseCount), intervalSeconds: Number(intervalValue) * unitSeconds }), 'Allowance funded and confirmed on Sepolia.')
    if (isAddress(target)) { setStreamAddress(target); setStreamSearch(target); await refreshStream(target) }
  }

  const openStream = async (event: FormEvent) => {
    event.preventDefault()
    if (!isAddress(streamSearch)) { enqueueSnackbar('Enter a valid 0x EVM address.', { variant: 'warning' }); return }
    setStreamAddress(streamSearch); await refreshStream(streamSearch)
  }

  const calculateTopUp = async () => {
    try { setTopUpQuote(await quoteTopUp(streamAddress, Number(topUpReleases))) }
    catch (reason) { setTopUpQuote(null); enqueueSnackbar(errorMessage(reason, 'Could not quote this top-up.'), { variant: 'error' }) }
  }

  const createProof = async () => {
    if (!account) { await connect(); return }
    setBusy('proof')
    try {
      const next = await signAccountProof(account); setProof(next)
      localStorage.setItem(`scholarstream:evm-proof:${account}`, JSON.stringify(next))
      enqueueSnackbar('Account ownership signature verified.', { variant: 'success' })
    } catch (reason) { enqueueSnackbar(errorMessage(reason, 'Could not sign the proof.'), { variant: 'error' }) }
    finally { setBusy('') }
  }

  const askMentor = async () => {
    setBusy('mentor')
    try {
      const funded = activity.filter((item) => ['StreamCreated', 'StreamToppedUp'].includes(item.name)).reduce((sum, item) => sum + item.amountWei, 0n)
      const withdrawnTotal = activity.filter((item) => ['StreamWithdrawn', 'EmergencyResolved'].includes(item.name)).reduce((sum, item) => sum + item.amountWei, 0n)
      const response = await fetch('/api/mentor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ summary: { eventCount: activity.length, fundedWei: funded.toString(), withdrawnWei: withdrawnTotal.toString() }, allowance: stream ? { totalWei: stream.totalAmount.toString(), availableWei: stream.availableAmount.toString(), perReleaseWei: (stream.totalAmount / BigInt(stream.totalReleases)).toString(), unlockedReleases: stream.unlockedReleases, totalReleases: stream.totalReleases, releaseIntervalSeconds: stream.releaseIntervalSeconds, nextReleaseSeconds: Math.max(0, stream.nextReleaseTimestamp - now), paused: stream.paused } : null }) })
      const body = await response.json() as { advice?: string[]; model?: string; error?: string }
      if (!response.ok || !body.advice?.length) throw new Error(body.error || 'AI mentor is unavailable.')
      setMentorAdvice(body.advice); setMentorModel(body.model || 'Gemini')
    } catch (reason) { enqueueSnackbar(errorMessage(reason, 'AI mentor is unavailable.'), { variant: 'error' }) }
    finally { setBusy('') }
  }

  const progress = stream ? Math.min(100, Math.round(stream.unlockedReleases / stream.totalReleases * 100)) : 0
  const nextRelease = stream?.paused ? 'Paused' : stream?.nextReleaseTimestamp ? `${Math.max(0, stream.nextReleaseTimestamp - now)}s` : stream ? 'Complete' : '—'
  const isSponsor = Boolean(stream && account && stream.sponsor.toLowerCase() === account.toLowerCase())
  const isGuardian = Boolean(stream && account && stream.guardian.toLowerCase() === account.toLowerCase())
  const isBeneficiary = Boolean(stream && account && streamAddress.toLowerCase() === account.toLowerCase())
  const verifiedProof = Boolean(proof && account && verifyAccountProof(account, proof.message, proof.signature))
  const overview = useMemo(() => [
    ['Account', account ? shortAddress(account) : 'Not connected', account ? 'MetaMask on Sepolia' : 'Connect MetaMask'],
    ['Contract', network?.contractVerified ? 'Verified' : 'Setup needed', network?.contractAddress ? shortAddress(network.contractAddress) : 'Deploy in Remix'],
    ['Next release', nextRelease, stream ? intervalLabel(stream.releaseIntervalSeconds) : 'No active schedule'],
    ['Solvency', network?.solvent === true ? 'Solvent' : network?.solvent === false ? 'Attention' : 'Unknown', network?.totalOutstanding !== undefined ? displayEth(network.totalOutstanding) : 'Connect a contract'],
  ], [account, network, nextRelease, stream])

  return <div className="app-shell evm-app">
    <nav className="nav-bar"><a className="brand" href="#top"><span className="brand-mark">S</span> ScholarStream</a><div className="nav-links"><a href="#how">How it works</a><a href="#dashboard">Dashboard</a><a href="#dashboard" onClick={() => setTab('protocol')}>Protocol</a></div><button className="wallet-button" onClick={() => void connect()} disabled={busy === 'connect'}><span className={account ? 'status-dot connected' : 'status-dot'} />{account ? shortAddress(account) : busy === 'connect' ? 'Connecting…' : 'Connect MetaMask'}</button></nav>
    <main id="top">
      <section className="hero"><div className="hero-copy"><span className="eyebrow">Solidity streaming + AI financial mentor</span><h1>Funds that arrive on time.<br /><span>Rules enforced in code.</span></h1><p>A real student allowance escrow built in Solidity, deployed from Remix, signed with MetaMask, and publicly verifiable on Sepolia.</p><div className="hero-actions"><button className="primary-button fit" onClick={() => account ? document.getElementById('dashboard')?.scrollIntoView({ behavior: 'smooth' }) : void connect()}>{account ? 'Open dashboard' : 'Connect and begin'}</button><a className="text-link" href="#how">See the flow <span>→</span></a></div><div className="trust-row"><span>✓ Non-custodial</span><span>✓ Time-locked</span><span>✓ Publicly auditable</span></div></div><div className="hero-visual" aria-hidden="true"><div className="orb orb-one" /><div className="orb orb-two" /><div className="mini-card back"><span>Toolchain</span><strong>Remix + MetaMask</strong><small>Solidity 0.8.x</small></div><div className="mini-card front"><span className="live-pill"><i /> Sepolia testnet</span><small>Release cadence</small><strong>Minutes to days</strong><div className="mini-track"><i /></div><p><span>Sponsor funded</span><span>Student controlled</span></p></div></div></section>
      <section id="how" className="how-section"><span className="eyebrow">One contract, two test environments</span><h2>Test instantly. Prove it publicly.</h2><div className="steps-grid"><article><b>01</b><div className="step-icon">R</div><h3>Compile in Remix</h3><p>Use Remix VM and its pre-funded accounts for instant tests, then deploy identical bytecode to Sepolia.</p></article><article><b>02</b><div className="step-icon">M</div><h3>Fund with MetaMask</h3><p>A sponsor chooses real addresses, an amount, releases, and an exact minute, hour, or day interval.</p></article><article><b>03</b><div className="step-icon">✓</div><h3>Verify every action</h3><p>Withdrawals, pauses, top-ups, emergencies, and cancellations emit searchable Solidity events.</p></article></div></section>
      <section id="dashboard" className="dashboard-section">
        <div className="section-heading"><div><span className="eyebrow">Live EVM workspace</span><h2>{account ? role === 'student' ? 'Student dashboard' : 'Sponsor dashboard' : 'Connect MetaMask to begin'}</h2></div><div className="dashboard-actions"><div className="role-switch"><button className={role === 'student' ? 'active' : ''} onClick={() => setRole('student')}>Student</button><button className={role === 'sponsor' ? 'active' : ''} onClick={() => setRole('sponsor')}>Sponsor</button></div><span className="config-pill">Sepolia · Chain {SEPOLIA_CHAIN_ID}</span></div></div>
        <div className="workspace-tabs evm-tabs" role="tablist" aria-label="Dashboard sections">{tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}><span>{item.label}</span><small>{item.description}</small></button>)}</div>
        <div className={`readiness-panel ${network?.contractVerified ? '' : 'attention'}`}><div className="readiness-primary"><i className={`readiness-signal ${network?.blockNumber ? 'healthy' : ''}`} /><div><span>Ethereum Sepolia</span><strong>{network?.blockNumber ? `Online · block ${network.blockNumber.toLocaleString()}` : 'Connecting to RPC…'}</strong></div></div><div className="readiness-metric"><span>Wallet balance</span><strong>{account ? displayEth(network?.walletBalance) : 'Connect MetaMask'}</strong><small>Sepolia test ETH</small></div><div className="readiness-metric"><span>Solidity contract</span><strong>{network?.contractVerified ? 'Verified interface' : 'Setup required'}</strong><small>{network?.contractAddress ? shortAddress(network.contractAddress) : 'Deploy from Remix'}</small></div><div className="readiness-refresh"><button onClick={() => void Promise.all([refreshNetwork(), refreshStream(), refreshActivity()])}>Refresh state</button><small>Direct RPC reads</small></div></div>
        {!network?.contractVerified ? <form className="testnet-setup" onSubmit={saveContract}><div><strong>Connect the Remix deployment</strong><p>Deploy <code>solidity/ScholarStream.sol</code> to Sepolia, then paste its address. The site verifies deployed bytecode and protocol constants before enabling transactions.</p></div><div className="evm-contract-connect"><input aria-label="Sepolia contract address" placeholder="0x…" value={contractInput} onChange={(event) => setContractInput(event.target.value.trim())} /><button className="primary-button fit" disabled={busy === 'contract'}>{busy === 'contract' ? 'Verifying…' : 'Verify contract'}</button><a className="text-link" href="https://remix.ethereum.org" target="_blank" rel="noreferrer">Open Remix ↗</a></div></form> : null}
        <div className="workspace-pane">
          {tab === 'overview' ? <div className="workspace-overview"><div className="overview-hero-card"><div className="overview-hero-copy"><span className="eyebrow">Sepolia account</span><h3>{stream ? `${progress}% unlocked` : account ? 'Ready for a stream' : 'Your wallet is your login'}</h3><p>{stream ? `${stream.unlockedReleases} of ${stream.totalReleases} releases are unlocked by Solidity.` : 'Connect MetaMask, verify a Remix deployment, and open or create an allowance.'}</p><div className="overview-actions"><button onClick={() => setTab('allowance')}>Open allowance</button><button className="quiet" onClick={() => setTab('activity')}>View events</button></div></div><div className="overview-progress"><span>Contract progress</span><strong>{progress}%</strong><div className="overview-track"><i style={{ width: `${progress}%` }} /></div></div></div><div className="overview-metrics">{overview.map(([label, value, detail]) => <article key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>)}</div></div> : null}
          {tab === 'allowance' ? <div className="evm-allowance-stack"><form className="stream-search" onSubmit={openStream}><div><strong>Open a beneficiary stream</strong><small>Read any allowance directly from the verified Sepolia contract.</small></div><div className="stream-search-input"><input aria-label="Beneficiary address" placeholder="0x…" value={streamSearch} onChange={(event) => setStreamSearch(event.target.value.trim())} /><button>View stream</button></div></form>{loading ? <div className="empty-card">Loading Solidity state…</div> : stream ? <section className="stream-card"><div className="card-heading"><div><span className="eyebrow">Active Solidity stream</span><h2>{shortAddress(streamAddress, 7)}</h2></div><span className={`live-pill ${stream.paused ? 'paused' : ''}`}><i />{stream.paused ? 'Paused' : 'Releasing'}</span></div><div className="balance-panel"><span>Available now</span><strong>{displayEth(stream.availableAmount, 6)}</strong><small>{displayEth(stream.withdrawnAmount)} withdrawn from {displayEth(stream.totalAmount)}</small></div><div className={`live-stream-clock ${stream.paused ? 'paused' : ''}`}><div><i /><div><strong>{stream.paused ? 'Schedule frozen on-chain' : 'Block time controls the next tranche'}</strong><small>Every {intervalLabel(stream.releaseIntervalSeconds)}</small></div></div><div><span>Next release</span><strong>{nextRelease}</strong></div></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div><div className="progress-labels"><span>{stream.unlockedReleases} unlocked</span><span>{stream.totalReleases} total</span></div><div className="metric-grid"><div><span>Sponsor</span><strong>{shortAddress(stream.sponsor)}</strong></div><div><span>Guardian</span><strong>{shortAddress(stream.guardian)}</strong></div><div><span>Emergency used</span><strong>{displayEth(stream.emergencyReleased)}</strong></div></div><button className="primary-button" disabled={Boolean(busy) || (!isGuardian && !isBeneficiary) || stream.availableAmount === 0n} onClick={() => void runTransaction('Withdrawing released funds', 'Submit the withdrawal to Sepolia.', () => withdraw(streamAddress), 'Released ETH sent to the beneficiary.')}>{busy === 'Withdrawing released funds' ? 'Confirming…' : 'Withdraw available ETH'}</button><div className="evm-controls-grid"><article><strong>Emergency release</strong><p>Lifetime maximum is 20%; sponsor and guardian must both approve.</p><div className="evm-inline-form"><input type="number" min="0" step="0.0001" placeholder="ETH amount" value={emergencyAmount} onChange={(event) => setEmergencyAmount(event.target.value)} /><button disabled={Boolean(busy) || (!isGuardian && !isBeneficiary)} onClick={() => void runTransaction('Requesting emergency funds', 'Record a request on Sepolia.', () => requestEmergency(streamAddress, emergencyAmount), 'Emergency request recorded.')}>Request</button></div>{stream.emergencyRequested > 0n ? <div className="evm-decision"><span>Pending {displayEth(stream.emergencyRequested)}</span><button disabled={Boolean(busy) || (!isSponsor && !isGuardian)} onClick={() => void runTransaction('Approving emergency', 'Record approval.', () => resolveEmergency(streamAddress, true), 'Emergency decision recorded.')}>Approve</button><button disabled={Boolean(busy) || (!isSponsor && !isGuardian)} onClick={() => void runTransaction('Declining emergency', 'Clear request.', () => resolveEmergency(streamAddress, false), 'Emergency declined.')}>Decline</button></div> : null}</article><article><strong>Sponsor controls</strong><p>Solidity checks <code>msg.sender</code> for every protected action.</p><div className="evm-action-row"><button disabled={Boolean(busy) || !isSponsor} onClick={() => void runTransaction(stream.paused ? 'Resuming allowance' : 'Pausing allowance', 'Update the release clock.', () => setPaused(streamAddress, !stream.paused), stream.paused ? 'Allowance resumed.' : 'Allowance paused.')}>{stream.paused ? 'Resume' : 'Pause'}</button><button className="evm-danger" disabled={Boolean(busy) || !isSponsor} onClick={() => window.confirm('Cancel? Vested ETH goes to the student; only unvested ETH returns to the sponsor.') ? void runTransaction('Cancelling allowance', 'Settle funds atomically.', () => cancelStream(streamAddress), 'Allowance settled and cancelled.') : undefined}>Cancel safely</button></div></article><article><strong>Exact-rate top-up</strong><p>Add releases without changing their ETH value.</p><div className="evm-inline-form"><input type="number" min="1" step="1" placeholder="More releases" value={topUpReleases} onChange={(event) => { setTopUpReleases(event.target.value); setTopUpQuote(null) }} /><button disabled={!isSponsor || Boolean(busy)} onClick={() => void calculateTopUp()}>Quote</button></div>{topUpQuote !== null ? <div className="evm-decision"><span>{displayEth(topUpQuote, 6)}</span><button disabled={Boolean(busy) || !isSponsor} onClick={() => void runTransaction('Topping up allowance', 'Fund exact quote.', () => topUp(streamAddress, Number(topUpReleases)), 'Allowance extended.')}>Fund</button></div> : null}</article><article><strong>Rotate guardian</strong><p>Blocked during a pending emergency.</p><div className="evm-inline-form"><input placeholder="New 0x address" value={newGuardian} onChange={(event) => setNewGuardian(event.target.value.trim())} /><button disabled={Boolean(busy) || !isSponsor} onClick={() => void runTransaction('Changing guardian', 'Update guardian.', () => changeGuardian(streamAddress, newGuardian), 'Guardian changed.')}>Change</button></div></article></div></section> : <div className="empty-card"><strong>No active stream</strong><p>No allowance exists for this address in the connected contract.</p></div>}{role === 'sponsor' ? <section className="create-section embedded"><div className="create-intro"><span className="eyebrow">Payable Solidity transaction</span><h2>Create a new allowance</h2><p>MetaMask sends the complete test ETH allowance into escrow in the same transaction that creates its schedule.</p></div><form className="create-form" onSubmit={submitCreate}><label><span>Beneficiary address</span><input required placeholder="0x student address" value={beneficiary} onChange={(event) => setBeneficiary(event.target.value.trim())} /></label><label><span>Independent guardian</span><input required placeholder="0x guardian address" value={guardian} onChange={(event) => setGuardian(event.target.value.trim())} /><small>Must differ from sponsor and beneficiary.</small></label><div className="form-row"><label><span>Total allowance</span><div className="input-unit"><input required type="number" min="0.000001" max="10000" step="0.000001" value={amount} onChange={(event) => setAmount(event.target.value)} /><b>ETH</b></div></label><label><span>Number of releases</span><div className="input-unit"><input required type="number" min="1" max="10000" step="1" placeholder="Choose count" value={releaseCount} onChange={(event) => setReleaseCount(event.target.value)} /><b>RELEASES</b></div></label></div><div className="form-row"><label><span>Release every</span><input required type="number" min="1" step="1" placeholder="Choose interval" value={intervalValue} onChange={(event) => setIntervalValue(event.target.value)} /></label><label><span>Time unit</span><select value={intervalUnit} onChange={(event) => setIntervalUnit(event.target.value as typeof intervalUnit)}><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option></select><small>Minimum one minute; maximum total schedule one year.</small></label></div><button className="primary-button" disabled={Boolean(busy) || !network?.contractVerified}>{busy === 'Creating allowance' ? 'Confirming…' : account ? 'Fund allowance on Sepolia' : 'Connect MetaMask'}</button></form></section> : null}</div> : null}
          {tab === 'activity' ? <section className="activity-card"><div className="card-heading"><div><span className="eyebrow">Solidity event history</span><h2>Verified actions</h2></div><button className="notification-button" onClick={() => void refreshActivity()}>Refresh events</button></div>{activity.length ? <div className="activity-list">{activity.map((item) => <a key={item.id} href={`${SEPOLIA_EXPLORER}/tx/${item.txHash}`} target="_blank" rel="noreferrer"><span className="activity-icon">✓</span><div><strong>{item.title}</strong><small>{item.amountWei > 0n ? `${displayEth(item.amountWei)} · ` : ''}{item.detail}</small></div><b>View ↗</b></a>)}</div> : <div className="empty-card"><strong>No related events</strong><p>Confirmed contract events involving this account appear here.</p></div>}</section> : null}
          {tab === 'mentor' ? <section className="mentor-card"><div className="card-heading"><div><span className="eyebrow">Privacy-minimized AI</span><h2>Financial mentor</h2></div><span className="privacy-pill">No address sent</span></div><p className="evm-mentor-copy">Only aggregate event totals and allowance timing are sent. Wallet addresses, signatures, hashes, and private keys are excluded.</p><button className="primary-button fit" onClick={() => void askMentor()} disabled={busy === 'mentor'}>{busy === 'mentor' ? 'Generating…' : 'Analyze my allowance'}</button>{mentorAdvice.length ? <div className="evm-advice">{mentorAdvice.map((advice, index) => <article key={advice}><b>{String(index + 1).padStart(2, '0')}</b><p>{advice}</p></article>)}<small>Generated by {mentorModel} · educational guidance only</small></div> : null}</section> : null}
          {tab === 'protocol' ? <section className="protocol-console"><div className="protocol-header"><div><span className="eyebrow">Remix-deployed protocol</span><h2>Solidity, visible all the way down.</h2><p>Native Sepolia ETH is held by one non-upgradeable contract. Public getters and indexed events make it independently inspectable.</p></div><div className={`protocol-health ${network?.contractVerified ? 'verified' : ''}`}><i /><div><small>Contract status</small><strong>{network?.contractVerified ? 'Interface verified' : 'Not connected'}</strong></div></div></div><div className="protocol-metrics"><article><span>Chain ID</span><strong>{SEPOLIA_CHAIN_ID}</strong><small>Ethereum Sepolia</small></article><article><span>Active streams</span><strong>{network?.activeStreamCount ?? '—'}</strong><small>Contract counter</small></article><article><span>Outstanding</span><strong>{displayEth(network?.totalOutstanding)}</strong><small>Unpaid principal</small></article><article><span>Solvency</span><strong>{network?.solvent === true ? 'PASS' : network?.solvent === false ? 'FAIL' : '—'}</strong><small>balance ≥ liabilities</small></article></div><div className="proof-details"><div><span>Contract address</span>{network?.contractAddress ? <a href={`${SEPOLIA_EXPLORER}/address/${network.contractAddress}#code`} target="_blank" rel="noreferrer">{network.contractAddress}</a> : <code>Deploy in Remix and connect above</code>}</div><div><span>Compiler</span><code>Solidity ^0.8.24 · optimizer 200</code></div><div><span>Security</span><code>ReentrancyGuard · CEI · custom errors</code></div><div><span>Modes</span><code>Remix VM · Sepolia public testnet</code></div></div></section> : null}
          {tab === 'account' ? !account ? <div className="account-login-card"><div className="account-lock">M</div><span className="eyebrow">MetaMask login</span><h2>Your wallet is your account.</h2><p>Connect a Sepolia account. ScholarStream never receives your password, private key, or seed phrase.</p><button className="primary-button fit" onClick={() => void connect()}>Connect MetaMask</button></div> : <div className="account-grid"><section className="account-identity-card"><div className="account-card-heading"><div><span className="eyebrow">Connected identity</span><h2>MetaMask account</h2></div><span className={`verification-badge ${verifiedProof ? 'verified' : ''}`}><i />{verifiedProof ? 'Signature verified' : 'Connected'}</span></div><div className="account-address"><span>{account}</span><button onClick={() => void navigator.clipboard.writeText(account)}>Copy</button></div><div className="account-facts"><div><span>Network</span><strong>Sepolia</strong></div><div><span>Chain</span><strong>{SEPOLIA_CHAIN_ID}</strong></div><div><span>Balance</span><strong>{displayEth(network?.walletBalance)}</strong></div><div><span>Proof</span><strong>{verifiedProof ? 'Valid' : 'Optional'}</strong></div></div><button className="primary-button" disabled={busy === 'proof'} onClick={() => void createProof()}>{busy === 'proof' ? 'Check MetaMask…' : verifiedProof ? 'Renew proof' : 'Sign ownership proof'}</button>{proof ? <div className="verification-proof"><div><span>Recovered signer matches</span><strong>{shortAddress(account, 8)}</strong></div><button className="notification-button" onClick={() => void navigator.clipboard.writeText(JSON.stringify({ address: account, ...proof }, null, 2))}>Copy proof</button></div> : null}</section><aside className="security-card"><span className="eyebrow">Security model</span><h2>Nothing secret leaves MetaMask.</h2><div className="security-list"><div><i>1</i><p><strong>Connection</strong><span>Shares only the public 0x address.</span></p></div><div><i>2</i><p><strong>Transactions</strong><span>MetaMask shows contract, network, value, and gas.</span></p></div><div><i>3</i><p><strong>Proof</strong><span>A free message signature proves control.</span></p></div></div></aside></div> : null}
        </div>
      </section>
    </main>
    <footer><a className="brand" href="#top"><span className="brand-mark">S</span> ScholarStream</a><p>Steady funds. Stronger habits. Built with Solidity.</p><span>© 2026 Team Nexus</span></footer>
    <TransactionCenter items={transactions} onClearSettled={() => setTransactions(clearSettledTransactions())} />
  </div>
}
