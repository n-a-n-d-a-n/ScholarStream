// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "remix_tests.sol";
import "ScholarStream.sol";
import "tests/StreamActor.sol";

/// @notice Run this file with Remix's Solidity Unit Testing plugin.
contract ScholarStreamTest {
    ScholarStream private stream;
    StreamActor private beneficiary;
    StreamActor private guardian;

    receive() external payable {}

    function beforeEach() public {
        stream = new ScholarStream();
        beneficiary = new StreamActor();
        guardian = new StreamActor();
    }

    /// #value: 1000000000000000000
    function testCreateAndImmediateRelease() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);

        ScholarStream.ScheduleStatus memory status = stream.getScheduleStatus(address(beneficiary));
        Assert.equal(status.totalReleases, 10, "ten releases expected");
        Assert.equal(status.unlockedReleases, 1, "first release should unlock immediately");
        Assert.equal(status.availableAmount, 0.1 ether, "one tenth should be available");
        Assert.equal(stream.totalOutstanding(), 1 ether, "liability should equal deposit");
        Assert.ok(stream.solvent(), "new stream should be solvent");
    }

    /// #value: 1000000000000000000
    function testGuardianTriggersBeneficiaryPayout() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);
        uint256 balanceBefore = address(beneficiary).balance;

        uint256 released = guardian.withdraw(stream, address(beneficiary));

        Assert.equal(released, 0.1 ether, "guardian should trigger first tranche");
        Assert.equal(address(beneficiary).balance - balanceBefore, 0.1 ether, "student must receive funds");
        Assert.equal(stream.totalOutstanding(), 0.9 ether, "liability should decrease after payout");
    }

    /// #value: 1500000000000000000
    function testTopUpPreservesReleaseRate() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);
        uint256 quote = stream.getTopUpQuote(address(beneficiary), 5);
        Assert.equal(quote, 0.5 ether, "five more releases should cost half an ether");

        stream.topUp{value: quote}(address(beneficiary), 5);
        ScholarStream.Stream memory record = stream.getStream(address(beneficiary));
        ScholarStream.ScheduleStatus memory status = stream.getScheduleStatus(address(beneficiary));
        Assert.equal(record.totalAmount, 1.5 ether, "principal should increase");
        Assert.equal(record.durationSeconds, 900, "duration should extend by five minutes");
        Assert.equal(status.totalReleases, 15, "release count should extend");
    }

    /// #value: 1000000000000000000
    function testPauseFreezesSchedule() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);
        stream.setPaused(address(beneficiary), true);

        ScholarStream.ScheduleStatus memory status = stream.getScheduleStatus(address(beneficiary));
        Assert.ok(status.paused, "stream should be paused");
        Assert.equal(status.nextReleaseTimestamp, 0, "paused stream has no active countdown");
    }

    /// #value: 1000000000000000000
    function testEmergencyRequiresBothApprovals() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);
        beneficiary.requestEmergency(stream, address(beneficiary), 0.2 ether);

        uint256 firstApproval = stream.resolveEmergency(address(beneficiary), true);
        Assert.equal(firstApproval, 0, "sponsor approval alone must not release funds");
        uint256 balanceBefore = address(beneficiary).balance;
        uint256 secondApproval = guardian.resolveEmergency(stream, address(beneficiary), true);

        Assert.equal(secondApproval, 0.2 ether, "guardian completes quorum");
        Assert.equal(address(beneficiary).balance - balanceBefore, 0.2 ether, "student receives emergency payout");
        Assert.equal(stream.totalOutstanding(), 0.8 ether, "liability should track emergency payout");
    }

    /// #value: 1000000000000000000
    function testCancellationPreservesVestedValue() public payable {
        stream.createStream{value: 1 ether}(address(beneficiary), address(guardian), 600, 60);
        uint256 balanceBefore = address(beneficiary).balance;

        uint256 studentPayout = stream.cancelStream(address(beneficiary));

        Assert.equal(studentPayout, 0.1 ether, "student keeps first vested tranche");
        Assert.equal(address(beneficiary).balance - balanceBefore, 0.1 ether, "student receives vested value");
        Assert.equal(stream.totalOutstanding(), 0, "cancelled stream has no liability");
        Assert.equal(stream.activeStreamCount(), 0, "cancelled stream is removed");
        Assert.ok(!stream.streamExists(address(beneficiary)), "stream should no longer exist");
    }
}
