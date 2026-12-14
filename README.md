# ScholarStream

ScholarStream is a Solidity student-allowance escrow and privacy-minimized AI financial mentor. Sponsors create fully funded ETH schedules, students withdraw only released value, and an independent guardian provides delegated withdrawal and two-party emergency approval.

The contract is built for **Remix IDE** and supports both:

- **Remix VM** for instant tests using its pre-funded accounts
- **Ethereum Sepolia** for public, real on-chain testing using MetaMask and free faucet ETH

The production React interface uses Sepolia. Remix VM is intentionally used inside Remix because its state is local and resets.

## Current architecture

```text
MetaMask account
    │
    ├── signs Sepolia transactions
    ▼
React + TypeScript dApp ──────── Vercel AI Function ── Gemini
    │                            aggregate values only
    │ ethers v6
    ▼
ScholarStream.sol
    ├── native ETH escrow
    ├── timed release state
    ├── sponsor/guardian authorization
    ├── indexed Solidity events
    └── solvency counters
```

No private key, password, seed phrase, wallet address, signature, or transaction hash is sent to the AI endpoint. MetaMask signs locally. The AI receives only aggregate contract-event totals and allowance timing.

## Implemented protocol behavior

- Payable, atomic allowance creation: schedule and ETH escrow are created together
- User-selected releases and minute, hour, or day interval
- One-minute minimum interval, one-year maximum schedule, and 10,000-release cap
- First tranche available immediately
- Beneficiary or guardian-triggered withdrawals that always pay the beneficiary
- Exact-rate top-ups that add releases without changing value per release
- Sponsor pause/resume with paused time removed from vesting
- Sponsor guardian rotation with independent-address and pending-emergency checks
- Protected cancellation: vested ETH goes to the student and only unvested ETH returns to the sponsor
- Emergency value capped at 20%, requiring sponsor and guardian approval
- OpenZeppelin `ReentrancyGuard`, checks-effects-interactions, custom errors, and transfer failure handling
- Indexed events for every state-changing workflow
- Contract-level `totalOutstanding`, `activeStreamCount`, and `solvent()` audit values

## Repository layout

```text
solidity/
  ScholarStream.sol              Remix-ready EVM contract
  tests/ScholarStream_test.sol   Remix Unit Testing suite
  README.md                      Remix VM and Sepolia walkthrough
  package.json                   Local compiler verification

scholar-frontend/
  src/EvmHome.tsx                Active Solidity/MetaMask interface
  src/services/evmScholarStream.ts
                                 ethers ABI, reads, writes, events, verification
  api/mentor.ts                  Protected Gemini Vercel Function
  src/styles/App.css             Responsive dark interface

projects/scholar-stream/         Archived original Algorand implementation
scholar-ai-backend/              Optional legacy standalone FastAPI mentor
```

The Algorand folders remain as migration history and are not used by the active website.

## 1. Test with Remix VM

1. Open <https://remix.ethereum.org>.
2. Create `contracts/ScholarStream.sol` and paste `solidity/ScholarStream.sol`.
3. Compile with Solidity `0.8.24` or a compatible newer `0.8.x` version.
4. Enable optimization with 200 runs.
5. Choose **Remix VM** under Deploy & Run.
6. Deploy with Value set to `0`.
7. Use three different VM addresses as sponsor, beneficiary, and guardian.
8. Set Value before calling payable `createStream`.

For automated Remix tests, copy `solidity/tests/ScholarStream_test.sol`, enable **Solidity Unit Testing**, select the `tests` directory, and run the suite.

## 2. Deploy publicly to Sepolia

1. Enable test networks in MetaMask and select Sepolia.
2. Obtain free Sepolia ETH from a reputable faucet.
3. In Remix Deploy & Run, choose **Browser Extension / Injected Provider**.
4. Confirm Remix shows the expected MetaMask address and Sepolia network.
5. Deploy `ScholarStream` with Value `0` and approve it in MetaMask.
6. Save the contract address and deployment transaction hash.
7. Open the ScholarStream website and paste the address into **Connect the Remix deployment**.

The frontend refuses an empty address, an address without bytecode, or a contract whose public protocol constants do not match ScholarStream.

## 3. Run the frontend locally

```bash
cd scholar-frontend
copy .env.template .env
npm install
npm run dev
```

Set the Sepolia contract globally in `.env`:

```env
VITE_SCHOLARSTREAM_EVM_ADDRESS=0xYOUR_DEPLOYED_CONTRACT
```

Alternatively, leave it empty and paste the address into the website. The browser stores a verified address locally.

## 4. Enable the AI mentor

Set `GEMINI_API_KEY` as a server-only Vercel environment variable. Never use a `VITE_` prefix for this secret. The Vercel Function validates input size, integer/string bounds, release limits, and response shape before returning three insights.

## Verification commands

```bash
cd solidity
npm install
npm run compile

cd ../scholar-frontend
npm install
npm run build
```

## Security boundaries

- The contract is non-upgradeable and has no administrator or owner backdoor.
- Sponsors control only their own streams.
- Sponsors cannot recover already vested student value during cancellation.
- Guardians cannot redirect withdrawals to themselves.
- Emergency approval needs two independent roles.
- React calculations are display-only; Solidity state and EVM execution remain authoritative.
- A production-value launch would require an independent smart-contract audit and should use a stablecoin rather than volatile native ETH.
