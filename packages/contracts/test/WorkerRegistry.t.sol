// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "./Base.t.sol";
import {WorkerRegistry} from "../src/WorkerRegistry.sol";

contract WorkerRegistryTest is BaseTest {
    bytes32 constant KEY = keccak256("worker-pubkey");

    function _stake(address who, uint256 amt) internal {
        vm.startPrank(who);
        token.approve(address(registry), amt);
        registry.stake(amt);
        vm.stopPrank();
    }

    function test_registerAndActive() public {
        vm.prank(alice);
        registry.registerKey(KEY, "ipfs://meta");
        assertTrue(registry.isActiveKey(KEY));
        vm.prank(bob);
        vm.expectRevert(WorkerRegistry.KeyTaken.selector);
        registry.registerKey(KEY, "");
    }

    function test_minStakeEnforced() public {
        vm.prank(admin);
        registry.setMinStake(100e18);
        vm.prank(alice);
        vm.expectRevert(WorkerRegistry.InsufficientStake.selector);
        registry.registerKey(KEY, "");
        _stake(alice, 100e18);
        vm.prank(alice);
        registry.registerKey(KEY, "");
        assertTrue(registry.isActiveKey(KEY));
    }

    function test_unstakeCooldown() public {
        _stake(alice, 50e18);
        vm.startPrank(alice);
        registry.requestUnstake(50e18);
        vm.expectRevert();
        registry.withdrawUnstaked();
        vm.warp(block.timestamp + 7 days);
        uint256 before = token.balanceOf(alice);
        registry.withdrawUnstaked();
        assertEq(token.balanceOf(alice) - before, 50e18);
        vm.stopPrank();
    }

    function test_slashBurnsAndBans() public {
        _stake(alice, 50e18);
        vm.prank(alice);
        registry.requestUnstake(20e18);
        uint256 supply = token.totalSupply();
        vm.prank(admin);
        registry.slash(alice, 40e18, keccak256("bad output"), true);
        assertEq(supply - token.totalSupply(), 40e18);
        (uint256 st, uint256 pending,, bool banned) = registry.operators(alice);
        assertEq(st, 0);
        assertEq(pending, 10e18);
        assertTrue(banned);
        vm.prank(alice);
        vm.expectRevert(WorkerRegistry.Banned.selector);
        registry.registerKey(KEY, "");
    }

    function test_onlySlasher() public {
        vm.prank(alice);
        vm.expectRevert();
        registry.slash(bob, 1, bytes32(0), false);
    }

    function test_revoke() public {
        vm.startPrank(alice);
        registry.registerKey(KEY, "");
        registry.revokeKey(KEY);
        vm.stopPrank();
        assertFalse(registry.isActiveKey(KEY));
    }
}
