document.addEventListener("DOMContentLoaded", () => {
    if (window.lucide) lucide.createIcons();
    fetchTelemetryData();
});

let radarChartInstance = null;

async function fetchTelemetryData() {
    try {
        const response = await fetch("http://localhost:3000/api/dashboard");
        if (!response.ok) throw new Error("Failed to fetch engine telemetry");
        
        const data = await response.json();
        
        // Update Core Stats
        document.getElementById("analyze-score").textContent = data.score || "--";
        
        // Calculate a mock DCF based on available metrics (since the dashboard API currently returns rounded metrics)
        // If you expose the raw DCF in your backend API later, swap this out.
        const avgMetric = Object.values(data.metrics).reduce((a, b) => a + b, 0) / 5;
        document.getElementById("analyze-dcf").textContent = `${avgMetric.toFixed(1)}%`;
        document.getElementById("dcf-status").textContent = avgMetric > 70 ? "High Confidence" : "Partial Data";

        // Update Telemetry List
        const list = document.getElementById("telemetry-list");
        list.innerHTML = `
            <li><span>Utility Payment Regularity</span><span class="mono">${data.metrics.paymentReliability}%</span></li>
            <li><span>Cash Inflow Stability</span><span class="mono">${data.metrics.incomeStability}%</span></li>
            <li><span>Recurring Outflow Ratio</span><span class="mono">${data.metrics.spendingStability}%</span></li>
            <li><span>Transaction Consistency</span><span class="mono">${data.metrics.transactionConsistency}%</span></li>
            <li><span>Investment Regularity</span><span class="mono">${data.metrics.investmentRegularity}%</span></li>
        `;

        // Render Chart
        renderRadarChart(data.metrics);

    } catch (error) {
        console.error("Telemetry error:", error);
    }
}

function renderRadarChart(metrics) {
    const canvas = document.getElementById("engineWeightsChart");
    if (!canvas || typeof Chart === "undefined") return;

    const ctx = canvas.getContext("2d");

    if (radarChartInstance) radarChartInstance.destroy();

    radarChartInstance = new Chart(ctx, {
        type: 'radar',
        data: {
            labels: [
                'Utility Reg.', 
                'Inflow Stability', 
                'Outflow Ratio', 
                'Tx Consistency', 
                'Investment Reg.'
            ],
            datasets: [{
                label: 'Metric Strength',
                data: [
                    metrics.paymentReliability,
                    metrics.incomeStability,
                    metrics.spendingStability,
                    metrics.transactionConsistency,
                    metrics.investmentRegularity
                ],
                backgroundColor: 'rgba(79, 70, 229, 0.2)',
                borderColor: 'rgba(79, 70, 229, 1)',
                pointBackgroundColor: 'rgba(79, 70, 229, 1)',
                borderWidth: 2,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                r: {
                    angleLines: { color: 'rgba(0, 0, 0, 0.1)' },
                    grid: { color: 'rgba(0, 0, 0, 0.05)' },
                    pointLabels: { font: { family: 'Inter', size: 11 }, color: '#64748b' },
                    ticks: { display: false, min: 0, max: 100 }
                }
            },
            plugins: { legend: { display: false } }
        }
    });
}