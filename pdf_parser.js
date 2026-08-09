const fs = require("fs");
const pdfParse = require("pdf-parse");

function normalizeText(text) {
    return text
        .replace(/\r/g, "")
        .replace(//g, ":")
        .replace(//g, ")")
        .replace(/\u00a0/g, " ");
}

function detectRecurring(transactions) {
    const debitTransactions = transactions.filter(tx => tx.direction === "debit");
    const groups = {};

    for (const tx of debitTransactions) {
        const merchant = tx.vpa.toLowerCase().trim();
        if (!merchant || merchant === "top-up wallet") continue;
        if (!groups[merchant]) groups[merchant] = [];
        groups[merchant].push(tx);
    }

    for (const merchant in groups) {
        const txs = groups[merchant];
        if (txs.length < 3) continue;

        txs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        const amounts = txs.map(tx => tx.amount);
        const average = amounts.reduce((a, b) => a + b, 0) / amounts.length;
        if (!average) continue;

        const similarAmounts = amounts.every(
            amount => Math.abs(amount - average) / average <= 0.15
        );
        if (!similarAmounts) continue;

        const intervals = [];
        for (let i = 1; i < txs.length; i++) {
            const days =
                (new Date(txs[i].timestamp) - new Date(txs[i - 1].timestamp)) /
                (1000 * 60 * 60 * 24);
            intervals.push(days);
        }

        const averageInterval =
            intervals.reduce((a, b) => a + b, 0) / intervals.length;
        if (!averageInterval) continue;

        const regularIntervals = intervals.every(
            interval => Math.abs(interval - averageInterval) / averageInterval <= 0.30
        );

        if (regularIntervals) {
            for (const tx of txs) {
                tx.recurring = true;
                tx.category = merchant.includes("spotify")
                    ? "Entertainment"
                    : "Utility";
            }
        }
    }

    return transactions;
}

function parseDate(dateStr, timeStr) {
    const normalized = dateStr.replace(/\s+/g, " ").trim();
    const dateObj = new Date(`${normalized} ${timeStr}`);
    return isNaN(dateObj.getTime()) ? null : dateObj;
}

function cleanMerchant(value) {
    return value
        .replace(/\s+/g, " ")
        .replace(/^\s*[|:-]+\s*/, "")
        .replace(/\s*(?:UTR\s*No\.?|Paid by|Credited to|Paid by Wallet|Credited to Wallet).*$/i, "")
        .trim();
}

function parsePhonePeTransactions(text) {
    const transactions = [];

    // PhonePe extraction is easiest to parse transaction-by-transaction:
    // every transaction has a unique "Transaction ID" anchor.
    const idRegex = /Transaction\s*ID\s+([A-Za-z0-9]+)/gi;
    let match;

    while ((match = idRegex.exec(text)) !== null) {
        const transactionId = match[1];
        const blockStart = Math.max(0, match.index - 700);
        const block = text.slice(blockStart, match.index);

        // Find the nearest PhonePe date + time immediately preceding this ID.
        const dateTimeRegex = /((?:[A-Za-z]{3}\s+\d{1,2}|\d{1,2}\s+[A-Za-z]{3}),\s*\d{4})\s+(\d{1,2}:\d{2}\s*(?:am|pm))/gi;
        let dateTimeMatch;
        let lastDateTime = null;
        while ((dateTimeMatch = dateTimeRegex.exec(block)) !== null) {
            lastDateTime = dateTimeMatch;
        }
        if (!lastDateTime) continue;

        const dateStr = lastDateTime[1];
        const timeStr = lastDateTime[2];
        const dateObj = parseDate(dateStr, timeStr);
        if (!dateObj) continue;

        // Only inspect the transaction content after the date/time. This avoids
        // accidentally picking the previous transaction when pages are concatenated.
        const transactionText = block.slice(lastDateTime.index + lastDateTime[0].length)
            .replace(/Page\s+\d+\s+of\s+\d+/gi, "")
            .trim();

        const amountMatch = transactionText.match(/(?:DEBIT|CREDIT)\s*₹\s*([\d,]+(?:\.\d+)?)/i);
        if (!amountMatch) continue;

        const amount = Number(amountMatch[1].replace(/,/g, ""));
        if (!Number.isFinite(amount) || amount <= 0) continue;

        const directionMatch = transactionText.match(/\b(DEBIT|CREDIT)\b/i);
        if (!directionMatch) continue;
        const direction = directionMatch[1].toLowerCase();

        let vpa = "Unknown Merchant";

        // pdf-parse commonly extracts PhonePe rows in this order:
        // DEBIT₹50Paid to Merchant
        // CREDIT₹100Received from Person
        // Payment to Merchant DEBIT₹100 (some variants)
        // Therefore the descriptor can occur either before or after the amount.
        let descriptorMatch = transactionText.match(
            /(?:Paid\s*to|Received\s*from|Payment\s*to)\s+(.+?)(?=\s+(?:DEBIT|CREDIT)\s*₹|$)/i
        );

        if (descriptorMatch) {
            vpa = cleanMerchant(descriptorMatch[1]);
        } else {
            const afterAmountText = transactionText
                .slice(amountMatch.index + amountMatch[0].length)
                .replace(/^[\s:|]+/, "");

            const afterAmountMatch = afterAmountText.match(
                /(?:Paid\s*to|Received\s*from|Payment\s*to)\s+(.+?)(?=\s*(?:UTR\s*No\.?|Paid\s*by|Credited\s*to|$))/i
            );

            if (afterAmountMatch) {
                vpa = cleanMerchant(afterAmountMatch[1]);
            } else {
                // Rare extraction variant:
                // Paid to DEBIT ₹135\nINNOVATIVE RETAIL CONCEPTS PRIVATE LIMITED
                const fallbackMerchant = cleanMerchant(afterAmountText.split(/\n/)[0]);
                if (fallbackMerchant) vpa = fallbackMerchant;
            }
        }

        // Cashback has no "Paid to/Received from" prefix.
        if (vpa === "Unknown Merchant") {
            const cashback = transactionText.match(/(Cashback\s+from\s+PhonePe)\s+CREDIT\s*₹/i);
            if (cashback) vpa = cashback[1];
        }

        // Wallet top-ups are a distinct PhonePe transaction type.
        if (/Top[- ]?up\s+Wallet/i.test(transactionText)) {
            vpa = "Top-up Wallet";
        }

        const category = direction === "credit" ? "Income" : "Unmatched";

        if (!transactions.some(tx => tx.transactionId === transactionId)) {
            transactions.push({
                transactionId,
                vpa: vpa || "Unknown Merchant",
                amount,
                timestamp: dateObj.toISOString().split("T")[0],
                direction,
                recurring: false,
                category
            });
        }
    }

    return transactions;
}

async function parsePhonePePDF(pdfFilePath) {
    const pdfBuffer = fs.readFileSync(pdfFilePath);
    const pdfData = await pdfParse(pdfBuffer);
    const text = normalizeText(pdfData.text);
    return parsePhonePeTransactions(text);
}

async function parseGPayPDF(pdfFilePath) {
    const pdfBuffer = fs.readFileSync(pdfFilePath);
    const pdfData = await pdfParse(pdfBuffer);

    const text = normalizeText(pdfData.text);
    const transactions = [];
    const lines = text.split("\n").map(line => line.trim()).filter(Boolean);

    for (let i = 0; i < lines.length; i++) {
        const idMatch = lines[i].match(/UPI\s*Transaction\s*ID:\s*(\d+)/i);
        if (!idMatch) continue;

        const transactionId = idMatch[1];
        let dateStr = null;
        let timeStr = null;
        let vpa = null;
        let direction = "debit";
        let amountVal = null;

        for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
            const line = lines[j];

            if (!dateStr) {
                const dMatch = line.match(/^(\d{1,2})\s*([A-Za-z]{3}),\s*(\d{4})$/i);
                if (dMatch) dateStr = `${dMatch[1]} ${dMatch[2]} ${dMatch[3]}`;
            }

            if (!timeStr) {
                const tMatch = line.match(/^(\d{1,2}:\d{2})\s*(AM|PM)$/i);
                if (tMatch) timeStr = `${tMatch[1]} ${tMatch[2]}`;
            }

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

        for (let j = i + 1; j <= Math.min(lines.length - 1, i + 5); j++) {
            const line = lines[j];
            if (amountVal === null) {
                const amtMatch = line.match(/^[₹Rs.]+\s*([\d,]+(?:\.\d+)?)$/i);
                if (amtMatch) {
                    const parsed = Number(amtMatch[1].replace(/,/g, ""));
                    if (!isNaN(parsed) && parsed > 0) amountVal = parsed;
                }
            }
        }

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

        if (dateStr && timeStr && amountVal !== null) {
            const dateObj = new Date(`${dateStr} ${timeStr}`);
            if (!isNaN(dateObj.getTime())) {
                if (!transactions.some(tx => tx.transactionId === transactionId)) {
                    transactions.push({
                        transactionId,
                        vpa: vpa.trim(),
                        amount: amountVal,
                        timestamp: dateObj.toISOString().split("T")[0],
                        direction,
                        recurring: false,
                        category: direction === "credit" ? "Income" : "Unmatched"
                    });
                }
            }
        }
    }

    return transactions;
}

function detectStatementType(text) {
    if (/Transaction\s+Statement\s+for/i.test(text) && /PhonePe/i.test(text)) {
        return "phonepe";
    }
    if (/UPI\s*Transaction\s*ID/i.test(text)) {
        return "gpay";
    }
    if (/Top[- ]?up\s+Wallet/i.test(text) && /Transaction\s*ID/i.test(text)) {
        return "phonepe";
    }
    return "unknown";
}

async function parseStatementPDF(pdfFilePath) {
    const pdfBuffer = fs.readFileSync(pdfFilePath);
    const pdfData = await pdfParse(pdfBuffer);
    const text = normalizeText(pdfData.text);
    const type = detectStatementType(text);

    if (type === "phonepe") {
        const transactions = detectRecurring(parsePhonePeTransactions(text));
        return { source: "phonepe", transactions };
    }

    if (type === "gpay") {
        const transactions = detectRecurring(await parseGPayPDF(pdfFilePath));
        return { source: "gpay", transactions };
    }

    throw new Error("Unsupported PDF statement format. Supported formats: Google Pay and PhonePe.");
}

module.exports = {
    parseGPayPDF,
    parsePhonePePDF,
    parseStatementPDF,
    detectStatementType
};
