// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "./Base.t.sol";
import {CreditVault} from "../src/CreditVault.sol";
import {ProtocolToken} from "../src/ProtocolToken.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";

contract VaultHandler is Test {
    CreditVault vault;
    MockUSDC usdc;
    ProtocolToken token;
    address payer;
    uint256 public usdcIn;
    uint256 public tokenIn;

    constructor(CreditVault v, MockUSDC u, ProtocolToken t, address p) {
        vault = v;
        usdc = u;
        token = t;
        payer = p;
    }

    function depositUsdc(uint256 amount, bytes32 acc) external {
        amount = bound(amount, 100_000, 10_000e6);
        if (acc == bytes32(0)) acc = bytes32(uint256(1));
        usdc.mint(payer, amount);
        vm.startPrank(payer);
        usdc.approve(address(vault), amount);
        vault.depositUsdc(acc, amount);
        vm.stopPrank();
        usdcIn += amount;
    }

    function depositToken(uint256 amount, bytes32 acc) external {
        amount = bound(amount, 2e18, 100_000e18);
        if (acc == bytes32(0)) acc = bytes32(uint256(1));
        if (token.balanceOf(payer) < amount) return;
        vm.startPrank(payer);
        token.approve(address(vault), amount);
        vault.depositToken(acc, amount);
        vm.stopPrank();
        tokenIn += amount;
    }
}

contract VaultInvariantTest is BaseTest {
    VaultHandler handler;
    uint256 supply0;

    function setUp() public override {
        super.setUp();
        handler = new VaultHandler(vault, usdc, token, alice);
        supply0 = token.totalSupply();
        targetContract(address(handler));
    }

    function invariant_vaultHoldsNothing() public view {
        assertEq(usdc.balanceOf(address(vault)), 0);
        assertEq(token.balanceOf(address(vault)), 0);
    }

    function invariant_usdcConserved() public view {
        assertEq(usdc.balanceOf(address(distributor)) + usdc.balanceOf(treasury), handler.usdcIn());
    }

    function invariant_tokenConserved() public view {
        uint256 burned = supply0 - token.totalSupply();
        assertEq(burned + token.balanceOf(treasury), handler.tokenIn());
    }
}
