import { Transaction } from "bitcoinjs-lib";
import { Hex, hexToBytes } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

export type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
export type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const P2PKH_SCRIPT: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
export const P2WPKH_SCRIPT: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
export const OP_RETURN_SCRIPT: Hex = "0x6a0b68656c6c6f20776f726c64";
export const SEQUENCE_MAX = 0xffffffff;
export const SEQUENCE_RBF = 0xfffffffd;

export const rev = (b: Uint8Array): Uint8Array => Uint8Array.from(b).reverse();
export const repeat32 = (byte: string): Hex => `0x${byte.repeat(32)}`;

export interface In {
  txid: Hex;
  vout: number;
  sequence: number;
  witness: Hex[];
  scriptSig?: Hex;
}
export interface Out {
  value: bigint;
  script: Hex;
}

export function makeTx(version: number, lockTime: number, ins: In[], outs: Out[]): BtcTx {
  return {
    version,
    lockTime,
    inputs: ins.map((i) => ({
      previousOutput: { txid: i.txid, vout: i.vout },
      scriptSig: i.scriptSig ?? "0x",
      sequence: i.sequence,
      witness: i.witness,
    })),
    outputs: outs.map((o) => ({ value: o.value, scriptPubkey: o.script })),
  };
}

// Builds the same transaction with bitcoinjs-lib. bitcoinjs takes txids in
// WIRE order, so display-order txids get reversed here.
export function makeReference(tx: BtcTx): Transaction {
  const ref = new Transaction();
  ref.version = Number(tx.version);
  ref.locktime = Number(tx.lockTime);
  for (const input of tx.inputs) {
    ref.addInput(
      rev(hexToBytes(input.previousOutput.txid)),
      Number(input.previousOutput.vout),
      Number(input.sequence),
      hexToBytes(input.scriptSig),
    );
  }
  for (const output of tx.outputs) {
    ref.addOutput(hexToBytes(output.scriptPubkey), BigInt(output.value));
  }
  tx.inputs.forEach((input, i) => {
    if (input.witness.length > 0)
      ref.setWitness(
        i,
        input.witness.map((w) => hexToBytes(w)),
      );
  });
  return ref;
}
