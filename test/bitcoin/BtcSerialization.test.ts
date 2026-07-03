import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex, bytesToHex } from "viem";
import {
  BtcTx,
  Harness,
  OP_RETURN_SCRIPT,
  P2PKH_SCRIPT,
  P2WPKH_SCRIPT,
  SEQUENCE_MAX,
  ZERO_ADDRESS,
  makeReference,
  makeTx,
  repeat32,
} from "./helpers.js";

const WITNESS_SIG: Hex = `0x${"30".repeat(71)}`;
const WITNESS_PUBKEY: Hex = `0x${"02".repeat(33)}`;

const CASES: { name: string; tx: BtcTx }[] = [
  {
    name: "legacy layout: no witness data",
    tx: makeTx(
      2,
      0,
      [{ txid: repeat32("ab"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 50_000n, script: P2PKH_SCRIPT }],
    ),
  },
  {
    name: "version 1 legacy",
    tx: makeTx(
      1,
      1_000_000,
      [{ txid: repeat32("00"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }],
      [{ value: 10_000n, script: "0x" }],
    ),
  },
  {
    name: "segwit single input",
    tx: makeTx(
      2,
      0,
      [
        {
          txid: repeat32("ab"),
          vout: 0,
          sequence: SEQUENCE_MAX,
          witness: [WITNESS_SIG, WITNESS_PUBKEY],
        },
      ],
      [{ value: 50_000n, script: P2PKH_SCRIPT }],
    ),
  },
  {
    name: "segwit multiple inputs, all with witnesses",
    tx: makeTx(
      2,
      200_000,
      [
        {
          txid: repeat32("11"),
          vout: 0,
          sequence: SEQUENCE_MAX,
          witness: [`0x${"30".repeat(72)}`, `0x${"03".repeat(33)}`],
        },
        {
          txid: repeat32("22"),
          vout: 1,
          sequence: SEQUENCE_MAX,
          witness: [WITNESS_SIG, WITNESS_PUBKEY],
        },
      ],
      [{ value: 80_000n, script: P2WPKH_SCRIPT }],
    ),
  },
  {
    name: "segwit mixed: first input witness, second empty",
    tx: makeTx(
      2,
      0,
      [
        {
          txid: repeat32("cc"),
          vout: 0,
          sequence: SEQUENCE_MAX,
          witness: [`0x${"30".repeat(70)}`, WITNESS_PUBKEY],
        },
        { txid: repeat32("dd"), vout: 1, sequence: SEQUENCE_MAX, witness: [] },
      ],
      [{ value: 30_000n, script: P2PKH_SCRIPT }],
    ),
  },
  {
    name: "multi-output with OP_RETURN and zero value",
    tx: makeTx(
      2,
      750_000,
      [
        {
          txid: repeat32("aa"),
          vout: 0,
          sequence: SEQUENCE_MAX,
          witness: [WITNESS_SIG, WITNESS_PUBKEY],
        },
      ],
      [
        { value: 50_000_000n, script: P2WPKH_SCRIPT },
        { value: 49_000_000n, script: P2PKH_SCRIPT },
        { value: 0n, script: OP_RETURN_SCRIPT },
      ],
    ),
  },
  {
    name: "P2SH-P2WPKH-style: redeem-script push in scriptSig plus witness",
    tx: makeTx(
      2,
      0,
      [
        {
          txid: repeat32("ab"),
          vout: 1,
          sequence: SEQUENCE_MAX,
          witness: [WITNESS_SIG, WITNESS_PUBKEY],
          scriptSig: "0x16001489abcdefabbaabbaabbaabbaabbaabbaabbaabba",
        },
      ],
      [{ value: 40_000n, script: P2PKH_SCRIPT }],
    ),
  },
  {
    name: "legacy input with non-empty scriptSig, no witness",
    tx: makeTx(
      1,
      0,
      [
        {
          txid: repeat32("ba"),
          vout: 0,
          sequence: SEQUENCE_MAX,
          witness: [],
          scriptSig: `0x47${"30".repeat(71)}21${"02".repeat(33)}`,
        },
      ],
      [{ value: 25_000n, script: P2PKH_SCRIPT }],
    ),
  },
  {
    name: "large witness stack (multisig-like)",
    tx: makeTx(
      2,
      300_000,
      [
        {
          txid: repeat32("ee"),
          vout: 2,
          sequence: SEQUENCE_MAX,
          witness: [
            "0x00",
            `0x${"30".repeat(72)}`,
            `0x${"30".repeat(71)}`,
            `0x${"30".repeat(70)}`,
            `0x${"30".repeat(73)}`,
            `0x${"52".repeat(105)}`,
          ],
        },
      ],
      [{ value: 999_999n, script: P2PKH_SCRIPT }],
    ),
  },
];

void describe("BtcTransactionLib serialize + computeTxid vs bitcoinjs-lib", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const { name, tx } of CASES) {
    void it(`serialize: ${name}`, async () => {
      const expected = bytesToHex(makeReference(tx).toBuffer());
      assert.equal(await harness.read.serialize([tx]), expected);
    });
    void it(`computeTxid: ${name}`, async () => {
      // bitcoinjs getId() returns display-order hex, same as our convention.
      assert.equal(await harness.read.computeTxid([tx]), `0x${makeReference(tx).getId()}`);
    });
  }

  void it("serialize: empty input list uses segwit layout (rust-bitcoin disambiguation rule)", async () => {
    // bitcoinjs serializes empty-input txs in legacy layout, so this case is
    // pinned by hand-built expected bytes (also covered by signet.rs fixtures).
    const tx = makeTx(2, 0, [], [{ value: 1000n, script: P2WPKH_SCRIPT }]);
    const expected =
      "0x02000000" + // version LE
      "0001" + // segwit marker + flag
      "00" + // 0 inputs
      "01" + // 1 output
      "e803000000000000" + // value 1000 LE
      "16" +
      P2WPKH_SCRIPT.slice(2) + // varSlice(script), len 0x16 = 22
      "00000000"; // locktime
    assert.equal(await harness.read.serialize([tx]), expected);
  });

  void it("reverts UnsupportedVersion for version 3", async () => {
    const tx = makeTx(3, 0, [], [{ value: 1n, script: "0x" }]);
    await assert.rejects(harness.read.serialize([tx]), /UnsupportedVersion/);
    await assert.rejects(harness.read.computeTxid([tx]), /UnsupportedVersion/);
  });

  void it("reverts UnsupportedVersion for version 0", async () => {
    const tx = makeTx(0, 0, [], [{ value: 1n, script: "0x" }]);
    await assert.rejects(harness.read.serialize([tx]), /UnsupportedVersion/);
    await assert.rejects(harness.read.computeTxid([tx]), /UnsupportedVersion/);
  });
});
