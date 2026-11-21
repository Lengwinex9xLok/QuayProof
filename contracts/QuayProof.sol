// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Minimal, no-outage classroom ledger. Amounts are integer euro cents;
/// settlement accrues a payable, it does not transfer money or observe vehicles.
contract QuayProof {
    uint256 public constant BASE_FEE_CENTS = 12;
    uint256 public constant MONTHLY_BONUS_CENTS = 3;
    uint256 public constant RESPONSE_WINDOW = 15 minutes;
    bytes32 public constant INITIAL_REQUEST = keccak256("INITIAL_ASSIGNMENT");
    bytes32 public constant GATE_LOCKED = keccak256("GATE_LOCKED");

    bytes32 public constant JOB_TYPEHASH = keccak256(
        "JobSpec(bytes32 jobId,bytes32 releaseOrderId,bytes32 containerId,bytes32 initialFleet,bytes32 gateId,bytes32 eventId)"
    );
    bytes32 public constant REQUEST_TYPEHASH = keccak256(
        "Reassignment(bytes32 jobId,bytes32 requestId,bytes32 fromFleet,bytes32 toFleet,uint256 version,bytes32 eventId)"
    );
    bytes32 public constant DELIVERY_TYPEHASH =
        keccak256("Delivery(bytes32 jobId,bytes32 requestId,bytes32 requestHash,uint256 receivedAt,bytes32 eventId)");
    bytes32 public constant ARRIVAL_TYPEHASH = keccak256(
        "Arrival(bytes32 jobId,bytes32 releaseOrderId,bytes32 containerId,bytes32 fleet,bytes32 gateId,uint256 version,bytes32 eventId,bytes32 recordHash,uint256 arrivedAt)"
    );
    bytes32 public constant LOCK_TYPEHASH = keccak256(
        "LockSpec(bytes32 jobId,bytes32 lockId,bytes32 fleet,uint256 version,bytes32 evidenceId,bytes32 eventId)"
    );
    bytes32 public constant RESPONSE_TYPEHASH = keccak256(
        "Response(bytes32 jobId,bytes32 requestId,bytes32 requestHash,bool accepted,bytes32 lockId,bytes32 reason,bytes32 eventId)"
    );
    bytes32 public constant RECEIPT_TYPEHASH =
        keccak256("Receipt(bytes32 jobId,bytes32 requestId,bytes32 responseHash,uint256 receivedAt,bytes32 eventId)");
    bytes32 public constant CANCEL_TYPEHASH =
        keccak256("Cancellation(bytes32 jobId,bytes32 fleet,uint256 version,bytes32 eventId)");

    address public immutable shippingAgent;
    address public immutable forwarder;
    address public immutable terminal;
    address public immutable gate;
    address public immutable platform;
    uint256 public sequence;
    mapping(bytes32 => bool) public usedEvent;

    struct JobSpec {
        bytes32 jobId;
        bytes32 releaseOrderId;
        bytes32 containerId;
        bytes32 initialFleet;
        bytes32 gateId;
        bytes32 eventId;
    }

    struct Reassignment {
        bytes32 jobId;
        bytes32 requestId;
        bytes32 fromFleet;
        bytes32 toFleet;
        uint256 version;
        bytes32 eventId;
    }

    struct Delivery {
        bytes32 jobId;
        bytes32 requestId;
        bytes32 requestHash;
        uint256 receivedAt;
        bytes32 eventId;
    }

    struct Arrival {
        bytes32 jobId;
        bytes32 releaseOrderId;
        bytes32 containerId;
        bytes32 fleet;
        bytes32 gateId;
        uint256 version;
        bytes32 eventId;
        bytes32 recordHash;
        uint256 arrivedAt;
    }

    struct LockSpec {
        bytes32 jobId;
        bytes32 lockId;
        bytes32 fleet;
        uint256 version;
        bytes32 evidenceId;
        bytes32 eventId;
    }

    struct Response {
        bytes32 jobId;
        bytes32 requestId;
        bytes32 requestHash;
        bool accepted;
        bytes32 lockId;
        bytes32 reason;
        bytes32 eventId;
    }

    struct Receipt {
        bytes32 jobId;
        bytes32 requestId;
        bytes32 responseHash;
        uint256 receivedAt;
        bytes32 eventId;
    }

    struct Cancellation {
        bytes32 jobId;
        bytes32 fleet;
        uint256 version;
        bytes32 eventId;
    }

    struct Job {
        bool exists;
        bool settled;
        bool allQualified;
        bytes32 releaseOrderId;
        bytes32 containerId;
        bytes32 gateId;
        bytes32 authorizedFleet;
        uint256 version;
        bytes32 pendingRequest;
        uint256 outstandingReceipts;
        bytes32 lockId;
        bytes32 lockedEvidence;
        uint256 lockSequence;
        bool evidenceAtLock;
    }

    struct RequestRecord {
        bytes32 requestHash;
        bytes32 toFleet;
        uint256 version;
        uint256 firstCompleteAt;
        bytes32 responseHash;
        uint256 responseSequence;
        uint256 validReceiptAt;
        bool accepted;
        bool evidenceQualified;
    }

    struct Evidence {
        bytes32 jobId;
        bytes32 fleet;
        uint256 version;
        uint256 registeredSequence;
        uint256 registeredAt;
        uint256 arrivedAt;
        bytes32 recordHash;
    }

    mapping(bytes32 => Job) private jobs;
    mapping(bytes32 => mapping(bytes32 => RequestRecord)) private requests;
    mapping(bytes32 => Evidence) private evidence;

    error InvalidFields();
    error InvalidState();
    error InvalidSignature();
    error ReplayedEvent();

    event Registered(
        uint256 indexed sequenceNumber,
        bytes32 indexed jobId,
        bytes32 indexed digest,
        bytes32 action,
        address signer,
        address relayer
    );
    event Settled(bytes32 indexed jobId, uint256 monthlyBonusCents, uint256 totalPayableCents);
    event CancellationCoSigned(
        bytes32 indexed jobId, bytes32 indexed digest, address shippingSigner, address terminalSigner
    );

    constructor(address shippingAgent_, address forwarder_, address terminal_, address gate_, address platform_) {
        address[5] memory roles = [shippingAgent_, forwarder_, terminal_, gate_, platform_];
        for (uint256 i; i < roles.length; ++i) {
            if (roles[i] == address(0)) revert InvalidFields();
            for (uint256 k; k < i; ++k) {
                if (roles[i] == roles[k]) revert InvalidFields();
            }
        }
        shippingAgent = shippingAgent_;
        forwarder = forwarder_;
        terminal = terminal_;
        gate = gate_;
        platform = platform_;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("QuayProof"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function typedDigest(bytes32 structHash) public view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    function hashJob(JobSpec memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(JOB_TYPEHASH, x)));
    }

    function hashRequest(Reassignment memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(REQUEST_TYPEHASH, x)));
    }

    function hashDelivery(Delivery memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(DELIVERY_TYPEHASH, x)));
    }

    function hashArrival(Arrival memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(ARRIVAL_TYPEHASH, x)));
    }

    function hashLock(LockSpec memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(LOCK_TYPEHASH, x)));
    }

    function hashResponse(Response memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(RESPONSE_TYPEHASH, x)));
    }

    function hashReceipt(Receipt memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(RECEIPT_TYPEHASH, x)));
    }

    function hashCancellation(Cancellation memory x) public view returns (bytes32) {
        return typedDigest(keccak256(abi.encode(CANCEL_TYPEHASH, x)));
    }

    function createJob(JobSpec calldata x, bytes calldata signature) external {
        bytes32 digest = hashJob(x);
        _verify(shippingAgent, digest, signature);
        if (
            x.jobId == 0 || x.releaseOrderId == 0 || x.containerId == 0 || x.initialFleet == 0 || x.gateId == 0
                || jobs[x.jobId].exists
        ) revert InvalidFields();
        _register(x.jobId, x.eventId, digest, JOB_TYPEHASH, shippingAgent);
        Job storage j = jobs[x.jobId];
        j.exists = true;
        j.allQualified = true;
        j.releaseOrderId = x.releaseOrderId;
        j.containerId = x.containerId;
        j.gateId = x.gateId;
        j.pendingRequest = INITIAL_REQUEST;
        j.outstandingReceipts = 1;
        RequestRecord storage r = requests[x.jobId][INITIAL_REQUEST];
        r.requestHash = digest;
        r.toFleet = x.initialFleet;
    }

    /// @notice An exact retry returns the original request, never resetting its clock.
    function requestReassignment(Reassignment calldata x, bytes calldata signature) external returns (bytes32) {
        bytes32 digest = hashRequest(x);
        _verify(forwarder, digest, signature);
        RequestRecord storage r = requests[x.jobId][x.requestId];
        if (r.requestHash != 0) {
            if (r.requestHash != digest) revert InvalidFields();
            return r.requestHash;
        }
        Job storage j = _liveJob(x.jobId);
        if (
            x.requestId == 0 || x.requestId == INITIAL_REQUEST || x.version != j.version || j.version == 0
                || x.fromFleet != j.authorizedFleet || x.toFleet == 0 || x.toFleet == x.fromFleet
                || j.pendingRequest != 0
        ) revert InvalidFields();
        _register(x.jobId, x.eventId, digest, REQUEST_TYPEHASH, forwarder);
        r.requestHash = digest;
        r.toFleet = x.toFleet;
        r.version = x.version;
        j.pendingRequest = x.requestId;
        ++j.outstandingReceipts;
        return digest;
    }

    function recordDelivery(Delivery calldata x, bytes calldata signature) external {
        _liveJob(x.jobId);
        bytes32 digest = hashDelivery(x);
        _verify(platform, digest, signature);
        RequestRecord storage r = requests[x.jobId][x.requestId];
        if (r.requestHash == 0 || r.requestHash != x.requestHash || r.firstCompleteAt != 0) revert InvalidState();
        if (x.receivedAt == 0 || x.receivedAt > block.timestamp) revert InvalidFields();
        _register(x.jobId, x.eventId, digest, DELIVERY_TYPEHASH, platform);
        r.firstCompleteAt = x.receivedAt;
    }

    function registerArrival(Arrival calldata x, bytes calldata signature) external returns (bytes32 evidenceId) {
        Job storage j = _liveJob(x.jobId);
        evidenceId = hashArrival(x);
        _verify(gate, evidenceId, signature);
        if (
            x.releaseOrderId != j.releaseOrderId || x.containerId != j.containerId || x.gateId != j.gateId
                || x.fleet != j.authorizedFleet || x.version != j.version || j.version == 0 || x.recordHash == 0
                || x.arrivedAt == 0 || x.arrivedAt > block.timestamp
        ) revert InvalidFields();
        uint256 n = _register(x.jobId, x.eventId, evidenceId, ARRIVAL_TYPEHASH, gate);
        evidence[evidenceId] = Evidence(x.jobId, x.fleet, x.version, n, block.timestamp, x.arrivedAt, x.recordHash);
    }

    /// @notice Zero evidence permits operations but freezes an unqualified lock.
    function lockJob(LockSpec calldata x, bytes calldata signature) external {
        Job storage j = _liveJob(x.jobId);
        bytes32 digest = hashLock(x);
        _verify(terminal, digest, signature);
        if (x.lockId == 0 || j.lockId != 0 || x.fleet != j.authorizedFleet || x.version != j.version || j.version == 0) revert InvalidState();
        if (x.evidenceId != 0) {
            Evidence storage e = evidence[x.evidenceId];
            if (e.registeredSequence == 0 || e.jobId != x.jobId || e.fleet != x.fleet || e.version != x.version) {
                revert InvalidFields();
            }
        }
        uint256 n = _register(x.jobId, x.eventId, digest, LOCK_TYPEHASH, terminal);
        j.lockId = x.lockId;
        j.lockedEvidence = x.evidenceId;
        j.lockSequence = n;
        j.evidenceAtLock = x.evidenceId != 0 && evidence[x.evidenceId].registeredSequence < n;
    }

    function respond(Response calldata x, bytes calldata signature) external returns (bytes32) {
        bytes32 digest = hashResponse(x);
        _verify(terminal, digest, signature);
        RequestRecord storage r = requests[x.jobId][x.requestId];
        if (r.responseHash != 0) {
            if (r.responseHash != digest) revert InvalidFields();
            return r.responseHash;
        }
        Job storage j = _liveJob(x.jobId);
        if (
            r.requestHash == 0 || r.requestHash != x.requestHash || r.firstCompleteAt == 0
                || j.pendingRequest != x.requestId || r.version != j.version
        ) revert InvalidState();
        if (x.accepted) {
            if (j.lockId != 0 || x.lockId != 0 || x.reason != 0) revert InvalidState();
            j.authorizedFleet = r.toFleet;
            ++j.version;
            r.evidenceQualified = true;
        } else {
            if (j.lockId == 0 || x.lockId != j.lockId || x.reason != GATE_LOCKED) revert InvalidFields();
            r.evidenceQualified = j.evidenceAtLock;
        }
        r.responseSequence = _register(x.jobId, x.eventId, digest, RESPONSE_TYPEHASH, terminal);
        r.responseHash = digest;
        r.accepted = x.accepted;
        j.pendingRequest = 0;
        return digest;
    }

    /// @notice Business SLA uses platform-attested times, not tx timestamps or arrival claims.
    function recordReceipt(Receipt calldata x, bytes calldata signature) external {
        Job storage j = _liveJob(x.jobId);
        bytes32 digest = hashReceipt(x);
        _verify(platform, digest, signature);
        RequestRecord storage r = requests[x.jobId][x.requestId];
        if (r.responseHash == 0 || r.responseHash != x.responseHash || r.validReceiptAt != 0) revert InvalidState();
        if (x.receivedAt < r.firstCompleteAt || x.receivedAt > block.timestamp) revert InvalidFields();
        _register(x.jobId, x.eventId, digest, RECEIPT_TYPEHASH, platform);
        r.validReceiptAt = x.receivedAt;
        --j.outstandingReceipts;
        j.allQualified = j.allQualified && r.evidenceQualified && x.receivedAt - r.firstCompleteAt <= RESPONSE_WINDOW;
    }

    /// @notice Both roles sign the identical cancellation; closure can accrue only once.
    function cancel(Cancellation calldata x, bytes calldata shippingSignature, bytes calldata terminalSignature)
        external
    {
        Job storage j = _liveJob(x.jobId);
        bytes32 digest = hashCancellation(x);
        _verify(shippingAgent, digest, shippingSignature);
        _verify(terminal, digest, terminalSignature);
        if (
            x.fleet != j.authorizedFleet || x.version != j.version || j.version == 0 || j.pendingRequest != 0
                || j.outstandingReceipts != 0
        ) revert InvalidState();
        _register(x.jobId, x.eventId, digest, CANCEL_TYPEHASH, shippingAgent);
        emit CancellationCoSigned(x.jobId, digest, shippingAgent, terminal);
        j.settled = true;
        emit Settled(x.jobId, monthlyBonusCents(x.jobId), totalPayableCents(x.jobId));
    }

    function getJob(bytes32 jobId) external view returns (Job memory) {
        return jobs[jobId];
    }

    function getRequest(bytes32 jobId, bytes32 requestId) external view returns (RequestRecord memory) {
        return requests[jobId][requestId];
    }

    function getEvidence(bytes32 evidenceId) external view returns (Evidence memory) {
        return evidence[evidenceId];
    }

    function monthlyBonusCents(bytes32 jobId) public view returns (uint256) {
        Job storage j = jobs[jobId];
        return j.settled && j.allQualified ? MONTHLY_BONUS_CENTS : 0;
    }

    function totalPayableCents(bytes32 jobId) public view returns (uint256) {
        return jobs[jobId].settled ? BASE_FEE_CENTS + monthlyBonusCents(jobId) : 0;
    }

    function _liveJob(bytes32 jobId) private view returns (Job storage j) {
        j = jobs[jobId];
        if (!j.exists || j.settled) revert InvalidState();
    }

    function _register(bytes32 jobId, bytes32 eventId, bytes32 digest, bytes32 action, address signer)
        private
        returns (uint256 n)
    {
        if (eventId == 0) revert InvalidFields();
        if (usedEvent[eventId]) revert ReplayedEvent();
        usedEvent[eventId] = true;
        n = ++sequence;
        emit Registered(n, jobId, digest, action, signer, msg.sender);
    }

    function _verify(address expectedSigner, bytes32 digest, bytes calldata signature) private pure {
        if (signature.length != 65) revert InvalidSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        // EIP-2 low-s check prevents ECDSA malleability; reject zero recovery and invalid v.
        if (
            uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0 || (v != 27 && v != 28)
                || ecrecover(digest, v, r, s) != expectedSigner
        ) revert InvalidSignature();
    }
}
