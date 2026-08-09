document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) lucide.createIcons();
  
  const form = document.getElementById("upload-form");
  if (form) {
    form.addEventListener("submit", handleStatementUpload);
  }
});

async function handleStatementUpload(e) {
  e.preventDefault();
  const fileInput = document.getElementById("statement-file");
  const statusEl = document.getElementById("aa-status");
  const btn = document.getElementById("aa-connect-btn");

  if (fileInput.files.length === 0) {
    setStatus(statusEl, "warning", "Please select a PDF file first");
    return;
  }

  const formData = new FormData();
  formData.append("statement", fileInput.files[0]);

  btn.disabled = true;
  setStatus(statusEl, "neutral", "Parsing PDF statement and calculating score…");

  try {
    const response = await fetch("http://localhost:3000/api/upload-statement", {
      method: "POST",
      body: formData
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Failed to process PDF statement");

    setStatus(statusEl, "positive", "Statement parsed successfully!");
    renderAaResult(data);
  } catch (error) {
    console.error("Upload error:", error);
    setStatus(statusEl, "warning", error.message || "Failed to process statement");
  } finally {
    btn.disabled = false;
  }
}

function setStatus(element, type, message) {
  element.className = "badge";
  if (type === "positive") element.classList.add("badge-positive");
  else if (type === "warning") element.classList.add("badge-warning");
  else element.classList.add("badge-neutral");
  element.textContent = message;
}

function renderAaResult(data) {
  document.getElementById("aa-result-card").style.display = "block";
  
  document.getElementById("aa-score").textContent = data.score ?? "--";

  const band = document.getElementById("aa-score-band");
  band.textContent = data.band || "—";
  band.className = "badge " + (Number(data.score) >= 650 ? "badge-positive" : "badge-warning");

  if (data.loanSubScores) {
    document.getElementById("sub-score-auto").textContent = data.loanSubScores.autoLoan ?? "—";
    document.getElementById("sub-score-edu").textContent = data.loanSubScores.educationLoan ?? "—";
    document.getElementById("sub-score-personal").textContent = data.loanSubScores.personalLoan ?? "—";
  }

  renderBreakdown(data.breakdown || []);
  renderTransactions(data.transactions || []);
}

function renderBreakdown(breakdown) {
  const container = document.getElementById("aa-breakdown");
  container.innerHTML = "";

  breakdown.forEach((item) => {
    const wrap = document.createElement("div");
    wrap.className = "progress-item";
    const value = Number(item.value) || 0;
    const warningClass = value < 70 ? " warning" : "";

    wrap.innerHTML = `
      <div class="progress-header">
        <div>
          <div class="progress-label">${escapeHtml(item.label || "Metric")}</div>
          <div class="progress-subtext">${escapeHtml(item.detail || "")}</div>
        </div>
        <div class="progress-value-group">
          <div class="progress-value">${value}%</div>
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill${warningClass}" style="width: ${Math.min(value, 100)}%;"></div>
      </div>
    `;
    container.appendChild(wrap);
  });
}

function renderTransactions(transactions) {
  const txCard = document.getElementById("aa-tx-card");
  const count = document.getElementById("aa-tx-count");
  const body = document.getElementById("aa-tx-body");

  txCard.style.display = "block";
  count.textContent = `${transactions.length} records`;
  body.innerHTML = "";

  if (transactions.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = `<td colspan="4" style="text-align: center; color: var(--text-muted); padding: 24px;">No transactions were returned.</td>`;
    body.appendChild(row);
    return;
  }

  transactions.forEach((tx) => {
    const row = document.createElement("tr");
    const amount = Number(tx.amount) || 0;
    const amountClass = amount >= 0 ? "positive-amount" : "negative-amount";
    const sign = amount >= 0 ? "+" : "−";

    row.innerHTML = `
      <td>${escapeHtml(tx.date || "—")}</td>
      <td>${escapeHtml(tx.description || "—")}</td>
      <td><span class="badge badge-neutral">${escapeHtml(tx.category || "Other")}</span></td>
      <td class="${amountClass}" style="text-align: right;">${sign}₹${Math.abs(amount).toLocaleString("en-IN")}</td>
    `;
    body.appendChild(row);
  });

  if (window.lucide) lucide.createIcons();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}