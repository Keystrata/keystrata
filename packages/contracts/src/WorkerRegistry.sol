// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title WorkerRegistry
/// @notice On-chain anchor for worker identity and stake. A wallet registers worker key hashes and may stake the
///         protocol token. Unstaking has a cooldown so a slash can still land. Slashed stake is burned.
contract WorkerRegistry is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant SLASHER_ROLE = keccak256("SLASHER_ROLE");

    struct Operator {
        uint256 stake;
        uint256 pendingUnstake;
        uint64 unlockAt;
        bool banned;
    }

    ERC20Burnable public immutable token;
    uint64 public immutable unstakeCooldown;
    uint256 public minStake;

    mapping(address wallet => Operator) public operators;
    /// worker key hash => owning wallet
    mapping(bytes32 keyHash => address) public keyOwner;

    event WorkerKeyRegistered(address indexed wallet, bytes32 indexed keyHash, string metadataURI);
    event WorkerKeyRevoked(address indexed wallet, bytes32 indexed keyHash);
    event Staked(address indexed wallet, uint256 amount, uint256 total);
    event UnstakeRequested(address indexed wallet, uint256 amount, uint64 unlockAt);
    event Unstaked(address indexed wallet, uint256 amount);
    event Slashed(address indexed wallet, uint256 amount, bytes32 reasonHash, bool banned);
    event MinStakeUpdated(uint256 minStake);

    error KeyTaken();
    error NotKeyOwner();
    error InsufficientStake();
    error Banned();
    error Locked(uint64 unlockAt);
    error NothingPending();

    constructor(address admin, ERC20Burnable token_, uint64 unstakeCooldown_, uint256 minStake_) {
        token = token_;
        unstakeCooldown = unstakeCooldown_;
        minStake = minStake_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function registerKey(bytes32 keyHash, string calldata metadataURI) external {
        Operator storage op = operators[msg.sender];
        if (op.banned) revert Banned();
        if (op.stake < minStake) revert InsufficientStake();
        if (keyOwner[keyHash] != address(0)) revert KeyTaken();
        keyOwner[keyHash] = msg.sender;
        emit WorkerKeyRegistered(msg.sender, keyHash, metadataURI);
    }

    function revokeKey(bytes32 keyHash) external {
        if (keyOwner[keyHash] != msg.sender) revert NotKeyOwner();
        delete keyOwner[keyHash];
        emit WorkerKeyRevoked(msg.sender, keyHash);
    }

    function stake(uint256 amount) external nonReentrant {
        Operator storage op = operators[msg.sender];
        if (op.banned) revert Banned();
        IERC20(address(token)).safeTransferFrom(msg.sender, address(this), amount);
        op.stake += amount;
        emit Staked(msg.sender, amount, op.stake);
    }

    function requestUnstake(uint256 amount) external {
        Operator storage op = operators[msg.sender];
        if (amount > op.stake) revert InsufficientStake();
        op.stake -= amount;
        op.pendingUnstake += amount;
        op.unlockAt = uint64(block.timestamp) + unstakeCooldown;
        emit UnstakeRequested(msg.sender, amount, op.unlockAt);
    }

    function withdrawUnstaked() external nonReentrant {
        Operator storage op = operators[msg.sender];
        uint256 amount = op.pendingUnstake;
        if (amount == 0) revert NothingPending();
        if (block.timestamp < op.unlockAt) revert Locked(op.unlockAt);
        op.pendingUnstake = 0;
        IERC20(address(token)).safeTransfer(msg.sender, amount);
        emit Unstaked(msg.sender, amount);
    }

    /// @notice Slash from active stake first, then from pending unstake. Slashed tokens are burned.
    function slash(address wallet, uint256 amount, bytes32 reasonHash, bool ban) external onlyRole(SLASHER_ROLE) {
        Operator storage op = operators[wallet];
        uint256 fromStake = amount > op.stake ? op.stake : amount;
        op.stake -= fromStake;
        uint256 rest = amount - fromStake;
        uint256 fromPending = rest > op.pendingUnstake ? op.pendingUnstake : rest;
        op.pendingUnstake -= fromPending;
        uint256 total = fromStake + fromPending;
        if (ban) op.banned = true;
        if (total > 0) token.burn(total);
        emit Slashed(wallet, total, reasonHash, ban);
    }

    function setMinStake(uint256 m) external onlyRole(DEFAULT_ADMIN_ROLE) {
        minStake = m;
        emit MinStakeUpdated(m);
    }

    function isActiveKey(bytes32 keyHash) external view returns (bool) {
        address w = keyOwner[keyHash];
        return w != address(0) && !operators[w].banned && operators[w].stake >= minStake;
    }
}
