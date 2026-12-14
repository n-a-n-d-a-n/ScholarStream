import unittest

import algosdk
from algopy import Account, UInt64, arc4
from algopy_testing import algopy_testing_context

from smart_contracts.scholar_stream.contract import (
    BOX_MIN_BALANCE,
    SECONDS_PER_DAY,
    ScholarStream,
)


class ScholarStreamCancellationTests(unittest.TestCase):
    START = 1_800_000_000
    TOTAL = 1_000_000
    DAYS = 10

    def setUp(self) -> None:
        self.context_manager = algopy_testing_context()
        self.context = self.context_manager.__enter__()
        self.context.ledger.patch_global_fields(latest_timestamp=UInt64(self.START))
        self.contract = ScholarStream()
        self.sponsor = self.context.default_sender
        self.beneficiary = self.context.any.account()
        self.guardian = self.context.any.account()
        self._create_stream()

    def tearDown(self) -> None:
        self.context_manager.__exit__(None, None, None)

    def _address(self, account: Account) -> arc4.Address:
        return arc4.Address(account)

    def _create_stream(self) -> None:
        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))
        funding = self.context.any.txn.payment(
            sender=self.sponsor,
            receiver=app_address,
            amount=UInt64(self.TOTAL + BOX_MIN_BALANCE),
        )
        self.contract.create_stream(
            funding,
            self._address(self.beneficiary),
            self._address(self.guardian),
            UInt64(self.TOTAL),
            UInt64(self.DAYS * SECONDS_PER_DAY),
            UInt64(SECONDS_PER_DAY),
        )

    def _inner_payments(self):
        return [group[0] for group in self.context.txn.last_group.itxn_groups]

    def test_immediate_cancel_preserves_first_tranche(self) -> None:
        payout = self.contract.cancel_stream(self._address(self.beneficiary))

        payments = self._inner_payments()
        self.assertEqual(payout.native, self.TOTAL // self.DAYS)
        self.assertEqual(len(payments), 2)
        self.assertEqual(payments[0].receiver, self.beneficiary)
        self.assertEqual(int(payments[0].amount), self.TOTAL // self.DAYS)
        self.assertEqual(payments[1].receiver, self.sponsor)
        self.assertEqual(
            int(payments[1].amount),
            self.TOTAL - (self.TOTAL // self.DAYS) + BOX_MIN_BALANCE,
        )
        self.assertNotIn(self._address(self.beneficiary), self.contract.streams)

    def test_cancel_after_withdraw_only_pays_newly_vested_value(self) -> None:
        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + (2 * SECONDS_PER_DAY))
        )
        with self.context.txn.create_group(
            active_txn_overrides={"sender": self.beneficiary}
        ):
            withdrawn = self.contract.withdraw(self._address(self.beneficiary))
        self.assertEqual(withdrawn.native, 3 * (self.TOTAL // self.DAYS))

        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + (3 * SECONDS_PER_DAY))
        )
        payout = self.contract.cancel_stream(self._address(self.beneficiary))
        payments = self._inner_payments()

        self.assertEqual(payout.native, self.TOTAL // self.DAYS)
        self.assertEqual(int(payments[0].amount), self.TOTAL // self.DAYS)
        self.assertEqual(
            int(payments[1].amount),
            6 * (self.TOTAL // self.DAYS) + BOX_MIN_BALANCE,
        )
        distributed = int(withdrawn.native) + int(payments[0].amount) + int(payments[1].amount) - BOX_MIN_BALANCE
        self.assertEqual(distributed, self.TOTAL)

    def test_paused_time_does_not_increase_cancellation_payout(self) -> None:
        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + SECONDS_PER_DAY)
        )
        self.contract.set_paused(self._address(self.beneficiary), True)
        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + (8 * SECONDS_PER_DAY))
        )

        status = self.contract.get_schedule_status(self._address(self.beneficiary))
        payout = self.contract.cancel_stream(self._address(self.beneficiary))

        self.assertEqual(status.next_release_timestamp.native, 0)
        self.assertEqual(payout.native, 2 * (self.TOTAL // self.DAYS))

    def test_non_sponsor_cannot_cancel(self) -> None:
        stranger = self.context.any.account()
        with self.assertRaisesRegex(AssertionError, "only the sponsor"):
            with self.context.txn.create_group(
                active_txn_overrides={"sender": stranger}
            ):
                self.contract.cancel_stream(self._address(self.beneficiary))
        self.assertIn(self._address(self.beneficiary), self.contract.streams)

    def test_sponsor_can_rotate_guardian_without_changing_financial_state(self) -> None:
        new_guardian = self.context.any.account()
        before = self.contract.get_stream(self._address(self.beneficiary))

        self.contract.change_guardian(
            self._address(self.beneficiary),
            self._address(new_guardian),
        )
        after = self.contract.get_stream(self._address(self.beneficiary))

        self.assertEqual(after.delegate, self._address(new_guardian))
        self.assertEqual(after.total_amount, before.total_amount)
        self.assertEqual(after.start_time, before.start_time)
        self.assertEqual(after.duration_seconds, before.duration_seconds)
        self.assertEqual(after.withdrawn_amount, before.withdrawn_amount)
        self.assertEqual(after.release_interval_seconds, before.release_interval_seconds)

    def test_rotated_guardian_authorization_takes_effect_immediately(self) -> None:
        new_guardian = self.context.any.account()
        self.contract.change_guardian(
            self._address(self.beneficiary),
            self._address(new_guardian),
        )

        with self.assertRaisesRegex(AssertionError, "caller is not authorized"):
            with self.context.txn.create_group(
                active_txn_overrides={"sender": self.guardian}
            ):
                self.contract.withdraw(self._address(self.beneficiary))

        with self.context.txn.create_group(
            active_txn_overrides={"sender": new_guardian}
        ):
            released = self.contract.withdraw(self._address(self.beneficiary))
        self.assertEqual(released.native, self.TOTAL // self.DAYS)
        self.assertEqual(self._inner_payments()[0].receiver, self.beneficiary)

    def test_stream_creation_requires_guardian_independent_from_beneficiary(self) -> None:
        second_beneficiary = self.context.any.account()
        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))
        funding = self.context.any.txn.payment(
            sender=self.sponsor,
            receiver=app_address,
            amount=UInt64(500_000 + BOX_MIN_BALANCE),
        )
        with self.assertRaisesRegex(AssertionError, "independent from beneficiary"):
            self.contract.create_stream(
                funding,
                self._address(second_beneficiary),
                self._address(second_beneficiary),
                UInt64(500_000),
                UInt64(5 * SECONDS_PER_DAY),
                UInt64(SECONDS_PER_DAY),
            )

    def test_guardian_rotation_requires_sponsor_and_independent_address(self) -> None:
        stranger = self.context.any.account()
        candidate = self.context.any.account()
        with self.assertRaisesRegex(AssertionError, "only the sponsor"):
            with self.context.txn.create_group(
                active_txn_overrides={"sender": stranger}
            ):
                self.contract.change_guardian(
                    self._address(self.beneficiary),
                    self._address(candidate),
                )

        for invalid, message in (
            (self.sponsor, "independent from sponsor"),
            (self.beneficiary, "independent from beneficiary"),
            (self.guardian, "must be different"),
        ):
            with self.subTest(message=message):
                with self.assertRaisesRegex(AssertionError, message):
                    self.contract.change_guardian(
                        self._address(self.beneficiary),
                        self._address(invalid),
                    )

    def test_guardian_cannot_change_during_pending_emergency(self) -> None:
        with self.context.txn.create_group(
            active_txn_overrides={"sender": self.beneficiary}
        ):
            self.contract.request_emergency(
                self._address(self.beneficiary), UInt64(50_000)
            )

        with self.assertRaisesRegex(AssertionError, "pending emergency"):
            self.contract.change_guardian(
                self._address(self.beneficiary),
                self._address(self.context.any.account()),
            )

    def test_five_minute_cadence_unlocks_on_chain(self) -> None:
        timed_beneficiary = self.context.any.account()
        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))
        funding = self.context.any.txn.payment(
            sender=self.sponsor,
            receiver=app_address,
            amount=UInt64(600_000 + BOX_MIN_BALANCE),
        )
        self.contract.create_stream(
            funding,
            self._address(timed_beneficiary),
            self._address(self.guardian),
            UInt64(600_000),
            UInt64(6 * 300),
            UInt64(300),
        )
        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + 600)
        )

        beneficiary = self._address(timed_beneficiary)
        available = self.contract.available_to_withdraw(beneficiary)
        status = self.contract.get_schedule_status(beneficiary)

        self.assertEqual(available.native, 300_000)
        self.assertEqual(status.vested_amount.native, 300_000)
        self.assertEqual(status.available_amount.native, 300_000)
        self.assertEqual(status.unlocked_releases.native, 3)
        self.assertEqual(status.total_releases.native, 6)
        self.assertEqual(status.next_release_timestamp.native, self.START + 900)
        self.assertEqual(status.release_interval_seconds.native, 300)

    def test_rejects_invalid_cadence(self) -> None:
        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))

        for interval, duration, message in (
            (59, 600, "release interval must be at least one minute"),
            (240, 600, "duration must contain whole release intervals"),
        ):
            beneficiary = self.context.any.account()
            funding = self.context.any.txn.payment(
                sender=self.sponsor,
                receiver=app_address,
                amount=UInt64(600_000 + BOX_MIN_BALANCE),
            )
            with self.subTest(interval=interval, duration=duration):
                with self.assertRaisesRegex(AssertionError, message):
                    self.contract.create_stream(
                        funding,
                        self._address(beneficiary),
                        self._address(self.guardian),
                        UInt64(600_000),
                        UInt64(duration),
                        UInt64(interval),
                    )

    def test_top_up_quote_preserves_elapsed_vesting(self) -> None:
        self.context.ledger.patch_global_fields(
            latest_timestamp=UInt64(self.START + (2 * SECONDS_PER_DAY))
        )
        beneficiary = self._address(self.beneficiary)
        before = self.contract.get_schedule_status(beneficiary)
        quoted = self.contract.get_top_up_quote(beneficiary, UInt64(5))
        quoted_amount = int(quoted.native)
        self.assertEqual(quoted_amount, 500_000)

        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))
        funding = self.context.any.txn.payment(
            sender=self.sponsor,
            receiver=app_address,
            amount=UInt64(quoted_amount),
        )
        self.contract.top_up(funding, beneficiary, UInt64(quoted_amount), UInt64(5))
        after = self.contract.get_schedule_status(beneficiary)
        stream = self.contract.get_stream(beneficiary)

        self.assertEqual(before.vested_amount, after.vested_amount)
        self.assertEqual(before.available_amount, after.available_amount)
        self.assertEqual(after.total_releases.native, 15)
        self.assertEqual(stream.total_amount.native, 1_500_000)

    def test_top_up_rejects_amount_that_changes_release_rate(self) -> None:
        beneficiary = self._address(self.beneficiary)
        app_address = Account(algosdk.logic.get_application_address(self.contract.__app_id__))
        funding = self.context.any.txn.payment(
            sender=self.sponsor,
            receiver=app_address,
            amount=UInt64(499_999),
        )
        with self.assertRaisesRegex(AssertionError, "preserve the per-release rate"):
            self.contract.top_up(funding, beneficiary, UInt64(499_999), UInt64(5))


if __name__ == "__main__":
    unittest.main()
