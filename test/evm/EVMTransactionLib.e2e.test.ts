import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { encodeFunctionData, Hex, hexToBytes, parseAbi, parseEther } from "viem";
import type { Address } from "viem";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder">;
type EvmTx = Parameters<Harness["read"]["buildForSigning"]>[0][0];

const TEST_PRIVATE_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // hardhat account #0
const RECIPIENT: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
]);
const NFT_ABI = parseAbi([
  "function mint(address to, uint256 tokenId)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function transferFrom(address from, address to, uint256 tokenId)",
]);

void describe("EVMTransactionLib end-to-end broadcast", async () => {
  const { viem } = await network.connect();
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();

  async function buildSignBroadcast(
    harness: Harness,
    to: Address,
    input: Hex,
    value: bigint,
    gasLimit: bigint,
  ) {
    const tx: EvmTx = {
      chainId: BigInt(await publicClient.getChainId()),
      nonce: BigInt(
        await publicClient.getTransactionCount({ address: walletClient.account.address }),
      ),
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 20_000_000_000n,
      gasLimit,
      to,
      value,
      input,
      accessList: [],
    };
    const digest = await harness.read.hashForSigning([tx]);
    const sigBytes = secp256k1.sign(hexToBytes(digest), hexToBytes(TEST_PRIVATE_KEY), {
      prehash: false,
      format: "recovered",
    });
    const sig = secp256k1.Signature.fromBytes(sigBytes, "recovered");
    const signed = await harness.read.buildWithSignature([
      tx,
      {
        v: Number(sig.recovery ?? 0),
        r: `0x${sig.r.toString(16).padStart(64, "0")}`,
        s: `0x${sig.s.toString(16).padStart(64, "0")}`,
      },
    ]);
    const txHash = await publicClient.sendRawTransaction({ serializedTransaction: signed });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");
    return receipt;
  }

  void it("broadcasts an ETH transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
      [ZERO_ADDRESS],
    );
    const before = await publicClient.getBalance({ address: RECIPIENT });
    await buildSignBroadcast(harness, RECIPIENT, "0x", 12_382_091_830_192n, 21_000n);
    const after = await publicClient.getBalance({ address: RECIPIENT });
    assert.equal(after - before, 12_382_091_830_192n);
  });

  void it("broadcasts an ERC20 transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
      [ZERO_ADDRESS],
    );
    const erc20 = await viem.deployContract("contracts/mocks/TestERC20.sol:TestERC20");
    await walletClient.writeContract({
      address: erc20.address,
      abi: ERC20_ABI,
      functionName: "mint",
      args: [walletClient.account.address, parseEther("100")],
    });
    const transferData = encodeFunctionData({
      abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]),
      functionName: "transfer",
      args: [RECIPIENT, parseEther("10")],
    });
    await buildSignBroadcast(harness, erc20.address, transferData, 0n, 100_000n);
    const balance = await publicClient.readContract({
      address: erc20.address,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [RECIPIENT],
    });
    assert.equal(balance, parseEther("10"));
  });

  void it("broadcasts an NFT transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
      [ZERO_ADDRESS],
    );
    const nft = await viem.deployContract("contracts/mocks/TestERC721.sol:TestERC721", [
      "TestNFT",
      "TNFT",
    ]);
    const mintHash = await walletClient.writeContract({
      address: nft.address,
      abi: NFT_ABI,
      functionName: "mint",
      args: [walletClient.account.address, 2n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
    const transferData = encodeFunctionData({
      abi: NFT_ABI,
      functionName: "transferFrom",
      args: [walletClient.account.address, RECIPIENT, 2n],
    });
    await buildSignBroadcast(harness, nft.address, transferData, 0n, 100_000n);
    const owner = await publicClient.readContract({
      address: nft.address,
      abi: NFT_ABI,
      functionName: "ownerOf",
      args: [2n],
    });
    assert.equal(owner, RECIPIENT);
  });
});
