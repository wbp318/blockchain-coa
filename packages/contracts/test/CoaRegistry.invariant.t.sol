// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.38;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {CoaRegistry} from "../contracts/CoaRegistry.sol";

/// Random sequences of every state-changing call, over two issuers and small pools of signers,
/// hashes, batches, and files so that collisions happen. Ghost state records what the
/// invariants in spec 7.5 need. Every call is attempted from a random actor, so unauthorized
/// calls are exercised too; reverts are expected and swallowed.
contract Handler is Test {
    CoaRegistry public reg;
    uint64[2] public ids;
    address[7] public actors;
    bytes32[8] public hashes;
    bytes32[4] public batches; // [0] is zero
    bytes32[3] public files;

    struct Snap {
        bool created;
        CoaRegistry.Kind kind;
        uint8 purpose;
        bytes32 batchRef;
        bytes32 fileHash;
        bytes32 supersedes;
        uint40 recordedAt;
        address signer;
    }

    mapping(uint64 => mapping(bytes32 => Snap)) public snaps;
    mapping(uint64 => mapping(bytes32 => bool)) public everNotActive;
    uint256 public i2Violations;
    uint256 public i7Violations;
    uint256 public i8Violations;
    uint256 public calls;
    uint256 public recordAttempts;
    uint256 public recordSuccesses;

    constructor(CoaRegistry reg_) {
        reg = reg_;
        actors = [
            makeAddr("admin0"),
            makeAddr("admin1"),
            makeAddr("stranger"),
            makeAddr("s0"),
            makeAddr("s1"),
            makeAddr("s2"),
            makeAddr("s3")
        ];
        for (uint256 i = 0; i < 2; i++) {
            vm.prank(actors[i]);
            ids[i] = reg.registerIssuer(keccak256(abi.encode("meta", i)), "");
            for (uint256 k = 3; k < 7; k++) {
                vm.prank(actors[i]);
                reg.setSigner(ids[i], actors[k], 0, 0);
            }
        }
        for (uint256 i = 0; i < 8; i++) hashes[i] = keccak256(abi.encode("h", i));
        for (uint256 i = 1; i < 4; i++) batches[i] = keccak256(abi.encode("b", i));
        for (uint256 i = 0; i < 3; i++) files[i] = keccak256(abi.encode("f", i));
    }

    // ---------------------------------------------------------------- views for invariants

    function hashCount() external pure returns (uint256) {
        return 8;
    }

    function issuerAt(uint256 k) external view returns (uint64) {
        return ids[k];
    }

    function hashAt(uint256 k) external view returns (bytes32) {
        return hashes[k];
    }

    function batchAt(uint256 k) external view returns (bytes32) {
        return batches[k];
    }

    function fileAt(uint256 k) external view returns (bytes32) {
        return files[k];
    }

    function actorAt(uint256 k) external view returns (address) {
        return actors[k];
    }

    // ---------------------------------------------------------------- helpers

    function _issuer(uint256 seed) private view returns (uint64) {
        return ids[seed % 2];
    }

    function _other(uint64 issuerId) private view returns (uint64) {
        return issuerId == ids[0] ? ids[1] : ids[0];
    }

    function _actor(uint256 seed) private view returns (address) {
        return actors[seed % actors.length];
    }

    /// The issuer's current admin three times in four; otherwise any actor, so that
    /// unauthorized calls are still tried.
    function _mostlyAdmin(uint64 issuerId, uint256 seed) private view returns (address) {
        return seed % 4 == 0 ? _actor(seed >> 2) : reg.getIssuer(issuerId).admin;
    }

    function _canWrite(uint64 issuerId, address who) private view returns (bool) {
        CoaRegistry.Signer memory s = reg.getSigner(issuerId, who);
        return s.validFrom != 0 && s.validFrom <= block.timestamp
            && (s.validUntil == 0 || block.timestamp < s.validUntil) && s.invalidFrom == 0;
    }

    /// Everything observable about one issuer, except batchIssuers lists (which I8 allows
    /// another issuer to append to).
    function digest(uint64 issuerId) public view returns (bytes32 d) {
        CoaRegistry.Issuer memory i = reg.getIssuer(issuerId);
        d = keccak256(abi.encode(i.admin, i.pendingAdmin, i.registeredAt, i.metadataHash, i.metadataURI));
        for (uint256 k = 0; k < actors.length; k++) {
            d = keccak256(abi.encode(d, reg.getSigner(issuerId, actors[k])));
        }
        for (uint256 k = 0; k < hashes.length; k++) {
            (CoaRegistry.Record memory r, CoaRegistry.StatusChange memory c, CoaRegistry.Reattest memory re,) =
                reg.getRecord(issuerId, hashes[k]);
            d = keccak256(abi.encode(d, r, c, re));
        }
        for (uint256 k = 0; k < files.length; k++) {
            d = keccak256(abi.encode(d, reg.recordHashByFile(issuerId, files[k])));
        }
        for (uint256 k = 0; k < batches.length; k++) {
            d = keccak256(abi.encode(d, reg.batchRecords(issuerId, batches[k], 0, 100)));
        }
    }

    /// Wraps every action: I8 (the other issuer is untouched) and the ghost observations.
    modifier observed(uint64 issuerId) {
        uint64 other = _other(issuerId);
        bytes32 before = digest(other);
        _;
        if (digest(other) != before) i8Violations++;
        _observe();
        calls++;
    }

    function _observe() private {
        for (uint256 a = 0; a < 2; a++) {
            for (uint256 k = 0; k < hashes.length; k++) {
                (CoaRegistry.Record memory r,,,) = reg.getRecord(ids[a], hashes[k]);
                if (r.kind != CoaRegistry.Kind.None && r.status != CoaRegistry.Status.Active) {
                    everNotActive[ids[a]][hashes[k]] = true;
                }
            }
        }
    }

    function _input(uint256 kindSeed, uint256 hSeed, uint256 bSeed, uint256 fSeed, uint256 supSeed, uint256 pSeed)
        private
        view
        returns (CoaRegistry.RecordInput memory i)
    {
        // Seed 0 is common in fuzzing: map it to a real kind, and use "malformed" rarely.
        bool malformed = pSeed % 8 == 7;
        CoaRegistry.Kind kind = malformed ? CoaRegistry.Kind(kindSeed % 6) : CoaRegistry.Kind(1 + kindSeed % 5);
        i.kind = kind;
        i.recordHash = hashes[hSeed % 8];
        if (malformed) {
            // Malformed on purpose: any combination of fields.
            i.batchRef = batches[bSeed % 4];
            i.fileHash = fSeed % 4 == 3 ? bytes32(0) : files[fSeed % 3];
            i.supersedes = supSeed % 3 == 0 ? hashes[supSeed % 8] : bytes32(0);
            i.purpose = uint8(pSeed >> 8);
            return i;
        }
        if (kind == CoaRegistry.Kind.Intake || kind == CoaRegistry.Kind.Statement) {
            i.batchRef = batches[bSeed % 4];
            i.purpose = uint8(1 + (pSeed >> 8) % 5);
        } else if (kind == CoaRegistry.Kind.Coa) {
            i.batchRef = batches[bSeed % 4];
            i.fileHash = files[fSeed % 3];
            i.supersedes = supSeed % 3 == 0 ? hashes[supSeed % 8] : bytes32(0);
            i.purpose = uint8(1 + (pSeed >> 8) % 5);
        }
    }

    /// Before a record call: what the call will do to `h` if it succeeds.
    function _wasVoidOrMissing(uint64 issuerId, bytes32 h) private view returns (bool missing, bool isVoid) {
        CoaRegistry.Effective e;
        CoaRegistry.Record memory r;
        (r,,, e) = reg.getRecord(issuerId, h);
        missing = r.kind == CoaRegistry.Kind.None;
        isVoid = e == CoaRegistry.Effective.Void;
    }

    function _afterRecord(uint64 issuerId, CoaRegistry.RecordInput memory i, bool missing, bool isVoid, bool couldWrite)
        private
    {
        if (!couldWrite) i2Violations++;
        if (missing) {
            (CoaRegistry.Record memory r,,,) = reg.getRecord(issuerId, i.recordHash);
            snaps[issuerId][i.recordHash] =
                Snap(true, r.kind, r.purpose, r.batchRef, r.fileHash, r.supersedes, r.recordedAt, r.signer);
        }
        isVoid; // a re-attestation, already covered by the couldWrite check
    }

    // ---------------------------------------------------------------- actions

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 3 days));
    }

    function setMetadata(uint256 iSeed, uint256 callerSeed, bytes32 meta) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        address caller = _mostlyAdmin(issuerId, callerSeed);
        bool wasAdmin = reg.getIssuer(issuerId).admin == caller;
        vm.prank(caller);
        try reg.setIssuerMetadata(issuerId, meta, "u") {
            if (!wasAdmin) i7Violations++;
        } catch {}
    }

    function transferAdmin(uint256 iSeed, uint256 callerSeed, uint256 newSeed) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        address caller = _actor(callerSeed);
        bool wasAdmin = reg.getIssuer(issuerId).admin == caller;
        vm.prank(caller);
        try reg.transferIssuerAdmin(issuerId, newSeed % 5 == 0 ? address(0) : _actor(newSeed)) {
            if (!wasAdmin) i7Violations++;
        } catch {}
    }

    function acceptAdmin(uint256 iSeed, uint256 callerSeed) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        address caller = _actor(callerSeed);
        bool wasPending = reg.getIssuer(issuerId).pendingAdmin == caller && caller != address(0);
        vm.prank(caller);
        try reg.acceptIssuerAdmin(issuerId) {
            if (!wasPending) i7Violations++;
        } catch {}
    }

    function setSigner(uint256 iSeed, uint256 callerSeed, uint256 sSeed, uint256 fromOff, uint256 untilOff)
        external
        observed(_issuer(iSeed))
    {
        uint64 issuerId = _issuer(iSeed);
        address caller = _mostlyAdmin(issuerId, callerSeed);
        bool wasAdmin = reg.getIssuer(issuerId).admin == caller;
        uint40 from = fromOff % 3 == 0 ? 0 : uint40(block.timestamp + bound(fromOff, 0, 2 days) - 1 days);
        uint40 until = untilOff % 3 == 0 ? 0 : uint40(block.timestamp + bound(untilOff, 0, 4 days) - 1 days);
        vm.prank(caller);
        try reg.setSigner(issuerId, actors[3 + sSeed % 4], from, until) {
            if (!wasAdmin) i7Violations++;
        } catch {}
    }

    function invalidateSigner(uint256 iSeed, uint256 callerSeed, uint256 sSeed, uint256 back)
        external
        observed(_issuer(iSeed))
    {
        uint64 issuerId = _issuer(iSeed);
        address caller = _mostlyAdmin(issuerId, callerSeed);
        bool wasAdmin = reg.getIssuer(issuerId).admin == caller;
        address signer = actors[3 + sSeed % 4];
        uint40 validFrom = reg.getSigner(issuerId, signer).validFrom;
        // Usually a time inside [validFrom, now]; sometimes any time in the last two days.
        uint40 at = back % 5 != 0 && validFrom != 0 && validFrom <= block.timestamp
            ? uint40(bound(back, validFrom, block.timestamp))
            : uint40(block.timestamp - bound(back, 0, 2 days));
        vm.prank(caller);
        try reg.invalidateSigner(issuerId, signer, at) {
            if (!wasAdmin) i7Violations++;
        } catch {}
    }

    function record(
        uint256 iSeed,
        uint256 callerSeed,
        uint256 kindSeed,
        uint256 hSeed,
        uint256 bSeed,
        uint256 fSeed,
        uint256 supSeed,
        uint256 pSeed
    ) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        address caller = _actor(callerSeed);
        CoaRegistry.RecordInput memory i = _input(kindSeed, hSeed, bSeed, fSeed, supSeed, pSeed);
        (bool missing, bool isVoid) = _wasVoidOrMissing(issuerId, i.recordHash);
        bool couldWrite = _canWrite(issuerId, caller);
        recordAttempts++;
        vm.prank(caller);
        try reg.record(issuerId, i) {
            recordSuccesses++;
            _afterRecord(issuerId, i, missing, isVoid, couldWrite);
        } catch {}
    }

    /// Record as one of the issuer's pool signers, so that records get made.
    function recordAsSigner(uint256 iSeed, uint256 sSeed, uint256 kindSeed, uint256 hSeed, uint256 bSeed, uint256 fSeed, uint256 supSeed)
        external
        observed(_issuer(iSeed))
    {
        uint64 issuerId = _issuer(iSeed);
        address caller = actors[3 + sSeed % 4];
        CoaRegistry.RecordInput memory i = _input(kindSeed, hSeed, bSeed, fSeed, supSeed, (supSeed >> 3) * 8);
        (bool missing, bool isVoid) = _wasVoidOrMissing(issuerId, i.recordHash);
        bool couldWrite = _canWrite(issuerId, caller);
        recordAttempts++;
        vm.prank(caller);
        try reg.record(issuerId, i) {
            recordSuccesses++;
            _afterRecord(issuerId, i, missing, isVoid, couldWrite);
        } catch {}
    }

    function recordBatch(uint256 iSeed, uint256 callerSeed, uint256 a, uint256 b) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        address caller = _actor(callerSeed);
        CoaRegistry.RecordInput[] memory batch = new CoaRegistry.RecordInput[](2);
        batch[0] = _input(a, a >> 8, a >> 16, a >> 24, a >> 32, a >> 40);
        batch[1] = _input(b, b >> 8, b >> 16, b >> 24, b >> 32, b >> 40);
        (bool m0, bool v0) = _wasVoidOrMissing(issuerId, batch[0].recordHash);
        (bool m1, bool v1) = _wasVoidOrMissing(issuerId, batch[1].recordHash);
        bool couldWrite = _canWrite(issuerId, caller);
        vm.prank(caller);
        try reg.recordBatch(issuerId, batch) {
            _afterRecord(issuerId, batch[0], m0, v0, couldWrite);
            if (batch[1].recordHash != batch[0].recordHash) _afterRecord(issuerId, batch[1], m1, v1, couldWrite);
        } catch {}
    }

    /// The admin invalidates the signer of an existing record from that record's own time,
    /// which voids it and everything the signer did after.
    function compromise(uint256 iSeed, uint256 hSeed) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        (CoaRegistry.Record memory r,,,) = reg.getRecord(issuerId, hashes[hSeed % 8]);
        if (r.kind == CoaRegistry.Kind.None) return;
        address admin = reg.getIssuer(issuerId).admin;
        vm.prank(admin);
        try reg.invalidateSigner(issuerId, r.signer, r.recordedAt) {} catch {}
    }

    /// A pool signer records an existing record again with identical fields: a re-attestation
    /// if the record is void, nothing otherwise.
    function reattest(uint256 iSeed, uint256 hSeed, uint256 sSeed) external observed(_issuer(iSeed)) {
        uint64 issuerId = _issuer(iSeed);
        bytes32 h = hashes[hSeed % 8];
        (CoaRegistry.Record memory r,,,) = reg.getRecord(issuerId, h);
        if (r.kind == CoaRegistry.Kind.None) return;
        address caller = actors[3 + sSeed % 4];
        CoaRegistry.RecordInput memory i =
            CoaRegistry.RecordInput(r.kind, r.purpose, h, r.batchRef, r.fileHash, r.supersedes);
        bool couldWrite = _canWrite(issuerId, caller);
        vm.prank(caller);
        try reg.record(issuerId, i) {
            if (!couldWrite) i2Violations++;
        } catch {}
    }

    /// A pool signer supersedes an existing COA with a new one.
    function supersede(uint256 iSeed, uint256 hSeed, uint256 newSeed, uint256 fSeed, uint256 sSeed)
        external
        observed(_issuer(iSeed))
    {
        uint64 issuerId = _issuer(iSeed);
        bytes32 target = hashes[hSeed % 8];
        (CoaRegistry.Record memory t,,,) = reg.getRecord(issuerId, target);
        if (t.kind != CoaRegistry.Kind.Coa) return;
        address caller = actors[3 + sSeed % 4];
        CoaRegistry.RecordInput memory i = CoaRegistry.RecordInput(
            CoaRegistry.Kind.Coa, t.purpose, hashes[newSeed % 8], t.batchRef, files[fSeed % 3], target
        );
        (bool missing, bool isVoid) = _wasVoidOrMissing(issuerId, i.recordHash);
        bool couldWrite = _canWrite(issuerId, caller);
        recordAttempts++;
        vm.prank(caller);
        try reg.record(issuerId, i) {
            recordSuccesses++;
            _afterRecord(issuerId, i, missing, isVoid, couldWrite);
        } catch {}
    }

    function revoke(uint256 iSeed, uint256 callerSeed, uint256 hSeed, uint8 code, uint256 rSeed)
        external
        observed(_issuer(iSeed))
    {
        uint64 issuerId = _issuer(iSeed);
        address caller = _mostlyAdmin(issuerId, callerSeed);
        bool allowed = reg.getIssuer(issuerId).admin == caller || _canWrite(issuerId, caller);
        vm.prank(caller);
        try reg.revoke(issuerId, hashes[hSeed % 8], code % 8 == 0 ? 0 : code, bytes32(rSeed % 3)) {
            if (!allowed) i7Violations++;
        } catch {}
    }
}

