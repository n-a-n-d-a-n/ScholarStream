# ScholarStream — Remix + Solidity

This folder is the EVM/Solidity implementation of the ScholarStream allowance protocol. It is intended for **Remix IDE**, **MetaMask**, and the **Sepolia testnet**. Sepolia transactions are public and real on-chain transactions, but they use faucet test ETH rather than real money.

## What the contract implements

- Native-ETH allowance escrow, fully funded when a stream is created
- A sponsor, student beneficiary, and independent guardian for every stream
- User-selected duration and release interval, from one minute up to one year
- A first tranche available immediately and later tranches unlocked by block time
- Beneficiary or guardian-triggered withdrawal that always pays the beneficiary
- Sponsor top-ups that preserve the value of each release
- Sponsor pause/resume with paused time excluded from vesting
- Sponsor guardian rotation, blocked while an emergency request is pending
- Protected cancellation: vested ETH goes to the student and only unvested ETH returns to the sponsor
- Emergency release capped at 20% and requiring sponsor + guardian approval
- Indexed Solidity events for explorer and recent frontend activity
- Contract-wide `totalOutstanding`, `activeStreamCount`, and `solvent()` audit values
- OpenZeppelin `ReentrancyGuard` plus checks-effects-interactions for ETH transfers

## Deploy through Remix

1. Open <https://remix.ethereum.org>.
2. Create `contracts/ScholarStream.sol` in the Remix File Explorer.
3. Paste the contents of `ScholarStream.sol` from this folder.
4. Open **Solidity Compiler** and select compiler `0.8.30`.
5. Turn on optimization with 200 runs, then compile `ScholarStream.sol`.
6. Open **Deploy & Run Transactions**.
7. For a public testnet deployment, connect MetaMask and select **Browser Extension / Injected Provider**, with MetaMask on **Sepolia**.
8. Confirm that the displayed chain and account are correct, then deploy `ScholarStream` with Value set to `0`.
9. Approve the deployment in MetaMask and save the deployed contract address and transaction hash.

The OpenZeppelin import is resolved by Remix automatically. Do not replace it with copied library code.

## Run the included Remix VM tests

1. Use a Remix workspace with `ScholarStream.sol` at its root and both [ScholarStream_test.sol](tests/ScholarStream_test.sol) and [StreamActor.sol](tests/StreamActor.sol) inside `tests/`. Keep these names and paths for the imports.
2. Open **Plugin Manager** and enable **Solidity Unit Testing**.
3. Set the test directory to `tests`.
4. Select `ScholarStream_test.sol` and run all tests.

The test functions use Remix custom transaction values, so the Remix VM's pre-funded accounts pay the test allowances automatically. They verify immediate vesting, guardian-triggered payment, exact-rate top-ups, pause behavior, two-party emergency approval, cancellation settlement, solvency accounting, and stream cleanup.

From the repository root, compile and run the same tests locally. The Remix runner downloads compiler metadata and needs network access. Check the runner output for six passing tests.

```bash
cd solidity
npm ci
npm run compile
npm test
```

## Create a real testnet allowance

Use three different Sepolia addresses for the sponsor, beneficiary, and guardian.

In Remix, set **Value** to the allowance amount before calling `createStream`. Example:

- Value: `0.01 ether`
- `beneficiary`: student address
- `guardian`: independent third address
- `durationSeconds`: `600`
- `releaseIntervalSeconds`: `60`

That creates ten releases with the last one unlocking at minute nine. The first `0.001 ETH` is available immediately. The payment and stream creation happen in the same transaction because `createStream` is payable.

## Demonstration workflow

1. Sponsor calls `createStream` with Sepolia test ETH.
2. Anyone calls `getScheduleStatus(beneficiary)` to inspect the live schedule.
3. Switch MetaMask to the beneficiary account and call `withdraw(beneficiary)`.
4. Wait for another interval and call `getScheduleStatus` again.
5. Sponsor can demonstrate `setPaused`, `topUp`, `changeGuardian`, or `cancelStream`.
6. Beneficiary calls `requestEmergency`; sponsor and guardian each call `resolveEmergency(..., true)` from their own accounts.
7. Inspect emitted events and transaction hashes in Remix or Sepolia Etherscan.
8. Call `solvent()` and compare the contract balance with `totalOutstanding`.

## Connect the browser app

The [active frontend](../scholar-frontend/README.md) uses ethers v6 and MetaMask on Sepolia. Deploy the contract on that network before connecting it. Remix VM addresses refer to an isolated local chain.

See [architecture and accounting](../docs/architecture.md) for role checks, the release formula and emergency approvals.
