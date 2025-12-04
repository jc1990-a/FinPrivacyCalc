import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { getContractReadOnly, getContractWithSigner } from "./components/useContract";
import "./App.css";
import { useAccount } from 'wagmi';
import { useFhevm, useEncrypt, useDecrypt } from '../fhevm-sdk/src';

interface BusinessData {
  id: string;
  name: string;
  publicValue1: number;
  publicValue2: number;
  description: string;
  creator: string;
  timestamp: number;
  isVerified: boolean;
  decryptedValue: number;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [loading, setLoading] = useState(true);
  const [businessList, setBusinessList] = useState<BusinessData[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingData, setCreatingData] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ 
    visible: false, status: "pending", message: "" 
  });
  const [newData, setNewData] = useState({ name: "", value: "", description: "", public1: "", public2: "" });
  const [selectedData, setSelectedData] = useState<BusinessData | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [stats, setStats] = useState({ total: 0, verified: 0, totalValue: 0, avgRisk: 0 });
  const [userHistory, setUserHistory] = useState<string[]>([]);
  const [contractAddress, setContractAddress] = useState("");

  const { initialize, isInitialized } = useFhevm();
  const { encrypt, isEncrypting } = useEncrypt();
  const { verifyDecryption, isDecrypting } = useDecrypt();

  useEffect(() => {
    const initFhevm = async () => {
      if (isConnected && !isInitialized) {
        try {
          await initialize();
        } catch (error) {
          console.error('FHEVM init failed:', error);
        }
      }
    };
    initFhevm();
  }, [isConnected, isInitialized, initialize]);

  useEffect(() => {
    const loadData = async () => {
      if (!isConnected) {
        setLoading(false);
        return;
      }
      
      try {
        const contract = await getContractReadOnly();
        if (!contract) return;
        
        setContractAddress(await contract.getAddress());
        const ids = await contract.getAllBusinessIds();
        const dataList: BusinessData[] = [];
        
        for (const id of ids) {
          try {
            const data = await contract.getBusinessData(id);
            dataList.push({
              id,
              name: data.name,
              publicValue1: Number(data.publicValue1),
              publicValue2: Number(data.publicValue2),
              description: data.description,
              creator: data.creator,
              timestamp: Number(data.timestamp),
              isVerified: data.isVerified,
              decryptedValue: Number(data.decryptedValue)
            });
          } catch (e) {
            console.error('Error loading data:', e);
          }
        }
        
        setBusinessList(dataList);
        calculateStats(dataList);
      } catch (error) {
        console.error('Load error:', error);
      } finally {
        setLoading(false);
      }
    };
    
    loadData();
  }, [isConnected]);

  const calculateStats = (list: BusinessData[]) => {
    const total = list.length;
    const verified = list.filter(item => item.isVerified).length;
    const totalValue = list.reduce((sum, item) => sum + item.publicValue1, 0);
    const avgRisk = list.length > 0 ? list.reduce((sum, item) => sum + item.publicValue2, 0) / list.length : 0;
    
    setStats({ total, verified, totalValue, avgRisk });
  };

  const handleCreate = async () => {
    if (!isConnected || !address) {
      showTransactionStatus("error", "Connect wallet first");
      return;
    }
    
    setCreatingData(true);
    showTransactionStatus("pending", "Encrypting and creating data...");
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("No contract");
      
      const intValue = parseInt(newData.value) || 0;
      const businessId = `data-${Date.now()}`;
      
      const encryptedResult = await encrypt(contractAddress, address, intValue);
      
      const tx = await contract.createBusinessData(
        businessId,
        newData.name,
        encryptedResult.encryptedData,
        encryptedResult.proof,
        parseInt(newData.public1) || 0,
        parseInt(newData.public2) || 0,
        newData.description
      );
      
      showTransactionStatus("pending", "Confirming transaction...");
      await tx.wait();
      
      addUserHistory(`Created: ${newData.name}`);
      showTransactionStatus("success", "Data created successfully!");
      
      setTimeout(async () => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewData({ name: "", value: "", description: "", public1: "", public2: "" });
        
        const contractRead = await getContractReadOnly();
        if (contractRead) {
          const ids = await contractRead.getAllBusinessIds();
          const dataList: BusinessData[] = [];
          for (const id of ids) {
            const data = await contractRead.getBusinessData(id);
            dataList.push({
              id,
              name: data.name,
              publicValue1: Number(data.publicValue1),
              publicValue2: Number(data.publicValue2),
              description: data.description,
              creator: data.creator,
              timestamp: Number(data.timestamp),
              isVerified: data.isVerified,
              decryptedValue: Number(data.decryptedValue)
            });
          }
          setBusinessList(dataList);
          calculateStats(dataList);
        }
      }, 2000);
      
    } catch (error: any) {
      const msg = error.message?.includes("user rejected") 
        ? "Transaction rejected" 
        : "Creation failed: " + (error.message || "Unknown error");
      showTransactionStatus("error", msg);
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally {
      setCreatingData(false);
    }
  };

  const handleDecrypt = async (id: string) => {
    if (!isConnected || !address) {
      showTransactionStatus("error", "Connect wallet first");
      return;
    }
    
    showTransactionStatus("pending", "Decrypting and verifying...");
    
    try {
      const contractRead = await getContractReadOnly();
      if (!contractRead) throw new Error("No contract");
      
      const data = await contractRead.getBusinessData(id);
      if (data.isVerified) {
        showTransactionStatus("success", "Already verified");
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
        return;
      }
      
      const contractWrite = await getContractWithSigner();
      if (!contractWrite) throw new Error("No write contract");
      
      const encryptedHandle = await contractRead.getEncryptedValue(id);
      
      const result = await verifyDecryption(
        [encryptedHandle],
        contractAddress,
        (encoded: string, proof: string) => 
          contractWrite.verifyDecryption(id, encoded, proof)
      );
      
      const clearValue = result.decryptionResult.clearValues[encryptedHandle];
      
      addUserHistory(`Decrypted: ${id}`);
      showTransactionStatus("success", "Decryption verified!");
      
      setTimeout(async () => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        
        const contractRead = await getContractReadOnly();
        if (contractRead) {
          const ids = await contractRead.getAllBusinessIds();
          const dataList: BusinessData[] = [];
          for (const id of ids) {
            const data = await contractRead.getBusinessData(id);
            dataList.push({
              id,
              name: data.name,
              publicValue1: Number(data.publicValue1),
              publicValue2: Number(data.publicValue2),
              description: data.description,
              creator: data.creator,
              timestamp: Number(data.timestamp),
              isVerified: data.isVerified,
              decryptedValue: Number(data.decryptedValue)
            });
          }
          setBusinessList(dataList);
          calculateStats(dataList);
        }
      }, 2000);
      
    } catch (error: any) {
      if (error.message?.includes("already verified")) {
        showTransactionStatus("success", "Already verified");
      } else {
        showTransactionStatus("error", "Decryption failed");
      }
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const checkAvailability = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const available = await contract.isAvailable();
      if (available) {
        addUserHistory("Checked availability");
        showTransactionStatus("success", "System available");
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
    } catch (error) {
      showTransactionStatus("error", "Check failed");
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const showTransactionStatus = (status: "pending" | "success" | "error", message: string) => {
    setTransactionStatus({ visible: true, status, message });
  };

  const addUserHistory = (action: string) => {
    setUserHistory(prev => [`${new Date().toLocaleTimeString()}: ${action}`, ...prev.slice(0, 9)]);
  };

  const filteredData = businessList.filter(item => 
    item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.description.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (!isConnected) {
    return (
      <div className="app-container">
        <header className="app-header">
          <div className="logo">
            <h1 className="gradient-text">FinPrivacyCalc</h1>
            <p className="tagline">FHE-Encrypted Financial Analysis</p>
          </div>
          <div className="wallet-section">
            <ConnectButton />
          </div>
        </header>
        
        <div className="connection-screen">
          <div className="connection-content">
            <div className="fhe-badge">🔐 FHE</div>
            <h2>Secure Financial Risk Analysis</h2>
            <p>Connect your wallet to start analyzing financial data with full privacy protection.</p>
            <div className="fhe-steps">
              <div className="step">
                <div className="step-number">1</div>
                <div className="step-content">
                  <h3>Encrypt Data</h3>
                  <p>Sensitive data is encrypted using FHE before submission</p>
                </div>
              </div>
              <div className="step">
                <div className="step-number">2</div>
                <div className="step-content">
                  <h3>Compute Privately</h3>
                  <p>Risk analysis performed on encrypted data</p>
                </div>
              </div>
              <div className="step">
                <div className="step-number">3</div>
                <div className="step-content">
                  <h3>Decrypt Results</h3>
                  <p>Only authorized users can decrypt the results</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isInitialized) {
    return (
      <div className="loading-screen">
        <div className="fhe-loader">
          <div className="encryption-animation">
            <div className="fhe-circle"></div>
            <div className="fhe-circle"></div>
            <div className="fhe-circle"></div>
          </div>
          <p>Initializing FHE System...</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="pulse-loader"></div>
        <p>Loading encrypted data...</p>
      </div>
    );
  }

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <h1 className="gradient-text">FinPrivacyCalc</h1>
          <p className="tagline">Fully Homomorphic Financial Analysis</p>
        </div>
        
        <div className="header-controls">
          <div className="search-box">
            <input
              type="text"
              placeholder="Search data..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="search-input"
            />
            <button className="search-btn">🔍</button>
          </div>
          
          <button onClick={checkAvailability} className="availability-btn">
            Check Availability
          </button>
          
          <button onClick={() => setShowCreateModal(true)} className="create-data-btn">
            + Add Data
          </button>
          
          <div className="wallet-section">
            <ConnectButton />
          </div>
        </div>
      </header>
      
      <div className="dashboard-layout">
        <div className="sidebar">
          <div className="stats-panel">
            <h3>📊 Data Statistics</h3>
            <div className="stat-grid">
              <div className="stat-card neon-blue">
                <div className="stat-value">{stats.total}</div>
                <div className="stat-label">Total Entries</div>
              </div>
              <div className="stat-card neon-pink">
                <div className="stat-value">{stats.verified}</div>
                <div className="stat-label">Verified</div>
              </div>
              <div className="stat-card neon-purple">
                <div className="stat-value">{stats.totalValue}</div>
                <div className="stat-label">Total Value</div>
              </div>
              <div className="stat-card neon-green">
                <div className="stat-value">{stats.avgRisk.toFixed(1)}</div>
                <div className="stat-label">Avg Risk</div>
              </div>
            </div>
          </div>
          
          <div className="history-panel">
            <h3>🕐 Your History</h3>
            <div className="history-list">
              {userHistory.length === 0 ? (
                <p className="empty-history">No recent actions</p>
              ) : (
                userHistory.map((action, index) => (
                  <div key={index} className="history-item">
                    {action}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
        
        <main className="main-content">
          <div className="content-header">
            <h2>Encrypted Financial Data</h2>
            <div className="fhe-indicator">
              <span className="fhe-dot"></span>
              FHE System Active
            </div>
          </div>
          
          <div className="data-list">
            {filteredData.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🔐</div>
                <h3>No Encrypted Data Found</h3>
                <p>Create your first encrypted financial data entry</p>
                <button 
                  onClick={() => setShowCreateModal(true)} 
                  className="cta-button"
                >
                  Encrypt First Data
                </button>
              </div>
            ) : (
              filteredData.map((item) => (
                <div 
                  key={item.id} 
                  className={`data-card ${selectedData?.id === item.id ? 'selected' : ''} ${item.isVerified ? 'verified' : ''}`}
                  onClick={() => setSelectedData(item)}
                >
                  <div className="card-header">
                    <div className="card-title">{item.name}</div>
                    <div className={`card-status ${item.isVerified ? 'verified' : 'encrypted'}`}>
                      {item.isVerified ? '🔓 Verified' : '🔐 Encrypted'}
                    </div>
                  </div>
                  
                  <div className="card-content">
                    <p>{item.description}</p>
                    <div className="card-meta">
                      <span>Public Value: {item.publicValue1}</span>
                      <span>Risk Score: {item.publicValue2}</span>
                      {item.isVerified && <span>Decrypted: {item.decryptedValue}</span>}
                    </div>
                  </div>
                  
                  <div className="card-footer">
                    <div className="card-creator">
                      {item.creator.substring(0, 6)}...{item.creator.substring(38)}
                    </div>
                    <div className="card-actions">
                      {!item.isVerified && (
                        <button 
                          className="decrypt-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDecrypt(item.id);
                          }}
                          disabled={isDecrypting}
                        >
                          {isDecrypting ? 'Decrypting...' : 'Decrypt'}
                        </button>
                      )}
                      <button 
                        className="view-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedData(item);
                        }}
                      >
                        View
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </main>
      </div>
      
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h2>Encrypt New Data</h2>
              <button className="close-modal" onClick={() => setShowCreateModal(false)}>×</button>
            </div>
            
            <div className="modal-body">
              <div className="fhe-notice">
                <div className="notice-icon">🔐</div>
                <div className="notice-content">
                  <strong>FHE Encryption Notice</strong>
                  <p>Data value will be fully encrypted using FHE. Only integer numbers are supported.</p>
                </div>
              </div>
              
              <div className="form-group">
                <label>Data Name</label>
                <input
                  type="text"
                  value={newData.name}
                  onChange={(e) => setNewData({...newData, name: e.target.value})}
                  placeholder="Enter data name"
                />
              </div>
              
              <div className="form-group">
                <label>Encrypted Value (Integer)</label>
                <input
                  type="number"
                  value={newData.value}
                  onChange={(e) => setNewData({...newData, value: e.target.value})}
                  placeholder="Enter integer value to encrypt"
                  step="1"
                />
                <div className="input-hint">FHE-Encrypted Integer Only</div>
              </div>
              
              <div className="form-group">
                <label>Public Value 1</label>
                <input
                  type="number"
                  value={newData.public1}
                  onChange={(e) => setNewData({...newData, public1: e.target.value})}
                  placeholder="Public data 1"
                  step="1"
                />
              </div>
              
              <div className="form-group">
                <label>Public Value 2</label>
                <input
                  type="number"
                  value={newData.public2}
                  onChange={(e) => setNewData({...newData, public2: e.target.value})}
                  placeholder="Public data 2"
                  step="1"
                />
              </div>
              
              <div className="form-group">
                <label>Description</label>
                <textarea
                  value={newData.description}
                  onChange={(e) => setNewData({...newData, description: e.target.value})}
                  placeholder="Enter description"
                  rows={3}
                />
              </div>
            </div>
            
            <div className="modal-footer">
              <button className="cancel-btn" onClick={() => setShowCreateModal(false)}>Cancel</button>
              <button 
                className="encrypt-btn"
                onClick={handleCreate}
                disabled={creatingData || isEncrypting || !newData.name || !newData.value}
              >
                {creatingData || isEncrypting ? 'Encrypting...' : 'Encrypt & Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
      
      {selectedData && (
        <div className="modal-overlay">
          <div className="detail-modal">
            <div className="modal-header">
              <h2>Data Details</h2>
              <button className="close-modal" onClick={() => setSelectedData(null)}>×</button>
            </div>
            
            <div className="modal-body">
              <div className="detail-section">
                <h3>{selectedData.name}</h3>
                <p>{selectedData.description}</p>
                
                <div className="detail-grid">
                  <div className="detail-item">
                    <span className="detail-label">ID:</span>
                    <span className="detail-value">{selectedData.id}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Creator:</span>
                    <span className="detail-value">{selectedData.creator}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Created:</span>
                    <span className="detail-value">
                      {new Date(selectedData.timestamp * 1000).toLocaleString()}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Public Value 1:</span>
                    <span className="detail-value">{selectedData.publicValue1}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Public Value 2:</span>
                    <span className="detail-value">{selectedData.publicValue2}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Status:</span>
                    <span className={`detail-value ${selectedData.isVerified ? 'verified' : 'encrypted'}`}>
                      {selectedData.isVerified ? '🔓 Verified' : '🔐 Encrypted'}
                    </span>
                  </div>
                  {selectedData.isVerified && (
                    <div className="detail-item">
                      <span className="detail-label">Decrypted Value:</span>
                      <span className="detail-value highlight">{selectedData.decryptedValue}</span>
                    </div>
                  )}
                </div>
              </div>
              
              <div className="fhe-process">
                <h3>FHE Process</h3>
                <div className="process-steps">
                  <div className="process-step">
                    <div className="step-icon">🔐</div>
                    <div className="step-content">
                      <h4>Encryption</h4>
                      <p>Data encrypted using FHE before submission</p>
                    </div>
                  </div>
                  <div className="process-arrow">→</div>
                  <div className="process-step">
                    <div className="step-icon">⚡</div>
                    <div className="step-content">
                      <h4>Computation</h4>
                      <p>Analysis performed on encrypted data</p>
                    </div>
                  </div>
                  <div className="process-arrow">→</div>
                  <div className="process-step">
                    <div className="step-icon">🔓</div>
                    <div className="step-content">
                      <h4>Decryption</h4>
                      <p>Results decrypted with proper authorization</p>
                    </div>
                  </div>
                </div>
                
                {!selectedData.isVerified && (
                  <button 
                    className="verify-btn"
                    onClick={() => handleDecrypt(selectedData.id)}
                    disabled={isDecrypting}
                  >
                    {isDecrypting ? 'Decrypting...' : 'Decrypt & Verify'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      
      {transactionStatus.visible && (
        <div className={`notification ${transactionStatus.status}`}>
          <div className="notification-content">
            <div className="notification-icon">
              {transactionStatus.status === 'pending' && '⏳'}
              {transactionStatus.status === 'success' && '✅'}
              {transactionStatus.status === 'error' && '❌'}
            </div>
            <div className="notification-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;