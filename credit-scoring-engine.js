/**
 * ============================================================================
 * ALTERNATIVE CREDIT SCORING ENGINE
 * ============================================================================
 *
 * Deterministic, explainable, rule-based credit scoring from UPI/banking
 * transaction history. NO AI/LLM involvement in scoring — Qwen (or any LLM)
 * is expected to consume this module's OUTPUT to generate human-readable
 * explanations/advice, never to influence the score itself.
 *
 * -----------------------------------------------------------------------
 * MATHEMATICAL MODEL (see accompanying design doc for full derivation)
 * -----------------------------------------------------------------------
 *
 * Every recurring debit transaction belongs to exactly ONE of three
 * mutually-exclusive "regularity" buckets (no transaction is double-counted):
 *
 *   - Utility Payment Regularity      (UPR)  category === 'Utility'
 *   - Investment Payment Regularity   (IPR)  category === 'Investment'
 *   - Other Recurring Regularity      (ORR)  category === 'Entertainment' | 'Unmatched'
 *
 * Regularity math (per category, per VPA series):
 *   For a series of n occurrences (n >= MIN_OCCURRENCES_FOR_REGULARITY):
 *     interval_j     = timestamp_{j+1} - timestamp_j   (in days), j = 1..n-1
 *     mean, std      = mean/stdev of intervals
 *     CV             = std / mean                       (coefficient of variation)
 *     consistency    = 1 / (1 + CV)                      (bounded in (0, 1])
 *   Category feature = occurrence-weighted average of consistency across
 *                      all qualifying series in that category.
 *   NOTE: this measures INTERVAL REGULARITY, not "on-time" payment relative
 *   to a due date — we do not have due-date data, so we never claim timeliness.
 *
 * Recurring Outflow Ratio (ROR) — explicitly NOT an "income" ratio:
 *   rawRatio    = (sum of all recurring debit amounts) / (sum of all credit amounts)
 *   normalized  = clamp(1 - rawRatio / ROR_MAX_CAP, 0, 1)
 *   Higher rawRatio = more of total inflow already committed = worse, hence inverted.
 *   "Total credit inflow" is an explicit PROXY, not verified income (may include
 *   refunds/transfers/other credits) — never labeled as income anywhere.
 *
 * Cash Inflow Stability (CIS):
 *   Bucket all credit transactions by calendar month -> monthly totals I_m
 *   mean, std   = mean/stdev of monthly totals
 *   CV          = std / mean
 *   CIS         = 1 / (1 + CV)                            (bounded in (0, 1])
 *
 * Weighted raw score:
 *   ScoreRaw = 0.25*UPR + 0.25*CIS + 0.20*ROR_normalized + 0.15*IPR + 0.15*ORR
 *
 * Data Confidence Factor (DCF) — NOT part of the behavioral score, applied
 * afterward as shrinkage toward a neutral midpoint:
 *   historyComponent  = min(1, historyDays / TARGET_HISTORY_DAYS)
 *   coverageComponent = matchedDebitCount / totalDebitCount   (whitelist coverage)
 *   breadthComponent  = min(1, qualifyingRecurringSeries / TARGET_SERIES_FOR_BREADTH)
 *   DCF = mean(historyComponent, coverageComponent, breadthComponent)
 *
 * ScoreAdjusted = DCF * ScoreRaw + (1 - DCF) * 0.5
 * FinalScore    = round(300 + ScoreAdjusted * 600)   -> range [300, 900]
 *
 * -----------------------------------------------------------------------
 * KEY DESIGN GUARANTEES
 * -----------------------------------------------------------------------
 *  - Entertainment category NEVER directly lowers the score (it only feeds
 *    ORR alongside Unmatched recurring items, as a neutral "keeps commitments"
 *    signal, not a "spends too much for fun" penalty).
 *  - Unmatched VPAs NEVER directly penalize the behavioral score — they only
 *    reduce the coverage component of DCF, which shrinks toward NEUTRAL, not
 *    toward a bad score.
 *  - Insufficient data for any single feature -> that feature defaults to
 *    NEUTRAL_VALUE (0.5), never to 0 ("no data" != "bad behavior").
 *  - Fully deterministic: identical input array always produces identical
 *    output. No randomness, no external calls, no wall-clock dependence
 *    (dates come only from the transaction data itself).
 * ============================================================================
 */

