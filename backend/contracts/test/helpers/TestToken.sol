// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";

/// Local fixture. Normal transfers, balances and permissions come from OpenZeppelin.
contract TestToken is ERC7984, ZamaBscConfig {
    constructor(address holder, uint64 supply) ERC7984("Test USD", "cTEST", "") {
        _mint(holder, FHE.asEuint64(supply));
    }

    // Simulate an atypical token which moves less than requested. The real
    // encrypted balances change by exactly the amount the token reports.
    bool private limited;
    uint64 private limit;

    function limitNextTransfer(uint64 maxAmount) external {
        limited = true;
        limit = maxAmount;
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        if (limited) {
            limited = false;
            amount = FHE.min(amount, limit);
        }
        return super._update(from, to, amount);
    }
}
