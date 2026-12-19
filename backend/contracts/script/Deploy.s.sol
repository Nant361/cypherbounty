// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, VmSafe} from "forge-std/Script.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {ProgramEscrow} from "../src/ProgramEscrow.sol";

/// @notice Deploy one BSC testnet program. Supply the sponsor with Forge's --sender.
contract Deploy is Script {
    address internal constant C_USDC = 0xbD875FBC6048461f703691793049Da082CeF9e78;
    address internal constant USDC = 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC;

    /// @dev This entry point is exclusively for the synthetic rehearsal.
    function dryRun() external returns (ProgramEscrow) {
        require(vm.isContext(VmSafe.ForgeContext.ScriptDryRun), "Simulation only");
        return
            run(address(0x2222222222222222222222222222222222222222), 100_000_000, 2 days, keccak256("demo-policy-v1"));
    }

    /// @param maxReward Maximum amount in raw units (10^6 per cUSDCMock).
    /// @param settlementWindow Review period in seconds after closing intake.
    function run(address triager, uint64 maxReward, uint48 settlementWindow, bytes32 policyHash)
        public
        returns (ProgramEscrow escrow)
    {
        require(block.chainid == 97, "BSC testnet only");
        IERC7984ERC20Wrapper token = IERC7984ERC20Wrapper(C_USDC);
        require(token.supportsInterface(type(IERC7984).interfaceId), "ERC-7984 unavailable");
        require(token.decimals() == 6 && keccak256(bytes(token.symbol())) == keccak256("cUSDCMock"), "Unexpected token");
        require(token.underlying() == USDC && token.rate() == 1, "Unexpected wrapper configuration");

        vm.startBroadcast(msg.sender);
        escrow = new ProgramEscrow(C_USDC, triager, maxReward, settlementWindow, policyHash);
        vm.stopBroadcast();
        require(escrow.owner() == msg.sender && address(escrow.token()) == C_USDC, "Program configuration mismatch");
    }
}
