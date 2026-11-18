// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.38;

import {Test, Vm} from "forge-std/Test.sol";
import {CoaRegistry} from "../contracts/CoaRegistry.sol";

/// One test per rule in spec 7.4 and per custom error (plan P2.2).
contract CoaRegistryTest is Test {
    CoaRegistry reg;

    address admin = makeAddr("admin");
    address s1 = makeAddr("signer1");
    address s2 = makeAddr("signer2");
    address stranger = makeAddr("stranger");
    uint64 id;

    bytes32 constant META = keccak256("metadata");
    bytes32 constant BATCH = keccak256("batch");
    bytes32 constant FILE = keccak256("file");
    bytes32 constant FILE2 = keccak256("file2");
    bytes32 constant H1 = keccak256("record1");
    bytes32 constant H2 = keccak256("record2");
    bytes32 constant H3 = keccak256("record3");
    bytes32 constant REASON = keccak256("notice");

    uint256 constant T0 = 1_800_000_000;

    function setUp() public {
        vm.warp(T0);
        reg = new CoaRegistry();
        vm.prank(admin);
        id = reg.registerIssuer(META, "https://verify.example.com/.well-known/coa-issuer.json");
        vm.prank(admin);
        reg.setSigner(id, s1, 0, 0);
    }

    // -------------------------------------------------------------- helpers

    function input(CoaRegistry.Kind kind, bytes32 h, bytes32 batch, bytes32 file, bytes32 sup, uint8 purpose)
        internal
        pure
        returns (CoaRegistry.RecordInput memory)
    {
        return CoaRegistry.RecordInput(kind, purpose, h, batch, file, sup);
    }

    function intake(bytes32 h) internal pure returns (CoaRegistry.RecordInput memory) {
        return input(CoaRegistry.Kind.Intake, h, BATCH, 0, 0, 1);
    }

    function coa(bytes32 h, bytes32 file, bytes32 sup) internal pure returns (CoaRegistry.RecordInput memory) {
        return input(CoaRegistry.Kind.Coa, h, BATCH, file, sup, 1);
    }

    function rec(address who, CoaRegistry.RecordInput memory i) internal {
        vm.prank(who);
        reg.record(id, i);
    }

    function effective(bytes32 h) internal view returns (CoaRegistry.Effective e) {
        (,,, e) = reg.getRecord(id, h);
    }

    function invalidate(address signer, uint256 from) internal {
        vm.prank(admin);
        reg.invalidateSigner(id, signer, uint40(from));
    }

    function addSigner(address signer) internal {
        vm.prank(admin);
        reg.setSigner(id, signer, 0, 0);
    }

    /// Run `fn` and assert it emitted nothing.
    function assertNoEvents() internal view {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0, "expected no events");
    }

    // -------------------------------------------------------------- issuers

    function test_registerIssuer_assignsIdsFrom1_andCallerIsAdmin() public {
        assertEq(id, 1);
        CoaRegistry.Issuer memory i = reg.getIssuer(id);
        assertEq(i.admin, admin);
        assertEq(i.pendingAdmin, address(0));
        assertEq(i.registeredAt, T0);
        assertEq(i.metadataHash, META);
        vm.expectEmit(address(reg));
        emit CoaRegistry.IssuerRegistered(2, stranger, bytes32(uint256(7)), "x");
        vm.prank(stranger);
        assertEq(reg.registerIssuer(bytes32(uint256(7)), "x"), 2);
        assertEq(reg.issuerCount(), 2);
    }

    function test_setIssuerMetadata_adminOnly_emitsOnlyOnChange() public {
        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(stranger);
        reg.setIssuerMetadata(id, bytes32(uint256(1)), "u");

        vm.expectRevert(CoaRegistry.UnknownIssuer.selector);
        vm.prank(admin);
        reg.setIssuerMetadata(99, bytes32(uint256(1)), "u");

        vm.expectEmit(address(reg));
        emit CoaRegistry.IssuerMetadataUpdated(id, bytes32(uint256(1)), "u");
        vm.prank(admin);
        reg.setIssuerMetadata(id, bytes32(uint256(1)), "u");
        assertEq(reg.getIssuer(id).metadataHash, bytes32(uint256(1)));

        vm.recordLogs();
        vm.prank(admin);
        reg.setIssuerMetadata(id, bytes32(uint256(1)), "u");
        assertNoEvents();
    }

    function test_adminTransfer_twoSteps() public {
        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(stranger);
        reg.transferIssuerAdmin(id, stranger);

        vm.expectEmit(address(reg));
        emit CoaRegistry.IssuerAdminTransferStarted(id, s2);
        vm.prank(admin);
        reg.transferIssuerAdmin(id, s2);
        assertEq(reg.getIssuer(id).pendingAdmin, s2);

        vm.recordLogs();
        vm.prank(admin);
        reg.transferIssuerAdmin(id, s2);
        assertNoEvents();

        vm.expectRevert(CoaRegistry.NotPendingAdmin.selector);
        vm.prank(stranger);
        reg.acceptIssuerAdmin(id);

        vm.expectEmit(address(reg));
        emit CoaRegistry.IssuerAdminTransferred(id, admin, s2);
        vm.prank(s2);
        reg.acceptIssuerAdmin(id);
        CoaRegistry.Issuer memory i = reg.getIssuer(id);
        assertEq(i.admin, s2);
        assertEq(i.pendingAdmin, address(0));

        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(admin);
        reg.setIssuerMetadata(id, bytes32(uint256(5)), "");
    }

    function test_adminTransfer_zeroCancels() public {
        vm.prank(admin);
        reg.transferIssuerAdmin(id, s2);
        vm.prank(admin);
        reg.transferIssuerAdmin(id, address(0));
        vm.expectRevert(CoaRegistry.NotPendingAdmin.selector);
        vm.prank(s2);
        reg.acceptIssuerAdmin(id);
        vm.expectRevert(CoaRegistry.NotPendingAdmin.selector);
        vm.prank(address(0));
        reg.acceptIssuerAdmin(id);
    }

    function test_acceptIssuerAdmin_unknownIssuer() public {
        vm.expectRevert(CoaRegistry.UnknownIssuer.selector);
        reg.acceptIssuerAdmin(0);
        vm.expectRevert(CoaRegistry.UnknownIssuer.selector);
        reg.acceptIssuerAdmin(2);
    }

    // -------------------------------------------------------------- signers

    function test_setSigner_newSigner_zeroMeansNow_eventCarriesResolvedTime() public {
        vm.warp(T0 + 50);
        vm.expectEmit(address(reg));
        emit CoaRegistry.SignerSet(id, s2, uint40(T0 + 50), 0);
        addSigner(s2);
        CoaRegistry.Signer memory s = reg.getSigner(id, s2);
        assertEq(s.validFrom, T0 + 50);
        assertEq(s.validUntil, 0);
    }

    function test_setSigner_newSigner_futureStartAllowed_pastStartRejected() public {
        vm.prank(admin);
        reg.setSigner(id, s2, uint40(T0 + 100), uint40(T0 + 200));
        assertEq(reg.getSigner(id, s2).validFrom, T0 + 100);

        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, stranger, uint40(T0 - 1), 0);
    }

    function test_setSigner_validUntilMustBeAfterValidFrom() public {
        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, s2, uint40(T0 + 100), uint40(T0 + 100));
        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, s2, 0, uint40(T0));
    }

    function test_setSigner_existing_onlyValidUntilChanges() public {
        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, s1, uint40(T0 + 10), 0);

        vm.expectEmit(address(reg));
        emit CoaRegistry.SignerSet(id, s1, uint40(T0), uint40(T0 + 500));
        vm.prank(admin);
        reg.setSigner(id, s1, 0, uint40(T0 + 500));
        assertEq(reg.getSigner(id, s1).validUntil, T0 + 500);

        vm.recordLogs();
        vm.prank(admin);
        reg.setSigner(id, s1, 0, uint40(T0 + 500));
        assertNoEvents();

        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        vm.prank(admin);
        reg.setSigner(id, s1, 0, uint40(T0));
    }

    function test_setSigner_adminOnly() public {
        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(s1);
        reg.setSigner(id, s2, 0, 0);
    }

    function test_setSigner_invalidatedCanNeverBeSetAgain() public {
        vm.warp(T0 + 10);
        invalidate(s1, T0 + 5);
        vm.expectRevert(CoaRegistry.SignerIsInvalidated.selector);
        vm.prank(admin);
        reg.setSigner(id, s1, 0, 0);
    }

    // T21: only the issuer's admin invalidates a signer; the signer cannot.
    function test_invalidateSigner_rules() public {
        vm.warp(T0 + 100);
        vm.expectRevert(CoaRegistry.UnknownSigner.selector);
        invalidate(s2, T0 + 50);
        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        invalidate(s1, T0 + 101); // future
        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        invalidate(s1, T0 - 1); // before validFrom
        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(s1);
        reg.invalidateSigner(id, s1, uint40(T0 + 50));

        vm.expectEmit(address(reg));
        emit CoaRegistry.SignerInvalidated(id, s1, uint40(T0 + 50));
        invalidate(s1, T0 + 50);

        vm.expectRevert(CoaRegistry.InvalidWindow.selector);
        invalidate(s1, T0 + 60); // may only move earlier

        vm.recordLogs();
        invalidate(s1, T0 + 50); // unchanged
        assertNoEvents();

        invalidate(s1, T0 + 20);
        assertEq(reg.getSigner(id, s1).invalidFrom, T0 + 20);
    }

    // -------------------------------------------------------------- who may record

    function test_record_requiresSignerThatMayWriteNow() public {
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        rec(stranger, intake(H1));
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        rec(admin, intake(H1)); // the admin is not a signer

        vm.prank(admin);
        reg.setSigner(id, s2, uint40(T0 + 100), uint40(T0 + 200));
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        rec(s2, intake(H1)); // not yet
        vm.warp(T0 + 100);
        rec(s2, intake(H1));
        vm.warp(T0 + 200);
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        rec(s2, intake(H2)); // ended

        invalidate(s1, T0 + 150);
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        rec(s1, intake(H2)); // invalidated
    }

    function test_record_unknownIssuer() public {
        vm.expectRevert(CoaRegistry.UnknownIssuer.selector);
        vm.prank(s1);
        reg.record(7, intake(H1));
    }

    // -------------------------------------------------------------- rule 1

    function test_rule1_kindNone() public {
        vm.expectRevert(CoaRegistry.InvalidKind.selector);
        rec(s1, input(CoaRegistry.Kind.None, H1, 0, 0, 0, 0));
    }

    function test_rule1_kindOutOfRangeRevertsAtDecoding() public {
        bytes memory data = abi.encodeCall(reg.record, (id, intake(H1)));
        // The kind is the first word of the struct, right after the issuer id.
        assembly {
            mstore(add(data, add(32, 36)), 6)
        }
        vm.prank(s1);
        (bool ok,) = address(reg).call(data);
        assertFalse(ok);
    }

    function test_rule1_zeroHash() public {
        vm.expectRevert(CoaRegistry.ZeroHash.selector);
        rec(s1, intake(bytes32(0)));
    }

    // -------------------------------------------------------------- rule 2

    function test_rule2_intakeAndStatement_noFileNoSupersedes() public {
        vm.expectRevert(CoaRegistry.InvalidShape.selector);
        rec(s1, input(CoaRegistry.Kind.Intake, H1, BATCH, FILE, 0, 1));
        vm.expectRevert(CoaRegistry.InvalidShape.selector);
        rec(s1, input(CoaRegistry.Kind.Intake, H1, BATCH, 0, H2, 1));
        vm.expectRevert(CoaRegistry.InvalidShape.selector);
        rec(s1, input(CoaRegistry.Kind.Statement, H1, 0, FILE, 0, 0));
        rec(s1, input(CoaRegistry.Kind.Statement, H1, BATCH, 0, 0, 7));
    }

    function test_rule2_coaNeedsFile() public {
        vm.expectRevert(CoaRegistry.InvalidShape.selector);
        rec(s1, coa(H1, 0, 0));
    }

    function test_rule2_evidenceRootAndSeal_everythingZero() public {
        CoaRegistry.Kind[2] memory kinds = [CoaRegistry.Kind.EvidenceRoot, CoaRegistry.Kind.Seal];
        for (uint256 k = 0; k < 2; k++) {
            vm.expectRevert(CoaRegistry.InvalidShape.selector);
            rec(s1, input(kinds[k], H1, BATCH, 0, 0, 0));
            vm.expectRevert(CoaRegistry.InvalidShape.selector);
            rec(s1, input(kinds[k], H1, 0, FILE, 0, 0));
            vm.expectRevert(CoaRegistry.InvalidShape.selector);
            rec(s1, input(kinds[k], H1, 0, 0, H2, 0));
            vm.expectRevert(CoaRegistry.InvalidShape.selector);
            rec(s1, input(kinds[k], H1, 0, 0, 0, 1));
        }
        rec(s1, input(CoaRegistry.Kind.EvidenceRoot, H1, 0, 0, 0, 0));
        rec(s1, input(CoaRegistry.Kind.Seal, H2, 0, 0, 0, 0));
    }

    // -------------------------------------------------------------- rule 3

    function test_rule3_differentFieldsUnderSameHash() public {
        rec(s1, coa(H1, FILE, 0));
        CoaRegistry.RecordInput memory i;
        i = coa(H1, FILE, 0);
        i.kind = CoaRegistry.Kind.Statement;
        i.fileHash = 0;
        vm.expectRevert(CoaRegistry.AlreadyRecorded.selector);
        rec(s1, i);
        i = coa(H1, FILE, 0);
        i.purpose = 2;
        vm.expectRevert(CoaRegistry.AlreadyRecorded.selector);
        rec(s1, i);
        i = coa(H1, FILE, 0);
        i.batchRef = 0;
        vm.expectRevert(CoaRegistry.AlreadyRecorded.selector);
        rec(s1, i);
        vm.expectRevert(CoaRegistry.AlreadyRecorded.selector);
        rec(s1, coa(H1, FILE2, 0));
        vm.expectRevert(CoaRegistry.AlreadyRecorded.selector);
        rec(s1, coa(H1, FILE, H3));
    }

    function test_rule3_identicalNotVoid_doesNothing() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        vm.recordLogs();
        rec(s1, coa(H1, FILE, 0));
        assertNoEvents();
        (CoaRegistry.Record memory r,,,) = reg.getRecord(id, H1);
        assertEq(r.recordedAt, T0);
        assertEq(reg.batchRecordCount(id, BATCH), 1);
    }

    function test_rule3_identicalVoid_reattests_keepingOriginalTime() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        invalidate(s1, T0);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Void));
        addSigner(s2);
        vm.warp(T0 + 20);
        vm.expectEmit(address(reg));
        emit CoaRegistry.Reattested(id, H1, s2);
        rec(s2, coa(H1, FILE, 0));
        (CoaRegistry.Record memory r,, CoaRegistry.Reattest memory re, CoaRegistry.Effective e) = reg.getRecord(id, H1);
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Active));
        assertEq(r.recordedAt, T0);
        assertEq(r.signer, s1);
        assertEq(re.signer, s2);
        assertEq(re.at, T0 + 20);
        assertEq(reg.batchRecordCount(id, BATCH), 1); // not indexed twice
    }

    function test_rule3_reattestRedoesTheSupersession() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        rec(s1, coa(H2, FILE2, H1));
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Superseded));
        vm.warp(T0 + 20);
        invalidate(s1, T0 + 10); // the supersession is void; H1 is Active again
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Active));
        assertEq(uint8(effective(H2)), uint8(CoaRegistry.Effective.Void));
        addSigner(s2);
        rec(s2, coa(H2, FILE2, H1));
        assertEq(uint8(effective(H2)), uint8(CoaRegistry.Effective.Active));
        (,, CoaRegistry.StatusChange memory c,) = _change(H1);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Superseded));
        assertEq(c.by, s2);
        assertEq(c.ref, H2);
    }

    function _change(bytes32 h)
        internal
        view
        returns (CoaRegistry.Record memory r, CoaRegistry.Reattest memory re, CoaRegistry.StatusChange memory c, CoaRegistry.Effective e)
    {
        (r, c, re, e) = reg.getRecord(id, h);
    }

    // -------------------------------------------------------------- rule 4

    function test_rule4_fileAlreadyRecorded() public {
        rec(s1, coa(H1, FILE, 0));
        vm.expectRevert(CoaRegistry.FileAlreadyRecorded.selector);
        rec(s1, coa(H2, FILE, 0));
    }

    function test_rule4_fileReusableBySuccessor() public {
        rec(s1, coa(H1, FILE, 0));
        rec(s1, coa(H2, FILE, H1));
        assertEq(reg.recordHashByFile(id, FILE), H2);
    }

    function test_rule4_fileReusableAfterRevocation() public {
        rec(s1, coa(H1, FILE, 0));
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
        rec(s1, coa(H2, FILE, 0));
        assertEq(reg.recordHashByFile(id, FILE), H2);
    }

    function test_rule4_fileReusableAfterVoid() public {
        addSigner(s2);
        rec(s2, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        invalidate(s2, T0);
        rec(s1, coa(H2, FILE, 0));
        assertEq(reg.recordHashByFile(id, FILE), H2);
    }

    // -------------------------------------------------------------- rule 5

    function test_rule5_invalidSupersedes() public {
        vm.expectRevert(CoaRegistry.InvalidSupersedes.selector);
        rec(s1, coa(H2, FILE2, H1)); // target missing
        rec(s1, intake(H1));
        vm.expectRevert(CoaRegistry.InvalidSupersedes.selector);
        rec(s1, coa(H2, FILE2, H1)); // target not a Coa
        vm.expectRevert(CoaRegistry.InvalidSupersedes.selector);
        rec(s1, coa(H2, FILE2, H2)); // itself
        rec(s1, coa(H3, FILE, 0));
        rec(s1, coa(H2, FILE2, H3));
        vm.expectRevert(CoaRegistry.InvalidSupersedes.selector);
        rec(s1, coa(keccak256("x"), keccak256("f"), H3)); // already superseded
    }

    function test_rule5_revokedTargetCannotBeSuperseded() public {
        rec(s1, coa(H1, FILE, 0));
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
        vm.expectRevert(CoaRegistry.InvalidSupersedes.selector);
        rec(s1, coa(H2, FILE2, H1));
    }

    function test_rule5_targetBecomesSuperseded() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 5);
        rec(s1, coa(H2, FILE2, H1));
        (CoaRegistry.Record memory r, CoaRegistry.StatusChange memory c,, CoaRegistry.Effective e) = reg.getRecord(id, H1);
        assertEq(uint8(r.status), uint8(CoaRegistry.Status.Superseded));
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Superseded));
        assertEq(c.ref, H2);
        assertEq(c.at, T0 + 5);
        assertEq(c.by, s1);
        assertEq(c.reasonCode, 0);
    }

    // -------------------------------------------------------------- rules 6, 7, 8

    // T7: a record's time is the block's, not the lab's.
    function test_rules6to8_storeIndexEmit() public {
        vm.expectEmit(address(reg));
        emit CoaRegistry.Recorded(id, H1, BATCH, CoaRegistry.Kind.Coa, 1, FILE, 0, s1);
        rec(s1, coa(H1, FILE, 0));
        (CoaRegistry.Record memory r,,, CoaRegistry.Effective e) = reg.getRecord(id, H1);
        assertEq(r.batchRef, BATCH);
        assertEq(r.fileHash, FILE);
        assertEq(r.supersedes, 0);
        assertEq(r.recordedAt, T0);
        assertEq(r.signer, s1);
        assertEq(uint8(r.kind), uint8(CoaRegistry.Kind.Coa));
        assertEq(uint8(r.status), uint8(CoaRegistry.Status.Active));
        assertEq(r.purpose, 1);
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Active));
        assertEq(reg.recordHashByFile(id, FILE), H1);
    }

    function test_rule7_batchIndexAndBatchIssuersOnce() public {
        rec(s1, intake(H1));
        rec(s1, coa(H2, FILE, 0));
        assertEq(reg.batchRecordCount(id, BATCH), 2);
        bytes32[] memory list = reg.batchRecords(id, BATCH, 0, 10);
        assertEq(list.length, 2);
        assertEq(list[0], H1);
        assertEq(list[1], H2);
        assertEq(reg.batchIssuerCount(BATCH), 1);
        assertEq(reg.batchIssuers(BATCH, 0, 10)[0], id);

        // A second issuer recording under the same reference appends itself once.
        vm.prank(stranger);
        uint64 id2 = reg.registerIssuer(META, "");
        vm.prank(stranger);
        reg.setSigner(id2, s2, 0, 0);
        vm.prank(s2);
        reg.record(id2, intake(H1));
        vm.prank(s2);
        reg.record(id2, intake(H3));
        assertEq(reg.batchIssuerCount(BATCH), 2);
        assertEq(reg.batchIssuers(BATCH, 1, 1)[0], id2);
        assertEq(reg.batchRecordCount(id, BATCH), 2); // the first issuer's list is untouched
    }

    function test_rule7_noBatchRef_noIndex() public {
        rec(s1, input(CoaRegistry.Kind.Coa, H1, 0, FILE, 0, 1));
        assertEq(reg.batchRecordCount(id, 0), 0);
        assertEq(reg.batchIssuerCount(0), 0);
    }

    function test_paging() public {
        rec(s1, intake(H1));
        rec(s1, intake(H2));
        rec(s1, intake(H3));
        assertEq(reg.batchRecords(id, BATCH, 1, 1)[0], H2);
        assertEq(reg.batchRecords(id, BATCH, 2, 10).length, 1);
        assertEq(reg.batchRecords(id, BATCH, 3, 10).length, 0);
        assertEq(reg.batchRecords(id, BATCH, 0, 0).length, 0);
        assertEq(reg.batchRecords(id, BATCH, type(uint256).max, type(uint256).max).length, 0);
    }

    // -------------------------------------------------------------- recordBatch

    function test_recordBatch_inOrder() public {
        CoaRegistry.RecordInput[] memory b = new CoaRegistry.RecordInput[](3);
        b[0] = intake(H1);
        b[1] = coa(H2, FILE, 0);
        b[2] = coa(H3, FILE2, H2); // supersedes one made earlier in the same batch
        vm.prank(s1);
        reg.recordBatch(id, b);
        assertEq(uint8(effective(H2)), uint8(CoaRegistry.Effective.Superseded));
        assertEq(reg.batchRecordCount(id, BATCH), 3);
    }

    function test_recordBatch_allOrNothing() public {
        CoaRegistry.RecordInput[] memory b = new CoaRegistry.RecordInput[](2);
        b[0] = intake(H1);
        b[1] = coa(H2, 0, 0); // invalid shape
        vm.expectRevert(CoaRegistry.InvalidShape.selector);
        vm.prank(s1);
        reg.recordBatch(id, b);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.None));
        assertEq(reg.batchRecordCount(id, BATCH), 0);
    }

    function test_recordBatch_requiresSigner() public {
        CoaRegistry.RecordInput[] memory b = new CoaRegistry.RecordInput[](1);
        b[0] = intake(H1);
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        vm.prank(stranger);
        reg.recordBatch(id, b);
    }

    // -------------------------------------------------------------- revoke

    function test_revoke_byAdminOrSigner() public {
        rec(s1, coa(H1, FILE, 0));
        rec(s1, intake(H2));
        vm.warp(T0 + 3);
        vm.expectEmit(address(reg));
        emit CoaRegistry.Revoked(id, H1, 2, REASON, admin);
        vm.prank(admin);
        reg.revoke(id, H1, 2, REASON);
        (, CoaRegistry.StatusChange memory c,, CoaRegistry.Effective e) = reg.getRecord(id, H1);
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Revoked));
        assertEq(c.ref, REASON);
        assertEq(c.at, T0 + 3);
        assertEq(c.by, admin);
        assertEq(c.reasonCode, 2);

        vm.prank(s1);
        reg.revoke(id, H2, 255, 0);
        assertEq(uint8(effective(H2)), uint8(CoaRegistry.Effective.Revoked));
    }

    function test_revoke_others() public {
        rec(s1, coa(H1, FILE, 0));
        vm.expectRevert(CoaRegistry.NotAuthorizedSigner.selector);
        vm.prank(stranger);
        reg.revoke(id, H1, 1, REASON);
        vm.expectRevert(CoaRegistry.UnknownIssuer.selector);
        vm.prank(admin);
        reg.revoke(9, H1, 1, REASON);
    }

    function test_revoke_zeroReason() public {
        rec(s1, coa(H1, FILE, 0));
        vm.expectRevert(CoaRegistry.ZeroReason.selector);
        vm.prank(admin);
        reg.revoke(id, H1, 0, REASON);
    }

    function test_revoke_notRevocable() public {
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON); // missing

        rec(s1, input(CoaRegistry.Kind.EvidenceRoot, H1, 0, 0, 0, 0));
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);

        rec(s1, input(CoaRegistry.Kind.Seal, H2, 0, 0, 0, 0));
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H2, 1, REASON);

        rec(s1, coa(H3, FILE, 0));
        rec(s1, coa(keccak256("succ"), FILE2, H3));
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H3, 1, REASON); // superseded
    }

    function test_revoke_voidRecordNotRevocable() public {
        addSigner(s2);
        rec(s2, coa(H1, FILE, 0));
        vm.warp(T0 + 5);
        invalidate(s2, T0);
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
    }

    function test_revoke_repeatSameCodeAndHashDoesNothing_differentReverts() public {
        rec(s1, coa(H1, FILE, 0));
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
        vm.recordLogs();
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
        assertNoEvents();
        vm.expectRevert(CoaRegistry.NotRevocable.selector);
        vm.prank(admin);
        reg.revoke(id, H1, 2, REASON);
    }

    function test_revoke_voidRevocationCanBeRedone() public {
        addSigner(s2);
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 5);
        vm.prank(s2);
        reg.revoke(id, H1, 1, REASON);
        vm.warp(T0 + 6);
        invalidate(s2, T0 + 5);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Active)); // rule 4 of 7.3
        vm.prank(admin);
        reg.revoke(id, H1, 1, REASON);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Revoked));
    }

    // -------------------------------------------------------------- 7.3 effective status

    function test_effective_endingAKeyNormallyVoidsNothing() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        vm.prank(admin);
        reg.setSigner(id, s1, 0, uint40(T0 + 5));
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Active));
    }

    // T9: invalidating a key voids its records only from the chosen time.
    // T23: a voided record stays in the indexes, marked void.
    function test_effective_invalidationVoidsOnlyFromItsTime() public {
        rec(s1, coa(H1, FILE, 0));
        vm.warp(T0 + 10);
        rec(s1, coa(H2, FILE2, 0));
        vm.warp(T0 + 20);
        invalidate(s1, T0 + 10);
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.Active));
        assertEq(uint8(effective(H2)), uint8(CoaRegistry.Effective.Void));
        // A void record stays listed (nothing is ever removed).
        assertEq(reg.batchRecordCount(id, BATCH), 2);
        assertEq(reg.recordHashByFile(id, FILE2), H2);
    }

    function test_effective_unknownIsNone() public view {
        assertEq(uint8(effective(H1)), uint8(CoaRegistry.Effective.None));
    }

    // -------------------------------------------------------------- misc

    function test_version() public view {
        assertEq(reg.VERSION(), 1);
    }

    function test_I9_nothingIsPayable() public {
        vm.deal(s1, 1 ether);
        vm.prank(s1);
        (bool ok,) = address(reg).call{value: 1}(abi.encodeCall(reg.record, (id, intake(H1))));
        assertFalse(ok);
        vm.prank(s1);
        (ok,) = address(reg).call{value: 1}("");
        assertFalse(ok);
        assertEq(address(reg).balance, 0);
    }
}
