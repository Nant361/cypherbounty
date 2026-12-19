// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {euint8} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ProgramEscrow} from "../src/ProgramEscrow.sol";

interface TestAsset is IERC20 {
    function mint(address account, uint256 amount) external;
}

/// @dev Unlike BscToken.t.sol, this fork keeps the original input verifier, executor and ACL.
/// The off-chain coprocessor never sees local events. Only check proof acceptance and
/// creation of a pending operation, not decryption of local results.
contract InputProofTest is Test {
    function test_SdkProofAcceptedOnBscFork() public {
        vm.createSelectFork("bnb_smart_chain_testnet");
        assertEq(block.chainid, 97);
        address owner = vm.envAddress("CB_TEST_ACCOUNT");
        address expected = vm.envAddress("CB_TEST_VAULT");
        IERC7984ERC20Wrapper token = IERC7984ERC20Wrapper(0xbD875FBC6048461f703691793049Da082CeF9e78);
        TestAsset underlying = TestAsset(token.underlying());
        vm.startPrank(owner);
        ProgramEscrow vault = new ProgramEscrow(address(token), makeAddr("triager"), 100e6, 1 days, keccak256("demo"));
        assertEq(address(vault), expected);
        underlying.mint(owner, 2e6);
        underlying.approve(address(token), 2e6);
        token.wrap(owner, 2e6);
        token.setOperator(address(vault), uint48(block.timestamp + 1 hours));
        assertEq(vault.consentDigest(bytes32(uint256(1)), owner, 1, 1_900_000_000), vm.envBytes32("CB_TEST_DIGEST"));
        bytes memory callData = vm.envBytes("CB_TEST_CALL");
        assertEq(bytes4(callData), ProgramEscrow.fund.selector);
        (bool success, bytes memory errorData) = address(vault).call(callData);
        if (!success) {
            assembly ("memory-safe") {
                revert(add(errorData, 32), mload(errorData))
            }
        }
        vm.stopPrank();

        assertEq(vault.pendingId(), 1);
        assertTrue(vault.pendingOperation() == ProgramEscrow.Operation.Fund);
        assertNotEq(euint8.unwrap(vault.resultHandle()), bytes32(0));
        assertTrue(vault.phase() == ProgramEscrow.Phase.Draft);
    }
}
