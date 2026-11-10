// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.38;

import {Counter} from "./Counter.sol";

contract CounterTest {
    Counter counter;

    function setUp() public {
        counter = new Counter();
    }

    function test_IncAddsToCount() public {
        counter.inc(3);
        require(counter.count() == 3, "count should be 3");
    }

    function testFuzz_IncAddsAnyPositiveAmount(uint128 by) public {
        if (by == 0) return;
        counter.inc(by);
        require(counter.count() == by, "count should equal by");
    }
}
