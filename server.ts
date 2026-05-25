import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs/promises";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

async function startServer() {
  const app = express();
  const PORT = 3000;
  const isProd = process.env.NODE_ENV === "production";

  // Allow larger payloads for Base64 document uploads
  app.use(express.json({ limit: "25mb" }));
  app.use(express.urlencoded({ extended: true, limit: "25mb" }));

  // API routes should be defined here
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  app.post("/api/gemini/extract", async (req, res) => {
    try {
      const { fileBase64, mimeType } = req.body;
      if (!fileBase64 || !mimeType) {
        return res.status(400).json({ error: "Missing required fields: fileBase64 and mimeType" });
      }

      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return res.status(500).json({ error: "GEMINI_API_KEY environment variable is not configured." });
      }

      const ai = new GoogleGenAI({ 
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const prompt = `You are a high-precision OCR agent specialized in Indian Mineral Dispatch Passes (DC Pass). 
  EXTRACT ALL details from this document based on the provided schema. 
  
  CRITICAL:
  - 'dcPassNo' is typically a long alphanumeric string labeled 'DC Pass No.'. It must be extracted EXACTLY as it is written in the document (keeping all prefixes like 'STML', numbers, dashes, or separators completely unchanged). Do not format, sanitize, abbreviate, or modify 'dcPassNo' under any circumstance.
  - 'vehicleNo' is labeled 'Vehicle No./(Carrier) Type'.
  - 'mineralName' is labeled 'Mineral Name (Grade)'.
  - 'netWeight' is labeled 'Net Weight in MT'.
  - 'driverLicense' is labeled 'Driver\'s License No'.
  - 'panGstin' is labeled 'PAN Number / GSTIN'.
  - 'gpsDetails' is labeled 'GPS Tracking Device Details'.

  Format all extracted dates and times exactly as they appear (e.g., '01/04/2026 06:58:21 PM').
  If a field is missing, use an empty string.`;

      const getExtractedData = async (modelName: string) => {
        return await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              parts: [
                { inlineData: { data: fileBase64, mimeType } },
                { text: prompt }
              ]
            }
          ],
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                royaltyIssuedOn: { type: Type.STRING, description: "Royalty Issued on" },
                dcPassNo: { type: Type.STRING, description: "DC Pass No." },
                vehicleNo: { type: Type.STRING, description: "Vehicle No./(Carrier) Type" },
                mineralName: { type: Type.STRING, description: "Mineral Name (Grade)" },
                netWeight: { type: Type.STRING, description: "Net Weight in MT" },
                concessionHolderName: { type: Type.STRING, description: "Concession Holder Name" },
                sourcePlace: { type: Type.STRING, description: "Source of Place" },
                purchaserName: { type: Type.STRING, description: "Name of Purchaser" },
                destination: { type: Type.STRING, description: "Destination / Address" },
                distance: { type: Type.STRING, description: "Distance" },
                journeyStart: { type: Type.STRING, description: "Journey Start Dt" },
                journeyEnd: { type: Type.STRING, description: "Journey End Dt" },
                routeName: { type: Type.STRING, description: "Route name" },
                duration: { type: Type.STRING, description: "Duration" },
                checkpost: { type: Type.STRING, description: "Checkpost" },
                driverName: { type: Type.STRING, description: "Driver Name" },
                driverLicense: { type: Type.STRING, description: "Driver's License No" },
                driverMobile: { type: Type.STRING, description: "Driver Mobile No" },
                panGstin: { type: Type.STRING, description: "PAN Number / GSTIN" },
                gpsDetails: { type: Type.STRING, description: "GPS Tracking Device Details" },
                transporterName: { type: Type.STRING, description: "Transporter Name" },
                buyerMobile: { type: Type.STRING, description: "Buyer Mobile Number" },
              },
              required: ["dcPassNo", "vehicleNo", "mineralName"]
            }
          }
        });
      };

      const isRateLimitError = (err: any) => {
        const msg = (err.message || "").toLowerCase();
        const status = err.status || err.code || 0;
        return status === 429 || msg.includes("resource_exhausted") || msg.includes("quota exceeded") || msg.includes("429") || msg.includes("rate_limits") || msg.includes("limit: 20");
      };

      let response;
      try {
        console.log("Attempting document extraction with gemini-3.5-flash...");
        response = await getExtractedData("gemini-3.5-flash");
      } catch (e: any) {
        console.warn("Primary model gemini-3.5-flash extraction failed:", e);
        if (isRateLimitError(e)) {
          console.log("Quota exceeded on primary model. Attempting fallback on gemini-3.1-flash-lite...");
          try {
            response = await getExtractedData("gemini-3.1-flash-lite");
            console.log("Fallback model gemini-3.1-flash-lite extraction successful!");
          } catch (fallbackErr: any) {
            console.error("Fallback model gemini-3.1-flash-lite also failed:", fallbackErr);
            throw fallbackErr;
          }
        } else {
          throw e;
        }
      }

      if (!response.text) {
        throw new Error("Empty response received from Gemini API");
      }

      const extractedData = JSON.parse(response.text);
      res.json(extractedData);
    } catch (e: any) {
      console.error("Gemini extraction error on server:", e);
      const isQuota = (e.status === 429) || 
        (e.message || "").toLowerCase().includes("resource_exhausted") || 
        (e.message || "").toLowerCase().includes("quota exceeded") || 
        (e.message || "").toLowerCase().includes("429") ||
        (e.message || "").toLowerCase().includes("rate_limits") ||
        (e.message || "").toLowerCase().includes("limit: 20");

      if (isQuota) {
        return res.status(429).json({
          error: "QUOTA_EXCEEDED",
          isQuotaExceeded: true,
          message: "You have exceeded your Gemini free-tier daily API quota limit. To get unlimited uploads and prevent throttling, please link or toggle a Paid Billing Plan under the Settings panel or wait for the quota to reset."
        });
      }

      res.status(500).json({ error: e.message || "Failed to process document via Gemini." });
    }
  });

  let vite: any;
  if (!isProd) {
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
  }

  // SPA Fallback: Serve index.html for any request that hasn't been handled
  app.get('*', async (req, res, next) => {
    const url = req.originalUrl;
    
    // Ignore API routes
    if (url.startsWith('/api/')) {
      return next();
    }

    try {
      if (isProd) {
        const distPath = path.join(process.cwd(), 'dist');
        const indexPath = path.join(distPath, 'index.html');
        return res.sendFile(indexPath);
      } else {
        // In dev mode, we need to serve index.html via Vite to ensure HMR and scripts work
        const templatePath = path.resolve(process.cwd(), 'index.html');
        let template = await fs.readFile(templatePath, 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        return res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      }
    } catch (e: any) {
      console.error("Fallback error:", e);
      if (!isProd && vite) vite.ssrFixStacktrace(e);
      next(e);
    }
  });

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
