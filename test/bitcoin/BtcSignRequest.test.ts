import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex, parseEther } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const SCRIPT_CODE: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
const DEST_SCRIPT: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
const PREV_TXID: Hex = `0x${"ab".repeat(32)}`;

void describe("requestSignatureForBtcTransfer", async () => {
  const { viem } = await network.connect();

  void it("requests the segwit digest from the signer with the deposit attached", async () => {
    const mock = await viem.deployContract(
      "contracts/mocks/MockChainSignatures.sol:MockChainSignatures",
    );
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder",
      [mock.address],
    );

    const deposit = parseEther("0.001");
    await harness.write.requestSignatureForBtcTransfer(
      [PREV_TXID, 0, SCRIPT_CODE, 100_000n, DEST_SCRIPT, 90_000n, 2, "bitcoin,1", "ecdsa", "", ""],
      { value: deposit },
    );

    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [
        {
          previousOutput: { txid: PREV_TXID, vout: 0 },
          scriptSig: "0x",
          sequence: 0xffffffff,
          witness: [],
        },
      ],
      outputs: [{ value: 90_000n, scriptPubkey: DEST_SCRIPT }],
    };
    const expectedDigest = await harness.read.segwitSignatureHash([tx, 0n, SCRIPT_CODE, 100_000n]);

    const [payload, path, keyVersion, algo, dest, params] = await mock.read.lastRequest();
    assert.equal(payload, expectedDigest);
    assert.equal(path, "bitcoin,1");
    assert.equal(keyVersion, 2);
    assert.equal(algo, "ecdsa");
    assert.equal(dest, "");
    assert.equal(params, "");
    assert.equal(await mock.read.lastValue(), deposit);
  });
});
