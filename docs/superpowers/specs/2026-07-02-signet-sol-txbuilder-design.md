# signet.sol Transaction Builder Redesign — Design Spec

**Date:** 2026-07-02
**Status:** Approved (design review with user)
**Repo:** signet.sol (github.com/sig-net/signet.sol)

## Motivation

signet.sol's current libraries (`EVMTxBuilder`, `BTCTxBuilder`) predate signet.rs and don't follow its model. The BTC library is prototype-grade and has real bugs (1-byte sighash suffix where BIP-143 requires 4-byte little-endian; broken low-S normalization heuristic), its tests are disabled, and the EVM library has a latent signed-encoding bug (r/s written as fixed 32-byte strings instead of minimal RLP integers). This spec replaces both with a faithful Solidity port of the signet.rs model — typed transaction structs, a consensus-encoding layer, and the same API verbs — covering modern transaction types only, verified by in-depth golden tests against independent reference implementations.

## Goals

- Solidity libraries mirroring signet.rs's model: typed structs + `buildForSigning…` (exact signing preimage bytes), `buildWithSignature`/`buildWithWitness` (broadcast-ready bytes), `computeTxid`, DER signature utils.
- Modern transaction types only: EIP-1559 (type 2) for EVM; SegWit v0 (P2WPKH + P2WSH spends, `SIGHASH_ALL`, tx version 2) for Bitcoin.
- Byte-for-byte golden tests against viem (EVM) and bitcoinjs-lib (BTC), plus static fixtures from the official BIP-143 spec vectors and from the signet.rs crate itself.
- Keep the ChainSignatures MPC integration path working: harness contracts demo computing a digest on-chain and calling `IChainSignatures.sign`.

## Non-Goals

