// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "./Base.t.sol";
import {CreditVault} from "../src/CreditVault.sol";
import {IPriceOracle} from "../src/oracle/IPriceOracle.sol";
import {ManualPriceOracle} from "../src/oracle/ManualPriceOracle.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract CreditVaultTest is BaseTest {
    bytes32 constant ACC = keccak256("session-secret");

    function test_depositUsdc_splits() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 10e6);
        vm.expectEmit(true, true, true, true);
        emit CreditVault.Deposited(ACC, alice, address(usdc), 10e6, 10e6, 7e6, 3e6, 1);
        vault.depositUsdc(ACC, 10e6);
        vm.stopPrank();
        assertEq(usdc.balanceOf(address(distributor)), 7e6);
        assertEq(usdc.balanceOf(treasury), 3e6);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_depositToken_burnsShare() public {
        uint256 amount = 1_000e18; // $50
        uint256 supplyBefore = token.totalSupply();
        vm.startPrank(alice);
        token.approve(address(vault), amount);
        vault.depositToken(ACC, amount);
        vm.stopPrank();
        assertEq(supplyBefore - token.totalSupply(), 300e18);
        assertEq(token.balanceOf(treasury), 700e18);
        assertEq(token.balanceOf(address(vault)), 0);
    }

    function test_quote() public view {
        assertEq(vault.quoteToken(1e18), PRICE);
    }

    function test_revert_zeroAccount() public {
        vm.prank(alice);
        vm.expectRevert(CreditVault.ZeroAccount.selector);
        vault.depositUsdc(bytes32(0), 1e6);
    }

    function test_revert_belowMinimum() public {
        vm.startPrank(alice);
        usdc.approve(address(vault), 1);
        vm.expectRevert(abi.encodeWithSelector(CreditVault.BelowMinimum.selector, 99_999));
        vault.depositUsdc(ACC, 99_999);
        vm.stopPrank();
    }

    function test_revert_staleOracle() public {
        vm.warp(block.timestamp + 2 days);
        vm.startPrank(alice);
        token.approve(address(vault), 1e18);
        vm.expectRevert();
        vault.depositToken(ACC, 1e18);
        vm.stopPrank();
    }

    function test_pause() public {
        vm.prank(admin);
        vault.pause();
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.depositUsdc(ACC, 1e6);
    }

    function test_onlyAdminSetConfig() public {
        vm.prank(alice);
        vm.expectRevert();
        vault.setConfig(IPriceOracle(address(oracle)), address(distributor), treasury, 5_000, 1 days, 0);
    }

    function test_revert_invalidConfig() public {
        vm.prank(admin);
        vm.expectRevert(CreditVault.InvalidConfig.selector);
        vault.setConfig(IPriceOracle(address(oracle)), address(distributor), treasury, 10_001, 1 days, 0);
    }

    function test_depositUsdcWithPermit() public {
        uint256 pk = 0xA11CE;
        address signer = vm.addr(pk);
        usdc.mint(signer, 5e6);
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                usdc.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                        signer,
                        address(vault),
                        5e6,
                        0,
                        block.timestamp + 1
                    )
                )
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        vm.prank(signer);
        vault.depositUsdcWithPermit(ACC, 5e6, block.timestamp + 1, v, r, s);
        assertEq(usdc.balanceOf(signer), 0);
    }

    /// fuzz: no value is lost or created by the split, the vault keeps nothing
    function testFuzz_usdcSplitConserves(uint256 amount, uint16 bps) public {
        amount = bound(amount, 100_000, 1_000_000e6);
        bps = uint16(bound(bps, 0, 10_000));
        vm.prank(admin);
        vault.setConfig(IPriceOracle(address(oracle)), address(distributor), treasury, bps, 1 days, 100_000);
        vm.startPrank(alice);
        usdc.approve(address(vault), amount);
        vault.depositUsdc(ACC, amount);
        vm.stopPrank();
        assertEq(usdc.balanceOf(address(distributor)) + usdc.balanceOf(treasury), amount);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function testFuzz_tokenSplitConserves(uint256 amount) public {
        amount = bound(amount, 2e18, 10_000_000e18);
        uint256 supplyBefore = token.totalSupply();
        vm.startPrank(alice);
        token.approve(address(vault), amount);
        vault.depositToken(ACC, amount);
        vm.stopPrank();
        uint256 burned = supplyBefore - token.totalSupply();
        assertEq(burned + token.balanceOf(treasury), amount);
        assertEq(token.balanceOf(address(vault)), 0);
    }
}

contract OracleTest is BaseTest {
    function test_changeGuard() public {
        vm.startPrank(admin);
        oracle.setPrice(PRICE * 12 / 10);
        vm.expectRevert();
        oracle.setPrice(PRICE * 2);
        vm.stopPrank();
    }

    function test_onlyKeeper() public {
        vm.prank(alice);
        vm.expectRevert();
        oracle.setPrice(1);
    }

    function test_zeroPrice() public {
        vm.prank(admin);
        vm.expectRevert(ManualPriceOracle.PriceZero.selector);
        oracle.setPrice(0);
    }
}
