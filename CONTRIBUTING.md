# Contributing to ScholarStream

Start with the [architecture](docs/architecture.md) and reproduce the flow with Remix VM or Sepolia test accounts. Keep changes to the active Ethereum app separate from maintenance of the archived Algorand project.

## Before opening a pull request

1. Describe the wallet role, expected behavior and steps to reproduce the change.
2. For contract changes, run `npm ci`, `npm run compile` and `npm test` in `solidity/`. Check the Remix output for test results. Add coverage for changed permissions, payout amounts and failure cases.
3. If the interface changed, update the ABI in [evmScholarStream.ts](scholar-frontend/src/services/evmScholarStream.ts) and run `npm ci` and `npm run build` in `scholar-frontend/`.
4. For wallet changes, manually test switching accounts, rejecting a signature and refreshing after a confirmed transaction. Report the network and tests run.
5. Review the staged diff. Keep environment files, credentials, dependency directories and generated build outputs out of commits.

## Sensitive reports

Never include a recovery phrase, private key, API key or signed proof in a screenshot or issue. If a credential was exposed, revoke or rotate it promptly. For a suspected vulnerability, use private vulnerability reporting if enabled or contact the maintainers privately before publishing details.
