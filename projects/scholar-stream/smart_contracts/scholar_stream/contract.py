from algopy import ARC4Contract, BoxMap, Global, Txn, UInt64, arc4, gtxn, itxn


# A box containing the 160-byte ARC-4 record and its 39-byte prefixed key costs
# 82,100 microAlgos. The buffer keeps each stream responsible for its MBR.
BOX_MIN_BALANCE = 85_000
MAX_STREAM_AMOUNT = 10_000_000_000  # 10,000 ALGO
MAX_STREAM_DURATION = 31_536_000  # one year
MAX_STREAM_RELEASES = 10_000
MIN_RELEASE_INTERVAL = 60  # one minute
SECONDS_PER_DAY = 86_400


class StreamRecord(arc4.Struct):
    funder: arc4.Address
    delegate: arc4.Address
    total_amount: arc4.UInt64
    start_time: arc4.UInt64
    duration_seconds: arc4.UInt64
    withdrawn_amount: arc4.UInt64
    emergency_requested: arc4.UInt64
    emergency_released: arc4.UInt64
    emergency_sponsor_approved: arc4.UInt64
    emergency_guardian_approved: arc4.UInt64
    paused: arc4.UInt64
    pause_started: arc4.UInt64
    total_paused_seconds: arc4.UInt64
    release_interval_seconds: arc4.UInt64


class ScheduleStatus(arc4.Struct):
    vested_amount: arc4.UInt64
    available_amount: arc4.UInt64
    unlocked_releases: arc4.UInt64
    total_releases: arc4.UInt64
    next_release_timestamp: arc4.UInt64
    release_interval_seconds: arc4.UInt64


class StreamCreated(arc4.Struct):
    beneficiary: arc4.Address
    funder: arc4.Address
    delegate: arc4.Address
    total_amount: arc4.UInt64
    duration_seconds: arc4.UInt64
    release_interval_seconds: arc4.UInt64
    start_time: arc4.UInt64


class StreamWithdrawn(arc4.Struct):
    beneficiary: arc4.Address
    caller: arc4.Address
    amount: arc4.UInt64
    cumulative_withdrawn: arc4.UInt64


class StreamToppedUp(arc4.Struct):
    beneficiary: arc4.Address
    funder: arc4.Address
    additional_amount: arc4.UInt64
    additional_releases: arc4.UInt64
    new_total_amount: arc4.UInt64
    new_duration_seconds: arc4.UInt64


class StreamPauseChanged(arc4.Struct):
    beneficiary: arc4.Address
    funder: arc4.Address
    paused: arc4.Bool
    total_paused_seconds: arc4.UInt64


class GuardianChanged(arc4.Struct):
    beneficiary: arc4.Address
    funder: arc4.Address
    previous_guardian: arc4.Address
    new_guardian: arc4.Address


class StreamCancelled(arc4.Struct):
    beneficiary: arc4.Address
    funder: arc4.Address
    beneficiary_payout: arc4.UInt64
    sponsor_refund: arc4.UInt64
    cumulative_withdrawn: arc4.UInt64


class EmergencyRequested(arc4.Struct):
    beneficiary: arc4.Address
    requester: arc4.Address
    amount: arc4.UInt64


class EmergencyResolved(arc4.Struct):
    beneficiary: arc4.Address
    resolver: arc4.Address
    approved: arc4.Bool
    sponsor_approved: arc4.Bool
    guardian_approved: arc4.Bool
    released_amount: arc4.UInt64


