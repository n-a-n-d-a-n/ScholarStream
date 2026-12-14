# ScholarStream frontend

The active interface is a React + TypeScript + Vite dApp for the Remix-deployed `ScholarStream.sol` contract on Ethereum Sepolia.

## Runtime stack

- React 18
- TypeScript
- Vite
- ethers v6
- MetaMask EIP-1193 provider
- Vercel Functions
- Vercel AI SDK with Google Gemini

## Setup

```bash
copy .env.template .env
npm install
npm run dev
```

Set `VITE_SCHOLARSTREAM_EVM_ADDRESS` to a Sepolia contract deployed from Remix, or leave it blank and paste the address into the setup panel. `VITE_SEPOLIA_RPC_URL` is public configuration; `GEMINI_API_KEY` must remain server-side in Vercel.

## Production build

```bash
npm run build
```

The build output is generated in `dist/`. The active app does not use the archived Algorand wallet provider or service modules.
