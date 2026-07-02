import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Transaction } from "bitcoinjs-lib";
import { Hex, bytesToHex, hexToBytes } from "viem";
import {
  BtcTx,
  Harness,
  OP_RETURN_SCRIPT,
  P2WPKH_SCRIPT,
  SEQUENCE_MAX,
  SEQUENCE_RBF,
  ZERO_ADDRESS,
  makeReference,
  makeTx,
  repeat32,
} from "./helpers.js";

const SCRIPT_CODE: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";

interface SighashCase {
  name: string;
  tx: BtcTx;
  inputIndex: number;
  value: bigint;
}

const TXID: Hex = "0xa1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const CASES: SighashCase[] = [
  {
    name: "single input, real script and value",
    tx: makeTx(
      2,
      500_000,
      [{ txid: TXID, vout: 1, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 90_000_000n, script: SCRIPT_CODE }],
    ),
    inputIndex: 0,
    value: 100_000_000n,
  },
  {
    name: "RBF sequence",
    tx: makeTx(
      2,
      100_000,
      [{ txid: repeat32("bb"), vout: 3, sequence: SEQUENCE_RBF, witness: [] }],
      [{ value: 1_000_000n, script: SCRIPT_CODE }],
    ),
    inputIndex: 0,
    value: 2_000_000n,
  },
  {
    name: "time-based locktime",
    tx: makeTx(
      2,
      500_000_100,
      [{ txid: repeat32("44"), vout: 0, sequence: SEQUENCE_RBF, witness: [] }],
      [{ value: 5_000_000n, script: SCRIPT_CODE }],
    ),
    inputIndex: 0,
    value: 10_000_000n,
  },
  {
    name: "multi-output incl. OP_RETURN and zero value",
    tx: makeTx(
      2,
      750_000,
      [{ txid: repeat32("aa"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [
        { value: 50_000_000n, script: P2WPKH_SCRIPT },
        { value: 49_000_000n, script: SCRIPT_CODE },
        { value: 0n, script: OP_RETURN_SCRIPT },
      ],
    ),
    inputIndex: 0,
    value: 100_000_000n,
  },
  {
    name: "21M BTC value",
    tx: makeTx(
      2,
      0,
      [{ txid: repeat32("ff"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 2_100_000_000_000_000n, script: SCRIPT_CODE }],
    ),
    inputIndex: 0,
    value: 2_100_000_000_000_000n,
  },
];

void describe("BtcTransactionLib BIP-143 sighash vs bitcoinjs-lib", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const c of CASES) {
    void it(`digest: ${c.name}`, async () => {
      const expected = bytesToHex(
        makeReference(c.tx).hashForWitnessV0(
          c.inputIndex,
          hexToBytes(SCRIPT_CODE),
          c.value,
          Transaction.SIGHASH_ALL,
        ),
      );
      const digest = await harness.read.segwitSignatureHash([
        c.tx,
        BigInt(c.inputIndex),
        SCRIPT_CODE,
        c.value,
      ]);
      assert.equal(digest, expected);
    });
  }

  void it("per-input digests over a 3-input tx, each index", async () => {
    const tx = makeTx(
      2,
      0,
      [1, 2, 3].map((b, i) => ({
        txid: repeat32(`0${b}`),
        vout: i,
        sequence: SEQUENCE_MAX,
        witness: [],
      })),
      [{ value: 340_000_000n, script: SCRIPT_CODE }],
    );
    const values = [50_000_000n, 100_000_000n, 200_000_000n];
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const expected = bytesToHex(
        makeReference(tx).hashForWitnessV0(
          i,
          hexToBytes(SCRIPT_CODE),
          values[i],
          Transaction.SIGHASH_ALL,
        ),
      );
      const digest = await harness.read.segwitSignatureHash([
        tx,
        BigInt(i),
        SCRIPT_CODE,
        values[i],
      ]);
      assert.equal(digest, expected, `input ${i}`);
      seen.add(digest);
    }
    assert.equal(seen.size, 3, "digests must be unique per input/value");
  });

  void it("regression: prepopulated witness on input 0 must not change input 1's digest", async () => {
    const bare = makeTx(
      2,
      0,
      [
        { txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] },
        { txid: TXID, vout: 1, sequence: SEQUENCE_MAX, witness: [] },
      ],
      [{ value: 50_000_000n, script: SCRIPT_CODE }],
    );
    const withWitness = structuredClone(bare);
    withWitness.inputs[0].witness = [`0x${"30".repeat(70)}`, `0x${"02".repeat(33)}`];
    const a = await harness.read.segwitSignatureHash([bare, 1n, SCRIPT_CODE, 50_000_000n]);
    const b = await harness.read.segwitSignatureHash([withWitness, 1n, SCRIPT_CODE, 50_000_000n]);
    assert.equal(a, b);
    const expected = bytesToHex(
      makeReference(bare).hashForWitnessV0(
        1,
        hexToBytes(SCRIPT_CODE),
        50_000_000n,
        Transaction.SIGHASH_ALL,
      ),
    );
    assert.equal(a, expected);
  });

  void it("preimage suffix is the 4-byte little-endian sighash type", async () => {
    const c = CASES[0];
    const preimage = await harness.read.buildForSigningSegwit([c.tx, 0n, SCRIPT_CODE, c.value]);
    assert.equal(preimage.slice(-8), "01000000");
  });

  void it("reverts SegwitRequiresVersion2 for version 1", async () => {
    const tx = makeTx(
      1,
      0,
      [{ txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 1n, script: SCRIPT_CODE }],
    );
    await assert.rejects(
      harness.read.segwitSignatureHash([tx, 0n, SCRIPT_CODE, 1n]),
      /SegwitRequiresVersion2/,
    );
  });

  void it("reverts InputIndexOutOfBounds", async () => {
    const tx = makeTx(
      2,
      0,
      [{ txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 1n, script: SCRIPT_CODE }],
    );
    await assert.rejects(
      harness.read.segwitSignatureHash([tx, 1n, SCRIPT_CODE, 1n]),
      /InputIndexOutOfBounds/,
    );
  });
});
