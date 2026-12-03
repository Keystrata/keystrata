// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPriceOracle} from "./oracle/IPriceOracle.sol";

/// @title CreditVault
/// @notice Payment entrypoint. Users deposit USDC or the protocol token against an opaque `accountId`
///         (hash of an off-chain session secret or of a SIWE address). The coordinator credits the account
///         after the indexer sees `Deposited`. Funds are split on-chain at deposit time:
///         - USDC:  workerBps -> PayoutDistributor (worker pool), rest -> treasury (buy-back-and-burn reserve)
///         - token: (BPS - workerBps) burned immediately, rest -> treasury
///         The vault never holds a balance after a call returns.
contract CreditVault is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    uint256 public constant BPS = 10_000;

    IERC20 public immutable usdc;
    ERC20Burnable public immutable token;

    IPriceOracle public oracle;
    address public distributor;
    address public treasury;
    uint16 public workerBps;
    uint256 public maxOracleAge;
    uint256 public minDepositMicroUsd;
    uint256 public depositNonce;

    event Deposited(
        bytes32 indexed accountId,
        address indexed payer,
        address indexed asset,
        uint256 amount,
        uint256 usdValueMicro,
        uint256 toWorkers,
        uint256 burnedOrReserved,
        uint256 nonce
    );
    event ConfigUpdated(
        address oracle,
        address distributor,
        address treasury,
        uint16 workerBps,
        uint256 maxOracleAge,
        uint256 minDepositMicroUsd
    );

    error ZeroAccount();
    error BelowMinimum(uint256 usdValueMicro);
    error StaleOracle(uint256 updatedAt);
    error InvalidConfig();

    constructor(
        address admin,
        IERC20 usdc_,
        ERC20Burnable token_,
        IPriceOracle oracle_,
        address distributor_,
        address treasury_,
        uint16 workerBps_,
        uint256 maxOracleAge_,
        uint256 minDepositMicroUsd_
    ) {
        usdc = usdc_;
        token = token_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
        _setConfig(oracle_, distributor_, treasury_, workerBps_, maxOracleAge_, minDepositMicroUsd_);
    }

    // ------------------------------------------------------------------ deposits

    function depositUsdc(bytes32 accountId, uint256 amount) public nonReentrant whenNotPaused {
        if (accountId == bytes32(0)) revert ZeroAccount();
        // USDC has 6 decimals, so amount is already micro-USD
        if (amount < minDepositMicroUsd) revert BelowMinimum(amount);
        uint256 toWorkers = (amount * workerBps) / BPS;
        uint256 reserve = amount - toWorkers;
        usdc.safeTransferFrom(msg.sender, distributor, toWorkers);
        usdc.safeTransferFrom(msg.sender, treasury, reserve);
        emit Deposited(accountId, msg.sender, address(usdc), amount, amount, toWorkers, reserve, ++depositNonce);
    }

    function depositUsdcWithPermit(
        bytes32 accountId,
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        // try/catch: a front-run permit must not grief the deposit
        try IERC20Permit(address(usdc)).permit(msg.sender, address(this), amount, deadline, v, r, s) {} catch {}
        depositUsdc(accountId, amount);
    }

    function depositToken(bytes32 accountId, uint256 amount) public nonReentrant whenNotPaused {
        if (accountId == bytes32(0)) revert ZeroAccount();
        uint256 usdValue = quoteToken(amount);
        if (usdValue < minDepositMicroUsd) revert BelowMinimum(usdValue);
        uint256 burnPart = (amount * (BPS - workerBps)) / BPS;
        uint256 rest = amount - burnPart;
        IERC20(address(token)).safeTransferFrom(msg.sender, address(this), burnPart);
        token.burn(burnPart);
        IERC20(address(token)).safeTransferFrom(msg.sender, treasury, rest);
        // `rest` funds the worker pool off-chain (treasury converts to USDC and tops up the distributor)
        emit Deposited(accountId, msg.sender, address(token), amount, usdValue, rest, burnPart, ++depositNonce);
    }

    function depositTokenWithPermit(
        bytes32 accountId,
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        try IERC20Permit(address(token)).permit(msg.sender, address(this), amount, deadline, v, r, s) {} catch {}
        depositToken(accountId, amount);
    }

    /// @notice micro-USD value of `amount` token units at the oracle price
    function quoteToken(uint256 amount) public view returns (uint256) {
        (uint256 p, uint256 updatedAt) = oracle.price();
        if (block.timestamp - updatedAt > maxOracleAge) revert StaleOracle(updatedAt);
        return (amount * p) / 1e18;
    }

    // ------------------------------------------------------------------ admin

    function setConfig(
        IPriceOracle oracle_,
        address distributor_,
        address treasury_,
        uint16 workerBps_,
        uint256 maxOracleAge_,
        uint256 minDepositMicroUsd_
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setConfig(oracle_, distributor_, treasury_, workerBps_, maxOracleAge_, minDepositMicroUsd_);
    }

    function _setConfig(
        IPriceOracle oracle_,
        address distributor_,
        address treasury_,
        uint16 workerBps_,
        uint256 maxOracleAge_,
        uint256 minDepositMicroUsd_
    ) internal {
        if (
            address(oracle_) == address(0) || distributor_ == address(0) || treasury_ == address(0)
                || workerBps_ > BPS || maxOracleAge_ == 0
        ) revert InvalidConfig();
        oracle = oracle_;
        distributor = distributor_;
        treasury = treasury_;
        workerBps = workerBps_;
        maxOracleAge = maxOracleAge_;
        minDepositMicroUsd = minDepositMicroUsd_;
        emit ConfigUpdated(address(oracle_), distributor_, treasury_, workerBps_, maxOracleAge_, minDepositMicroUsd_);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }
}
