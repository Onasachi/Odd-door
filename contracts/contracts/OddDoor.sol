// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Odd Door: a confidential minority game
/// @notice Each player pays a fixed entry and secretly picks one of five doors. The least-picked
///         door that has at least one pick wins. Picks and per-door tallies stay encrypted; only the
///         winning door and its pick count are ever made publicly decryptable.
contract OddDoor is ZamaEthereumConfig {
    // ---------------------------------------------------------------- constants

    uint8 public constant DOORS = 5;
    uint256 public constant ENTRY = 0.001 ether;
    uint16 public constant MIN_PLAYERS = 3;
    uint16 public constant MAX_PLAYERS = 50;

    /// @dev Sort key = count << 3 | noise. Empty doors get this so they can never be the minimum.
    uint16 private constant EMPTY_KEY = type(uint16).max;
    /// @dev Tie-break noise range [0, 8). randEuint8 requires a power-of-two bound.
    uint8 private constant NOISE_BOUND = 8;
    uint8 private constant NOISE_BITS = 3;

    // ---------------------------------------------------------------- types

    enum Status {
        Open, // accepting joins (timer starts at the first join)
        Resolving, // result computed, waiting for the public decryption proof
        Settled, // winning door and count verified on-chain
        Cancelled // fewer than MIN_PLAYERS at the timer
    }

    struct Round {
        Status status;
        uint64 closeTime; // 0 until the first join
        uint16 players;
        uint256 pot; // carried in from the last round + ENTRY * players
        uint256 share; // pot / winCount, set once Settled (0 if nobody won)
        uint8 winDoorClear; // valid once Settled
        uint16 winCountClear; // valid once Settled; 0 means no valid door was picked
        euint8 winDoor; // publicly decryptable after resolve
        euint16 winCount; // publicly decryptable after resolve
        euint16[DOORS] count; // never decryptable by anyone
    }

    // ---------------------------------------------------------------- storage

    uint64 public immutable roundDuration;
    uint256 public currentRound;

    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => mapping(address => euint8)) private _pick;
    mapping(uint256 => mapping(address => bool)) public hasJoined;

    /// @dev isWinner[r][player]: set by requestClaim, publicly decryptable at the player's request only.
    mapping(uint256 => mapping(address => ebool)) private _isWinner;
    mapping(uint256 => mapping(address => bool)) public claimRequested;
    mapping(uint256 => mapping(address => bool)) public claimed;
    mapping(uint256 => mapping(address => bool)) public refunded;

    uint256 private _lock = 1;

    // ---------------------------------------------------------------- events

    event Joined(uint256 indexed round, address indexed player, uint16 players, uint64 closeTime);
    event RoundResolving(uint256 indexed round, bytes32 winDoorHandle, bytes32 winCountHandle);
    event RoundSettled(uint256 indexed round, uint8 winDoor, uint16 winCount);
    event RoundCancelled(uint256 indexed round, uint16 players);
    event RoundOpened(uint256 indexed round, uint256 carriedIn);
    event ClaimRequested(uint256 indexed round, address indexed player, bytes32 isWinnerHandle);
    event Claimed(uint256 indexed round, address indexed player, uint256 amount);
    event Refunded(uint256 indexed round, address indexed player, uint256 amount);

    // ---------------------------------------------------------------- errors

    error WrongEntry();
    error RoundNotOpen();
    error RoundClosed();
    error RoundFull();
    error AlreadyJoined();
    error TimerRunning();
    error NoPlayers();
    error NotResolving();
    error NotSettled();
    error NotCancelled();
    error NoWinners();
    error NotPlayer();
    error NotWinner();
    error AlreadyRequested();
    error NotRequested();
    error AlreadyClaimed();
    error AlreadyRefunded();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(uint64 roundDurationSeconds) {
        roundDuration = roundDurationSeconds;
        emit RoundOpened(0, 0);
    }

    // ---------------------------------------------------------------- game

    /// @notice Pay the entry and submit an encrypted door (0..4). A pick of 5 or more counts for no door.
    function join(externalEuint8 encPick, bytes calldata inputProof) external payable {
        uint256 r = currentRound;
        Round storage rd = _rounds[r];

        if (msg.value != ENTRY) revert WrongEntry();
        if (rd.status != Status.Open) revert RoundNotOpen();
        if (hasJoined[r][msg.sender]) revert AlreadyJoined();
        if (rd.players >= MAX_PLAYERS) revert RoundFull();
        if (rd.closeTime == 0) {
            rd.closeTime = uint64(block.timestamp) + roundDuration;
        } else if (block.timestamp >= rd.closeTime) {
            revert RoundClosed();
        }

        euint8 p = FHE.fromExternal(encPick, inputProof);

        // Identical FHE work for every pick: add 1 to the matching door, 0 to the rest.
        for (uint8 d = 0; d < DOORS; d++) {
            ebool hit = FHE.eq(p, d);
            rd.count[d] = FHE.add(rd.count[d], FHE.asEuint16(hit));
            FHE.allowThis(rd.count[d]);
        }

        _pick[r][msg.sender] = p;
        FHE.allowThis(p);
        FHE.allow(p, msg.sender);

        hasJoined[r][msg.sender] = true;
        rd.players += 1;
        rd.pot += msg.value;

        emit Joined(r, msg.sender, rd.players, rd.closeTime);
    }

    /// @notice After the timer (or when full), compute the winning door under encryption, or cancel
    ///         the round if fewer than MIN_PLAYERS joined. Anyone may call this.
    function resolve() external {
        uint256 r = currentRound;
        Round storage rd = _rounds[r];

        if (rd.status != Status.Open) revert RoundNotOpen();
        if (rd.players == 0) revert NoPlayers();
        if (rd.players < MAX_PLAYERS && block.timestamp < rd.closeTime) revert TimerRunning();

        if (rd.players < MIN_PLAYERS) {
            rd.status = Status.Cancelled;
            emit RoundCancelled(r, rd.players);
            // Entries are refunded one by one; anything carried into this round moves on.
            _openNext(rd.pot - uint256(rd.players) * ENTRY);
            return;
        }

        euint16 emptyKey = FHE.asEuint16(EMPTY_KEY);
        euint16 best = emptyKey;
        euint8 bestDoor = FHE.asEuint8(0);

        for (uint8 d = 0; d < DOORS; d++) {
            euint16 c = rd.count[d];
            euint16 noise = FHE.asEuint16(FHE.randEuint8(NOISE_BOUND));
            euint16 key = FHE.add(FHE.shl(c, NOISE_BITS), noise);
            key = FHE.select(FHE.eq(c, uint16(0)), emptyKey, key);
            ebool lower = FHE.lt(key, best); // strict: on an exact key tie the lower door is kept
            best = FHE.select(lower, key, best);
            bestDoor = FHE.select(lower, FHE.asEuint8(d), bestDoor);
        }

        // If every pick was out of range, no door has a pick: report a count of 0 (no winner).
        euint16 winCount = FHE.select(FHE.eq(best, EMPTY_KEY), FHE.asEuint16(0), FHE.shr(best, NOISE_BITS));

        rd.winDoor = bestDoor;
        rd.winCount = winCount;
        FHE.allowThis(bestDoor);
        FHE.allowThis(winCount);
        FHE.makePubliclyDecryptable(bestDoor);
        FHE.makePubliclyDecryptable(winCount);

        rd.status = Status.Resolving;
        emit RoundResolving(r, FHE.toBytes32(bestDoor), FHE.toBytes32(winCount));
    }

    /// @notice Submit the public decryption of [winDoor, winCount] (in that order) with its KMS proof.
    /// @param cleartexts abi.encode(winDoor, winCount) as returned by publicDecrypt
    /// @param proof the KMS decryption proof
    function finalizeRound(bytes calldata cleartexts, bytes calldata proof) external {
        uint256 r = currentRound;
        Round storage rd = _rounds[r];

        // checkSignatures does not stop replays: the status check does.
        if (rd.status != Status.Resolving) revert NotResolving();

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(rd.winDoor);
        handles[1] = FHE.toBytes32(rd.winCount);
        FHE.checkSignatures(handles, cleartexts, proof);

        (uint8 door, uint16 cnt) = abi.decode(cleartexts, (uint8, uint16));

        rd.status = Status.Settled;
        rd.winDoorClear = door;
        rd.winCountClear = cnt;

        uint256 carry;
        if (cnt == 0) {
            carry = rd.pot; // no valid door was picked: the whole pot rolls over
        } else {
            rd.share = rd.pot / cnt;
            carry = rd.pot - rd.share * cnt; // dust
        }

        emit RoundSettled(r, door, cnt);
        _openNext(carry);
    }

    // ---------------------------------------------------------------- payouts

    /// @notice A winner's first step: compute isWinner = (my pick == winning door) under encryption and
    ///         make that single bit publicly decryptable. Losers should not call this (it would reveal
    ///         that they lost); the app decrypts the player's own pick privately first.
    function requestClaim(uint256 r) external {
        Round storage rd = _rounds[r];
        if (rd.status != Status.Settled) revert NotSettled();
        if (rd.winCountClear == 0) revert NoWinners();
        if (!hasJoined[r][msg.sender]) revert NotPlayer();
        if (claimRequested[r][msg.sender]) revert AlreadyRequested();

        claimRequested[r][msg.sender] = true;
        ebool w = FHE.eq(_pick[r][msg.sender], rd.winDoorClear);
        _isWinner[r][msg.sender] = w;
        FHE.allowThis(w);
        FHE.makePubliclyDecryptable(w);

        emit ClaimRequested(r, msg.sender, FHE.toBytes32(w));
    }

    /// @notice Submit the public decryption of the caller's isWinner bit and receive the share.
    /// @param cleartexts abi.encode(isWinner) as returned by publicDecrypt
    /// @param proof the KMS decryption proof
    function claim(uint256 r, bytes calldata cleartexts, bytes calldata proof) external nonReentrant {
        Round storage rd = _rounds[r];
        if (!claimRequested[r][msg.sender]) revert NotRequested();
        // checkSignatures does not stop replays: the claimed flag does.
        if (claimed[r][msg.sender]) revert AlreadyClaimed();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_isWinner[r][msg.sender]);
        FHE.checkSignatures(handles, cleartexts, proof);
        if (!abi.decode(cleartexts, (bool))) revert NotWinner();

        // Checks-effects-interactions.
        claimed[r][msg.sender] = true;
        uint256 amount = rd.share;
        emit Claimed(r, msg.sender, amount);
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Get your entry back from a cancelled round.
    function refund(uint256 r) external nonReentrant {
        if (_rounds[r].status != Status.Cancelled) revert NotCancelled();
        if (!hasJoined[r][msg.sender]) revert NotPlayer();
        if (refunded[r][msg.sender]) revert AlreadyRefunded();

        refunded[r][msg.sender] = true;
        emit Refunded(r, msg.sender, ENTRY);
        (bool ok, ) = msg.sender.call{value: ENTRY}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------------------------------------------------------- views

    function getRound(
        uint256 r
    )
        external
        view
        returns (
            Status status,
            uint64 closeTime,
            uint16 players,
            uint256 pot,
            uint8 winDoor,
            uint16 winCount,
            uint256 share
        )
    {
        Round storage rd = _rounds[r];
        return (rd.status, rd.closeTime, rd.players, rd.pot, rd.winDoorClear, rd.winCountClear, rd.share);
    }

    /// @notice Handle of a player's isWinner bit (zero until they call requestClaim).
    function isWinnerHandle(uint256 r, address player) external view returns (bytes32) {
        return FHE.toBytes32(_isWinner[r][player]);
    }

    /// @notice Handles of the encrypted result, publicly decryptable once the round is Resolving.
    function resultHandles(uint256 r) external view returns (bytes32 winDoor, bytes32 winCount) {
        Round storage rd = _rounds[r];
        return (FHE.toBytes32(rd.winDoor), FHE.toBytes32(rd.winCount));
    }

    /// @notice Handle of a player's encrypted pick. Only that player is allowed to decrypt it.
    function pickOf(uint256 r, address player) external view returns (bytes32) {
        return FHE.toBytes32(_pick[r][player]);
    }

    /// @notice Handle of a door's encrypted tally. Exposed for transparency; nobody is allowed to decrypt it.
    function tallyHandle(uint256 r, uint8 door) external view returns (bytes32) {
        return FHE.toBytes32(_rounds[r].count[door]);
    }

    // ---------------------------------------------------------------- internal

    function _openNext(uint256 carry) private {
        uint256 next = currentRound + 1;
        currentRound = next;
        _rounds[next].pot = carry;
        emit RoundOpened(next, carry);
    }
}
