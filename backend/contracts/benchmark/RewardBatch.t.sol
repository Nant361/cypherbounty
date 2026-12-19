// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ProgramEscrow} from "../src/ProgramEscrow.sol";
import {ProgramEscrowV2Test} from "../test/ProgramEscrowV2.t.sol";

/// One burst of already-reserved awards competing for the same pending slot.
contract RewardBatch is ProgramEscrowV2Test {
    uint64 internal constant SIZE = 20;

    function test_ContendedClaims() public {
        _open();
        for (uint256 i = 1; i <= SIZE; ++i) {
            _authorize(bytes32(i), i);
            _reserve(bytes32(i), UNIT);
            _finalize(escrow, SUCCESS);
        }

        uint256 start = vm.unixTime();
        vm.prank(researcher);
        escrow.claim(bytes32(uint256(1)));
        for (uint256 i = 2; i <= SIZE; ++i) {
            vm.expectRevert(ProgramEscrow.Busy.selector);
            vm.prank(researcher);
            escrow.claim(bytes32(i));
            assertTrue(escrow.statusOf(bytes32(i)) == ProgramEscrow.Status.Reserved);
        }
        for (uint256 i = 1; i <= SIZE; ++i) {
            uint256 wait = i == 1 ? 0 : vm.unixTime() - start;
            if (i > 1) {
                vm.prank(researcher);
                escrow.claim(bytes32(i));
            }
            assertEq(escrow.pendingAward(), bytes32(i));
            _finalize(escrow, SUCCESS);
            assertTrue(escrow.statusOf(bytes32(i)) == ProgramEscrow.Status.Paid);
            uint256 elapsed = vm.unixTime() - start;
            emit log_named_uint("waitMs", wait);
            emit log_named_uint("paidMs", elapsed);
        }
        _assertAvailable((100 - SIZE) * UNIT);
        _assertBalances(100 * UNIT, SIZE * UNIT);
    }
}
