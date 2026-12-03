// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PayoutDistributor
/// @notice Pull-based worker payouts in USDC. The coordinator posts a Merkle root of cumulative earnings per
///         wallet each epoch. A root becomes claimable only after `challengeWindow`, and during that window a
///         GUARDIAN can veto it. Leaf = keccak256(bytes.concat(keccak256(abi.encode(wallet, cumulativeAmount)))).
contract PayoutDistributor is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant ROOT_POSTER_ROLE = keccak256("ROOT_POSTER_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");

    struct Root {
        bytes32 root;
        uint64 postedAt;
        bool vetoed;
        uint256 totalCumulative;
    }

    IERC20 public immutable usdc;
    uint64 public immutable challengeWindow;

    uint256 public latestEpoch;
    mapping(uint256 epoch => Root) public roots;
    mapping(address wallet => uint256) public claimed;

    event RootPosted(uint256 indexed epoch, bytes32 root, uint256 totalCumulative);
    event RootVetoed(uint256 indexed epoch);
    event Claimed(address indexed wallet, uint256 indexed epoch, uint256 amount, uint256 cumulative);

    error EpochNotIncreasing();
    error UnknownRoot();
    error ChallengeOver();
    error RootInChallenge();
    error RootIsVetoed();
    error InvalidProof();
    error NothingToClaim();

    constructor(address admin, IERC20 usdc_, uint64 challengeWindow_) {
        usdc = usdc_;
        challengeWindow = challengeWindow_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, admin);
    }

    function postRoot(uint256 epoch, bytes32 root, uint256 totalCumulative) external onlyRole(ROOT_POSTER_ROLE) {
        if (epoch <= latestEpoch) revert EpochNotIncreasing();
        latestEpoch = epoch;
        roots[epoch] = Root(root, uint64(block.timestamp), false, totalCumulative);
        emit RootPosted(epoch, root, totalCumulative);
    }

    function veto(uint256 epoch) external onlyRole(GUARDIAN_ROLE) {
        Root storage r = roots[epoch];
        if (r.root == bytes32(0)) revert UnknownRoot();
        if (block.timestamp >= r.postedAt + challengeWindow) revert ChallengeOver();
        r.vetoed = true;
        emit RootVetoed(epoch);
    }

    function isClaimable(uint256 epoch) public view returns (bool) {
        Root storage r = roots[epoch];
        return r.root != bytes32(0) && !r.vetoed && block.timestamp >= r.postedAt + challengeWindow;
    }

    /// @notice Anyone may submit; funds always go to `wallet` from the leaf.
    function claim(uint256 epoch, address wallet, uint256 cumulative, bytes32[] calldata proof)
        external
        nonReentrant
        whenNotPaused
    {
        Root storage r = roots[epoch];
        if (r.root == bytes32(0)) revert UnknownRoot();
        if (r.vetoed) revert RootIsVetoed();
        if (block.timestamp < r.postedAt + challengeWindow) revert RootInChallenge();
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(wallet, cumulative))));
        if (!MerkleProof.verifyCalldata(proof, r.root, leaf)) revert InvalidProof();
        uint256 already = claimed[wallet];
        if (cumulative <= already) revert NothingToClaim();
        uint256 amount = cumulative - already;
        claimed[wallet] = cumulative;
        usdc.safeTransfer(wallet, amount);
        emit Claimed(wallet, epoch, amount, cumulative);
    }

    function pause() external onlyRole(GUARDIAN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }
}
