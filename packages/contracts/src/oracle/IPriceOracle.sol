// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IPriceOracle {
    /// @return microUsdPerToken USD price of 1 whole token (1e18 units), scaled by 1e6
    /// @return updatedAt timestamp of the observation
    function price() external view returns (uint256 microUsdPerToken, uint256 updatedAt);
}
