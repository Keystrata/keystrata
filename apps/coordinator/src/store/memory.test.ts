import { describe } from "vitest";
import { MemoryStore } from "./memory.js";
import { storeContract } from "./contract.js";

describe("MemoryStore", () => storeContract(() => new MemoryStore()));
