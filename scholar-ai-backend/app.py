"""ScholarStream financial mentor API.

The service reads recent Algorand payment activity and always produces useful,
deterministic budgeting guidance. Gemini is an optional enhancement and is only
used when GEMINI_API_KEY is supplied through the environment.
"""

from __future__ import annotations

import os
from dataclasses import asdict, dataclass
from typing import Any

from algosdk import encoding
from algosdk.v2client import indexer
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

MICROALGOS_PER_ALGO = 1_000_000
DEFAULT_INDEXER_URL = "https://testnet-idx.algonode.cloud"


@dataclass(frozen=True)
class SpendingSummary:
    transaction_count: int
    outgoing_count: int
    incoming_count: int
    spent_microalgos: int
    received_microalgos: int
    largest_expense_microalgos: int

    @property
    def net_microalgos(self) -> int:
        return self.received_microalgos - self.spent_microalgos


def summarize_transactions(address: str, transactions: list[dict[str, Any]]) -> SpendingSummary:
    spent = received = largest = outgoing = incoming = 0

    for transaction in transactions:
        payment = transaction.get("payment-transaction")
        if not payment:
            continue

        amount = int(payment.get("amount", 0))
        sender = transaction.get("sender", "")
        receiver = payment.get("receiver", "")

        if sender == address:
            spent += amount
            largest = max(largest, amount)
            outgoing += 1
        if receiver == address:
            received += amount
            incoming += 1

    return SpendingSummary(
        transaction_count=outgoing + incoming,
        outgoing_count=outgoing,
        incoming_count=incoming,
        spent_microalgos=spent,
        received_microalgos=received,
        largest_expense_microalgos=largest,
    )


def _algo(amount: int) -> str:
    return f"{amount / MICROALGOS_PER_ALGO:,.2f} ALGO"


def deterministic_advice(summary: SpendingSummary) -> list[str]:
    if summary.transaction_count == 0:
        return [
            "No payment history yet—your budget is a blank page, not a free pass.",
            "Set aside essentials first, then decide what is safe to spend each day.",
        ]

    advice: list[str] = []
    if summary.spent_microalgos > summary.received_microalgos:
        advice.append(
            f"You spent {_algo(summary.spent_microalgos)} and received "
            f"{_algo(summary.received_microalgos)} in this sample; the wallet is doing more cardio than you are."
        )
    else:
        advice.append(
            f"Cash flow is positive by {_algo(summary.net_microalgos)} across the recent transactions reviewed."
        )

    if summary.largest_expense_microalgos:
        advice.append(
            f"Your largest payment was {_algo(summary.largest_expense_microalgos)}. "
            "For purchases that size, wait ten minutes and check the remaining daily allowance first."
        )
    advice.append("Keep a 10% buffer locked for surprises before treating vested funds as spendable.")
    return advice[:3]


def gemini_advice(summary: SpendingSummary, fallback: list[str]) -> list[str]:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return fallback

    try:
        from google import genai

        response = genai.Client(api_key=api_key).models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            contents=(
                "You are ScholarStream's concise student financial mentor. "
                "Return exactly 2 or 3 short plain-text lines, separated by newlines. "
                "Be supportive, practical, and lightly witty; never shame the user. "
                f"Recent Algorand summary: {asdict(summary)}"
            ),
        )
        lines = [line.strip(" -*") for line in (response.text or "").splitlines() if line.strip()]
        return lines[:3] or fallback
    except Exception:
        # AI downtime must never make the core budgeting feature unavailable.
        return fallback


def create_app() -> FastAPI:
    application = FastAPI(title="ScholarStream Mentor API", version="1.0.0")
    origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")]
    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["GET"],
        allow_headers=["*"],
    )

    @application.get("/")
    def home() -> dict[str, str]:
        return {"status": "ok", "service": "ScholarStream Mentor API"}

    @application.get("/health")
    def health() -> dict[str, str]:
        return {"status": "healthy"}

    @application.get("/analyze")
    def analyze(
        address: str = Query(..., description="Algorand account address"),
        limit: int = Query(25, ge=1, le=100),
    ) -> dict[str, Any]:
        if not encoding.is_valid_address(address):
            raise HTTPException(status_code=422, detail="Invalid Algorand address")

        try:
            client = indexer.IndexerClient(
                os.getenv("INDEXER_TOKEN", ""),
                os.getenv("INDEXER_URL", DEFAULT_INDEXER_URL),
            )
            response = client.search_transactions_by_address(address=address, limit=limit)
        except Exception as exc:
            raise HTTPException(status_code=503, detail="Algorand indexer is temporarily unavailable") from exc

        summary = summarize_transactions(address, response.get("transactions", []))
        fallback = deterministic_advice(summary)
        return {
            "address": address,
            "summary": {**asdict(summary), "net_microalgos": summary.net_microalgos},
            "advice": gemini_advice(summary, fallback),
        }

    return application


app = create_app()
