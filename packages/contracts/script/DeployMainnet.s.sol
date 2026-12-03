// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ProtocolToken} from "../src/ProtocolToken.sol";
import {ManualPriceOracle} from "../src/oracle/ManualPriceOracle.sol";
import {CreditVault} from "../src/CreditVault.sol";
import {PayoutDistributor} from "../src/PayoutDistributor.sol";
import {WorkerRegistry} from "../src/WorkerRegistry.sol";

/// @notice Robinhood Chain mainnet deployment (chainId 4663). No mock token, no minting of stablecoins.
///
/// The script holds no key. The signer comes from the forge CLI (--ledger, --trezor or --account <keystore>)
/// together with --sender <address>. After setup the deployer keeps NO role on any contract:
///   - TimelockController (proposer/executor = MULTISIG, self-administered) holds DEFAULT_ADMIN everywhere
///     and is the vault treasury (the 30% buy-back-and-burn share lands there).
///   - OPERATOR (the coordinator's hot wallet) gets only ROOT_POSTER, KEEPER and SLASHER.
///   - GUARDIAN gets only the pause roles. Unpausing needs the timelock.
///
/// Required env: MULTISIG, OPERATOR, INITIAL_TOKEN_PRICE_MICRO_USD.
/// Optional env: GUARDIAN (default MULTISIG), STABLECOIN (default official USDG), TIMELOCK_DELAY (default 2 days),
///   CHALLENGE_WINDOW (default 1 day), MAX_ORACLE_AGE (default 1 day), MIN_DEPOSIT_MICRO_USD (default 1 USD),
///   MIN_STAKE (default 0), TOKEN_SUPPLY (default 1e9 tokens, minted to MULTISIG).
contract DeployMainnet is Script {
    uint256 internal constant ROBINHOOD_CHAIN = 4663;
    /// Global Dollar (USDG), from docs.robinhood.com/chain/contracts. 6 decimals, EIP-2612 permit.
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    /// forge's placeholder sender when --sender is missing.
    address internal constant FORGE_DEFAULT_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    struct Cfg {
        address multisig;
        address operator;
        address guardian;
        address stablecoin;
        uint256 timelockDelay;
        uint64 challengeWindow;
        uint256 maxOracleAge;
        uint256 minDeposit;
        uint256 minStake;
        uint256 tokenSupply;
        uint256 initialPrice;
    }

    struct Deployed {
        TimelockController timelock;
        ProtocolToken token;
        ManualPriceOracle oracle;
        PayoutDistributor distributor;
        CreditVault vault;
        WorkerRegistry registry;
    }

    function run() external {
        require(block.chainid == ROBINHOOD_CHAIN, "DeployMainnet: not Robinhood Chain mainnet (4663)");
        Cfg memory c = _config();
        (, address deployer,) = vm.readCallers();
        require(deployer != FORGE_DEFAULT_SENDER, "DeployMainnet: pass --sender <your deployer address>");
        require(deployer != c.multisig && deployer != c.operator && deployer != c.guardian, "DeployMainnet: deployer must be a separate key");

        _checkStablecoin(c.stablecoin);
        if (c.multisig.code.length == 0) console2.log("WARNING: MULTISIG has no code. Use a Safe, not an EOA.");

        vm.startBroadcast();
        Deployed memory d = _deploy(c, deployer);
        _wireRoles(c, d, deployer);
        vm.stopBroadcast();

        _assertRoles(c, d, deployer);
        _write(c, d);
    }

    function _config() internal view returns (Cfg memory c) {
        c.multisig = vm.envAddress("MULTISIG");
        c.operator = vm.envAddress("OPERATOR");
        c.guardian = vm.envOr("GUARDIAN", c.multisig);
        c.stablecoin = vm.envOr("STABLECOIN", USDG);
        c.timelockDelay = vm.envOr("TIMELOCK_DELAY", uint256(2 days));
        c.challengeWindow = uint64(vm.envOr("CHALLENGE_WINDOW", uint256(1 days)));
        c.maxOracleAge = vm.envOr("MAX_ORACLE_AGE", uint256(1 days));
        c.minDeposit = vm.envOr("MIN_DEPOSIT_MICRO_USD", uint256(1_000_000));
        c.minStake = vm.envOr("MIN_STAKE", uint256(0));
        c.tokenSupply = vm.envOr("TOKEN_SUPPLY", uint256(1_000_000_000e18));
        c.initialPrice = vm.envUint("INITIAL_TOKEN_PRICE_MICRO_USD");

        require(c.multisig != address(0) && c.operator != address(0) && c.guardian != address(0), "DeployMainnet: zero address");
        require(c.operator != c.multisig, "DeployMainnet: OPERATOR must not be the MULTISIG");
        require(c.timelockDelay >= 1 days, "DeployMainnet: TIMELOCK_DELAY below 1 day");
        require(c.challengeWindow >= 1 hours, "DeployMainnet: CHALLENGE_WINDOW below 1 hour");
        require(c.initialPrice > 0, "DeployMainnet: INITIAL_TOKEN_PRICE_MICRO_USD is 0");
        if (c.stablecoin != USDG) console2.log("WARNING: STABLECOIN is not the official USDG address");
    }

    /// The vault counts one stablecoin base unit as one micro-USD, so the token must have 6 decimals.
    function _checkStablecoin(address s) internal view {
        require(s.code.length > 0, "DeployMainnet: STABLECOIN has no code on this chain");
        require(IERC20Metadata(s).decimals() == 6, "DeployMainnet: STABLECOIN must have 6 decimals");
        console2.log("stablecoin", IERC20Metadata(s).symbol(), s);
    }

    function _deploy(Cfg memory c, address deployer) internal returns (Deployed memory d) {
        address[] memory gov = new address[](1);
        gov[0] = c.multisig;
        // admin = address(0): the timelock administers itself; role changes go through a delayed proposal.
        d.timelock = new TimelockController(c.timelockDelay, gov, gov, address(0));
        d.token = new ProtocolToken("Inference Token", "INFR", c.tokenSupply, c.multisig);
        d.oracle = new ManualPriceOracle(deployer, c.initialPrice, 2_000);
        d.distributor = new PayoutDistributor(deployer, IERC20(c.stablecoin), c.challengeWindow);
        d.vault = new CreditVault(
            deployer,
            IERC20(c.stablecoin),
            d.token,
            d.oracle,
            address(d.distributor),
            address(d.timelock),
            7_000,
            c.maxOracleAge,
            c.minDeposit
        );
        d.registry = new WorkerRegistry(deployer, d.token, 7 days, c.minStake);
    }

    function _wireRoles(Cfg memory c, Deployed memory d, address deployer) internal {
        bytes32 admin = 0x00;
        address tl = address(d.timelock);

        // operational roles
        d.distributor.grantRole(d.distributor.ROOT_POSTER_ROLE(), c.operator);
        d.oracle.grantRole(d.oracle.KEEPER_ROLE(), c.operator);
        d.registry.grantRole(d.registry.SLASHER_ROLE(), c.operator);
        // pause roles
        d.vault.grantRole(d.vault.PAUSER_ROLE(), c.guardian);
        d.distributor.grantRole(d.distributor.GUARDIAN_ROLE(), c.guardian);
        // admin to the timelock
        d.vault.grantRole(admin, tl);
        d.distributor.grantRole(admin, tl);
        d.registry.grantRole(admin, tl);
        d.oracle.grantRole(admin, tl);

        // the deployer drops every role it received in the constructors
        d.oracle.renounceRole(d.oracle.KEEPER_ROLE(), deployer);
        d.vault.renounceRole(d.vault.PAUSER_ROLE(), deployer);
        d.distributor.renounceRole(d.distributor.GUARDIAN_ROLE(), deployer);
        d.vault.renounceRole(admin, deployer);
        d.distributor.renounceRole(admin, deployer);
        d.registry.renounceRole(admin, deployer);
        d.oracle.renounceRole(admin, deployer);
    }

    function _assertRoles(Cfg memory c, Deployed memory d, address deployer) internal view {
        address[4] memory acl = [address(d.vault), address(d.distributor), address(d.registry), address(d.oracle)];
        bytes32[5] memory roles = [
            bytes32(0x00),
            d.vault.PAUSER_ROLE(),
            d.distributor.GUARDIAN_ROLE(),
            d.distributor.ROOT_POSTER_ROLE(),
            d.oracle.KEEPER_ROLE()
        ];
        for (uint256 i; i < acl.length; i++) {
            require(IAccessControl(acl[i]).hasRole(0x00, address(d.timelock)), "DeployMainnet: timelock is not admin");
            for (uint256 j; j < roles.length; j++) {
                require(!IAccessControl(acl[i]).hasRole(roles[j], deployer), "DeployMainnet: deployer kept a role");
            }
        }
        require(d.registry.hasRole(d.registry.SLASHER_ROLE(), c.operator), "DeployMainnet: slasher missing");
        require(!d.registry.hasRole(d.registry.SLASHER_ROLE(), deployer), "DeployMainnet: deployer kept slasher");
        require(d.token.balanceOf(c.multisig) == c.tokenSupply, "DeployMainnet: supply not at multisig");
        require(address(d.vault.usdc()) == c.stablecoin, "DeployMainnet: vault stablecoin mismatch");
    }

    /// On Arbitrum Orbit chains `block.number` is the L1 block number. The deposit watcher scans L2 logs,
    /// so the start block must come from the ArbSys precompile.
    function _l2BlockNumber() internal view returns (uint256) {
        (bool ok, bytes memory out) = address(0x64).staticcall(abi.encodeWithSignature("arbBlockNumber()"));
        require(ok && out.length == 32, "DeployMainnet: ArbSys.arbBlockNumber() unavailable");
        return abi.decode(out, (uint256));
    }

    function _write(Cfg memory c, Deployed memory d) internal {
        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "startBlock", _l2BlockNumber());
        vm.serializeAddress(o, "multisig", c.multisig);
        vm.serializeAddress(o, "operator", c.operator);
        vm.serializeAddress(o, "guardian", c.guardian);
        vm.serializeAddress(o, "timelock", address(d.timelock));
        vm.serializeAddress(o, "token", address(d.token));
        vm.serializeAddress(o, "usdc", c.stablecoin);
        vm.serializeAddress(o, "oracle", address(d.oracle));
        vm.serializeAddress(o, "distributor", address(d.distributor));
        vm.serializeAddress(o, "registry", address(d.registry));
        string memory json = vm.serializeAddress(o, "vault", address(d.vault));
        // A simulation (no --broadcast) must not look like a real deployment to the coordinator or the web app.
        bool live = vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        string memory path = vm.envOr("DEPLOYMENTS_OUT", string(live ? "./deployments/4663.json" : "./deployments/4663.dry-run.json"));
        vm.writeJson(json, path);
        console2.log("wrote", path);
    }
}
