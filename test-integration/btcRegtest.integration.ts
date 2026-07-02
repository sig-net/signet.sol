import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { payments, networks } from "bitcoinjs-lib";
import { Hex, bytesToHex, concat, hexToBytes } from "viem";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const RPC_URL = "http://127.0.0.1:18443/";
const RPC_AUTH = `Basic ${Buffer.from("signet:signet").toString("base64")}`;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

async function rpc<T>(method: string, params: unknown[] = [], wallet = ""): Promise<T> {
  const res = await fetch(RPC_URL + (wallet ? `wallet/${wallet}` : ""), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: RPC_AUTH },
    body: JSON.stringify({ jsonrpc: "1.0", id: "e2e", method, params }),
  });
  const body = (await res.json()) as { result: T; error: { message: string } | null };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function regtestAvailable(): Promise<boolean> {
  try {
    await rpc("getblockchaininfo");
    return true;
  } catch {
    return false;
  }
}

void describe("BTC regtest end-to-end", async () => {
  const available = await regtestAvailable();

  void it(
    "spends a real P2WPKH UTXO with an on-chain-built transaction",
    { skip: !available && "bitcoind regtest not reachable (run scripts/btc-regtest.sh start)" },
    async () => {
      const { viem } = await network.connect();
      const harness: Harness = await viem.deployContract(
        "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
        [ZERO_ADDRESS],
      );

      // Deterministic key; its P2WPKH address receives a coinbase output.
      const privateKey = hexToBytes(
        "0x2222222222222222222222222222222222222222222222222222222222222222",
      );
      const publicKey = secp256k1.getPublicKey(privateKey, true);
      const pubkeyHash = ripemd160(sha256(publicKey));
      const ours = payments.p2wpkh({ hash: pubkeyHash, network: networks.regtest });
      const scriptCode = concat(["0x76a914", bytesToHex(pubkeyHash), "0x88ac"]);

      // Fund: mine a block to our address, then 100 more to mature the coinbase.
      await rpc("createwallet", ["e2e", false, false, "", false, true]).catch(() => undefined);
      const minerAddress = await rpc<string>("getnewaddress", [], "e2e");
      const [ourBlockHash] = await rpc<string[]>("generatetoaddress", [1, ours.address!]);
      await rpc("generatetoaddress", [100, minerAddress]);
      const block = await rpc<{
        tx: { txid: string; vout: { value: number; scriptPubKey: { hex: string } }[] }[];
      }>("getblock", [ourBlockHash, 2]);
      const coinbase = block.tx[0];
      const utxoValueSats = BigInt(Math.round(coinbase.vout[0].value * 1e8));
      const feeSats = 1_000n;

      // Build the spend on-chain, sign with noble, assemble witness on-chain.
      const tx: BtcTx = {
        version: 2,
        lockTime: 0,
        inputs: [
          {
            previousOutput: { txid: `0x${coinbase.txid}`, vout: 0 },
            scriptSig: "0x",
            sequence: 0xffffffff,
            witness: [],
          },
        ],
        outputs: [{ value: utxoValueSats - feeSats, scriptPubkey: bytesToHex(ours.output!) }],
      };
      const digest = await harness.read.segwitSignatureHash([tx, 0n, scriptCode, utxoValueSats]);
      const sig = secp256k1.Signature.fromBytes(
        secp256k1.sign(hexToBytes(digest), privateKey, { prehash: false, lowS: true }),
      );
      const pad32 = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}`;
      const witness = await harness.read.p2wpkhWitness([
        pad32(sig.r),
        pad32(sig.s),
        bytesToHex(publicKey),
      ]);
      const raw = await harness.read.buildWithWitness([tx, 0n, [...witness]]);

      // Broadcast and confirm.
      const broadcastTxid = await rpc<string>("sendrawtransaction", [raw.slice(2)]);
      const expectedTxid = await harness.read.computeTxid([tx]);
      assert.equal(`0x${broadcastTxid}`, expectedTxid, "node txid must equal computeTxid");
      await rpc("generatetoaddress", [1, minerAddress]);
      const confirmed = await rpc<{ confirmations: number }>("getrawtransaction", [
        broadcastTxid,
        true,
      ]);
      assert.ok(confirmed.confirmations >= 1, "transaction must confirm");
    },
  );
});
