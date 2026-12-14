import unittest

from algosdk.account import generate_account
from fastapi.testclient import TestClient

from app import create_app, deterministic_advice, summarize_transactions


class SpendingAnalysisTests(unittest.TestCase):
    def setUp(self) -> None:
        _, self.address = generate_account()
        _, self.other = generate_account()
        self.client = TestClient(create_app())

    def test_health_endpoint(self) -> None:
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "healthy"})

    def test_rejects_invalid_algorand_address(self) -> None:
        response = self.client.get("/analyze", params={"address": "not-an-address"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"], "Invalid Algorand address")

    def test_summarizes_incoming_and_outgoing_payments(self) -> None:
        transactions = [
            {"sender": self.address, "payment-transaction": {"receiver": self.other, "amount": 2_000_000}},
            {"sender": self.other, "payment-transaction": {"receiver": self.address, "amount": 3_500_000}},
            {"sender": self.address, "asset-transfer-transaction": {"amount": 99}},
        ]
        summary = summarize_transactions(self.address, transactions)
        self.assertEqual(summary.spent_microalgos, 2_000_000)
        self.assertEqual(summary.received_microalgos, 3_500_000)
        self.assertEqual(summary.net_microalgos, 1_500_000)
        self.assertEqual(summary.transaction_count, 2)

    def test_empty_history_returns_actionable_advice(self) -> None:
        summary = summarize_transactions(self.address, [])
        advice = deterministic_advice(summary)
        self.assertGreaterEqual(len(advice), 2)
        self.assertIn("No payment history", advice[0])


if __name__ == "__main__":
    unittest.main()
