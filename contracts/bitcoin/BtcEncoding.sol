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
