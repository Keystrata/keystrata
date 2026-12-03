// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ProtocolToken} from "../src/ProtocolToken.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {ManualPriceOracle} from "../src/oracle/ManualPriceOracle.sol";
import {CreditVault} from "../src/CreditVault.sol";
import {PayoutDistributor} from "../src/PayoutDistributor.sol";
import {WorkerRegistry} from "../src/WorkerRegistry.sol";

/// @notice Local deployment (anvil only). Refuses to run on any other chain.
///         The TimelockController is the treasury and holds admin roles; the deployer keeps operational roles
///         (root poster, slasher, keeper) for local testing.
contract Deploy is Script {
    function run() external {
        require(block.chainid == 31337, "Deploy.s.sol is anvil-only; use DeployMainnet.s.sol for Robinhood Chain");
        uint256 pk = vm.envOr("DEPLOYER_PK", uint256(0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80));
        address deployer = vm.addr(pk);

        vm.startBroadcast(pk);

        address[] memory ops = new address[](1);
        ops[0] = deployer;
        TimelockController timelock = new TimelockController(60, ops, ops, deployer);

        ProtocolToken token = new ProtocolToken("Inference Token", "INFR", 1_000_000_000e18, deployer);
        MockUSDC usdc = new MockUSDC();
        ManualPriceOracle oracle = new ManualPriceOracle(deployer, 50_000, 2_000);
        PayoutDistributor distributor = new PayoutDistributor(deployer, usdc, 60);
        CreditVault vault = new CreditVault(
            deployer, usdc, token, oracle, address(distributor), address(timelock), 7_000, 1 days, 100_000
        );
        WorkerRegistry registry = new WorkerRegistry(deployer, token, 7 days, 0);

        distributor.grantRole(distributor.ROOT_POSTER_ROLE(), deployer);
        registry.grantRole(registry.SLASHER_ROLE(), deployer);

        // hand DEFAULT_ADMIN to the timelock
        bytes32 adminRole = 0x00;
        vault.grantRole(adminRole, address(timelock));
        distributor.grantRole(adminRole, address(timelock));
        registry.grantRole(adminRole, address(timelock));
        oracle.grantRole(adminRole, address(timelock));

        // local convenience: mint test USDC to the first anvil accounts
        usdc.mint(deployer, 1_000_000e6);
        usdc.mint(0x70997970C51812dc3A010C7d01b50e0d17dc79C8, 1_000_000e6);

        vm.stopBroadcast();

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", block.number);
        vm.serializeAddress(o, "timelock", address(timelock));
        vm.serializeAddress(o, "token", address(token));
        vm.serializeAddress(o, "usdc", address(usdc));
        vm.serializeAddress(o, "oracle", address(oracle));
        vm.serializeAddress(o, "distributor", address(distributor));
        vm.serializeAddress(o, "registry", address(registry));
        string memory json = vm.serializeAddress(o, "vault", address(vault));
        vm.writeJson(json, "./deployments/31337.json");
        console2.log("deployed; wrote deployments/31337.json");
    }
}
