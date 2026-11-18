// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {CoaRegistry} from "../contracts/CoaRegistry.sol";

/// A minimal 2-of-3 multi-signature wallet, standing in for the Safe that holds a lab's issuer
/// admin (spec 10.2). Test-only: any two of its three owners execute a call; one cannot.
contract TwoOfThree {
    address[3] public owners;

    struct Call {
        address target;
        bytes data;
        uint8 confirmations;
        bool done;
    }

    Call[] public calls;
    mapping(uint256 => mapping(address => bool)) public confirmed;

    constructor(address[3] memory o) {
        owners = o;
    }

    function isOwner(address a) internal view returns (bool) {
        return a == owners[0] || a == owners[1] || a == owners[2];
    }

    /// Propose a call, confirmed by the proposer; returns its number.
    function propose(address target, bytes calldata data) external returns (uint256 n) {
        require(isOwner(msg.sender), "not an owner");
        calls.push(Call(target, data, 0, false));
        n = calls.length - 1;
        confirm(n);
    }

    /// Confirm a call; the second confirmation executes it.
    function confirm(uint256 n) public {
        require(isOwner(msg.sender), "not an owner");
        Call storage c = calls[n];
        require(!c.done, "already done");
        require(!confirmed[n][msg.sender], "already confirmed");
        confirmed[n][msg.sender] = true;
        c.confirmations += 1;
        if (c.confirmations >= 2) {
            c.done = true;
            (bool ok, bytes memory ret) = c.target.call(c.data);
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
        }
    }
}

/// T11: the issuer admin key lost (spec 10.1, 10.2). The admin is a 2-of-3 multi-signature wallet,
/// one key kept offline: with one key lost the other two still manage signers; with two lost,
/// signer management freezes, and the records already made stay valid.
/// T10: the issuer admin key stolen: one stolen key alone can authorize nothing, and the wallet's
/// owners cannot act on the registry except through the wallet.
contract CoaRegistryMultisigTest is Test {
    CoaRegistry reg;
    TwoOfThree wallet;

    address lab = makeAddr("lab");
    address a = makeAddr("owner-a");
    address b = makeAddr("owner-b");
    address offline = makeAddr("owner-offline");
    address s1 = makeAddr("signer1");
    address s2 = makeAddr("signer2");
    uint64 id;

    bytes32 constant META = keccak256("metadata");
    bytes32 constant H1 = keccak256("record1");
    uint256 constant T0 = 1_800_000_000;

    function setUp() public {
        vm.warp(T0);
        reg = new CoaRegistry();
        wallet = new TwoOfThree([a, b, offline]);
        vm.prank(lab);
        id = reg.registerIssuer(META, "https://verify.example.com/.well-known/coa-issuer.json");
        // The lab hands its admin to the wallet, which accepts with two keys.
        vm.prank(lab);
        reg.transferIssuerAdmin(id, address(wallet));
        vm.prank(a);
        uint256 n = wallet.propose(address(reg), abi.encodeCall(CoaRegistry.acceptIssuerAdmin, (id)));
        vm.prank(b);
        wallet.confirm(n);
        assertEq(reg.getIssuer(id).admin, address(wallet));
    }

    function authorize(address signer, address first, address second) internal {
        vm.prank(first);
        uint256 n = wallet.propose(
            address(reg), abi.encodeCall(CoaRegistry.setSigner, (id, signer, uint40(0), uint40(0)))
        );
        vm.prank(second);
        wallet.confirm(n);
    }

    function test_T10_oneStolenKeyAuthorizesNothing() public {
        vm.prank(a);
        wallet.propose(address(reg), abi.encodeCall(CoaRegistry.setSigner, (id, s2, uint40(0), uint40(0))));
        assertEq(reg.getSigner(id, s2).validFrom, 0);
        // Nor can an owner go round the wallet.
        vm.expectRevert(CoaRegistry.NotAdmin.selector);
        vm.prank(a);
        reg.setSigner(id, s2, 0, 0);
    }

    function test_T11_oneKeyLost_theOtherTwoManageSigners() public {
        // The offline key is lost; the two others authorize a signer.
        authorize(s1, a, b);
        assertEq(reg.getSigner(id, s1).validFrom, T0);
        // Or the offline key, brought out, stands in for one of them.
        authorize(s2, b, offline);
        assertEq(reg.getSigner(id, s2).validFrom, T0);
    }

    function test_T11_twoKeysLost_signerManagementFreezes_recordsStay() public {
        authorize(s1, a, b);
        vm.prank(s1);
        reg.record(id, CoaRegistry.RecordInput(CoaRegistry.Kind.Intake, 1, H1, keccak256("batch"), 0, 0));
        // Two keys lost: the one left proposes, and nothing happens.
        vm.prank(a);
        wallet.propose(address(reg), abi.encodeCall(CoaRegistry.invalidateSigner, (id, s1, uint40(T0))));
        assertEq(reg.getSigner(id, s1).invalidFrom, 0);
        // The record already made stays valid.
        (,,, CoaRegistry.Effective e) = reg.getRecord(id, H1);
        assertEq(uint8(e), uint8(CoaRegistry.Effective.Active));
    }
}
