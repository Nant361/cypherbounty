// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ProgramEscrowTest} from "./ProgramEscrow.t.sol";
import {ProgramEscrow} from "../src/ProgramEscrow.sol";
import {ProgramEscrowV2} from "../src/ProgramEscrowV2.sol";
import {euint8, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICleartextErrors} from "@fhevm/forge/ICleartextErrors.sol";

/// Run the original end-to-end settlement suite against V2 through the frozen V1 interface.
contract ProgramEscrowV2Test is ProgramEscrowTest {
    function _program() internal override returns (ProgramEscrow instance) {
        vm.startPrank(owner);
        instance = ProgramEscrow(
            address(new ProgramEscrowV2(address(token), triager, 100 * UNIT, WINDOW, keccak256("policy v1")))
        );
        token.setOperator(address(instance), uint48(block.timestamp + 1 hours));
        vm.stopPrank();
    }

    function v2() internal view returns (ProgramEscrowV2) {
        return ProgramEscrowV2(address(escrow));
    }

    function test_PartialPayoutRequiresReconciliation() public override {
        _reserveFirst();
        _closeAndRefund();
        _partial(UNIT);
        _partial(0);
        _partial(9 * UNIT);
        _assertBalances(160 * UNIT, 10 * UNIT);
        assertEq(decrypt(escrow.awardTransferred(A), address(escrow), "researcher"), 10 * UNIT);
        _claim(A);
        _assertBalances(160 * UNIT, 40 * UNIT);
        assertEq(decrypt(escrow.awardTransferred(A), address(escrow), "researcher"), 40 * UNIT);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        escrow.claim(A);
    }

    function _partial(uint64 amount) internal {
        token.limitNextTransfer(amount);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, PARTIAL);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reconcile);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        v2().recordReputation(A);
    }

    function _claim(bytes32 id) internal {
        vm.prank(researcher);
        escrow.claim(id);
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.statusOf(id) == ProgramEscrow.Status.Paid);
    }

    /// The wallet-free walkthrough replays these synthetic values. No public network is involved.
    function test_GuidedDemoV2() public {
        _open();
        emit log_named_uint("deposit", _wholeAvailable());
        emit log_named_uint("cap", escrow.maxReward() / UNIT);
        _authorize(A, 1);
        _reserve(A, 40 * UNIT);
        _finalize(escrow, SUCCESS);
        _claim(A);
        emit log_named_uint("firstPaid", _wholePaid(A));
        emit log_named_uint("before", _wholeAvailable());

        _authorize(B, 2);
        uint64 request = 70 * UNIT;
        assertLe(request, escrow.maxReward());
        _reserve(B, request);
        _finalize(escrow, ZERO);
        assertTrue(escrow.statusOf(B) == ProgramEscrow.Status.NeedsRevision);
        emit log_named_uint("requested", request / UNIT);
        emit log_named_uint("declinedStatus", uint8(escrow.statusOf(B)));
        emit log_named_uint("afterDecline", _wholeAvailable());
        _assertAvailable(60 * UNIT);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        escrow.claim(B);

        _reserve(B, UNIT);
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.statusOf(B) == ProgramEscrow.Status.Reserved);
        emit log_named_uint("reservedStatus", uint8(escrow.statusOf(B)));
        emit log_named_uint("reserved", decrypt(escrow.awardAmount(B), address(escrow), "researcher") / UNIT);
        emit log_named_uint("remaining", _wholeAvailable());
        _claim(B);
        emit log_named_uint("paidStatus", uint8(escrow.statusOf(B)));
        emit log_named_uint("paid", _wholePaid(B));
        _assertAvailable(59 * UNIT);
        _assertBalances(100 * UNIT, 41 * UNIT);
    }

    function _wholeAvailable() private returns (uint64) {
        return decrypt(escrow.available(), address(escrow), "owner") / UNIT;
    }

    function test_PlaygroundCases() public {
        _reserveFirst();
        _claim(A);
        _authorize(B, 2);
        uint64[4] memory amounts = [uint64(10), 60, 70, 120];
        for (uint256 i; i < amounts.length; ++i) {
            uint256 checkpoint = vm.snapshotState();
            uint64 amount = amounts[i];
            _assertAvailable(60 * UNIT);
            _reserve(B, amount * UNIT);
            bool accepted = amount <= 60;
            _finalize(escrow, accepted ? SUCCESS : ZERO);
            assertTrue(
                escrow.statusOf(B) == (accepted ? ProgramEscrow.Status.Reserved : ProgramEscrow.Status.NeedsRevision)
            );
            _assertAvailable((accepted ? 60 - amount : 60) * UNIT);
            emit log_named_uint("request", amount);
            emit log_named_uint("status", uint8(escrow.statusOf(B)));
            emit log_named_uint("available", _wholeAvailable());
            assertTrue(vm.revertToState(checkpoint));
        }
    }

    function test_PlaygroundPermissions() public {
        _reserveFirst();
        _claim(A);
        _authorize(B, 2);
        _reserve(B, 10 * UNIT);
        _finalize(escrow, SUCCESS);
        _claim(B);
        vm.prank(researcher);
        v2().recordReputation(B);
        _probeAmount("budget", escrow.available(), 50 * UNIT, false);
        _probeAmount("reward", escrow.awardAmount(B), 10 * UNIT, true);
        _probeAmount("paid", escrow.awardTransferred(B), 10 * UNIT, true);

        euint128 handle = v2().reputation(researcher);
        assertEq(decrypt(handle, address(escrow), "researcher"), 10 * UNIT);
        _denyEarnings(handle, outsider, "outsider");
        _denyEarnings(handle, owner, "owner");
        _denyEarnings(handle, triager, "triager");
        emit log_named_string("earnings", "researcher");
    }

    function _probeAmount(string memory field, euint64 handle, uint64 value, bool shared) private {
        assertEq(decrypt(handle, address(escrow), "owner"), value);
        if (shared) assertEq(decrypt(handle, address(escrow), "researcher"), value);
        else _denyAmount(handle, researcher, "researcher");
        _denyAmount(handle, triager, "triager");
        _denyAmount(handle, outsider, "outsider");
        vm.expectRevert(
            abi.encodeWithSelector(
                ICleartextErrors.CleartextErrorHandleNotAllowedForPublicDecryption.selector, euint64.unwrap(handle)
            )
        );
        this.readPublicAmount(handle);
        emit log_named_string(field, shared ? "owner researcher" : "owner");
    }

    function _denyAmount(euint64 handle, address reader, string memory label) private {
        _expectDenial(euint64.unwrap(handle), reader);
        this.readAmount(handle, label);
    }

    function _denyEarnings(euint128 handle, address reader, string memory label) private {
        _expectDenial(euint128.unwrap(handle), reader);
        this.readReputation(handle, label);
    }

    function _expectDenial(bytes32 handle, address reader) private {
        vm.expectRevert(
            abi.encodeWithSelector(ICleartextErrors.CleartextErrorUserNotAuthorizedForDecrypt.selector, handle, reader)
        );
    }

    function _wholePaid(bytes32 id) private returns (uint64) {
        return decrypt(escrow.awardTransferred(id), address(escrow), "researcher") / UNIT;
    }

    function test_ClaimSurvivesDelayedProofAndCanBeFinalizedOnlyOnce() public {
        _reserveFirst();
        vm.prank(researcher);
        escrow.claim(A);
        uint256 id = escrow.pendingId();
        bytes32 handle = euint8.unwrap(escrow.resultHandle());
        vm.warp(block.timestamp + 7 days);
        assertEq(escrow.pendingId(), id);
        assertEq(escrow.pendingAward(), A);
        assertEq(euint8.unwrap(escrow.resultHandle()), handle);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.PayoutPending);
        vm.expectRevert(ProgramEscrow.Busy.selector);
        vm.prank(owner);
        escrow.closeIntake();
        vm.expectRevert(ProgramEscrow.Busy.selector);
        vm.prank(researcher);
        escrow.claim(A);
        _assertBalances(100 * UNIT, 40 * UNIT);

        (uint8 outcome, bytes memory proof) = decryptPublicWithSignatures(escrow.resultHandle());
        assertEq(outcome, SUCCESS);
        vm.prank(outsider);
        escrow.finalize(id, outcome, proof);
        assertEq(escrow.pendingId(), 0);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Paid);
        vm.expectRevert(ProgramEscrow.InvalidOperation.selector);
        escrow.finalize(id, outcome, proof);
        _closeAndRefund();
        _assertBalances(160 * UNIT, 40 * UNIT);
    }

    function test_TriagerCannotAuthorizeThemselvesAfterRotation() public {
        _open();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _consent(A, 1, deadline);
        vm.prank(owner);
        v2().nominateTriager(researcher);
        vm.prank(researcher);
        v2().acceptTriage();
        vm.expectRevert(ProgramEscrow.InvalidConsent.selector);
        vm.prank(researcher);
        escrow.authorizeAward(A, researcher, 1, deadline, sig);
    }

    function test_NoReusedInputAfterFinalization() public {
        (externalEuint64 input, bytes memory proof) = encryptUint64(UNIT, address(escrow), owner);
        vm.prank(owner);
        escrow.fund(input, proof);
        _finalize(escrow, SUCCESS);
        vm.expectRevert(ProgramEscrow.InvalidInput.selector);
        vm.prank(owner);
        escrow.fund(input, proof);
        _assertAvailable(UNIT);
    }

    function test_NominationAndAcceptanceInvalidateOldTriager() public {
        _open();
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        v2().nominateTriager(outsider);
        vm.expectRevert(ProgramEscrow.InvalidConfig.selector);
        vm.prank(owner);
        v2().nominateTriager(owner);
        vm.prank(owner);
        v2().nominateTriager(outsider);
        assertEq(v2().nominatedTriager(), outsider);
        _authorize(A, 1);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        v2().acceptTriage();
        vm.prank(owner);
        v2().nominateTriager(address(0));
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(outsider);
        v2().acceptTriage();
        vm.prank(owner);
        v2().nominateTriager(outsider);
        vm.prank(outsider);
        v2().acceptTriage();
        assertEq(v2().triager(), outsider);
        assertEq(v2().nominatedTriager(), address(0));
        assertEq(v2().initialTriager(), triager);
        assertEq(v2().triagerEpoch(), 2);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _consent(B, 2, deadline);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        escrow.authorizeAward(B, researcher, 2, deadline, sig);
        vm.prank(outsider);
        escrow.authorizeAward(B, researcher, 2, deadline, sig);
        _reserve(A, 10 * UNIT);
        _finalize(escrow, SUCCESS);
        _claim(A);
    }

    function readReputation(euint128 handle, string calldata label) external returns (uint128) {
        return decrypt(handle, address(escrow), label);
    }

    function test_ReputationIsOptInPaidOnceAndOnlyRecipientReadable() public {
        _reserveFirst();
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        v2().recordReputation(A);
        _claim(A);
        assertEq(euint128.unwrap(v2().reputation(researcher)), bytes32(0));
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(owner);
        v2().recordReputation(A);
        vm.prank(researcher);
        v2().recordReputation(A);
        assertTrue(v2().reputationRecorded(A));
        assertEq(decrypt(v2().reputation(researcher), address(escrow), "researcher"), 40 * UNIT);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        v2().recordReputation(A);
        _authorize(B, 2);
        _reserve(B, 12 * UNIT);
        _finalize(escrow, SUCCESS);
        _claim(B);
        _closeAndRefund();
        vm.prank(researcher);
        v2().recordReputation(B);
        euint128 total = v2().reputation(researcher);
        assertEq(decrypt(total, address(escrow), "researcher"), 52 * UNIT);
        bytes4 denied = ICleartextErrors.CleartextErrorUserNotAuthorizedForDecrypt.selector;
        vm.expectRevert(abi.encodeWithSelector(denied, euint128.unwrap(total), owner));
        this.readReputation(total, "owner");
        vm.expectRevert(abi.encodeWithSelector(denied, euint128.unwrap(total), triager));
        this.readReputation(total, "triager");
    }
}
