// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {ProgramEscrow} from "../src/ProgramEscrow.sol";
import {ProgramEscrowV2} from "../src/ProgramEscrowV2.sol";

interface IMockUSDC is IERC20 {
    function mint(address account, uint256 amount) external;
}

/// @dev Uses the actual testnet token bytecode and storage on a local fork.
/// FHEVM execution and KMS are simulated by Zama's Foundry library. Nothing is broadcast.
contract BscTokenTest is TestFhevm {
    IMockUSDC constant USDC = IMockUSDC(0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC);
    IERC7984 constant TOKEN = IERC7984(0xbD875FBC6048461f703691793049Da082CeF9e78);
    uint64 constant UNIT = 1_000_000;
    address owner;
    address triager;
    address recipient;
    uint256 key;
    ProgramEscrow vault;

    function setUp() public override {
        fhevm.createSelectFork(getFhevmChain("testnet", "bnb_smart_chain_testnet"));
        assertEq(block.chainid, 97);
        owner = makeAddr("fork-owner");
        triager = makeAddr("fork-triager");
        (recipient, key) = makeAddrAndKey("fork-recipient");
        assertEq(TOKEN.decimals(), 6);
        assertEq(IERC7984ERC20Wrapper(address(TOKEN)).underlying(), address(USDC));
        assertEq(IERC7984ERC20Wrapper(address(TOKEN)).rate(), 1);
        // The simulator cannot evaluate a pre-fork encrypted supply. At a 1:1
        // rate the wrapper's public backing is a conservative upper bound,
        // sufficient for checking headroom for this local mint. We do not
        // assume a value for ANY holder's balance or assert historical supply.
        uint256 backing = USDC.balanceOf(address(TOKEN));
        assertLe(backing, type(uint64).max - 100 * UNIT);
        forkUnknown(TOKEN.confidentialTotalSupply(), uint64(backing));
        vm.startPrank(owner);
        vault = _program();
        USDC.mint(owner, 100 * UNIT);
        USDC.approve(address(TOKEN), 100 * UNIT);
        IERC7984ERC20Wrapper(address(TOKEN)).wrap(owner, 100 * UNIT);
        TOKEN.setOperator(address(vault), uint48(block.timestamp + 1 hours));
        vm.stopPrank();
    }

    function _program() internal virtual returns (ProgramEscrow) {
        return new ProgramEscrow(address(TOKEN), triager, 100 * UNIT, 1 days, keccak256("fork-policy"));
    }

    function _finish(uint8 expected) private {
        (uint8 result, bytes memory proof) = decryptPublicWithSignatures(vault.resultHandle());
        assertEq(result, expected);
        vault.finalize(vault.pendingId(), result, proof);
    }

    function _fund(uint64 value, uint8 expected) private {
        (externalEuint64 input, bytes memory proof) = encryptUint64(value, address(vault), owner);
        vm.prank(owner);
        vault.fund(input, proof);
        _finish(expected);
    }

    function _reserve(bytes32 ref, uint256 nonce, uint64 requested, uint8 expected) private {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, vault.consentDigest(ref, recipient, nonce, deadline));
        vm.prank(triager);
        vault.authorizeAward(ref, recipient, nonce, deadline, abi.encodePacked(r, s, v));
        _attempt(ref, requested, expected);
    }

    function _attempt(bytes32 ref, uint64 requested, uint8 expected) private {
        (externalEuint64 input, bytes memory proof) = encryptUint64(requested, address(vault), owner);
        vm.prank(owner);
        vault.reserve(ref, input, proof);
        _finish(expected);
    }

    function test_sponsorTokenRoundTrip() external {
        _fund(101 * UNIT, 0);
        assertTrue(vault.phase() == ProgramEscrow.Phase.Draft);
        _fund(100 * UNIT, 1);
        bytes32 ref = keccak256("fork-reference");
        _reserve(ref, 1, 40 * UNIT, 1);
        assertEq(decrypt(vault.available(), address(vault), "fork-owner"), 60 * UNIT);
        vm.prank(recipient);
        vault.claim(ref);
        _finish(1);
        assertEq(decrypt(TOKEN.confidentialBalanceOf(recipient), address(TOKEN), "fork-recipient"), 40 * UNIT);

        bytes32 revised = keccak256("second-reference");
        _reserve(revised, 2, 70 * UNIT, 0);
        assertTrue(vault.statusOf(revised) == ProgramEscrow.Status.NeedsRevision);
        assertEq(decrypt(vault.available(), address(vault), "fork-owner"), 60 * UNIT);
        _attempt(revised, UNIT, 1);
        assertTrue(vault.statusOf(revised) == ProgramEscrow.Status.Reserved);
        assertEq(decrypt(vault.awardAmount(revised), address(vault), "fork-recipient"), UNIT);
        vm.prank(recipient);
        vault.claim(revised);
        _finish(1);
        assertTrue(vault.statusOf(revised) == ProgramEscrow.Status.Paid);
        assertEq(decrypt(TOKEN.confidentialBalanceOf(recipient), address(TOKEN), "fork-recipient"), 41 * UNIT);
        assertEq(decrypt(vault.available(), address(vault), "fork-owner"), 59 * UNIT);
        vm.prank(owner);
        vault.closeIntake();
        vm.warp(vault.refundAfter());
        vm.prank(owner);
        vault.refundAvailable();
        _finish(1);
        assertEq(decrypt(TOKEN.confidentialBalanceOf(owner), address(TOKEN), "fork-owner"), 59 * UNIT);
    }
}

contract BscTokenV2Test is BscTokenTest {
    function _program() internal override returns (ProgramEscrow) {
        return ProgramEscrow(
            address(new ProgramEscrowV2(address(TOKEN), triager, 100 * UNIT, 1 days, keccak256("fork-policy")))
        );
    }
}
