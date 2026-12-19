// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {FHE, ebool, euint8, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice A single bug bounty program. Testnet only. The sponsor funds and prices awards;
/// the triager authorizes each opaque reference and its consenting recipient.
/// @dev Only the three-way outcome is publicly decrypted. Ids must be independent random
/// values, never report data. Accounts, authorization, state changes and timing are public.
/// @dev V1 stays frozen so its deployment bytecode remains reproducible. Both
/// versions run the same settlement tests and use the same award consent format.
contract ProgramEscrowV2 is ZamaBscConfig, EIP712, ReentrancyGuard {
    enum Phase {
        Draft,
        Open,
        IntakeClosed,
        Settled
    }
    enum Status {
        None,
        Eligible,
        ReservePending,
        NeedsRevision,
        Reserved,
        PayoutPending,
        Paid,
        Reconcile
    }
    enum Operation {
        None,
        Fund,
        Reserve,
        Claim,
        Refund
    }
    enum Outcome {
        Failed,
        Success,
        Partial
    }

    struct Award {
        address recipient;
        Status status;
        euint64 amount;
        euint64 transferred;
    }

    error Unauthorized();
    error InvalidConfig();
    error InvalidPhase();
    error InvalidAward();
    error InvalidConsent();
    error Busy();
    error InvalidOperation();
    error InvalidInput();
    error TooEarly();

    event AwardAuthorized(bytes32 indexed awardId, address indexed recipient);
    event TriagerNominated(address indexed nominee);
    event TriagerChanged(address indexed previous, address indexed current, uint64 epoch);
    event ReputationRecorded(bytes32 indexed awardId, address indexed recipient);
    event IntakeClosed(uint256 refundAfter);
    event Requested(uint256 indexed id, Operation indexed operation, bytes32 indexed awardId, bytes32 result);
    event Finalized(uint256 indexed id, Operation indexed operation, bytes32 indexed awardId, Outcome outcome);

    bytes32 private constant CONSENT_TYPEHASH =
        keccak256("AwardConsent(bytes32 awardId,address recipient,uint256 nonce,uint256 deadline)");
    address public immutable owner;
    address public immutable initialTriager;
    address public triager;
    address public nominatedTriager;
    uint64 public triagerEpoch = 1;
    IERC7984 public immutable token;
    uint64 public immutable maxReward;
    uint48 public immutable settlementWindow;
    bytes32 public immutable policyHash;

    Phase public phase;
    uint256 public refundAfter;
    euint64 public available;
    mapping(bytes32 awardId => Award) private awards;
    mapping(address recipient => mapping(uint256 nonce => bool)) public nonceUsed;
    mapping(bytes32 inputHandle => bool) private inputUsed;
    mapping(bytes32 awardId => bool) public reputationRecorded;
    mapping(address recipient => euint128) public reputation;

    // A single pending operation keeps the accounting serialized until the signed
    // result arrives. No timeout can repeat a payment that may have already moved.
    uint256 private sequence;
    uint256 public pendingId;
    Operation public pendingOperation;
    bytes32 public pendingAward;
    euint8 public resultHandle;

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier idle() {
        if (pendingId != 0) revert Busy();
        _;
    }

    constructor(address token_, address triager_, uint64 maxReward_, uint48 settlementWindow_, bytes32 policyHash_)
        EIP712("CipherBounty", "1")
    {
        if (
            (block.chainid != 97 && block.chainid != 31337) || token_.code.length == 0 || triager_ == address(0)
                || triager_ == msg.sender || triager_ == address(this) || triager_ == token_ || maxReward_ == 0
                || settlementWindow_ == 0 || policyHash_ == bytes32(0)
                || !IERC7984(token_).supportsInterface(type(IERC7984).interfaceId) || IERC7984(token_).decimals() != 6
        ) revert InvalidConfig();
        owner = msg.sender;
        initialTriager = triager_;
        triager = triager_;
        token = IERC7984(token_);
        maxReward = maxReward_;
        settlementWindow = settlementWindow_;
        policyHash = policyHash_;
    }

    /// @notice Passing zero cancels a nomination. The incumbent keeps their role until acceptance.
    function nominateTriager(address next) external onlyOwner idle {
        if (next == triager || next == owner || next == address(this) || next == address(token)) {
            revert InvalidConfig();
        }
        nominatedTriager = next;
        emit TriagerNominated(next);
    }

    function acceptTriage() external idle {
        if (msg.sender != nominatedTriager) revert Unauthorized();
        address previous = triager;
        triager = msg.sender;
        delete nominatedTriager;
        emit TriagerChanged(previous, msg.sender, ++triagerEpoch);
    }

    /// @notice Opt in once per verified payout. The participation event is public.
    /// The encrypted total uses token base units and only the recipient has user decryption rights.
    function recordReputation(bytes32 awardId) external nonReentrant {
        Award storage award = awards[awardId];
        if (msg.sender != award.recipient) revert Unauthorized();
        if (award.status != Status.Paid || reputationRecorded[awardId]) revert InvalidAward();
        reputationRecorded[awardId] = true;
        euint128 previous = reputation[msg.sender];
        euint128 earned = FHE.asEuint128(award.transferred);
        euint128 total = FHE.isInitialized(previous) ? FHE.add(previous, earned) : earned;
        reputation[msg.sender] = total;
        FHE.allowThis(total);
        FHE.allow(total, msg.sender);
        emit ReputationRecorded(awardId, msg.sender);
    }

    function statusOf(bytes32 awardId) external view returns (Status) {
        return awards[awardId].status;
    }

    function recipientOf(bytes32 awardId) external view returns (address) {
        return awards[awardId].recipient;
    }

    function awardAmount(bytes32 awardId) external view returns (euint64) {
        return awards[awardId].amount;
    }

    function awardTransferred(bytes32 awardId) external view returns (euint64) {
        return awards[awardId].transferred;
    }

    /// @dev The owner first grants the vault operator access on the configured token.
    /// Only the amount returned by the token enters this program's ledger.
    function fund(externalEuint64 input, bytes calldata proof) external onlyOwner nonReentrant idle {
        if (phase != Phase.Draft && phase != Phase.Open) revert InvalidPhase();
        euint64 requested = _input(input, proof);
        euint64 balance = _balance();
        ebool fits = FHE.le(balance, FHE.sub(FHE.asEuint64(type(uint64).max), requested));
        euint64 permitted = FHE.select(fits, requested, FHE.asEuint64(0));
        FHE.allowTransient(permitted, address(token));
        euint64 moved = token.confidentialTransferFrom(owner, address(this), permitted);
        _setAvailable(FHE.add(balance, moved));
        _request(Operation.Fund, 0, _outcome(requested, moved, false));
    }

    function consentDigest(bytes32 awardId, address recipient, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(CONSENT_TYPEHASH, awardId, recipient, nonce, deadline)));
    }

    /// @notice Triage stays off chain. The signature binds the wallet to this award and vault.
    function authorizeAward(
        bytes32 awardId,
        address recipient,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external nonReentrant {
        if (msg.sender != triager) revert Unauthorized();
        _requireReviewPeriod();
        if (awardId == 0 || awards[awardId].status != Status.None) revert InvalidAward();
        if (
            recipient == address(0) || recipient == address(this) || recipient == owner || recipient == triager
                || block.timestamp > deadline || nonceUsed[recipient][nonce]
                || !SignatureChecker.isValidSignatureNow(
                    recipient, consentDigest(awardId, recipient, nonce, deadline), signature
                )
        ) revert InvalidConsent();

        nonceUsed[recipient][nonce] = true;
        awards[awardId].recipient = recipient;
        awards[awardId].status = Status.Eligible;
        emit AwardAuthorized(awardId, recipient);
    }

    function reserve(bytes32 awardId, externalEuint64 input, bytes calldata proof)
        external
        onlyOwner
        nonReentrant
        idle
    {
        _requireReviewPeriod();
        Award storage award = awards[awardId];
        if (award.status != Status.Eligible && award.status != Status.NeedsRevision) revert InvalidAward();

        euint64 requested = _input(input, proof);
        ebool valid = FHE.and(FHE.gt(requested, 0), FHE.le(requested, maxReward));
        valid = FHE.and(valid, FHE.le(requested, available));
        euint64 locked = FHE.select(valid, requested, FHE.asEuint64(0));
        _setAvailable(FHE.sub(available, locked));

        award.status = Status.ReservePending;
        award.amount = locked;
        FHE.allowThis(locked);
        FHE.allow(locked, owner);
        _request(Operation.Reserve, awardId, FHE.asEuint8(valid));
    }

    /// @notice Reservations remain payable after the sponsor withdraws unallocated funds.
    function claim(bytes32 awardId) external nonReentrant idle {
        Award storage award = awards[awardId];
        if (msg.sender != award.recipient) revert Unauthorized();
        bool retry = award.status == Status.Reconcile;
        if (!retry && award.status != Status.Reserved) revert InvalidAward();

        award.status = Status.PayoutPending;
        euint64 due = retry ? FHE.sub(award.amount, award.transferred) : award.amount;
        FHE.allowTransient(due, address(token));
        euint64 moved = token.confidentialTransfer(award.recipient, due);
        euint64 paid = retry ? FHE.add(award.transferred, moved) : moved;
        award.transferred = paid;
        FHE.allowThis(paid);
        FHE.allow(paid, owner);
        FHE.allow(paid, award.recipient);
        _request(Operation.Claim, awardId, _outcome(award.amount, paid, false));
    }

    function closeIntake() external onlyOwner nonReentrant idle {
        if (phase != Phase.Open) revert InvalidPhase();
        phase = Phase.IntakeClosed;
        refundAfter = block.timestamp + settlementWindow;
        emit IntakeClosed(refundAfter);
    }

    function refundAvailable() external onlyOwner nonReentrant idle {
        if (phase != Phase.IntakeClosed) revert InvalidPhase();
        if (block.timestamp < refundAfter) revert TooEarly();
        euint64 unallocated = available;
        FHE.allowTransient(unallocated, address(token));
        euint64 moved = token.confidentialTransfer(owner, unallocated);
        _setAvailable(FHE.sub(unallocated, moved));
        // An already empty unallocated balance closes without a fictitious payout.
        _request(Operation.Refund, 0, _outcome(unallocated, moved, true));
    }

    /// @notice Permissionless recovery after page reload or relayer delay.
    /// @dev The KMS signs the exact stored handle's ABI-encoded outcome, not a user-provided handle.
    function finalize(uint256 operationId, uint8 result, bytes calldata decryptionProof) external nonReentrant {
        if (operationId == 0 || operationId != pendingId || result > uint8(Outcome.Partial)) revert InvalidOperation();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(resultHandle);
        FHE.checkSignatures(handles, abi.encode(result), decryptionProof);

        Operation op = pendingOperation;
        bytes32 id = pendingAward;
        Outcome outcome = Outcome(result);
        bool success = outcome == Outcome.Success;
        delete pendingId;
        delete pendingOperation;
        delete pendingAward;
        resultHandle = euint8.wrap(bytes32(0));

        if (op == Operation.Fund) {
            if (outcome != Outcome.Failed) phase = Phase.Open;
        } else if (op == Operation.Reserve) {
            Award storage award = awards[id];
            award.status = success ? Status.Reserved : Status.NeedsRevision;
            if (success) FHE.allow(award.amount, award.recipient);
        } else if (op == Operation.Claim) {
            // The outcome compares cumulative payments, including after a zero-value retry.
            awards[id].status = success ? Status.Paid : outcome == Outcome.Failed ? Status.Reserved : Status.Reconcile;
        } else if (op == Operation.Refund && success) {
            phase = Phase.Settled;
        }
        emit Finalized(operationId, op, id, outcome);
    }

    function _requireReviewPeriod() private view {
        if (phase != Phase.Open && !(phase == Phase.IntakeClosed && block.timestamp < refundAfter)) {
            revert InvalidPhase();
        }
    }

    function _input(externalEuint64 input, bytes calldata proof) private returns (euint64) {
        bytes32 handle = externalEuint64.unwrap(input);
        if (proof.length == 0 || inputUsed[handle]) revert InvalidInput();
        inputUsed[handle] = true;
        return FHE.fromExternal(input, proof);
    }

    function _balance() private returns (euint64) {
        return FHE.isInitialized(available) ? available : FHE.asEuint64(0);
    }

    function _setAvailable(euint64 value) private {
        available = value;
        FHE.allowThis(value);
        FHE.allow(value, owner);
    }

    /// @dev An ERC-7984 transfer can move zero even on a successful transaction.
    /// Only a refund may consider a zero requested amount a successful close.
    function _outcome(euint64 requested, euint64 moved, bool allowEmpty) private returns (euint8) {
        ebool complete = FHE.eq(moved, requested);
        if (!allowEmpty) complete = FHE.and(complete, FHE.gt(requested, 0));
        euint8 incomplete = FHE.select(FHE.eq(moved, 0), FHE.asEuint8(0), FHE.asEuint8(2));
        return FHE.select(complete, FHE.asEuint8(1), incomplete);
    }

    function _request(Operation op, bytes32 awardId, euint8 result) private {
        pendingId = ++sequence;
        pendingOperation = op;
        pendingAward = awardId;
        resultHandle = result;
        FHE.allowThis(result);
        FHE.makePubliclyDecryptable(result);
        emit Requested(pendingId, op, awardId, FHE.toBytes32(result));
    }
}
