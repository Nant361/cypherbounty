// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {externalEuint64, euint64, euint128} from "@fhevm/solidity/lib/FHE.sol";
import {Vm} from "forge-std/Vm.sol";
import {ProgramEscrowV2 as Escrow} from "../src/ProgramEscrowV2.sol";
import {TestToken} from "./helpers/TestToken.sol";

/// One in-memory escrow, including the EIP-712 consent signed in the browser test.
/// The browser test also checks three synthetic recipient reads against the same escrow.
contract BrowserAwardV2Test is TestFhevm {
    uint64 private constant UNIT = 1_000_000;
    Escrow private escrow;
    address private sponsor;
    address private reviewer;
    address private author;
    bytes32 private award;
    string private sponsorLabel;
    string private authorLabel;

    function test_BrowserAwardV2() public {
        string memory seed = vm.envOr("CB_TEST_V2_FIXTURE", string(""));
        sponsorLabel = string.concat(seed, "sponsor");
        authorLabel = string.concat(seed, "researcher");
        sponsor = makeAddr(sponsorLabel);
        reviewer = makeAddr(string.concat(seed, "triager"));
        author = makeAddr(authorLabel);
        award = vm.envOr("CB_TEST_V2_AWARD", keccak256("browser award"));
        bytes32 policy = vm.envOr("CB_TEST_V2_POLICY", keccak256("test policy"));
        TestToken token = new TestToken(sponsor, 100 * UNIT);
        vm.startPrank(sponsor);
        escrow = new Escrow(address(token), reviewer, 100 * UNIT, 1 days, policy);
        token.setOperator(address(escrow), uint48(block.timestamp + 1 hours));
        vm.stopPrank();
        _fund();

        // Only the EIP-712 domain needs chain 97. All FHE work uses the local Foundry stack.
        uint256 chain = block.chainid;
        vm.chainId(97);
        bytes memory consent;
        if (bytes(seed).length > 0) {
            consent = vm.envBytes("CB_TEST_V2_AUTHORIZE");
        } else {
            uint256 deadline = block.timestamp + 1 days;
            bytes32 digest = escrow.consentDigest(award, author, 1, deadline);
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(uint256(keccak256(bytes(authorLabel))), digest);
            consent = abi.encodeCall(escrow.authorizeAward, (award, author, 1, deadline, abi.encodePacked(r, s, v)));
        }
        _advance(reviewer, consent, Escrow.Status.Eligible);
        assertEq(escrow.recipientOf(award), author);
        vm.chainId(chain);

        _reserve(70 * UNIT);
        _finish(sponsor, 0, Escrow.Status.NeedsRevision);
        assertEq(decrypt(escrow.available(), address(escrow), sponsorLabel), 60 * UNIT);
        vm.expectRevert(Escrow.InvalidAward.selector);
        vm.prank(author);
        escrow.claim(award);

        _reserve(UNIT);
        _finish(sponsor, 1, Escrow.Status.Reserved);
        euint64 reserved = escrow.awardAmount(award);
        _reading(euint64.unwrap(reserved), decrypt(reserved, address(escrow), authorLabel));
        _advance(author, abi.encodeCall(escrow.claim, (award)), Escrow.Status.PayoutPending);
        _finish(author, 1, Escrow.Status.Paid);
        euint64 paid = escrow.awardTransferred(award);
        _reading(euint64.unwrap(paid), decrypt(paid, address(escrow), authorLabel));
        assertEq(decrypt(token.confidentialBalanceOf(author), address(token), authorLabel), UNIT);
        assertEq(decrypt(escrow.available(), address(escrow), sponsorLabel), 59 * UNIT);
        assertFalse(escrow.reputationRecorded(award));
        _advance(author, abi.encodeCall(escrow.recordReputation, (award)), Escrow.Status.Paid);
        assertTrue(escrow.reputationRecorded(award));
        euint128 total = escrow.reputation(author);
        _reading(euint128.unwrap(total), decrypt(total, address(escrow), authorLabel));
    }

    function _reading(bytes32 handle, uint128 value) private {
        assertNotEq(handle, bytes32(0));
        assertEq(value, UNIT);
        emit log_named_bytes("reading", abi.encode(handle, value));
    }

    function _fund() private {
        (externalEuint64 input, bytes memory proof) = encryptUint64(60 * UNIT, address(escrow), sponsor);
        vm.prank(sponsor);
        escrow.fund(input, proof);
        (uint8 result, bytes memory signed) = decryptPublicWithSignatures(escrow.resultHandle());
        escrow.finalize(escrow.pendingId(), result, signed);
        assertTrue(escrow.phase() == Escrow.Phase.Open);
    }

    function _reserve(uint64 amount) private {
        (externalEuint64 input, bytes memory proof) = encryptUint64(amount, address(escrow), sponsor);
        _advance(sponsor, abi.encodeCall(escrow.reserve, (award, input, proof)), Escrow.Status.ReservePending);
    }

    function _finish(address sender, uint8 expected, Escrow.Status state) private {
        assertEq(escrow.pendingAward(), award);
        (uint8 result, bytes memory signed) = decryptPublicWithSignatures(escrow.resultHandle());
        assertEq(result, expected);
        _advance(sender, abi.encodeCall(escrow.finalize, (escrow.pendingId(), result, signed)), state);
    }

    function _advance(address actor, bytes memory data, Escrow.Status expected) private {
        vm.recordLogs();
        vm.prank(actor);
        (bool ok,) = address(escrow).call(data);
        assertTrue(ok);
        Vm.Log[] memory entries = vm.getRecordedLogs();
        assertEq(uint8(escrow.statusOf(award)), uint8(expected));
        uint256 matches;
        for (uint256 i; i < entries.length; ++i) {
            Vm.Log memory entry = entries[i];
            if (entry.emitter != address(escrow)) continue;
            bytes32 topic = entry.topics[0];
            if (
                topic != Escrow.AwardAuthorized.selector && topic != Escrow.Requested.selector
                    && topic != Escrow.Finalized.selector && topic != Escrow.ReputationRecorded.selector
            ) continue;
            ++matches;
            // Keep the browser signature out of the trace.
            bytes memory callData = topic == Escrow.AwardAuthorized.selector ? abi.encode(keccak256(data)) : data;
            bytes memory state = abi.encode(
                escrow.statusOf(award),
                escrow.recipientOf(award),
                escrow.pendingId(),
                escrow.pendingOperation(),
                escrow.pendingAward(),
                escrow.resultHandle(),
                escrow.reputationRecorded(award)
            );
            emit log_named_bytes("frame", abi.encode(actor, address(escrow), callData, entry.topics, entry.data, state));
        }
        assertEq(matches, 1);
    }
}
