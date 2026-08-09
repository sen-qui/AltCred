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

        // --- THE FIX: Normalize data for the new engine ---
        const normalizedTransactions = rawTransactions.map(tx => ({
            date: tx.timestamp || tx.date, // Map timestamp to date
            description: tx.vpa || tx.description || 'Unknown',
            category: tx.category || 'Other',
            // Assign positive for credit, negative for debit
            amount: tx.direction === 'credit' ? parseFloat(tx.amount) : -Math.abs(parseFloat(tx.amount)),
            balance: tx.balance ? parseFloat(tx.balance) : undefined
        }));

        // 2. SAVE the normalized transactions globally so the Dashboard can read them later!
        currentSessionTransactions = normalizedTransactions;

        // 3. Run the deterministic scoring engine on the NORMALIZED data
        const scoringResult = computeCreditScore(normalizedTransactions);

        const responsePayload = {
            accountMasked: source === "phonepe" ? "PHONEPE STATEMENT ****PDF" : "GPAY STATEMENT ****PDF",
            score: scoringResult.score,
            band: scoringResult.band, 
            loanSubScores: scoringResult.loanSubScores,
            breakdown: [
                {
                    label: "Payment Reliability",
                    detail: "Utility & recurring commitments regularity",
                    value: scoringResult.metrics.paymentReliability
                },
                {
                    label: "Income Stability",
                    detail: "Cash inflow consistency over time",
                    value: scoringResult.metrics.incomeStability
                },
                {
                    label: "Spending Stability",
                    detail: "Normalized recurring outflow ratio",
                    value: scoringResult.metrics.spendingStability
                },
                {
                    label: "Transaction Consistency",
                    detail: "Other recurring regularity and cadence",
                    value: scoringResult.metrics.transactionConsistency
                },
                {
                    label: "Investment Regularity",
                    detail: "SIP and savings consistency",
                    value: scoringResult.metrics.investmentRegularity
                }
            ],
            // Use normalized data for the frontend table as well
            transactions: normalizedTransactions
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
        const rawTransactions = currentSessionTransactions;
        
        if (!rawTransactions || rawTransactions.length === 0) {
            return res.json({ score: 300, previousScore: 300, band: "Insufficient Data" });
        }

        // 1. Calculate Current Health (All Data)
        const scoringResult = computeCreditScore(rawTransactions);

        // 2. Find the most recent month in the dataset
        let maxTime = 0;
        rawTransactions.forEach(tx => {
            const time = new Date(tx.date).getTime();
            if (time > maxTime) maxTime = time;
        });
        
        const latestDate = new Date(maxTime);
        const latestMonth = latestDate.getMonth();
        const latestYear = latestDate.getFullYear();

        // 3. Filter out the latest month to simulate the "Previous" state
        const previousTransactions = rawTransactions.filter(tx => {
            const txDate = new Date(tx.date);
            return !(txDate.getFullYear() === latestYear && txDate.getMonth() === latestMonth);
        });

        // 4. Calculate Previous Health (Historical Data Only)
        const previousScoringResult = computeCreditScore(previousTransactions);

        res.json({
            score: scoringResult.score,
            previousScore: previousScoringResult.score, // <--- Passing the real historical score!
            band: scoringResult.band,
            metrics: {
                paymentReliability: scoringResult.metrics.paymentReliability,
                incomeStability: scoringResult.metrics.incomeStability,
                spendingStability: scoringResult.metrics.spendingStability,
                transactionConsistency: scoringResult.metrics.transactionConsistency,
                investmentRegularity: scoringResult.metrics.investmentRegularity
            },
            loanSubScores: scoringResult.loanSubScores
        }); 
    } catch (err) {
        console.error("Dashboard data error:", err);
        res.status(500).json({ error: err.message });
    }
});

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`AltCred Backend running on http://localhost:3000`);
});