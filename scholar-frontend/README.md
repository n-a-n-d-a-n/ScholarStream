# ScholarStream frontend

[Project overview](../README.md) · [Architecture](../docs/architecture.md) · [Deploy with Remix](../solidity/README.md#deploy-through-remix)

The React entry point loads `App.tsx`, then `Home.tsx`, which exports [EvmHome](src/EvmHome.tsx). The [ethers service](src/services/evmScholarStream.ts) handles Sepolia queries, MetaMask signing and contract calls.

## Local development

Use Node.js 22 or 24 and npm. This project enables strict dependency engine checks. Run these commands inside `scholar-frontend/`.

```sh
npm ci
npm run dev
```

The default RPC endpoint and the in-app contract address form work without a local environment file. To override the defaults, copy [.env.template](.env.template) to `.env.local` and restart Vite.

| Setting | Where it belongs | Purpose |
| --- | --- | --- |
| `VITE_SEPOLIA_RPC_URL` | Browser configuration | Optional public Sepolia RPC URL for reads and logs |
| `VITE_SCHOLARSTREAM_EVM_ADDRESS` | Browser configuration | Optional contract address. A nonempty configured value takes precedence over the browser's saved address. |
| `GEMINI_API_KEY` | Server environment only | Optional key for the [mentor function](api/mentor.ts). The function also accepts `GOOGLE_API_KEY`. |

All `VITE_` values are visible in the browser. Never put a private key or a secret API credential there.

## Build and preview

```sh
npm run build
npm run preview
```

The build runs TypeScript and Vite and writes static assets to `dist/`. Plain Vite dev and preview servers do not run the Vercel function. To exercise the mentor, use a Vercel-compatible function runtime rooted at `scholar-frontend/` with the server key configured. Wallet and escrow functions operate independently.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Wallet unavailable | Enable MetaMask in this browser profile and allow account access. |
| Contract address rejected | Confirm Sepolia chain ID 11155111, the deployment receipt and the contract address. A Remix VM address will not work. |
| Saved address seems to change back | Clear the address override in the environment and restart Vite. |
| Withdrawal unavailable | Check the connected account, beneficiary address, prior advances and current on-chain availability. |
| Activity missing | Check RPC log limits and inspect the transaction receipt in a Sepolia explorer. |
| Mentor returns an error | Check the function runtime, server key and model access. The FastAPI project serves the archived implementation. |
