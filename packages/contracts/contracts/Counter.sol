// SPDX-License-Identifier: UNLICENSED
// Toolchain probe for Phase 0. Replaced by CoaRegistry.sol in Phase 2.
pragma solidity 0.8.38;

contract Counter {
    uint256 public count;

    event Incremented(uint256 by);

    error ZeroIncrement();

    function inc(uint256 by) external {
        if (by == 0) revert ZeroIncrement();
        count += by;
        emit Incremented(by);
    }
}
