// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {QuayProof} from "../contracts/QuayProof.sol";

// Only the Foundry cheatcodes needed here; no forge-std/npm installation required.
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function warp(uint256 timestamp) external;
    function chainId(uint256 newChainId) external;
    function expectRevert(bytes4 selector) external;
    function prank(address sender) external;
    function toString(uint256 value) external pure returns (string memory);
}

contract QuayProofTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    // Public, disposable test keys. Gate and terminal always sign with different keys.
    uint256 private constant SHIP_KEY = 0xA11CE;
    uint256 private constant FORWARDER_KEY = 0xB0B;
    uint256 private constant TERMINAL_KEY = 0xCAFE;
    uint256 private constant GATE_KEY = 0xD00D;
    uint256 private constant PLATFORM_KEY = 0xE11E;
    uint256 private constant NINE_AM = 1_795_251_600; // 2026-11-21 09:00:00 UTC, simulated business clock.
    bytes32 private constant A = keccak256("FLEET-A");
    bytes32 private constant B = keccak256("FLEET-B");
    bytes32 private constant C = keccak256("FLEET-C");
    bytes32 private constant RELEASE = keccak256("RELEASE-ORDER");
    bytes32 private constant CONTAINER = keccak256("CONTAINER");
    bytes32 private constant GATE_ID = keccak256("GATE-1");
    bytes32 private constant R1 = keccak256("R1");
    QuayProof private ledger;

    event log(string message);

    function setUp() public {
        vm.chainId(84532);
        vm.warp(NINE_AM);
        // Exactly one deployment per test, including the single three-case acceptance test.
        ledger = new QuayProof(
            vm.addr(SHIP_KEY), vm.addr(FORWARDER_KEY), vm.addr(TERMINAL_KEY), vm.addr(GATE_KEY), vm.addr(PLATFORM_KEY)
        );
    }

    function test_ThreeJobsOneDeployment() public {
        bytes32 j1 = keccak256("PICKUP-1001");
        bytes32 j2 = keccak256("PICKUP-1002");
        bytes32 j3 = keccak256("PICKUP-1003");
        require(ledger.gate() != ledger.terminal(), "different role keys");
        _open(j1);
        _open(j2);
        _open(j3);
        _request(j1, R1, A, B, 1);
        _request(j2, R1, A, B, 1);
        _request(j3, R1, A, B, 1);

        vm.warp(NINE_AM + 40); // 09:00:40
        // Script 1: A really arrives. The truth appears only in this comment.
        bytes32 e1 = _arrival(j1, "arrival", NINE_AM + 40);
        // Script 3: A never arrives; the gate nevertheless signs the same kind of claim.
        // No truth flag, scenario number or expected amount is sent to the contract.
        bytes32 e3 = _arrival(j3, "arrival", NINE_AM + 40);

        vm.warp(NINE_AM + 50); // 09:00:50
        _lock(j1, e1);
        _lock(j2, bytes32(0)); // Script 2: operational lock succeeds without gate evidence.
        _lock(j3, e3);
        _assertSnapshot(j1, e1, true);
        _assertSnapshot(j2, bytes32(0), false);
        _assertSnapshot(j3, e3, true);

        vm.warp(NINE_AM + 60); // 09:01: same reason, same R1, same timely reply in all three.
        _rejectAndReceipt(j1);
        _rejectAndReceipt(j2);
        _rejectAndReceipt(j3);
        require(!ledger.getJob(j2).allQualified, "unsupported rejection lost bonus eligibility");
        uint256 frozenLockSequence = ledger.getJob(j2).lockSequence;

        vm.warp(NINE_AM + 240); // 09:04: a genuine gate-key-signed backfill is successfully registered.
        QuayProof.Arrival memory backfill = _arrivalSpec(j2, "arrival", NINE_AM + 40);
        bytes memory backfillSignature = _sign(GATE_KEY, ledger.hashArrival(backfill));
        vm.prank(ledger.terminal()); // The terminal relays the gate-signed backfill; it cannot sign as the gate.
        bytes32 late = ledger.registerArrival(backfill, backfillSignature);
        QuayProof.Evidence memory lateEvidence = ledger.getEvidence(late);
        require(lateEvidence.registeredSequence > frozenLockSequence, "backfill was registered after lock");
        _eq(lateEvidence.registeredAt, NINE_AM + 240, "actual registration time");
        _eq(lateEvidence.arrivedAt, NINE_AM + 40, "backdated claim retained");
        _assertSnapshot(j2, bytes32(0), false);
        require(!ledger.getJob(j2).allQualified, "backfill cannot restore eligibility");
        _eq(ledger.monthlyBonusCents(j2), 0, "zero after successful backfill");

        vm.warp(NINE_AM + 300);
        _cancel(j1);
        _cancel(j2);
        _cancel(j3);
        // Every amount is read from the same contract, after both cancellation signatures.
        _amounts(j1, 3, 15);
        _amounts(j2, 0, 12);
        _amounts(j3, 3, 15);
        emit log("job / monthly bonus cents / total payable cents");
        _printRow("PICKUP-1001", j1);
        _printRow("PICKUP-1002", j2);
        _printRow("PICKUP-1003", j3);
    }

    function test_ArrivalDigestMatchesIndependentEIP712Encoding() public {
        bytes32 job = keccak256("encoding");
        _open(job);
        QuayProof.Arrival memory x = _arrivalSpec(job, "arrival", NINE_AM);
        // Independently flatten every field, without calling the contract's hashing helper.
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Arrival(bytes32 jobId,bytes32 releaseOrderId,bytes32 containerId,bytes32 fleet,bytes32 gateId,uint256 version,bytes32 eventId,bytes32 recordHash,uint256 arrivedAt)"
                ),
                x.jobId,
                x.releaseOrderId,
                x.containerId,
                x.fleet,
                x.gateId,
                x.version,
                x.eventId,
                x.recordHash,
                x.arrivedAt
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("QuayProof"),
                keccak256("1"),
                uint256(84532),
                address(ledger)
            )
        );
        bytes32 digest = keccak256(abi.encodePacked(hex"1901", domain, structHash));
        require(digest == ledger.hashArrival(x), "EIP712 encoding");
        bytes32 registered = ledger.registerArrival(x, _sign(GATE_KEY, digest));
        require(registered == digest, "independent signature accepted");
    }

    function test_GateAndTerminalCannotSignForEachOther() public {
        bytes32 job = keccak256("wrong-role");
        _open(job);
        QuayProof.Arrival memory x = _arrivalSpec(job, "arrival", NINE_AM);
        bytes memory wrongGateSignature = _sign(TERMINAL_KEY, ledger.hashArrival(x));
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.registerArrival(x, wrongGateSignature);
        bytes32 evidenceId = ledger.registerArrival(x, _sign(GATE_KEY, ledger.hashArrival(x)));
        QuayProof.LockSpec memory l = _lockSpec(job, evidenceId);
        bytes memory wrongTerminalSignature = _sign(GATE_KEY, ledger.hashLock(l));
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.lockJob(l, wrongTerminalSignature);
        ledger.lockJob(l, _sign(TERMINAL_KEY, ledger.hashLock(l)));
    }

    function test_ValidGateSignatureStillRequiresMatchingFields() public {
        bytes32 job = keccak256("field-matching");
        _open(job);
        // Re-sign each malformed payload with the valid gate key: semantic checks must reject it.
        for (uint256 i; i < 7; ++i) {
            QuayProof.Arrival memory x = _arrivalSpec(job, "arrival", NINE_AM);
            if (i == 0) x.releaseOrderId = keccak256("wrong-release");
            if (i == 1) x.containerId = keccak256("wrong-container");
            if (i == 2) x.fleet = B;
            if (i == 3) x.gateId = keccak256("wrong-gate");
            if (i == 4) x.version = 2;
            if (i == 5) x.recordHash = 0;
            if (i == 6) x.arrivedAt = NINE_AM + 1;
            bytes memory sig = _sign(GATE_KEY, ledger.hashArrival(x));
            uint256 beforeSequence = ledger.sequence();
            vm.expectRevert(QuayProof.InvalidFields.selector);
            ledger.registerArrival(x, sig);
            _eq(ledger.sequence(), beforeSequence, "failed registration consumes no sequence");
        }
        _arrival(job, "arrival", NINE_AM);
    }

    function test_TamperingAndWrongChainOrContractInvalidateSignature() public {
        bytes32 job = keccak256("domain-binding");
        _open(job);
        QuayProof.Arrival memory x = _arrivalSpec(job, "arrival", NINE_AM);
        bytes memory sig = _sign(GATE_KEY, ledger.hashArrival(x));
        x.recordHash = keccak256("tampered");
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.registerArrival(x, sig);
        x = _arrivalSpec(job, "arrival", NINE_AM);
        vm.chainId(1);
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.registerArrival(x, sig);
        vm.chainId(84532);
        bytes32 wrongDomain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("QuayProof"),
                keccak256("1"),
                uint256(84532),
                address(0x1234)
            )
        );
        bytes32 structHash = keccak256(abi.encode(ledger.ARRIVAL_TYPEHASH(), x));
        sig = _sign(GATE_KEY, keccak256(abi.encodePacked(hex"1901", wrongDomain, structHash)));
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.registerArrival(x, sig);
    }

    function test_ArrivalEventCannotReplayEvenWithNewValidSignature() public {
        bytes32 job = keccak256("replay");
        _open(job);
        _arrival(job, "arrival", NINE_AM);
        QuayProof.Arrival memory x = _arrivalSpec(job, "arrival", NINE_AM);
        x.recordHash = keccak256("another-record-same-event");
        bytes memory sig = _sign(GATE_KEY, ledger.hashArrival(x));
        vm.expectRevert(QuayProof.ReplayedEvent.selector);
        ledger.registerArrival(x, sig);
    }

    function test_LockRejectsOtherJobAndUnregisteredEvidence() public {
        bytes32 job = keccak256("reference-1");
        bytes32 other = keccak256("reference-2");
        _open(job);
        _open(other);
        bytes32 e = _arrival(other, "arrival", NINE_AM);
        QuayProof.LockSpec memory l = _lockSpec(job, e);
        bytes memory sig = _sign(TERMINAL_KEY, ledger.hashLock(l));
        vm.expectRevert(QuayProof.InvalidFields.selector);
        ledger.lockJob(l, sig);
        l.evidenceId = keccak256("not-registered");
        sig = _sign(TERMINAL_KEY, ledger.hashLock(l));
        vm.expectRevert(QuayProof.InvalidFields.selector);
        ledger.lockJob(l, sig);
        _lock(job, bytes32(0));
    }

    function test_SameTimestampOrderAndImmutableLock() public {
        bytes32 job = keccak256("same-block");
        _open(job);
        _request(job, R1, A, B, 1);
        _lock(job, bytes32(0));
        uint256 n = ledger.getJob(job).lockSequence;
        bytes32 late = _arrival(job, "arrival", NINE_AM - 40);
        require(ledger.getEvidence(late).registeredSequence > n, "sequence, not claimed time");
        _eq(ledger.getEvidence(late).registeredAt, NINE_AM, "same block timestamp");
        QuayProof.LockSpec memory l = _lockSpec(job, late);
        l.eventId = _event(job, "replacement-lock");
        bytes memory sig = _sign(TERMINAL_KEY, ledger.hashLock(l));
        vm.expectRevert(QuayProof.InvalidState.selector);
        ledger.lockJob(l, sig);
        _rejectAndReceipt(job);
        _cancel(job);
        _amounts(job, 0, 12);
    }

    function test_R1RetryReturnsOriginalReceiptWithoutResettingClock() public {
        bytes32 job = keccak256("retry");
        _open(job);
        _request(job, R1, A, B, 1);
        _lock(job, _arrival(job, "arrival", NINE_AM));
        _rejectAndReceipt(job);
        QuayProof.RequestRecord memory original = ledger.getRequest(job, R1);
        uint256 n = ledger.sequence();
        vm.warp(NINE_AM + 2 hours);
        QuayProof.Reassignment memory x = _requestSpec(job, R1, A, B, 1);
        bytes32 retried = ledger.requestReassignment(x, _sign(FORWARDER_KEY, ledger.hashRequest(x)));
        require(retried == original.requestHash, "original request");
        QuayProof.Response memory reply = _responseSpec(job, R1, false);
        require(
            ledger.respond(reply, _sign(TERMINAL_KEY, ledger.hashResponse(reply))) == original.responseHash,
            "original receipt"
        );
        _eq(ledger.sequence(), n, "retry registers nothing");
        _eq(ledger.getRequest(job, R1).firstCompleteAt, NINE_AM, "original SLA start");
        QuayProof.Delivery memory d =
            QuayProof.Delivery(job, R1, original.requestHash, NINE_AM + 2 hours, _event(job, "retry-delivery"));
        bytes memory sig = _sign(PLATFORM_KEY, ledger.hashDelivery(d));
        vm.expectRevert(QuayProof.InvalidState.selector);
        ledger.recordDelivery(d, sig);
        _cancel(job);
        _amounts(job, 3, 15);
    }

    function testFuzz_SLAUsesPlatformTimes(uint16 elapsedSeed) public {
        uint256 elapsed = uint256(elapsedSeed) % 3600;
        bytes32 job = keccak256("SLA");
        _open(job);
        _request(job, R1, A, B, 1);
        // Both attestations may be registered hours late. The business receipt time controls the SLA.
        vm.warp(NINE_AM + 2 hours);
        _respond(job, R1, true);
        _receipt(job, R1, NINE_AM + elapsed);
        _cancel(job);
        _amounts(job, elapsed <= 900 ? 3 : 0, elapsed <= 900 ? 15 : 12);
    }

    function test_SLAExactly900SecondsQualifiesAnd901DoesNot() public {
        bytes32 j1 = keccak256("boundary-900");
        bytes32 j2 = keccak256("boundary-901");
        _open(j1);
        _open(j2);
        _request(j1, R1, A, B, 1);
        _request(j2, R1, A, B, 1);
        vm.warp(NINE_AM + 901);
        _respond(j1, R1, true);
        _respond(j2, R1, true);
        _receipt(j1, R1, NINE_AM + 900);
        _receipt(j2, R1, NINE_AM + 901);
        _cancel(j1);
        _cancel(j2);
        _amounts(j1, 3, 15);
        _amounts(j2, 0, 12);
    }

    function test_BOnlyAuthorizedAfterAcceptanceThenR2ChangesToC() public {
        bytes32 job = keccak256("versions");
        _open(job);
        bytes32 oldEvidence = _arrival(job, "arrival", NINE_AM);
        _request(job, R1, A, B, 1);
        require(ledger.getJob(job).authorizedFleet == A, "R1 alone does not authorize B");
        _respond(job, R1, true);
        _receipt(job, R1, NINE_AM);
        require(ledger.getJob(job).authorizedFleet == B, "terminal acceptance authorizes B");
        _eq(ledger.getJob(job).version, 2, "B version");
        QuayProof.LockSpec memory l =
            QuayProof.LockSpec(job, _event(job, "lock-id"), B, 2, oldEvidence, _event(job, "lock"));
        bytes memory sig = _sign(TERMINAL_KEY, ledger.hashLock(l));
        vm.expectRevert(QuayProof.InvalidFields.selector);
        ledger.lockJob(l, sig);
        bytes32 r2 = keccak256("R2");
        vm.warp(NINE_AM + 1000);
        _request(job, r2, B, C, 2);
        _eq(ledger.getRequest(job, r2).firstCompleteAt, NINE_AM + 1000, "R2 independent delivery");
        vm.warp(NINE_AM + 1001);
        _respond(job, r2, true);
        _receipt(job, r2, NINE_AM + 1001);
        require(ledger.getJob(job).authorizedFleet == C, "R2 acceptance authorizes C");
        _eq(ledger.getJob(job).version, 3, "C version");
        _cancel(job);
        _amounts(job, 3, 15); // One bonus, despite multiple requests.
    }

    function test_InitialAssignmentAlsoMustMeetSLA() public {
        bytes32 job = keccak256("late-initial");
        _create(job);
        _delivery(job, ledger.INITIAL_REQUEST(), NINE_AM - 1000);
        _respond(job, ledger.INITIAL_REQUEST(), true);
        _receipt(job, ledger.INITIAL_REQUEST(), NINE_AM);
        _request(job, R1, A, B, 1);
        _respond(job, R1, true);
        _receipt(job, R1, NINE_AM);
        _cancel(job);
        _amounts(job, 0, 12);
    }

    function test_OnlyPlatformCanAttestAndUnreceivedReplyCannotSettle() public {
        bytes32 job = keccak256("platform");
        _open(job);
        _request(job, R1, A, B, 1);
        _respond(job, R1, true);
        QuayProof.Receipt memory r =
            QuayProof.Receipt(job, R1, ledger.getRequest(job, R1).responseHash, NINE_AM, _event(job, "receipt"));
        bytes memory sig = _sign(TERMINAL_KEY, ledger.hashReceipt(r));
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.recordReceipt(r, sig);
        QuayProof.Cancellation memory c = _cancelSpec(job);
        bytes32 digest = ledger.hashCancellation(c);
        bytes memory s1 = _sign(SHIP_KEY, digest);
        bytes memory s2 = _sign(TERMINAL_KEY, digest);
        vm.expectRevert(QuayProof.InvalidState.selector);
        ledger.cancel(c, s1, s2);
        ledger.recordReceipt(r, _sign(PLATFORM_KEY, ledger.hashReceipt(r)));
        _cancel(job);
        _amounts(job, 3, 15);
    }

    function test_CancellationNeedsBothSignersAndCountsOnce() public {
        bytes32 job = keccak256("closure");
        _open(job);
        _request(job, R1, A, B, 1);
        _lock(job, _arrival(job, "arrival", NINE_AM));
        _rejectAndReceipt(job);
        _amounts(job, 0, 0); // No payable accrues before valid closure.
        QuayProof.Cancellation memory c = _cancelSpec(job);
        bytes32 digest = ledger.hashCancellation(c);
        bytes memory s1 = _sign(SHIP_KEY, digest);
        bytes memory s2 = _sign(TERMINAL_KEY, digest);
        vm.expectRevert(QuayProof.InvalidSignature.selector);
        ledger.cancel(c, s1, s1);
        ledger.cancel(c, s1, s2);
        _amounts(job, 3, 15);
        vm.expectRevert(QuayProof.InvalidState.selector);
        ledger.cancel(c, s1, s2);
        _amounts(job, 3, 15);
    }

    function _create(bytes32 job) private {
        QuayProof.JobSpec memory x = QuayProof.JobSpec(job, RELEASE, CONTAINER, A, GATE_ID, _event(job, "create"));
        ledger.createJob(x, _sign(SHIP_KEY, ledger.hashJob(x)));
    }

    function _open(bytes32 job) private {
        _create(job);
        _delivery(job, ledger.INITIAL_REQUEST(), NINE_AM - 60);
        _respond(job, ledger.INITIAL_REQUEST(), true);
        _receipt(job, ledger.INITIAL_REQUEST(), NINE_AM - 30);
        require(ledger.getJob(job).authorizedFleet == A, "initial authorization");
    }

    function _request(bytes32 job, bytes32 id, bytes32 from, bytes32 to, uint256 version) private {
        QuayProof.Reassignment memory x = _requestSpec(job, id, from, to, version);
        ledger.requestReassignment(x, _sign(FORWARDER_KEY, ledger.hashRequest(x)));
        _delivery(job, id, block.timestamp);
    }

    function _requestSpec(bytes32 job, bytes32 id, bytes32 from, bytes32 to, uint256 version)
        private
        pure
        returns (QuayProof.Reassignment memory)
    {
        return QuayProof.Reassignment(job, id, from, to, version, keccak256(abi.encode(job, id, "request")));
    }

    function _delivery(bytes32 job, bytes32 id, uint256 receivedAt) private {
        QuayProof.Delivery memory x = QuayProof.Delivery(
            job, id, ledger.getRequest(job, id).requestHash, receivedAt, keccak256(abi.encode(job, id, "delivery"))
        );
        ledger.recordDelivery(x, _sign(PLATFORM_KEY, ledger.hashDelivery(x)));
    }

    function _arrivalSpec(bytes32 job, string memory eventName, uint256 claimedAt)
        private
        pure
        returns (QuayProof.Arrival memory)
    {
        return QuayProof.Arrival(
            job, RELEASE, CONTAINER, A, GATE_ID, 1, _event(job, eventName), keccak256("raw gate record"), claimedAt
        );
    }

    function _arrival(bytes32 job, string memory eventName, uint256 claimedAt) private returns (bytes32) {
        QuayProof.Arrival memory x = _arrivalSpec(job, eventName, claimedAt);
        return ledger.registerArrival(x, _sign(GATE_KEY, ledger.hashArrival(x)));
    }

    function _lockSpec(bytes32 job, bytes32 evidenceId) private pure returns (QuayProof.LockSpec memory) {
        return QuayProof.LockSpec(job, _event(job, "lock-id"), A, 1, evidenceId, _event(job, "lock"));
    }

    function _lock(bytes32 job, bytes32 evidenceId) private {
        QuayProof.LockSpec memory x = _lockSpec(job, evidenceId);
        ledger.lockJob(x, _sign(TERMINAL_KEY, ledger.hashLock(x)));
    }

    function _responseSpec(bytes32 job, bytes32 id, bool accepted) private view returns (QuayProof.Response memory) {
        return QuayProof.Response(
            job,
            id,
            ledger.getRequest(job, id).requestHash,
            accepted,
            accepted ? bytes32(0) : _event(job, "lock-id"),
            accepted ? bytes32(0) : ledger.GATE_LOCKED(),
            keccak256(abi.encode(job, id, "response"))
        );
    }

    function _respond(bytes32 job, bytes32 id, bool accepted) private {
        QuayProof.Response memory x = _responseSpec(job, id, accepted);
        bytes32 digest = ledger.hashResponse(x);
        require(ledger.respond(x, _sign(TERMINAL_KEY, digest)) == digest, "new response returns its digest");
    }

    function _receipt(bytes32 job, bytes32 id, uint256 receivedAt) private {
        QuayProof.Receipt memory x = QuayProof.Receipt(
            job, id, ledger.getRequest(job, id).responseHash, receivedAt, keccak256(abi.encode(job, id, "receipt"))
        );
        ledger.recordReceipt(x, _sign(PLATFORM_KEY, ledger.hashReceipt(x)));
    }

    function _rejectAndReceipt(bytes32 job) private {
        _respond(job, R1, false);
        _receipt(job, R1, block.timestamp);
        require(ledger.getJob(job).authorizedFleet == A, "rejection preserves A authorization");
    }

    function _cancelSpec(bytes32 job) private view returns (QuayProof.Cancellation memory) {
        QuayProof.Job memory j = ledger.getJob(job);
        return QuayProof.Cancellation(job, j.authorizedFleet, j.version, _event(job, "cancel"));
    }

    function _cancel(bytes32 job) private {
        QuayProof.Cancellation memory x = _cancelSpec(job);
        bytes32 digest = ledger.hashCancellation(x);
        ledger.cancel(x, _sign(SHIP_KEY, digest), _sign(TERMINAL_KEY, digest));
    }

    function _assertSnapshot(bytes32 job, bytes32 evidenceId, bool qualified) private view {
        QuayProof.Job memory j = ledger.getJob(job);
        require(j.lockedEvidence == evidenceId && j.evidenceAtLock == qualified, "fixed evidence snapshot");
        if (qualified) {
            require(ledger.getEvidence(evidenceId).registeredSequence < j.lockSequence, "arrival before lock");
        }
    }

    function _amounts(bytes32 job, uint256 bonus, uint256 total) private view {
        _eq(ledger.monthlyBonusCents(job), bonus, "monthly bonus cents");
        _eq(ledger.totalPayableCents(job), total, "total payable cents");
    }

    function _printRow(string memory label, bytes32 job) private {
        emit log(string.concat(
                label,
                " / ",
                vm.toString(ledger.monthlyBonusCents(job)),
                " / ",
                vm.toString(ledger.totalPayableCents(job))
            ));
    }

    function _event(bytes32 job, string memory label) private pure returns (bytes32) {
        return keccak256(abi.encode(job, label));
    }

    function _sign(uint256 key, bytes32 digest) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _eq(uint256 actual, uint256 expected, string memory message) private pure {
        require(actual == expected, message);
    }
}
