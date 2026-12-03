export const CreditVaultAbi = [
  {
    type: "event",
    name: "Deposited",
    inputs: [
      { name: "accountId", type: "bytes32", indexed: true },
      { name: "payer", type: "address", indexed: true },
      { name: "asset", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "usdValueMicro", type: "uint256", indexed: false },
      { name: "toWorkers", type: "uint256", indexed: false },
      { name: "burnedOrReserved", type: "uint256", indexed: false },
      { name: "nonce", type: "uint256", indexed: false },
    ],
  },
] as const;

export const PayoutDistributorAbi = [
  {
    type: "event",
    name: "RootPosted",
    inputs: [
      { name: "epoch", type: "uint256", indexed: true },
      { name: "root", type: "bytes32", indexed: false },
      { name: "totalCumulative", type: "uint256", indexed: false },
    ],
  },
  { type: "event", name: "RootVetoed", inputs: [{ name: "epoch", type: "uint256", indexed: true }] },
  {
    type: "event",
    name: "Claimed",
    inputs: [
      { name: "wallet", type: "address", indexed: true },
      { name: "epoch", type: "uint256", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "cumulative", type: "uint256", indexed: false },
    ],
  },
] as const;

export const WorkerRegistryAbi = [
  {
    type: "event",
    name: "WorkerKeyRegistered",
    inputs: [
      { name: "wallet", type: "address", indexed: true },
      { name: "keyHash", type: "bytes32", indexed: true },
      { name: "metadataURI", type: "string", indexed: false },
    ],
  },
  {
    type: "event",
    name: "WorkerKeyRevoked",
    inputs: [
      { name: "wallet", type: "address", indexed: true },
      { name: "keyHash", type: "bytes32", indexed: true },
    ],
  },
  {
    type: "event",
    name: "Staked",
    inputs: [
      { name: "wallet", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "total", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Slashed",
    inputs: [
      { name: "wallet", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "reasonHash", type: "bytes32", indexed: false },
      { name: "banned", type: "bool", indexed: false },
    ],
  },
] as const;

export const ERC20TransferAbi = [
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
] as const;
