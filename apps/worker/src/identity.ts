import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export const CONFIG_DIR = process.env.WI_WORKER_HOME ?? path.join(os.homedir(), ".web3-inference");
const FILE = path.join(CONFIG_DIR, "worker.json");

interface Saved {
  /** worker signing key. NOT a wallet: never fund it. Earnings go to the wallet bound on the website. */
  workerKey: `0x${string}`;
}

/** Load or create the worker's own signing key (stored with 0600 permissions). */
export function loadIdentity(file = FILE): PrivateKeyAccount {
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf8")) as Saved;
  } catch {
    /* first run */
  }
  if (!saved?.workerKey) {
    saved = { workerKey: generatePrivateKey() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(saved, null, 2), { mode: 0o600 });
  }
  return privateKeyToAccount(saved.workerKey);
}
