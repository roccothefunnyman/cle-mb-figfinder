/**
 * DISMANTLE OR KEEP? — Minifig Teardown Analysis
 * ================================================
 * Analyzes assembled minifigs in your BrickLink inventory to determine
 * whether they're worth more as a whole figure or broken down into parts.
 *
 * Usage: node scripts/reports/dismantle-or-keep-report.js [inventory.xml]
 *   inventory.xml = path to BrickLink inventory XML (default: inventory.xml)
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
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}"`).join(', ');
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
// Parse BrickLink inventory XML for MINIFIG items
// ==========================================================
function parseInventoryXml(filePath) {
    const xml = fs.readFileSync(filePath, 'utf8');
    const minifigs = [];
    // Match each <ITEM> block
    const itemRegex = /<ITEM>([\s\S]*?)<\/ITEM>/g;
    let match;
    while ((match = itemRegex.exec(xml)) !== null) {
        const block = match[1];
        const type = (block.match(/<ITEMTYPE>([^<]+)<\/ITEMTYPE>/) || [])[1];
        if (type !== 'M') continue; // Only minifigs

        const id = (block.match(/<ITEMID>([^<]+)<\/ITEMID>/) || [])[1];
        const qty = parseInt((block.match(/<QTY>([^<]+)<\/QTY>/) || [])[1] || '0');
        const price = parseFloat((block.match(/<PRICE>([^<]+)<\/PRICE>/) || [])[1] || '0');
        const condition = (block.match(/<CONDITION>([^<]+)<\/CONDITION>/) || [])[1] || 'U';
        const remarks = (block.match(/<REMARKS>([^<]*)<\/REMARKS>/) || [])[1] || '';

        if (qty > 0 && id) {
            minifigs.push({ id, qty, price, condition, remarks });
        }
    }
    return minifigs;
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
async function getMinifigSoldPrices(figId, condition) {
    try {
        const nou = condition === 'N' ? 'N' : 'U';
        const data = await makeRequest(`/items/minifig/${figId}/price?guide_type=sold&new_or_used=${nou}`);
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
// Get sold price guide for a part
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
// Get catalog info for minifig name
// ==========================================================
async function getMinifigName(figId) {
    try {
        const data = await makeRequest(`/items/minifig/${figId}`);
        return data.name || figId;
    } catch (e) {
        return figId;
    }
}

// ==========================================================
// Scoring & Verdict
// ==========================================================
function calculateVerdict(figPrice, partsTotal, figVelocity, avgPartVelocity) {
    if (figPrice <= 0 && partsTotal <= 0) return { verdict: 'TOSS_UP', score: 50, pctIncrease: 0 };

    // What % more are the parts worth vs the assembled fig?
    const pctIncrease = figPrice > 0 ? ((partsTotal - figPrice) / figPrice) * 100 : (partsTotal > 0 ? 100 : 0);

    // Velocity factor: do parts sell faster than the fig?
    const velRatio = figVelocity > 0 ? (avgPartVelocity / figVelocity) : (avgPartVelocity > 0 ? 2 : 1);

    // Score uses % increase as primary driver, velocity as secondary
    const score = 100 + (pctIncrease * 0.7) + ((velRatio - 1) * 30 * 0.3);

    // Only recommend DISMANTLE if parts are worth 50%+ more than the fig
    let verdict;
    if (pctIncrease >= 50) verdict = 'DISMANTLE';
    else if (pctIncrease >= 25) verdict = 'LEAN_DISMANTLE';
    else if (pctIncrease >= -25) verdict = 'TOSS_UP';
    else if (pctIncrease >= -50) verdict = 'LEAN_KEEP';
    else verdict = 'KEEP_WHOLE';

    return { verdict, score: Math.round(score * 10) / 10, pctIncrease: Math.round(pctIncrease) };
}

// ==========================================================
// Main analysis
// ==========================================================
async function main() {
    const inventoryPath = process.argv[2] || 'inventory.xml';

    if (!fs.existsSync(inventoryPath)) {
        console.error('Inventory file not found:', inventoryPath);
        console.error('Usage: node scripts/reports/dismantle-or-keep-report.js [path/to/inventory.xml]');
        process.exit(1);
    }

    console.log('\nDISMANTLE OR KEEP? — Minifig Teardown Analysis\n');
    console.log('Step 1: Parsing inventory XML...');
    const minifigs = parseInventoryXml(inventoryPath);
    console.log(`  Found ${minifigs.length} minifigure lots with qty > 0`);

    console.log('\nStep 2: Fetching color mapping...');
    const colors = await makeRequest('/colors');
    const colorMap = {};
    for (const c of colors) {
        colorMap[c.color_id] = c.color_name;
    }
    await sleep(250);

    console.log(`\nStep 3: Analyzing ${minifigs.length} minifigures...\n`);
    const results = [];
    let errorCount = 0;

    for (let i = 0; i < minifigs.length; i++) {
        const fig = minifigs[i];
        process.stdout.write(`  [${i + 1}/${minifigs.length}] ${fig.id}...`);

        try {
            // Get minifig name
            const figName = await getMinifigName(fig.id);
            await sleep(220);

            // Get sold prices for assembled fig
            const figSold = await getMinifigSoldPrices(fig.id, fig.condition);
            await sleep(220);

            const figPrice = figSold ? figSold.avgPrice : 0;
            const figUnitSold = figSold ? figSold.unitSold : 0;

            // Get parts breakdown
            const parts = await getMinifigParts(fig.id);
            await sleep(220);

            // Get sold info for each part
            let partsTotal = 0;
            let totalPartVelocity = 0;
            let partCount = 0;
            const partDetails = [];

            for (const part of parts) {
                const partSold = await getPartSoldInfo(part.no, part.colorId);
                await sleep(220);

                const lineValue = partSold.avgPrice * part.qty;
                partsTotal += lineValue;
                totalPartVelocity += partSold.unitSold;
                partCount++;

                const colorName = colorMap[part.colorId] || `Color ${part.colorId}`;
                const velocity = partSold.unitSold >= 500 ? 'Hot' :
                    partSold.unitSold >= 100 ? 'Moderate' :
                    partSold.unitSold > 0 ? 'Slow' : 'No data';

                partDetails.push({
                    no: part.no,
                    name: (part.name || '').replace(/&#40;/g, '(').replace(/&#41;/g, ')').replace(/&amp;/g, '&'),
                    colorName,
                    qty: part.qty,
                    avgSold: partSold.avgPrice,
                    lineValue,
                    unitSold: partSold.unitSold,
                    velocity,
                });
            }

            const avgPartVelocity = partCount > 0 ? Math.round(totalPartVelocity / partCount) : 0;
            const { verdict, score, pctIncrease } = calculateVerdict(figPrice, partsTotal, figUnitSold, avgPartVelocity);
            const diff = partsTotal - figPrice;

            results.push({
                id: fig.id,
                name: figName,
                qty: fig.qty,
                condition: fig.condition === 'N' ? 'New' : 'Used',
                listPrice: fig.price,
                figPrice,
                figUnitSold,
                partsTotal,
                diff,
                pctIncrease,
                score,
                verdict,
                avgPartVelocity,
                parts: partDetails,
            });

            console.log(` $${figPrice.toFixed(2)} vs $${partsTotal.toFixed(2)} => ${verdict} (${pctIncrease > 0 ? '+' : ''}${pctIncrease}%)`);
        } catch (err) {
            errorCount++;
            console.log(` ERROR: ${err.message}`);
        }
    }

    // Sort by score descending (dismantle candidates first)
    results.sort((a, b) => b.score - a.score);

    console.log(`\nStep 4: Generating report... (${errorCount} errors)`);
    const outPath = generateReport(results);
    console.log(`\nDone! Report saved to ${outPath}`);
    console.log(`  ${results.filter(r => r.verdict === 'DISMANTLE').length} DISMANTLE`);
    console.log(`  ${results.filter(r => r.verdict === 'LEAN_DISMANTLE').length} LEAN DISMANTLE`);
    console.log(`  ${results.filter(r => r.verdict === 'TOSS_UP').length} TOSS-UP`);
    console.log(`  ${results.filter(r => r.verdict === 'LEAN_KEEP').length} LEAN KEEP`);
    console.log(`  ${results.filter(r => r.verdict === 'KEEP_WHOLE').length} KEEP WHOLE`);
}

// ==========================================================
// HTML Report Generation
// ==========================================================
function generateReport(results) {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

    const counts = {
        DISMANTLE: results.filter(r => r.verdict === 'DISMANTLE').length,
        LEAN_DISMANTLE: results.filter(r => r.verdict === 'LEAN_DISMANTLE').length,
        TOSS_UP: results.filter(r => r.verdict === 'TOSS_UP').length,
        LEAN_KEEP: results.filter(r => r.verdict === 'LEAN_KEEP').length,
        KEEP_WHOLE: results.filter(r => r.verdict === 'KEEP_WHOLE').length,
    };

    const verdictBadgeClass = {
        DISMANTLE: 'dismantle', LEAN_DISMANTLE: 'lean-dismantle',
        TOSS_UP: 'tossup', LEAN_KEEP: 'lean-keep', KEEP_WHOLE: 'keep',
    };
    const verdictLabels = {
        DISMANTLE: 'DISMANTLE', LEAN_DISMANTLE: 'LEAN DISMANTLE',
        TOSS_UP: 'TOSS-UP', LEAN_KEEP: 'LEAN KEEP', KEEP_WHOLE: 'KEEP WHOLE',
    };
    const verdictIcons = {
        DISMANTLE: '&#128296;', LEAN_DISMANTLE: '&#8599;',
        TOSS_UP: '&#129300;', LEAN_KEEP: '&#8600;', KEEP_WHOLE: '&#9989;',
    };

    function escHtml(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    const cards = results.map((r, i) => {
        const vc = verdictBadgeClass[r.verdict];
        const vl = verdictLabels[r.verdict];
        const vi = verdictIcons[r.verdict];
        const diffAbs = Math.abs(r.diff).toFixed(2);
        const pctSign = r.pctIncrease >= 0 ? '+' : '';
        const diffText = r.diff >= 0
            ? `Parts worth $${diffAbs} more (${pctSign}${r.pctIncrease}%)`
            : `Fig worth $${diffAbs} more (${pctSign}${r.pctIncrease}%)`;
        const diffClass = r.diff >= 0 ? 'pos' : 'neg';

        const velocityLabel = r.figUnitSold >= 500 ? 'Hot' :
            r.figUnitSold >= 100 ? 'Moderate' :
            r.figUnitSold > 0 ? 'Slow' : 'N/A';

        const partsRows = r.parts.map(p => {
            const velClass = p.velocity === 'Hot' ? 'hot' : p.velocity === 'Slow' ? 'cold' : '';
            return `          <tr>
            <td>${escHtml(p.no)}</td>
            <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(p.name)}</td>
            <td>${escHtml(p.colorName)}</td>
            <td>${p.qty}</td>
            <td>${p.avgSold > 0 ? '$' + p.avgSold.toFixed(2) : '-'}</td>
            <td>${p.lineValue > 0 ? '$' + p.lineValue.toFixed(2) : '-'}</td>
            <td>${p.unitSold > 0 ? p.unitSold : '-'}</td>
            <td class="${velClass}">${p.velocity}</td>
          </tr>`;
        }).join('\n');

        return `
  <div class="fig-card" data-verdict="${r.verdict}" data-score="${r.score}" data-pct="${r.pctIncrease}" data-diff="${r.diff.toFixed(2)}" data-fig-price="${r.figPrice.toFixed(2)}" data-parts-total="${r.partsTotal.toFixed(2)}" data-id="${escHtml(r.id)}" data-name="${escHtml(r.name.toLowerCase())}">
    <div class="fig-hero" onclick="toggleParts(${i})">
      <img class="fig-img" src="https://img.bricklink.com/ItemImage/MN/0/${r.id}.png" alt="${escHtml(r.id)}" onerror="this.src='https://img.bricklink.com/ItemImage/MN/0/default.png'">
      <div class="fig-info">
        <div class="fig-id">
          <a href="https://www.bricklink.com/v2/catalog/catalogitem.page?M=${r.id}" target="_blank" onclick="event.stopPropagation()">${escHtml(r.id)}</a>
          <span class="toggle-hint" id="arrow-${i}">&#9660; parts</span>
        </div>
        <div class="fig-name">${escHtml(r.name)}</div>
        <div class="fig-meta">${r.parts.length} parts &middot; Qty in stock: ${r.qty} &middot; Condition: ${r.condition}</div>
      </div>
      <div class="velocity-comparison">
        <div class="vbox fig-vel">
          <div class="vl">Fig Sold</div>
          <div class="vv">${r.figUnitSold}</div>
        </div>
        <div class="vs">vs</div>
        <div class="vbox parts-vel">
          <div class="vl">Avg Part</div>
          <div class="vv">${r.avgPartVelocity}</div>
        </div>
      </div>
      <div class="price-comparison">
        <div class="pbox assembled">
          <div class="pl">Fig Price</div>
          <div class="pv">$${r.figPrice.toFixed(2)}</div>
        </div>
        <div class="vs">vs</div>
        <div class="pbox parts-sum">
          <div class="pl">Parts Sum</div>
          <div class="pv">$${r.partsTotal.toFixed(2)}</div>
        </div>
      </div>
      <div class="verdict-col">
        <div class="verdict-badge ${vc}">${vi} ${vl}</div>
        <div class="diff-line ${diffClass}">${diffText}</div>
        <div class="score-line">Score: ${r.score}</div>
      </div>
    </div>
    <div class="parts-detail" id="parts-${i}">
      <table class="parts-table">
        <thead>
          <tr>
            <th>Part No</th>
            <th>Name</th>
            <th>Color</th>
            <th>Qty</th>
            <th>Avg Sold</th>
            <th>Line Value</th>
            <th>Units Sold</th>
            <th>Velocity</th>
          </tr>
        </thead>
        <tbody>
${partsRows}
        </tbody>
      </table>
    </div>
  </div>`;
    }).join('\n');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Dismantle or Keep? — Minifig Teardown Analysis</title>
<style>
  :root {
    --red: #c91a09; --yellow: #f5cd2f; --blue: #0055bf; --green: #237841;
    --bg: #f4f5f7; --card: #fff; --border: #dee2e6;
    --text: #212529; --muted: #6c757d;
    --dismantle-bg: #fdecea; --dismantle-border: #c91a09; --dismantle-text: #7f0d03;
    --lean-d-bg: #fff3e0; --lean-d-border: #e65100; --lean-d-text: #7b3000;
    --toss-bg: #fffde7; --toss-border: #f9a825; --toss-text: #6d4c00;
    --lean-k-bg: #e8f5e9; --lean-k-border: #388e3c; --lean-k-text: #1b5e20;
    --keep-bg: #e3f2fd; --keep-border: #0055bf; --keep-text: #003380;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); }

  .header {
    background: linear-gradient(135deg, #1a1a2e, #16213e);
    color: white; padding: 28px 32px; text-align: center;
  }
  .header h1 { font-size: 1.8rem; margin-bottom: 6px; }
  .header p { opacity: 0.75; font-size: 0.9rem; }

  .summary-bar {
    display: flex; justify-content: center; gap: 0;
    background: white; border-bottom: 3px solid var(--yellow); flex-wrap: wrap;
  }
  .stat {
    text-align: center; padding: 16px 24px; flex: 1; min-width: 120px;
    border-right: 1px solid var(--border); cursor: pointer; transition: background 0.15s;
  }
  .stat:last-child { border-right: none; }
  .stat:hover { background: #f8f9fa; }
  .stat.active { background: #f0f4ff; }
  .stat .num { font-size: 1.6rem; font-weight: 700; }
  .stat .lbl { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted); margin-top: 2px; }
  .stat.s-dismantle .num { color: var(--dismantle-text); }
  .stat.s-lean-d .num { color: var(--lean-d-text); }
  .stat.s-toss .num { color: var(--toss-text); }
  .stat.s-lean-k .num { color: var(--lean-k-text); }
  .stat.s-keep .num { color: var(--keep-text); }

  .controls {
    max-width: 1100px; margin: 20px auto 0; padding: 0 16px;
    display: flex; gap: 10px; align-items: center; flex-wrap: wrap;
  }
  .controls input {
    flex: 1; min-width: 200px; padding: 8px 14px; border: 1px solid var(--border);
    border-radius: 8px; font-size: 0.9rem;
  }
  .controls select {
    padding: 8px 12px; border: 1px solid var(--border);
    border-radius: 8px; font-size: 0.9rem; background: white;
  }
  .controls label { font-size: 0.85rem; color: var(--muted); white-space: nowrap; }

  .container { max-width: 1100px; margin: 16px auto 40px; padding: 0 16px; }

  .fig-card {
    background: var(--card); border-radius: 12px; margin-bottom: 14px;
    overflow: hidden; border: 1px solid var(--border);
    box-shadow: 0 2px 6px rgba(0,0,0,0.06);
  }
  .fig-hero {
    display: flex; align-items: center; gap: 14px;
    padding: 14px 18px; cursor: pointer;
  }
  .fig-hero:hover { background: #fafbfc; }

  .fig-img {
    width: 72px; height: 72px; object-fit: contain;
    border-radius: 8px; border: 1px solid var(--border);
    background: #fafafa; padding: 3px; flex-shrink: 0;
  }
  .fig-info { flex: 1; min-width: 0; }
  .fig-info .fig-id { font-weight: 700; font-size: 0.95rem; }
  .fig-info .fig-id a { color: var(--blue); text-decoration: none; }
  .fig-info .fig-id a:hover { text-decoration: underline; }
  .fig-info .fig-name { font-size: 0.82rem; color: var(--muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fig-info .fig-meta { font-size: 0.75rem; color: var(--muted); margin-top: 4px; }

  .price-comparison {
    display: flex; gap: 10px; align-items: center; text-align: center; flex-shrink: 0;
  }
  .pbox { padding: 8px 12px; border-radius: 8px; min-width: 82px; }
  .pbox .pl { font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.4px; opacity: 0.7; }
  .pbox .pv { font-size: 1.05rem; font-weight: 700; }
  .pbox.assembled { background: #e3f2fd; color: var(--blue); }
  .pbox.parts-sum { background: #fff3e0; color: #e65100; }
  .vs { font-size: 0.7rem; color: var(--muted); font-weight: 700; }

  .velocity-comparison {
    display: flex; gap: 8px; align-items: center; text-align: center; flex-shrink: 0;
  }
  .vbox { padding: 6px 10px; border-radius: 8px; min-width: 70px; }
  .vbox .vl { font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.4px; opacity: 0.7; }
  .vbox .vv { font-size: 0.9rem; font-weight: 700; }
  .vbox.fig-vel { background: #f3e5f5; color: #6a1b9a; }
  .vbox.parts-vel { background: #e8f5e9; color: #2e7d32; }

  .verdict-col { flex-shrink: 0; text-align: center; min-width: 130px; }
  .verdict-badge {
    display: inline-block; padding: 6px 12px; border-radius: 20px;
    font-size: 0.78rem; font-weight: 700; border: 1.5px solid;
  }
  .verdict-badge.dismantle { background: var(--dismantle-bg); border-color: var(--dismantle-border); color: var(--dismantle-text); }
  .verdict-badge.lean-dismantle { background: var(--lean-d-bg); border-color: var(--lean-d-border); color: var(--lean-d-text); }
  .verdict-badge.tossup { background: var(--toss-bg); border-color: var(--toss-border); color: var(--toss-text); }
  .verdict-badge.lean-keep { background: var(--lean-k-bg); border-color: var(--lean-k-border); color: var(--lean-k-text); }
  .verdict-badge.keep { background: var(--keep-bg); border-color: var(--keep-border); color: var(--keep-text); }
  .score-line { font-size: 0.72rem; color: var(--muted); margin-top: 4px; }
  .diff-line { font-size: 0.78rem; font-weight: 600; margin-top: 3px; }
  .diff-line.pos { color: var(--dismantle-text); }
  .diff-line.neg { color: var(--keep-text); }

  .parts-detail { display: none; border-top: 1px solid var(--border); }
  .parts-detail.open { display: block; }
  .parts-table { width: 100%; border-collapse: collapse; }
  .parts-table th {
    background: #f1f3f5; padding: 6px 10px;
    font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.4px;
    color: var(--muted); text-align: left; border-bottom: 1px solid var(--border);
  }
  .parts-table td { padding: 7px 10px; border-bottom: 1px solid #f4f5f7; font-size: 0.82rem; }
  .parts-table tr:last-child td { border-bottom: none; }
  .hot { color: #237841; font-weight: 600; }
  .cold { color: var(--muted); font-style: italic; }
  .toggle-hint { font-size: 0.7rem; color: var(--blue); margin-left: 6px; }

  .no-results { text-align: center; padding: 48px; color: var(--muted); font-size: 1rem; display: none; }

  .footer { text-align: center; padding: 24px; color: var(--muted); font-size: 0.8rem; }

  @media (max-width: 700px) {
    .velocity-comparison { display: none; }
    .price-comparison { gap: 6px; }
    .pbox { min-width: 68px; padding: 6px 8px; }
  }
</style>
</head>
<body>

<div class="header">
  <h1>&#128296; Dismantle or Keep?</h1>
  <p>Minifig Teardown Analysis &mdash; ${dateStr} &mdash; ${results.length} minifigs analyzed &mdash; Dismantle = parts worth 50%+ more</p>
</div>

<div class="summary-bar">
  <div class="stat s-dismantle" onclick="filterVerdict('DISMANTLE')">
    <div class="num">${counts.DISMANTLE}</div>
    <div class="lbl">&#128296; Dismantle</div>
  </div>
  <div class="stat s-lean-d" onclick="filterVerdict('LEAN_DISMANTLE')">
    <div class="num">${counts.LEAN_DISMANTLE}</div>
    <div class="lbl">&#8599; Lean Dismantle</div>
  </div>
  <div class="stat s-toss" onclick="filterVerdict('TOSS_UP')">
    <div class="num">${counts.TOSS_UP}</div>
    <div class="lbl">&#129300; Toss-Up</div>
  </div>
  <div class="stat s-lean-k" onclick="filterVerdict('LEAN_KEEP')">
    <div class="num">${counts.LEAN_KEEP}</div>
    <div class="lbl">&#8600; Lean Keep</div>
  </div>
  <div class="stat s-keep" onclick="filterVerdict('KEEP_WHOLE')">
    <div class="num">${counts.KEEP_WHOLE}</div>
    <div class="lbl">&#9989; Keep Whole</div>
  </div>
</div>

<div class="controls">
  <label>Filter:</label>
  <input type="text" id="search" placeholder="Search by ID or name..." oninput="applyFilters()">
  <select id="verdictFilter" onchange="applyFilters()">
    <option value="">All verdicts</option>
    <option value="DISMANTLE">&#128296; Dismantle</option>
    <option value="LEAN_DISMANTLE">&#8599; Lean Dismantle</option>
    <option value="TOSS_UP">&#129300; Toss-Up</option>
    <option value="LEAN_KEEP">&#8600; Lean Keep</option>
    <option value="KEEP_WHOLE">&#9989; Keep Whole</option>
  </select>
  <select id="sortBy" onchange="applyFilters()">
    <option value="pct-desc">Sort: % increase (highest)</option>
    <option value="score">Sort: Score (dismantle first)</option>
    <option value="score-asc">Sort: Score (keep first)</option>
    <option value="diff-desc">Sort: $ diff (highest)</option>
    <option value="fig-price">Sort: Fig price (highest)</option>
    <option value="parts-total">Sort: Parts total (highest)</option>
  </select>
</div>

<div class="container" id="results-container">
${cards}
  <div class="no-results" id="no-results">No minifigs match your filters.</div>
</div>

<div class="footer">
  Generated ${dateStr}<br>
  <small>Prices based on 6-month BrickLink sold averages (used condition)</small>
</div>

<script>
const allCards = Array.from(document.querySelectorAll('.fig-card'));

function toggleParts(i) {
  const el = document.getElementById('parts-' + i);
  const arrow = document.getElementById('arrow-' + i);
  el.classList.toggle('open');
  if (arrow) arrow.textContent = el.classList.contains('open') ? '\\u25B2 parts' : '\\u25BC parts';
}

function filterVerdict(v) {
  document.getElementById('verdictFilter').value = v;
  applyFilters();
}

function applyFilters() {
  const search = document.getElementById('search').value.toLowerCase().trim();
  const verdict = document.getElementById('verdictFilter').value;
  const sortBy = document.getElementById('sortBy').value;

  let visible = allCards.filter(c => {
    const matchV = !verdict || c.dataset.verdict === verdict;
    const matchS = !search || c.dataset.id.includes(search) || c.dataset.name.includes(search);
    return matchV && matchS;
  });

  visible.sort((a, b) => {
    if (sortBy === 'pct-desc') return parseFloat(b.dataset.pct) - parseFloat(a.dataset.pct);
    if (sortBy === 'score') return parseFloat(b.dataset.score) - parseFloat(a.dataset.score);
    if (sortBy === 'score-asc') return parseFloat(a.dataset.score) - parseFloat(b.dataset.score);
    if (sortBy === 'diff-desc') return parseFloat(b.dataset.diff) - parseFloat(a.dataset.diff);
    if (sortBy === 'fig-price') return parseFloat(b.dataset.figPrice) - parseFloat(a.dataset.figPrice);
    if (sortBy === 'parts-total') return parseFloat(b.dataset.partsTotal) - parseFloat(a.dataset.partsTotal);
    return 0;
  });

  const container = document.getElementById('results-container');
  allCards.forEach(c => c.style.display = 'none');
  visible.forEach(c => { c.style.display = 'block'; container.appendChild(c); });

  document.getElementById('no-results').style.display = visible.length === 0 ? 'block' : 'none';
}
</script>

</body>
</html>`;

    const outPath = 'reports/dismantle_or_keep.html';
    fs.writeFileSync(outPath, html);
    return outPath;
}

main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});
