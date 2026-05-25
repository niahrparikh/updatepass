import { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { doc, getDoc, collection, query, where, getDocs, limit, updateDoc, orderBy } from 'firebase/firestore';
import { QRCodeCanvas } from 'qrcode.react';
import { Printer, Download, ArrowLeft, Loader2, AlertTriangle } from 'lucide-react';
// @ts-ignore
import html2pdf from 'html2pdf.js';
import { motion } from 'motion/react';

export default function PassDetails() {
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  
  // Get passId from either :passId or the catch-all *
  const rawPassId = params['*'] || params.passId || '';
  // Clean up leading/trailing slashes if any
  const passId = rawPassId.replace(/^\/+|\/+$/g, '');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function fetchPass() {
      if (!passId) {
        setError("No DC Pass number provided.");
        setLoading(false);
        return;
      }
      
      setLoading(true);
      try {
        console.log("Fetching pass with ID:", passId);
        
        // 1. Try querying by dcPassNo field (handles slashes better)
        const q = query(
          collection(db, 'passes'), 
          where('dcPassNo', '==', passId), 
          limit(1)
        );
        
        const querySnapshot = await getDocs(q);
        
        if (!querySnapshot.empty) {
          const snap = querySnapshot.docs[0];
          setData({ id: snap.id, ...snap.data() });
          setLoading(false);
          return;
        }

        // 2. Fallback: Try direct doc reference (if it was saved without slashes in ID or as subcollection)
        try {
          const passDoc = await getDoc(doc(db, 'passes', passId));
          if (passDoc.exists()) {
            setData({ id: passDoc.id, ...passDoc.data() });
            setLoading(false);
            return;
          }
        } catch (e) {
          console.warn("Direct doc fetch failed:", e);
        }

        // 3. Last attempt: try exact match on dcPassNo if it's slightly different (e.g. encoded)
        const decodedId = decodeURIComponent(passId);
        if (decodedId !== passId) {
          const q2 = query(
            collection(db, 'passes'), 
            where('dcPassNo', '==', decodedId), 
            limit(1)
          );
          const snap2 = await getDocs(q2);
          if (!snap2.empty) {
            const snap = snap2.docs[0];
            setData({ id: snap.id, ...snap.data() });
            setLoading(false);
            return;
          }
          
          // Also try direct doc for decodedId
          try {
            const snap3 = await getDoc(doc(db, 'passes', decodedId));
            if (snap3.exists()) {
              setData({ id: snap3.id, ...snap3.data() });
              setLoading(false);
              return;
            }
          } catch(err) {}
        }

        setError("DC Pass not found. Please verify the number.");
      } catch (err) {
        console.error("Fetch error:", err);
        handleFirestoreError(err, OperationType.GET, `passes/${passId}`);
      } finally {
        setLoading(false);
      }
    }
    fetchPass();
  }, [passId]);

  const downloadPDF = async () => {
    if (!data) return;

    // IF THERE IS A STORED ORIGINAL FILE (as Bytes), DOWNLOAD THAT DIRECTLY
    if (data.pdfDownloaded) {
      try {
        const extension = data.originalFormat?.includes('pdf') ? 'pdf' : (data.originalFormat?.split('/')[1] || 'pdf');
        let uint8Array: Uint8Array;

        if (data.hasChunks) {
          const docId = data.id || passId;
          const chunksSnap = await getDocs(query(collection(db, `passes/${docId}/chunks`), orderBy('index')));
          
          if (chunksSnap.empty) {
            alert("File parts not found. Please contact admin.");
            return;
          }

          const chunks = chunksSnap.docs.map(d => {
            const row = d.data();
            return typeof row.data.toUint8Array === 'function' ? row.data.toUint8Array() : new Uint8Array(row.data);
          });

          const totalLength = chunks.reduce((acc, curr) => acc + curr.length, 0);
          uint8Array = new Uint8Array(totalLength);
          let offset = 0;
          for (const chunk of chunks) {
            uint8Array.set(chunk, offset);
            offset += chunk.length;
          }
        } else if (data.originalFileBytes) {
          const bytes = data.originalFileBytes;
          uint8Array = typeof bytes.toUint8Array === 'function' ? bytes.toUint8Array() : new Uint8Array(bytes);
        } else if (data.pdfData) {
          // Backward compatibility for base64
          const link = document.createElement('a');
          link.href = data.pdfData;
          link.download = `Original-Pass-${data.dcPassNo.replace(/\//g, '_')}.${extension}`;
          link.click();
          return;
        } else {
          alert("Original certificate was not stored or is no longer available.");
          return;
        }

        const blob = new Blob([uint8Array], { type: data.originalFormat || 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Original-Pass-${data.dcPassNo.replace(/\//g, '_')}.${extension}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 200);
        return;
      } catch (err) {
        console.error("Download error:", err);
        alert("Failed to download file. Please try again.");
      }
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50">
        <Loader2 className="animate-spin text-indigo-600 mb-4" size={40} />
        <p className="text-gray-500 font-bold uppercase tracking-widest text-xs">Retrieving digital pass...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 p-6 text-center">
        <div className="w-20 h-20 bg-red-100 text-red-600 rounded-full flex items-center justify-center mb-6">
          <AlertTriangle size={40} />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 mb-2">Oops!</h1>
        <p className="text-gray-500 mb-8">{error || "Something went wrong."}</p>
        <button 
          onClick={() => navigate(-1)}
          className="bg-indigo-600 text-white font-bold py-3 px-8 rounded-xl shadow-lg active:scale-95 transition-all"
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <>
      <style>{`
        .pass-page-bg {
          background: #f4f4f4;
          font-family: Arial, Helvetica, sans-serif;
          color: #1d1d1d;
          min-h: 100vh;
        }

        .pass-container {
          max-width: 480px;
          margin: auto;
          background: white;
          min-height: 100vh;
          position: relative;
          box-shadow: 0 0 20px rgba(0,0,0,0.05);
        }

        /* TOP BAR */
        .pass-topbar {
          height: 82px;
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
          background: #fafafa;
          border-bottom: 1px solid #efefef;
        }

        .pass-topbar .pass-domain {
          font-size: 15px;
          font-weight: 600;
          color: #2d2d2d;
        }

        .pass-close-btn {
          position: absolute;
          left: 18px;
          width: 44px;
          height: 44px;
          border-radius: 50%;
          background: #f0f0f0;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 28px;
          color: #5a5a5a;
          cursor: pointer;
        }

        .pass-menu-btn {
          position: absolute;
          right: 18px;
          width: 44px;
          height: 44px;
          border-radius: 50%;
          background: #f0f0f0;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 22px;
          color: #5a5a5a;
          cursor: pointer;
        }

        /* CONTENT */
        .pass-content {
          padding: 16px;
        }

        /* HEADER */
        .pass-header {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-bottom: 16px;
        }

        .pass-logo {
          width: 58px;
          height: 58px;
          object-fit: contain;
        }

        .pass-header-right {
          flex: 1;
        }

        .pass-header-title {
          font-size: 11px;
          line-height: 1.4;
          color: #3d3d3d;
          font-weight: 600;
        }

        /* GREEN BAR */
        .pass-green-bar {
          width: 100%;
          background: #5f711f;
          color: white;
          text-align: center;
          padding: 10px 0;
          font-size: 18px;
          font-weight: 700;
          margin-bottom: 18px;
        }

        /* GOV TEXT */
        .pass-govt {
          text-align: center;
          margin-bottom: 18px;
        }

        .pass-govt h3 {
          font-size: 16px;
          line-height: 1.4;
          font-weight: 700;
        }

        /* DIVIDER */
        .pass-line {
          border-top: 1px solid #d7d7d7;
          margin: 14px 0;
        }

        /* DETAILS */
        .pass-row {
          margin-bottom: 14px;
          font-size: 16px;
          line-height: 1.45;
        }

        .pass-label {
          font-weight: 700;
        }

        .pass-big-pass {
          font-size: 20px;
          font-weight: 700;
          letter-spacing: .3px;
          margin-top: 6px;
          word-break: break-all;
        }

        /* QR */
        .pass-qr-box {
          text-align: center;
          margin: 18px 0;
          display: flex;
          justify-content: center;
        }

        /* BUTTONS */
        .pass-buttons {
          display: flex;
          justify-content: center;
          gap: 10px;
          margin-top: 24px;
        }

        .pass-btn {
          background: #6a1fe6;
          color: white;
          border: none;
          padding: 8px 16px;
          border-radius: 6px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          transition: background 0.2s;
        }

        .pass-btn:hover {
          background: #5716c0;
        }

        .pass-btn-secondary {
          background: #e5e7eb;
          color: #374151;
        }

        .pass-btn-secondary:hover {
          background: #d1d5db;
        }

        /* FOOTER */
        .pass-footer {
          padding: 28px 16px;
          font-size: 12px;
          color: #777;
          line-height: 1.6;
          text-align: center;
          border-top: 1px solid #eee;
          margin-top: 20px;
        }

        @media(max-width:480px){
          .pass-row { font-size: 14px; }
          .pass-green-bar { font-size: 16px; }
          .pass-govt h3 { font-size: 14px; }
        }
      `}</style>

      <div className="pass-page-bg">
        <div className="pass-container" id="pass-content" ref={printRef}>
          {/* CONTENT */}
          <div className="pass-content">
            {/* GREEN BAR */}
            <div className="pass-green-bar">
              QR Code based - DC Pass
            </div>

            {/* GOVT */}
            <div className="pass-govt">
              <h3>
                Commissioner of Geology Mining<br />
                Industries and Mines Department<br />
                (Government of Gujarat)
              </h3>
            </div>

            <div className="pass-line"></div>

            {/* DETAILS */}
            <div className="pass-row">
              <span className="pass-label">Royalty Issued on:</span><br />
              {data.royaltyIssuedOn || 'N/A'}
            </div>

            <div className="pass-line"></div>

            <div className="pass-row">
              <span className="pass-label">DC Pass No.</span>
              <div className="pass-big-pass">{data.dcPassNo}</div>
            </div>

            {/* QR */}
            <div className="pass-qr-box">
              <QRCodeCanvas 
                value={`${window.location.origin}/pass/${data.dcPassNo}`} 
                size={160}
                level="H"
                includeMargin={true}
              />
            </div>

            <div className="pass-line"></div>

            <div className="pass-row">
              <span className="pass-label">Vehicle No./(Carrier) Type:</span><br />
              {data.vehicleNo || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Mineral Name (Grade):</span><br />
              {data.mineralName || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Net Weight in MT:</span><br />
              {data.netWeight || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Concession Holder Name:</span><br />
              {data.concessionHolderName || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Source of Place:</span><br />
              {data.sourcePlace || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Name of Purchaser:</span><br />
              {data.purchaserName || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Destination / Address:</span><br />
              {data.destination || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Distance:</span><br />
              {data.distance || '0 Km'}
            </div>

            <div className="pass-line"></div>

            <div className="pass-row">
              <span className="pass-label">Journey Start Dt:</span><br />
              {data.journeyStart || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Journey End Dt:</span><br />
              {data.journeyEnd || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Route name:</span><br />
              {data.routeName || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Duration:</span><br />
              {data.duration || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Checkpost:</span><br />
              {data.checkpost || 'N/A'}
            </div>

            <div className="pass-line"></div>

            <div className="pass-row">
              <span className="pass-label">Driver Name:</span><br />
              {data.driverName || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Driver’s License No:</span><br />
              {data.driverLicense || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Driver Mobile No:</span><br />
              {data.driverMobile || 'N/A'}
            </div>

            <div className="pass-line"></div>

            <div className="pass-row">
              <span className="pass-label">PAN Number / GSTIN:</span><br />
              {data.panGstin || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">GPS Tracking Device Details:</span><br />
              {data.gpsDetails || 'N/A'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Transporter Name:</span><br />
              {data.transporterName || 'SELF'}
            </div>

            <div className="pass-row">
              <span className="pass-label">Buyer Mobile Number:</span><br />
              {data.buyerMobile || 'N/A'}
            </div>

            {/* BUTTONS */}
            <div className="pass-buttons no-print">
              <button className="pass-btn" onClick={downloadPDF}>
                <Download size={15} />
                Download
              </button>
              <button 
                className="pass-btn pass-btn-secondary" 
                onClick={() => navigate(-1)}
              >
                Back
              </button>
            </div>
          </div>

          {/* FOOTER */}
          <div className="pass-footer">
            2024© Developed by (n)Code Solutions-A Div of GNFC Ltd.<br />
            <strong>Version : 1.0</strong>
          </div>
        </div>
      </div>
    </>
  );
}
