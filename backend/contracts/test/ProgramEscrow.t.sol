// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {ICleartextErrors} from "@fhevm/forge/ICleartextErrors.sol";
import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ProgramEscrow} from "../src/ProgramEscrow.sol";
import {TestToken} from "./helpers/TestToken.sol";

/// Integration tests use the in-memory FHEVM stack, including its ACL, input
/// verifier and KMS proof signatures. All wallets and amounts are synthetic.
contract ProgramEscrowTest is TestFhevm {
    uint64 internal constant UNIT = 1_000_000;
    uint48 internal constant WINDOW = 2 days;
    bytes32 internal constant A = keccak256("synthetic award A");
    bytes32 internal constant B = keccak256("synthetic award B");
    uint8 internal constant ZERO = 0;
    uint8 internal constant SUCCESS = 1;
    uint8 internal constant PARTIAL = 2;

    TestToken internal token;
    ProgramEscrow internal escrow;
    address internal owner;
    address internal triager;
    address internal researcher;
    address internal outsider;
    uint256 internal signingKey;

    function setUp() public override {
        owner = makeAddr("owner");
        triager = makeAddr("triager");
        (researcher, signingKey) = makeAddrAndKey("researcher");
        outsider = makeAddr("outsider");
        token = new TestToken(owner, 200 * UNIT);
        escrow = _program();
    }

    function _program() internal virtual returns (ProgramEscrow instance) {
        vm.startPrank(owner);
        instance = new ProgramEscrow(address(token), triager, 100 * UNIT, WINDOW, keccak256("policy v1"));
        token.setOperator(address(instance), uint48(block.timestamp + 1 hours));
        vm.stopPrank();
    }

    function _fund(ProgramEscrow program, uint64 amount) internal {
        (externalEuint64 encrypted, bytes memory proof) = encryptUint64(amount, address(program), owner);
        vm.prank(owner);
        program.fund(encrypted, proof);
    }

    function _open() internal {
        _fund(escrow, 100 * UNIT);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Draft);
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Open);
    }

    function _finalize(ProgramEscrow program, uint8 expected) internal {
        uint256 id = program.pendingId();
        assertNotEq(id, 0);
        (uint8 result, bytes memory proof) = decryptPublicWithSignatures(program.resultHandle());
        assertEq(result, expected);
        vm.prank(outsider);
        program.finalize(id, result, proof);
        assertEq(program.pendingId(), 0);
    }

    function _consent(bytes32 award, uint256 nonce, uint256 deadline) internal view returns (bytes memory) {
        bytes32 digest = escrow.consentDigest(award, researcher, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signingKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function _authorize(bytes32 award, uint256 nonce) internal {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _consent(award, nonce, deadline);
        vm.prank(triager);
        escrow.authorizeAward(award, researcher, nonce, deadline, sig);
        assertTrue(escrow.statusOf(award) == ProgramEscrow.Status.Eligible);
    }

    function _reserve(bytes32 award, uint64 amount) internal {
        (externalEuint64 encrypted, bytes memory proof) = encryptUint64(amount, address(escrow), owner);
        vm.prank(owner);
        escrow.reserve(award, encrypted, proof);
        assertTrue(escrow.statusOf(award) == ProgramEscrow.Status.ReservePending);
    }

    function _reserveFirst() internal {
        _open();
        _authorize(A, 1);
        _reserve(A, 40 * UNIT);
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reserved);
    }

    function _assertAvailable(uint64 amount) internal {
        assertEq(decrypt(escrow.available(), address(escrow), "owner"), amount);
    }

    function _assertBalances(uint64 ownerAmount, uint64 researcherAmount) internal {
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), ownerAmount);
        assertEq(decrypt(token.confidentialBalanceOf(researcher), address(token), "researcher"), researcherAmount);
    }

    function _closeAndRefund() internal {
        vm.prank(owner);
        escrow.closeIntake();
        assertTrue(escrow.phase() == ProgramEscrow.Phase.IntakeClosed);
        uint256 unlock = block.timestamp + WINDOW;
        vm.warp(unlock - 1);
        vm.expectRevert(ProgramEscrow.TooEarly.selector);
        vm.prank(owner);
        escrow.refundAvailable();
        vm.warp(unlock);
        vm.prank(owner);
        escrow.refundAvailable();
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Settled);
        _assertAvailable(0);
    }

    function test_100Funded40Reserved70Denied40Paid60Refunded() public {
        _reserveFirst();
        _assertAvailable(60 * UNIT);
        _authorize(B, 2);
        _reserve(B, 70 * UNIT);
        _finalize(escrow, ZERO);
        assertTrue(escrow.statusOf(B) == ProgramEscrow.Status.NeedsRevision);
        _assertAvailable(60 * UNIT);

        vm.prank(researcher);
        escrow.claim(A);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.PayoutPending);
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Paid);
        _assertBalances(100 * UNIT, 40 * UNIT);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        escrow.claim(A);

        _closeAndRefund();
        _assertBalances(160 * UNIT, 40 * UNIT);
        vm.expectRevert(ProgramEscrow.InvalidPhase.selector);
        vm.prank(owner);
        escrow.refundAvailable();
    }

    function test_RefundLeavesReservedRewardClaimable() public {
        _reserveFirst();
        _closeAndRefund();
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reserved);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, SUCCESS);
        _assertBalances(160 * UNIT, 40 * UNIT);
    }

    function test_ZeroAndOverCapCanBeRevisedToExactCap() public {
        _open();
        _fund(escrow, UNIT);
        _finalize(escrow, SUCCESS);
        _authorize(A, 1);
        _reserve(A, 0);
        _finalize(escrow, ZERO);
        _reserve(A, 100 * UNIT + 1);
        _finalize(escrow, ZERO);
        _assertAvailable(101 * UNIT);
        _reserve(A, 100 * UNIT);
        _finalize(escrow, SUCCESS);
        _assertAvailable(UNIT);
    }

    function test_InsufficientOwnerFundsDoNotOpenProgram() public {
        _fund(escrow, 200 * UNIT + 1);
        _finalize(escrow, ZERO);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Draft);
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 200 * UNIT);
        _open();
        _assertAvailable(100 * UNIT);
    }

    function test_ExpiredOperatorCannotFundUntilRenewed() public {
        vm.warp(block.timestamp + 1 hours + 1);
        (externalEuint64 encrypted, bytes memory proof) = encryptUint64(UNIT, address(escrow), owner);
        vm.expectRevert(abi.encodeWithSignature("ERC7984UnauthorizedSpender(address,address)", owner, address(escrow)));
        vm.prank(owner);
        escrow.fund(encrypted, proof);
        assertEq(escrow.pendingId(), 0);
        vm.prank(owner);
        token.setOperator(address(escrow), uint48(block.timestamp + 1 hours));
        _open();
        _assertAvailable(100 * UNIT);
    }

    function test_NoOverflowOrEmptyDeposit() public {
        _fund(escrow, 0);
        _finalize(escrow, ZERO);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Draft);
        _open();
        _fund(escrow, type(uint64).max);
        _finalize(escrow, ZERO);
        _assertAvailable(100 * UNIT);
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 100 * UNIT);
    }

    function testFuzz_TwoRewardsPlusRefundMatchDeposits(uint64 x, uint64 y) public {
        uint64 first = uint64(bound(x, 1, 100 * UNIT));
        uint64 second = uint64(bound(y, 0, 100 * UNIT));
        uint64 remaining = 100 * UNIT - first;
        bool accepted = second > 0 && second <= remaining;
        _open();
        _authorize(A, 1);
        _authorize(B, 2);
        _reserve(A, first);
        _finalize(escrow, SUCCESS);
        _reserve(B, second);
        _finalize(escrow, accepted ? SUCCESS : ZERO);
        if (accepted) remaining -= second;
        _assertAvailable(remaining);
        _closeAndRefund();
        if (accepted) {
            vm.prank(researcher);
            escrow.claim(B);
            _finalize(escrow, SUCCESS);
        }
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, SUCCESS);
        _assertBalances(100 * UNIT + remaining, 100 * UNIT - remaining);
    }

    function test_EncryptedInputMustBelongToOwnerAndProgram() public {
        (externalEuint64 amount, bytes memory proof) = encryptUint64(UNIT, address(escrow), outsider);
        vm.expectRevert(ProgramEscrow.InvalidInput.selector);
        vm.prank(owner);
        escrow.fund(amount, "");
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(outsider);
        escrow.fund(amount, proof);
        bytes4 invalidSigner = bytes4(keccak256("InvalidSigner(address)"));
        vm.expectPartialRevert(invalidSigner);
        vm.prank(owner);
        escrow.fund(amount, proof);
        (amount, proof) = encryptUint64(UNIT, address(token), owner);
        vm.expectPartialRevert(invalidSigner);
        vm.prank(owner);
        escrow.fund(amount, proof);
        assertEq(escrow.pendingId(), 0);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Draft);
    }

    function test_AtReviewDeadlineEmptyRefundSettlesAndClaimStillWorks() public {
        _open();
        vm.prank(owner);
        escrow.closeIntake();
        uint256 unlock = escrow.refundAfter();
        vm.warp(unlock - 1);
        _authorize(A, 1);
        _authorize(B, 2);
        _reserve(A, 100 * UNIT);
        _finalize(escrow, SUCCESS);
        vm.warp(unlock);
        (externalEuint64 encrypted, bytes memory proof) = encryptUint64(UNIT, address(escrow), owner);
        vm.expectRevert(ProgramEscrow.InvalidPhase.selector);
        vm.prank(owner);
        escrow.reserve(B, encrypted, proof);
        vm.expectRevert(ProgramEscrow.InvalidPhase.selector);
        vm.prank(owner);
        escrow.fund(encrypted, proof);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        escrow.refundAvailable();
        vm.prank(owner);
        escrow.refundAvailable();
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Settled);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, SUCCESS);
        _assertBalances(100 * UNIT, 100 * UNIT);
    }

    function test_PartialFundingCreditsActualAndRefundOnlyRetriesRemainder() public {
        token.limitNextTransfer(55 * UNIT);
        _fund(escrow, 100 * UNIT);
        _finalize(escrow, PARTIAL);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Open);
        _assertAvailable(55 * UNIT);
        _authorize(A, 1);
        _reserve(A, 40 * UNIT);
        _finalize(escrow, SUCCESS);
        _assertAvailable(15 * UNIT);
        vm.prank(owner);
        escrow.closeIntake();
        vm.warp(escrow.refundAfter());
        token.limitNextTransfer(5 * UNIT);
        vm.prank(owner);
        escrow.refundAvailable();
        _finalize(escrow, PARTIAL);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.IntakeClosed);
        _assertAvailable(10 * UNIT);
        assertEq(decrypt(token.confidentialBalanceOf(owner), address(token), "owner"), 150 * UNIT);
        vm.prank(owner);
        escrow.refundAvailable();
        _finalize(escrow, SUCCESS);
        assertTrue(escrow.phase() == ProgramEscrow.Phase.Settled);
        _assertAvailable(0);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, SUCCESS);
        _assertBalances(160 * UNIT, 40 * UNIT);
    }

    function test_ZeroPayoutIsRetryableButDoesNotReleaseReserve() public {
        _reserveFirst();
        token.limitNextTransfer(0);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, ZERO);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reserved);
        _assertAvailable(60 * UNIT);
        _assertBalances(100 * UNIT, 0);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, SUCCESS);
        _assertBalances(100 * UNIT, 40 * UNIT);
    }

    function test_PartialPayoutRequiresReconciliation() public virtual {
        _reserveFirst();
        token.limitNextTransfer(UNIT);
        vm.prank(researcher);
        escrow.claim(A);
        _finalize(escrow, PARTIAL);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reconcile);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(researcher);
        escrow.claim(A);
        _assertBalances(100 * UNIT, UNIT);
    }

    function test_DuplicateAwardAndReusedConsentNonce() public {
        _open();
        _authorize(A, 1);
        uint256 deadline = block.timestamp + 1 days;
        bytes memory repeatId = _consent(A, 2, deadline);
        bytes memory repeatNonce = _consent(B, 1, deadline);
        vm.expectRevert(ProgramEscrow.InvalidAward.selector);
        vm.prank(triager);
        escrow.authorizeAward(A, researcher, 2, deadline, repeatId);
        vm.expectRevert(ProgramEscrow.InvalidConsent.selector);
        vm.prank(triager);
        escrow.authorizeAward(B, researcher, 1, deadline, repeatNonce);
        _authorize(B, 2);
    }

    function test_ConsentMatchesWalletTypedData() public view {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("CipherBounty"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        bytes32 schema = keccak256("AwardConsent(bytes32 awardId,address recipient,uint256 nonce,uint256 deadline)");
        uint256 deadline = block.timestamp + 1 days;
        bytes32 value = keccak256(abi.encode(schema, A, researcher, uint256(1), deadline));
        assertEq(
            escrow.consentDigest(A, researcher, 1, deadline), keccak256(abi.encodePacked(hex"1901", domain, value))
        );
    }

    function test_ConsentBoundToRecipientEscrowAndDeadline() public {
        _open();
        ProgramEscrow other = _program();
        _fund(other, 20 * UNIT);
        _finalize(other, SUCCESS);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _consent(A, 1, deadline);
        vm.expectRevert(ProgramEscrow.InvalidConsent.selector);
        vm.prank(triager);
        escrow.authorizeAward(A, outsider, 1, deadline, sig);
        vm.expectRevert(ProgramEscrow.InvalidConsent.selector);
        vm.prank(triager);
        other.authorizeAward(A, researcher, 1, deadline, sig);
        vm.warp(deadline + 1);
        vm.expectRevert(ProgramEscrow.InvalidConsent.selector);
        vm.prank(triager);
        escrow.authorizeAward(A, researcher, 1, deadline, sig);
        _authorize(A, 1);
        _reserve(A, 100 * UNIT);
        _finalize(escrow, SUCCESS);
        _assertAvailable(0);
        assertEq(decrypt(other.available(), address(other), "owner"), 20 * UNIT);
    }

    function test_RolesCannotSubstituteForOneAnother() public {
        _open();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _consent(A, 1, deadline);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(owner);
        escrow.authorizeAward(A, researcher, 1, deadline, sig);
        _authorize(A, 1);
        (externalEuint64 encrypted, bytes memory proof) = encryptUint64(UNIT, address(escrow), triager);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        escrow.reserve(A, encrypted, proof);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(triager);
        escrow.closeIntake();
        _reserve(A, UNIT);
        _finalize(escrow, SUCCESS);
        vm.expectRevert(ProgramEscrow.Unauthorized.selector);
        vm.prank(owner);
        escrow.claim(A);
        assertTrue(escrow.statusOf(A) == ProgramEscrow.Status.Reserved);
    }

    function test_PendingOperationsCannotBeRepeatedOrFinalizedWithAnotherProof() public {
        _open();
        _authorize(A, 1);
        _authorize(B, 2);
        _reserve(A, 40 * UNIT);
        uint256 id = escrow.pendingId();
        (uint8 result, bytes memory proof) = decryptPublicWithSignatures(escrow.resultHandle());
        (externalEuint64 amount, bytes memory input) = encryptUint64(70 * UNIT, address(escrow), owner);
        vm.expectRevert(ProgramEscrow.Busy.selector);
        vm.prank(owner);
        escrow.reserve(B, amount, input);
        vm.expectRevert(ProgramEscrow.InvalidOperation.selector);
        escrow.finalize(id + 1, result, proof);
        vm.expectPartialRevert(FHE.KMSInvalidSigner.selector);
        escrow.finalize(id, ZERO, proof);
        assertEq(escrow.pendingId(), id);
        escrow.finalize(id, result, proof);
        vm.expectRevert(ProgramEscrow.InvalidOperation.selector);
        escrow.finalize(id, result, proof);

        vm.prank(researcher);
        escrow.claim(A);
        uint256 payout = escrow.pendingId();
        assertNotEq(payout, id);
        vm.expectRevert(ProgramEscrow.Busy.selector);
        vm.prank(researcher);
        escrow.claim(A);
        vm.expectPartialRevert(FHE.KMSInvalidSigner.selector);
        escrow.finalize(payout, result, proof);
        _finalize(escrow, SUCCESS);
        _assertBalances(100 * UNIT, 40 * UNIT);
    }

    // External boundary so expectRevert observes the full SDK call, including
    // permit creation, rather than intercepting one of its internal calls.
    function readAmount(euint64 amount, string calldata label) external returns (uint64) {
        return decrypt(amount, address(escrow), label);
    }

    function readPublicAmount(euint64 amount) external returns (uint64) {
        return decryptPublic(amount);
    }

    function test_OnlyAuthorizedWalletsCanReadPrivateAmounts() public {
        _reserveFirst();
        euint64 amount = escrow.awardAmount(A);
        euint64 budget = escrow.available();
        assertEq(decrypt(amount, address(escrow), "researcher"), 40 * UNIT);
        _assertAvailable(60 * UNIT);
        bytes4 denied = ICleartextErrors.CleartextErrorUserNotAuthorizedForDecrypt.selector;
        vm.expectRevert(abi.encodeWithSelector(denied, euint64.unwrap(amount), outsider));
        this.readAmount(amount, "outsider");
        vm.expectRevert(abi.encodeWithSelector(denied, euint64.unwrap(amount), triager));
        this.readAmount(amount, "triager");
        vm.expectRevert(abi.encodeWithSelector(denied, euint64.unwrap(budget), researcher));
        this.readAmount(budget, "researcher");
        vm.expectRevert(
            abi.encodeWithSelector(
                ICleartextErrors.CleartextErrorHandleNotAllowedForPublicDecryption.selector, euint64.unwrap(amount)
            )
        );
        this.readPublicAmount(amount);
    }
}
