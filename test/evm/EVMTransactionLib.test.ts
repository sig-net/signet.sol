import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex, keccak256, serializeTransaction, TransactionSerializableEIP1559 } from "viem";
import type { Address } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder">;
type EvmTx = Parameters<Harness["read"]["buildForSigning"]>[0][0];
type Sig = Parameters<Harness["read"]["buildWithSignature"]>[0][1];

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";
const ALICE: Address = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const BOB: Address = "0x6069a6C32cf691F5982FEbAe4fAf8a6f3AB2F0F6";
const CALLDATA: Hex =
  "0xa22cb4650000000000000000000000005eee75727d804a2b13038928d36f8b188945a57a0000000000000000000000000000000000000000000000000000000000000000";
const KEY_1: Hex = "0x0000000000000000000000000000000000000000000000000000000000000001";
const KEY_FF: Hex = `0x${"ff".repeat(32)}`;

interface Vector {
  name: string;
  tx: EvmTx;
}

// `to: address(0)` in the contract struct means contract creation; the viem
// equivalent omits `to` entirely.
function toViemTx(tx: EvmTx): TransactionSerializableEIP1559 {
  return {
    type: "eip1559",
    chainId: Number(tx.chainId),
    nonce: Number(tx.nonce),
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
    maxFeePerGas: tx.maxFeePerGas,
    gas: tx.gasLimit,
    ...(tx.to === ZERO_ADDRESS ? {} : { to: tx.to }),
    value: tx.value,
    data: tx.input,
    accessList: tx.accessList.map((e) => ({
      address: e.addr,
      storageKeys: [...e.storageKeys],
    })),
  };
}

function makeTx(overrides: Partial<EvmTx>): EvmTx {
  return {
    chainId: 1n,
    nonce: 0n,
    maxPriorityFeePerGas: 1_000_000_000n,
    maxFeePerGas: 20_000_000_000n,
    gasLimit: 21_000n,
    to: ALICE,
    value: 10_000_000_000_000_000n,
    input: "0x",
    accessList: [],
    ...overrides,
  };
}

const VECTORS: Vector[] = [
  { name: "plain transfer", tx: makeTx({}) },
  { name: "with calldata", tx: makeTx({ input: CALLDATA, gasLimit: 100_000n }) },
  {
    name: "contract creation (to = zero address)",
    tx: makeTx({
      to: ZERO_ADDRESS,
      value: 0n,
      input: "0x600060005260016000f3",
      gasLimit: 3_000_000n,
    }),
  },
  {
    name: "access list single entry",
    tx: makeTx({
      nonce: 3n,
      value: 0n,
      gasLimit: 100_000n,
      maxFeePerGas: 30_000_000_000n,
      maxPriorityFeePerGas: 2_000_000_000n,
      accessList: [{ addr: ALICE, storageKeys: [KEY_1, KEY_FF] }],
    }),
  },
  {
    name: "access list multiple entries",
    tx: makeTx({
      nonce: 7n,
      accessList: [
        { addr: ALICE, storageKeys: [`0x${"aa".repeat(32)}`, `0x${"bb".repeat(32)}`] },
        { addr: BOB, storageKeys: [`0x${"cc".repeat(32)}`] },
      ],
    }),
  },
  {
    name: "access list entry with zero keys",
    tx: makeTx({ accessList: [{ addr: BOB, storageKeys: [] }] }),
  },
  // viem types nonce/chainId as JS number, so the largest representable nonce
  // vector is 2^53 - 1 (still exercises the 7-byte RLP integer path).
  { name: "high nonce (max safe JS integer)", tx: makeTx({ nonce: 9007199254740991n }) },
  { name: "zero value", tx: makeTx({ value: 0n }) },
  { name: "value above 2^64", tx: makeTx({ value: 100_000n * 10n ** 18n }) },
  { name: "chain id 10 (Optimism)", tx: makeTx({ chainId: 10n }) },
  { name: "chain id 137 (Polygon)", tx: makeTx({ chainId: 137n }) },
  { name: "chain id 42161 (Arbitrum)", tx: makeTx({ chainId: 42161n }) },
  { name: "chain id 11155111 (Sepolia)", tx: makeTx({ chainId: 11155111n, nonce: 42n }) },
  {
    name: "high gas values",
    tx: makeTx({
      maxFeePerGas: 500_000_000_000n,
      maxPriorityFeePerGas: 50_000_000_000n,
      gasLimit: 1_000_000n,
    }),
  },
];

