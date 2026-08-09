document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) {
    lucide.createIcons();
  }
  initHomeHealthChart();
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

    const badgeEl = document.querySelector(".health-hero .badge");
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

function initHomeHealthChart() {
  const canvas = document.getElementById("homeHealthChart");
  if (!canvas || typeof Chart === "undefined") return;

  const ctx = canvas.getContext("2d");
  new Chart(ctx, {
    type: "line",
    data: {
      labels: ["Month 1", "Month 2", "Month 3", "Month 4", "Current"],
      datasets: [{
        data: [55, 60, 65, 70, 75], // Can be tied to historical array if available
        borderColor: "#4f46e5",
        backgroundColor: "rgba(79, 70, 229, 0.08)",
        fill: true,
        tension: 0.3,
        borderWidth: 2,
        pointRadius: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: "Inter", size: 11 } } },
        y: { grid: { color: "#f1f5f9" }, ticks: { font: { family: "Inter", size: 11 } } }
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

  summaryEl.textContent = "Analysing your latest financial behaviour with Qwen…";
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
    // Create static card wrapper instead of a label/checkbox
    const card = document.createElement("div");
    card.className = "insight-card";

    // Icon container with arrow SVG
    const iconDiv = document.createElement("div");
    iconDiv.className = "insight-icon";
    iconDiv.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>`;

    // Content container
    const contentDiv = document.createElement("div");
    contentDiv.className = "insight-content";
    
    const textSpan = document.createElement("span");
    textSpan.className = "insight-title";
    textSpan.textContent = action.text || action;
    contentDiv.appendChild(textSpan);

    card.appendChild(iconDiv);
    card.appendChild(contentDiv);

    // Optional impact badge
    if (action.impact) {
      const badge = document.createElement("span");
      badge.className = "points-badge";
      badge.textContent = action.impact;
      card.appendChild(badge);
    }

    actionsEl.appendChild(card);
  });

  if (window.lucide) lucide.createIcons();
}