/// Invariants I1 to I9 of spec 7.5. I10 is checked from TypeScript, against core's replay.
contract CoaRegistryInvariantTest is StdInvariant, Test {
    CoaRegistry reg;
    Handler handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        reg = new CoaRegistry();
        handler = new Handler(reg);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](20);
        selectors[0] = Handler.warp.selector;
        selectors[1] = Handler.setMetadata.selector;
        selectors[2] = Handler.transferAdmin.selector;
        selectors[3] = Handler.acceptAdmin.selector;
        selectors[4] = Handler.setSigner.selector;
        selectors[5] = Handler.invalidateSigner.selector;
        selectors[6] = Handler.record.selector;
        selectors[7] = Handler.recordBatch.selector;
        selectors[8] = Handler.revoke.selector;
        selectors[9] = Handler.recordAsSigner.selector;
        selectors[10] = Handler.recordAsSigner.selector;
        selectors[11] = Handler.compromise.selector;
        selectors[12] = Handler.reattest.selector;
        selectors[13] = Handler.supersede.selector;
        // Weight toward the actions that build deep state.
        selectors[14] = Handler.recordAsSigner.selector;
        selectors[15] = Handler.recordAsSigner.selector;
        selectors[16] = Handler.compromise.selector;
        selectors[17] = Handler.reattest.selector;
        selectors[18] = Handler.supersede.selector;
        selectors[19] = Handler.revoke.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function _issuers() private view returns (uint64[2] memory out) {
        out[0] = handler.issuerAt(0);
        out[1] = handler.issuerAt(1);
    }

    /// I1: once written, a record's kind, purpose, batchRef, fileHash, supersedes, recordedAt,
    /// and signer never change, and no record is ever removed.
    // T5: an issued record's fields never change and it is never removed.
    function invariant_I1_recordsImmutable() public view {
        uint64[2] memory ids = _issuers();
        for (uint256 a = 0; a < 2; a++) {
            for (uint256 k = 0; k < 8; k++) {
                bytes32 h = handler.hashAt(k);
                (bool created, CoaRegistry.Kind kind, uint8 purpose, bytes32 b, bytes32 f, bytes32 s, uint40 t, address w) =
                    handler.snaps(ids[a], h);
                if (!created) continue;
                (CoaRegistry.Record memory r,,,) = reg.getRecord(ids[a], h);
                assertEq(uint8(r.kind), uint8(kind), "kind");
                assertEq(r.purpose, purpose, "purpose");
                assertEq(r.batchRef, b, "batchRef");
                assertEq(r.fileHash, f, "fileHash");
                assertEq(r.supersedes, s, "supersedes");
                assertEq(r.recordedAt, t, "recordedAt");
                assertEq(r.signer, w, "signer");
            }
        }
    }

    /// I2: every record and every re-attestation was made by an address that could write.
    function invariant_I2_onlyWritersRecord() public view {
        assertEq(handler.i2Violations(), 0);
    }

    /// I3: a status change that is not void is never undone. Stored status never returns to
    /// Active, and the effective status is Active only when the status change is void.
    function invariant_I3_statusChangesStick() public view {
        uint64[2] memory ids = _issuers();
        for (uint256 a = 0; a < 2; a++) {
            for (uint256 k = 0; k < 8; k++) {
                bytes32 h = handler.hashAt(k);
                (CoaRegistry.Record memory r, CoaRegistry.StatusChange memory c,, CoaRegistry.Effective e) =
                    reg.getRecord(ids[a], h);
                if (handler.everNotActive(ids[a], h)) {
                    assertTrue(r.status != CoaRegistry.Status.Active, "stored status returned to Active");
                }
                if (r.status != CoaRegistry.Status.Active && e == CoaRegistry.Effective.Active) {
                    uint40 inv = reg.getSigner(ids[a], c.by).invalidFrom;
                    assertTrue(inv != 0 && c.at >= inv, "undone without the actor being invalidated");
                }
            }
        }
    }

    /// I4: every record with a nonzero batchRef, void or not, is in its batchIndex exactly once.
    /// I5: an issuer is in batchIssuers[b] exactly once if its batchIndex list for b is non-empty.
    function invariant_I4_I5_batchIndexes() public view {
        uint64[2] memory ids = _issuers();
        for (uint256 bi = 1; bi < 4; bi++) {
            bytes32 b = handler.batchAt(bi);
            uint64[] memory issuers = reg.batchIssuers(b, 0, 100);
            for (uint256 a = 0; a < 2; a++) {
                bytes32[] memory list = reg.batchRecords(ids[a], b, 0, 100);
                uint256 expected;
                for (uint256 k = 0; k < 8; k++) {
                    bytes32 h = handler.hashAt(k);
                    (CoaRegistry.Record memory r,,,) = reg.getRecord(ids[a], h);
                    uint256 seen;
                    for (uint256 n = 0; n < list.length; n++) {
                        if (list[n] == h) seen++;
                    }
                    if (r.batchRef == b && r.kind != CoaRegistry.Kind.None) {
                        assertEq(seen, 1, "I4: record not listed exactly once");
                        expected++;
                    } else {
                        assertEq(seen, 0, "I4: listed under the wrong batch");
                    }
                }
                assertEq(list.length, expected, "I4: list length");
                uint256 times;
                for (uint256 n = 0; n < issuers.length; n++) {
                    if (issuers[n] == ids[a]) times++;
                }
                assertEq(times, list.length > 0 ? 1 : 0, "I5");
            }
        }
    }

    /// I6: fileIndex, when set, points at a record of the issuer whose fileHash is the key.
    function invariant_I6_fileIndex() public view {
        uint64[2] memory ids = _issuers();
        for (uint256 a = 0; a < 2; a++) {
            for (uint256 fi = 0; fi < 3; fi++) {
                bytes32 f = handler.fileAt(fi);
                bytes32 h = reg.recordHashByFile(ids[a], f);
                if (h == 0) continue;
                (CoaRegistry.Record memory r,,,) = reg.getRecord(ids[a], h);
                assertEq(r.fileHash, f, "I6");
                assertEq(uint8(r.kind), uint8(CoaRegistry.Kind.Coa), "I6 kind");
            }
        }
    }

    /// I7: only an issuer's admin changes its admin, metadata, or signers.
    function invariant_I7_onlyAdmin() public view {
        assertEq(handler.i7Violations(), 0);
    }

    /// I8: nothing an issuer does alters another issuer's state, other than batchIssuers.
    // T19: one issuer can never alter another's records.
    function invariant_I8_isolation() public view {
        assertEq(handler.i8Violations(), 0);
    }

    /// I9: no function is payable and none sends value.
    function invariant_I9_noValue() public view {
        assertEq(address(reg).balance, 0);
    }
}

