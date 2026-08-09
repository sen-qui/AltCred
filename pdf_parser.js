const fs = require("fs");
const pdfParse = require("pdf-parse");

function detectRecurring(transactions) {
    const debitTransactions = transactions.filter(tx => tx.direction === "debit");
    const groups = {};

    for (const tx of debitTransactions) {
        const merchant = tx.vpa.toLowerCase().trim();
        if (!groups[merchant]) groups[merchant] = [];
        groups[merchant].push(tx);
    }

    for (const merchant in groups) {
        const txs = groups[merchant];
        if (txs.length < 3) continue;

        txs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        const amounts = txs.map(tx => tx.amount);
        const average = amounts.reduce((a, b) => a + b, 0) / amounts.length;
        const similarAmounts = amounts.every(amount => Math.abs(amount - average) / average <= 0.15);

        if (!similarAmounts) continue;

        const intervals = [];
        for (let i = 1; i < txs.length; i++) {
            const days = (new Date(txs[i].timestamp) - new Date(txs[i - 1].timestamp)) / (1000 * 60 * 60 * 24);
            intervals.push(days);
        }

        const averageInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
        const regularIntervals = intervals.every(interval => Math.abs(interval - averageInterval) / averageInterval <= 0.30);

        if (regularIntervals) {
            for (const tx of txs) {
                tx.recurring = true;
                tx.category = merchant.includes("spotify") ? "Entertainment" : "Utility";
            }
        }
    }

    return transactions;
}

async function parseGPayPDF(pdfFilePath) {
    try {
        const pdfBuffer = fs.readFileSync(pdfFilePath);
        const pdfData = await pdfParse(pdfBuffer);

        let text = pdfData.text
            .replace(/\r/g, "")
            .replace(//g, ":");

        const transactions = [];
        const lines = text.split("\n").map(line => line.trim()).filter(line => line.length > 0);

        for (let i = 0; i < lines.length; i++) {
            // Anchor to the UPI Transaction ID line
            const idMatch = lines[i].match(/UPI\s*Transaction\s*ID:\s*(\d+)/i);
            if (!idMatch) continue;

            const transactionId = idMatch[1];
            
            let dateStr = null;
            let timeStr = null;
            let vpa = null;
            let direction = "debit";
            let amountVal = null;

            // 1. SCAN BACKWARDS (up to 5 lines) for Date, Time, and Action
            for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
                const line = lines[j];
                
                // Match Date ("01May,2026")
                if (!dateStr) {
                    const dMatch = line.match(/^(\d{1,2})\s*([A-Za-z]{3}),\s*(\d{4})$/i);
                    if (dMatch) dateStr = `${dMatch[1]} ${dMatch[2]} ${dMatch[3]}`;
                }
                
                // Match Time ("07:57PM")
                if (!timeStr) {
                    const tMatch = line.match(/^(\d{1,2}:\d{2})\s*(AM|PM)$/i);
                    if (tMatch) timeStr = `${tMatch[1]} ${tMatch[2]}`;
                }
                
                // Match Action / VPA ("PaidtoHerenPandit" or "Receivedfromaniruddhasen")
                if (!vpa) {
                    const debitMatch = line.match(/^(?:Paid\s*to|Sent\s*to|Transfer\s*to)\s*(.+)$/i);
                    const creditMatch = line.match(/^(?:Received\s*from)\s*(.+)$/i);
                    
                    if (debitMatch) {
                        direction = "debit";
                        vpa = debitMatch[1];
                    } else if (creditMatch) {
                        direction = "credit";
                        vpa = creditMatch[1];
                    }
                }
            }

            // 2. SCAN FORWARDS (up to 5 lines) for Amount
            for (let j = i + 1; j <= Math.min(lines.length - 1, i + 5); j++) {
                const line = lines[j];
                
                // Strict amount match starting with ₹ or Rs ("₹15" or "₹10,000")
                if (amountVal === null) {
                    const amtMatch = line.match(/^[₹Rs\.]+\s*([\d,]+(?:\.\d+)?)$/i);
                    if (amtMatch) {
                        const parsed = Number(amtMatch[1].replace(/,/g, ""));
                        if (!isNaN(parsed) && parsed > 0) {
                            amountVal = parsed;
                        }
                    }
                }
            }

            // Fallback for VPA if the "Paid to" prefix was missing
            if (!vpa) {
                vpa = "Unknown Merchant";
                for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
                    const line = lines[j];
                    if (!line.match(/\d{1,2}:\d{2}/) && !line.match(/\d{1,2}\s+[A-Za-z]{3}/)) {
                        vpa = line;
                        break;
                    }
                }
            }

            // Construct valid transaction object
            if (dateStr && timeStr && amountVal !== null) {
                const dateObj = new Date(`${dateStr} ${timeStr}`);
                if (!isNaN(dateObj.getTime())) {
                    if (!transactions.some(tx => tx.transactionId === transactionId)) {
                        transactions.push({
                            transactionId,
                            vpa: vpa.trim(),
                            amount: amountVal,
                            timestamp: dateObj.toISOString().split("T")[0],
                            direction: direction,
                            recurring: false,
                            category: direction === 'credit' ? 'Income' : 'Unmatched'
                        });
                    }
                }
            }
        }

        return detectRecurring(transactions);

    } catch (error) {
        console.error("PDF Parsing Error:", error);
        throw error;
    }
}

module.exports = { parseGPayPDF };