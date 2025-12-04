// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// General remark: keep dependencies aligned with the environment.
// Minor notes and reminders are sprinkled through the file as comments.

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title FinPrivacyCalc
/// @notice Lightweight adapter around FHE primitives for financial analysis.
/// @dev Comments are concise developer notes and not feature descriptions.
contract FinPrivacyCalc is ZamaEthereumConfig {

    // Developer note: struct layout chosen for compact storage.
    struct ClientRecord {
        string clientName;
        euint32 encIncome;          // encrypted income blob
        euint32 encLiabilities;     // encrypted liabilities blob
        uint256 riskFactorPublic;   // public parameter used off-chain
        address owner;              // who submitted the record
        uint256 createdAt;          // block timestamp of creation
        bool decrypted;             // whether cleartext has been verified
        uint32 clearRiskScore;      // decoded risk score after verification
    }

    // Storage: mapping id => client record
    mapping(string => ClientRecord) private records;

    // Index of record ids for enumeration
    string[] private recordIds;

    // Events: minimal structured logging
    event RecordCreated(string indexed recordId, address indexed owner);
    event RecordDecryptionVerified(string indexed recordId, uint32 clearRiskScore);

    // Gas-aware: constructor leaves room for future flags
    constructor() ZamaEthereumConfig() {
        // Intentionally empty; initialization handled in inherited config
    }

    // TODO: consider access controls for production deployments.

    /**
     * @dev Adds a new client record. This call stores encrypted fields and basic public metadata.
     * Notes in comments are developer-focused and not explanatory about runtime behavior.
     */
    function addRecord(
        string calldata recordId,
        string calldata clientName,
        externalEuint32 encIncomeExternal,
        bytes calldata encIncomeProof,
        externalEuint32 encLiabilitiesExternal,
        bytes calldata encLiabilitiesProof,
        uint256 riskFactorPublic
    ) external {
        // Minimal sanity check: protect against duplicate ids
        require(bytes(records[recordId].clientName).length == 0, "exists");

        // Verify initialization for provided encrypted inputs
        require(
            FHE.isInitialized(FHE.fromExternal(encIncomeExternal, encIncomeProof)),
            "income input invalid"
        );
        require(
            FHE.isInitialized(FHE.fromExternal(encLiabilitiesExternal, encLiabilitiesProof)),
            "liabilities input invalid"
        );

        // Convert externals to internal euint32 objects
        euint32 memory income = FHE.fromExternal(encIncomeExternal, encIncomeProof);
        euint32 memory liabilities = FHE.fromExternal(encLiabilitiesExternal, encLiabilitiesProof);

        // Allow decryption operations on these ciphertexts from contract scope
        FHE.allowThis(income);
        FHE.allowThis(liabilities);

        // Make them decryptable publicly if off-chain verification is desired
        FHE.makePubliclyDecryptable(income);
        FHE.makePubliclyDecryptable(liabilities);

        // Populate storage entry
        records[recordId] = ClientRecord({
            clientName: clientName,
            encIncome: income,
            encLiabilities: liabilities,
            riskFactorPublic: riskFactorPublic,
            owner: msg.sender,
            createdAt: block.timestamp,
            decrypted: false,
            clearRiskScore: 0
        });

        recordIds.push(recordId);

        emit RecordCreated(recordId, msg.sender);
    }

    // NOTE: verifyDecryption follows a pattern of signature-check + decode.
    // This function accepts the ABI-encoded clear value and the corresponding proof.
    function verifyDecryption(
        string calldata recordId,
        bytes memory abiEncodedClearRisk,
        bytes memory decryptionProof
    ) external {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        require(!records[recordId].decrypted, "already verified");

        // Prepare ciphertext byte array for signature check - use liabilities only as a representative
        bytes32;
        cts[0] = FHE.toBytes32(records[recordId].encIncome);
        cts[1] = FHE.toBytes32(records[recordId].encLiabilities);

        // Validate signatures/proof against provided cleartext
        FHE.checkSignatures(cts, abiEncodedClearRisk, decryptionProof);

        // Attempt to decode; safety: require decodes to uint32
        uint32 decoded = abi.decode(abiEncodedClearRisk, (uint32));

        // Update storage
        records[recordId].clearRiskScore = decoded;
        records[recordId].decrypted = true;

        emit RecordDecryptionVerified(recordId, decoded);
    }

    // Utility getter: returns encrypted income
    function getEncryptedIncome(string calldata recordId) external view returns (euint32) {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        return records[recordId].encIncome;
    }

    // Utility getter: returns encrypted liabilities
    function getEncryptedLiabilities(string calldata recordId) external view returns (euint32) {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        return records[recordId].encLiabilities;
    }

    // Public accessor for record metadata (non-sensitive fields)
    function getRecordMeta(string calldata recordId) external view returns (
        string memory clientName,
        uint256 riskFactorPublic,
        address owner,
        uint256 createdAt,
        bool decrypted,
        uint32 clearRiskScore
    ) {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        ClientRecord storage r = records[recordId];
        return (
            r.clientName,
            r.riskFactorPublic,
            r.owner,
            r.createdAt,
            r.decrypted,
            r.clearRiskScore
        );
    }

    // Lightweight enumeration helper
    function listRecordIds() external view returns (string[] memory) {
        return recordIds;
    }

    // Small utility: check existence
    function exists(string calldata recordId) external view returns (bool) {
        return bytes(records[recordId].clientName).length > 0;
    }

    // NOTICE: placeholder for a calculation trigger. Contract intentionally avoids
    // complex on-chain arithmetic on clear values. Keep operations FHE-bound.
    // The function below demonstrates a possible extension point for off-chain tooling.
    function markAsProcessed(string calldata recordId) external {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        // Only allow owner to mark processed in this simple design
        require(records[recordId].owner == msg.sender, "unauthorized");

        // This flag reuse: set decrypted to true if not already (semantic reuse minimized)
        if (!records[recordId].decrypted) {
            records[recordId].decrypted = true;
            records[recordId].clearRiskScore = 0; // explicit zeroing as a safe default
            emit RecordDecryptionVerified(recordId, 0);
        }
    }

    // Gas optimization hint: pack small read-only helpers into a single view.
    // No business logic is disclosed in the comment text.
    function getCounts() external view returns (uint256 totalRecords) {
        return recordIds.length;
    }

    // Safety: allow removal only by owner; keep it explicit and minimal.
    function removeRecord(string calldata recordId) external {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        require(records[recordId].owner == msg.sender, "unauthorized");

        // Delete storage entry
        delete records[recordId];

        // Remove from index array (linear scan; acceptable for small sets)
        for (uint256 i = 0; i < recordIds.length; i++) {
            if (keccak256(bytes(recordIds[i])) == keccak256(bytes(recordId))) {
                // Swap with last and pop
                recordIds[i] = recordIds[recordIds.length - 1];
                recordIds.pop();
                break;
            }
        }
    }

    // Misc helpers: expose whether a ciphertext is initialized (mirrors FHE API)
    function ciphertextInitialized(string calldata recordId) external view returns (bool incomeInit, bool liabilitiesInit) {
        require(bytes(records[recordId].clientName).length > 0, "not found");
        incomeInit = FHE.isInitialized(records[recordId].encIncome);
        liabilitiesInit = FHE.isInitialized(records[recordId].encLiabilities);
    }

    // Minimal test hook: indicates contract is active
    function ping() external pure returns (string memory) {
        return "pong";
    }

    // End of contract. Keep comments minimal and developer-focused.
}