class ScholarStream(ARC4Contract):
    """Escrowed student allowances released in configurable timed tranches."""

    def __init__(self) -> None:
        self.streams = BoxMap(arc4.Address, StreamRecord, key_prefix="streams")

    @arc4.abimethod
    def create_stream(
        self,
        funding: gtxn.PaymentTransaction,
        beneficiary: arc4.Address,
        delegate: arc4.Address,
        total_amount: UInt64,
        duration_seconds: UInt64,
        release_interval_seconds: UInt64,
    ) -> None:
        assert beneficiary not in self.streams, "stream already exists"
        assert total_amount > 0, "amount must be positive"
        assert total_amount <= MAX_STREAM_AMOUNT, "amount exceeds safety limit"
        assert duration_seconds > 0, "duration must be positive"
        assert duration_seconds <= MAX_STREAM_DURATION, "duration exceeds one year"
        assert release_interval_seconds >= MIN_RELEASE_INTERVAL, "release interval must be at least one minute"
        assert release_interval_seconds <= duration_seconds, "release interval exceeds duration"
        assert duration_seconds % release_interval_seconds == 0, "duration must contain whole release intervals"
        assert duration_seconds // release_interval_seconds <= MAX_STREAM_RELEASES, "too many releases"
        assert funding.sender == Txn.sender, "funder must call the app"
        assert delegate != arc4.Address(Txn.sender), "guardian must be independent from sponsor"
        assert delegate != beneficiary, "guardian must be independent from beneficiary"
        assert funding.receiver == Global.current_application_address, "funding must go to the app"
        assert funding.amount == total_amount + BOX_MIN_BALANCE, "funding must include box reserve"

        self.streams[beneficiary] = StreamRecord(
            arc4.Address(Txn.sender),
            delegate,
            arc4.UInt64(total_amount),
            arc4.UInt64(Global.latest_timestamp),
            arc4.UInt64(duration_seconds),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(0),
            arc4.UInt64(release_interval_seconds),
        )
        arc4.emit(
            StreamCreated(
                beneficiary,
                arc4.Address(Txn.sender),
                delegate,
                arc4.UInt64(total_amount),
                arc4.UInt64(duration_seconds),
                arc4.UInt64(release_interval_seconds),
                arc4.UInt64(Global.latest_timestamp),
            )
        )

    @arc4.abimethod(readonly=True)
    def get_stream(self, beneficiary: arc4.Address) -> StreamRecord:
        return self.streams[beneficiary]

    @arc4.abimethod(readonly=True)
    def available_to_withdraw(self, beneficiary: arc4.Address) -> arc4.UInt64:
        stream = self.streams[beneficiary].copy()
        effective_now = Global.latest_timestamp
        if stream.paused.native == 1:
            effective_now = stream.pause_started.native
        elapsed = effective_now - stream.start_time.native - stream.total_paused_seconds.native
        total_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        unlocked_releases = (elapsed // stream.release_interval_seconds.native) + 1
        if unlocked_releases > total_releases:
            unlocked_releases = total_releases
        vested = (stream.total_amount.native * unlocked_releases) // total_releases
        if vested > stream.withdrawn_amount.native:
            return arc4.UInt64(vested - stream.withdrawn_amount.native)
        return arc4.UInt64(0)

    @arc4.abimethod(readonly=True)
    def get_schedule_status(self, beneficiary: arc4.Address) -> ScheduleStatus:
        """Return the contract's authoritative vesting and next-release state."""
        stream = self.streams[beneficiary].copy()
        effective_now = Global.latest_timestamp
        if stream.paused.native == 1:
            effective_now = stream.pause_started.native
        elapsed = effective_now - stream.start_time.native - stream.total_paused_seconds.native
        total_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        unlocked_releases = (elapsed // stream.release_interval_seconds.native) + 1
        if unlocked_releases > total_releases:
            unlocked_releases = total_releases
        vested = (stream.total_amount.native * unlocked_releases) // total_releases
        available = UInt64(0)
        if vested > stream.withdrawn_amount.native:
            available = vested - stream.withdrawn_amount.native
        next_release_timestamp = UInt64(0)
        if stream.paused.native == 0 and unlocked_releases < total_releases:
            next_release_timestamp = (
                stream.start_time.native
                + stream.total_paused_seconds.native
                + (unlocked_releases * stream.release_interval_seconds.native)
            )
        return ScheduleStatus(
            arc4.UInt64(vested),
            arc4.UInt64(available),
            arc4.UInt64(unlocked_releases),
            arc4.UInt64(total_releases),
            arc4.UInt64(next_release_timestamp),
            stream.release_interval_seconds,
        )

    @arc4.abimethod
    def withdraw(self, beneficiary: arc4.Address) -> arc4.UInt64:
        stream = self.streams[beneficiary].copy()
        caller = arc4.Address(Txn.sender)
        assert caller == beneficiary or caller == stream.delegate, "caller is not authorized"

        effective_now = Global.latest_timestamp
        if stream.paused.native == 1:
            effective_now = stream.pause_started.native
        elapsed = effective_now - stream.start_time.native - stream.total_paused_seconds.native
        total_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        unlocked_releases = (elapsed // stream.release_interval_seconds.native) + 1
        if unlocked_releases > total_releases:
            unlocked_releases = total_releases
        vested = (stream.total_amount.native * unlocked_releases) // total_releases
        withdrawable = UInt64(0)
        if vested > stream.withdrawn_amount.native:
            withdrawable = vested - stream.withdrawn_amount.native
        assert withdrawable > 0, "the current vested balance has already been withdrawn"

        new_withdrawn = stream.withdrawn_amount.native + withdrawable
        payout = withdrawable
        if new_withdrawn == stream.total_amount.native:
            del self.streams[beneficiary]
            payout += BOX_MIN_BALANCE
        else:
            self.streams[beneficiary] = StreamRecord(
                stream.funder,
                stream.delegate,
                stream.total_amount,
                stream.start_time,
                stream.duration_seconds,
                arc4.UInt64(new_withdrawn),
                stream.emergency_requested,
                stream.emergency_released,
                stream.emergency_sponsor_approved,
                stream.emergency_guardian_approved,
                stream.paused,
                stream.pause_started,
                stream.total_paused_seconds,
                stream.release_interval_seconds,
            )

        arc4.emit(
            StreamWithdrawn(
                beneficiary,
                caller,
                arc4.UInt64(withdrawable),
                arc4.UInt64(new_withdrawn),
            )
        )
        itxn.Payment(receiver=beneficiary.native, amount=payout, fee=0).submit()
        return arc4.UInt64(withdrawable)

    @arc4.abimethod(readonly=True)
    def get_top_up_quote(
        self,
        beneficiary: arc4.Address,
        additional_releases: UInt64,
    ) -> arc4.UInt64:
        """Quote the amount that preserves the stream's current per-release rate."""
        stream = self.streams[beneficiary].copy()
        assert additional_releases > 0, "extension must add at least one release"
        current_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        assert current_releases + additional_releases <= MAX_STREAM_RELEASES, "too many releases"
        new_duration = stream.duration_seconds.native + (additional_releases * stream.release_interval_seconds.native)
        assert new_duration <= MAX_STREAM_DURATION, "duration exceeds one year"
        quoted_amount = (stream.total_amount.native * additional_releases) // current_releases
        assert quoted_amount > 0, "top-up quote is below one microAlgo"
        assert stream.total_amount.native + quoted_amount <= MAX_STREAM_AMOUNT, "amount exceeds safety limit"
        return arc4.UInt64(quoted_amount)

    @arc4.abimethod
    def top_up(
        self,
        funding: gtxn.PaymentTransaction,
        beneficiary: arc4.Address,
        additional_amount: UInt64,
        additional_releases: UInt64,
    ) -> None:
        stream = self.streams[beneficiary].copy()
        assert arc4.Address(Txn.sender) == stream.funder, "only the sponsor can top up"
        assert additional_amount > 0, "top-up amount must be positive"
        assert additional_releases > 0, "extension must add at least one release"
        current_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        assert current_releases + additional_releases <= MAX_STREAM_RELEASES, "too many releases"
        quoted_amount = (stream.total_amount.native * additional_releases) // current_releases
        assert quoted_amount > 0, "top-up quote is below one microAlgo"
        assert additional_amount == quoted_amount, "top-up must preserve the per-release rate"
        assert stream.total_amount.native + quoted_amount <= MAX_STREAM_AMOUNT, "amount exceeds safety limit"
        new_duration = stream.duration_seconds.native + (additional_releases * stream.release_interval_seconds.native)
        assert new_duration <= MAX_STREAM_DURATION, "duration exceeds one year"
        assert new_duration // stream.release_interval_seconds.native <= MAX_STREAM_RELEASES, "too many releases"
        assert funding.sender == Txn.sender, "sponsor must fund the top-up"
        assert funding.receiver == Global.current_application_address, "funding must go to the app"
        assert funding.amount == additional_amount, "funding amount does not match top-up"

        self.streams[beneficiary] = StreamRecord(
            stream.funder,
            stream.delegate,
            arc4.UInt64(stream.total_amount.native + additional_amount),
            stream.start_time,
            arc4.UInt64(new_duration),
            stream.withdrawn_amount,
            stream.emergency_requested,
            stream.emergency_released,
            stream.emergency_sponsor_approved,
            stream.emergency_guardian_approved,
            stream.paused,
            stream.pause_started,
            stream.total_paused_seconds,
            stream.release_interval_seconds,
        )
        arc4.emit(
            StreamToppedUp(
                beneficiary,
                arc4.Address(Txn.sender),
                arc4.UInt64(additional_amount),
                arc4.UInt64(additional_releases),
                arc4.UInt64(stream.total_amount.native + additional_amount),
                arc4.UInt64(new_duration),
            )
        )

    @arc4.abimethod
    def set_paused(self, beneficiary: arc4.Address, paused: bool) -> None:
        stream = self.streams[beneficiary].copy()
        assert arc4.Address(Txn.sender) == stream.funder, "only the sponsor can pause an allowance"
        if paused:
            assert stream.paused.native == 0, "allowance is already paused"
            pause_started = Global.latest_timestamp
            total_paused = stream.total_paused_seconds.native
        else:
            assert stream.paused.native == 1, "allowance is not paused"
            pause_started = UInt64(0)
            total_paused = stream.total_paused_seconds.native + Global.latest_timestamp - stream.pause_started.native

        self.streams[beneficiary] = StreamRecord(
            stream.funder,
            stream.delegate,
            stream.total_amount,
            stream.start_time,
            stream.duration_seconds,
            stream.withdrawn_amount,
            stream.emergency_requested,
            stream.emergency_released,
            stream.emergency_sponsor_approved,
            stream.emergency_guardian_approved,
            arc4.UInt64(1 if paused else 0),
            arc4.UInt64(pause_started),
            arc4.UInt64(total_paused),
            stream.release_interval_seconds,
        )
        arc4.emit(
            StreamPauseChanged(
                beneficiary,
                arc4.Address(Txn.sender),
                arc4.Bool(paused),
                arc4.UInt64(total_paused),
            )
        )

    @arc4.abimethod
    def change_guardian(
        self,
        beneficiary: arc4.Address,
        new_guardian: arc4.Address,
    ) -> None:
        """Rotate the emergency delegate without changing any financial terms."""
        stream = self.streams[beneficiary].copy()
        caller = arc4.Address(Txn.sender)
        assert caller == stream.funder, "only the sponsor can change the guardian"
        assert new_guardian != stream.funder, "guardian must be independent from sponsor"
        assert new_guardian != beneficiary, "guardian must be independent from beneficiary"
        assert new_guardian != stream.delegate, "new guardian must be different"
        assert stream.emergency_requested.native == 0, "resolve the pending emergency first"

        self.streams[beneficiary] = StreamRecord(
            stream.funder,
            new_guardian,
            stream.total_amount,
            stream.start_time,
            stream.duration_seconds,
            stream.withdrawn_amount,
            stream.emergency_requested,
            stream.emergency_released,
            stream.emergency_sponsor_approved,
            stream.emergency_guardian_approved,
            stream.paused,
            stream.pause_started,
            stream.total_paused_seconds,
            stream.release_interval_seconds,
        )
        arc4.emit(
            GuardianChanged(
                beneficiary,
                stream.funder,
                stream.delegate,
                new_guardian,
            )
        )

    @arc4.abimethod
    def cancel_stream(self, beneficiary: arc4.Address) -> arc4.UInt64:
        """Close an allowance while preserving every tranche already earned."""
        stream = self.streams[beneficiary].copy()
        assert arc4.Address(Txn.sender) == stream.funder, "only the sponsor can cancel an allowance"

        effective_now = Global.latest_timestamp
        if stream.paused.native == 1:
            effective_now = stream.pause_started.native
        elapsed = effective_now - stream.start_time.native - stream.total_paused_seconds.native
        total_releases = stream.duration_seconds.native // stream.release_interval_seconds.native
        unlocked_releases = (elapsed // stream.release_interval_seconds.native) + 1
        if unlocked_releases > total_releases:
            unlocked_releases = total_releases
        vested = (stream.total_amount.native * unlocked_releases) // total_releases

        beneficiary_payout = UInt64(0)
        if vested > stream.withdrawn_amount.native:
            beneficiary_payout = vested - stream.withdrawn_amount.native
        remaining = stream.total_amount.native - stream.withdrawn_amount.native
        sponsor_refund = remaining - beneficiary_payout
        cumulative_withdrawn = stream.withdrawn_amount.native + beneficiary_payout

        del self.streams[beneficiary]
        arc4.emit(
            StreamCancelled(
                beneficiary,
                stream.funder,
                arc4.UInt64(beneficiary_payout),
                arc4.UInt64(sponsor_refund),
                arc4.UInt64(cumulative_withdrawn),
            )
        )
        if beneficiary_payout > 0:
            itxn.Payment(receiver=beneficiary.native, amount=beneficiary_payout, fee=0).submit()
        itxn.Payment(
            receiver=stream.funder.native,
            amount=sponsor_refund + BOX_MIN_BALANCE,
            fee=0,
        ).submit()
        return arc4.UInt64(beneficiary_payout)

    @arc4.abimethod
    def request_emergency(self, beneficiary: arc4.Address, amount: UInt64) -> None:
        stream = self.streams[beneficiary].copy()
        caller = arc4.Address(Txn.sender)
        assert caller == beneficiary or caller == stream.delegate, "caller is not authorized"
        assert stream.emergency_requested.native == 0, "an emergency request is already pending"
        assert amount > 0, "emergency amount must be positive"
        assert (
            stream.emergency_released.native + amount
            <= stream.total_amount.native // 5
        ), "emergency releases are capped at twenty percent"
        assert stream.withdrawn_amount.native + amount <= stream.total_amount.native, "amount exceeds stream balance"

        self.streams[beneficiary] = StreamRecord(
            stream.funder,
            stream.delegate,
            stream.total_amount,
            stream.start_time,
            stream.duration_seconds,
            stream.withdrawn_amount,
            arc4.UInt64(amount),
            stream.emergency_released,
            arc4.UInt64(0),
            arc4.UInt64(0),
            stream.paused,
            stream.pause_started,
            stream.total_paused_seconds,
            stream.release_interval_seconds,
        )
        arc4.emit(EmergencyRequested(beneficiary, caller, arc4.UInt64(amount)))

    @arc4.abimethod
    def resolve_emergency(self, beneficiary: arc4.Address, approve: bool) -> arc4.UInt64:
        stream = self.streams[beneficiary].copy()
        caller = arc4.Address(Txn.sender)
        assert caller == stream.funder or caller == stream.delegate, "only the sponsor or guardian can resolve a request"
        requested = stream.emergency_requested.native
        assert requested > 0, "no emergency request is pending"

        if not approve:
            self.streams[beneficiary] = StreamRecord(
                stream.funder,
                stream.delegate,
                stream.total_amount,
                stream.start_time,
                stream.duration_seconds,
                stream.withdrawn_amount,
                arc4.UInt64(0),
                stream.emergency_released,
                arc4.UInt64(0),
                arc4.UInt64(0),
                stream.paused,
                stream.pause_started,
                stream.total_paused_seconds,
                stream.release_interval_seconds,
            )
            arc4.emit(
                EmergencyResolved(
                    beneficiary,
                    caller,
                    arc4.Bool(False),
                    arc4.Bool(False),
                    arc4.Bool(False),
                    arc4.UInt64(0),
                )
            )
            return arc4.UInt64(0)

        sponsor_approved = stream.emergency_sponsor_approved.native
        guardian_approved = stream.emergency_guardian_approved.native
        if caller == stream.funder:
            sponsor_approved = UInt64(1)
        if caller == stream.delegate:
            guardian_approved = UInt64(1)

        if sponsor_approved == 0 or guardian_approved == 0:
            self.streams[beneficiary] = StreamRecord(
                stream.funder,
                stream.delegate,
                stream.total_amount,
                stream.start_time,
                stream.duration_seconds,
                stream.withdrawn_amount,
                stream.emergency_requested,
                stream.emergency_released,
                arc4.UInt64(sponsor_approved),
                arc4.UInt64(guardian_approved),
                stream.paused,
                stream.pause_started,
                stream.total_paused_seconds,
                stream.release_interval_seconds,
            )
            arc4.emit(
                EmergencyResolved(
                    beneficiary,
                    caller,
                    arc4.Bool(True),
                    arc4.Bool(sponsor_approved == 1),
                    arc4.Bool(guardian_approved == 1),
                    arc4.UInt64(0),
                )
            )
            return arc4.UInt64(0)

        new_withdrawn = stream.withdrawn_amount.native + requested
        new_emergency_released = stream.emergency_released.native + requested
        payout = requested
        if new_withdrawn == stream.total_amount.native:
            del self.streams[beneficiary]
            payout += BOX_MIN_BALANCE
        else:
            self.streams[beneficiary] = StreamRecord(
                stream.funder,
                stream.delegate,
                stream.total_amount,
                stream.start_time,
                stream.duration_seconds,
                arc4.UInt64(new_withdrawn),
                arc4.UInt64(0),
                arc4.UInt64(new_emergency_released),
                arc4.UInt64(0),
                arc4.UInt64(0),
                stream.paused,
                stream.pause_started,
                stream.total_paused_seconds,
                stream.release_interval_seconds,
            )

        arc4.emit(
            EmergencyResolved(
                beneficiary,
                caller,
                arc4.Bool(True),
                arc4.Bool(True),
                arc4.Bool(True),
                arc4.UInt64(requested),
            )
        )
        itxn.Payment(receiver=beneficiary.native, amount=payout, fee=0).submit()
        return arc4.UInt64(requested)
