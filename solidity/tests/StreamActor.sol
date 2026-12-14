// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "ScholarStream.sol";

contract StreamActor {
    receive() external payable {}

    function withdraw(ScholarStream target, address beneficiary) external returns (uint256) {
        return target.withdraw(beneficiary);
    }

    function requestEmergency(ScholarStream target, address beneficiary, uint256 amount) external {
        target.requestEmergency(beneficiary, amount);
    }

    function resolveEmergency(ScholarStream target, address beneficiary, bool approve)
        external
        returns (uint256)
    {
        return target.resolveEmergency(beneficiary, approve);
    }
}
