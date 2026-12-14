# ScholarStream architecture

[Project overview](../README.md) · [Solidity source](../solidity/ScholarStream.sol) · [Wallet integration](../scholar-frontend/src/services/evmScholarStream.ts)

## One withdrawal from click to receipt

A guardian can pay gas for a student who has no test ETH. The guardian signs the call, but the beneficiary address stored in the stream determines where the ETH goes.

```mermaid
sequenceDiagram
    actor G as Guardian
    participant UI as React and ethers
    participant W as MetaMask
    participant C as Sepolia contract
    participant B as Student wallet
    G->>UI: Open student stream
    UI->>C: Read schedule via RPC
    C-->>UI: Available amount and next release
    G->>UI: Withdraw available ETH
    UI->>W: Request withdrawal transaction
    W->>C: Broadcast after confirmation
    alt Authorized and funds available
        C->>C: Update withdrawn amount and liabilities
        C->>B: Transfer available ETH
        C-->>UI: Receipt and event via provider
        UI-->>G: Refresh stream and activity
    else Unauthorized or nothing available
        C-->>UI: Revert without payout
    end
```

The read is a preview. A new block or another transaction can change the available balance before execution. Solidity checks the current state again. A failed ETH transfer reverts the transaction, including the accounting changes.

## What determines a release?

The [dashboard](../scholar-frontend/src/EvmHome.tsx) converts a release count and interval into seconds. The contract requires the duration to be an exact multiple of the interval. It uses integer arithmetic in wei.

| Quantity | Calculation |
| --- | --- |
| Total releases | duration ÷ interval |
| Active elapsed time | current block time or pause start, minus start time and completed pauses |
| Unlocked releases | smaller of total releases and 1 + floor(active elapsed time ÷ interval) |
| Vested ETH in wei | floor(total wei × unlocked releases ÷ total releases) |
| Withdrawable wei | larger of zero and vested wei minus all withdrawals |

A pause stops further vesting. Already available funds remain withdrawable. A top-up adds intervals to the existing schedule and uses the contract's integer quote. Always call `getTopUpQuote` before `topUp` because wei rounding can affect the price.

## Emergency decisions

```mermaid
flowchart TD
    A["Student or guardian requests an advance"] --> B{"Within cap and balance, no pending request?"}
    B -->|No| R["Revert"]
    B -->|Yes| P["Record pending request"]
    P --> D{"Sponsor or guardian decision"}
    D -->|Decline| X["Clear request without payment"]
    D -->|Approve| Q{"Both roles approved?"}
    Q -->|No| W["Keep first approval"]
    W --> D
    Q -->|Yes| T["Update totals and pay student"]
```

Only one request can be pending. The sponsor cannot replace the guardian during that time. A guardian may request an advance and supply the guardian approval, but the sponsor must still approve. Two approvals from the same role cannot satisfy both checks.

For example, if 0.001 ETH has vested and a student who has withdrawn nothing receives a 0.002 ETH emergency payment, the available balance remains zero until more than 0.002 ETH has vested. The advance comes out of the same escrow.

## Contract interface

| Operation | Methods | Result |
| --- | --- | --- |
| Create | `createStream` | Accepts the full deposit and stores the schedule in one transaction |
| Inspect | `streamExists`, `getStream`, `getScheduleStatus`, `availableToWithdraw` | Reads a beneficiary's current state |
| Discover | `getSponsorBeneficiaries` | Returns beneficiary addresses associated with a sponsor |
| Pay | `withdraw` | Sends the available amount to the beneficiary |
| Extend | `getTopUpQuote`, `topUp` | Adds funded releases |
| Manage | `setPaused`, `changeGuardian` | Updates the release clock or delegated wallet |
| Advance | `requestEmergency`, `resolveEmergency` | Records a request, approvals or a decline |
| Close | `cancelStream` | Settles the student's unpaid vested amount and refunds the remainder |

When the full balance is withdrawn or a stream is cancelled, the contract removes the active record. Prior events remain on-chain. Compare `totalOutstanding` with the contract balance using `solvent()`. This check reports whether the balance covers recorded liabilities. It does not verify every individual schedule.

## Data boundaries

| Location | Data and responsibility |
| --- | --- |
| Ethereum Sepolia | Public addresses, deposits, schedules, payments, decisions and events |
| MetaMask | Account selection, message signatures and transaction approval |
| Browser | Locally saved deployment address, account proof and transaction history. Use a dedicated browser profile on a shared device. |
| RPC provider | Reads and event queries. Activity searches the latest 100,000 blocks, retries with 10,000 and displays at most 40 matching events. |
| [Mentor endpoint](../scholar-frontend/api/mentor.ts) | Receives event counts, funding and withdrawal totals, and optional allowance amounts and timing. The UI excludes wallet addresses, signatures and transaction hashes from the request body. |

The mentor's summary reflects a limited activity window. It cannot reconstruct a complete financial history. The separate [FastAPI application](../scholar-ai-backend/) belongs to the earlier Algorand implementation.

## Deployment checks

The UI checks for bytecode and reads the minimum interval, maximum duration and emergency limit. A different contract can expose the same constants. Before funding a stream, independently confirm the deployment address and its source with the deployer. Keep private keys and recovery phrases out of the app, repository and issue reports.
