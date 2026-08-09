document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) lucide.createIcons();
  loadProgressData();
});

async function loadProgressData() {
  try {
    const response = await fetch("http://localhost:3000/api/dashboard");
    if (!response.ok) throw new Error("Failed to fetch dashboard data");
    
    const data = await response.json();
    
    // 1. Update Top Summary Cards with REAL math
    const currentScore = data.score || 300;
    const prevScore = data.previousScore || 300;
    const pointDifference = currentScore - prevScore;
    
    document.getElementById("progress-current").innerHTML = `${currentScore} <span>/ 900</span>`;
    document.getElementById("progress-previous").innerHTML = `${prevScore} <span>/ 900</span>`;
    
    // Update the delta text (+ or - points)
    const changeEl = document.getElementById("progress-change");
    if (changeEl) {
        const sign = pointDifference >= 0 ? "+" : "";
        changeEl.textContent = `${sign}${pointDifference} points`;
        changeEl.className = `summary-change ${pointDifference >= 0 ? 'positive' : 'negative'}`;
    }

    document.getElementById("progress-trend-label").textContent = data.band || "Stable";
    
    // 2. Populate Category Improvements
    const metrics = data.metrics;
    updateProgressRow("payment", metrics.paymentReliability);
    updateProgressRow("income", metrics.incomeStability);
    updateProgressRow("spending", metrics.spendingStability);
    updateProgressRow("consistency", metrics.transactionConsistency);
    updateProgressRow("balance", metrics.investmentRegularity);

    // 3. Render Progress Timeline Chart
    renderProgressChart(currentScore, prevScore);

  } catch (error) {
    console.error("Error loading progress data:", error);
  }
}

function updateProgressRow(id, value) {
  const valEl = document.getElementById(`val-${id}`);
  const fillEl = document.getElementById(`fill-${id}`);
  const changeEl = document.getElementById(`change-${id}`);

  if (valEl) valEl.textContent = `Score impact metric: ${value}%`;
  if (fillEl) fillEl.style.width = `${Math.min(value, 100)}%`;
  if (changeEl) {
    changeEl.textContent = value >= 70 ? "+Good" : "Needs Work";
    changeEl.style.color = value >= 70 ? "var(--positive)" : "var(--warning)";
  }
}

function renderProgressChart(currentScore, prevScore) {
  const canvas = document.getElementById("progressHealthChart");
  if (!canvas || typeof Chart === "undefined") return;

  const ctx = canvas.getContext("2d");
  
  // Use the REAL previous score for Month 4, simulate older history for visual curve
  const base = Math.max(300, prevScore - 25);
  const mid1 = Math.max(300, prevScore - 10);

  new Chart(ctx, {
    type: "line",
    data: {
      labels: ["Month 1", "Month 2", "Month 3", "Month 4", "Current"],
      datasets: [{
        label: "Credit Health Score",
        data: [base, mid1, mid1 + 5, prevScore, currentScore], // Plugged real previous score here!
        borderColor: "#4f46e5",
        backgroundColor: "rgba(79, 70, 229, 0.08)",
        fill: true,
        tension: 0.35,
        borderWidth: 2.5,
        pointRadius: 4,
        pointBackgroundColor: "#4f46e5"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: "Inter", size: 11 } } },
        y: { 
          min: 300, 
          max: 900,
          grid: { color: "#f1f5f9" }, 
          ticks: { font: { family: "Inter", size: 11 } } 
        }
      }
    }
  });
}