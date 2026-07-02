import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Transaction, Psbt, networks } from "bitcoinjs-lib";
import { Hex, bytesToHex, concat, hexToBytes } from "viem";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { BtcTx, Harness, ZERO_ADDRESS } from "./helpers.js";

const N_HALF = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const pad32 = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}`;

// DER reference via @noble/curves; appends the SIGHASH_ALL byte.
function refDer(r: bigint, s: bigint): Hex {
  const der = new secp256k1.Signature(r, s).toBytes("der");
  return concat([bytesToHex(der), "0x01"]);
}

const DER_VECTORS: { name: string; r: bigint; s: bigint }[] = [
  {
    name: "no leading zeros, high bits clear",
    r: 0x7a0cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565n,
    s: 0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1n,
  },
  {
    name: "r high bit set (needs 0x00 prefix)",
    r: 0xb96bfa3da6bb4bb74eeee9c20970725c5782f07724cd1befbd265c5ad5c63948n,
    s: 0x49283b618968defb0e660ea703d193bc1d213f5dd811a2d13307fca01e20c5c0n,
  },
  {
    name: "r with one leading zero byte",
    r: 0x00ab00000000000000000000000000000000000000000000000000000000cdefn,
    s: 0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1n,
  },
  {
    name: "s with three leading zero bytes",
    r: 0x7a0cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565n,
    s: 0x000000ab0000000000000000000000000000000000000000000000000000cd01n,
  },
  {
    name: "r top byte exactly 0x80 (needs 0x00 prefix)",
    r: 0x8000000000000000000000000000000000000000000000000000000000000001n,
    s: 2n,
  },
  { name: "s trims to a single 0x80 byte (needs 0x00 prefix)", r: 1n, s: 0x80n },
  { name: "tiny r and s", r: 1n, s: 2n },
  { name: "s exactly n/2 (allowed)", r: 1n, s: N_HALF },
  {
    name: "s just below high-bit boundary in top byte",
    r: 0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffn,
    s: 3n,
  },
];

void describe("BtcSignatureLib + buildWithWitness", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const v of DER_VECTORS) {
    void it(`serializeEcdsaSignature matches noble DER + sighash byte: ${v.name}`, async () => {
      assert.equal(
        await harness.read.serializeEcdsaSignature([pad32(v.r), pad32(v.s)]),
        refDer(v.r, v.s),
      );
    });
  }

  void it("reverts HighSValue above n/2", async () => {
    await assert.rejects(
      harness.read.serializeEcdsaSignature([pad32(1n), pad32(N_HALF + 1n)]),
      /HighSValue/,
    );
  });

  void it("reverts ZeroSignatureValue", async () => {
    await assert.rejects(
      harness.read.serializeEcdsaSignature([pad32(0n), pad32(1n)]),
      /ZeroSignatureValue/,
    );
    await assert.rejects(
      harness.read.serializeEcdsaSignature([pad32(1n), pad32(0n)]),
      /ZeroSignatureValue/,
    );
  });

  void it("p2wpkhWitness packages [sig, pubkey]", async () => {
    const pubkey: Hex = `0x${"02".repeat(33)}`;
    const v = DER_VECTORS[0];
    const witness = await harness.read.p2wpkhWitness([pad32(v.r), pad32(v.s), pubkey]);
    assert.equal(witness.length, 2);
    assert.equal(witness[0], refDer(v.r, v.s));
    assert.equal(witness[1], pubkey);
  });

  void it("full signed P2WPKH assembly matches a bitcoinjs Psbt-signed tx byte-for-byte", async () => {
    const privateKey = hexToBytes(
      "0x0101010101010101010101010101010101010101010101010101010101010101",
    );
    const publicKey = secp256k1.getPublicKey(privateKey, true);
    const pubkeyHash = ripemd160(sha256(publicKey));
    const prevOutScript = concat(["0x0014", bytesToHex(pubkeyHash)]); // P2WPKH scriptPubkey
    const scriptCode = concat(["0x76a914", bytesToHex(pubkeyHash), "0x88ac"]);
    const utxoTxidDisplay: Hex = `0x${"ab".repeat(32)}`;
    const utxoValue = 100_000n;
    const sendValue = 90_000n;
    const destScript: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";

    // Our path: preimage digest on-chain -> noble sign -> witness assembly on-chain.
    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [
        {
          previousOutput: { txid: utxoTxidDisplay, vout: 0 },
          scriptSig: "0x",
          sequence: 0xffffffff,
          witness: [],
        },
      ],
      outputs: [{ value: sendValue, scriptPubkey: destScript }],
    };
    const digest = await harness.read.segwitSignatureHash([tx, 0n, scriptCode, utxoValue]);
    const sig = secp256k1.Signature.fromBytes(
      secp256k1.sign(hexToBytes(digest), privateKey, { prehash: false, lowS: true }),
    );
    const witness = await harness.read.p2wpkhWitness([
      pad32(sig.r),
      pad32(sig.s),
      bytesToHex(publicKey),
    ]);
    const ours = await harness.read.buildWithWitness([tx, 0n, [...witness]]);

    // Reference path: bitcoinjs Psbt with a noble-backed signer.
    const psbt = new Psbt({ network: networks.bitcoin });
    psbt.setVersion(2);
    psbt.setLocktime(0);
    psbt.addInput({
      hash: Uint8Array.from(hexToBytes(utxoTxidDisplay)).reverse(),
      index: 0,
      sequence: 0xffffffff,
      witnessUtxo: { script: hexToBytes(prevOutScript), value: utxoValue },
    });
    psbt.addOutput({ script: hexToBytes(destScript), value: sendValue });
    psbt.signInput(0, {
      publicKey,
      sign: (hash: Uint8Array) =>
        secp256k1.Signature.fromBytes(
          secp256k1.sign(hash, privateKey, { prehash: false, lowS: true }),
        ).toBytes("compact"),
    });
    psbt.finalizeAllInputs();
    const reference = bytesToHex(psbt.extractTransaction().toBuffer());

    assert.equal(ours, reference);
  });

  void it("P2WSH witness assembly matches bitcoinjs Transaction.setWitness serialization", async () => {
    const witnessScript: Hex = `0x${"52".repeat(71)}`; // mock multisig redeem
    const stack: Hex[] = ["0x", `0x${"30".repeat(72)}`, `0x${"30".repeat(71)}`, witnessScript];
    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [
        {
          previousOutput: { txid: `0x${"bb".repeat(32)}`, vout: 0 },
          scriptSig: "0x",
          sequence: 0xffffffff,
          witness: [],
        },
      ],
      outputs: [
        {
          value: 75_000n,
          scriptPubkey: "0x0020c015c4a6be010e21657068fc2e6a9d02b27ebe4d490a25846f7237f104d1a3cd",
        },
      ],
    };
    const ours = await harness.read.buildWithWitness([tx, 0n, stack]);

    const ref = new Transaction();
    ref.version = 2;
    ref.locktime = 0;
    ref.addInput(Uint8Array.from(hexToBytes(`0x${"bb".repeat(32)}`)).reverse(), 0, 0xffffffff);
    ref.addOutput(
      hexToBytes("0x0020c015c4a6be010e21657068fc2e6a9d02b27ebe4d490a25846f7237f104d1a3cd"),
      75_000n,
    );
    ref.setWitness(
      0,
      stack.map((s) => hexToBytes(s)),
    );
    assert.equal(ours, bytesToHex(ref.toBuffer()));
  });

  void it("buildWithWitness reverts InputIndexOutOfBounds", async () => {
    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [
        {
          previousOutput: { txid: `0x${"aa".repeat(32)}`, vout: 0 },
          scriptSig: "0x",
          sequence: 0xffffffff,
          witness: [],
        },
      ],
      outputs: [{ value: 1n, scriptPubkey: "0x" }],
    };
    await assert.rejects(
      harness.read.buildWithWitness([tx, 5n, ["0x01"]]),
      /InputIndexOutOfBounds/,
    );
  });
});
