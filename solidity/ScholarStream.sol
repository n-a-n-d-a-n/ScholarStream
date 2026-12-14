// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ScholarStream
/// @notice Time-based student allowances paid in the EVM network's native currency.
/// @dev Designed for compilation and deployment in Remix. Deploy to Sepolia for a
///      public, real on-chain demonstration using test ETH.
contract ScholarStream is ReentrancyGuard {
    uint256 public constant MAX_STREAM_AMOUNT = 10_000 ether;
    uint256 public constant MAX_STREAM_DURATION = 365 days;
    uint256 public constant MAX_STREAM_RELEASES = 10_000;
    uint256 public constant MIN_RELEASE_INTERVAL = 1 minutes;
    uint256 public constant EMERGENCY_LIMIT_BPS = 2_000; // 20%
    uint256 private constant BPS_DENOMINATOR = 10_000;

    struct Stream {
        address payable sponsor;
        address guardian;
        uint256 totalAmount;
        uint256 startTime;
        uint256 durationSeconds;
        uint256 withdrawnAmount;
        uint256 emergencyRequested;
        uint256 emergencyReleased;
        bool emergencySponsorApproved;
        bool emergencyGuardianApproved;
        bool paused;
        uint256 pauseStarted;
        uint256 totalPausedSeconds;
        uint256 releaseIntervalSeconds;
        bool exists;
    }

    struct ScheduleStatus {
        uint256 vestedAmount;
        uint256 availableAmount;
        uint256 unlockedReleases;
        uint256 totalReleases;
        uint256 nextReleaseTimestamp;
        uint256 releaseIntervalSeconds;
        bool paused;
    }

    mapping(address beneficiary => Stream) private streams;
    mapping(address sponsor => address[]) private sponsorBeneficiaries;

    /// @notice Sum of principal still owed across all active streams.
    uint256 public totalOutstanding;
    uint256 public activeStreamCount;

    error StreamAlreadyExists();
    error StreamNotFound();
    error Unauthorized();
    error InvalidAddress();
    error InvalidAmount();
    error InvalidSchedule();
    error TransferFailed();
    error AlreadyPaused();
    error NotPaused();
    error EmergencyAlreadyPending();
    error NoEmergencyPending();
    error EmergencyLimitExceeded();
    error PendingEmergency();
    error NoFundsAvailable();
    error TopUpRateChanged(uint256 requiredAmount);

    event StreamCreated(
        address indexed beneficiary,
        address indexed sponsor,
        address indexed guardian,
        uint256 totalAmount,
        uint256 durationSeconds,
        uint256 releaseIntervalSeconds,
        uint256 startTime
    );
    event StreamWithdrawn(
        address indexed beneficiary,
        address indexed caller,
        uint256 amount,
        uint256 cumulativeWithdrawn
    );
    event StreamToppedUp(
        address indexed beneficiary,
        address indexed sponsor,
        uint256 additionalAmount,
        uint256 additionalReleases,
        uint256 newTotalAmount,
        uint256 newDurationSeconds
    );
    event StreamPauseChanged(
        address indexed beneficiary,
        address indexed sponsor,
        bool paused,
        uint256 totalPausedSeconds
    );
    event GuardianChanged(
        address indexed beneficiary,
        address indexed sponsor,
        address indexed previousGuardian,
        address newGuardian
    );
    event StreamCancelled(
        address indexed beneficiary,
        address indexed sponsor,
        uint256 beneficiaryPayout,
        uint256 sponsorRefund,
        uint256 cumulativeWithdrawn
    );
    event EmergencyRequested(
        address indexed beneficiary,
        address indexed requester,
        uint256 amount
    );
    event EmergencyResolved(
        address indexed beneficiary,
        address indexed resolver,
        bool approved,
        bool sponsorApproved,
        bool guardianApproved,
        uint256 releasedAmount
    );

    /// @notice Create and fully fund a new allowance in one transaction.
    /// @param beneficiary Student who ultimately receives every withdrawal.
    /// @param guardian Independent address that co-approves emergencies and may trigger withdrawals.
    /// @param durationSeconds Total active schedule duration.
    /// @param releaseIntervalSeconds Time between discrete releases; minimum one minute.
    function createStream(
        address beneficiary,
        address guardian,
        uint256 durationSeconds,
        uint256 releaseIntervalSeconds
    ) external payable {
        if (streams[beneficiary].exists) revert StreamAlreadyExists();
        if (
            beneficiary == address(0) ||
            guardian == address(0) ||
            beneficiary == msg.sender ||
            guardian == msg.sender ||
            guardian == beneficiary
        ) revert InvalidAddress();
        if (msg.value == 0 || msg.value > MAX_STREAM_AMOUNT) revert InvalidAmount();
        _validateSchedule(durationSeconds, releaseIntervalSeconds);

        streams[beneficiary] = Stream({
            sponsor: payable(msg.sender),
            guardian: guardian,
            totalAmount: msg.value,
            startTime: block.timestamp,
            durationSeconds: durationSeconds,
            withdrawnAmount: 0,
            emergencyRequested: 0,
            emergencyReleased: 0,
            emergencySponsorApproved: false,
            emergencyGuardianApproved: false,
            paused: false,
            pauseStarted: 0,
            totalPausedSeconds: 0,
            releaseIntervalSeconds: releaseIntervalSeconds,
            exists: true
        });
        sponsorBeneficiaries[msg.sender].push(beneficiary);
        totalOutstanding += msg.value;
        activeStreamCount += 1;

        emit StreamCreated(
            beneficiary,
            msg.sender,
            guardian,
            msg.value,
            durationSeconds,
            releaseIntervalSeconds,
            block.timestamp
        );
    }

    function getStream(address beneficiary) external view returns (Stream memory) {
        return _stream(beneficiary);
    }

    /// @notice Append-only sponsor index. Check getStream/streamExists for current activity.
    function getSponsorBeneficiaries(address sponsor) external view returns (address[] memory) {
        return sponsorBeneficiaries[sponsor];
    }

    function streamExists(address beneficiary) external view returns (bool) {
        return streams[beneficiary].exists;
    }

    function getScheduleStatus(address beneficiary) public view returns (ScheduleStatus memory) {
        Stream storage stream = _streamStorage(beneficiary);
        return _schedule(stream);
    }

    function availableToWithdraw(address beneficiary) external view returns (uint256) {
        return getScheduleStatus(beneficiary).availableAmount;
    }

    /// @notice Withdraw all currently vested value. A guardian may trigger it,
    ///         but the beneficiary is always the payment recipient.
    function withdraw(address beneficiary) external nonReentrant returns (uint256 amount) {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != beneficiary && msg.sender != stream.guardian) revert Unauthorized();

        ScheduleStatus memory status = _schedule(stream);
        amount = status.availableAmount;
        if (amount == 0) revert NoFundsAvailable();

        uint256 newWithdrawn = stream.withdrawnAmount + amount;
        stream.withdrawnAmount = newWithdrawn;
        totalOutstanding -= amount;
        if (newWithdrawn == stream.totalAmount) {
            delete streams[beneficiary];
            activeStreamCount -= 1;
        }

        emit StreamWithdrawn(beneficiary, msg.sender, amount, newWithdrawn);
        _pay(payable(beneficiary), amount);
    }

    /// @notice Amount required to add release periods without changing value per release.
    function getTopUpQuote(address beneficiary, uint256 additionalReleases) public view returns (uint256) {
        Stream storage stream = _streamStorage(beneficiary);
        if (additionalReleases == 0) revert InvalidSchedule();
        uint256 currentReleases = stream.durationSeconds / stream.releaseIntervalSeconds;
        uint256 newReleaseCount = currentReleases + additionalReleases;
        uint256 newDuration = stream.durationSeconds + additionalReleases * stream.releaseIntervalSeconds;
        if (newReleaseCount > MAX_STREAM_RELEASES || newDuration > MAX_STREAM_DURATION) revert InvalidSchedule();

        uint256 quote = stream.totalAmount * additionalReleases / currentReleases;
        if (quote == 0 || stream.totalAmount + quote > MAX_STREAM_AMOUNT) revert InvalidAmount();
        return quote;
    }

    function topUp(address beneficiary, uint256 additionalReleases) external payable {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != stream.sponsor) revert Unauthorized();
        uint256 quote = getTopUpQuote(beneficiary, additionalReleases);
        if (msg.value != quote) revert TopUpRateChanged(quote);

        stream.totalAmount += msg.value;
        stream.durationSeconds += additionalReleases * stream.releaseIntervalSeconds;
        totalOutstanding += msg.value;

        emit StreamToppedUp(
            beneficiary,
            msg.sender,
            msg.value,
            additionalReleases,
            stream.totalAmount,
            stream.durationSeconds
        );
    }

    function setPaused(address beneficiary, bool shouldPause) external {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != stream.sponsor) revert Unauthorized();

        if (shouldPause) {
            if (stream.paused) revert AlreadyPaused();
            stream.paused = true;
            stream.pauseStarted = block.timestamp;
        } else {
            if (!stream.paused) revert NotPaused();
            stream.totalPausedSeconds += block.timestamp - stream.pauseStarted;
            stream.pauseStarted = 0;
            stream.paused = false;
        }

        emit StreamPauseChanged(beneficiary, msg.sender, shouldPause, stream.totalPausedSeconds);
    }

    function changeGuardian(address beneficiary, address newGuardian) external {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != stream.sponsor) revert Unauthorized();
        if (
            newGuardian == address(0) ||
            newGuardian == stream.sponsor ||
            newGuardian == beneficiary ||
            newGuardian == stream.guardian
        ) revert InvalidAddress();
        if (stream.emergencyRequested != 0) revert PendingEmergency();

        address previousGuardian = stream.guardian;
        stream.guardian = newGuardian;
        emit GuardianChanged(beneficiary, msg.sender, previousGuardian, newGuardian);
    }

    /// @notice Close a stream while preserving all already vested value.
    function cancelStream(address beneficiary) external nonReentrant returns (uint256 beneficiaryPayout) {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != stream.sponsor) revert Unauthorized();

        ScheduleStatus memory status = _schedule(stream);
        if (status.vestedAmount > stream.withdrawnAmount) {
            beneficiaryPayout = status.vestedAmount - stream.withdrawnAmount;
        }
        uint256 remaining = stream.totalAmount - stream.withdrawnAmount;
        uint256 sponsorRefund = remaining - beneficiaryPayout;
        uint256 cumulativeWithdrawn = stream.withdrawnAmount + beneficiaryPayout;
        address payable sponsor = stream.sponsor;

        delete streams[beneficiary];
        totalOutstanding -= remaining;
        activeStreamCount -= 1;

        emit StreamCancelled(
            beneficiary,
            sponsor,
            beneficiaryPayout,
            sponsorRefund,
            cumulativeWithdrawn
        );
        if (beneficiaryPayout != 0) _pay(payable(beneficiary), beneficiaryPayout);
        if (sponsorRefund != 0) _pay(sponsor, sponsorRefund);
    }

    function requestEmergency(address beneficiary, uint256 amount) external {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != beneficiary && msg.sender != stream.guardian) revert Unauthorized();
        if (stream.emergencyRequested != 0) revert EmergencyAlreadyPending();
        if (amount == 0 || stream.withdrawnAmount + amount > stream.totalAmount) revert InvalidAmount();
        if (
            stream.emergencyReleased + amount >
            stream.totalAmount * EMERGENCY_LIMIT_BPS / BPS_DENOMINATOR
        ) revert EmergencyLimitExceeded();

        stream.emergencyRequested = amount;
        stream.emergencySponsorApproved = false;
        stream.emergencyGuardianApproved = false;
        emit EmergencyRequested(beneficiary, msg.sender, amount);
    }

    /// @notice Approve from both sponsor and guardian, or let either party reject.
    function resolveEmergency(address beneficiary, bool approve)
        external
        nonReentrant
        returns (uint256 releasedAmount)
    {
        Stream storage stream = _streamStorage(beneficiary);
        if (msg.sender != stream.sponsor && msg.sender != stream.guardian) revert Unauthorized();
        uint256 requested = stream.emergencyRequested;
        if (requested == 0) revert NoEmergencyPending();

        if (!approve) {
            stream.emergencyRequested = 0;
            stream.emergencySponsorApproved = false;
            stream.emergencyGuardianApproved = false;
            emit EmergencyResolved(beneficiary, msg.sender, false, false, false, 0);
            return 0;
        }

        if (msg.sender == stream.sponsor) stream.emergencySponsorApproved = true;
        if (msg.sender == stream.guardian) stream.emergencyGuardianApproved = true;

        if (!stream.emergencySponsorApproved || !stream.emergencyGuardianApproved) {
            emit EmergencyResolved(
                beneficiary,
                msg.sender,
                true,
                stream.emergencySponsorApproved,
                stream.emergencyGuardianApproved,
                0
            );
            return 0;
        }

        releasedAmount = requested;
        uint256 newWithdrawn = stream.withdrawnAmount + releasedAmount;
        uint256 newEmergencyReleased = stream.emergencyReleased + releasedAmount;
        totalOutstanding -= releasedAmount;
        if (newWithdrawn == stream.totalAmount) {
            delete streams[beneficiary];
            activeStreamCount -= 1;
        } else {
            stream.withdrawnAmount = newWithdrawn;
            stream.emergencyReleased = newEmergencyReleased;
            stream.emergencyRequested = 0;
            stream.emergencySponsorApproved = false;
            stream.emergencyGuardianApproved = false;
        }

        emit EmergencyResolved(beneficiary, msg.sender, true, true, true, releasedAmount);
        _pay(payable(beneficiary), releasedAmount);
    }

    /// @notice Contract-level solvency invariant exposed for dashboards and audits.
    function solvent() external view returns (bool) {
        return address(this).balance >= totalOutstanding;
    }

    function _stream(address beneficiary) internal view returns (Stream memory stream) {
        stream = streams[beneficiary];
        if (!stream.exists) revert StreamNotFound();
    }

    function _streamStorage(address beneficiary) internal view returns (Stream storage stream) {
        stream = streams[beneficiary];
        if (!stream.exists) revert StreamNotFound();
    }

    function _validateSchedule(uint256 durationSeconds, uint256 releaseIntervalSeconds) internal pure {
        if (
            durationSeconds == 0 ||
            durationSeconds > MAX_STREAM_DURATION ||
            releaseIntervalSeconds < MIN_RELEASE_INTERVAL ||
            releaseIntervalSeconds > durationSeconds ||
            durationSeconds % releaseIntervalSeconds != 0 ||
            durationSeconds / releaseIntervalSeconds > MAX_STREAM_RELEASES
        ) revert InvalidSchedule();
    }

    function _schedule(Stream storage stream) internal view returns (ScheduleStatus memory status) {
        uint256 effectiveNow = stream.paused ? stream.pauseStarted : block.timestamp;
        uint256 elapsed = effectiveNow - stream.startTime - stream.totalPausedSeconds;
        uint256 totalReleases = stream.durationSeconds / stream.releaseIntervalSeconds;
        uint256 unlockedReleases = elapsed / stream.releaseIntervalSeconds + 1;
        if (unlockedReleases > totalReleases) unlockedReleases = totalReleases;

        uint256 vested = stream.totalAmount * unlockedReleases / totalReleases;
        uint256 available = vested > stream.withdrawnAmount
            ? vested - stream.withdrawnAmount
            : 0;
        uint256 nextReleaseTimestamp;
        if (!stream.paused && unlockedReleases < totalReleases) {
            nextReleaseTimestamp =
                stream.startTime +
                stream.totalPausedSeconds +
                unlockedReleases * stream.releaseIntervalSeconds;
        }

        status = ScheduleStatus({
            vestedAmount: vested,
            availableAmount: available,
            unlockedReleases: unlockedReleases,
            totalReleases: totalReleases,
            nextReleaseTimestamp: nextReleaseTimestamp,
            releaseIntervalSeconds: stream.releaseIntervalSeconds,
            paused: stream.paused
        });
    }

    function _pay(address payable recipient, uint256 amount) internal {
        (bool success, ) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
    }
}
