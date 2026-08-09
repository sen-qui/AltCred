/**
 * credit-scoring-engine.js
 * Advanced Statistical Scoring Engine integrating One-Time & Recurring Payments
 */

// --- Statistical Math Helpers ---
function getMean(arr) {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function getStandardDeviation(arr, mean) {
  if (arr.length < 2) return 0; // Need at least 2 data points for variance
  const variance = arr.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

function calculateCV(arr) {
  const mean = getMean(arr);
  if (mean === 0) return 1; // High variance fallback if no mean exists
  const stdDev = getStandardDeviation(arr, mean);
  return stdDev / mean;
}

// --- Data Preprocessing & Categorization Dictionary ---
// Simple keyword matching for essential categories. Everything else defaults to discretionary.
const ESSENTIAL_KEYWORDS = [
  'grocery', 'utilities', 'medical', 'auto', 'pharmacy', 
  'rent', 'insurance', 'education', 'electric', 'water', 'gas', 'supermarket'
];

function isEssential(description, category) {
  const text = `${description} ${category}`.toLowerCase();
  return ESSENTIAL_KEYWORDS.some(keyword => text.includes(keyword));
}

// --- Core Engine ---
function calculateAdvancedScore(transactions) {
  if (!transactions || transactions.length === 0) {
    return generateEmptyProfile();
  }

  // 1. Data Pipeline: Time-series Grouping & Bucketing
  const monthlyInflows = {};
  const monthlyOutflows = {};
  const weeklyDiscretionary = {};
  
  let minBalance = Infinity;
  let totalEssential = 0;
  let totalDiscretionary = 0;
  let negativeBalanceEvents = 0;

  transactions.forEach(tx => {
    // Standardize dates for bucketing
    const dateObj = new Date(tx.date);
    const month = tx.date.substring(0, 7); // "YYYY-MM"
    const week = `${dateObj.getFullYear()}-W${Math.ceil(dateObj.getDate() / 7)}`; // "YYYY-W#"
    
    const amount = parseFloat(tx.amount);
    
    // 2. Liquidity & Overdraft Tracking (Buffer)
    if (tx.balance !== undefined && tx.balance !== null) {
      const currentBalance = parseFloat(tx.balance);
      if (currentBalance < minBalance) minBalance = currentBalance;
      if (currentBalance < 0) negativeBalanceEvents++;
    }

    if (amount > 0) {
      monthlyInflows[month] = (monthlyInflows[month] || 0) + amount;
    } else {
      const absAmount = Math.abs(amount);
      monthlyOutflows[month] = (monthlyOutflows[month] || 0) + absAmount;
      
      // 3. Essential vs. Discretionary Splitting
      if (isEssential(tx.description, tx.category)) {
        totalEssential += absAmount;
      } else {
        totalDiscretionary += absAmount;
        // Track weekly discretionary spend for spike detection
        weeklyDiscretionary[week] = (weeklyDiscretionary[week] || 0) + absAmount;
      }
    }
  });

  const inflowVals = Object.values(monthlyInflows);
  const outflowVals = Object.values(monthlyOutflows);
  const weeklyDiscVals = Object.values(weeklyDiscretionary);
  const avgMonthlyIncome = getMean(inflowVals);

  // --- Behavioral Metric Calculations (0-100 Scale) ---

  // 1. Income Stability: Low CV = High Stability
  const incomeCV = calculateCV(inflowVals);
  const incomeStability = Math.max(10, Math.round(100 * (1 - Math.min(incomeCV, 1))));

  // 2. Spending Stability (Spike Detection): High variance in weekly discretionary spending hurts this.
  const spendingCV = calculateCV(weeklyDiscVals);
  const spendingStability = Math.max(10, Math.round(100 * (1 - Math.min(spendingCV, 1))));

  // 3. Balance Stability (Cash Flow Buffer)
  let balanceStability = 50; // Baseline
  if (minBalance !== Infinity && avgMonthlyIncome > 0) {
    // Score based on buffer size relative to income
    const bufferRatio = minBalance / avgMonthlyIncome; 
    balanceStability = Math.min(99, Math.max(10, Math.round(50 + (bufferRatio * 100))));
  } else if (minBalance < 0) {
    balanceStability = 10; // Hard penalty for going negative
  } else {
    // Fallback if the parser doesn't provide running balances: use retained ratio
    const totalIn = inflowVals.reduce((a, b) => a + b, 0);
    const totalOut = outflowVals.reduce((a, b) => a + b, 0);
    const retainedRatio = totalIn > 0 ? (totalIn - totalOut) / totalIn : 0;
    balanceStability = Math.min(99, Math.max(10, Math.round(50 + (retainedRatio * 100))));
  }

  // 4. Payment Reliability: Penalized by overdrafts and high discretionary ratios.
  const totalSpend = totalEssential + totalDiscretionary;
  const discRatio = totalSpend > 0 ? totalDiscretionary / totalSpend : 0;
  const baseReliability = 100 - (discRatio * 35); // Max 35 point penalty for pure discretionary spending
  const overdraftPenalty = negativeBalanceEvents * 20; // Heavy penalty for bouncing a check/hitting zero
  const paymentReliability = Math.max(10, Math.round(baseReliability - overdraftPenalty));

  // 5. Transaction Consistency: Smoothness of total monthly outflows.
  const outflowCV = calculateCV(outflowVals);
  const transactionConsistency = Math.max(10, Math.round(100 * (1 - Math.min(outflowCV, 1))));

  const metrics = {
    paymentReliability,
    incomeStability,
    spendingStability,
    transactionConsistency,
    investmentRegularity: balanceStability // Mapping to your existing UI label
  };

  // --- Final Score Generation ---
  
  // Weighting matrix
  const weightedMetricSum = (
    (metrics.paymentReliability * 0.35) +
    (metrics.incomeStability * 0.25) +
    (metrics.spendingStability * 0.15) +
    (metrics.transactionConsistency * 0.15) +
    (metrics.investmentRegularity * 0.10)
  );

  // Map 0-100 to 0-600, add 300 floor
  const baseScore = Math.round(300 + (weightedMetricSum * 6));

  const loanSubScores = {
    autoLoan: Math.round(300 + ((metrics.paymentReliability * 0.50) + (metrics.incomeStability * 0.30) + (metrics.transactionConsistency * 0.20)) * 6),
    educationLoan: Math.round(300 + ((metrics.incomeStability * 0.45) + (metrics.spendingStability * 0.35) + (metrics.paymentReliability * 0.20)) * 6),
    personalLoan: Math.round(300 + ((metrics.paymentReliability * 0.30) + (metrics.spendingStability * 0.40) + (metrics.investmentRegularity * 0.30)) * 6)
  };

  return {
    score: Math.min(900, Math.max(300, baseScore)),
    band: getBand(baseScore),
    metrics: metrics,
    loanSubScores: {
      autoLoan: Math.min(900, Math.max(300, loanSubScores.autoLoan)),
      educationLoan: Math.min(900, Math.max(300, loanSubScores.educationLoan)),
      personalLoan: Math.min(900, Math.max(300, loanSubScores.personalLoan))
    }
  };
}

function getBand(score) {
  if (score >= 800) return "Excellent";
  if (score >= 700) return "Good";
  if (score >= 600) return "Fair";
  return "Poor";
}

function generateEmptyProfile() {
  return {
    score: 300,
    band: "Insufficient Data",
    metrics: { paymentReliability: 0, incomeStability: 0, spendingStability: 0, transactionConsistency: 0, investmentRegularity: 0 },
    loanSubScores: { autoLoan: 0, educationLoan: 0, personalLoan: 0 }
  };
}

module.exports = { computeCreditScore: calculateAdvancedScore };