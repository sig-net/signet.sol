import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex, bytesToHex, concat, hexToBytes, numberToHex, padHex } from "viem";
import { sha256 } from "@noble/hashes/sha2.js";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
// Typed so the string literal keeps its `Hex` type inside the .map() below
// (an unannotated "0x" widens to `string` and fails the harness param type).
const EMPTY_SCRIPT: Hex = "0x";

interface FixtureVector {
  name: string;
  tx: {
    version: number;
    lockTime: number;
    inputs: { txid: Hex; vout: number; sequence: number }[];
    outputs: { value: string; scriptPubkey: Hex }[];
  };
  inputIndex: number;
  scriptCode: Hex;
  value: string;
  hashPrevouts: Hex;
  hashSequence: Hex;
  hashOutputs: Hex;
  sigHash: Hex;
}

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/bip143.json", import.meta.url), "utf8"),
) as { vectors: FixtureVector[] };

const sha256d = (b: Uint8Array): Hex => bytesToHex(sha256(sha256(b)));
const le32 = (n: number): Hex =>
  bytesToHex(hexToBytes(padHex(numberToHex(n), { size: 4 })).reverse());
const le64 = (n: bigint): Hex =>
  bytesToHex(hexToBytes(padHex(numberToHex(n), { size: 8 })).reverse());
const revHex = (h: Hex): Hex => bytesToHex(Uint8Array.from(hexToBytes(h)).reverse());
const varSlice = (h: Hex): Hex => {
  const len = hexToBytes(h).length;
  assert.ok(len < 0xfd, "fixture scripts stay below varint boundary");
  return concat([numberToHex(len, { size: 1 }), h]);
};

void describe("BIP-143 official vectors", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const v of fixture.vectors) {
    const outpoints = concat(v.tx.inputs.map((i) => concat([revHex(i.txid), le32(i.vout)])));
    const sequences = concat(v.tx.inputs.map((i) => le32(i.sequence)));
    const outputs = concat(
      v.tx.outputs.map((o) => concat([le64(BigInt(o.value)), varSlice(o.scriptPubkey)])),
    );

    void it(`intermediates: ${v.name}`, () => {
      assert.equal(sha256d(hexToBytes(outpoints)), v.hashPrevouts);
      assert.equal(sha256d(hexToBytes(sequences)), v.hashSequence);
      assert.equal(sha256d(hexToBytes(outputs)), v.hashOutputs);
    });

    void it(`full preimage reconstruction hashes to the spec sigHash: ${v.name}`, () => {
      const input = v.tx.inputs[v.inputIndex];
      const preimage = concat([
        le32(v.tx.version),
        v.hashPrevouts,
        v.hashSequence,
        revHex(input.txid),
        le32(input.vout),
        varSlice(v.scriptCode),
        le64(BigInt(v.value)),
        le32(input.sequence),
        v.hashOutputs,
        le32(v.tx.lockTime),
        le32(1), // SIGHASH_ALL, 4-byte LE
      ]);
      assert.equal(sha256d(hexToBytes(preimage)), v.sigHash);
    });

    if (v.tx.version === 2) {
      void it(`library preimage matches spec: ${v.name}`, async () => {
        const tx = {
          version: v.tx.version,
          lockTime: v.tx.lockTime,
          inputs: v.tx.inputs.map((i) => ({
            previousOutput: { txid: i.txid, vout: i.vout },
            scriptSig: EMPTY_SCRIPT,
            sequence: i.sequence,
            witness: [] as Hex[],
          })),
          outputs: v.tx.outputs.map((o) => ({
            value: BigInt(o.value),
            scriptPubkey: o.scriptPubkey,
          })),
        };
        const digest = await harness.read.segwitSignatureHash([
          tx,
          BigInt(v.inputIndex),
          v.scriptCode,
          BigInt(v.value),
        ]);
        assert.equal(digest, v.sigHash);
        const preimage = await harness.read.buildForSigningSegwit([
          tx,
          BigInt(v.inputIndex),
          v.scriptCode,
          BigInt(v.value),
        ]);
        // Intermediates sliced from the library preimage at fixed offsets:
        // version(4) | hashPrevouts(32) | hashSequence(32) | ...
        assert.equal(`0x${preimage.slice(2 + 8, 2 + 8 + 64)}`, v.hashPrevouts);
        assert.equal(`0x${preimage.slice(2 + 72, 2 + 72 + 64)}`, v.hashSequence);
      });
    }

    void it(`library intermediates match spec via sha256d wrapper: ${v.name}`, async () => {
      assert.equal(await harness.read.sha256d([outpoints]), v.hashPrevouts);
      assert.equal(await harness.read.sha256d([sequences]), v.hashSequence);
      assert.equal(await harness.read.sha256d([outputs]), v.hashOutputs);
    });
  }
});