'use strict';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// CONFIGURATION — every threshold/weight lives here, nothing is a magic
// number buried in logic below.
// ---------------------------------------------------------------------------
const DEFAULT_CONFIG = {
  MIN_OCCURRENCES_FOR_REGULARITY: 3,
  MIN_MONTHS_FOR_CASH_FLOW: 3,
  ROR_MAX_CAP: 0.7,
  TARGET_HISTORY_DAYS: 180,
  TARGET_RECURRING_SERIES_FOR_BREADTH: 3,
  NEUTRAL_VALUE: 0.5,
  SCORE_MIN: 300,
  SCORE_MAX: 900,
  WEIGHTS: {
    utilityPaymentRegularity: 0.25,
    cashInflowStability: 0.25,
    recurringOutflowRatio: 0.20,
    investmentPaymentRegularity: 0.15,
    otherRecurringRegularity: 0.15,
  },
  DCF_COMPONENT_WEIGHTS: {
    history: 1 / 3,
    coverage: 1 / 3,
    breadth: 1 / 3,
  },
};

const VALID_DEBIT_CATEGORIES = ['Entertainment', 'Utility', 'Investment', 'Unmatched'];

// ---------------------------------------------------------------------------
// SMALL UTILITIES
// ---------------------------------------------------------------------------

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function mean(arr) {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stdev(arr, arrMean) {
  const m = arrMean === undefined ? mean(arr) : arrMean;
  const variance = arr.reduce((a, b) => a + Math.pow(b - m, 2), 0) / arr.length;
  return Math.sqrt(variance);
}

function buildConfig(userConfig) {
  const config = {
    ...DEFAULT_CONFIG,
    ...userConfig,
    WEIGHTS: { ...DEFAULT_CONFIG.WEIGHTS, ...(userConfig && userConfig.WEIGHTS) },
    DCF_COMPONENT_WEIGHTS: {
      ...DEFAULT_CONFIG.DCF_COMPONENT_WEIGHTS,
      ...(userConfig && userConfig.DCF_COMPONENT_WEIGHTS),
    },
  };

  const weightSum = Object.values(config.WEIGHTS).reduce((a, b) => a + b, 0);
  if (Math.abs(weightSum - 1) > 1e-6) {
    throw new Error(
      `Feature weights must sum to exactly 1. Current sum: ${weightSum.toFixed(6)}`
    );
  }

  const dcfWeightSum = Object.values(config.DCF_COMPONENT_WEIGHTS).reduce((a, b) => a + b, 0);
  if (Math.abs(dcfWeightSum - 1) > 1e-6) {
    throw new Error(
      `DCF component weights must sum to exactly 1. Current sum: ${dcfWeightSum.toFixed(6)}`
    );
  }

  return config;
}

// ---------------------------------------------------------------------------
// STEP 1 — VALIDATE & NORMALIZE INPUT TRANSACTIONS
// ---------------------------------------------------------------------------

function normalizeTransactions(rawTransactions) {
  const valid = [];
  let invalidCount = 0;

  if (!Array.isArray(rawTransactions)) {
    return { valid, invalidCount: 0 };
  }

  for (const raw of rawTransactions) {
    if (!raw || typeof raw !== 'object') {
      invalidCount++;
      continue;
    }

    const amount = Number(raw.amount);
    const timestampMs = new Date(raw.timestamp).getTime();
    const direction = raw.direction;
    const vpa = raw.vpa;

    const amountValid = Number.isFinite(amount) && amount > 0;
    const timestampValid = Number.isFinite(timestampMs);
    const directionValid = direction === 'credit' || direction === 'debit';
    const vpaValid = typeof vpa === 'string' && vpa.trim().length > 0;

    if (!amountValid || !timestampValid || !directionValid || !vpaValid) {
      invalidCount++;
      continue;
    }

    const recurring = raw.recurring === true;

    let category = null;
    if (direction === 'debit') {
      category = VALID_DEBIT_CATEGORIES.includes(raw.category) ? raw.category : 'Unmatched';
    }

    valid.push({ vpa: vpa.trim(), amount, timestampMs, direction, recurring, category });
  }

  valid.sort((a, b) => a.timestampMs - b.timestampMs);

  return { valid, invalidCount };
}

// ---------------------------------------------------------------------------
// STEP 2 — FEATURE CALCULATIONS
// ---------------------------------------------------------------------------

function buildRecurringSeries(transactions, categoryFilterFn) {
  const groups = new Map();
  for (const tx of transactions) {
    if (tx.direction !== 'debit' || !tx.recurring) continue;
    if (!categoryFilterFn(tx)) continue;
    if (!groups.has(tx.vpa)) groups.set(tx.vpa, []);
    groups.get(tx.vpa).push(tx);
  }
  return groups;
}

function seriesConsistency(seriesTxs, minOccurrences) {
  if (seriesTxs.length < minOccurrences) return null;

  const timestamps = seriesTxs.map((t) => t.timestampMs);
  const intervalsDays = [];
  for (let i = 1; i < timestamps.length; i++) {
    intervalsDays.push((timestamps[i] - timestamps[i - 1]) / MS_PER_DAY);
  }

  const intervalMean = mean(intervalsDays);
  if (intervalMean <= 0) return null;

  const intervalStd = stdev(intervalsDays, intervalMean);
  const cv = intervalStd / intervalMean;
  const consistency = 1 / (1 + cv);

  return { consistency, occurrences: seriesTxs.length };
}

function computeCategoryRegularity(transactions, categoryFilterFn, config) {
  const groups = buildRecurringSeries(transactions, categoryFilterFn);

  let weightedSum = 0;
  let totalOccurrences = 0;
  let seriesUsed = 0;

  for (const seriesTxs of groups.values()) {
    const result = seriesConsistency(seriesTxs, config.MIN_OCCURRENCES_FOR_REGULARITY);
    if (!result) continue;
    weightedSum += result.consistency * result.occurrences;
    totalOccurrences += result.occurrences;
    seriesUsed++;
  }

  if (totalOccurrences === 0) {
    return {
      value: config.NEUTRAL_VALUE,
      sufficientData: false,
      seriesUsed: 0,
      occurrencesUsed: 0,
    };
  }

  return {
    value: weightedSum / totalOccurrences,
    sufficientData: true,
    seriesUsed,
    occurrencesUsed: totalOccurrences,
  };
}

function computeRecurringOutflowRatio(transactions, config) {
  let recurringOutflow = 0;
  let totalInflow = 0;

  for (const tx of transactions) {
    if (tx.direction === 'debit' && tx.recurring) recurringOutflow += tx.amount;
    if (tx.direction === 'credit') totalInflow += tx.amount;
  }

  if (totalInflow <= 0) {
    return {
      rawRatio: null,
      normalized: config.NEUTRAL_VALUE,
      sufficientData: false,
      recurringOutflow,
      totalInflow,
    };
  }

  const rawRatio = recurringOutflow / totalInflow;
  const normalized = clamp(1 - rawRatio / config.ROR_MAX_CAP, 0, 1);

  return { rawRatio, normalized, sufficientData: true, recurringOutflow, totalInflow };
}

function computeCashInflowStability(transactions, config) {
  const monthlyTotals = new Map();

  for (const tx of transactions) {
    if (tx.direction !== 'credit') continue;
    const d = new Date(tx.timestampMs);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    monthlyTotals.set(key, (monthlyTotals.get(key) || 0) + tx.amount);
  }

  const totals = Array.from(monthlyTotals.values());

  if (totals.length < config.MIN_MONTHS_FOR_CASH_FLOW) {
    return { value: config.NEUTRAL_VALUE, sufficientData: false, monthsObserved: totals.length };
  }

  const totalsMean = mean(totals);
  if (totalsMean <= 0) {
    return { value: config.NEUTRAL_VALUE, sufficientData: false, monthsObserved: totals.length };
  }

  const totalsStd = stdev(totals, totalsMean);
  const cv = totalsStd / totalsMean;
  const value = 1 / (1 + cv);

  return { value, sufficientData: true, monthsObserved: totals.length, meanMonthlyInflow: totalsMean };
}

// ---------------------------------------------------------------------------
// STEP 3 — DATA CONFIDENCE
// ---------------------------------------------------------------------------

function computeDataConfidence(transactions, regularityResults, config) {
  if (transactions.length === 0) {
    return {
      value: 0,
      historyDays: 0,
      historyComponent: 0,
      coverageComponent: 0,
      breadthComponent: 0,
      matchedDebitCount: 0,
      totalDebitCount: 0,
      seriesUsedTotal: 0,
    };
  }

  const timestamps = transactions.map((t) => t.timestampMs);
  const historyDays = (Math.max(...timestamps) - Math.min(...timestamps)) / MS_PER_DAY;
  const historyComponent = clamp(historyDays / config.TARGET_HISTORY_DAYS, 0, 1);

  const debitTx = transactions.filter((t) => t.direction === 'debit');
  const matchedDebitCount = debitTx.filter((t) => t.category !== 'Unmatched').length;
  const totalDebitCount = debitTx.length;
  const coverageComponent = totalDebitCount === 0 ? 0 : matchedDebitCount / totalDebitCount;

  const seriesUsedTotal =
    regularityResults.utility.seriesUsed +
    regularityResults.investment.seriesUsed +
    regularityResults.other.seriesUsed;
  const breadthComponent = clamp(seriesUsedTotal / config.TARGET_RECURRING_SERIES_FOR_BREADTH, 0, 1);

  const w = config.DCF_COMPONENT_WEIGHTS;
  const value =
    w.history * historyComponent + w.coverage * coverageComponent + w.breadth * breadthComponent;

  return {
    value,
    historyDays,
    historyComponent,
    coverageComponent,
    breadthComponent,
    matchedDebitCount,
    totalDebitCount,
    seriesUsedTotal,
  };
}

// ---------------------------------------------------------------------------
// MAIN ENTRY POINT
// ---------------------------------------------------------------------------

function computeCreditScore(rawTransactions, userConfig = {}) {
  const config = buildConfig(userConfig);

  const { valid: transactions, invalidCount } = normalizeTransactions(rawTransactions);

  const utility = computeCategoryRegularity(transactions, (tx) => tx.category === 'Utility', config);
  const investment = computeCategoryRegularity(
    transactions,
    (tx) => tx.category === 'Investment',
    config
  );
  const other = computeCategoryRegularity(
    transactions,
    (tx) => tx.category === 'Entertainment' || tx.category === 'Unmatched',
    config
  );
  const ror = computeRecurringOutflowRatio(transactions, config);
  const cis = computeCashInflowStability(transactions, config);

  const regularityResults = { utility, investment, other };
  const confidence = computeDataConfidence(transactions, regularityResults, config);

  const featureValues = {
    utilityPaymentRegularity: utility.value,
    cashInflowStability: cis.value,
    recurringOutflowRatio: ror.normalized,
    investmentPaymentRegularity: investment.value,
    otherRecurringRegularity: other.value,
  };

  const weights = config.WEIGHTS;
  const weightedContributions = {};
  let scoreRaw = 0;
  for (const key of Object.keys(weights)) {
    const contribution = weights[key] * featureValues[key];
    weightedContributions[key] = {
      value: Number(featureValues[key].toFixed(4)),
      weight: weights[key],
      contribution: Number(contribution.toFixed(4)),
    };
    scoreRaw += contribution;
  }

  const dcf = confidence.value;
  const scoreAdjusted = dcf * scoreRaw + (1 - dcf) * config.NEUTRAL_VALUE;
  const finalScoreRaw = config.SCORE_MIN + scoreAdjusted * (config.SCORE_MAX - config.SCORE_MIN);
  const finalScore = Math.round(clamp(finalScoreRaw, config.SCORE_MIN, config.SCORE_MAX));

  // Compute specialized loan sub-scores cleanly
  const income = featureValues.cashInflowStability;
  const reliability = featureValues.utilityPaymentRegularity;
  const spending = featureValues.recurringOutflowRatio;

  const autoLoanScore = Math.round(finalScore * 0.5 + (income * 300) + (spending * 100));
  const educationLoanScore = Math.round(finalScore * 0.4 + (reliability * 400) + (income * 100));
  const personalLoanScore = Math.round(finalScore * 0.6 + (reliability * 300));

  const featuresWithInsufficientData = [];
  if (!utility.sufficientData) featuresWithInsufficientData.push('utilityPaymentRegularity');
  if (!investment.sufficientData) featuresWithInsufficientData.push('investmentPaymentRegularity');
  if (!other.sufficientData) featuresWithInsufficientData.push('otherRecurringRegularity');
  if (!ror.sufficientData) featuresWithInsufficientData.push('recurringOutflowRatio');
  if (!cis.sufficientData) featuresWithInsufficientData.push('cashInflowStability');

  // DEBUG LOGS TO IDENTIFY WHY SCORE MIGHT BE DEFAULTING
  console.log("--- SCORING ENGINE DEBUG ---");
  console.log("Total Transactions Provided:", Array.isArray(rawTransactions) ? rawTransactions.length : 0);
  console.log("Valid Transactions Parsed:", transactions.length);
  console.log("Invalid/Skipped Transactions:", invalidCount);
  console.log("Qualifying Series Used:", confidence.seriesUsedTotal);
  console.log("Data Confidence Factor (DCF):", dcf);
  console.log("Final Calculated Score:", finalScore);
  console.log("----------------------------");

  return {
    score: finalScore,
    scoreRaw: Number(scoreRaw.toFixed(4)),
    scoreAdjusted: Number(scoreAdjusted.toFixed(4)),
    confidence: Number(dcf.toFixed(4)),

    loanSubScores: {
      autoLoan: Math.min(Math.max(autoLoanScore, 300), 900),
      educationLoan: Math.min(Math.max(educationLoanScore, 300), 900),
      personalLoan: Math.min(Math.max(personalLoanScore, 300), 900),
    },

    features: {
      utilityPaymentRegularity: {
        value: Number(utility.value.toFixed(4)),
        sufficientData: utility.sufficientData,
        seriesUsed: utility.seriesUsed,
        occurrencesUsed: utility.occurrencesUsed,
      },
      investmentPaymentRegularity: {
        value: Number(investment.value.toFixed(4)),
        sufficientData: investment.sufficientData,
        seriesUsed: investment.seriesUsed,
        occurrencesUsed: investment.occurrencesUsed,
      },
      otherRecurringRegularity: {
        value: Number(other.value.toFixed(4)),
        sufficientData: other.sufficientData,
        seriesUsed: other.seriesUsed,
        occurrencesUsed: other.occurrencesUsed,
      },
      recurringOutflowRatio: {
        rawRatio: ror.rawRatio === null ? null : Number(ror.rawRatio.toFixed(4)),
        normalizedValue: Number(ror.normalized.toFixed(4)),
        sufficientData: ror.sufficientData,
        recurringOutflow: ror.recurringOutflow,
        totalInflow: ror.totalInflow,
      },
      cashInflowStability: {
        value: Number(cis.value.toFixed(4)),
        sufficientData: cis.sufficientData,
        monthsObserved: cis.monthsObserved,
      },
    },

    weightedContributions,

    dataQuality: {
      totalTransactionsProvided: Array.isArray(rawTransactions) ? rawTransactions.length : 0,
      validTransactionsUsed: transactions.length,
      invalidTransactionsSkipped: invalidCount,
      historyDays: Number(confidence.historyDays.toFixed(1)),
      historyComponent: Number(confidence.historyComponent.toFixed(4)),
      coverageComponent: Number(confidence.coverageComponent.toFixed(4)),
      breadthComponent: Number(confidence.breadthComponent.toFixed(4)),
      matchedDebitTransactions: confidence.matchedDebitCount,
      totalDebitTransactions: confidence.totalDebitCount,
      qualifyingRecurringSeries: confidence.seriesUsedTotal,
      featuresWithInsufficientData,
      dataConfidence: Number(dcf.toFixed(4)),
    },

    config,
  };
}

// ---------------------------------------------------------------------------
// SAMPLE DATASET + DEMO RUN
// ---------------------------------------------------------------------------

const SAMPLE_TRANSACTIONS = [
  { vpa: 'electricity-board@upi', amount: 1200, timestamp: '2026-02-05', direction: 'debit', recurring: true, category: 'Utility' },
  { vpa: 'electricity-board@upi', amount: 1250, timestamp: '2026-03-06', direction: 'debit', recurring: true, category: 'Utility' },
  { vpa: 'electricity-board@upi', amount: 1180, timestamp: '2026-04-07', direction: 'debit', recurring: true, category: 'Utility' },
  { vpa: 'electricity-board@upi', amount: 1300, timestamp: '2026-05-06', direction: 'debit', recurring: true, category: 'Utility' },
  { vpa: 'electricity-board@upi', amount: 1150, timestamp: '2026-06-07', direction: 'debit', recurring: true, category: 'Utility' },
  { vpa: 'electricity-board@upi', amount: 1220, timestamp: '2026-07-08', direction: 'debit', recurring: true, category: 'Utility' },

  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-02-01', direction: 'debit', recurring: true, category: 'Investment' },
  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-03-03', direction: 'debit', recurring: true, category: 'Investment' },
  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-04-02', direction: 'debit', recurring: true, category: 'Investment' },
  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-05-02', direction: 'debit', recurring: true, category: 'Investment' },
  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-06-01', direction: 'debit', recurring: true, category: 'Investment' },
  { vpa: 'mutualfund-sip@upi', amount: 2000, timestamp: '2026-07-01', direction: 'debit', recurring: true, category: 'Investment' },

  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-02-10', direction: 'debit', recurring: true, category: 'Entertainment' },
  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-03-12', direction: 'debit', recurring: true, category: 'Entertainment' },
  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-04-11', direction: 'debit', recurring: true, category: 'Entertainment' },
  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-05-11', direction: 'debit', recurring: true, category: 'Entertainment' },
  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-06-10', direction: 'debit', recurring: true, category: 'Entertainment' },
  { vpa: 'streaming-service@upi', amount: 500, timestamp: '2026-07-10', direction: 'debit', recurring: true, category: 'Entertainment' },

  { vpa: 'moviehall@upi', amount: 800, timestamp: '2026-03-15', direction: 'debit', recurring: false, category: 'Entertainment' },
  { vpa: 'localvendor1@upi', amount: 1500, timestamp: '2026-04-20', direction: 'debit', recurring: false, category: 'Unmatched' },
  { vpa: 'localvendor2@upi', amount: 2200, timestamp: '2026-05-25', direction: 'debit', recurring: false, category: 'Unmatched' },
  { vpa: 'foodapp@upi', amount: 600, timestamp: '2026-06-18', direction: 'debit', recurring: false, category: 'Entertainment' },
  { vpa: 'localvendor3@upi', amount: 1900, timestamp: '2026-07-02', direction: 'debit', recurring: false, category: 'Unmatched' },

  { vpa: 'gigplatform@upi', amount: 25000, timestamp: '2026-02-15', direction: 'credit', recurring: false },
  { vpa: 'gigplatform@upi', amount: 18000, timestamp: '2026-03-15', direction: 'credit', recurring: false },
  { vpa: 'gigplatform@upi', amount: 27000, timestamp: '2026-04-15', direction: 'credit', recurring: false },
  { vpa: 'gigplatform@upi', amount: 15000, timestamp: '2026-05-15', direction: 'credit', recurring: false },
  { vpa: 'gigplatform@upi', amount: 22000, timestamp: '2026-06-15', direction: 'credit', recurring: false },
  { vpa: 'gigplatform@upi', amount: 24000, timestamp: '2026-07-15', direction: 'credit', recurring: false },

  { vpa: 'bad-amount@upi', amount: -500, timestamp: '2026-04-01', direction: 'debit', recurring: false, category: 'Utility' },
  { vpa: '', amount: 100, timestamp: '2026-04-01', direction: 'debit', recurring: false, category: 'Utility' },
  { amount: 100, timestamp: 'not-a-date', direction: 'debit', recurring: false, category: 'Utility' },
  null,
];

function runDemo() {
  const result = computeCreditScore(SAMPLE_TRANSACTIONS);
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
  runDemo();
}

module.exports = {
  computeCreditScore,
  normalizeTransactions,
  computeCategoryRegularity,
  computeRecurringOutflowRatio,
  computeCashInflowStability,
  computeDataConfidence,
  seriesConsistency,
  buildRecurringSeries,
  buildConfig,
  DEFAULT_CONFIG,
};