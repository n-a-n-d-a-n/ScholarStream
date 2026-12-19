# ScholarStream

[![Project checks](https://github.com/n-a-n-d-a-n/ScholarStream/actions/workflows/checks.yml/badge.svg)](https://github.com/n-a-n-d-a-n/ScholarStream/actions/workflows/checks.yml)

**A student allowance DApp built with Solidity, MetaMask and Ethereum Sepolia.**

A sponsor deposits test ETH once and chooses a release schedule. The student can withdraw the unlocked balance, or a guardian can trigger the same payment on the student's behalf. The contract always sends that payment to the student.

[Architecture](docs/architecture.md) · [Try the demo](#try-a-three-wallet-demo) · [Contract guide](solidity/README.md) · [Frontend setup](scholar-frontend/README.md) · [Contributing](CONTRIBUTING.md)

> **Testnet project.** Use Sepolia test ETH or Remix VM accounts. The contract has not been independently audited for real funds.

## How an allowance works

Suppose a sponsor deposits **0.01 test ETH** for **10 releases**, one minute apart. The first release unlocks immediately. Block time determines how much is available, and a signed transaction moves the funds.

| Elapsed active time | Releases unlocked | Total vested | Available if the student withdrew 0.001 ETH at the start |
| --- | ---: | ---: | ---: |
| At creation, just after withdrawal | 1 | 0.001 ETH | 0 ETH |
| 1 minute | 2 | 0.002 ETH | 0.001 ETH |
| 5 minutes | 6 | 0.006 ETH | 0.005 ETH |
| 9 minutes | 10 | 0.010 ETH | 0.009 ETH |

The contract takes a duration of 600 seconds for this example. Because release one occurs at time zero, release ten unlocks after nine intervals. Pausing stops the clock. Closing the browser has no effect on the schedule.

## System architecture

```mermaid
flowchart TD
    Users["Sponsor · Student · Guardian"] --> UI
    subgraph Browser["Browser"]
        UI["React + TypeScript"] --> SDK["ethers v6"]
        SDK -->|Request signature| Wallet["MetaMask"]
    end
    SDK -->|Read state and logs| RPC["Sepolia JSON-RPC"]
    Wallet -->|Submit signed transaction| Contract
    RPC --> Contract
    subgraph Chain["Ethereum Sepolia"]
        Contract["ScholarStream.sol"] --> Ledger["Stream records and ETH escrow"]
        Contract --> Events["Contract events"]
    end
    Contract -->|Withdrawal or advance| Student["Student wallet"]
    Contract -->|Unvested refund on cancellation| Sponsor["Sponsor wallet"]
    UI -.->|Optional summary| API["POST /api/mentor"]
    API -.-> Gemini["Google Gemini"]
```

The browser reads the contract through a public RPC endpoint. MetaMask signs writes, and Solidity checks the caller and settles payments. The optional mentor receives a summary when requested. It cannot authorize a transfer.

[Explore the transaction sequence, emergency decisions and data boundaries →](docs/architecture.md)

## Wallet permissions

| Action | Sponsor | Student | Guardian |
| --- | :---: | :---: | :---: |
| Fund or extend a stream | ✓ | | |
| Pause, resume, cancel or replace the guardian | ✓ | | |
| Trigger withdrawal to the student | | ✓ | ✓ |
| Request an emergency advance | | ✓ | ✓ |
| Approve or decline a request | ✓ | | ✓ |

Anyone can inspect public state. Each stream requires three distinct addresses and only one active stream can exist per student in a given contract.

- **Emergency advance** — Both sponsor and guardian must approve. Either can decline. Cumulative emergency payments are capped at 20% of the stream total and count toward withdrawals.
- **Cancellation** — The student receives unpaid vested ETH. The sponsor gets the remaining balance after that settlement.
- **Top-up** — The sponsor requests a quote for additional releases and sends the exact quoted wei amount.
- **Limits** — At least 60 seconds per interval, at most 365 days, 10,000 releases and 10,000 ETH per stream.

## Try a three-wallet demo

For a wallet-free contract demo, use [Remix VM and the six Solidity tests](solidity/README.md#run-the-included-remix-vm-tests). The React interface targets Sepolia, whose state is separate from Remix VM.

For the browser demo, use Node.js 22 or 24, npm, MetaMask and three test accounts. Keep enough Sepolia ETH for gas in every account that submits transactions.

```sh
git clone https://github.com/n-a-n-d-a-n/ScholarStream.git
cd ScholarStream/scholar-frontend
npm ci
npm run dev
```

1. Open the local URL printed by Vite. Select **Sepolia** in MetaMask (chain ID `11155111`).
2. Use a trusted Sepolia deployment or [deploy the contract through Remix](solidity/README.md#deploy-through-remix). Paste its address into **Connect the Remix deployment**.
3. Connect as sponsor, choose the sponsor role and open **Allowance**. Enter the student and guardian addresses, `0.01` ETH, `10` releases and a one-minute interval. Confirm the deposit in MetaMask.
4. Switch to the guardian, open the student's stream and withdraw. Inspect the receipt on [Sepolia Etherscan](https://sepolia.etherscan.io/) and confirm that the student received the ETH.
5. As the student, request a small advance such as `0.001` ETH while sufficient funds remain. Approve once as sponsor and once as guardian. Only the second approval pays out.
6. Compare the new available balance with `getScheduleStatus`. The advance reduces what can be withdrawn later.

The wallet demo works without Gemini. For optional environment settings and troubleshooting, see the [frontend guide](scholar-frontend/README.md).

## Build and test

[GitHub Actions](.github/workflows/checks.yml) checks two parts independently on Node.js 22. The contracts job compiles the escrow and runs the Remix tests in a local VM. The frontend job type-checks the React app and verifies that Vite emits an HTML entry point. Neither job connects a wallet, signs a transaction or publishes the app.

| Check | What a failure tells you |
| --- | --- |
| Contract compilation | Check the Solidity compiler version, imports and lockfile. |
| Remix tests | Inspect the failing release, withdrawal, pause, approval or cancellation scenario. |
| Frontend build | Check TypeScript errors and the Vite build output before testing MetaMask. |

Run from the repository root. The Solidity suite uses Remix test accounts. No wallet secret belongs in these commands.

```sh
cd solidity
npm ci
npm run compile
npm test
cd ../scholar-frontend
npm ci
npm run build
```

The [six contract tests](solidity/tests/ScholarStream_test.sol) cover immediate release, guardian payouts, top-ups, pause, dual approval and cancellation. The frontend build runs TypeScript and Vite. A live MetaMask transaction needs a separate manual check.

## Source map

| Component | Start here |
| --- | --- |
| Escrow, role checks and schedule math | [ScholarStream.sol](solidity/ScholarStream.sol) |
| Dashboard and wallet actions | [EvmHome.tsx](scholar-frontend/src/EvmHome.tsx) |
| ABI, RPC, signing and event queries | [evmScholarStream.ts](scholar-frontend/src/services/evmScholarStream.ts) |
| Optional mentor function | [api/mentor.ts](scholar-frontend/api/mentor.ts) |
| Earlier Algorand implementation | [AlgoKit project](projects/scholar-stream/) and [FastAPI service](scholar-ai-backend/) |

ScholarStream is a team project. This repository preserves the source snapshot of the [original project](https://github.com/nemesis0007/ScholarStream) at `a309fd0`. The earlier Algorand components are retained for reference and are outside the Sepolia startup path.
