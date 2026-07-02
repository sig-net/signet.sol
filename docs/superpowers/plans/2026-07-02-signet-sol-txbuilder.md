# signet.sol Transaction Builder Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace signet.sol's legacy `EVMTxBuilder`/`BTCTxBuilder` with a faithful Solidity port of the signet.rs transaction-builder model (EIP-1559 + SegWit v0 only), verified by byte-for-byte golden tests against viem, bitcoinjs-lib, BIP-143 spec vectors, and signet.rs-generated fixtures.

**Architecture:** Internal `pure` Solidity libraries mirroring signet.rs modules — `EVMTransactionLib` (RLP via solady `LibRLP`), `BtcTypes`/`BtcEncoding`/`BtcTransactionLib`/`BtcSignatureLib` — exposed to TS tests through thin harness contracts (`TestEVMTxBuilder`, `TestBtcTxBuilder`) that also demo the `IChainSignatures` MPC request flow. Tests are Hardhat 3 `node:test` differential suites.

**Tech Stack:** Solidity 0.8.35 (optimizer + viaIR), Hardhat ^3.9 + `@nomicfoundation/hardhat-toolbox-viem` ^5, viem ^2.54, solady (LibRLP), bitcoinjs-lib ^7, `@noble/curves` ^2.2, `@noble/hashes` ^2.2, TypeScript 6.0 (fallback: latest 5.x), ESLint 10, pnpm 11, Node 24 LTS.

**Spec:** `docs/superpowers/specs/2026-07-02-signet-sol-txbuilder-design.md` — read it before starting any task.

## Global Constraints

- Toolchain floors (from spec, verified against npm 2026-07-02): solc **0.8.35**, hardhat **^3.9**, viem **^2.54**, `@nomicfoundation/hardhat-toolbox-viem` ^5, `@nomicfoundation/hardhat-ignition` ^3.1, `@openzeppelin/contracts` ^5.6, `@noble/curves`/`@noble/hashes` ^2.2, bitcoinjs-lib ^7, eslint ^10, prettier ^3.9, pnpm 11, Node 24 (`engines.node: ">=24"`). TypeScript 6.0 first; if `pnpm typecheck` or eslint cannot resolve TS 6, pin latest 5.x and note it in the task report.
- `@eth-optimism/contracts` must be **gone** from package.json by the end of Task 2.
- Only `SIGHASH_ALL (0x01)`. SegWit signing requires tx `version == 2`. `serialize`/`computeTxid` accept version 1 or 2 only.
- Every `bytes32` txid at the struct/API level is **display order** (block-explorer order); encoders reverse to wire order.
- EVM: `to == address(0)` ⇒ contract creation (empty RLP destination). `v`, `r`, `s` RLP-encode as **minimal unsigned integers**.
- Tests deterministic: fixed vector tables, no conditional branching on test paths, synthetic signatures where validity isn't needed.
- All library functions `internal` (`pure` where possible); typed custom errors, no silent normalization.
- Commits: conventional (`feat:`/`test:`/`chore:`/`docs:`/`refactor:`), subject ≤72 chars, ≤2 lines, imperative mood, **no AI attribution of any kind**.
- Repo is ESM (`"type": "module"`); run everything with pnpm. Working branch: `feat/txbuilder-redesign`.
- After each task: `pnpm compile && pnpm lint && pnpm typecheck && pnpm format` must pass (`format:fix`/`lint:fix` allowed to get there).

---

### Task 1: Toolchain modernization

**Files:**
- Modify: `package.json`
- Modify: `hardhat.config.ts` (solc version only)
- Modify: `tsconfig.json` (only if TS 6 requires option changes)

**Interfaces:**
- Consumes: existing repo state (old libraries still present and passing their tests).
- Produces: a green modern toolchain every later task builds on. No source-code API changes.

- [ ] **Step 1: Baseline — confirm the existing suite is green before touching anything**

Run: `pnpm install && pnpm compile && pnpm test:unit`
Expected: compile succeeds; `EVMTxBuilder Comparison with Viem` tests pass (3 passing), BTC placeholder passes.

- [ ] **Step 2: Bump dependencies**

Edit `package.json`: set `"packageManager": "pnpm@11.9.0"` (keep integrity hash off or regenerate via `corepack use pnpm@11.9.0`), add `"engines": { "node": ">=24" }`, and update devDependencies to:

```json
"devDependencies": {
  "@noble/curves": "^2.2.0",
  "@noble/hashes": "^2.2.0",
  "@nomicfoundation/hardhat-ignition": "^3.1.7",
  "@nomicfoundation/hardhat-network-helpers": "^3",
  "@nomicfoundation/hardhat-toolbox-viem": "^5.0.7",
  "@nomicfoundation/hardhat-verify": "^3.0.1",
  "@nomicfoundation/hardhat-viem": "^3.0.0",
  "@openzeppelin/contracts": "^5.6.1",
  "@types/node": "^24",
  "@typescript-eslint/eslint-plugin": "^8",
  "@typescript-eslint/parser": "^8",
  "bitcoinjs-lib": "^7.0.1",
  "dotenv": "^17.2.2",
  "eslint": "^10.6.0",
  "eslint-config-prettier": "^10.1.8",
  "eslint-plugin-prettier": "^5.5.4",
  "hardhat": "^3.9.0",
  "prettier": "^3.9.4",
  "solady": "^0.1.26",
  "typescript": "^6.0.3",
  "viem": "^2.54.1"
}
```

Keep `@eth-optimism/contracts` for now (old `EVMTxBuilder.sol` still imports it; removed in Task 2). Keep the `signet.js` dependency and the `lru_map` pnpm override untouched. If `@typescript-eslint/*` or eslint-plugin-prettier fail to resolve against eslint 10 / TS 6, use the newest majors that do and record the final versions in the task report; if TS 6 itself is the blocker, pin `"typescript": "~5.9.0"`.

- [ ] **Step 3: Bump solc to 0.8.35**

In `hardhat.config.ts`, change both profile versions `"0.8.28"` → `"0.8.35"`. Old contracts use `pragma solidity ^0.8.17/^0.8.28` so they still compile.

- [ ] **Step 4: Reinstall and re-run everything**