/// The handler's own actions, in a fixed sequence, so its logic is known to reach deep states.
contract HandlerSanityTest is Test {
    function test_handlerReachesVoidReattestSupersedeRevoke() public {
        vm.warp(1_800_000_000);
        CoaRegistry reg = new CoaRegistry();
        Handler h = new Handler(reg);
        uint64 id0 = h.issuerAt(0);
        // A COA (kind seed 1 -> Coa) as signer s0, hash 0, batch 1, file 0, no supersedes.
        h.recordAsSigner(0, 0, 1, 0, 1, 0, 1);
        (CoaRegistry.Record memory r,,,) = reg.getRecord(id0, h.hashAt(0));
        assertEq(uint8(r.kind), uint8(CoaRegistry.Kind.Coa), "created");
        h.warp(100);
        h.supersede(0, 0, 1, 1, 1); // successor hash 1, file 1, as s1
        (,,, CoaRegistry.Effective e0) = reg.getRecord(id0, h.hashAt(0));
        assertEq(uint8(e0), uint8(CoaRegistry.Effective.Superseded), "superseded");
        h.warp(100);
        h.compromise(0, 1); // invalidate s1 from the successor's time
        (,,, CoaRegistry.Effective e1) = reg.getRecord(id0, h.hashAt(1));
        assertEq(uint8(e1), uint8(CoaRegistry.Effective.Void), "void");
        (,,, e0) = reg.getRecord(id0, h.hashAt(0));
        assertEq(uint8(e0), uint8(CoaRegistry.Effective.Active), "supersession void");
        h.reattest(0, 1, 2); // as s2
        (,, CoaRegistry.Reattest memory re, CoaRegistry.Effective e1b) = reg.getRecord(id0, h.hashAt(1));
        assertEq(uint8(e1b), uint8(CoaRegistry.Effective.Active), "re-attested");
        assertTrue(re.signer != address(0));
        h.revoke(0, 1, 1, 2, 1); // admin (seed 1 % 4 != 0) revokes hash 1
        (,,, e1b) = reg.getRecord(id0, h.hashAt(1));
        assertEq(uint8(e1b), uint8(CoaRegistry.Effective.Revoked), "revoked");
        assertEq(h.i2Violations() + h.i7Violations() + h.i8Violations(), 0);
    }
}
