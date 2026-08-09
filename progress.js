const fs = require("fs");
const { PDFParse } = require("pdf-parse");

function detectRecurring(transactions) {
    // Only consider debit transactions
    const debitTransactions = transactions.filter(
        tx => tx.direction === "debit"
    );

    // Group transactions by merchant
    const groups = {};

    for (const tx of debitTransactions) {
        const merchant = tx.vpa
            .toLowerCase()
            .trim();

        if (!groups[merchant]) {
            groups[merchant] = [];
        }

        groups[merchant].push(tx);
    }

    // Check each merchant
    for (const merchant in groups) {
        const txs = groups[merchant];

        // Need at least 3 transactions
        if (txs.length < 3) {
            continue;
        }

        // Sort chronologically
        txs.sort(
            (a, b) =>
                new Date(a.timestamp) -
                new Date(b.timestamp)
        );

        // ==========================================
        // CHECK AMOUNT SIMILARITY
        // ==========================================

        const amounts = txs.map(tx => tx.amount);

        const average =
            amounts.reduce((a, b) => a + b, 0) /
            amounts.length;

        const similarAmounts = amounts.every(amount => {
            const difference =
                Math.abs(amount - average) / average;

            return difference <= 0.15;
        });

        if (!similarAmounts) {
            continue;
        }

        // ==========================================
        // CHECK TIME INTERVALS
        // ==========================================

        const intervals = [];

        for (let i = 1; i < txs.length; i++) {
            const previous =
                new Date(txs[i - 1].timestamp);

            const current =
                new Date(txs[i].timestamp);

            const days =
                (current - previous) /
                (1000 * 60 * 60 * 24);

            intervals.push(days);
        }

        const averageInterval =
            intervals.reduce((a, b) => a + b, 0) /
            intervals.length;

        const regularIntervals = intervals.every(interval => {
            const difference =
                Math.abs(interval - averageInterval) /
                averageInterval;

            return difference <= 0.30;
        });

        // ==========================================
        // MARK AS RECURRING
        // ==========================================

        if (regularIntervals) {
            for (const tx of txs) {
                tx.recurring = true;
                tx.category = merchant.includes("spotify") ? "Entertainment" : "Utility";
            }
        }
    }

    return transactions;
}

// ==========================================
// GPay PDF → JSON (Dynamic File Path)
// ==========================================

async function parseGPayPDF(pdfFilePath) {
    try {
        // Read uploaded PDF file dynamically
        const pdfBuffer = fs.readFileSync(pdfFilePath);

        // Parse PDF using pdf-parse text extractor
        const parser = new PDFParse({
            data: new Uint8Array(pdfBuffer)
        });

        const pdfData = await parser.getText();
        await parser.destroy();

        // Clean extracted text
        let text = pdfData.text
            .replace(/\r/g, "")
            .replace(//g, ":");

        const transactions = [];

        // Split PDF into lines
        const lines = text
            .split("\n")
            .map(line => line.trim())
            .filter(line => line.length > 0);

        // ==========================================
        // EXTRACT TRANSACTIONS
        // ==========================================

        for (let i = 0; i < lines.length; i++) {
            // Find date
            const dateMatch =
                lines[i].match(
                    /^(\d{1,2} \w{3}, \d{4})$/
                );

            if (!dateMatch) {
                continue;
            }

            const date = dateMatch[1];

            // Find time
            if (i + 1 >= lines.length) {
                continue;
            }

            const timeMatch =
                lines[i + 1].match(
                    /^(\d{1,2}:\d{2})\s*(AM|PM)$/i
                );

            if (!timeMatch) {
                continue;
            }

            const time = timeMatch[1];
            const ampm = timeMatch[2];

            // Find Paid to / Received from
            if (i + 2 >= lines.length) {
                continue;
            }

            const detailMatch =
                lines[i + 2].match(
                    /^(Paid to|Received from)\s+(.+)$/i
                );

            if (!detailMatch) {
                continue;
            }

            const action = detailMatch[1];
            const description = detailMatch[2];

            // ==========================================
            // FIND TRANSACTION ID
            // ==========================================

            let transactionId = null;

            for (
                let j = i + 3;
                j < Math.min(i + 8, lines.length);
                j++
            ) {
                const idMatch =
                    lines[j].match(
                        /^UPI Transaction ID:\s*(\d+)$/i
                    );

                if (idMatch) {
                    transactionId = idMatch[1];
                    break;
                }
            }

            if (!transactionId) {
                continue;
            }

            // ==========================================
            // FIND AMOUNT
            // ==========================================

            let amount = null;

            for (
                let j = i + 3;
                j < Math.min(i + 10, lines.length);
                j++
            ) {
                const amountMatch =
                    lines[j].match(
                        /^₹\s*([\d,]+(?:\.\d+)?)$/
                    );

                if (amountMatch) {
                    amount =
                        Number(
                            amountMatch[1]
                                .replace(/,/g, "")
                        );
                    break;
                }
            }

            if (amount === null) {
                continue;
            }

            // ==========================================
            // CONVERT DATE
            // ==========================================

            const dateObj =
                new Date(
                    `${date} ${time} ${ampm}`
                );

            if (isNaN(dateObj.getTime())) {
                continue;
            }

            const timestamp =
                dateObj
                    .toISOString()
                    .split("T")[0];

            // ==========================================
            // CREDIT / DEBIT
            // ==========================================

            const direction =
                action.toLowerCase() === "received from"
                    ? "credit"
                    : "debit";

            // ==========================================
            // CREATE TRANSACTION
            // ==========================================

            transactions.push({
                vpa: description.trim(),
                amount: amount,
                timestamp: timestamp,
                direction: direction,
                recurring: false,
                category: direction === 'credit' ? 'Income' : 'Unmatched'
            });

            i += 2;
        }

        // ==========================================
        // DETECT RECURRING PAYMENTS & RETURN
        // ==========================================
        return detectRecurring(transactions);

    } catch (error) {
        console.error("PDF Parsing Error:", error);
        throw error;
    }
}

module.exports = { parseGPayPDF };