// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IPriceOracle} from "./IPriceOracle.sol";

/// @notice Price set by a keeper role, with a per-update max change guard.
/// @dev Placeholder until a DEX TWAP adapter exists on the target chain (see README).
contract ManualPriceOracle is IPriceOracle, AccessControl {
    bytes32 public constant KEEPER_ROLE = keccak256("KEEPER_ROLE");

    uint256 public microUsdPerToken;
    uint256 public updatedAt;
    /// max relative change per update in bps (e.g. 2000 = 20%)
    uint256 public immutable maxChangeBps;

    error PriceZero();
    error ChangeTooLarge(uint256 oldPrice, uint256 newPrice);

    event PriceUpdated(uint256 microUsdPerToken, uint256 at);

    constructor(address admin, uint256 initialPrice, uint256 maxChangeBps_) {
        if (initialPrice == 0) revert PriceZero();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(KEEPER_ROLE, admin);
        microUsdPerToken = initialPrice;
        updatedAt = block.timestamp;
        maxChangeBps = maxChangeBps_;
    }

    function setPrice(uint256 p) external onlyRole(KEEPER_ROLE) {
        if (p == 0) revert PriceZero();
        uint256 old = microUsdPerToken;
        uint256 diff = p > old ? p - old : old - p;
        if (diff * 10_000 > old * maxChangeBps) revert ChangeTooLarge(old, p);
        microUsdPerToken = p;
        updatedAt = block.timestamp;
        emit PriceUpdated(p, block.timestamp);
    }

    function price() external view returns (uint256, uint256) {
        return (microUsdPerToken, updatedAt);
    }
}
