(function () {
  "use strict";

  const SEGMENT_COLORS = {
    "Champions": "#0f766e",
    "Regulars": "#2563eb",
    "Recent low-spenders": "#d97706",
    "Lapsed": "#64748b",
  };

  const state = {
    metrics: null,
    segments: [],
    chartPoints: null,
    popular: [],
    customers: {},
    similarProducts: {},
    activeSegment: "Champions",
    pcaFilter: null,
    pcaScreenPoints: [],
  };

  const fmtInt = (n) => Number(n).toLocaleString("en-US");
  const fmtMoney = (n) =>
    Number(n).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function fetchJson(path) {
    const res = await fetch(path);
    if (!res.ok) {
      throw new Error(`Failed to load ${path} (${res.status})`);
    }
    return res.json();
  }

  function showError(msg) {
    const banner = document.getElementById("load-status");
    banner.textContent = msg;
    banner.hidden = false;
  }

  function renderOverview() {
    const m = state.metrics;
    document.getElementById("kpi-clean-rows").textContent = fmtInt(m.clean_rows);
    document.getElementById("kpi-raw-rows").textContent = `From ${fmtInt(m.raw_rows)} raw rows`;
    document.getElementById("kpi-customers").textContent = fmtInt(m.customers);
    document.getElementById("kpi-k").textContent = `K-Means (k=${m.k}, silhouette ${m.kmeans_silhouette})`;
    document.getElementById("kpi-products").textContent = fmtInt(m.products);
    document.getElementById("kpi-cf-hit").textContent = m.cf_hit_rate_10.toFixed(3);
    document.getElementById("kpi-pop-hit").textContent =
      `vs ${m.pop_hit_rate_10.toFixed(3)} popular (${fmtInt(m.customers_tested)} tested)`;

    // Cleaning steps
    const container = document.getElementById("cleaning-steps");
    const maxRows = m.cleaning_steps[0].rows;
    container.innerHTML = m.cleaning_steps
      .map((step) => {
        const pct = ((step.rows / maxRows) * 100).toFixed(1);
        return `
          <div class="cleaning-row">
            <span>${escapeHtml(step.label)}</span>
            <div class="cleaning-track" aria-hidden="true">
              <div class="cleaning-fill" style="width: ${pct}%"></div>
            </div>
            <span class="cleaning-count">${fmtInt(step.rows)}</span>
          </div>
        `;
      })
      .join("");

    // Method section dynamic numbers
    document.getElementById("m-raw").textContent = fmtInt(m.raw_rows);
    document.getElementById("m-clean").textContent = fmtInt(m.clean_rows);
    document.getElementById("m-cust").textContent = fmtInt(m.customers);
    document.getElementById("m-km-sil").textContent = m.kmeans_silhouette.toFixed(3);
    document.getElementById("m-hc-sil").textContent = m.hierarchical_silhouette.toFixed(3);
    document.getElementById("m-ari").textContent = m.ari.toFixed(3);
    document.getElementById("m-tested").textContent = fmtInt(m.customers_tested);
    document.getElementById("m-cf").textContent = m.cf_hit_rate_10.toFixed(3);
    document.getElementById("m-pop").textContent = m.pop_hit_rate_10.toFixed(3);
  }

  function renderPcaLegend() {
    const legend = document.getElementById("pca-legend");
    const resetBtn = document.getElementById("reset-pca-filter");
    resetBtn.hidden = state.pcaFilter === null;

    legend.innerHTML = state.segments
      .map((seg) => {
        const color = SEGMENT_COLORS[seg.segment] || "#334155";
        const isActive = state.pcaFilter === seg.segment;
        const isDimmed = state.pcaFilter !== null && !isActive;
        return `
          <button
            type="button"
            class="legend-btn ${isDimmed ? "dimmed" : ""}"
            data-seg="${escapeHtml(seg.segment)}"
            aria-pressed="${isActive ? "true" : "false"}"
          >
            <span class="dot" style="background:${color}"></span>
            <span>${escapeHtml(seg.segment)} (${fmtInt(seg.customers)})</span>
          </button>
        `;
      })
      .join("");

    legend.querySelectorAll(".legend-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const seg = btn.getAttribute("data-seg");
        state.pcaFilter = state.pcaFilter === seg ? null : seg;
        renderPcaLegend();
        drawPcaChart();
      });
    });
  }

  function drawPcaChart() {
    const canvas = document.getElementById("pca-canvas");
    const ctx = canvas.getContext("2d");
    const { segments, pca } = state.chartPoints;

    const width = canvas.width;
    const height = canvas.height;
    const pad = { top: 20, right: 20, bottom: 34, left: 40 };

    ctx.clearRect(0, 0, width, height);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pca) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }

    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const sx = (x) => pad.left + ((x - minX) / (maxX - minX || 1)) * plotW;
    const sy = (y) => pad.top + plotH - ((y - minY) / (maxY - minY || 1)) * plotH;

    // Subtle axes
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, height - pad.bottom);
    ctx.lineTo(width - pad.right, height - pad.bottom);
    ctx.stroke();

    ctx.fillStyle = "#64748b";
    ctx.font = "11px sans-serif";
    ctx.fillText("PC 1", width / 2 - 12, height - 10);
    ctx.save();
    ctx.translate(14, height / 2 + 12);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("PC 2", 0, 0);
    ctx.restore();

    const screenPts = [];
    for (const p of pca) {
      const segName = segments[p[2]];
      const px = sx(p[0]);
      const py = sy(p[1]);
      const dimmed = state.pcaFilter && state.pcaFilter !== segName;
      ctx.globalAlpha = dimmed ? 0.1 : 0.78;
      ctx.fillStyle = SEGMENT_COLORS[segName] || "#334155";
      ctx.beginPath();
      ctx.arc(px, py, dimmed ? 2 : 2.6, 0, Math.PI * 2);
      ctx.fill();
      if (!dimmed) {
        screenPts.push({ px, py, seg: segName, id: p[3] });
      }
    }
    ctx.globalAlpha = 1;
    state.pcaScreenPoints = screenPts;
  }

  function setupPcaHover() {
    const canvas = document.getElementById("pca-canvas");
    const tooltip = document.getElementById("pca-tooltip");

    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const mx = (e.clientX - rect.left) * scaleX;
      const my = (e.clientY - rect.top) * scaleY;

      let best = null;
      let bestDist = 144; // 12px radius squared
      for (const pt of state.pcaScreenPoints) {
        const dx = pt.px - mx;
        const dy = pt.py - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDist) {
          bestDist = d2;
          best = pt;
        }
      }

      if (best) {
        tooltip.innerHTML = `Customer <strong>${best.id}</strong><br>${escapeHtml(best.seg)}`;
        tooltip.style.left = `${(best.px / canvas.width) * 100}%`;
        tooltip.style.top = `${(best.py / canvas.height) * 100}%`;
        tooltip.hidden = false;
      } else {
        tooltip.hidden = true;
      }
    });

    canvas.addEventListener("mouseleave", () => {
      tooltip.hidden = true;
    });
  }

  function renderShareChart() {
    const totalCustomers = state.metrics.customers;
    const el = document.getElementById("share-chart");
    el.innerHTML = state.segments
      .map((s) => {
        const custPct = ((s.customers / totalCustomers) * 100).toFixed(1);
        const revPct = s.revenue_share_pct.toFixed(1);
        const color = SEGMENT_COLORS[s.segment] || "#334155";
        return `
          <div class="share-row">
            <div class="share-row-head">
              <span>${escapeHtml(s.segment)}</span>
              <span>${fmtInt(s.customers)} customers</span>
            </div>
            <div class="share-bars">
              <div class="share-bar-line">
                <span>Customers</span>
                <div class="share-track"><div class="share-fill" style="width:${custPct}%;background:#94a3b8"></div></div>
                <span>${custPct}%</span>
              </div>
              <div class="share-bar-line">
                <span>Revenue</span>
                <div class="share-track"><div class="share-fill" style="width:${revPct}%;background:${color}"></div></div>
                <span>${revPct}%</span>
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderSilhouetteChart() {
    const data = state.chartPoints.k_selection;
    const wrap = document.getElementById("silhouette-chart");
    const w = 360, h = 170, padL = 38, padR = 16, padT = 16, padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const minS = 0.25, maxS = 0.46;
    const sx = (i) => padL + (i / (data.length - 1)) * plotW;
    const sy = (v) => padT + plotH - ((v - minS) / (maxS - minS)) * plotH;

    const pointsAttr = data.map((d, i) => `${sx(i).toFixed(1)},${sy(d.silhouette).toFixed(1)}`).join(" ");
    const circles = data
      .map((d, i) => {
        const cx = sx(i).toFixed(1);
        const cy = sy(d.silhouette).toFixed(1);
        const isK4 = d.k === 4;
        return `
          <circle cx="${cx}" cy="${cy}" r="${isK4 ? 5 : 3.5}" fill="${isK4 ? "#0f766e" : "#2563eb"}" />
          <text x="${cx}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#475569">${d.k}</text>
          <text x="${cx}" y="${Number(cy) - 8}" text-anchor="middle" font-size="10" font-weight="${isK4 ? "700" : "400"}" fill="#0f172a">${d.silhouette.toFixed(3)}</text>
        `;
      })
      .join("");

    wrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Silhouette score by number of clusters k from 2 to 8">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#cbd5e1" />
        <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#cbd5e1" />
        <polyline fill="none" stroke="#2563eb" stroke-width="2" points="${pointsAttr}" />
        ${circles}
      </svg>
    `;
  }

  function getSampleCustomerIds(segmentName, limit = 5) {
    const ids = [];
    for (const [cid, info] of Object.entries(state.customers)) {
      if (info.s === segmentName) {
        ids.push(cid);
        if (ids.length >= limit) break;
      }
    }
    return ids;
  }

  function renderSegmentExplorer() {
    const tabsEl = document.getElementById("segment-tabs");
    tabsEl.innerHTML = state.segments
      .map((s) => {
        const selected = s.segment === state.activeSegment;
        const color = SEGMENT_COLORS[s.segment] || "#334155";
        return `
          <button
            type="button"
            role="tab"
            class="seg-tab"
            aria-selected="${selected ? "true" : "false"}"
            data-seg="${escapeHtml(s.segment)}"
          >
            <span class="dot" style="background:${color}"></span>
            <span>${escapeHtml(s.segment)}</span>
          </button>
        `;
      })
      .join("");

    tabsEl.querySelectorAll(".seg-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeSegment = btn.getAttribute("data-seg");
        renderSegmentExplorer();
      });
    });

    const seg = state.segments.find((s) => s.segment === state.activeSegment) || state.segments[0];
    const samples = getSampleCustomerIds(seg.segment, 5);
    const detailEl = document.getElementById("segment-detail");
    detailEl.innerHTML = `
      <div class="card-header-row">
        <div>
          <h3>${escapeHtml(seg.segment)}</h3>
          <p class="card-sub">Suggested action: <strong>${escapeHtml(seg.suggested_action)}</strong></p>
        </div>
        <span class="seg-badge">${fmtInt(seg.customers)} customers (${seg.revenue_share_pct.toFixed(1)}% revenue)</span>
      </div>
      <div class="seg-detail-grid">
        <div class="stat-box"><span>Customers</span><strong>${fmtInt(seg.customers)}</strong></div>
        <div class="stat-box"><span>Median Recency</span><strong>${seg.recency_days} days</strong></div>
        <div class="stat-box"><span>Median Orders</span><strong>${seg.orders}</strong></div>
        <div class="stat-box"><span>Median Spend</span><strong>${fmtMoney(seg.spend)}</strong></div>
      </div>
      <div class="quick-picks">
        <span>Sample customers (click to view recommendations):</span>
        ${samples
          .map((id) => `<button type="button" class="chip sample-cust-btn" data-cid="${id}">${id}</button>`)
          .join("")}
      </div>
    `;

    detailEl.querySelectorAll(".sample-cust-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.getAttribute("data-cid");
        document.getElementById("customer-input").value = cid;
        lookupCustomer(cid);
        document.getElementById("customer-search").scrollIntoView({ behavior: "smooth" });
      });
    });

    // Comparison table
    const tbody = document.getElementById("segment-table-body");
    tbody.innerHTML = state.segments
      .map((s) => {
        const color = SEGMENT_COLORS[s.segment] || "#334155";
        return `
          <tr>
            <td><span class="seg-badge"><span class="dot" style="background:${color}"></span>${escapeHtml(s.segment)}</span></td>
            <td class="num">${fmtInt(s.customers)}</td>
            <td class="num">${s.recency_days}</td>
            <td class="num">${s.orders}</td>
            <td class="num">${fmtMoney(s.spend)}</td>
            <td class="num">${s.revenue_share_pct.toFixed(1)}%</td>
            <td>${escapeHtml(s.suggested_action)}</td>
          </tr>
        `;
      })
      .join("");
  }

  function productName(code) {
    return state.similarProducts[code] ? state.similarProducts[code].n : "Product description unavailable";
  }

  function lookupCustomer(rawId) {
    const id = String(rawId || "").trim();
    const out = document.getElementById("customer-result");
    if (!id) {
      out.innerHTML = "";
      return;
    }

    const cust = state.customers[id];
    if (!cust) {
      const top5 = state.popular.slice(0, 5);
      out.innerHTML = `
        <div class="result-box cold-start">
          <strong>Unknown customer ID "${escapeHtml(id)}"</strong> — showing top 5 popular products instead (cold start):
          <ul class="rec-list">
            ${top5
              .map(
                (p) => `
              <li class="rec-item">
                <span class="rec-code">${escapeHtml(p.code)}</span>
                <span class="rec-name">${escapeHtml(p.name)}</span>
                <span class="rec-meta">${fmtInt(p.customers)} customers</span>
              </li>`
              )
              .join("")}
          </ul>
        </div>
      `;
      return;
    }

    const color = SEGMENT_COLORS[cust.s] || "#334155";
    out.innerHTML = `
      <div class="result-box">
        <div class="card-header-row">
          <div>
            <strong>Customer ${escapeHtml(id)}</strong>
            <span class="seg-badge"><span class="dot" style="background:${color}"></span>${escapeHtml(cust.s)}</span>
          </div>
          <span class="rec-meta">Recency: ${cust.r}d &middot; Orders: ${cust.f} &middot; Spend: ${fmtMoney(cust.m)}</span>
        </div>
        <p class="card-sub" style="margin-top:0.5rem;margin-bottom:0.25rem;">Top 5 collaborative filtering recommendations:</p>
        <ul class="rec-list">
          ${cust.recs
            .map(
              (code) => `
            <li class="rec-item">
              <span class="rec-code">${escapeHtml(code)}</span>
              <span class="rec-name">${escapeHtml(productName(code))}</span>
              <button type="button" class="btn-secondary btn-sm inspect-prod-btn" data-code="${escapeHtml(code)}">Similar items</button>
            </li>`
            )
            .join("")}
        </ul>
      </div>
    `;

    out.querySelectorAll(".inspect-prod-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-code");
        document.getElementById("product-input").value = code;
        lookupProduct(code);
        document.getElementById("product-search").scrollIntoView({ behavior: "smooth" });
      });
    });
  }

  function lookupProduct(rawQuery) {
    const q = String(rawQuery || "").trim();
    const matchesEl = document.getElementById("product-matches");
    const outEl = document.getElementById("product-result");
    matchesEl.innerHTML = "";

    if (!q) {
      outEl.innerHTML = "";
      return;
    }

    // Exact StockCode match (case-insensitive)
    const upper = q.toUpperCase();
    const exactKey = Object.keys(state.similarProducts).find((k) => k.toUpperCase() === upper);

    if (exactKey) {
      renderProductResult(exactKey);
      return;
    }

    // Keyword search across StockCode and description
    const hits = Object.entries(state.similarProducts)
      .filter(([code, info]) => code.toUpperCase().includes(upper) || info.n.toUpperCase().includes(upper))
      .slice(0, 8);

    if (hits.length === 0) {
      outEl.innerHTML = `
        <div class="result-box cold-start">
          No product found matching <strong>"${escapeHtml(q)}"</strong>. Try a StockCode like <code>85123A</code> or a keyword like <code>HEART</code>.
        </div>
      `;
      return;
    }

    if (hits.length === 1) {
      renderProductResult(hits[0][0]);
      return;
    }

    matchesEl.innerHTML = `
      <span style="font-size:0.84rem;color:var(--muted);align-self:center;">Matching products:</span>
      ${hits
        .map(
          ([code, info]) =>
            `<button type="button" class="chip prod-match-btn" data-code="${escapeHtml(code)}">${escapeHtml(code)} — ${escapeHtml(info.n)}</button>`
        )
        .join("")}
    `;
    matchesEl.querySelectorAll(".prod-match-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-code");
        document.getElementById("product-input").value = code;
        matchesEl.innerHTML = "";
        renderProductResult(code);
      });
    });

    // Show the first match immediately as preview
    renderProductResult(hits[0][0]);
  }

  function renderProductResult(code) {
    const outEl = document.getElementById("product-result");
    const item = state.similarProducts[code];
    outEl.innerHTML = `
      <div class="result-box">
        <div>
          <span class="rec-code">${escapeHtml(code)}</span>
          <strong>${escapeHtml(item.n)}</strong>
        </div>
        <p class="card-sub" style="margin-top:0.5rem;margin-bottom:0.25rem;">Top 5 content-based similar products (TF-IDF):</p>
        <ul class="rec-list">
          ${item.sim
            .map(
              (simCode) => `
            <li class="rec-item">
              <span class="rec-code">${escapeHtml(simCode)}</span>
              <span class="rec-name">${escapeHtml(productName(simCode))}</span>
              <button type="button" class="btn-secondary btn-sm pivot-prod-btn" data-code="${escapeHtml(simCode)}">Explore</button>
            </li>`
            )
            .join("")}
        </ul>
      </div>
    `;

    outEl.querySelectorAll(".pivot-prod-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextCode = btn.getAttribute("data-code");
        document.getElementById("product-input").value = nextCode;
        renderProductResult(nextCode);
      });
    });
  }

  function bindEvents() {
    document.getElementById("reset-pca-filter").addEventListener("click", () => {
      state.pcaFilter = null;
      renderPcaLegend();
      drawPcaChart();
    });

    document.getElementById("customer-form").addEventListener("submit", (e) => {
      e.preventDefault();
      lookupCustomer(document.getElementById("customer-input").value);
    });

    document.querySelectorAll("[data-customer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-customer");
        document.getElementById("customer-input").value = id;
        lookupCustomer(id);
      });
    });

    document.getElementById("product-form").addEventListener("submit", (e) => {
      e.preventDefault();
      lookupProduct(document.getElementById("product-input").value);
    });

    document.querySelectorAll("[data-product]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-product");
        document.getElementById("product-input").value = code;
        lookupProduct(code);
      });
    });
  }

  async function init() {
    try {
      const [metrics, segments, chartPoints, popular, customers, similarProducts] = await Promise.all([
        fetchJson("./data/metrics.json"),
        fetchJson("./data/segments.json"),
        fetchJson("./data/chart_points.json"),
        fetchJson("./data/popular.json"),
        fetchJson("./data/customers.json"),
        fetchJson("./data/similar_products.json"),
      ]);

      state.metrics = metrics;
      state.segments = segments;
      state.chartPoints = chartPoints;
      state.popular = popular;
      state.customers = customers;
      state.similarProducts = similarProducts;

      renderOverview();
      renderPcaLegend();
      drawPcaChart();
      setupPcaHover();
      renderShareChart();
      renderSilhouetteChart();
      renderSegmentExplorer();
      bindEvents();

      // Default examples so the page is immediately informative
      document.getElementById("customer-input").value = "12346";
      lookupCustomer("12346");
      document.getElementById("product-input").value = "85123A";
      lookupProduct("85123A");
    } catch (err) {
      console.error(err);
      showError("Could not load dashboard data. Please ensure web/data/*.json files are served over HTTP.");
    }
  }

  init();
})();
