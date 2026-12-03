// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "./Base.t.sol";
import {PayoutDistributor} from "../src/PayoutDistributor.sol";

contract PayoutDistributorTest is BaseTest {
    function _leaf(address w, uint256 c) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(w, c))));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _fund(uint256 amount) internal {
        usdc.mint(address(distributor), amount);
    }

    function _post(uint256 epoch, uint256 a, uint256 b) internal returns (bytes32 la, bytes32 lb) {
        la = _leaf(alice, a);
        lb = _leaf(bob, b);
        vm.prank(admin);
        distributor.postRoot(epoch, _pair(la, lb), a + b);
    }

    function test_claimAfterWindow() public {
        _fund(100e6);
        (, bytes32 lb) = _post(1, 30e6, 20e6);
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = lb;

        vm.expectRevert(PayoutDistributor.RootInChallenge.selector);
        distributor.claim(1, alice, 30e6, proof);

        vm.warp(block.timestamp + 1 hours);
        vm.prank(bob); // anyone can submit; funds go to alice
        distributor.claim(1, alice, 30e6, proof);
        assertEq(usdc.balanceOf(alice), 1_000_000e6 + 30e6);

        vm.expectRevert(PayoutDistributor.NothingToClaim.selector);
        distributor.claim(1, alice, 30e6, proof);
    }

    function test_cumulativeAcrossEpochs() public {
        _fund(100e6);
        (, bytes32 lb1) = _post(1, 30e6, 20e6);
        vm.warp(block.timestamp + 1 hours);
        bytes32[] memory p = new bytes32[](1);
        p[0] = lb1;
        distributor.claim(1, alice, 30e6, p);

        (, bytes32 lb2) = _post(2, 45e6, 20e6);
        vm.warp(block.timestamp + 1 hours);
        p[0] = lb2;
        distributor.claim(2, alice, 45e6, p);
        assertEq(distributor.claimed(alice), 45e6);
        assertEq(usdc.balanceOf(alice), 1_000_000e6 + 45e6);
    }

    function test_invalidProof() public {
        _fund(100e6);
        (, bytes32 lb) = _post(1, 30e6, 20e6);
        vm.warp(block.timestamp + 1 hours);
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = lb;
        vm.expectRevert(PayoutDistributor.InvalidProof.selector);
        distributor.claim(1, alice, 31e6, proof);
    }

    function test_veto() public {
        _fund(100e6);
        (, bytes32 lb) = _post(1, 30e6, 20e6);
        vm.prank(admin);
        distributor.veto(1);
        vm.warp(block.timestamp + 1 hours);
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = lb;
        vm.expectRevert(PayoutDistributor.RootIsVetoed.selector);
        distributor.claim(1, alice, 30e6, proof);
    }

    function test_vetoAfterWindowFails() public {
        _post(1, 1, 1);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(admin);
        vm.expectRevert(PayoutDistributor.ChallengeOver.selector);
        distributor.veto(1);
    }

    function test_epochMustIncrease() public {
        _post(2, 1, 1);
        vm.prank(admin);
        vm.expectRevert(PayoutDistributor.EpochNotIncreasing.selector);
        distributor.postRoot(1, bytes32(uint256(1)), 0);
    }

    function test_onlyPoster() public {
        vm.prank(alice);
        vm.expectRevert();
        distributor.postRoot(1, bytes32(uint256(1)), 0);
    }
}
