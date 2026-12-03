// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ProtocolToken} from "../src/ProtocolToken.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {ManualPriceOracle} from "../src/oracle/ManualPriceOracle.sol";
import {CreditVault} from "../src/CreditVault.sol";
import {PayoutDistributor} from "../src/PayoutDistributor.sol";
import {WorkerRegistry} from "../src/WorkerRegistry.sol";

abstract contract BaseTest is Test {
    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    ProtocolToken token;
    MockUSDC usdc;
    ManualPriceOracle oracle;
    CreditVault vault;
    PayoutDistributor distributor;
    WorkerRegistry registry;

    uint256 constant SUPPLY = 1_000_000_000e18;
    uint256 constant PRICE = 50_000; // $0.05 per token, micro-USD

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        token = new ProtocolToken("Test Token", "TEST", SUPPLY, admin);
        usdc = new MockUSDC();
        oracle = new ManualPriceOracle(admin, PRICE, 2_000);
        distributor = new PayoutDistributor(admin, usdc, 1 hours);
        vault = new CreditVault(admin, usdc, token, oracle, address(distributor), treasury, 7_000, 1 days, 100_000);
        registry = new WorkerRegistry(admin, token, 7 days, 0);

        vm.startPrank(admin);
        distributor.grantRole(distributor.ROOT_POSTER_ROLE(), admin);
        registry.grantRole(registry.SLASHER_ROLE(), admin);
        token.transfer(alice, 10_000_000e18);
        token.transfer(bob, 10_000_000e18);
        vm.stopPrank();
        usdc.mint(alice, 1_000_000e6);
        usdc.mint(bob, 1_000_000e6);
    }
}
