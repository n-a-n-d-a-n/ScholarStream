import { useCallback, useEffect, useState } from 'react'
import contractSpec from '../contracts/ScholarStream.arc56.json'
import { APP_ID, readProtocolDiagnostics } from '../services/scholarStream'
import type { ProtocolDiagnostics, StreamRecord } from '../services/scholarStream'
import { cadenceLabel } from '../services/releaseSchedule'

interface Props {
  beneficiary?: string
  stream: StreamRecord | null
}

const algo = (microalgos?: number) => microalgos === undefined ? '—' : `${(microalgos / 1_000_000).toFixed(3)} ALGO`
const shortAddress = (address?: string) => address ? `${address.slice(0, 8)}…${address.slice(-6)}` : '—'
const appExplorer = (appId: number) => `https://testnet.explorer.perawallet.app/application/${appId}`

export default function ProtocolConsole({ beneficiary, stream }: Props) {
  const [diagnostics, setDiagnostics] = useState<ProtocolDiagnostics | null>(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async (showProgress = false) => {
    if (showProgress) setRefreshing(true)
    try {
      setDiagnostics(await readProtocolDiagnostics())
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read protocol telemetry from TestNet.')
    } finally {
      if (showProgress) setRefreshing(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const appReady = Boolean(diagnostics?.appVerified && diagnostics.appId)
  const escrowSpendable = diagnostics?.appBalance === undefined || diagnostics.appMinimumBalance === undefined
    ? undefined
    : Math.max(diagnostics.appBalance - diagnostics.appMinimumBalance, 0)
  const coverage = diagnostics?.coverageRatio
  const auditReady = diagnostics?.fullyCollateralized !== undefined

  return (
    <div className="protocol-console">
      <section className="protocol-header">
        <div>
          <span className="eyebrow">Protocol console</span>
          <h2>Inspect the system on-chain.</h2>
          <p>Live Algorand telemetry, compiled contract evidence, ABI surface, and the selected allowance state—shown without a private backend or fabricated records.</p>
        </div>
        <div className={`protocol-health ${appReady ? 'verified' : ''}`}>
          <i />
          <span><small>Deployment integrity</small><strong>{diagnostics ? appReady ? 'Bytecode verified' : APP_ID ? 'Verification failed' : 'Not deployed' : 'Checking TestNet…'}</strong></span>
        </div>
      </section>

      {error ? <div className="protocol-error"><span>{error}</span><button type="button" onClick={() => void refresh(true)}>Retry</button></div> : null}

      <section className="telemetry-grid" aria-label="Live protocol telemetry">
        <article><span>Consensus network</span><strong>Algorand TestNet</strong><small>{diagnostics?.genesisId || 'Reading genesis ID…'}</small></article>
        <article><span>Latest confirmed round</span><strong>{diagnostics ? diagnostics.lastRound.toLocaleString() : '—'}</strong><small>Queried from Algod</small></article>
        <article><span>Minimum transaction fee</span><strong>{diagnostics ? `${diagnostics.minimumFee.toLocaleString()} µALGO` : '—'}</strong><small>Current suggested parameters</small></article>
        <article><span>Application state boxes</span><strong>{diagnostics?.boxCount?.toLocaleString() ?? '—'}</strong><small>One ARC-4 record per allowance</small></article>
        <article><span>App escrow balance</span><strong>{algo(diagnostics?.appBalance)}</strong><small>{escrowSpendable === undefined ? 'Awaiting verified app' : `${algo(escrowSpendable)} above minimum`}</small></article>
        <article><span>ARC-4 interface</span><strong>{diagnostics?.abiMethodCount ?? contractSpec.methods.length} methods</strong><small>{diagnostics?.arc28EventCount ?? contractSpec.events.length} ARC-28 event types</small></article>
      </section>

      <section className="protocol-grid">
        <article className="protocol-card deployment-card">
          <div className="protocol-card-heading"><div><span className="eyebrow">Verified deployment</span><h3>Contract fingerprint</h3></div><button type="button" onClick={() => void refresh(true)} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh live data'}</button></div>
          <dl className="technical-list">
            <div><dt>Application ID</dt><dd>{diagnostics?.appId || 'Not deployed'}</dd></div>
            <div><dt>Application address</dt><dd title={diagnostics?.appAddress}>{shortAddress(diagnostics?.appAddress)}</dd></div>
            <div><dt>Approval program</dt><dd>{diagnostics ? `${diagnostics.approvalProgramBytes.toLocaleString()} bytes` : '—'}</dd></div>
            <div><dt>Clear program</dt><dd>{diagnostics ? `${diagnostics.clearProgramBytes.toLocaleString()} bytes` : '—'}</dd></div>
            <div><dt>Verified release</dt><dd>{diagnostics?.contractVersion === 'arc28-events' ? 'ARC-28 event build' : diagnostics?.contractVersion === 'legacy' ? 'Legacy pinned bytecode' : '—'}</dd></div>
            <div><dt>Guardian rotation</dt><dd>{diagnostics?.supportsGuardianRotation ? 'Enabled on-chain' : diagnostics?.appVerified ? 'Not in deployed release' : '—'}</dd></div>
            <div><dt>State model</dt><dd>BoxMap&lt;Address, StreamRecord&gt;</dd></div>
            <div><dt>Custody model</dt><dd>Application escrow + inner payments</dd></div>
          </dl>
          {diagnostics?.appId ? <a className="protocol-link" href={appExplorer(diagnostics.appId)} target="_blank" rel="noreferrer">Inspect application on TestNet ↗</a> : <p className="protocol-note">Deploy the contract from the Allowance tab to generate a verifiable application ID.</p>}
        </article>

        <article className="protocol-card state-card">
          <span className="eyebrow">Selected state</span><h3>{stream ? 'Allowance box decoded' : 'No allowance box selected'}</h3>
          {stream ? <dl className="technical-list">
            <div><dt>Box key</dt><dd>streams + {shortAddress(beneficiary)}</dd></div>
            <div><dt>Sponsor</dt><dd title={stream.funder}>{shortAddress(stream.funder)}</dd></div>
            <div><dt>Guardian</dt><dd title={stream.delegate}>{shortAddress(stream.delegate)}</dd></div>
            <div><dt>Principal</dt><dd>{algo(stream.totalAmount)}</dd></div>
            <div><dt>Withdrawn</dt><dd>{algo(stream.withdrawn)}</dd></div>
            <div><dt>Schedule</dt><dd>{cadenceLabel(stream)}</dd></div>
            <div><dt>Started</dt><dd>{new Date(stream.startTime * 1_000).toISOString()}</dd></div>
            <div><dt>Execution state</dt><dd>{stream.paused ? 'Paused on-chain' : stream.emergencyRequested ? 'Emergency pending' : 'Active'}</dd></div>
          </dl> : <p className="protocol-note">Open a beneficiary from Allowance to decode its live typed ARC-4 record here.</p>}
        </article>
      </section>

      <section className="reserve-audit">
        <div className="reserve-audit-heading">
          <div><span className="eyebrow">On-chain solvency audit</span><h3>{auditReady ? diagnostics?.fullyCollateralized ? 'Every student ALGO is collateralized.' : 'Escrow coverage needs attention.' : 'Verifying every allowance liability.'}</h3><p>ScholarStream decodes every active allowance box, totals the unpaid principal, and compares it with the application escrow above Algorand's minimum-balance requirement.</p></div>
          <span className={`reserve-status ${diagnostics?.fullyCollateralized ? 'healthy' : auditReady ? 'warning' : ''}`}><i />{auditReady ? diagnostics?.fullyCollateralized ? 'Fully collateralized' : 'Coverage warning' : 'Reading escrow state'}</span>
        </div>
        <div className="reserve-metrics">
          <article><span>Active allowance boxes</span><strong>{diagnostics?.streamCount?.toLocaleString() ?? '—'}</strong><small>Decoded ARC-4 records</small></article>
          <article><span>Outstanding liability</span><strong>{algo(diagnostics?.outstandingLiability)}</strong><small>Total principal not yet paid</small></article>
          <article><span>Spendable escrow</span><strong>{algo(diagnostics?.escrowSpendable)}</strong><small>Balance above protocol minimum</small></article>
          <article><span>Coverage ratio</span><strong>{coverage === undefined ? diagnostics?.outstandingLiability === 0 ? 'No liabilities' : '—' : `${(coverage * 100).toFixed(2)}%`}</strong><small>{algo(diagnostics?.escrowSurplus)} excess buffer</small></article>
        </div>
        <div className="state-commitment">
          <div><span>SHA-256 box-state commitment</span><small>Deterministic digest of sorted box keys and raw ARC-4 values. Network round when the audit began: {diagnostics?.lastRound?.toLocaleString() ?? '—'}.</small></div>
          <code title={diagnostics?.stateDigest}>{diagnostics?.stateDigest || 'Waiting for a verified application deployment'}</code>
        </div>
      </section>

      <section className="execution-card">
        <div className="execution-copy"><span className="eyebrow">Transaction pipeline</span><h3>Every state change is signed and atomic.</h3><p>The browser constructs transactions; the wallet signs them; Algorand executes the compiled rules. ScholarStream never receives a seed phrase or private key.</p></div>
        <div className="execution-flow" aria-label="Transaction execution flow">
          <div><b>01</b><strong>Wallet signature</strong><small>Pera / Defly / supported provider</small></div><i>→</i>
          <div><b>02</b><strong>Atomic group</strong><small>Payment + ARC-4 app call</small></div><i>→</i>
          <div><b>03</b><strong>AVM validation</strong><small>Roles, limits, timestamps</small></div><i>→</i>
          <div><b>04</b><strong>Box mutation</strong><small>Deterministic on-chain state</small></div><i>→</i>
          <div><b>05</b><strong>Inner payment</strong><small>Funds only to beneficiary</small></div>
        </div>
      </section>

      <section className="security-invariants">
        <div><span className="eyebrow">Enforced invariants</span><h3>Rules live in the contract.</h3></div>
        <article><b>Atomic funding</b><p>The deposit and create call succeed together or both fail.</p></article>
        <article><b>Rate-preserving top-ups</b><p>The contract quotes every extension from the existing per-release rate, preventing retroactive vesting changes.</p></article>
        <article><b>Role authorization</b><p>Only the beneficiary or guardian can withdraw; only the sponsor can pause, top up, rotate the guardian, or cancel.</p></article>
        <article><b>Protected cancellation</b><p>Vested funds go to the student; only the unvested remainder and released box reserve return to the sponsor.</p></article>
        <article><b>Emergency quorum</b><p>Sponsor and independent guardian approval are both required; emergency releases are capped at 20%.</p></article>
        <article><b>Program attestation</b><p>The frontend compares deployed approval and clear bytecode before creating any app call.</p></article>
      </section>

      <section className="abi-surface">
        <div><span className="eyebrow">ARC-4 ABI surface</span><h3>Callable contract methods</h3></div>
        <div>{contractSpec.methods.map((method) => <code key={method.name}>{method.name}<small>{method.args.length} arg{method.args.length === 1 ? '' : 's'} · {method.readonly ? 'readonly' : 'state change'}</small></code>)}</div>
      </section>

      <section className="event-surface">
        <div><span className="eyebrow">ARC-28 event surface</span><h3>Indexer-readable protocol logs</h3><p>Every state-changing call emits typed evidence that wallets, explorers, and analytics tools can reconstruct without trusting ScholarStream's interface.</p></div>
        <div>{contractSpec.events.map((event) => <code key={event.name}>{event.name}<small>{event.args.map((argument) => argument.type).join(' · ')}</small></code>)}</div>
      </section>
    </div>
  )
}
