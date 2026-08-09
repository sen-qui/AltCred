document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) {
    lucide.createIcons();
  }
  loadDashboardData(); // Fetches live score & metrics from the engine
});

async function loadDashboardData() {
  try {
    const response = await fetch("http://localhost:3000/api/dashboard");
    if (!response.ok) throw new Error("Failed to load dashboard metrics");
    const data = await response.json();

    // 1. Render Real Score on Home Page & Update Max Scale to 900
    const scoreEl = document.querySelector(".health-score");
    if (scoreEl) scoreEl.textContent = data.score;

    const maxEl = document.querySelector(".health-max");
    if (maxEl) maxEl.textContent = "/ 900";

    // Draw the Speedometer Gauge Chart with the real score
    initGaugeChart(data.score);

    const badgeEl = document.getElementById("health-band-badge");
    if (badgeEl) {
      badgeEl.textContent = data.band;
      badgeEl.className = "badge " + (data.score >= 650 ? "badge-positive" : "badge-warning");
    }

    // 2. Render Real Metric Cards
    updateMetricCard("Payment Reliability", data.metrics.paymentReliability);
    updateMetricCard("Income Stability", data.metrics.incomeStability);
    updateMetricCard("Spending Stability", data.metrics.spendingStability);
    updateMetricCard("Transaction Consistency", data.metrics.transactionConsistency);
    updateMetricCard("Balance Stability", data.metrics.investmentRegularity);

    // 3. Automatically load AI insights using the real engine profile data
    loadAiInsights(data);
  } catch (err) {
    console.error("Error loading dashboard:", err);
  }
}

function updateMetricCard(labelTitle, value) {
  const cards = document.querySelectorAll(".metric-card");
  cards.forEach(card => {
    const header = card.querySelector(".metric-header");
    if (header && header.textContent.trim() === labelTitle) {
      const valEl = card.querySelector(".metric-value");
      if (valEl) valEl.textContent = value + "%";
      const footerBadge = card.querySelector(".metric-footer .badge");
      if (footerBadge) {
        footerBadge.textContent = value >= 70 ? "Good" : "Needs Work";
        footerBadge.className = "badge " + (value >= 70 ? "badge-positive" : "badge-warning");
      }
    }
  });
}

function initGaugeChart(score) {
  const canvas = document.getElementById("scoreGaugeChart");
  if (!canvas || typeof Chart === "undefined") return;

  const ctx = canvas.getContext("2d");
  
  // Scale range: 300 to 900 (total span of 600)
  const safeScore = Math.max(300, Math.min(900, score));
  const filledAmount = safeScore - 300;
  const emptyAmount = 900 - safeScore;

  if (window.gaugeChart) {
    window.gaugeChart.destroy();
  }

  window.gaugeChart = new Chart(ctx, {
    type: "doughnut",
    data: {
      datasets: [{
        data: [filledAmount, emptyAmount],
        backgroundColor: [
          "#4f46e5", // Filled primary track
          "#e2e8f0"  // Empty grey background track
        ],
        borderWidth: 0,
        circumference: 180, // Half-circle
        rotation: 270       // Positioned like a speedometer
      }]
    },
    options: {
      aspectRatio: 2,
      responsive: true,
      maintainAspectRatio: true,
      cutout: "80%",
      plugins: {
        tooltip: { enabled: false },
        legend: { display: false }
      },
      animation: {
        animateRotate: true,
        animateScale: false
      }
    }
  });
}

function initAiInsights() {
  const refreshButton = document.getElementById("ai-refresh-btn");
  if (refreshButton) {
    refreshButton.addEventListener("click", () => loadDashboardData());
  }
}

async function loadAiInsights(profileData) {
  const summaryEl = document.getElementById("ai-summary");
  const actionsEl = document.getElementById("ai-actions");
  const priorityEl = document.getElementById("ai-priority");
  if (!summaryEl) return;

  summaryEl.textContent = "Analysing your latest financial behaviour with Local LLM…";
  if (actionsEl) actionsEl.innerHTML = "";
  if (priorityEl) priorityEl.style.display = "none";

  try {
    const response = await fetch("http://localhost:3000/api/insights", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profileData)
    });

    if (!response.ok) throw new Error("Insights request failed");
    const data = await response.json();
    renderAiInsights(data);
  } catch (error) {
    console.error("AI Insights error:", error);
    summaryEl.textContent = "Could not generate AI insights right now.";
  }
}

function renderAiInsights(data) {
  const summaryEl = document.getElementById("ai-summary");
  const priorityEl = document.getElementById("ai-priority");
  const actionsEl = document.getElementById("ai-actions");

  if (summaryEl) summaryEl.textContent = data.summary || "";

  if (priorityEl && data.priority && data.priority.title) {
    const titleEl = document.getElementById("ai-priority-title");
    const bodyEl = document.getElementById("ai-priority-body");
    if (titleEl) titleEl.textContent = data.priority.title;
    if (bodyEl) bodyEl.textContent = data.priority.body || "";
    priorityEl.style.display = "block";
  }

  if (!actionsEl) return;
  actionsEl.innerHTML = "";

  (data.actions || []).forEach((action) => {
    const card = document.createElement("div");
    card.className = "insight-card";

    const iconDiv = document.createElement("div");
    iconDiv.className = "insight-icon";
    iconDiv.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>`;

    const contentDiv = document.createElement("div");
    contentDiv.className = "insight-content";
    
    const textSpan = document.createElement("span");
    textSpan.className = "insight-title";
    textSpan.textContent = action.text || action;
    contentDiv.appendChild(textSpan);

    card.appendChild(iconDiv);
    card.appendChild(contentDiv);

    actionsEl.appendChild(card);
  });

  if (window.lucide) lucide.createIcons();
}