- Taproot (not in signet.rs's model; future work), PSBT, JSON parsing, legacy (pre-SegWit) sighash, sighash types other than `SIGHASH_ALL`, EIP-2930/legacy EVM tx types, RLP decoding, address derivation.
- Gas micro-optimization at the cost of auditability. Correctness and readability first; no quadratic-concat silliness, but no assembly golf.

## Reference Model (signet.rs)

signet.rs layers: typed primitives inspired by rust-bitcoin (`Version`, `LockTime`, `Sequence`, `Amount`, `ScriptBuf`, `Witness`, `OutPoint`, `TxIn`, `TxOut`, `EcdsaSighashType`), a consensus-encoding layer (varint/LE writers, `Encodable`), transaction types (`EVMTransaction`, `BitcoinTransaction`) whose `build_for_signing…` methods return preimage bytes (caller hashes) and whose `build_with_signature`/`build_with_witness` return broadcast bytes, plus `compute_txid`, DER utils, and signer request/response types. Its tests are differential golden tests against alloy and rust-bitcoin. The Solidity port mirrors the model and API verbs; Rust-specific surface (fluent builder, `from_json`, borsh/serde, PSBT) is intentionally not ported — Solidity named-field struct literals replace the fluent builder.

## Architecture & File Layout

```
contracts/
  interfaces/IChainSignatures.sol      (unchanged)
  evm/
    EVMTransactionLib.sol              structs + buildForSigning / buildWithSignature / hashForSigning
  bitcoin/
    BtcTypes.sol                       structs + constants + custom errors
    BtcEncoding.sol                    varint, LE writers, sha256d, var-slice and witness-stack encoding
    BtcTransactionLib.sol              serialize, computeTxid, buildForSigningSegwit, segwitSignatureHash, buildWithWitness
    BtcSignatureLib.sol                canonical DER encoding, low-S check, P2WPKH witness helper
  utils/
    TestEVMTxBuilder.sol               harness (adapted): exposes lib + requestSignatureForErc20Transfer demo
    TestBtcTxBuilder.sol               harness (new): exposes lib + requestSignatureForBtcTransfer demo
  mocks/                               (unchanged: TestERC20, TestERC721)
```

Deleted: `contracts/libraries/EVMTxBuilder.sol`, `contracts/libraries/BTCTxBuilder.sol`, `modules/EVMTxBuilder.ts` (obsolete Ignition module for the standalone library). All library functions are `internal` (`pure` where possible) so they inline with no deploy-time linking.

## Toolchain (modernized for the rewrite)

Latest stable everything, verified against the npm registry at spec time (2026-07-02): Solidity **0.8.35** (optimizer + viaIR kept, default evmVersion), Hardhat **^3.9**, viem **^2.54**, `@nomicfoundation/hardhat-toolbox-viem` ^5, Ignition ^3.1, OpenZeppelin **5.6** (mocks only), `@noble/curves`/`@noble/hashes` **^2.2**, **bitcoinjs-lib ^7** (now stable: ESM-native, Uint8Array-based — fits the repo's `"type": "module"`), ESLint **10** (flat config, as today), Prettier ^3.9, pnpm **11**, Node **24 LTS** (`engines` field added). TypeScript **6.0** attempted first; if the Hardhat 3 / typescript-eslint toolchain doesn't resolve TS 6 cleanly (it shipped 2026-06-18), pin latest 5.x and note it — both are current.

RLP writing moves from the deprecated `@eth-optimism/contracts` `Lib_RLPWriter` (unmaintained legacy monorepo package, last published years ago) to **solady's `LibRLP`** — the actively maintained de-facto standard, whose builder API (`LibRLP.p().p(chainId).p(nonce)….encode()`) supports minimal-big-endian uints, byte strings, and the nested lists the access list needs, and incidentally mirrors signet.rs's `RlpStream` usage. The swap is riskless because the EVM golden suite pins every output byte-for-byte against viem; addresses and storage keys are passed as `abi.encodePacked(...)` byte strings, `v`/`r`/`s` as uints for minimal-integer encoding.

## EVM Library

```solidity
struct AccessListEntry { address addr; bytes32[] storageKeys; }

struct Signature { uint8 v; bytes32 r; bytes32 s; }   // v = y-parity (0 or 1)

struct EVMTransaction {
    uint64  chainId;
    uint64  nonce;
    uint128 maxPriorityFeePerGas;
    uint128 maxFeePerGas;
    uint128 gasLimit;
    address to;                 // address(0) ⇒ contract creation (empty RLP destination)
    uint128 value;              // wei
    bytes   input;              // calldata (initcode when to == address(0))
    AccessListEntry[] accessList;
}
```

The struct is exactly the nine fields of the canonical EIP-1559 payload, declared in the EIP's RLP order. Field widths mirror signet.rs (u64/u128) rather than the old lib's uint256 — RLP output is identical for equal values, and the narrower types encode consensus bounds (e.g. nonce is u64 at consensus level) in the type system. signet.rs's `to: Option<Address>` maps to a documented sentinel instead of the old lib's `hasTo` flag: `to == address(0)` means contract creation. Consequence (accepted): a transaction *sending to* the zero address is not expressible — not a real use case (deliberate burns use `0xdead…`), and one documented rule beats a flag every construction site must set.

Functions (`library EVMTransactionLib`, attached via `using EVMTransactionLib for EVMTransaction`):

- `buildForSigning(tx) → bytes` — `0x02 || RLP([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to-or-empty, value, input, accessList])`. `to == address(0)` encodes the destination as the empty byte string (contract creation). Access list encodes as a list of `[address, [key, …]]` pairs.
- `buildWithSignature(tx, sig) → bytes` — same list with `v, r, s` appended. **v, r, s are RLP-encoded as unsigned integers (minimal big-endian bytes)**, matching alloy/viem: `v = 0` encodes as empty string `0x80`; r/s with leading zero bytes are trimmed. This deliberately deviates from both the old Solidity lib and signet.rs itself, which write r/s as fixed 32-byte strings — a latent bug that produces non-canonical encodings for the ~1-in-128 signatures where r or s has a leading zero byte.
- `hashForSigning(tx) → bytes32` — `keccak256(buildForSigning(tx))`; the digest passed to `IChainSignatures.sign`.

## Bitcoin Library

```solidity
struct OutPoint { bytes32 txid; uint32 vout; }        // txid in display order (as block explorers show); encoder reverses to wire order
struct TxIn  { OutPoint previousOutput; bytes scriptSig; uint32 sequence; bytes[] witness; }
struct TxOut { uint64 value; bytes scriptPubkey; }    // value in satoshis
struct BitcoinTransaction { uint32 version; uint32 lockTime; TxIn[] inputs; TxOut[] outputs; }
```

`version` is a raw uint32 validated where it matters (signet.rs's `Version` enum One/Two becomes `require version ∈ {1, 2}` on serialization paths, and `version == 2` on the SegWit signing path, mirroring signet.rs's panic). `lockTime` is a raw uint32 — the wire format is u32 LE regardless of height/time interpretation, so no height/time split is needed on-chain. `SIGHASH_ALL = 0x01` is the only supported sighash type.

`BtcEncoding` (internal helpers): `writeVarInt(uint64)`, `writeUint32LE`, `writeUint64LE`, `writeVarSlice(bytes)` (varint length prefix + bytes), `reverseBytes32`, `sha256d(bytes) → bytes32`, witness-stack encoding (varint item count, then var-slices).

Functions (`library BtcTransactionLib`, attached via `using`):

- `serialize(tx) → bytes` — BIP-144 serialization (marker `0x00`, flag `0x01`, witness section) when any input has a non-empty witness stack **or** the input list is empty (mirrors signet.rs's `uses_segwit_serialization` disambiguation rule); otherwise the legacy layout `version ‖ inputs ‖ outputs ‖ locktime`.
- `computeTxid(tx) → bytes32` — sha256d over the witness-stripped serialization (BIP-141), returned in **display order** so the result can be fed directly into `OutPoint.txid`.
- `buildForSigningSegwit(tx, inputIndex, scriptCode, value) → bytes` — the exact BIP-143 preimage: `version LE ‖ sha256d(all outpoints) ‖ sha256d(all sequences) ‖ outpoint[i] ‖ varSlice(scriptCode) ‖ value LE ‖ sequence[i] LE ‖ sha256d(all outputs) ‖ locktime LE ‖ uint32 LE SIGHASH_ALL`. `scriptCode` is passed raw; the function writes the varint length prefix. For P2WPKH the caller passes the standard `76a914{20-byte pubkey hash}88ac` script; for P2WSH the witness script. The preimage must not include BIP-144 marker/flag bytes and must be unaffected by witness data already attached to other inputs (signet.rs regression case). Reverts on `version != 2` or `inputIndex >= inputs.length`.
- `segwitSignatureHash(tx, inputIndex, scriptCode, value) → bytes32` — `sha256d(buildForSigningSegwit(…))`, returned raw (no byte reversal); the digest passed to `IChainSignatures.sign`.
- `buildWithWitness(tx, inputIndex, witnessStack) → bytes` — sets `inputs[inputIndex].witness = witnessStack` on the in-memory struct and returns `serialize(tx)`. P2WPKH stack: `[DER-sig ‖ sighash-byte, compressed pubkey]`; P2WSH stack: script-specific items ending with the witness script.

Functions (`library BtcSignatureLib`):

- `serializeEcdsaSignature(bytes32 r, bytes32 s) → bytes` — canonical DER `30 len 02 len(r) r 02 len(s) s` with **minimal-length integers** (leading zero bytes trimmed; `0x00` prepended when the high bit is set), followed by the `0x01` sighash byte. Reverts `HighSValue` if `s > secp256k1_n / 2` (BIP-62 low-S is required for standardness; the MPC signer emits low-S, and silently rewriting signatures on-chain — what the old lib attempted, buggily — is the wrong layer). Reverts `ZeroSignatureValue` if `r == 0` or `s == 0`. The minimal-integer trimming deliberately deviates from signet.rs, whose DER util does not trim and emits non-canonical DER for r/s with leading zero bytes.
- `p2wpkhWitness(bytes32 r, bytes32 s, bytes pubkey) → bytes[]` — convenience: `[serializeEcdsaSignature(r, s), pubkey]`.

### Mapping to signet.rs (verified against its source)

Direct ports: `serialize` ← `BitcoinTransaction::serialize()`, `computeTxid` ← `compute_txid()`, `buildForSigningSegwit` ← `build_for_signing_segwit()` (the `sighash_type` parameter is dropped — signet.rs's enum only contains `All`, which we hardcode), `buildWithWitness` ← `build_with_witness()` (the `tx_type` parameter is dropped — it only existed to reject legacy types, which are out of scope entirely), `serializeEcdsaSignature` ← `utils::serialize_ecdsa_signature()` (with the canonical-DER and low-S corrections above). Convenience additions with no signet.rs counterpart: `segwitSignatureHash` (signet.rs returns the preimage and callers hash it off-chain; on-chain callers need the `bytes32` digest for `IChainSignatures.sign`, so we provide the sha256d step) and `p2wpkhWitness` (signet.rs callers hand-assemble `vec![sig, pubkey]`). Not ported, per Non-Goals: `build_for_signing_legacy`, `build_with_script_sig`, `utils::build_script_sig` (all legacy), `to_psbt`, `from_json`, `serialize_ecdsa_signature_from_str`.

Byte-order deviation (cleanup): signet.rs's `Hash` type is internally inconsistent — `from_hex` stores display-order bytes while `compute_txid` stores wire-order bytes, and `encode`/`Display` both unconditionally reverse, so `from_hex(x).to_string() != x` and a computed txid cannot be fed back into an `OutPoint`. We standardize on one rule: every `bytes32` txid in the struct API is display order, and the encoder reverses to wire order at the serialization boundary — which is why `computeTxid`'s result plugs directly into `OutPoint.txid`.

## Error Handling

Typed custom errors instead of signet.rs's panics; all validation is explicit reverts, no silent normalization: `UnsupportedVersion(uint32)`, `SegwitRequiresVersion2(uint32)`, `InputIndexOutOfBounds(uint256, uint256)`, `HighSValue()`, `ZeroSignatureValue()`. Solidity 0.8 checked arithmetic covers overflow. Functions never mutate caller-visible state beyond documented in-memory writes (`buildWithWitness` documents that it sets the witness on the passed struct).

## Test Harness Contracts

`TestEVMTxBuilder` (adapted): thin `external` wrappers over the lib for TS tests, plus `requestSignatureForErc20Transfer(…)` — builds ERC20 `transfer` calldata on-chain, computes `hashForSigning`, calls `signer.sign{value: msg.value}` (existing demo, re-pointed at the new lib). `TestBtcTxBuilder` (new): wrappers over `serialize` / `computeTxid` / `buildForSigningSegwit` / `segwitSignatureHash` / `buildWithWitness` / `serializeEcdsaSignature` / `p2wpkhWitness`, plus `requestSignatureForBtcTransfer(…)` — builds a one-input P2WPKH spend, computes the segwit digest on-chain, calls `signer.sign`. Both take the `IChainSignatures` address in the constructor. The Ignition module `ignition/modules/TestEVMTxBuilder.ts` gains a sibling for `TestBtcTxBuilder`; `test-integration/requestSignature.integration.ts` is adapted to the new ABI and stays `describe.skip` (finishing it is out of scope here).

## Golden Testing Strategy

Three independent oracles, all byte-for-byte, run with the existing Hardhat 3 + `node:test` + viem setup. Tests are deterministic — fixed vector tables, no branching, synthetic signatures where validity isn't required. New dev deps: `bitcoinjs-lib` ^7, `@noble/hashes` ^2.2, `solady` (`@noble/curves`, `viem` already present; `@eth-optimism/contracts` removed). All existing deps bumped per the Toolchain section.

**1. EVM vs viem (`test/evm/EVMTransactionLib.test.ts`).** For each vector: contract `buildForSigning` == viem `serializeTransaction`, `hashForSigning` == viem `keccak256`, and `buildWithSignature` == viem serialization with the same signature. Vector table mirrors signet.rs's edge cases: plain transfer; with calldata; contract creation (`to = address(0)`); access list with one entry / multiple entries / empty; `nonce = 2^64 - 2`; zero value; value > 2^64; chain ids 1 / 10 / 137 / 42161 / 11155111; high gas values; both signature parities. Signed-path vectors include **synthetic r/s with leading zero bytes** (viem accepts explicit signature components) to pin the minimal-integer RLP fix. RLP boundary values: 0, 1, 0x7f, 0x80, 0xff, 0x100, 2^64, 2^128 - 1, each applied to every numeric field whose width admits it. End-to-end: sign with `@noble/curves`, broadcast via `sendRawTransaction` on the local Hardhat node, assert execution — ETH transfer, ERC20 transfer (calldata ABI-encoded on-chain), NFT transfer (calldata encoded with viem), preserving the current suite's behavior.

**2. BTC vs bitcoinjs-lib (`test/bitcoin/BtcTransactionLib.test.ts`).** Digest equality with `Transaction.hashForWitnessV0`, serialization equality with `Transaction.toBuffer`, txid equality with `getId`, and full signed-assembly equality against a bitcoinjs `Psbt`-signed transaction. Vector table mirrors signet.rs: single input with real P2WPKH scriptCode and value; per-input digests over a 3-input tx (each index); multi-output including OP_RETURN and zero-value outputs; 21M-BTC value; RBF sequence `0xfffffffd`; height- and time-based locktimes; prepopulated witness on input 0 must not change input 1's digest (regression); witness serialization with multiple witnesses and mixed empty/non-empty stacks; txid for legacy-serialized and witness-bearing txs; varint boundaries (script/witness item lengths 0, 1, 0xfc, 0xfd, 0xffff crossing encodings); DER vectors with leading-zero r/s, high-bit r/s (0x00 prefix), high-S rejection, zero rejection — DER output cross-checked against `@noble/curves` `Signature.toDERHex` plus the sighash byte.

**3. Static fixtures (`test/bitcoin/fixtures/`).** `bip143.json`: the official BIP-143 spec vectors that use `SIGHASH_ALL` (native P2WPKH, P2SH-P2WPKH as a pure sighash vector, applicable P2WSH cases), asserting intermediate `hashPrevouts` / `hashSequence` / `hashOutputs`, the full preimage, and the final sigHash — this catches blind spots a digest-only comparison can't. `signet-rs.json`: preimages, serializations, and txids generated once by a throwaway harness run against the actual signet.rs crate in this workspace and committed; the fixture header documents the regeneration command. This makes "same model as signet.rs" an executable assertion. The signet.rs fixtures cover preimage/serialization/txid only — not DER, where we intentionally diverge from its non-canonical output.

**4. Mutation pass (post-green).** Deliberately break the implementation and confirm the suite fails, one mutation at a time: flip an endianness conversion; drop or shorten the 4-byte sighash suffix; off-by-one a varint boundary (`0xfc`/`0xfd`); skip the scriptCode length prefix; swap `maxFeePerGas`/`maxPriorityFeePerGas` RLP order; un-trim DER integers; remove the `0x00` DER high-bit prefix; encode r/s as 32-byte strings again; skip witness stripping in `computeTxid`; include marker/flag in the BIP-143 preimage. Any surviving mutant means a missing vector — add it before finishing.

**5. Regtest end-to-end (`test-integration/btcRegtest.integration.ts`, opt-in).** A `test:integration:btc` script runs bitcoind in regtest via Docker (helper script `scripts/btc-regtest.sh`; suite auto-skips when Docker or the container is unavailable so CI never depends on it). Flow: generate a key with `@noble/curves`, derive the P2WPKH address, fund it and mine 101 blocks via RPC, build the spend with `TestBtcTxBuilder` on the local Hardhat node, compute the digest on-chain, sign with noble, assemble the witness on-chain with `buildWithWitness`, `sendrawtransaction` to bitcoind, and assert acceptance, confirmation after mining, and that the node-reported txid equals `computeTxid`. This is the consensus-validity proof analogous to the EVM suite's broadcast tests.

**Scripts.** `test:unit` runs both differential suites and fixtures; `test:integration:btc` runs the regtest suite; existing `lint`, `format`, `typecheck`, `compile` must pass. Existing `test/BTCTxBuilder.test.ts` and `test/EVMTxBuilder.test.ts` are replaced by the new suites.

## Acceptance Criteria

- All differential and fixture tests pass byte-for-byte; the listed mutation set is fully killed; regtest e2e passes locally with Docker.
- Old libraries deleted; harnesses compile against the new libs; `compile`, `lint`, `typecheck`, `format`, `test:unit` all green.
- The Sepolia integration test compiles against the new ABI (still `describe.skip`).
