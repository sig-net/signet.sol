import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { encodeFunctionData, parseAbi, parseEther } from "viem";
import type { Address } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder">;
type EvmTx = Parameters<Harness["read"]["hashForSigning"]>[0][0];

const TOKEN: Address = "0xbe72E441BF55620febc26715db68d3494213D8Cb";
const RECIPIENT: Address = "0x4174678c78fEaFd778c1ff319D5D326701449b25";
const AMOUNT = parseEther("1");

void describe("requestSignatureForErc20Transfer", async () => {
  const { viem } = await network.connect();

  void it("requests the EIP-1559 digest from the signer with the deposit attached", async () => {
    const mock = await viem.deployContract(
      "contracts/mocks/MockChainSignatures.sol:MockChainSignatures",
    );
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
      [mock.address],
    );

    const deposit = parseEther("0.001");
    await harness.write.requestSignatureForErc20Transfer(
      [
        TOKEN,
        RECIPIENT,
        AMOUNT,
        11155111n, // chainId
        7n, // nonce
        100_000n, // gasLimit
        20_000_000_000n, // maxFeePerGas
        1_000_000_000n, // maxPriorityFeePerGas
        0, // keyVersion
        "ethereum,1",
        "ecdsa",
        "",
        "",
      ],
      { value: deposit },
    );

    const tx: EvmTx = {
      chainId: 11155111n,
      nonce: 7n,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 20_000_000_000n,
      gasLimit: 100_000n,
      to: TOKEN,
      value: 0n,
      input: encodeFunctionData({
        abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]),
        functionName: "transfer",
        args: [RECIPIENT, AMOUNT],
      }),
      accessList: [],
    };
    const expectedDigest = await harness.read.hashForSigning([tx]);

    const [payload, path, keyVersion, algo, dest, params] = await mock.read.lastRequest();
    assert.equal(payload, expectedDigest);
    assert.equal(path, "ethereum,1");
    assert.equal(keyVersion, 0);
    assert.equal(algo, "ecdsa");
    assert.equal(dest, "");
    assert.equal(params, "");
    assert.equal(await mock.read.lastValue(), deposit);
  });

  void it("reverts ParameterOutOfRange instead of truncating oversized demo parameters", async () => {
    const mock = await viem.deployContract(
      "contracts/mocks/MockChainSignatures.sol:MockChainSignatures",
    );
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
      [mock.address],
    );

    const base = [
      TOKEN,
      RECIPIENT,
      AMOUNT,
      11155111n,
      7n,
      100_000n,
      20_000_000_000n,
      1_000_000_000n,
      0,
      "ethereum,1",
      "ecdsa",
      "",
      "",
    ] as const;
    const oversized: { index: number; value: bigint }[] = [
      { index: 3, value: 1n << 64n }, // chainId > uint64
      { index: 4, value: 1n << 64n }, // nonce > uint64
      { index: 5, value: 1n << 128n }, // gasLimit > uint128
      { index: 6, value: 1n << 128n }, // maxFeePerGas > uint128
      { index: 7, value: 1n << 128n }, // maxPriorityFeePerGas > uint128
    ];
    for (const { index, value } of oversized) {
      const args = [...base] as unknown[];
      args[index] = value;
      await assert.rejects(
        harness.write.requestSignatureForErc20Transfer(
          args as unknown as Parameters<Harness["write"]["requestSignatureForErc20Transfer"]>[0],
        ),
        /ParameterOutOfRange/,
        `parameter index ${index} must revert`,
      );
    }
  });
});
