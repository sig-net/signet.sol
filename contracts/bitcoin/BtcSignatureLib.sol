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
