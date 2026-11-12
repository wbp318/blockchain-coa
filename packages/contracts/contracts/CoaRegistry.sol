// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.38;

/// @title CoaRegistry
/// @notice Records hashes of certificates of analysis, intakes, evidence roots, seals, and
/// statements for testing labs ("issuers"), with signer rotation, void windows,
/// re-attestation, supersession, revocation, and per-batch indexes.
/// @dev Implements spec sections 7.2 to 7.4. Immutable: no owner, no proxy, no fees, no
/// value transfers, no external calls. Every event's first indexed parameter is the issuer
/// id; an event is emitted exactly when state changes and carries the stored values, so an
/// issuer's whole state can be rebuilt from its events and block timestamps (invariant I10).
contract CoaRegistry {
    // ------------------------------------------------------------------ types

    enum Kind {
        None,
        Intake,
        Coa,
        EvidenceRoot,
        Statement,
        Seal
    }

    enum Status {
        None,
        Active,
        Superseded,
        Revoked
    }

    /// @dev Computed by views, never stored (7.3).
    enum Effective {
        None,
        Active,
        Superseded,
        Revoked,
        Void
    }

    struct Issuer {
        address admin;
        address pendingAdmin;
        uint40 registeredAt;
        bytes32 metadataHash;
        string metadataURI;
    }

    struct Signer {
        uint40 validFrom; // 0 = never authorized
        uint40 validUntil; // 0 = no end
        uint40 invalidFrom; // 0 = not invalidated
    }

    struct Record {
        bytes32 batchRef; // 0 = none
        bytes32 fileHash; // Coa only, otherwise 0
        bytes32 supersedes; // Coa only, otherwise 0
        uint40 recordedAt; // block timestamp when first recorded; never changes
        address signer; // who first recorded it; never changes
        Kind kind;
        Status status;
        uint8 purpose;
    }

    struct StatusChange {
        bytes32 ref; // successor recordHash (Superseded) or reasonHash (Revoked)
        uint40 at;
        address by;
        uint8 reasonCode;
    }

    struct Reattest {
        address signer; // zero = never re-attested
        uint40 at;
    }

    struct RecordInput {
        Kind kind;
        uint8 purpose;
        bytes32 recordHash;
        bytes32 batchRef;
        bytes32 fileHash;
        bytes32 supersedes;
    }

    // ------------------------------------------------------------------ storage

    uint64 private _issuerCount;
    mapping(uint64 => Issuer) private _issuers;
    mapping(uint64 => mapping(address => Signer)) private _signers;
    mapping(uint64 => mapping(bytes32 => Record)) private _records;
    mapping(uint64 => mapping(bytes32 => StatusChange)) private _statusChanges;
    mapping(uint64 => mapping(bytes32 => Reattest)) private _reattests;
    mapping(uint64 => mapping(bytes32 => bytes32)) private _fileIndex;
    mapping(uint64 => mapping(bytes32 => bytes32[])) private _batchIndex;
    mapping(bytes32 => uint64[]) private _batchIssuers;

    // ------------------------------------------------------------------ events

    event IssuerRegistered(uint64 indexed issuerId, address indexed admin, bytes32 metadataHash, string metadataURI);
    event IssuerMetadataUpdated(uint64 indexed issuerId, bytes32 metadataHash, string metadataURI);
    event IssuerAdminTransferStarted(uint64 indexed issuerId, address indexed newAdmin);
    event IssuerAdminTransferred(uint64 indexed issuerId, address indexed previousAdmin, address indexed newAdmin);
    event SignerSet(uint64 indexed issuerId, address indexed signer, uint40 validFrom, uint40 validUntil);
    event SignerInvalidated(uint64 indexed issuerId, address indexed signer, uint40 invalidFrom);
    event Recorded(
        uint64 indexed issuerId,
        bytes32 indexed recordHash,
        bytes32 indexed batchRef,
        Kind kind,
        uint8 purpose,
        bytes32 fileHash,
        bytes32 supersedes,
        address signer
    );
    event Reattested(uint64 indexed issuerId, bytes32 indexed recordHash, address signer);
    event Revoked(uint64 indexed issuerId, bytes32 indexed recordHash, uint8 reasonCode, bytes32 reasonHash, address by);

    // ------------------------------------------------------------------ errors

    error NotAdmin();
    error NotPendingAdmin();
    error NotAuthorizedSigner();
    error UnknownIssuer();
    error UnknownSigner();
    error SignerIsInvalidated();
    error InvalidWindow();
    error InvalidKind();
    error InvalidShape();
    error ZeroHash();
    error AlreadyRecorded();
    error FileAlreadyRecorded();
    error InvalidSupersedes();
    error NotRevocable();
    error ZeroReason();

    // ------------------------------------------------------------------ issuers

    modifier onlyAdmin(uint64 issuerId) {
        _requireIssuer(issuerId);
        if (msg.sender != _issuers[issuerId].admin) revert NotAdmin();
        _;
    }

    /// @notice Register a new issuer; the caller becomes its admin. Ids are assigned from 1.
    function registerIssuer(bytes32 metadataHash, string calldata metadataURI) external returns (uint64 issuerId) {
        issuerId = ++_issuerCount;
        Issuer storage i = _issuers[issuerId];
        i.admin = msg.sender;
        i.registeredAt = uint40(block.timestamp);
        i.metadataHash = metadataHash;
        i.metadataURI = metadataURI;
        emit IssuerRegistered(issuerId, msg.sender, metadataHash, metadataURI);
    }

    function setIssuerMetadata(uint64 issuerId, bytes32 metadataHash, string calldata metadataURI)
        external
        onlyAdmin(issuerId)
    {
        Issuer storage i = _issuers[issuerId];
        if (i.metadataHash == metadataHash && keccak256(bytes(i.metadataURI)) == keccak256(bytes(metadataURI))) {
            return;
        }
        i.metadataHash = metadataHash;
        i.metadataURI = metadataURI;
        emit IssuerMetadataUpdated(issuerId, metadataHash, metadataURI);
    }

    /// @notice Start a two-step admin transfer. The zero address cancels a pending transfer.
    function transferIssuerAdmin(uint64 issuerId, address newAdmin) external onlyAdmin(issuerId) {
        Issuer storage i = _issuers[issuerId];
        if (i.pendingAdmin == newAdmin) return;
        i.pendingAdmin = newAdmin;
        emit IssuerAdminTransferStarted(issuerId, newAdmin);
    }

    function acceptIssuerAdmin(uint64 issuerId) external {
        _requireIssuer(issuerId);
        Issuer storage i = _issuers[issuerId];
        if (i.pendingAdmin == address(0) || msg.sender != i.pendingAdmin) revert NotPendingAdmin();
        address previous = i.admin;
        i.admin = msg.sender;
        i.pendingAdmin = address(0);
        emit IssuerAdminTransferred(issuerId, previous, msg.sender);
    }

    // ------------------------------------------------------------------ signers

    /// @notice Authorize a new signer, or change an existing signer's end time.
    /// @dev New signer: validFrom 0 means now; a nonzero validFrom must not be in the past.
    /// Existing signer: validFrom must be passed as 0 and only validUntil changes.
    /// validUntil is 0 or later than validFrom. An invalidated signer can never be set again.
    function setSigner(uint64 issuerId, address signer, uint40 validFrom, uint40 validUntil)
        external
        onlyAdmin(issuerId)
    {
        Signer storage s = _signers[issuerId][signer];
        if (s.invalidFrom != 0) revert SignerIsInvalidated();
        uint40 nowTs = uint40(block.timestamp);
        if (s.validFrom == 0) {
            if (validFrom != 0 && validFrom < nowTs) revert InvalidWindow();
            uint40 from = validFrom == 0 ? nowTs : validFrom;
            if (validUntil != 0 && validUntil <= from) revert InvalidWindow();
            s.validFrom = from;
            s.validUntil = validUntil;
            emit SignerSet(issuerId, signer, from, validUntil);
        } else {
            if (validFrom != 0) revert InvalidWindow();
            if (validUntil != 0 && validUntil <= s.validFrom) revert InvalidWindow();
            if (validUntil == s.validUntil) return;
            s.validUntil = validUntil;
            emit SignerSet(issuerId, signer, s.validFrom, validUntil);
        }
    }

    /// @notice Declare that a signer's key was not the issuer's from `invalidFrom` on. Every
    /// action it took from then on is void. If already invalidated, it may only move earlier.
    function invalidateSigner(uint64 issuerId, address signer, uint40 invalidFrom) external onlyAdmin(issuerId) {
        Signer storage s = _signers[issuerId][signer];
        if (s.validFrom == 0) revert UnknownSigner();
        if (invalidFrom > block.timestamp || invalidFrom < s.validFrom) revert InvalidWindow();
        if (s.invalidFrom != 0) {
            if (invalidFrom == s.invalidFrom) return;
            if (invalidFrom > s.invalidFrom) revert InvalidWindow();
        }
        s.invalidFrom = invalidFrom;
        emit SignerInvalidated(issuerId, signer, invalidFrom);
    }

    // ------------------------------------------------------------------ records

    function record(uint64 issuerId, RecordInput calldata input) external {
        _requireWriter(issuerId);
        _record(issuerId, input);
    }

    /// @notice Apply `record` to each input in order; all or nothing.
    function recordBatch(uint64 issuerId, RecordInput[] calldata inputs) external {
        _requireWriter(issuerId);
        for (uint256 n = 0; n < inputs.length; n++) {
            _record(issuerId, inputs[n]);
        }
    }

    /// @notice Revoke an active Intake, Coa, or Statement. Repeating a revocation with the same
    /// code and hash does nothing.
    function revoke(uint64 issuerId, bytes32 recordHash, uint8 reasonCode, bytes32 reasonHash) external {
        _requireIssuer(issuerId);
        if (msg.sender != _issuers[issuerId].admin && !_canWrite(issuerId, msg.sender)) {
            revert NotAuthorizedSigner();
        }
        if (reasonCode == 0) revert ZeroReason();
        Record storage r = _records[issuerId][recordHash];
        if (r.kind != Kind.Intake && r.kind != Kind.Coa && r.kind != Kind.Statement) revert NotRevocable();
        Effective eff = _effective(issuerId, recordHash);
        StatusChange storage c = _statusChanges[issuerId][recordHash];
        if (eff == Effective.Revoked && c.reasonCode == reasonCode && c.ref == reasonHash) return;
        if (eff != Effective.Active) revert NotRevocable();
        r.status = Status.Revoked;
        _statusChanges[issuerId][recordHash] = StatusChange(reasonHash, uint40(block.timestamp), msg.sender, reasonCode);
        emit Revoked(issuerId, recordHash, reasonCode, reasonHash, msg.sender);
    }

    function _record(uint64 issuerId, RecordInput calldata input) private {
        bytes32 h = input.recordHash;
        Kind kind = input.kind;

        // 1. A real kind and a nonzero hash.
        if (kind == Kind.None) revert InvalidKind();
        if (h == bytes32(0)) revert ZeroHash();

        // 2. Shape by kind.
        if (!_validShape(input)) revert InvalidShape();

        // 3. Existing record: identical and not void does nothing; identical and void re-attests.
        Record storage existing = _records[issuerId][h];
        if (existing.kind != Kind.None) {
            if (
                existing.kind != kind || existing.purpose != input.purpose || existing.batchRef != input.batchRef
                    || existing.fileHash != input.fileHash || existing.supersedes != input.supersedes
            ) revert AlreadyRecorded();
            if (!_isVoidRecord(issuerId, h)) return;
            _reattests[issuerId][h] = Reattest(msg.sender, uint40(block.timestamp));
            if (input.supersedes != 0) _supersede(issuerId, input.supersedes, h);
            emit Reattested(issuerId, h, msg.sender);
            return;
        }

        // 4. File uniqueness.
        if (kind == Kind.Coa) {
            bytes32 holder = _fileIndex[issuerId][input.fileHash];
            if (holder != 0 && holder != input.supersedes) {
                Effective he = _effective(issuerId, holder);
                if (he != Effective.Void && he != Effective.Revoked) revert FileAlreadyRecorded();
            }
            _fileIndex[issuerId][input.fileHash] = h;
        }

        // 5. Supersession.
        if (input.supersedes != 0) _supersede(issuerId, input.supersedes, h);

        // 6. Store.
        Record storage r = _records[issuerId][h];
        if (input.batchRef != 0) r.batchRef = input.batchRef;
        if (input.fileHash != 0) r.fileHash = input.fileHash;
        if (input.supersedes != 0) r.supersedes = input.supersedes;
        r.recordedAt = uint40(block.timestamp);
        r.signer = msg.sender;
        r.kind = kind;
        r.status = Status.Active;
        r.purpose = input.purpose;

        // 7. Indexes.
        if (input.batchRef != 0) {
            bytes32[] storage list = _batchIndex[issuerId][input.batchRef];
            if (list.length == 0) _batchIssuers[input.batchRef].push(issuerId);
            list.push(h);
        }

        // 8.
        emit Recorded(issuerId, h, input.batchRef, kind, input.purpose, input.fileHash, input.supersedes, msg.sender);
    }

    /// @dev Rule 2. Intake and Statement: no file, no supersedes. Coa: a file. EvidenceRoot and
    /// Seal: batchRef, fileHash, supersedes, and purpose all zero.
    function _validShape(RecordInput calldata input) private pure returns (bool) {
        Kind kind = input.kind;
        if (kind == Kind.Intake || kind == Kind.Statement) return input.fileHash == 0 && input.supersedes == 0;
        if (kind == Kind.Coa) return input.fileHash != 0;
        return input.batchRef == 0 && input.fileHash == 0 && input.supersedes == 0 && input.purpose == 0;
    }

    /// @dev Rule 5: the target exists under this issuer, is a Coa, differs from the successor,
    /// and is effectively Active.
    function _supersede(uint64 issuerId, bytes32 target, bytes32 successor) private {
        Record storage t = _records[issuerId][target];
        if (t.kind != Kind.Coa || target == successor || _effective(issuerId, target) != Effective.Active) {
            revert InvalidSupersedes();
        }
        t.status = Status.Superseded;
        _statusChanges[issuerId][target] = StatusChange(successor, uint40(block.timestamp), msg.sender, 0);
    }

    // ------------------------------------------------------------------ 7.3

    function _requireIssuer(uint64 issuerId) private view {
        if (issuerId == 0 || issuerId > _issuerCount) revert UnknownIssuer();
    }

    function _requireWriter(uint64 issuerId) private view {
        _requireIssuer(issuerId);
        if (!_canWrite(issuerId, msg.sender)) revert NotAuthorizedSigner();
    }

    /// @dev A signer may write at time t when validFrom != 0, validFrom <= t,
    /// (validUntil = 0 or t < validUntil), and invalidFrom = 0.
    function _canWrite(uint64 issuerId, address who) private view returns (bool) {
        Signer storage s = _signers[issuerId][who];
        return s.validFrom != 0 && s.validFrom <= block.timestamp
            && (s.validUntil == 0 || block.timestamp < s.validUntil) && s.invalidFrom == 0;
    }

    /// @dev An action by `by` at time `t` is void when `by` was invalidated from `t` or earlier.
    function _isVoidAction(uint64 issuerId, address by, uint40 t) private view returns (bool) {
        uint40 inv = _signers[issuerId][by].invalidFrom;
        return inv != 0 && t >= inv;
    }

    /// @dev Void when its creation is void and it has no re-attestation that is itself not void.
    function _isVoidRecord(uint64 issuerId, bytes32 h) private view returns (bool) {
        Record storage r = _records[issuerId][h];
        if (!_isVoidAction(issuerId, r.signer, r.recordedAt)) return false;
        Reattest storage re = _reattests[issuerId][h];
        return re.signer == address(0) || _isVoidAction(issuerId, re.signer, re.at);
    }

    function _effective(uint64 issuerId, bytes32 h) private view returns (Effective) {
        Record storage r = _records[issuerId][h];
        if (r.kind == Kind.None) return Effective.None;
        if (_isVoidRecord(issuerId, h)) return Effective.Void;
        if (r.status == Status.Active) return Effective.Active;
        StatusChange storage c = _statusChanges[issuerId][h];
        if (_isVoidAction(issuerId, c.by, c.at)) return Effective.Active;
        return Effective(uint8(r.status));
    }

    // ------------------------------------------------------------------ views

    function getIssuer(uint64 issuerId) external view returns (Issuer memory) {
        return _issuers[issuerId];
    }

    function getSigner(uint64 issuerId, address signer) external view returns (Signer memory) {
        return _signers[issuerId][signer];
    }

    function getRecord(uint64 issuerId, bytes32 recordHash)
        external
        view
        returns (Record memory rec, StatusChange memory change, Reattest memory reattest, Effective effective)
    {
        return (
            _records[issuerId][recordHash],
            _statusChanges[issuerId][recordHash],
            _reattests[issuerId][recordHash],
            _effective(issuerId, recordHash)
        );
    }

    function recordHashByFile(uint64 issuerId, bytes32 fileHash) external view returns (bytes32) {
        return _fileIndex[issuerId][fileHash];
    }

    function batchRecordCount(uint64 issuerId, bytes32 batchRef) external view returns (uint256) {
        return _batchIndex[issuerId][batchRef].length;
    }

    function batchRecords(uint64 issuerId, bytes32 batchRef, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory out)
    {
        bytes32[] storage list = _batchIndex[issuerId][batchRef];
        uint256 n = _pageLength(list.length, offset, limit);
        out = new bytes32[](n);
        for (uint256 k = 0; k < n; k++) {
            out[k] = list[offset + k];
        }
    }

    function batchIssuerCount(bytes32 batchRef) external view returns (uint256) {
        return _batchIssuers[batchRef].length;
    }

    function batchIssuers(bytes32 batchRef, uint256 offset, uint256 limit) external view returns (uint64[] memory out) {
        uint64[] storage list = _batchIssuers[batchRef];
        uint256 n = _pageLength(list.length, offset, limit);
        out = new uint64[](n);
        for (uint256 k = 0; k < n; k++) {
            out[k] = list[offset + k];
        }
    }

    function issuerCount() external view returns (uint64) {
        return _issuerCount;
    }

    function VERSION() external pure returns (uint32) {
        return 1;
    }

    function _pageLength(uint256 length, uint256 offset, uint256 limit) private pure returns (uint256) {
        if (offset >= length) return 0;
        uint256 remaining = length - offset;
        return limit < remaining ? limit : remaining;
    }
}