Run: `pnpm install && pnpm compile && pnpm test:unit && pnpm lint && pnpm typecheck && pnpm format`
Expected: all green (fix config fallout with `pnpm lint:fix` / `pnpm format:fix`; eslint 10 works with the repo's existing flat config).

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml hardhat.config.ts tsconfig.json eslint.config.js
git commit -m "chore: modernize toolchain (solc 0.8.35, hardhat 3.9, ts6, eslint 10)"
```

---

### Task 2: EVM library — `EVMTransactionLib` + harness + old-EVM cleanup (TDD)

**Files:**
- Create: `contracts/evm/EVMTransactionLib.sol`
- Rewrite: `contracts/utils/TestEVMTxBuilder.sol`
- Create: `test/evm/EVMTransactionLib.test.ts`
- Delete: `contracts/libraries/EVMTxBuilder.sol`, `test/EVMTxBuilder.test.ts`, `modules/EVMTxBuilder.ts`
- Modify: `package.json` (remove `@eth-optimism/contracts`)

**Interfaces:**
- Consumes: solady `LibRLP` (`import {LibRLP} from "solady/src/utils/LibRLP.sol"`), `IChainSignatures` (unchanged).
- Produces (later tasks and the harness rely on these exact shapes):

```solidity
library EVMTransactionLib {
    struct AccessListEntry { address addr; bytes32[] storageKeys; }
    struct Signature { uint8 v; bytes32 r; bytes32 s; }          // v = y-parity (0/1)
    struct EVMTransaction {
        uint64  chainId;
        uint64  nonce;
        uint128 maxPriorityFeePerGas;
        uint128 maxFeePerGas;
        uint128 gasLimit;
        address to;              // address(0) => contract creation
        uint128 value;
        bytes   input;
        AccessListEntry[] accessList;
    }
    function buildForSigning(EVMTransaction memory transaction) internal pure returns (bytes memory);
    function buildWithSignature(EVMTransaction memory transaction, Signature memory signature) internal pure returns (bytes memory);
    function hashForSigning(EVMTransaction memory transaction) internal pure returns (bytes32);
}
```

Harness (`contract TestEVMTxBuilder`, constructor `(address _signer)`): external mirrors `buildForSigning(EVMTransactionLib.EVMTransaction)`, `buildWithSignature(EVMTransactionLib.EVMTransaction, EVMTransactionLib.Signature)`, `hashForSigning(EVMTransactionLib.EVMTransaction)` — all `pure returns (bytes / bytes / bytes32)` — plus `requestSignatureForErc20Transfer` with the **same 13-parameter external signature the old harness had** (so `test-integration/` keeps compiling unchanged).

- [ ] **Step 1: Write the failing differential test**

Create `test/evm/EVMTransactionLib.test.ts`:

```typescript
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import {
  Hex,
  keccak256,
  serializeTransaction,
  TransactionSerializableEIP1559,
} from "viem";
import type { Address } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder">;
type EvmTx = Parameters<Harness["read"]["buildForSigning"]>[0][0];
type Sig = Parameters<Harness["read"]["buildWithSignature"]>[0][1];

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";
const ALICE: Address = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const BOB: Address = "0x6069a6c32cf691F5982FEbAe4fAf8a6f3AB2F0F6";
const CALLDATA: Hex =
  "0xa22cb4650000000000000000000000005eee75727d804a2b13038928d36f8b188945a57a0000000000000000000000000000000000000000000000000000000000000000";
const KEY_1: Hex = "0x0000000000000000000000000000000000000000000000000000000000000001";
const KEY_FF: Hex = `0x${"ff".repeat(32)}`;

interface Vector {
  name: string;
  tx: EvmTx;
}

// `to: address(0)` in the contract struct means contract creation; the viem
// equivalent omits `to` entirely.
function toViemTx(tx: EvmTx): TransactionSerializableEIP1559 {
  return {
    type: "eip1559",
    chainId: Number(tx.chainId),
    nonce: Number(tx.nonce),
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
    maxFeePerGas: tx.maxFeePerGas,
    gas: tx.gasLimit,
    ...(tx.to === ZERO_ADDRESS ? {} : { to: tx.to }),
    value: tx.value,
    data: tx.input,
    accessList: tx.accessList.map((e) => ({
      address: e.addr,
      storageKeys: [...e.storageKeys],
    })),
  };
}

function makeTx(overrides: Partial<EvmTx>): EvmTx {
  return {
    chainId: 1n,
    nonce: 0n,
    maxPriorityFeePerGas: 1_000_000_000n,
    maxFeePerGas: 20_000_000_000n,
    gasLimit: 21_000n,
    to: ALICE,
    value: 10_000_000_000_000_000n,
    input: "0x",
    accessList: [],
    ...overrides,
  };
}

const VECTORS: Vector[] = [
  { name: "plain transfer", tx: makeTx({}) },
  { name: "with calldata", tx: makeTx({ input: CALLDATA, gasLimit: 100_000n }) },
  { name: "contract creation (to = zero address)", tx: makeTx({ to: ZERO_ADDRESS, value: 0n, input: "0x600060005260016000f3", gasLimit: 3_000_000n }) },
  { name: "access list single entry", tx: makeTx({ nonce: 3n, value: 0n, gasLimit: 100_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n, accessList: [{ addr: ALICE, storageKeys: [KEY_1, KEY_FF] }] }) },
  { name: "access list multiple entries", tx: makeTx({ nonce: 7n, accessList: [{ addr: ALICE, storageKeys: [`0x${"aa".repeat(32)}`, `0x${"bb".repeat(32)}`] }, { addr: BOB, storageKeys: [`0x${"cc".repeat(32)}`] }] }) },
  { name: "access list entry with zero keys", tx: makeTx({ accessList: [{ addr: BOB, storageKeys: [] }] }) },
  // viem types nonce/chainId as JS number, so the largest representable nonce
  // vector is 2^53 - 1 (still exercises the 7-byte RLP integer path).
  { name: "high nonce (max safe JS integer)", tx: makeTx({ nonce: 9007199254740991n }) },
  { name: "zero value", tx: makeTx({ value: 0n }) },
  { name: "value above 2^64", tx: makeTx({ value: 100_000n * 10n ** 18n }) },
  { name: "chain id 10 (Optimism)", tx: makeTx({ chainId: 10n }) },
  { name: "chain id 137 (Polygon)", tx: makeTx({ chainId: 137n }) },
  { name: "chain id 42161 (Arbitrum)", tx: makeTx({ chainId: 42161n }) },
  { name: "chain id 11155111 (Sepolia)", tx: makeTx({ chainId: 11155111n, nonce: 42n }) },
  { name: "high gas values", tx: makeTx({ maxFeePerGas: 500_000_000_000n, maxPriorityFeePerGas: 50_000_000_000n, gasLimit: 1_000_000n }) },
];

// RLP boundary sweep — every boundary applied to every numeric field whose
// width (and viem's JS-number typing for nonce/chainId) admits it. chainId 0
// is excluded: EIP-155 forbids it and viem rejects it.
const BOUNDARIES = [0n, 1n, 0x7fn, 0x80n, 0xffn, 0x100n, 1n << 64n, (1n << 128n) - 1n];
const SWEEP_FIELDS: Array<{ field: "value" | "gasLimit" | "maxFeePerGas" | "maxPriorityFeePerGas" | "nonce" | "chainId"; max: bigint; min: bigint }> = [
  { field: "value", max: (1n << 128n) - 1n, min: 0n },
  { field: "gasLimit", max: (1n << 128n) - 1n, min: 0n },
  { field: "maxFeePerGas", max: (1n << 128n) - 1n, min: 0n },
  { field: "maxPriorityFeePerGas", max: (1n << 128n) - 1n, min: 0n },
  { field: "nonce", max: 9007199254740991n, min: 0n }, // JS number-safe cap
  { field: "chainId", max: 9007199254740991n, min: 1n },
];
for (const { field, max, min } of SWEEP_FIELDS) {
  for (const b of BOUNDARIES) {
    if (b < min || b > max) continue;
    VECTORS.push({ name: `boundary ${field} = ${b}`, tx: makeTx({ [field]: b }) });
  }
}

// Synthetic signatures (viem accepts arbitrary components for serialization).
// Includes leading-zero r/s to pin minimal-integer RLP encoding.
interface SigVector { name: string; v: number; r: Hex; s: Hex; }
const SIG_VECTORS: SigVector[] = [
  { name: "parity 0", v: 0, r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565", s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1" },
  { name: "parity 1", v: 1, r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565", s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1" },
  { name: "r with one leading zero byte", v: 0, r: "0x00ab0000000000000000000000000000000000000000000000000000000000cd", s: "0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1" },
  { name: "s with three leading zero bytes", v: 1, r: "0x840cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565", s: "0x000000ab00000000000000000000000000000000000000000000000000000001" },
  { name: "tiny r and s", v: 0, r: `0x${"00".repeat(31)}01`, s: `0x${"00".repeat(31)}02` },
];

void describe("EVMTransactionLib vs viem", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder",
    [ZERO_ADDRESS],
  );

  for (const { name, tx } of VECTORS) {
    void it(`buildForSigning + hashForSigning: ${name}`, async () => {
      const expected = serializeTransaction(toViemTx(tx));
      const actual = await harness.read.buildForSigning([tx]);
      assert.equal(actual, expected, "unsigned serialization must match viem");
      const digest = await harness.read.hashForSigning([tx]);
      assert.equal(digest, keccak256(expected), "digest must match viem keccak256");
    });
  }

  for (const { name, tx } of VECTORS) {
    for (const sv of SIG_VECTORS) {
      void it(`buildWithSignature: ${name} / ${sv.name}`, async () => {
        const expected = serializeTransaction(toViemTx(tx), {
          r: sv.r,
          s: sv.s,
          yParity: sv.v,
        });
        const sig: Sig = { v: sv.v, r: sv.r, s: sv.s };
        const actual = await harness.read.buildWithSignature([tx, sig]);
        assert.equal(actual, expected, "signed serialization must match viem");
      });
    }
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm hardhat test nodejs test/evm/EVMTransactionLib.test.ts`
Expected: FAIL — `TestEVMTxBuilder` has no `buildForSigning` (artifact/type mismatch against the old harness).

- [ ] **Step 3: Implement the library**

Create `contracts/evm/EVMTransactionLib.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibRLP} from "solady/src/utils/LibRLP.sol";

/// @title EVMTransactionLib
/// @notice Builds EIP-1559 (type-2) transaction payloads on-chain. Solidity port of
///         signet.rs `EVMTransaction`: `buildForSigning` returns `0x02 || RLP(fields)`
///         for hashing and MPC signing; `buildWithSignature` returns broadcast bytes.
/// @dev All txids/signatures come from outside; this library never signs.
library EVMTransactionLib {
    using LibRLP for LibRLP.List;

    uint8 internal constant EIP1559_TX_TYPE = 0x02;

    struct AccessListEntry {
        address addr;
        bytes32[] storageKeys;
    }

    /// @dev v is the y-parity (0 or 1), per EIP-1559.
    struct Signature {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @dev The nine canonical EIP-1559 fields in RLP order.
    ///      `to == address(0)` means contract creation (empty RLP destination);
    ///      a call to the zero address is not expressible.
    struct EVMTransaction {
        uint64 chainId;
        uint64 nonce;
        uint128 maxPriorityFeePerGas;
        uint128 maxFeePerGas;
        uint128 gasLimit;
        address to;
        uint128 value;
        bytes input;
        AccessListEntry[] accessList;
    }

    function buildForSigning(EVMTransaction memory transaction) internal pure returns (bytes memory) {
        return abi.encodePacked(EIP1559_TX_TYPE, LibRLP.encode(_coreFields(transaction)));
    }

    function buildWithSignature(
        EVMTransaction memory transaction,
        Signature memory signature
    ) internal pure returns (bytes memory) {
        LibRLP.List memory fields = _coreFields(transaction);
        // v/r/s are RLP unsigned integers: minimal big-endian, leading zeros trimmed.
        fields = fields.p(uint256(signature.v)).p(uint256(signature.r)).p(uint256(signature.s));
        return abi.encodePacked(EIP1559_TX_TYPE, LibRLP.encode(fields));
    }

    function hashForSigning(EVMTransaction memory transaction) internal pure returns (bytes32) {
        return keccak256(buildForSigning(transaction));
    }

    function _coreFields(EVMTransaction memory transaction) private pure returns (LibRLP.List memory) {
        LibRLP.List memory accessList = LibRLP.p();
        for (uint256 i = 0; i < transaction.accessList.length; i++) {
            LibRLP.List memory keys = LibRLP.p();
            for (uint256 j = 0; j < transaction.accessList[i].storageKeys.length; j++) {
                keys = keys.p(abi.encodePacked(transaction.accessList[i].storageKeys[j]));
            }
            accessList = accessList.p(
                LibRLP.p(abi.encodePacked(transaction.accessList[i].addr)).p(keys)
            );
        }

        LibRLP.List memory fields = LibRLP
            .p(uint256(transaction.chainId))
            .p(uint256(transaction.nonce))
            .p(uint256(transaction.maxPriorityFeePerGas))
            .p(uint256(transaction.maxFeePerGas))
            .p(uint256(transaction.gasLimit));
        if (transaction.to == address(0)) {
            fields = fields.p(bytes(""));
        } else {
            fields = fields.p(abi.encodePacked(transaction.to));
        }
        return fields.p(uint256(transaction.value)).p(transaction.input).p(accessList);
    }
}
```

Note: solady's `LibRLP.p(x)` creates a list seeded with `x`; the member form appends. If the installed solady version's `List` API differs (check `node_modules/solady/src/utils/LibRLP.sol`), adapt call sites — the golden test defines correctness, not this snippet.

- [ ] **Step 4: Rewrite the harness**

Replace the entire contents of `contracts/utils/TestEVMTxBuilder.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {EVMTransactionLib} from "../evm/EVMTransactionLib.sol";
import {IChainSignatures} from "../interfaces/IChainSignatures.sol";

/// @title TestEVMTxBuilder
/// @dev Thin external harness over EVMTransactionLib for tests, plus the
///      ChainSignatures MPC request demo.
contract TestEVMTxBuilder {
    using EVMTransactionLib for EVMTransactionLib.EVMTransaction;

    IChainSignatures public immutable signer;

    constructor(address _signer) {
        signer = IChainSignatures(_signer);
    }

    function buildForSigning(
        EVMTransactionLib.EVMTransaction memory transaction
    ) external pure returns (bytes memory) {
        return transaction.buildForSigning();
    }

    function buildWithSignature(
        EVMTransactionLib.EVMTransaction memory transaction,
        EVMTransactionLib.Signature memory signature
    ) external pure returns (bytes memory) {
        return transaction.buildWithSignature(signature);
    }

    function hashForSigning(
        EVMTransactionLib.EVMTransaction memory transaction
    ) external pure returns (bytes32) {
        return transaction.hashForSigning();
    }

    /// @dev Same external signature as the previous harness so the Sepolia
    ///      integration test keeps compiling unchanged.
    function requestSignatureForErc20Transfer(
        address token,
        address recipient,
        uint256 amount,
        uint256 chainId,
        uint256 nonce,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        uint256 maxPriorityFeePerGas,
        uint32 keyVersion,
        string memory path,
        string memory algo,
        string memory dest,
        string memory params
    ) external payable {
        EVMTransactionLib.EVMTransaction memory transaction = EVMTransactionLib.EVMTransaction({
            chainId: uint64(chainId),
            nonce: uint64(nonce),
            maxPriorityFeePerGas: uint128(maxPriorityFeePerGas),
            maxFeePerGas: uint128(maxFeePerGas),
            gasLimit: uint128(gasLimit),
            to: token,
            value: 0,
            input: abi.encodeWithSignature("transfer(address,uint256)", recipient, amount),
            accessList: new EVMTransactionLib.AccessListEntry[](0)
        });

        signer.sign{value: msg.value}(
            IChainSignatures.SignRequest({
                payload: transaction.hashForSigning(),
                path: path,
                keyVersion: keyVersion,
                algo: algo,
                dest: dest,
                params: params
            })
        );
    }
}
```

- [ ] **Step 5: Delete old EVM artifacts and the dead dependency**

```bash
git rm contracts/libraries/EVMTxBuilder.sol test/EVMTxBuilder.test.ts modules/EVMTxBuilder.ts
```

Remove `"@eth-optimism/contracts"` from `package.json` devDependencies, then `pnpm install`. (`contracts/libraries/` still holds `BTCTxBuilder.sol` until Task 4.)

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm compile && pnpm hardhat test nodejs test/evm/EVMTransactionLib.test.ts`
Expected: PASS — every vector, unsigned + signed, byte-identical to viem. If solady's list API needed adaptation, re-check all five signature vectors pass (they prove minimal-integer encoding).

- [ ] **Step 7: Full gate + commit**

Run: `pnpm test:unit && pnpm lint && pnpm typecheck && pnpm format`
Expected: green (only remaining old suite is the BTC placeholder).

```bash
git add -A
git commit -m "feat: port signet.rs EVM transaction model to EVMTransactionLib"
```

---

### Task 3: EVM end-to-end broadcast tests

**Files:**
- Create: `test/evm/EVMTransactionLib.e2e.test.ts`

**Interfaces:**
- Consumes: Task 2 harness (`buildForSigning`, `buildWithSignature`, `hashForSigning`), mocks `TestERC20`/`TestERC721`.
- Produces: nothing new — proof the built bytes execute.

- [ ] **Step 1: Write the e2e test (ETH, ERC20 with on-chain calldata check, NFT)**

Create `test/evm/EVMTransactionLib.e2e.test.ts`:

```typescript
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

  async function buildSignBroadcast(harness: Harness, to: Address, input: Hex, value: bigint, gasLimit: bigint) {
    const tx: EvmTx = {
      chainId: BigInt(await publicClient.getChainId()),
      nonce: BigInt(await publicClient.getTransactionCount({ address: walletClient.account.address })),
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
        r: `0x${sig.r.toString(16).padStart(64, "0")}` as Hex,
        s: `0x${sig.s.toString(16).padStart(64, "0")}` as Hex,
      },
    ]);
    const txHash = await publicClient.sendRawTransaction({ serializedTransaction: signed });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");
    return receipt;
  }

  void it("broadcasts an ETH transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder", [ZERO_ADDRESS]);
    const before = await publicClient.getBalance({ address: RECIPIENT });
    await buildSignBroadcast(harness, RECIPIENT, "0x", 12_382_091_830_192n, 21_000n);
    const after = await publicClient.getBalance({ address: RECIPIENT });
    assert.equal(after - before, 12_382_091_830_192n);
  });

  void it("broadcasts an ERC20 transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder", [ZERO_ADDRESS]);
    const erc20 = await viem.deployContract("contracts/mocks/TestERC20.sol:TestERC20");
    await walletClient.writeContract({ address: erc20.address, abi: ERC20_ABI, functionName: "mint", args: [walletClient.account.address, parseEther("100")] });
    const transferData = encodeFunctionData({
      abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]),
      functionName: "transfer",
      args: [RECIPIENT, parseEther("10")],
    });
    await buildSignBroadcast(harness, erc20.address, transferData, 0n, 100_000n);
    const balance = await publicClient.readContract({ address: erc20.address, abi: ERC20_ABI, functionName: "balanceOf", args: [RECIPIENT] });
    assert.equal(balance, parseEther("10"));
  });

  void it("broadcasts an NFT transfer built on-chain", async () => {
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestEVMTxBuilder.sol:TestEVMTxBuilder", [ZERO_ADDRESS]);
    const nft = await viem.deployContract("contracts/mocks/TestERC721.sol:TestERC721", ["TestNFT", "TNFT"]);
    const mintHash = await walletClient.writeContract({ address: nft.address, abi: NFT_ABI, functionName: "mint", args: [walletClient.account.address, 2n] });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
    const transferData = encodeFunctionData({ abi: NFT_ABI, functionName: "transferFrom", args: [walletClient.account.address, RECIPIENT, 2n] });
    await buildSignBroadcast(harness, nft.address, transferData, 0n, 100_000n);
    const owner = await publicClient.readContract({ address: nft.address, abi: NFT_ABI, functionName: "ownerOf", args: [2n] });
    assert.equal(owner, RECIPIENT);
  });
});
```

- [ ] **Step 2: Run to verify it passes** (implementation already exists — this validates end-to-end execution)

Run: `pnpm hardhat test nodejs test/evm/EVMTransactionLib.e2e.test.ts`
Expected: PASS, 3 tests. If a test fails, the bug is real — debug the library, not the test.

- [ ] **Step 3: Commit**

```bash
git add test/evm/EVMTransactionLib.e2e.test.ts
git commit -m "test: broadcast EVM txs built on-chain against local node"
```

---

### Task 4: Bitcoin foundations — `BtcTypes` + `BtcEncoding` + old-BTC cleanup (TDD)

**Files:**
- Create: `contracts/bitcoin/BtcTypes.sol`
- Create: `contracts/bitcoin/BtcEncoding.sol`
- Create: `contracts/utils/TestBtcTxBuilder.sol` (encoding wrappers only for now; grows in later tasks)
- Create: `test/bitcoin/BtcEncoding.test.ts`
- Delete: `contracts/libraries/BTCTxBuilder.sol`, `contracts/utils/TestBTCTxBuilder.sol`, `test/BTCTxBuilder.test.ts`

**Interfaces:**
- Produces (used by every later BTC task):

```solidity
// BtcTypes.sol (file-level declarations)
struct OutPoint { bytes32 txid; uint32 vout; }          // txid display order
struct TxIn { OutPoint previousOutput; bytes scriptSig; uint32 sequence; bytes[] witness; }
struct TxOut { uint64 value; bytes scriptPubkey; }
struct BitcoinTransaction { uint32 version; uint32 lockTime; TxIn[] inputs; TxOut[] outputs; }
error UnsupportedVersion(uint32 version);
error SegwitRequiresVersion2(uint32 version);
error InputIndexOutOfBounds(uint256 index, uint256 inputCount);
error HighSValue();
error ZeroSignatureValue();
uint8 constant SIGHASH_ALL = 0x01;

// BtcEncoding.sol
library BtcEncoding {
    function writeUint32LE(uint32 v) internal pure returns (bytes memory);   // 4 bytes
    function writeUint64LE(uint64 v) internal pure returns (bytes memory);   // 8 bytes
    function writeVarInt(uint64 v) internal pure returns (bytes memory);
    function writeVarSlice(bytes memory data) internal pure returns (bytes memory);
    function writeWitnessStack(bytes[] memory items) internal pure returns (bytes memory);
    function reverseBytes32(bytes32 v) internal pure returns (bytes32);
    function sha256d(bytes memory data) internal pure returns (bytes32);
}
```

Harness additions (`TestBtcTxBuilder`, constructor `(address _signer)`): external pure mirrors `writeVarInt(uint64)`, `writeVarSlice(bytes)`, `writeUint32LE(uint32)`, `writeUint64LE(uint64)`, `reverseBytes32(bytes32)`, `sha256d(bytes)`.

- [ ] **Step 1: Delete the old BTC artifacts**

```bash
git rm contracts/libraries/BTCTxBuilder.sol contracts/utils/TestBTCTxBuilder.sol test/BTCTxBuilder.test.ts
rmdir contracts/libraries 2>/dev/null || true
```

- [ ] **Step 2: Write the failing encoding test**

Create `test/bitcoin/BtcEncoding.test.ts`:

```typescript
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
const VARINT_VECTORS: Array<{ value: bigint; hex: Hex }> = [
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
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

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
    const long = `0x${"11".repeat(0xfd)}` as Hex;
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm compile`
Expected: FAIL — `TestBtcTxBuilder.sol` doesn't exist yet.

- [ ] **Step 4: Implement types, encoding, and harness**

Create `contracts/bitcoin/BtcTypes.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Bitcoin transaction model, Solidity port of signet.rs's minimal
///         rust-bitcoin-inspired types. Every `bytes32` txid at this level is in
///         DISPLAY order (as block explorers show); encoders reverse to wire order.

/// @dev A reference to a previous transaction output.
struct OutPoint {
    bytes32 txid;
    uint32 vout;
}

struct TxIn {
    OutPoint previousOutput;
    bytes scriptSig;
    uint32 sequence;
    bytes[] witness;
}

struct TxOut {
    uint64 value; // satoshis
    bytes scriptPubkey;
}

struct BitcoinTransaction {
    uint32 version; // 1 or 2 (BIP-68); SegWit signing requires 2
    uint32 lockTime;
    TxIn[] inputs;
    TxOut[] outputs;
}

error UnsupportedVersion(uint32 version);
error SegwitRequiresVersion2(uint32 version);
error InputIndexOutOfBounds(uint256 index, uint256 inputCount);
error HighSValue();
error ZeroSignatureValue();

uint8 constant SIGHASH_ALL = 0x01;
```

Create `contracts/bitcoin/BtcEncoding.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title BtcEncoding
/// @notice Bitcoin consensus-encoding primitives (CompactSize varints,
///         little-endian integers, double SHA-256, witness stacks).
library BtcEncoding {
    function writeUint32LE(uint32 v) internal pure returns (bytes memory) {
        return abi.encodePacked(uint8(v), uint8(v >> 8), uint8(v >> 16), uint8(v >> 24));
    }

    function writeUint64LE(uint64 v) internal pure returns (bytes memory) {
        return abi.encodePacked(
            uint8(v), uint8(v >> 8), uint8(v >> 16), uint8(v >> 24),
            uint8(v >> 32), uint8(v >> 40), uint8(v >> 48), uint8(v >> 56)
        );
    }

    function writeVarInt(uint64 v) internal pure returns (bytes memory) {
        if (v < 0xfd) return abi.encodePacked(uint8(v));
        if (v <= 0xffff) return abi.encodePacked(uint8(0xfd), uint8(v), uint8(v >> 8));
        if (v <= 0xffffffff) return abi.encodePacked(uint8(0xfe), writeUint32LE(uint32(v)));
        return abi.encodePacked(uint8(0xff), writeUint64LE(v));
    }

    function writeVarSlice(bytes memory data) internal pure returns (bytes memory) {
        return bytes.concat(writeVarInt(uint64(data.length)), data);
    }

    /// @dev BIP-144 witness stack: item count varint, then each item as a var-slice.
    function writeWitnessStack(bytes[] memory items) internal pure returns (bytes memory) {
        bytes memory out = writeVarInt(uint64(items.length));
        for (uint256 i = 0; i < items.length; i++) {
            out = bytes.concat(out, writeVarSlice(items[i]));
        }
        return out;
    }

    /// @dev Converts between display byte order and wire byte order (self-inverse).
    function reverseBytes32(bytes32 v) internal pure returns (bytes32) {
        uint256 x = uint256(v);
        uint256 r = 0;
        for (uint256 i = 0; i < 32; i++) {
            r = (r << 8) | (x & 0xff);
            x >>= 8;
        }
        return bytes32(r);
    }

    function sha256d(bytes memory data) internal pure returns (bytes32) {
        return sha256(abi.encodePacked(sha256(data)));
    }
}
```

Create `contracts/utils/TestBtcTxBuilder.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BtcEncoding} from "../bitcoin/BtcEncoding.sol";
import {IChainSignatures} from "../interfaces/IChainSignatures.sol";

/// @title TestBtcTxBuilder
/// @dev Thin external harness over the Bitcoin libraries for tests, plus (in a
///      later task) the ChainSignatures MPC request demo.
contract TestBtcTxBuilder {
    IChainSignatures public immutable signer;

    constructor(address _signer) {
        signer = IChainSignatures(_signer);
    }

    function writeVarInt(uint64 v) external pure returns (bytes memory) {
        return BtcEncoding.writeVarInt(v);
    }

    function writeVarSlice(bytes memory data) external pure returns (bytes memory) {
        return BtcEncoding.writeVarSlice(data);
    }

    function writeUint32LE(uint32 v) external pure returns (bytes memory) {
        return BtcEncoding.writeUint32LE(v);
    }

    function writeUint64LE(uint64 v) external pure returns (bytes memory) {
        return BtcEncoding.writeUint64LE(v);
    }

    function reverseBytes32(bytes32 v) external pure returns (bytes32) {
        return BtcEncoding.reverseBytes32(v);
    }

    function sha256d(bytes memory data) external pure returns (bytes32) {
        return BtcEncoding.sha256d(data);
    }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm compile && pnpm hardhat test nodejs test/bitcoin/BtcEncoding.test.ts`
Expected: PASS — all varint/LE/reverse/sha256d vectors.

- [ ] **Step 6: Full gate + commit**

Run: `pnpm test:unit && pnpm lint && pnpm typecheck && pnpm format`

```bash
git add -A
git commit -m "feat: add Bitcoin types and consensus encoding, drop legacy BTC lib"
```

---

### Task 5: `BtcTransactionLib.serialize` + `computeTxid` (TDD, differential vs bitcoinjs-lib)

**Files:**
- Create: `contracts/bitcoin/BtcTransactionLib.sol`
- Modify: `contracts/utils/TestBtcTxBuilder.sol` (add wrappers)
- Create: `test/bitcoin/BtcSerialization.test.ts`

**Interfaces:**
- Consumes: `BtcTypes` structs/errors, `BtcEncoding`.
- Produces:

```solidity
library BtcTransactionLib {
    function serialize(BitcoinTransaction memory transaction) internal pure returns (bytes memory);
    function computeTxid(BitcoinTransaction memory transaction) internal pure returns (bytes32); // display order
}
```

Harness adds: `serialize(BitcoinTransaction)` and `computeTxid(BitcoinTransaction)` external pure wrappers.

- [ ] **Step 1: Write the failing test**

Create `test/bitcoin/BtcSerialization.test.ts`. Shared helpers used by later BTC tests live at the top of this file; later tasks copy the same helper shapes (keep them identical).

```typescript
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Transaction } from "bitcoinjs-lib";
import { Hex, bytesToHex, hexToBytes } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const P2PKH_SCRIPT: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
const P2WPKH_SCRIPT: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
const OP_RETURN_SCRIPT: Hex = "0x6a0b68656c6c6f20776f726c64";
const SEQUENCE_MAX = 0xffffffff;

const rev = (b: Uint8Array): Uint8Array => Uint8Array.from(b).reverse();
const repeat32 = (byte: string): Hex => `0x${byte.repeat(32)}`;

interface In { txid: Hex; vout: number; sequence: number; witness: Hex[] }
interface Out { value: bigint; script: Hex }

function makeTx(version: number, lockTime: number, ins: In[], outs: Out[]): BtcTx {
  return {
    version,
    lockTime,
    inputs: ins.map((i) => ({
      previousOutput: { txid: i.txid, vout: i.vout },
      scriptSig: "0x",
      sequence: i.sequence,
      witness: i.witness,
    })),
    outputs: outs.map((o) => ({ value: o.value, scriptPubkey: o.script })),
  };
}

// Builds the same transaction with bitcoinjs-lib. bitcoinjs takes txids in
// WIRE order, so display-order txids get reversed here.
function makeReference(tx: BtcTx): Transaction {
  const ref = new Transaction();
  ref.version = Number(tx.version);
  ref.locktime = Number(tx.lockTime);
  for (const input of tx.inputs) {
    ref.addInput(rev(hexToBytes(input.previousOutput.txid)), Number(input.previousOutput.vout), Number(input.sequence));
  }
  for (const output of tx.outputs) {
    ref.addOutput(hexToBytes(output.scriptPubkey), BigInt(output.value));
  }
  tx.inputs.forEach((input, i) => {
    if (input.witness.length > 0) ref.setWitness(i, input.witness.map((w) => hexToBytes(w)));
  });
  return ref;
}

const WITNESS_SIG: Hex = `0x${"30".repeat(71)}`;
const WITNESS_PUBKEY: Hex = `0x${"02".repeat(33)}`;

const CASES: Array<{ name: string; tx: BtcTx }> = [
  {
    name: "legacy layout: no witness data",
    tx: makeTx(2, 0, [{ txid: repeat32("ab"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 50_000n, script: P2PKH_SCRIPT }]),
  },
  {
    name: "version 1 legacy",
    tx: makeTx(1, 1_000_000, [{ txid: repeat32("00"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 10_000n, script: "0x" }]),
  },
  {
    name: "segwit single input",
    tx: makeTx(2, 0, [{ txid: repeat32("ab"), vout: 0, sequence: SEQUENCE_MAX, witness: [WITNESS_SIG, WITNESS_PUBKEY] }], [{ value: 50_000n, script: P2PKH_SCRIPT }]),
  },
  {
    name: "segwit multiple inputs, all with witnesses",
    tx: makeTx(2, 200_000, [
      { txid: repeat32("11"), vout: 0, sequence: SEQUENCE_MAX, witness: [`0x${"30".repeat(72)}`, `0x${"03".repeat(33)}`] },
      { txid: repeat32("22"), vout: 1, sequence: SEQUENCE_MAX, witness: [WITNESS_SIG, WITNESS_PUBKEY] },
    ], [{ value: 80_000n, script: P2WPKH_SCRIPT }]),
  },
  {
    name: "segwit mixed: first input witness, second empty",
    tx: makeTx(2, 0, [
      { txid: repeat32("cc"), vout: 0, sequence: SEQUENCE_MAX, witness: [`0x${"30".repeat(70)}`, WITNESS_PUBKEY] },
      { txid: repeat32("dd"), vout: 1, sequence: SEQUENCE_MAX, witness: [] },
    ], [{ value: 30_000n, script: P2PKH_SCRIPT }]),
  },
  {
    name: "multi-output with OP_RETURN and zero value",
    tx: makeTx(2, 750_000, [{ txid: repeat32("aa"), vout: 0, sequence: SEQUENCE_MAX, witness: [WITNESS_SIG, WITNESS_PUBKEY] }], [
      { value: 50_000_000n, script: P2WPKH_SCRIPT },
      { value: 49_000_000n, script: P2PKH_SCRIPT },
      { value: 0n, script: OP_RETURN_SCRIPT },
    ]),
  },
  {
    name: "large witness stack (multisig-like)",
    tx: makeTx(2, 300_000, [{ txid: repeat32("ee"), vout: 2, sequence: SEQUENCE_MAX, witness: ["0x00", `0x${"30".repeat(72)}`, `0x${"30".repeat(71)}`, `0x${"30".repeat(70)}`, `0x${"30".repeat(73)}`, `0x${"52".repeat(105)}`] }], [{ value: 999_999n, script: P2PKH_SCRIPT }]),
  },
];

void describe("BtcTransactionLib serialize + computeTxid vs bitcoinjs-lib", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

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
      "0001" +       // segwit marker + flag
      "00" +         // 0 inputs
      "01" +         // 1 output
      "e803000000000000" + // value 1000 LE
      "16" + P2WPKH_SCRIPT.slice(2) + // varSlice(script), len 0x16 = 22
      "00000000";    // locktime
    assert.equal(await harness.read.serialize([tx]), expected);
  });

  void it("reverts UnsupportedVersion for version 3", async () => {
    const tx = makeTx(3, 0, [], [{ value: 1n, script: "0x" }]);
    await assert.rejects(harness.read.serialize([tx]), /UnsupportedVersion/);
    await assert.rejects(harness.read.computeTxid([tx]), /UnsupportedVersion/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm compile`
Expected: FAIL — harness has no `serialize`.

- [ ] **Step 3: Implement `BtcTransactionLib` (serialization half)**

Create `contracts/bitcoin/BtcTransactionLib.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
    BitcoinTransaction,
    TxIn,
    TxOut,
    OutPoint,
    UnsupportedVersion,
    SegwitRequiresVersion2,
    InputIndexOutOfBounds,
    SIGHASH_ALL
} from "./BtcTypes.sol";
import {BtcEncoding} from "./BtcEncoding.sol";

/// @title BtcTransactionLib
/// @notice Solidity port of signet.rs `BitcoinTransaction`: BIP-144 serialization,
///         BIP-141 txid, BIP-143 SegWit v0 signing preimage (SIGHASH_ALL only).
library BtcTransactionLib {
    uint8 internal constant SEGWIT_MARKER = 0x00;
    uint8 internal constant SEGWIT_FLAG = 0x01;

    /// @notice Serializes the transaction: BIP-144 layout when any input carries
    ///         witness data (or, to avoid ambiguity, when there are no inputs),
    ///         legacy layout otherwise. Mirrors signet.rs `serialize()`.
    function serialize(BitcoinTransaction memory transaction) internal pure returns (bytes memory) {
        _checkVersion(transaction.version);
        if (_usesSegwitSerialization(transaction)) {
            bytes memory witnessSection = "";
            for (uint256 i = 0; i < transaction.inputs.length; i++) {
                witnessSection = bytes.concat(
                    witnessSection,
                    BtcEncoding.writeWitnessStack(transaction.inputs[i].witness)
                );
            }
            return bytes.concat(
                BtcEncoding.writeUint32LE(transaction.version),
                abi.encodePacked(SEGWIT_MARKER, SEGWIT_FLAG),
                _encodeInputs(transaction.inputs),
                _encodeOutputs(transaction.outputs),
                witnessSection,
                BtcEncoding.writeUint32LE(transaction.lockTime)
            );
        }
        return _serializeWithoutWitness(transaction);
    }

    /// @notice BIP-141 transaction id: double SHA-256 of the witness-stripped
    ///         serialization, returned in DISPLAY order so it plugs directly into
    ///         `OutPoint.txid`. Mirrors signet.rs `compute_txid()`.
    function computeTxid(BitcoinTransaction memory transaction) internal pure returns (bytes32) {
        _checkVersion(transaction.version);
        return BtcEncoding.reverseBytes32(BtcEncoding.sha256d(_serializeWithoutWitness(transaction)));
    }

    function _serializeWithoutWitness(
        BitcoinTransaction memory transaction
    ) private pure returns (bytes memory) {
        return bytes.concat(
            BtcEncoding.writeUint32LE(transaction.version),
            _encodeInputs(transaction.inputs),
            _encodeOutputs(transaction.outputs),
            BtcEncoding.writeUint32LE(transaction.lockTime)
        );
    }

    function _encodeInputs(TxIn[] memory inputs) private pure returns (bytes memory) {
        bytes memory out = BtcEncoding.writeVarInt(uint64(inputs.length));
        for (uint256 i = 0; i < inputs.length; i++) {
            out = bytes.concat(
                out,
                _encodeOutPoint(inputs[i].previousOutput),
                BtcEncoding.writeVarSlice(inputs[i].scriptSig),
                BtcEncoding.writeUint32LE(inputs[i].sequence)
            );
        }
        return out;
    }

    function _encodeOutputs(TxOut[] memory outputs) private pure returns (bytes memory) {
        bytes memory out = BtcEncoding.writeVarInt(uint64(outputs.length));
        for (uint256 i = 0; i < outputs.length; i++) {
            out = bytes.concat(
                out,
                BtcEncoding.writeUint64LE(outputs[i].value),
                BtcEncoding.writeVarSlice(outputs[i].scriptPubkey)
            );
        }
        return out;
    }

    function _encodeOutPoint(OutPoint memory outpoint) private pure returns (bytes memory) {
        // Struct-level txid is display order; the wire wants it reversed.
        return bytes.concat(
            abi.encodePacked(BtcEncoding.reverseBytes32(outpoint.txid)),
            BtcEncoding.writeUint32LE(outpoint.vout)
        );
    }

    function _usesSegwitSerialization(
        BitcoinTransaction memory transaction
    ) private pure returns (bool) {
        for (uint256 i = 0; i < transaction.inputs.length; i++) {
            if (transaction.inputs[i].witness.length > 0) return true;
        }
        // No inputs: use BIP-141 layout to avoid serialization ambiguity
        // (mirrors signet.rs / rust-bitcoin).
        return transaction.inputs.length == 0;
    }

    function _checkVersion(uint32 version) private pure {
        if (version != 1 && version != 2) revert UnsupportedVersion(version);
    }
}
```

Add to `TestBtcTxBuilder.sol` (inside the contract; add the imports `BtcTransactionLib` and the `BitcoinTransaction` struct from `../bitcoin/BtcTypes.sol`):

```solidity
    function serialize(BitcoinTransaction memory transaction) external pure returns (bytes memory) {
        return BtcTransactionLib.serialize(transaction);
    }

    function computeTxid(BitcoinTransaction memory transaction) external pure returns (bytes32) {
        return BtcTransactionLib.computeTxid(transaction);
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm compile && pnpm hardhat test nodejs test/bitcoin/BtcSerialization.test.ts`
Expected: PASS — all serialization + txid cases including empty-input and version revert.

- [ ] **Step 5: Full gate + commit**

Run: `pnpm test:unit && pnpm lint && pnpm typecheck && pnpm format`

```bash
git add -A
git commit -m "feat: add BTC serialization and txid to BtcTransactionLib"
```

---

### Task 6: BIP-143 signing preimage + digest (TDD, differential vs bitcoinjs-lib)

**Files:**
- Modify: `contracts/bitcoin/BtcTransactionLib.sol` (add two functions)
- Modify: `contracts/utils/TestBtcTxBuilder.sol` (add wrappers)
- Create: `test/bitcoin/BtcSighash.test.ts`

**Interfaces:**
- Produces:

```solidity
function buildForSigningSegwit(
    BitcoinTransaction memory transaction,
    uint256 inputIndex,
    bytes memory scriptCode,   // raw script; varint length prefix added internally
    uint64 value               // satoshis of the spent output
) internal pure returns (bytes memory);  // BIP-143 preimage incl. 4-byte LE SIGHASH_ALL suffix

function segwitSignatureHash(
    BitcoinTransaction memory transaction,
    uint256 inputIndex,
    bytes memory scriptCode,
    uint64 value
) internal pure returns (bytes32);       // sha256d(preimage), raw (no reversal)
```

Harness adds identical external pure wrappers `buildForSigningSegwit` / `segwitSignatureHash`.

- [ ] **Step 1: Write the failing test**

Create `test/bitcoin/BtcSighash.test.ts` (reuse the `makeTx`/`makeReference`/`rev`/`repeat32` helpers exactly as written in Task 5's test file):

```typescript
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Transaction } from "bitcoinjs-lib";
import { Hex, bytesToHex, hexToBytes } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SCRIPT_CODE: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
const P2WPKH_SCRIPT: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
const OP_RETURN_SCRIPT: Hex = "0x6a0b68656c6c6f20776f726c64";
const SEQUENCE_MAX = 0xffffffff;
const SEQUENCE_RBF = 0xfffffffd;

const rev = (b: Uint8Array): Uint8Array => Uint8Array.from(b).reverse();
const repeat32 = (byte: string): Hex => `0x${byte.repeat(32)}`;

function makeTx(version: number, lockTime: number, ins: Array<{ txid: Hex; vout: number; sequence: number; witness: Hex[] }>, outs: Array<{ value: bigint; script: Hex }>): BtcTx {
  return {
    version,
    lockTime,
    inputs: ins.map((i) => ({ previousOutput: { txid: i.txid, vout: i.vout }, scriptSig: "0x", sequence: i.sequence, witness: i.witness })),
    outputs: outs.map((o) => ({ value: o.value, scriptPubkey: o.script })),
  };
}

function makeReference(tx: BtcTx): Transaction {
  const ref = new Transaction();
  ref.version = Number(tx.version);
  ref.locktime = Number(tx.lockTime);
  for (const input of tx.inputs) ref.addInput(rev(hexToBytes(input.previousOutput.txid)), Number(input.previousOutput.vout), Number(input.sequence));
  for (const output of tx.outputs) ref.addOutput(hexToBytes(output.scriptPubkey), BigInt(output.value));
  return ref;
}

interface SighashCase { name: string; tx: BtcTx; inputIndex: number; value: bigint }

const TXID: Hex = "0xa1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const CASES: SighashCase[] = [
  {
    name: "single input, real script and value",
    tx: makeTx(2, 500_000, [{ txid: TXID, vout: 1, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 90_000_000n, script: SCRIPT_CODE }]),
    inputIndex: 0,
    value: 100_000_000n,
  },
  {
    name: "RBF sequence",
    tx: makeTx(2, 100_000, [{ txid: repeat32("bb"), vout: 3, sequence: SEQUENCE_RBF, witness: [] }], [{ value: 1_000_000n, script: SCRIPT_CODE }]),
    inputIndex: 0,
    value: 2_000_000n,
  },
  {
    name: "time-based locktime",
    tx: makeTx(2, 500_000_100, [{ txid: repeat32("44"), vout: 0, sequence: SEQUENCE_RBF, witness: [] }], [{ value: 5_000_000n, script: SCRIPT_CODE }]),
    inputIndex: 0,
    value: 10_000_000n,
  },
  {
    name: "multi-output incl. OP_RETURN and zero value",
    tx: makeTx(2, 750_000, [{ txid: repeat32("aa"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [
      { value: 50_000_000n, script: P2WPKH_SCRIPT },
      { value: 49_000_000n, script: SCRIPT_CODE },
      { value: 0n, script: OP_RETURN_SCRIPT },
    ]),
    inputIndex: 0,
    value: 100_000_000n,
  },
  {
    name: "21M BTC value",
    tx: makeTx(2, 0, [{ txid: repeat32("ff"), vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 2_100_000_000_000_000n, script: SCRIPT_CODE }]),
    inputIndex: 0,
    value: 2_100_000_000_000_000n,
  },
];

void describe("BtcTransactionLib BIP-143 sighash vs bitcoinjs-lib", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

  for (const c of CASES) {
    void it(`digest: ${c.name}`, async () => {
      const expected = bytesToHex(
        makeReference(c.tx).hashForWitnessV0(c.inputIndex, hexToBytes(SCRIPT_CODE), c.value, Transaction.SIGHASH_ALL),
      );
      const digest = await harness.read.segwitSignatureHash([c.tx, BigInt(c.inputIndex), SCRIPT_CODE, c.value]);
      assert.equal(digest, expected);
    });
  }

  void it("per-input digests over a 3-input tx, each index", async () => {
    const tx = makeTx(2, 0,
      [1, 2, 3].map((b, i) => ({ txid: repeat32(`0${b}`), vout: i, sequence: SEQUENCE_MAX, witness: [] })),
      [{ value: 340_000_000n, script: SCRIPT_CODE }]);
    const values = [50_000_000n, 100_000_000n, 200_000_000n];
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const expected = bytesToHex(makeReference(tx).hashForWitnessV0(i, hexToBytes(SCRIPT_CODE), values[i], Transaction.SIGHASH_ALL));
      const digest = await harness.read.segwitSignatureHash([tx, BigInt(i), SCRIPT_CODE, values[i]]);
      assert.equal(digest, expected, `input ${i}`);
      seen.add(digest);
    }
    assert.equal(seen.size, 3, "digests must be unique per input/value");
  });

  void it("regression: prepopulated witness on input 0 must not change input 1's digest", async () => {
    const bare = makeTx(2, 0, [
      { txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] },
      { txid: TXID, vout: 1, sequence: SEQUENCE_MAX, witness: [] },
    ], [{ value: 50_000_000n, script: SCRIPT_CODE }]);
    const withWitness = structuredClone(bare);
    withWitness.inputs[0].witness = [`0x${"30".repeat(70)}`, `0x${"02".repeat(33)}`];
    const a = await harness.read.segwitSignatureHash([bare, 1n, SCRIPT_CODE, 50_000_000n]);
    const b = await harness.read.segwitSignatureHash([withWitness, 1n, SCRIPT_CODE, 50_000_000n]);
    assert.equal(a, b);
    const expected = bytesToHex(makeReference(bare).hashForWitnessV0(1, hexToBytes(SCRIPT_CODE), 50_000_000n, Transaction.SIGHASH_ALL));
    assert.equal(a, expected);
  });

  void it("preimage suffix is the 4-byte little-endian sighash type", async () => {
    const c = CASES[0];
    const preimage = await harness.read.buildForSigningSegwit([c.tx, 0n, SCRIPT_CODE, c.value]);
    assert.equal(preimage.slice(-8), "01000000");
  });

  void it("reverts SegwitRequiresVersion2 for version 1", async () => {
    const tx = makeTx(1, 0, [{ txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 1n, script: SCRIPT_CODE }]);
    await assert.rejects(harness.read.segwitSignatureHash([tx, 0n, SCRIPT_CODE, 1n]), /SegwitRequiresVersion2/);
  });

  void it("reverts InputIndexOutOfBounds", async () => {
    const tx = makeTx(2, 0, [{ txid: TXID, vout: 0, sequence: SEQUENCE_MAX, witness: [] }], [{ value: 1n, script: SCRIPT_CODE }]);
    await assert.rejects(harness.read.segwitSignatureHash([tx, 1n, SCRIPT_CODE, 1n]), /InputIndexOutOfBounds/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm compile`
Expected: FAIL — harness has no `segwitSignatureHash`.

- [ ] **Step 3: Implement the sighash functions**

Add to `BtcTransactionLib.sol`:

```solidity
    /// @notice The exact BIP-143 signing preimage for `inputIndex`, with the 4-byte
    ///         little-endian SIGHASH_ALL suffix. sha256d of this is the digest to
    ///         sign. Mirrors signet.rs `build_for_signing_segwit()`.
    /// @param scriptCode Raw script (no length prefix): the canonical
    ///        `76a914{pubKeyHash}88ac` for P2WPKH, the witness script for P2WSH.
    /// @param value Satoshi value of the output being spent.
    function buildForSigningSegwit(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) internal pure returns (bytes memory) {
        if (transaction.version != 2) revert SegwitRequiresVersion2(transaction.version);
        if (inputIndex >= transaction.inputs.length) {
            revert InputIndexOutOfBounds(inputIndex, transaction.inputs.length);
        }

        bytes memory prevouts = "";
        bytes memory sequences = "";
        for (uint256 i = 0; i < transaction.inputs.length; i++) {
            prevouts = bytes.concat(prevouts, _encodeOutPoint(transaction.inputs[i].previousOutput));
            sequences = bytes.concat(sequences, BtcEncoding.writeUint32LE(transaction.inputs[i].sequence));
        }

        bytes memory outputs = "";
        for (uint256 i = 0; i < transaction.outputs.length; i++) {
            outputs = bytes.concat(
                outputs,
                BtcEncoding.writeUint64LE(transaction.outputs[i].value),
                BtcEncoding.writeVarSlice(transaction.outputs[i].scriptPubkey)
            );
        }

        // BIP-143 preimage. Note: no BIP-144 marker/flag, and attached witness
        // data on any input has no effect on the preimage.
        return bytes.concat(
            BtcEncoding.writeUint32LE(transaction.version),
            abi.encodePacked(BtcEncoding.sha256d(prevouts)),
            abi.encodePacked(BtcEncoding.sha256d(sequences)),
            _encodeOutPoint(transaction.inputs[inputIndex].previousOutput),
            BtcEncoding.writeVarSlice(scriptCode),
            BtcEncoding.writeUint64LE(value),
            BtcEncoding.writeUint32LE(transaction.inputs[inputIndex].sequence),
            abi.encodePacked(BtcEncoding.sha256d(outputs)),
            BtcEncoding.writeUint32LE(transaction.lockTime),
            BtcEncoding.writeUint32LE(uint32(SIGHASH_ALL))
        );
    }

    /// @notice sha256d of the BIP-143 preimage — the digest handed to the MPC
    ///         signer. Returned raw (BIP-143 digests are not byte-reversed).
    function segwitSignatureHash(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) internal pure returns (bytes32) {
        return BtcEncoding.sha256d(buildForSigningSegwit(transaction, inputIndex, scriptCode, value));
    }
```

Add harness wrappers to `TestBtcTxBuilder.sol`:

```solidity
    function buildForSigningSegwit(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) external pure returns (bytes memory) {
        return BtcTransactionLib.buildForSigningSegwit(transaction, inputIndex, scriptCode, value);
    }

    function segwitSignatureHash(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) external pure returns (bytes32) {
        return BtcTransactionLib.segwitSignatureHash(transaction, inputIndex, scriptCode, value);
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm compile && pnpm hardhat test nodejs test/bitcoin/BtcSighash.test.ts`
Expected: PASS — all digest cases, regression, suffix, and reverts.

- [ ] **Step 5: Full gate + commit**

```bash
git add -A
git commit -m "feat: add BIP-143 segwit signing preimage and digest"
```

---

### Task 7: BIP-143 official spec fixtures

**Files:**
- Create: `test/bitcoin/fixtures/bip143.json`
- Create: `test/bitcoin/Bip143Fixtures.test.ts`

**Interfaces:**
- Consumes: `buildForSigningSegwit` / `segwitSignatureHash` harness wrappers (Task 6).

- [ ] **Step 1: Extract the official vectors**

Fetch the BIP-143 spec: `curl -sL https://raw.githubusercontent.com/bitcoin/bips/master/bip-0143.mediawiki -o /tmp/bip143.mediawiki` and read it. Extract every example that signs with `SIGHASH_ALL` (at minimum: the **Native P2WPKH** example's second input, and the **P2SH-P2WPKH** example — its sighash computation is standard BIP-143 with the P2WPKH scriptCode, so it works as a pure sighash vector). For each, record from the spec text: the unsigned tx fields (version, locktime, all inputs' txid/vout/sequence, all outputs' value/scriptPubkey hex), the signed input's index, its `scriptCode`, its `value` (the spec gives amounts in BTC — convert to satoshis), and the spec-printed `hashPrevouts`, `hashSequence`, `hashOutputs`, `sigHash` (the spec calls it "sig hash" / "hash preimage" sections). **Transcribe txids exactly as printed in the spec's breakdown (they appear in wire order inside the preimage hex; the fixture stores display order — reverse them and note it).**

Write `test/bitcoin/fixtures/bip143.json` with this exact schema:

```json
{
  "_source": "https://github.com/bitcoin/bips/blob/master/bip-0143.mediawiki",
  "_note": "Official BIP-143 test vectors (SIGHASH_ALL cases only). txids are display order.",
  "vectors": [
    {
      "name": "native P2WPKH, input 1",
      "tx": {
        "version": 1,
        "lockTime": 17,
        "inputs": [
          { "txid": "0x…", "vout": 0, "sequence": 4294967278 },
          { "txid": "0x…", "vout": 1, "sequence": 4294967295 }
        ],
        "outputs": [
          { "value": "112340000", "scriptPubkey": "0x…" },
          { "value": "223450000", "scriptPubkey": "0x…" }
        ]
      },
      "inputIndex": 1,
      "scriptCode": "0x…",
      "value": "600000000",
      "hashPrevouts": "0x…",
      "hashSequence": "0x…",
      "hashOutputs": "0x…",
      "sigHash": "0x…"
    }
  ]
}
```

Fill every `…` from the spec — no field may remain a placeholder. **Caution:** the native P2WPKH example is `version: 1` — our `buildForSigningSegwit` requires version 2, mirroring signet.rs. Handle it as follows: store the vector verbatim, and in the test call the harness with the vector's tx but `version` forced to 2 **only for computing intermediates via preimage slicing is NOT possible then** — instead, for version-1 vectors assert the intermediate hashes by recomputing them directly (`sha256d` harness function over the concatenated outpoints/sequences/outputs built in TS), and assert the full `sigHash` by computing `sha256d` over a TS-built preimage that uses the vector's real version byte. This keeps the official vector exact while respecting the library's v2 rule; the library-level preimage path is still fully covered by any extracted vector that has version 2, and by Tasks 6/8/9.

- [ ] **Step 2: Write the fixture test**

Create `test/bitcoin/Bip143Fixtures.test.ts`:

```typescript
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

interface FixtureVector {
  name: string;
  tx: { version: number; lockTime: number; inputs: Array<{ txid: Hex; vout: number; sequence: number }>; outputs: Array<{ value: string; scriptPubkey: Hex }> };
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
const le32 = (n: number): Hex => bytesToHex(hexToBytes(padHex(numberToHex(n), { size: 4 })).reverse());
const le64 = (n: bigint): Hex => bytesToHex(hexToBytes(padHex(numberToHex(n), { size: 8 })).reverse());
const revHex = (h: Hex): Hex => bytesToHex(Uint8Array.from(hexToBytes(h)).reverse());
const varSlice = (h: Hex): Hex => {
  const len = hexToBytes(h).length;
  assert.ok(len < 0xfd, "fixture scripts stay below varint boundary");
  return concat([numberToHex(len, { size: 1 }), h]);
};

void describe("BIP-143 official vectors", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

  for (const v of fixture.vectors) {
    const outpoints = concat(v.tx.inputs.map((i) => concat([revHex(i.txid), le32(i.vout)])));
    const sequences = concat(v.tx.inputs.map((i) => le32(i.sequence)));
    const outputs = concat(v.tx.outputs.map((o) => concat([le64(BigInt(o.value)), varSlice(o.scriptPubkey)])));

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
          inputs: v.tx.inputs.map((i) => ({ previousOutput: { txid: i.txid, vout: i.vout }, scriptSig: "0x" as Hex, sequence: i.sequence, witness: [] as Hex[] })),
          outputs: v.tx.outputs.map((o) => ({ value: BigInt(o.value), scriptPubkey: o.scriptPubkey })),
        };
        const digest = await harness.read.segwitSignatureHash([tx, BigInt(v.inputIndex), v.scriptCode, BigInt(v.value)]);
        assert.equal(digest, v.sigHash);
        const preimage = await harness.read.buildForSigningSegwit([tx, BigInt(v.inputIndex), v.scriptCode, BigInt(v.value)]);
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
```

- [ ] **Step 3: Run and fix transcription errors**

Run: `pnpm hardhat test nodejs test/bitcoin/Bip143Fixtures.test.ts`
Expected: PASS. The `intermediates` and `full preimage reconstruction` tests validate the fixture against itself (pure TS + spec values), so a failure here means a transcription error in the JSON — fix the JSON, never the assertions.

- [ ] **Step 4: Commit**

```bash
git add test/bitcoin/fixtures/bip143.json test/bitcoin/Bip143Fixtures.test.ts
git commit -m "test: pin official BIP-143 vectors as static fixtures"
```

---

### Task 8: `BtcSignatureLib` (canonical DER) + `buildWithWitness` (TDD)

**Files:**
- Create: `contracts/bitcoin/BtcSignatureLib.sol`
- Modify: `contracts/bitcoin/BtcTransactionLib.sol` (add `buildWithWitness`)
- Modify: `contracts/utils/TestBtcTxBuilder.sol` (add wrappers)
- Create: `test/bitcoin/BtcSignature.test.ts`

**Interfaces:**
- Produces:

```solidity
library BtcSignatureLib {
    // canonical DER(r,s) || 0x01 sighash byte; reverts HighSValue / ZeroSignatureValue
    function serializeEcdsaSignature(bytes32 r, bytes32 s) internal pure returns (bytes memory);
    function p2wpkhWitness(bytes32 r, bytes32 s, bytes memory pubkey) internal pure returns (bytes[] memory);
}
// BtcTransactionLib addition:
function buildWithWitness(
    BitcoinTransaction memory transaction,
    uint256 inputIndex,
    bytes[] memory witnessStack
) internal pure returns (bytes memory);
```

Harness adds external pure wrappers for all three.

- [ ] **Step 1: Write the failing test**

Create `test/bitcoin/BtcSignature.test.ts`:

```typescript
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Transaction, Psbt, networks } from "bitcoinjs-lib";
import { Hex, bytesToHex, concat, hexToBytes } from "viem";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const N_HALF = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const pad32 = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}`;

// DER reference via @noble/curves; appends the SIGHASH_ALL byte.
function refDer(r: bigint, s: bigint): Hex {
  const der = new secp256k1.Signature(r, s).toBytes("der");
  return concat([bytesToHex(der), "0x01"]);
}

const DER_VECTORS: Array<{ name: string; r: bigint; s: bigint }> = [
  { name: "no leading zeros, high bits clear", r: 0x7a0cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565n, s: 0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1n },
  { name: "r high bit set (needs 0x00 prefix)", r: 0xb96bfa3da6bb4bb74eeee9c20970725c5782f07724cd1befbd265c5ad5c63948n, s: 0x49283b618968defb0e660ea703d193bc1d213f5dd811a2d13307fca01e20c5c0n },
  { name: "r with one leading zero byte", r: 0x00ab00000000000000000000000000000000000000000000000000000000cdefn, s: 0x25e7109ceb98168d95b09b18bbf6b685130e0562f233877d492b94eee0c5b6d1n },
  { name: "s with three leading zero bytes", r: 0x7a0cfc572845f5786e702984c2a582528cad4b49b2a10b9db1be7fca90058565n, s: 0x000000ab0000000000000000000000000000000000000000000000000000cd01n },
  { name: "tiny r and s", r: 1n, s: 2n },
  { name: "s exactly n/2 (allowed)", r: 1n, s: N_HALF },
  { name: "s just below high-bit boundary in top byte", r: 0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffn, s: 3n },
];

void describe("BtcSignatureLib + buildWithWitness", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

  for (const v of DER_VECTORS) {
    void it(`serializeEcdsaSignature matches noble DER + sighash byte: ${v.name}`, async () => {
      assert.equal(
        await harness.read.serializeEcdsaSignature([pad32(v.r), pad32(v.s)]),
        refDer(v.r, v.s),
      );
    });
  }

  void it("reverts HighSValue above n/2", async () => {
    await assert.rejects(harness.read.serializeEcdsaSignature([pad32(1n), pad32(N_HALF + 1n)]), /HighSValue/);
  });

  void it("reverts ZeroSignatureValue", async () => {
    await assert.rejects(harness.read.serializeEcdsaSignature([pad32(0n), pad32(1n)]), /ZeroSignatureValue/);
    await assert.rejects(harness.read.serializeEcdsaSignature([pad32(1n), pad32(0n)]), /ZeroSignatureValue/);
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
    const privateKey = hexToBytes("0x0101010101010101010101010101010101010101010101010101010101010101");
    const publicKey = secp256k1.getPublicKey(privateKey, true);
    const pubkeyHash = (await import("@noble/hashes/legacy.js")).ripemd160(
      (await import("@noble/hashes/sha2.js")).sha256(publicKey),
    );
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
      inputs: [{ previousOutput: { txid: utxoTxidDisplay, vout: 0 }, scriptSig: "0x", sequence: 0xffffffff, witness: [] }],
      outputs: [{ value: sendValue, scriptPubkey: destScript }],
    };
    const digest = await harness.read.segwitSignatureHash([tx, 0n, scriptCode, utxoValue]);
    const sig = secp256k1.Signature.fromBytes(
      secp256k1.sign(hexToBytes(digest), privateKey, { prehash: false, lowS: true }),
    );
    const witness = await harness.read.p2wpkhWitness([pad32(sig.r), pad32(sig.s), bytesToHex(publicKey)]);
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
        secp256k1.Signature.fromBytes(secp256k1.sign(hash, privateKey, { prehash: false, lowS: true })).toBytes("compact"),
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
      inputs: [{ previousOutput: { txid: `0x${"bb".repeat(32)}`, vout: 0 }, scriptSig: "0x", sequence: 0xffffffff, witness: [] }],
      outputs: [{ value: 75_000n, scriptPubkey: "0x0020c015c4a6be010e21657068fc2e6a9d02b27ebe4d490a25846f7237f104d1a3cd" }],
    };
    const ours = await harness.read.buildWithWitness([tx, 0n, stack]);

    const ref = new Transaction();
    ref.version = 2;
    ref.locktime = 0;
    ref.addInput(Uint8Array.from(hexToBytes(`0x${"bb".repeat(32)}`)).reverse(), 0, 0xffffffff);
    ref.addOutput(hexToBytes("0x0020c015c4a6be010e21657068fc2e6a9d02b27ebe4d490a25846f7237f104d1a3cd"), 75_000n);
    ref.setWitness(0, stack.map((s) => hexToBytes(s)));
    assert.equal(ours, bytesToHex(ref.toBuffer()));
  });

  void it("buildWithWitness reverts InputIndexOutOfBounds", async () => {
    const tx: BtcTx = {
      version: 2, lockTime: 0,
      inputs: [{ previousOutput: { txid: `0x${"aa".repeat(32)}`, vout: 0 }, scriptSig: "0x", sequence: 0xffffffff, witness: [] }],
      outputs: [{ value: 1n, scriptPubkey: "0x" }],
    };
    await assert.rejects(harness.read.buildWithWitness([tx, 5n, ["0x01"]]), /InputIndexOutOfBounds/);
  });
});
```

Note: `@noble/curves` v2 signature options — if `format`/`lowS` option names differ in the installed version, check `node_modules/@noble/curves` typings; the assertions define correctness.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm compile`
Expected: FAIL — no `serializeEcdsaSignature` on the harness.

- [ ] **Step 3: Implement**

Create `contracts/bitcoin/BtcSignatureLib.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {HighSValue, ZeroSignatureValue, SIGHASH_ALL} from "./BtcTypes.sol";

/// @title BtcSignatureLib
/// @notice Canonical DER encoding for Bitcoin ECDSA signatures. Port of signet.rs
///         `utils::serialize_ecdsa_signature`, corrected to emit minimal-length DER
///         integers and to reject (not rewrite) non-low-S signatures.
library BtcSignatureLib {
    uint256 internal constant SECP256K1_N =
        0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
    uint256 internal constant SECP256K1_N_HALF = SECP256K1_N / 2;

    /// @notice `0x30 len 0x02 len(r) r 0x02 len(s) s || 0x01` with minimal-length
    ///         integers (leading zeros trimmed, 0x00 prepended when the high bit is
    ///         set). BIP-62 low-S is required: the MPC signer emits low-S, and
    ///         rewriting signatures on-chain is the wrong layer.
    function serializeEcdsaSignature(bytes32 r, bytes32 s) internal pure returns (bytes memory) {
        if (r == 0 || s == 0) revert ZeroSignatureValue();
        if (uint256(s) > SECP256K1_N_HALF) revert HighSValue();

        bytes memory rEncoded = _derInteger(uint256(r));
        bytes memory sEncoded = _derInteger(uint256(s));
        return abi.encodePacked(
            uint8(0x30),
            uint8(rEncoded.length + sEncoded.length),
            rEncoded,
            sEncoded,
            SIGHASH_ALL
        );
    }

    /// @notice The standard two-item P2WPKH witness stack.
    function p2wpkhWitness(
        bytes32 r,
        bytes32 s,
        bytes memory pubkey
    ) internal pure returns (bytes[] memory witness) {
        witness = new bytes[](2);
        witness[0] = serializeEcdsaSignature(r, s);
        witness[1] = pubkey;
    }

    /// @dev DER INTEGER: 0x02, length, minimal big-endian payload (x > 0).
    function _derInteger(uint256 x) private pure returns (bytes memory) {
        uint256 len = 32;
        while (len > 1 && (x >> ((len - 1) * 8)) & 0xff == 0) {
            len--;
        }
        bool needsPad = (x >> ((len - 1) * 8)) & 0xff >= 0x80;

        bytes memory payload = new bytes(needsPad ? len + 1 : len);
        uint256 offset = needsPad ? 1 : 0; // payload[0] stays 0x00 when padding
        for (uint256 i = 0; i < len; i++) {
            payload[offset + i] = bytes1(uint8(x >> ((len - 1 - i) * 8)));
        }
        return abi.encodePacked(uint8(0x02), uint8(payload.length), payload);
    }
}
```

Add to `BtcTransactionLib.sol`:

```solidity
    /// @notice Attaches `witnessStack` to `inputs[inputIndex]` (on the in-memory
    ///         struct) and returns the full BIP-144 serialization. Mirrors
    ///         signet.rs `build_with_witness()`.
    function buildWithWitness(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes[] memory witnessStack
    ) internal pure returns (bytes memory) {
        if (inputIndex >= transaction.inputs.length) {
            revert InputIndexOutOfBounds(inputIndex, transaction.inputs.length);
        }
        transaction.inputs[inputIndex].witness = witnessStack;
        return serialize(transaction);
    }
```

Add harness wrappers to `TestBtcTxBuilder.sol` (import `BtcSignatureLib`):

```solidity
    function buildWithWitness(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes[] memory witnessStack
    ) external pure returns (bytes memory) {
        return BtcTransactionLib.buildWithWitness(transaction, inputIndex, witnessStack);
    }

    function serializeEcdsaSignature(bytes32 r, bytes32 s) external pure returns (bytes memory) {
        return BtcSignatureLib.serializeEcdsaSignature(r, s);
    }

    function p2wpkhWitness(
        bytes32 r,
        bytes32 s,
        bytes memory pubkey
    ) external pure returns (bytes[] memory) {
        return BtcSignatureLib.p2wpkhWitness(r, s, pubkey);
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm compile && pnpm hardhat test nodejs test/bitcoin/BtcSignature.test.ts`
Expected: PASS — DER vectors, reverts, Psbt byte-parity, P2WSH assembly.

- [ ] **Step 5: Full gate + commit**

```bash
git add -A
git commit -m "feat: add canonical DER signatures and witness assembly"
```

---

### Task 9: signet.rs parity fixtures

**Files:**
- Create (scratch, not committed): a throwaway cargo project outside the repo
- Create: `test/bitcoin/fixtures/signet-rs.json`
- Create: `test/bitcoin/SignetRsFixtures.test.ts`

**Interfaces:**
- Consumes: harness `serialize`, `computeTxid`, `buildForSigningSegwit`.

- [ ] **Step 1: Generate fixtures from the actual signet.rs crate**

Create a throwaway cargo project in a temp directory (NOT inside signet.sol):

`/tmp/signet-vectors/Cargo.toml`:

```toml
[package]
name = "signet-vectors"
version = "0.1.0"
edition = "2021"

[dependencies]
signet-rs = { path = "/Users/felipesousapessina/Documents/signet/currently-working/signet.rs" }
hex = "0.4"
```

`/tmp/signet-vectors/src/main.rs`:

```rust
use signet_rs::bitcoin::types::{
    Amount, EcdsaSighashType, Hash, LockTime, OutPoint, ScriptBuf, Sequence, TxIn, TxOut, Txid,
    Version, Witness,
};
use signet_rs::bitcoin::BitcoinTransaction;

fn txin(txid_display_hex: &str, vout: u32, sequence: u32, witness: Vec<Vec<u8>>) -> TxIn {
    TxIn {
        previous_output: OutPoint {
            txid: Txid(Hash::from_hex(txid_display_hex).unwrap()),
            vout,
        },
        script_sig: ScriptBuf::default(),
        sequence: Sequence(sequence),
        witness: Witness::from_slice(&witness),
    }
}

fn txout(value: u64, script_hex: &str) -> TxOut {
    TxOut {
        value: Amount::from_sat(value),
        script_pubkey: ScriptBuf(hex::decode(script_hex).unwrap()),
    }
}

fn main() {
    let script_code = "76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
    let p2wpkh = "001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
    let txid_a = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

    // 1. segwit preimage, single input
    let tx1 = BitcoinTransaction {
        version: Version::Two,
        lock_time: LockTime::from_height(500_000).unwrap(),
        input: vec![txin(txid_a, 1, 0xffffffff, vec![])],
        output: vec![txout(90_000_000, script_code)],
    };
    let preimage = tx1.build_for_signing_segwit(
        EcdsaSighashType::All,
        0,
        &ScriptBuf(hex::decode(script_code).unwrap()),
        100_000_000,
    );

    // 2. segwit serialization, two inputs with witnesses
    let tx2 = BitcoinTransaction {
        version: Version::Two,
        lock_time: LockTime::from_height(200_000).unwrap(),
        input: vec![
            txin(&"11".repeat(32), 0, 0xffffffff, vec![vec![0x30; 72], vec![0x03; 33]]),
            txin(&"22".repeat(32), 1, 0xffffffff, vec![vec![0x30; 71], vec![0x02; 33]]),
        ],
        output: vec![txout(80_000, p2wpkh)],
    };

    // 3. legacy serialization + txid (no witnesses)
    let tx3 = BitcoinTransaction {
        version: Version::Two,
        lock_time: LockTime::from_height(100_000).unwrap(),
        input: vec![txin(&"ab".repeat(32), 0, 0xffffffff, vec![])],
        output: vec![txout(500_000_000, script_code)],
    };

    // 4. empty-input disambiguation (segwit layout)
    let tx4 = BitcoinTransaction {
        version: Version::Two,
        lock_time: LockTime::from_height(0).unwrap(),
        input: vec![],
        output: vec![txout(1_000, p2wpkh)],
    };

    println!("{{");
    println!("  \"_generatedBy\": \"cargo run in a scratch project with signet-rs as a path dependency; see plan Task 9\",");
    println!("  \"preimageSingleInput\": \"{}\",", hex::encode(&preimage));
    println!("  \"serializedTwoInputSegwit\": \"{}\",", hex::encode(tx2.serialize()));
    println!("  \"serializedLegacy\": \"{}\",", hex::encode(tx3.serialize()));
    println!("  \"txidLegacyDisplay\": \"{}\",", tx3.compute_txid());
    println!("  \"serializedEmptyInputs\": \"{}\"", hex::encode(tx4.serialize()));
    println!("}}");
}
```

Run: `cd /tmp/signet-vectors && cargo run --quiet > /tmp/signet-rs-vectors.json && cat /tmp/signet-rs-vectors.json`
Expected: valid JSON with five hex values. If a signet.rs type signature differs (e.g. `Sequence` construction), adapt the generator to the crate — the crate is the oracle. Copy the output to `test/bitcoin/fixtures/signet-rs.json`.

- [ ] **Step 2: Write the fixture test**

Create `test/bitcoin/SignetRsFixtures.test.ts`:

```typescript
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { network } from "hardhat";
import "@nomicfoundation/hardhat-toolbox-viem";
import { Hex } from "viem";
import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

type Harness = ContractReturnType<"contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder">;
type BtcTx = Parameters<Harness["read"]["serialize"]>[0][0];

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SCRIPT_CODE: Hex = "0x76a914cb8a3018cf279311b148cb8d13728bd8cbe95bda88ac";
const P2WPKH: Hex = "0x001489abcdefabbaabbaabbaabbaabbaabbaabbaabba";
const TXID_A: Hex = "0xa1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const fx = JSON.parse(
  readFileSync(new URL("./fixtures/signet-rs.json", import.meta.url), "utf8"),
) as Record<string, string>;
const hexOf = (key: string): Hex => `0x${fx[key]}`;

function input(txid: Hex, vout: number, witness: Hex[]): BtcTx["inputs"][number] {
  return { previousOutput: { txid, vout }, scriptSig: "0x", sequence: 0xffffffff, witness };
}

void describe("signet.rs parity fixtures", async () => {
  const { viem } = await network.connect();
  const harness: Harness = await viem.deployContract(
    "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

  void it("BIP-143 preimage matches signet.rs build_for_signing_segwit", async () => {
    const tx: BtcTx = { version: 2, lockTime: 500_000, inputs: [input(TXID_A, 1, [])], outputs: [{ value: 90_000_000n, scriptPubkey: SCRIPT_CODE }] };
    assert.equal(await harness.read.buildForSigningSegwit([tx, 0n, SCRIPT_CODE, 100_000_000n]), hexOf("preimageSingleInput"));
  });

  void it("segwit serialization matches signet.rs serialize()", async () => {
    const tx: BtcTx = {
      version: 2, lockTime: 200_000,
      inputs: [
        input(`0x${"11".repeat(32)}`, 0, [`0x${"30".repeat(72)}`, `0x${"03".repeat(33)}`]),
        input(`0x${"22".repeat(32)}`, 1, [`0x${"30".repeat(71)}`, `0x${"02".repeat(33)}`]),
      ],
      outputs: [{ value: 80_000n, scriptPubkey: P2WPKH }],
    };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedTwoInputSegwit"));
  });

  void it("legacy serialization and txid match signet.rs", async () => {
    const tx: BtcTx = { version: 2, lockTime: 100_000, inputs: [input(`0x${"ab".repeat(32)}`, 0, [])], outputs: [{ value: 500_000_000n, scriptPubkey: SCRIPT_CODE }] };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedLegacy"));
    assert.equal(await harness.read.computeTxid([tx]), hexOf("txidLegacyDisplay"));
  });

  void it("empty-input serialization matches signet.rs disambiguation rule", async () => {
    const tx: BtcTx = { version: 2, lockTime: 0, inputs: [], outputs: [{ value: 1_000n, scriptPubkey: P2WPKH }] };
    assert.equal(await harness.read.serialize([tx]), hexOf("serializedEmptyInputs"));
  });
});
```

- [ ] **Step 3: Run test to verify it passes**

Run: `pnpm hardhat test nodejs test/bitcoin/SignetRsFixtures.test.ts`
Expected: PASS — executable proof of "same model as signet.rs". (`txidLegacyDisplay` comes from signet.rs `Display`, which prints display order — matching our display-order `computeTxid`.)

- [ ] **Step 4: Commit**

```bash
git add test/bitcoin/fixtures/signet-rs.json test/bitcoin/SignetRsFixtures.test.ts
git commit -m "test: pin signet.rs parity fixtures"
```

---

### Task 10: MPC demo (`requestSignatureForBtcTransfer`) + Ignition + integration typecheck

**Files:**
- Modify: `contracts/utils/TestBtcTxBuilder.sol`
- Create: `ignition/modules/TestBtcTxBuilder.ts`
- Create: `test/bitcoin/BtcSignRequest.test.ts`

**Interfaces:**
- Consumes: `IChainSignatures`, `segwitSignatureHash`.
- Produces:

```solidity
function requestSignatureForBtcTransfer(
    bytes32 prevTxid,          // display order
    uint32 prevVout,
    bytes memory scriptCode,
    uint64 inputValue,
    bytes memory recipientScriptPubkey,
    uint64 sendValue,
    uint32 keyVersion,
    string memory path,
    string memory algo,
    string memory dest,
    string memory params
) external payable;
```

- [ ] **Step 1: Write the failing test**

Create `test/bitcoin/BtcSignRequest.test.ts` — deploy a mock signer capturing the payload, assert the requested digest equals the harness-computed one. Add the tiny mock inline in `contracts/mocks/MockChainSignatures.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IChainSignatures} from "../interfaces/IChainSignatures.sol";

contract MockChainSignatures is IChainSignatures {
    SignRequest public lastRequest;
    uint256 public lastValue;

    function sign(SignRequest memory _request) external payable {
        lastRequest = _request;
        lastValue = msg.value;
    }
}
```

```typescript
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
    const mock = await viem.deployContract("contracts/mocks/MockChainSignatures.sol:MockChainSignatures");
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [mock.address]);

    const deposit = parseEther("0.001");
    await harness.write.requestSignatureForBtcTransfer(
      [PREV_TXID, 0, SCRIPT_CODE, 100_000n, DEST_SCRIPT, 90_000n, 0, "bitcoin,1", "ecdsa", "", ""],
      { value: deposit },
    );

    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [{ previousOutput: { txid: PREV_TXID, vout: 0 }, scriptSig: "0x", sequence: 0xffffffff, witness: [] }],
      outputs: [{ value: 90_000n, scriptPubkey: DEST_SCRIPT }],
    };
    const expectedDigest = await harness.read.segwitSignatureHash([tx, 0n, SCRIPT_CODE, 100_000n]);

    const [payload, path, keyVersion] = await mock.read.lastRequest();
    assert.equal(payload, expectedDigest);
    assert.equal(path, "bitcoin,1");
    assert.equal(keyVersion, 0);
    assert.equal(await mock.read.lastValue(), deposit);
  });
});
```

- [ ] **Step 2: Run to verify it fails** — `pnpm compile` → FAIL (no `requestSignatureForBtcTransfer`, no mock).

- [ ] **Step 3: Implement demo function + mock + Ignition module**

Add to `TestBtcTxBuilder.sol` (imports: `TxIn`, `TxOut`, `OutPoint` from BtcTypes):

```solidity
    /// @dev Demo of the MPC flow: build a 1-in/1-out P2WPKH spend, compute the
    ///      BIP-143 digest on-chain, and request the signature from ChainSignatures.
    function requestSignatureForBtcTransfer(
        bytes32 prevTxid,
        uint32 prevVout,
        bytes memory scriptCode,
        uint64 inputValue,
        bytes memory recipientScriptPubkey,
        uint64 sendValue,
        uint32 keyVersion,
        string memory path,
        string memory algo,
        string memory dest,
        string memory params
    ) external payable {
        TxIn[] memory inputs = new TxIn[](1);
        inputs[0] = TxIn({
            previousOutput: OutPoint({txid: prevTxid, vout: prevVout}),
            scriptSig: "",
            sequence: 0xffffffff,
            witness: new bytes[](0)
        });
        TxOut[] memory outputs = new TxOut[](1);
        outputs[0] = TxOut({value: sendValue, scriptPubkey: recipientScriptPubkey});

        BitcoinTransaction memory transaction =
            BitcoinTransaction({version: 2, lockTime: 0, inputs: inputs, outputs: outputs});

        signer.sign{value: msg.value}(
            IChainSignatures.SignRequest({
                payload: BtcTransactionLib.segwitSignatureHash(transaction, 0, scriptCode, inputValue),
                path: path,
                keyVersion: keyVersion,
                algo: algo,
                dest: dest,
                params: params
            })
        );
    }
```

Create `contracts/mocks/MockChainSignatures.sol` (code in Step 1). Create `ignition/modules/TestBtcTxBuilder.ts`:

```typescript
import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const DEFAULT_SIGNER_ADDRESS = "0x83458E8Bf8206131Fe5c05127007FA164c0948A2"; // ChainSignatures on Sepolia

const TestBtcTxBuilderModule = buildModule("TestBtcTxBuilder", (m) => {
  const signerAddress = m.getParameter("signerAddress", DEFAULT_SIGNER_ADDRESS);
  const testBtcTxBuilder = m.contract("TestBtcTxBuilder", [signerAddress]);
  return { testBtcTxBuilder };
});

export default TestBtcTxBuilderModule;
```

- [ ] **Step 4: Run to verify it passes + integration test still compiles**

Run: `pnpm compile && pnpm hardhat test nodejs test/bitcoin/BtcSignRequest.test.ts && pnpm typecheck`
Expected: PASS; `test-integration/requestSignature.integration.ts` typechecks unchanged (same 13-param EVM harness signature).

- [ ] **Step 5: Full gate + commit**

```bash
git add -A
git commit -m "feat: add BTC MPC sign-request demo and ignition module"
```

---

### Task 11: Bitcoin regtest end-to-end (opt-in)

**Files:**
- Create: `scripts/btc-regtest.sh`
- Create: `test-integration/btcRegtest.integration.ts`
- Modify: `package.json` (add `test:integration:btc` script)

**Interfaces:**
- Consumes: harness `segwitSignatureHash`, `p2wpkhWitness`, `buildWithWitness`, `computeTxid`.

- [ ] **Step 1: Write the regtest helper script**

Create `scripts/btc-regtest.sh` (`chmod +x`):

```bash
#!/usr/bin/env bash
# Starts (or stops) a throwaway bitcoind regtest node in Docker for the BTC e2e suite.
set -euo pipefail

NAME=signet-btc-regtest
RPC_PORT=18443

case "${1:-start}" in
  start)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -p ${RPC_PORT}:${RPC_PORT} bitcoin/bitcoin:latest \
      bitcoind -regtest -server=1 -txindex=1 -fallbackfee=0.0001 \
      -rpcuser=signet -rpcpassword=signet -rpcbind=0.0.0.0 -rpcallowip=0.0.0.0/0 \
      -rpcport=${RPC_PORT}
    echo "waiting for bitcoind RPC..."
    for _ in $(seq 1 30); do
      if curl -s --user signet:signet -H 'content-type: application/json' \
        -d '{"jsonrpc":"1.0","id":"ping","method":"getblockchaininfo","params":[]}' \
        "http://127.0.0.1:${RPC_PORT}/" >/dev/null 2>&1; then
        echo "bitcoind regtest ready on :${RPC_PORT}"; exit 0
      fi
      sleep 1
    done
    echo "bitcoind did not become ready" >&2; exit 1
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    ;;
  *)
    echo "usage: $0 [start|stop]" >&2; exit 2
    ;;
esac
```

Add to `package.json` scripts: `"test:integration:btc": "hardhat test nodejs test-integration/btcRegtest.integration.ts"`.

- [ ] **Step 2: Write the e2e test with auto-skip**

Create `test-integration/btcRegtest.integration.ts`:

```typescript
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

  void it("spends a real P2WPKH UTXO with an on-chain-built transaction", { skip: !available && "bitcoind regtest not reachable (run scripts/btc-regtest.sh start)" }, async () => {
    const { viem } = await network.connect();
    const harness: Harness = await viem.deployContract(
      "contracts/utils/TestBtcTxBuilder.sol:TestBtcTxBuilder", [ZERO_ADDRESS]);

    // Deterministic key; its P2WPKH address receives a coinbase output.
    const privateKey = hexToBytes("0x2222222222222222222222222222222222222222222222222222222222222222");
    const publicKey = secp256k1.getPublicKey(privateKey, true);
    const pubkeyHash = ripemd160(sha256(publicKey));
    const ours = payments.p2wpkh({ hash: pubkeyHash, network: networks.regtest });
    const scriptCode = concat(["0x76a914", bytesToHex(pubkeyHash), "0x88ac"]);

    // Fund: mine a block to our address, then 100 more to mature the coinbase.
    await rpc("createwallet", ["e2e", false, false, "", false, true]).catch(() => undefined);
    const minerAddress = await rpc<string>("getnewaddress", [], "e2e");
    const [ourBlockHash] = await rpc<string[]>("generatetoaddress", [1, ours.address!]);
    await rpc("generatetoaddress", [100, minerAddress]);
    const block = await rpc<{ tx: Array<{ txid: string; vout: Array<{ value: number; scriptPubKey: { hex: string } }> }> }>(
      "getblock", [ourBlockHash, 2]);
    const coinbase = block.tx[0];
    const utxoValueSats = BigInt(Math.round(coinbase.vout[0].value * 1e8));
    const feeSats = 1_000n;

    // Build the spend on-chain, sign with noble, assemble witness on-chain.
    const tx: BtcTx = {
      version: 2,
      lockTime: 0,
      inputs: [{ previousOutput: { txid: `0x${coinbase.txid}`, vout: 0 }, scriptSig: "0x", sequence: 0xffffffff, witness: [] }],
      outputs: [{ value: utxoValueSats - feeSats, scriptPubkey: bytesToHex(ours.output!) }],
    };
    const digest = await harness.read.segwitSignatureHash([tx, 0n, scriptCode, utxoValueSats]);
    const sig = secp256k1.Signature.fromBytes(
      secp256k1.sign(hexToBytes(digest), privateKey, { prehash: false, lowS: true }),
    );
    const pad32 = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}`;
    const witness = await harness.read.p2wpkhWitness([pad32(sig.r), pad32(sig.s), bytesToHex(publicKey)]);
    const raw = await harness.read.buildWithWitness([tx, 0n, [...witness]]);

    // Broadcast and confirm.
    const broadcastTxid = await rpc<string>("sendrawtransaction", [raw.slice(2)]);
    const expectedTxid = await harness.read.computeTxid([tx]);
    assert.equal(`0x${broadcastTxid}`, expectedTxid, "node txid must equal computeTxid");
    await rpc("generatetoaddress", [1, minerAddress]);
    const confirmed = await rpc<{ confirmations: number }>("getrawtransaction", [broadcastTxid, true]);
    assert.ok(confirmed.confirmations >= 1, "transaction must confirm");
  });
});
```

Note: `node:test`'s `skip` option string form — if the installed runner rejects the object form, use `it.skip(...)` selected once at module load (`const testFn = available ? it : it.skip`) — that stays deterministic per environment.

- [ ] **Step 3: Run without Docker (skip path), then with Docker (real path)**

Run: `pnpm test:integration:btc` → expected: 1 skipped.
Run: `./scripts/btc-regtest.sh start && pnpm test:integration:btc && ./scripts/btc-regtest.sh stop` → expected: PASS — broadcast accepted, txid matches, 1 confirmation.

- [ ] **Step 4: Commit**

```bash
git add scripts/btc-regtest.sh test-integration/btcRegtest.integration.ts package.json
git commit -m "test: add opt-in bitcoind regtest end-to-end suite"
```

---

### Task 12: Mutation pass + final verification

**Files:**
- No permanent changes (each mutation is applied, tested, reverted).

**Interfaces:** none — this validates the test suite itself.

- [ ] **Step 1: Run the mutation checklist**

For each mutation: apply the edit, run `pnpm test:unit`, confirm **at least one test fails**, then `git checkout -- <file>`. If a mutant survives, STOP — add a killing vector to the relevant test file, commit it, then continue. The ten mutations:

1. `BtcTransactionLib.buildForSigningSegwit`: change the suffix `BtcEncoding.writeUint32LE(uint32(SIGHASH_ALL))` → `abi.encodePacked(SIGHASH_ALL)` (1-byte suffix — the old library's bug). Killers: sighash differential + BIP-143 + signet.rs fixtures.
2. Same function: delete the suffix line entirely. Killers: same.
3. `BtcEncoding.reverseBytes32`: return `v` unchanged. Killers: serialization/txid differentials.
4. `BtcEncoding.writeVarInt`: change `if (v < 0xfd)` → `if (v <= 0xfd)`. Killers: varint boundary vectors.
5. `BtcTransactionLib.buildForSigningSegwit`: replace `BtcEncoding.writeVarSlice(scriptCode)` → `scriptCode` (drop length prefix). Killers: sighash differential + BIP-143.
6. `BtcTransactionLib.serialize`: add `abi.encodePacked(SEGWIT_MARKER, SEGWIT_FLAG)` into `_serializeWithoutWitness` (marker/flag in txid path). Killers: txid differential + legacy serialization.
7. `EVMTransactionLib._coreFields`: swap the `maxPriorityFeePerGas` and `maxFeePerGas` lines. Killers: every EVM differential vector.
8. `EVMTransactionLib.buildWithSignature`: change `.p(uint256(signature.r))` → `.p(abi.encodePacked(signature.r))` (32-byte string — the old bug). Killers: leading-zero signature vectors.
9. `BtcSignatureLib._derInteger`: replace the trim loop with `uint256 len = 32;` fixed. Killers: leading-zero DER vectors.
10. `BtcSignatureLib._derInteger`: remove the `needsPad` 0x00 prefix logic. Killers: high-bit DER vectors.

- [ ] **Step 2: Record results**

Append a short section to the PR/task report (not the repo): mutation number → killing test file(s). All ten must be killed.

- [ ] **Step 3: Final full gate**

Run: `pnpm compile && pnpm test:unit && pnpm lint && pnpm typecheck && pnpm format && git status --short`
Expected: everything green; working tree clean (no leftover mutations).

- [ ] **Step 4: Final commit (only if fixes were added during mutation testing)**

```bash
git add -A
git commit -m "test: strengthen vectors found by mutation pass"
```

---

## Plan Self-Review Notes

- Spec coverage: toolchain (T1), EVM lib + sentinel + minimal-int v/r/s + old-lib removal (T2), EVM e2e (T3), BtcTypes/BtcEncoding + legacy-BTC removal (T4), serialize/computeTxid incl. empty-input rule + version errors (T5), BIP-143 preimage/digest + regression + reverts (T6), official BIP-143 fixtures with intermediates (T7), canonical DER + low-S/zero reverts + witness assembly + Psbt parity (T8), signet.rs parity fixtures (T9), MPC demos + Ignition + integration-test compatibility (T10), regtest e2e + auto-skip (T11), mutation pass (T12).
- Known judgment calls encoded above: BIP-143's native-P2WPKH vector is version 1, so library-level preimage assertions run only on version-2 vectors while version-1 vectors are validated by TS-side reconstruction (Task 7 explains the mechanics); bitcoinjs-lib serializes empty-input txs as legacy, so that case is pinned by hand-built bytes + signet.rs fixture instead (Task 5).
- External-API caveats are marked at their call sites (solady List API, noble sign options, node:test skip form) — in each case the golden assertions define correctness and the engineer adapts call syntax only.
