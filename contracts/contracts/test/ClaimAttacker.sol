// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {externalEuint8} from "@fhevm/solidity/lib/FHE.sol";

interface IOddDoor {
    function join(externalEuint8 encPick, bytes calldata inputProof) external payable;
    function requestClaim(uint256 r) external;
    function claim(uint256 r, bytes calldata cleartexts, bytes calldata proof) external;
    function refund(uint256 r) external;
}

/// @dev Test-only: a player contract that tries to re-enter claim/refund when paid.
contract ClaimAttacker {
    IOddDoor public immutable game;
    uint256 public round;
    bytes public cleartexts;
    bytes public proof;
    bytes public reentryError;
    uint256 public payments;

    constructor(IOddDoor g) {
        game = g;
    }

    function join(externalEuint8 encPick, bytes calldata inputProof) external payable {
        game.join{value: msg.value}(encPick, inputProof);
    }

    function requestClaim(uint256 r) external {
        game.requestClaim(r);
    }

    function claim(uint256 r, bytes calldata c, bytes calldata p) external {
        round = r;
        cleartexts = c;
        proof = p;
        game.claim(r, c, p);
    }

    function refund(uint256 r) external {
        round = r;
        game.refund(r);
    }

    receive() external payable {
        payments += 1;
        if (payments > 1) return;
        try game.claim(round, cleartexts, proof) {} catch (bytes memory err) {
            reentryError = err;
        }
        try game.refund(round) {} catch (bytes memory err) {
            if (reentryError.length == 0) reentryError = err;
        }
    }
}
