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