// RLP boundary sweep — every boundary applied to every numeric field whose
// width (and viem's JS-number typing for nonce/chainId) admits it. chainId 0
// is excluded: EIP-155 forbids it and viem rejects it.
const BOUNDARIES = [0n, 1n, 0x7fn, 0x80n, 0xffn, 0x100n, 1n << 64n, (1n << 128n) - 1n];
// `companion` pins the paired fee field so every swept boundary is a valid
// EIP-1559 tx: viem's serializeTransaction rejects maxPriorityFeePerGas >
// maxFeePerGas. The swept field still takes the exact boundary value, so its
// RLP integer encoding is compared byte-for-byte against viem unchanged.
const SWEEP_FIELDS: {
  field: "value" | "gasLimit" | "maxFeePerGas" | "maxPriorityFeePerGas" | "nonce" | "chainId";
  max: bigint;
  min: bigint;
  companion?: Partial<EvmTx>;
}[] = [
  { field: "value", max: (1n << 128n) - 1n, min: 0n },
  { field: "gasLimit", max: (1n << 128n) - 1n, min: 0n },
  {
    field: "maxFeePerGas",
    max: (1n << 128n) - 1n,
    min: 0n,
    companion: { maxPriorityFeePerGas: 0n },
  },
  {
    field: "maxPriorityFeePerGas",
    max: (1n << 128n) - 1n,
    min: 0n,
    companion: { maxFeePerGas: (1n << 128n) - 1n },
  },
  { field: "nonce", max: 9007199254740991n, min: 0n }, // JS number-safe cap
  { field: "chainId", max: 9007199254740991n, min: 1n },
];
for (const { field, max, min, companion } of SWEEP_FIELDS) {
  for (const b of BOUNDARIES) {
    if (b < min || b > max) continue;
    VECTORS.push({ name: `boundary ${field} = ${b}`, tx: makeTx({ ...companion, [field]: b }) });
  }
}

// RLP byte-string boundaries for `input`: a single byte below 0x80 encodes as
// itself (no length prefix), 0x80/0xff take a prefix, and 55/56 bytes cross
// from the short-string header to the long-string header.
const INPUT_BOUNDARIES: Hex[] = [
  "0x00",
  "0x7f",
  "0x80",
  "0xff",
  `0x${"ab".repeat(55)}`,
  `0x${"ab".repeat(56)}`,
];
for (const input of INPUT_BOUNDARIES) {
  const label = input.length <= 6 ? input : `${(input.length - 2) / 2} bytes`;
  VECTORS.push({ name: `input boundary ${label}`, tx: makeTx({ input }) });
}

// Synthetic signatures (viem accepts arbitrary components for serialization).
// Includes leading-zero r/s to pin minimal-integer RLP encoding.
interface SigVector {
  name: string;
  v: number;
  r: Hex;
  s: Hex;
}
const SIG_VECTORS: SigVector[] = [
  {
    name: "parity 0",
    v: 0,
    r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565",
    s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1",
  },
  {
    name: "parity 1",
    v: 1,
    r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565",
    s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1",
  },
  {
    name: "r with one leading zero byte",
    v: 0,
    r: "0x00ab0000000000000000000000000000000000000000000000000000000000cd",
    s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1",
  },
  {
    name: "s with three leading zero bytes",
    v: 1,
    r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565",
    s: "0x000000ab00000000000000000000000000000000000000000000000000000001",
  },
  { name: "tiny r and s", v: 0, r: `0x${"00".repeat(31)}01`, s: `0x${"00".repeat(31)}02` },
];

void describe("EVMTransactionLib vs viem", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const { name, tx } of VECTORS) {
    void it(`buildForSigning + hashForSigning: ${name}`, async () => {
      const expected = serializeTransaction(toViemTx(tx));
      const actual = await harness.read.buildForSigning([tx]);
      assert.equal(actual, expected, "unsigned serialization must match viem");
      const digest = await harness.read.hashForSigning([tx]);
      assert.equal(digest, keccak256(expected), "digest must match viem keccak256");
    });
  }

  for (const { name, tx } of VECTORS) {
    for (const sv of SIG_VECTORS) {
      void it(`buildWithSignature: ${name} / ${sv.name}`, async () => {
        const expected = serializeTransaction(toViemTx(tx), {
          r: sv.r,
          s: sv.s,
          yParity: sv.v,
        });
        const sig: Sig = { v: sv.v, r: sv.r, s: sv.s };
        const actual = await harness.read.buildWithSignature([tx, sig]);
        assert.equal(actual, expected, "signed serialization must match viem");
      });
    }
  }
});
