/**
 * BUILD OR NOT TO BUILD - Minifig Assembly Analysis
 * ==================================================
 * Takes the FigFinder report and analyzes each minifig:
 * Is it worth assembling the fig, or are the parts worth more individually?
 *
 * Usage: node scripts/reports/build-or-not-report.js [count]
 *   count = number of top figs to analyze (default: 25)
 */

require('dotenv').config();
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');

function cleanEnv(val) { return val ? val.replace(/^['\";]+|['\";]+$/g, '').trim() : ''; }
const CONSUMER_KEY = cleanEnv(process.env.CONSUMER_KEY);
const CONSUMER_SECRET = cleanEnv(process.env.CONSUMER_SECRET);
const ACCESS_TOKEN = cleanEnv(process.env.ACCESS_TOKEN);
const TOKEN_SECRET = cleanEnv(process.env.TOKEN_SECRET);

function generateNonce() { return crypto.randomBytes(16).toString('hex'); }
function generateTimestamp() { return Math.floor(Date.now() / 1000).toString(); }
function percentEncode(str) { return encodeURIComponent(str).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()); }
function generateSignature(method, url, params, cs, ts) {
    const sorted = Object.keys(params).sort();
    const paramStr = sorted.map(k => `${percentEncode(k)}=${percentEncode(params[k])}`).join('&');
    const base = `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(paramStr)}`;
    const key = `${percentEncode(cs)}&${percentEncode(ts)}`;
    return crypto.createHmac('sha1', key).update(base).digest('base64');
}

function makeRequest(endpoint) {
    return new Promise((resolve, reject) => {
        const baseUrl = 'https://api.bricklink.com/api/store/v1';
        const fullUrl = baseUrl + endpoint;
        const urlParts = new URL(fullUrl);
        const oauthParams = {
            oauth_consumer_key: CONSUMER_KEY, oauth_token: ACCESS_TOKEN,
            oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: generateTimestamp(),
            oauth_nonce: generateNonce(), oauth_version: '1.0'
        };
        // Include query params in signature (OAuth 1.0a requirement)
        const sigParams = { ...oauthParams };
        for (const [k, v] of urlParts.searchParams.entries()) {
            sigParams[k] = v;
        }
        oauthParams.oauth_signature = generateSignature('GET', `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`, sigParams, CONSUMER_SECRET, TOKEN_SECRET);
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}\"`).join(', ');
        const req = https.request({
            hostname: urlParts.hostname, path: urlParts.pathname + urlParts.search, method: 'GET',
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, res => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    if (parsed.meta && parsed.meta.code === 200) resolve(parsed.data);
                    else reject(new Error(`API error: ${parsed.meta?.message || data}`));
                } catch (e) { reject(e); }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ==========================================================
// Parse FigFinder HTML report
// ==========================================================
function parseFigFinderReport(filePath, count) {
    const html = fs.readFileSync(filePath, 'utf8');
    const figs = [];
    // Match each minifig-card div with data attributes
    const cardRegex = /<div\s+class="minifig-card"\s+data-id="([^"]+)"\s+data-price="([^"]+)"\s+data-build="(\d+)"\s+data-parts="([^"]+)"\s+data-times-sold="([^"]+)"\s+data-parts-count="(\d+)">/g;
    let match;
    while ((match = cardRegex.exec(html)) !== null) {
        figs.push({
            id: match[1],
            avgSoldPrice: parseFloat(match[2]),
            buildOrder: parseInt(match[3]),
            partNos: match[4].split(','),
            timesSold: parseInt(match[5]),
            partsCount: parseInt(match[6]),
        });
    }
    // Extract part colors from the HTML for each fig
    for (const fig of figs) {
        fig.partColors = [];
        // Find the section for this fig and extract colors
        const figStart = html.indexOf(`data-id="${fig.id}"`);
        const figEnd = html.indexOf('</div>\n        </div>\n        \n        \n', figStart);
        const figHtml = html.substring(figStart, figEnd > figStart ? figEnd : figStart + 5000);
        const colorRegex = /<span class="part-color">([^<]+)<\/span>/g;
        let cm;
        while ((cm = colorRegex.exec(figHtml)) !== null) {
            fig.partColors.push(cm[1]);
        }
    }
    return figs.slice(0, count);
}

// ==========================================================
// BrickLink color name -> color ID mapping
// ==========================================================
async function getColorMap() {
    const colors = await makeRequest('/colors');
    const map = {};
    for (const c of colors) {
        map[c.color_name.toLowerCase()] = c.color_id;
    }
    return map;
}

// ==========================================================
// Get our full PART inventory
// ==========================================================
async function getFullPartInventory() {
    console.log('  Fetching full part inventory...');
    const inventory = await makeRequest('/inventories?item_type=PART');
    console.log(`  Got ${inventory.length} part lots`);
    return inventory;
}

// ==========================================================
// Look up a specific part in our inventory by part_no + color_id
// ==========================================================
function findPartInInventory(inventory, partNo, colorId) {
    return inventory.filter(lot =>
        lot.item.no === partNo && lot.color_id === colorId
    );
}

// ==========================================================
// Get minifig subsets (parts list with color IDs)
// ==========================================================
async function getMinifigParts(figId) {
    const subsets = await makeRequest(`/items/minifig/${figId}/subsets`);
    const parts = [];
    for (const s of subsets) {
        const entry = s.entries[0];
        if (entry && !entry.is_alternate) {
            parts.push({
                no: entry.item.no,
                name: entry.item.name,
                type: entry.item.type,
                colorId: entry.color_id,
                qty: entry.quantity,
            });
        }
    }
    return parts;
}

// ==========================================================
// Get sold price guide for a minifig
// ==========================================================
async function getMinifigSoldPrices(figId) {
    try {
        const data = await makeRequest(`/items/minifig/${figId}/price?guide_type=sold&new_or_used=U`);
        return {
            avgPrice: parseFloat(data.avg_price),
            minPrice: parseFloat(data.min_price),
            maxPrice: parseFloat(data.max_price),
            totalSold: data.total_quantity,
            unitSold: data.unit_quantity,
        };
    } catch (e) {
        return null;
    }
}

// ==========================================================
// Get sold price guide for a part (for velocity)
// ==========================================================
async function getPartSoldInfo(partNo, colorId) {
    try {
        const data = await makeRequest(`/items/part/${partNo}/price?guide_type=sold&new_or_used=U&color_id=${colorId}`);
        return {
            avgPrice: parseFloat(data.avg_price),
            totalSold: data.total_quantity,
            unitSold: data.unit_quantity,
        };
    } catch (e) {
        return { avgPrice: 0, totalSold: 0, unitSold: 0 };
    }
}

// ==========================================================
// Main analysis
// ==========================================================
async function main() {
    const count = parseInt(process.argv[2]) || 25;
    const reportPath = 'fig_finder/minifig_parts_list.html';

    if (!fs.existsSync(reportPath)) {
        console.error('FigFinder report not found at', reportPath);
        process.exit(1);
    }

    console.log(`\nBUILD OR NOT TO BUILD - Analyzing top ${count} minifigures\n`);
    console.log('Step 1: Parsing FigFinder report...');
    const figs = parseFigFinderReport(reportPath, count);
    console.log(`  Found ${figs.length} minifigures to analyze`);

    console.log('\nStep 2: Fetching color mapping...');
    const colorMap = await getColorMap();
    await sleep(250);

    console.log('\nStep 3: Fetching full store inventory...');
    const inventory = await getFullPartInventory();
    await sleep(250);

    console.log(`\nStep 4: Analyzing ${figs.length} minifigures...`);
    const results = [];

    for (let i = 0; i < figs.length; i++) {
        const fig = figs[i];
        console.log(`  [${i + 1}/${figs.length}] ${fig.id} (avg $${fig.avgSoldPrice.toFixed(2)})...`);

        // Get the official parts list with color IDs from BrickLink
        const parts = await getMinifigParts(fig.id);
        await sleep(250);

        // Get fresh sold data for the assembled fig
        const figSold = await getMinifigSoldPrices(fig.id);
        await sleep(250);

        // For each part, find it in our inventory and get its cheapest price
        let totalPartsValue = 0;
        let allPartsInStock = true;
        const partDetails = [];

        for (const part of parts) {
            const lots = findPartInInventory(inventory, part.no, part.colorId);
            const colorName = lots.length > 0 ? lots[0].color_name : (Object.entries(colorMap).find(([, id]) => id === part.colorId)?.[0] || `color ${part.colorId}`);

            let cheapestPrice = null;
            let totalQty = 0;
            let lotCount = lots.length;

            if (lots.length > 0) {
                cheapestPrice = Math.min(...lots.map(l => parseFloat(l.unit_price)));
                totalQty = lots.reduce((s, l) => s + l.quantity, 0);
                totalPartsValue += cheapestPrice * part.qty;
            } else {
                allPartsInStock = false;
            }

            // Get part sold velocity (brief - just summary stats)
            const partSold = await getPartSoldInfo(part.no, part.colorId);
            await sleep(250);

            partDetails.push({
                no: part.no,
                name: (part.name || '').replace(/&#40;/g, '(').replace(/&#41;/g, ')').replace(/&amp;/g, '&'),
                colorId: part.colorId,
                colorName: colorName,
                qty: part.qty,
                ourPrice: cheapestPrice,
                ourQty: totalQty,
                ourLots: lotCount,
                avgSoldPrice: partSold.avgPrice,
                partsSold6mo: partSold.totalSold,
                partSaleCount: partSold.unitSold,
            });
        }

        const assembledPrice = figSold ? figSold.avgPrice : fig.avgSoldPrice;
        const diff = totalPartsValue - assembledPrice;
        const verdict = !allPartsInStock ? 'MISSING_PARTS' :
            diff > 2 ? 'KEEP_AS_PARTS' :
            diff < -2 ? 'BUILD_IT' :
            'TOSS_UP';

        results.push({
            id: fig.id,
            buildOrder: fig.buildOrder,
            assembledPrice: assembledPrice,
            assembledSold6mo: figSold ? figSold.totalSold : fig.timesSold,
            assembledSaleCount: figSold ? figSold.unitSold : fig.timesSold,
            totalPartsValue: totalPartsValue,
            diff: diff,
            diffPct: assembledPrice > 0 ? ((diff / assembledPrice) * 100) : 0,
            verdict: verdict,
            allPartsInStock: allPartsInStock,
            parts: partDetails,
        });

        console.log(`    Assembled: $${assembledPrice.toFixed(2)} | Parts: $${totalPartsValue.toFixed(2)} | ${verdict}`);
    }

    console.log('\nStep 5: Generating report...');
    generateReport(results);
    console.log('Done!');
}

// ==========================================================
// HTML Report Generation
// ==========================================================
function generateReport(results) {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

    const buildCount = results.filter(r => r.verdict === 'BUILD_IT').length;
    const keepCount = results.filter(r => r.verdict === 'KEEP_AS_PARTS').length;
    const tossCount = results.filter(r => r.verdict === 'TOSS_UP').length;
    const missingCount = results.filter(r => r.verdict === 'MISSING_PARTS').length;

    const totalAssembled = results.filter(r => r.verdict === 'BUILD_IT').reduce((s, r) => s + r.assembledPrice, 0);
    const totalPartsKept = results.filter(r => r.verdict === 'KEEP_AS_PARTS').reduce((s, r) => s + r.totalPartsValue, 0);

    const verdictClass = {
        BUILD_IT: 'build',
        KEEP_AS_PARTS: 'parts',
        TOSS_UP: 'toss',
        MISSING_PARTS: 'missing',
    };
    const verdictLabel = {
        BUILD_IT: 'BUILD IT',
        KEEP_AS_PARTS: 'SELL AS PARTS',
        TOSS_UP: 'TOSS-UP',
        MISSING_PARTS: 'MISSING PARTS',
    };
    const verdictIcon = {
        BUILD_IT: '&#9989;',
        KEEP_AS_PARTS: '&#10060;',
        TOSS_UP: '&#129300;',
        MISSING_PARTS: '&#10067;',
    };

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Build or Not to Build - Minifig Analysis</title>
<style>
  :root {
    --lego-red: #c91a09;
    --lego-yellow: #f5cd2f;
    --lego-blue: #0055bf;
    --lego-green: #237841;
    --bg: #f8f9fa;
    --card-bg: #ffffff;
    --border: #dee2e6;
    --text: #212529;
    --text-muted: #6c757d;
    --shadow: 0 2px 8px rgba(0,0,0,0.08);
    --build-bg: #d4edda; --build-border: #28a745; --build-text: #155724;
    --parts-bg: #f8d7da; --parts-border: #dc3545; --parts-text: #721c24;
    --toss-bg: #fff3cd; --toss-border: #ffc107; --toss-text: #856404;
    --missing-bg: #e2e3e5; --missing-border: #6c757d; --missing-text: #383d41;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: var(--bg); color: var(--text); }

  .header {
    background: linear-gradient(135deg, var(--lego-red), #a01507);
    color: white; padding: 28px 32px; text-align: center;
  }
  .header h1 { font-size: 1.8rem; margin-bottom: 6px; }
  .header p { opacity: 0.9; font-size: 0.95rem; }

  .summary-bar {
    display: flex; justify-content: center; gap: 24px;
    background: white; padding: 16px 24px;
    border-bottom: 2px solid var(--lego-yellow); flex-wrap: wrap;
  }
  .stat { text-align: center; min-width: 100px; }
  .stat .num { font-size: 1.5rem; font-weight: 700; }
  .stat .label { font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px; }
  .stat.build .num { color: var(--build-text); }
  .stat.parts .num { color: var(--parts-text); }
  .stat.toss .num { color: var(--toss-text); }

  .container { max-width: 1000px; margin: 24px auto; padding: 0 16px; }

  .legend {
    display: flex; gap: 16px; flex-wrap: wrap;
    margin-bottom: 20px; justify-content: center;
  }
  .legend-item {
    display: flex; align-items: center; gap: 6px;
    font-size: 0.85rem; padding: 6px 12px;
    border-radius: 6px;
  }
  .legend-item.build { background: var(--build-bg); color: var(--build-text); }
  .legend-item.parts { background: var(--parts-bg); color: var(--parts-text); }
  .legend-item.toss { background: var(--toss-bg); color: var(--toss-text); }
  .legend-item.missing { background: var(--missing-bg); color: var(--missing-text); }

  .fig-card {
    background: var(--card-bg); border-radius: 12px;
    box-shadow: var(--shadow); margin-bottom: 20px;
    overflow: hidden; border: 1px solid var(--border);
  }
  .fig-hero {
    display: flex; align-items: center; gap: 16px;
    padding: 16px 20px; cursor: pointer;
  }
  .fig-hero:hover { background: #fafbfc; }
  .fig-hero img {
    width: 80px; height: 80px; object-fit: contain;
    border-radius: 8px; background: white;
    border: 1px solid var(--border); padding: 2px;
  }
  .fig-info { flex: 1; }
  .fig-info h3 { font-size: 1rem; margin-bottom: 2px; }
  .fig-info h3 a { color: var(--text); text-decoration: none; }
  .fig-info h3 a:hover { color: var(--lego-blue); text-decoration: underline; }
  .fig-info .fig-meta { font-size: 0.8rem; color: var(--text-muted); }

  .fig-comparison {
    display: flex; gap: 12px; align-items: center; text-align: center;
  }
  .price-box {
    padding: 8px 14px; border-radius: 8px; min-width: 90px;
  }
  .price-box .price-label { font-size: 0.65rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.7; }
  .price-box .price-val { font-size: 1.1rem; font-weight: 700; }
  .price-box.assembled { background: #e7f3ff; color: var(--lego-blue); }
  .price-box.parts-val { background: #fff8e1; color: #e65100; }

  .vs-label { font-size: 0.75rem; color: var(--text-muted); font-weight: 700; }

  .verdict-badge {
    padding: 6px 14px; border-radius: 20px;
    font-size: 0.8rem; font-weight: 700;
    white-space: nowrap; text-align: center; min-width: 120px;
  }
  .verdict-badge.build { background: var(--build-bg); color: var(--build-text); border: 1px solid var(--build-border); }
  .verdict-badge.parts { background: var(--parts-bg); color: var(--parts-text); border: 1px solid var(--parts-border); }
  .verdict-badge.toss { background: var(--toss-bg); color: var(--toss-text); border: 1px solid var(--toss-border); }
  .verdict-badge.missing { background: var(--missing-bg); color: var(--missing-text); border: 1px solid var(--missing-border); }

  .diff-line {
    font-size: 0.8rem; font-weight: 600; margin-top: 4px;
  }
  .diff-line.positive { color: var(--parts-text); }
  .diff-line.negative { color: var(--build-text); }

  .parts-detail {
    display: none; border-top: 1px solid var(--border);
  }
  .parts-detail.open { display: block; }
  .parts-table { width: 100%; border-collapse: collapse; }
  .parts-table th {
    background: #f1f3f5; padding: 6px 10px;
    font-size: 0.7rem; text-transform: uppercase;
    letter-spacing: 0.5px; color: var(--text-muted);
    text-align: left; border-bottom: 1px solid var(--border);
  }
  .parts-table td {
    padding: 8px 10px; border-bottom: 1px solid #f1f3f5;
    font-size: 0.85rem;
  }
  .parts-table tr:last-child td { border-bottom: none; }
  .parts-table .no-stock { color: var(--lego-red); font-style: italic; }
  .parts-table .hot { color: var(--lego-green); font-weight: 600; }
  .parts-table .slow { color: var(--text-muted); }

  .toggle-arrow { font-size: 0.7rem; color: var(--lego-blue); margin-left: 4px; }

  .footer {
    text-align: center; padding: 24px;
    color: var(--text-muted); font-size: 0.8rem;
  }

  @media print {
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { background: white; font-size: 10pt; }
    .header { padding: 12px; background: white !important; color: black !important; border-bottom: 3px solid #333; }
    .header h1 { color: black; font-size: 1.3rem; }
    .header p { color: #555; }
    .container { max-width: 100%; margin: 8px 0; padding: 0; }
    .fig-card { break-inside: avoid; page-break-inside: avoid; box-shadow: none; border: 1px solid #999; margin-bottom: 10px; }
    .fig-hero img { width: 60px; height: 60px; }
    .parts-detail { display: block !important; }
    .toggle-arrow { display: none; }
    .footer { display: none; }
  }
</style>
</head>
<body>

<div class="header">
  <h1>Build or Not to Build?</h1>
  <p>Minifig Assembly Analysis &mdash; ${dateStr}</p>
</div>

<div class="summary-bar">
  <div class="stat build"><div class="num">${buildCount}</div><div class="label">Worth Building</div></div>
  <div class="stat parts"><div class="num">${keepCount}</div><div class="label">Keep as Parts</div></div>
  <div class="stat toss"><div class="num">${tossCount}</div><div class="label">Toss-Up</div></div>
  <div class="stat"><div class="num">${missingCount}</div><div class="label">Missing Parts</div></div>
  <div class="stat"><div class="num">${results.length}</div><div class="label">Analyzed</div></div>
</div>

<div class="container">
  <div class="legend">
    <div class="legend-item build">&#9989; BUILD IT &mdash; assembled fig sells for more than parts</div>
    <div class="legend-item parts">&#10060; SELL AS PARTS &mdash; parts are worth more individually</div>
    <div class="legend-item toss">&#129300; TOSS-UP &mdash; within $2, could go either way</div>
  </div>

${results.map((r, i) => {
    const vc = verdictClass[r.verdict];
    const vl = verdictLabel[r.verdict];
    const vi = verdictIcon[r.verdict];
    const diffSign = r.diff >= 0 ? '+' : '';
    const diffClass = r.diff >= 0 ? 'positive' : 'negative';
    const diffExplain = r.diff >= 0
        ? `Parts worth $${r.diff.toFixed(2)} MORE than assembled`
        : `Assembled worth $${Math.abs(r.diff).toFixed(2)} MORE than parts`;

    return `
  <div class="fig-card">
    <div class="fig-hero" onclick="toggleParts(${i})">
      <img src="https://img.bricklink.com/ItemImage/MN/0/${r.id}.png" alt="${r.id}">
      <div class="fig-info">
        <h3><a href="https://www.bricklink.com/v2/catalog/catalogitem.page?M=${r.id}" target="_blank">${r.id}</a> <span class="toggle-arrow" id="arrow-${i}">&#9660; parts</span></h3>
        <div class="fig-meta">${r.parts.length} parts &middot; ${r.assembledSold6mo} sold (6mo) &middot; #${r.buildOrder} on FigFinder</div>
      </div>
      <div class="fig-comparison">
        <div class="price-box assembled">
          <div class="price-label">Assembled</div>
          <div class="price-val">$${r.assembledPrice.toFixed(2)}</div>
        </div>
        <div class="vs-label">vs</div>
        <div class="price-box parts-val">
          <div class="price-label">Parts Total</div>
          <div class="price-val">$${r.totalPartsValue.toFixed(2)}</div>
        </div>
      </div>
      <div>
        <div class="verdict-badge ${vc}">${vi} ${vl}</div>
        <div class="diff-line ${diffClass}">${diffExplain}</div>
      </div>
    </div>
    <div class="parts-detail" id="parts-${i}">
      <table class="parts-table">
        <thead><tr>
          <th>Part</th><th>Color</th><th>Our Price</th><th>Avg Sold</th><th>Our Qty</th><th>6mo Sales</th><th>Velocity</th>
        </tr></thead>
        <tbody>
${r.parts.map(p => {
    const velocity = p.partsSold6mo >= 500 ? 'hot' : p.partsSold6mo >= 100 ? '' : 'slow';
    const velocityLabel = p.partsSold6mo >= 500 ? 'Hot' : p.partsSold6mo >= 100 ? 'Moderate' : p.partsSold6mo > 0 ? 'Slow' : 'No data';
    const priceStr = p.ourPrice !== null ? `$${p.ourPrice.toFixed(2)}` : '<span class="no-stock">Not in stock</span>';
    const avgStr = p.avgSoldPrice > 0 ? `$${p.avgSoldPrice.toFixed(2)}` : '-';
    return `          <tr>
            <td>${p.no}<br><small style="color:var(--text-muted)">${p.name.substring(0, 50)}${p.name.length > 50 ? '...' : ''}</small></td>
            <td>${p.colorName}</td>
            <td>${priceStr}</td>
            <td>${avgStr}</td>
            <td>${p.ourQty > 0 ? p.ourQty : '-'}</td>
            <td>${p.partsSold6mo > 0 ? p.partsSold6mo + ' pcs' : '-'}</td>
            <td class="${velocity}">${velocityLabel}</td>
          </tr>`;
}).join('\n')}
        </tbody>
      </table>
    </div>
  </div>`;
}).join('\n')}

</div>

<div class="footer">
  Generated ${dateStr}<br>
  <small>Prices based on 6-month BrickLink sold averages &amp; current store inventory (cheapest lot per part)</small>
</div>

<script>
function toggleParts(i) {
  const el = document.getElementById('parts-' + i);
  const arrow = document.getElementById('arrow-' + i);
  el.classList.toggle('open');
  arrow.innerHTML = el.classList.contains('open') ? '&#9650; parts' : '&#9660; parts';
}
</script>

</body>
</html>`;

    const outPath = 'reports/build_or_not_to_build.html';
    fs.writeFileSync(outPath, html);
    console.log(`  Report saved to ${outPath}`);
    return outPath;
}

main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});
