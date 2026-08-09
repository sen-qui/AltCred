const express = require('express');
const cors = require('cors');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const upload = multer({ dest: 'uploads/' }); 
const { parseStatementPDF } = require('./pdf_parser');
const { computeCreditScore } = require('./credit-scoring-engine.js');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Dynamic state to hold transactions after a PDF is uploaded
let currentSessionTransactions = [];

// AI Insights Endpoint
app.post('/api/insights', (req, res) => {
    const profileData = req.body;
    console.log("Requesting AI advice from local Qwen 2.5...");

    const command = `python ai_advisor.py '${JSON.stringify(profileData)}'`;
    
    exec(command, (error, stdout, stderr) => {
        if (error) {
            console.error("Python execution error:", error);
            return res.status(500).json({ error: "Failed to generate AI insights" });
        }
        try {
            const jsonResponse = JSON.parse(stdout);
            res.json(jsonResponse);
        } catch (parseErr) {
            console.error("JSON parse error from python output:", stdout);
            res.status(500).json({ error: "Invalid JSON response from AI engine" });
        }
    });
});

// PDF Statement Upload & Scoring Endpoint
app.post('/api/upload-statement', upload.single('statement'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: "No PDF file uploaded" });
        }

        const pdfPath = req.file.path;
        console.log(`Processing uploaded statement: ${pdfPath}`);

        // 1. Parse PDF using the native pdf_parser module
        const { source, transactions: rawTransactions } = await parseStatementPDF(pdfPath);

        // Clean up the temporary uploaded file
        if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);

        if (!rawTransactions || rawTransactions.length === 0) {
            return res.status(400).json({ error: "No valid transactions could be extracted from this PDF format." });
        }

        // 2. SAVE the parsed transactions globally so the Dashboard can read them later!
        currentSessionTransactions = rawTransactions;

        // 3. Run the deterministic scoring engine
        const scoringResult = computeCreditScore(rawTransactions);

        const responsePayload = {
            accountMasked: source === "phonepe" ? "PHONEPE STATEMENT ****PDF" : "GPAY STATEMENT ****PDF",
            score: scoringResult.score,
            band: scoringResult.score >= 750 ? "Excellent" : scoringResult.score >= 650 ? "Good" : "Fair",
            loanSubScores: scoringResult.loanSubScores,
            breakdown: [
                {
                    label: "Payment Reliability",
                    detail: "Utility & recurring commitments regularity",
                    value: Math.round(scoringResult.features.utilityPaymentRegularity.value * 100)
                },
                {
                    label: "Income Stability",
                    detail: "Cash inflow consistency over time",
                    value: Math.round(scoringResult.features.cashInflowStability.value * 100)
                },
                {
                    label: "Spending Stability",
                    detail: "Normalized recurring outflow ratio",
                    value: Math.round(scoringResult.features.recurringOutflowRatio.normalizedValue * 100)
                },
                {
                    label: "Transaction Consistency",
                    detail: "Other recurring regularity and cadence",
                    value: Math.round(scoringResult.features.otherRecurringRegularity.value * 100)
                },
                {
                    label: "Investment Regularity",
                    detail: "SIP and savings consistency",
                    value: Math.round(scoringResult.features.investmentPaymentRegularity.value * 100)
                }
            ],
            transactions: rawTransactions.map(tx => ({
                date: tx.timestamp,
                description: `${tx.vpa} (${tx.category || 'General'})`,
                category: tx.category || 'Other',
                amount: tx.direction === 'credit' ? tx.amount : -tx.amount
            }))
        };

        res.json(responsePayload);
    } catch (err) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        console.error("Statement Upload Error:", err);
        res.status(500).json({ error: err.message || "Failed to process statement upload" });
    }
});

// Dashboard Route
app.get('/api/dashboard', (req, res) => {
    try {
        // Now it pulls dynamically from whatever PDF was just uploaded!
        const rawTransactions = currentSessionTransactions;
        
        const scoringResult = computeCreditScore(rawTransactions);

        res.json({
            score: scoringResult.score,
            band: scoringResult.score >= 750 ? "Excellent" : scoringResult.score >= 650 ? "Good" : "Fair",
            loanSubScores: scoringResult.loanSubScores,
            metrics: {
                paymentReliability: Math.round(scoringResult.features.utilityPaymentRegularity.value * 100),
                incomeStability: Math.round(scoringResult.features.cashInflowStability.value * 100),
                spendingStability: Math.round(scoringResult.features.recurringOutflowRatio.normalizedValue * 100),
                transactionConsistency: Math.round(scoringResult.features.otherRecurringRegularity.value * 100),
                investmentRegularity: Math.round(scoringResult.features.investmentPaymentRegularity.value * 100)
            }
        });
    } catch (err) {
        console.error("Dashboard data error:", err);
        res.status(500).json({ error: err.message });
    }
});

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`🚀 AltCred Backend running on http://localhost:3000`);
});