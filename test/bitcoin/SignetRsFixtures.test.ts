import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex } from "viem";
import { BtcTx, Harness, P2WPKH_SCRIPT, SEQUENCE_MAX, ZERO_ADDRESS, repeat32 } from "./helpers.js";

const SCRIPT_CODE: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
const TXID_A: Hex = "0xa1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const fx = JSON.parse(
  readFileSync(new URL("./fixtures/signet-rs.json", import.meta.url), "utf8"),
) as Record<string, string>;
const hexOf = (key: string): Hex => `0x${fx[key]}`;

function input(txid: Hex, vout: number, witness: Hex[]): BtcTx["inputs"][number] {
  return { previousOutput: { txid, vout }, scriptSig: "0x", sequence: SEQUENCE_MAX, witness };
}

void describe("signet.rs parity fixtures", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  void it("BIP-143 preimage matches signet.rs build_for_signing_segwit", async () => {
    const tx: BtcTx = {
      version: 2,
      lockTime: 500_000,
      inputs: [input(TXID_A, 1, [])],
      outputs: [{ value: 90_000_000n, scriptPubkey: SCRIPT_CODE }],
    };
    assert.equal(
      await harness.read.buildForSigningSegwit([tx, 0n, SCRIPT_CODE, 100_000_000n]),
      hexOf("preimageSingleInput"),
    );
  });

  void it("segwit serialization matches signet.rs serialize()", async () => {
    const tx: BtcTx = {
      version: 2,
      lockTime: 200_000,
      inputs: [
        input(repeat32("11"), 0, [`0x${"30".repeat(72)}`, `0x${"03".repeat(33)}`]),
        input(repeat32("22"), 1, [`0x${"30".repeat(71)}`, `0x${"02".repeat(33)}`]),
      ],
      outputs: [{ value: 80_000n, scriptPubkey: P2WPKH_SCRIPT }],
    };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedTwoInputSegwit"));
  });

  void it("legacy serialization and txid match signet.rs", async () => {
    const tx: BtcTx = {
      version: 2,
      lockTime: 100_000,
      inputs: [input(repeat32("ab"), 0, [])],
      outputs: [{ value: 500_000_000n, scriptPubkey: SCRIPT_CODE }],
    };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedLegacy"));
    assert.equal(await harness.read.computeTxid([tx]), hexOf("txidLegacyDisplay"));
  });

  void it("empty-input serialization matches signet.rs disambiguation rule", async () => {
    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [],
      outputs: [{ value: 1_000n, scriptPubkey: P2WPKH_SCRIPT }],
    };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedEmptyInputs"));
  });
});
