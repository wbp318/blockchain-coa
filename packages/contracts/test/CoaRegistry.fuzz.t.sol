// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {CoaRegistry} from "../contracts/CoaRegistry.sol";

/// Fuzz tests on inputs (plan P2.3): each predicts the outcome from the rules in spec 7.4,
/// written independently of the contract, and checks the contract agrees.
contract CoaRegistryFuzzTest is Test {
    CoaRegistry reg;
    address admin = makeAddr("admin");
    address s1 = makeAddr("signer1");
    uint64 id;
    uint256 constant T0 = 1_800_000_000;

    function setUp() public {
        vm.warp(T0);
        reg = new CoaRegistry();
        vm.prank(admin);
        id = reg.registerIssuer(keccak256("m"), "");
        vm.prank(admin);
        reg.setSigner(id, s1, 0, 0);
    }

    /// Rules 1 and 2 on a fresh hash, and rule 5 for a supersedes that names nothing.
    function testFuzz_record_kindHashShape(
        uint8 kindRaw,
        bytes32 h,
        bytes32 batch,
        bytes32 file,
        bytes32 sup,
        uint8 purpose
    ) public {
        uint8 k = uint8(bound(kindRaw, 0, 5));
        CoaRegistry.Kind kind = CoaRegistry.Kind(k);
        bytes4 expected;
        if (kind == CoaRegistry.Kind.None) {
            expected = CoaRegistry.InvalidKind.selector;
        } else if (h == 0) {
            expected = CoaRegistry.ZeroHash.selector;
        } else if (
            (kind == CoaRegistry.Kind.Intake || kind == CoaRegistry.Kind.Statement) && (file != 0 || sup != 0)
        ) {
            expected = CoaRegistry.InvalidShape.selector;
        } else if (kind == CoaRegistry.Kind.Coa && file == 0) {
            expected = CoaRegistry.InvalidShape.selector;
        } else if (
            (kind == CoaRegistry.Kind.EvidenceRoot || kind == CoaRegistry.Kind.Seal)
                && (batch != 0 || file != 0 || sup != 0 || purpose != 0)
        ) {
            expected = CoaRegistry.InvalidShape.selector;
        } else if (sup != 0) {
            expected = CoaRegistry.InvalidSupersedes.selector; // nothing has been recorded yet
        }
        CoaRegistry.RecordInput memory i = CoaRegistry.RecordInput(kind, purpose, h, batch, file, sup);
        if (expected != bytes4(0)) vm.expectRevert(expected);
        vm.prank(s1);
        reg.record(id, i);
        if (expected != bytes4(0)) return;

        (CoaRegistry.Record memory r,,, CoaRegistry.Effective e) = reg.getRecord(id, h);
        assertEq(uint8(r.kind), k);
        assertEq(r.batchRef, batch);
        assertEq(r.fileHash, file);
        assertEq(r.supersedes, 0);
        assertEq(r.purpose, purpose);
        assertEq(r.recordedAt, T0);
        assertEq(r.signer, s1);
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Active));
        assertEq(reg.batchRecordCount(id, batch), batch == 0 ? 0 : 1);
        if (kind == CoaRegistry.Kind.Coa) assertEq(reg.recordHashByFile(id, file), h);
    }

    /// setSigner for a new signer: validFrom 0 means now; a nonzero validFrom is not in the
    /// past; validUntil is 0 or after validFrom.
    function testFuzz_setSigner_newSignerWindow(uint40 validFrom, uint40 validUntil, address signer) public {
        vm.assume(signer != s1);
        uint40 from = validFrom == 0 ? uint40(T0) : validFrom;
        bool ok = (validFrom == 0 || validFrom >= T0) && (validUntil == 0 || validUntil > from);
        if (!ok) vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, signer, validFrom, validUntil);
        if (!ok) return;
        CoaRegistry.Signer memory s = reg.getSigner(id, signer);
        assertEq(s.validFrom, from);
        assertEq(s.validUntil, validUntil);
        assertEq(s.invalidFrom, 0);
    }

    /// setSigner for an existing signer: validFrom must be 0; validUntil is 0 or after the
    /// stored validFrom.
    function testFuzz_setSigner_existingSigner(uint40 validFrom, uint40 validUntil) public {
        bool ok = validFrom == 0 && (validUntil == 0 || validUntil > T0);
        if (!ok) vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, s1, validFrom, validUntil);
        if (ok) assertEq(reg.getSigner(id, s1).validUntil, validUntil);
    }

    /// invalidateSigner: not in the future, not before validFrom, and only ever earlier.
    function testFuzz_invalidateSigner_window(uint40 first, uint40 second, uint32 elapsed) public {
        vm.warp(T0 + elapsed);
        bool okFirst = first <= T0 + uint256(elapsed) && first >= T0;
        if (!okFirst) vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.invalidateSigner(id, s1, first);
        if (!okFirst) return;
        assertEq(reg.getSigner(id, s1).invalidFrom, first);

        bool inWindow = second <= T0 + uint256(elapsed) && second >= T0;
        if (!inWindow || second > first) vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.invalidateSigner(id, s1, second);
        uint40 stored = reg.getSigner(id, s1).invalidFrom;
        assertEq(stored, inWindow && second <= first ? second : first);
    }

    /// batchRecords paging never reverts and returns the right slice.
    function testFuzz_paging(uint8 n, uint256 offset, uint256 limit) public {
        n = uint8(bound(n, 0, 20));
        bytes32 batch = keccak256("b");
        for (uint256 k = 0; k < n; k++) {
            vm.prank(s1);
            reg.record(id, CoaRegistry.RecordInput(CoaRegistry.Kind.Intake, 1, keccak256(abi.encode(k)), batch, 0, 0));
        }
        bytes32[] memory page = reg.batchRecords(id, batch, offset, limit);
        uint256 expectedLen = offset >= n ? 0 : (limit < n - offset ? limit : n - offset);
        assertEq(page.length, expectedLen);
        for (uint256 k = 0; k < page.length; k++) {
            assertEq(page[k], keccak256(abi.encode(offset + k)));
        }
    }
}
