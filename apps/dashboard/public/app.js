const app = document.getElementById("app");

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function fmtDate(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function badge(sev) {
  const label = sev === "needs-review" ? "needs review" : sev;
  return `<span class="badge ${esc(sev)}">${esc(label)}</span>`;
}

/** Mirrors packages/change-spec's describeOp() for the browser side. */
function describeOp(op) {
  switch (op.op) {
    case "rename_column": return `rename column \`${op.column}\` → \`${op.newName}\``;
    case "drop_column": return `drop column \`${op.column}\``;
    case "add_column": return `add column \`${op.column}\`${op.dataType ? ` ${op.dataType}` : ""}`;
    case "alter_column_type": return `change type of \`${op.column}\`${op.oldType ? ` from ${op.oldType}` : ""} to ${op.newType}`;
    case "rename_table": return `rename table → \`${op.newName}\``;
    case "drop_table": return "drop table";
    default: return op.op;
  }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// List view
// ---------------------------------------------------------------------------

let currentSeverity = "";

async function renderList() {
  app.innerHTML = `
    <div class="toolbar">
      <select id="severity-filter">
        <option value="">All severities</option>
        <option value="breaking">Has breaking</option>
        <option value="needs-review">Has needs-review</option>
        <option value="safe">Has safe only</option>
      </select>
      <span class="count" id="report-count"></span>
    </div>
    <div id="table-wrap"><div class="loading">Loading reports…</div></div>
  `;
  document.getElementById("severity-filter").value = currentSeverity;
  document.getElementById("severity-filter").addEventListener("change", (e) => {
    currentSeverity = e.target.value;
    renderList();
  });

  const qs = currentSeverity ? `?severity=${encodeURIComponent(currentSeverity)}` : "";
  let reports;
  try {
    ({ reports } = await fetchJson(`/api/reports${qs}`));
  } catch (e) {
    document.getElementById("table-wrap").innerHTML = `<div class="empty">Failed to load reports: ${esc(e.message)}</div>`;
    return;
  }

  document.getElementById("report-count").textContent = `${reports.length} report${reports.length === 1 ? "" : "s"}`;

  if (reports.length === 0) {
    document.getElementById("table-wrap").innerHTML = `<div class="empty">No reports match this filter.</div>`;
    return;
  }

  const rows = reports.map((r) => `
    <tr data-urn="${esc(r.documentUrn)}">
      <td>${badge(r.topSeverity)}</td>
      <td><strong>${esc(r.dataset.name)}</strong></td>
      <td>${esc(r.dataset.platform)}</td>
      <td>${r.summary.breaking}</td>
      <td>${r.summary.needsReview}</td>
      <td>${r.summary.safe}</td>
      <td>${esc(r.status)}</td>
      <td>${esc(fmtDate(r.createdAt))}</td>
    </tr>
  `).join("");

  document.getElementById("table-wrap").innerHTML = `
    <table>
      <thead><tr>
        <th>Severity</th><th>Dataset</th><th>Platform</th>
        <th>Breaking</th><th>Review</th><th>Safe</th><th>Status</th><th>Created</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  document.querySelectorAll("tbody tr").forEach((tr) => {
    tr.addEventListener("click", () => {
      location.hash = `#/report/${encodeURIComponent(tr.dataset.urn)}`;
    });
  });
}

// ---------------------------------------------------------------------------
// Detail view
// ---------------------------------------------------------------------------

function renderEvidence(ev) {
  return `
    <div class="evidence-item">
      <div class="kind">${esc(ev.kind)}</div>
      <div>${esc(ev.detail)}</div>
      ${ev.sql ? `<pre>${esc(ev.sql)}</pre>` : ""}
    </div>
  `;
}

function renderAssetCard(a) {
  const evidenceHtml = a.evidence.length
    ? a.evidence.map(renderEvidence).join("")
    : `<div class="no-fix">No evidence — reachable but not proven to consume the changed field.</div>`;
  const fixHtml = a.generatedFix
    ? `
      <div><strong>${esc(a.generatedFix.strategy)}</strong> <span class="no-fix">(generated, not applied)</span></div>
      <div>${esc(a.generatedFix.description)}</div>
      ${a.generatedFix.patch ? `<pre>${esc(a.generatedFix.patch)}</pre>` : ""}
    `
    : `<div class="no-fix">No fix needed.</div>`;

  return `
    <details class="asset-card">
      <summary>
        ${badge(a.severity)}
        <span class="name">${esc(a.name)}</span>
        <span class="hops">${esc(a.platform)} · ${a.hops} hop${a.hops === 1 ? "" : "s"}</span>
      </summary>
      <div class="asset-body">
        <div><h4>Evidence</h4>${evidenceHtml}</div>
        <div><h4>Generated fix</h4>${fixHtml}</div>
      </div>
    </details>
  `;
}

async function renderDetail(urn) {
  app.innerHTML = `<div class="loading">Loading report…</div>`;
  let data;
  try {
    data = await fetchJson(`/api/reports/${encodeURIComponent(urn)}`);
  } catch (e) {
    app.innerHTML = `<a class="back" href="#/">&larr; Back</a><div class="empty">Failed to load report: ${esc(e.message)}</div>`;
    return;
  }
  const { report, affected } = data;
  const spec = report.changeSpec;

  const opsHtml = spec.operations.map((o) => `<li>${esc(describeOp(o))}</li>`).join("");
  const assetsHtml = affected.length
    ? affected.map(renderAssetCard).join("")
    : `<div class="empty">No downstream consumers found.</div>`;

  app.innerHTML = `
    <a class="back" href="#/">&larr; Back to reports</a>
    <div class="detail-header">
      <h2>${esc(spec.dataset.platform)} · ${esc(spec.dataset.name)}</h2>
      <div class="meta">Source: ${esc(spec.input.kind)} · Status: ${esc(report.status)} · Generated ${esc(fmtDate(report.createdAt))}</div>
      <ul class="ops-list">${opsHtml}</ul>
      <div class="summary-pills">
        <div class="pill"><span class="n" style="color:var(--breaking)">${report.summary.breaking}</span><span class="l">Breaking</span></div>
        <div class="pill"><span class="n" style="color:var(--review)">${report.summary.needsReview}</span><span class="l">Needs review</span></div>
        <div class="pill"><span class="n" style="color:var(--safe)">${report.summary.safe}</span><span class="l">Safe</span></div>
        <div class="pill"><span class="n">${report.summary.totalDownstream}</span><span class="l">Downstream total</span></div>
      </div>
    </div>
    ${assetsHtml}
  `;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function route() {
  const hash = location.hash.slice(1) || "/";
  const m = hash.match(/^\/report\/(.+)$/);
  if (m) {
    renderDetail(decodeURIComponent(m[1]));
  } else {
    renderList();
  }
}

window.addEventListener("hashchange", route);
route();
