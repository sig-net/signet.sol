import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex, bytesToHex, hexToBytes } from "viem";
import { sha256 } from "@noble/hashes/sha2.js";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

// Expected encodings per the Bitcoin protocol (CompactSize / little-endian).
const VARINT_VECTORS: { value: bigint; hex: Hex }[] = [
  { value: 0n, hex: "0x00" },
  { value: 1n, hex: "0x01" },
  { value: 0xfcn, hex: "0xfc" },
  { value: 0xfdn, hex: "0xfdfd00" },
  { value: 0xffn, hex: "0xfdff00" },
  { value: 0xffffn, hex: "0xfdffff" },
  { value: 0x10000n, hex: "0xfe00000100" },
  { value: 0xffffffffn, hex: "0xfeffffffff" },
  { value: 0x100000000n, hex: "0xff0000000001000000" },
  { value: 0xffffffffffffffffn, hex: "0xffffffffffffffffff" },
];

void describe("BtcEncoding", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const { value, hex } of VARINT_VECTORS) {
    void it(`writeVarInt(${value})`, async () => {
      assert.equal(await harness.read.writeVarInt([value]), hex);
    });
  }

  void it("writeUint32LE / writeUint64LE", async () => {
    assert.equal(await harness.read.writeUint32LE([0x01020304]), "0x04030201");
    assert.equal(await harness.read.writeUint32LE([0]), "0x00000000");
    assert.equal(await harness.read.writeUint32LE([0xffffffff]), "0xffffffff");
    assert.equal(await harness.read.writeUint64LE([0x0102030405060708n]), "0x0807060504030201");
    assert.equal(await harness.read.writeUint64LE([1000n]), "0xe803000000000000");
  });

  void it("writeVarSlice prefixes the varint length", async () => {
    assert.equal(await harness.read.writeVarSlice(["0x"]), "0x00");
    assert.equal(await harness.read.writeVarSlice(["0xabcd"]), "0x02abcd");
    const long: Hex = `0x${"11".repeat(0xfd)}`;
    assert.equal(await harness.read.writeVarSlice([long]), `0xfdfd00${"11".repeat(0xfd)}`);
  });

  void it("reverseBytes32", async () => {
    const forward: Hex = "0x0102030405060708091011121314151617181920212223242526272829303132";
    const reversed: Hex = "0x3231302928272625242322212019181716151413121110090807060504030201";
    assert.equal(await harness.read.reverseBytes32([forward]), reversed);
  });

  void it("sha256d matches @noble/hashes double SHA-256", async () => {
    const data: Hex = "0xdeadbeef";
    const expected = bytesToHex(sha256(sha256(hexToBytes(data))));
    assert.equal(await harness.read.sha256d([data]), expected);
    const empty = bytesToHex(sha256(sha256(new Uint8Array(0))));
    assert.equal(await harness.read.sha256d(["0x"]), empty);
  });
});
