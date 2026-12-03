import { parseAbi } from "viem";

export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

export const vaultAbi = parseAbi([
  "function depositUsdc(bytes32 accountId, uint256 amount)",
  "function depositToken(bytes32 accountId, uint256 amount)",
  "function quoteToken(uint256 amount) view returns (uint256)",
]);

export const distributorAbi = parseAbi([
  "function claim(uint256 epoch, address wallet, uint256 cumulative, bytes32[] proof)",
  "function claimed(address) view returns (uint256)",
  "function isClaimable(uint256 epoch) view returns (bool)",
]);
