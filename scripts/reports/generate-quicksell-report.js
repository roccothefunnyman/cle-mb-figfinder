const fs = require('fs');
const data = JSON.parse(fs.readFileSync('quick-sell-data.json', 'utf8'));

function decodeHTML(str) {
    return str.replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n))
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
}

// Separate into tiers
const lowerBig = data.filter(r => r.pctChange <= -30);      // Drop 30%+ — definitely sitting unsold
const lowerMod = data.filter(r => r.pctChange > -30 && r.pctChange <= -15); // Drop 15-30% — would help
const lowerSmall = data.filter(r => r.pctChange > -15 && r.pctChange < -8); // Drop 8-15% — minor tweak
const raise = data.filter(r => r.pctChange > 0);             // Underpriced

// Sort each tier by absolute dollar impact (qty * difference)
const byImpact = (a, b) => {
    const impA = Math.abs(a.currentPrice - a.quickSellPrice) * a.qty;
    const impB = Math.abs(b.currentPrice - b.quickSellPrice) * b.qty;
    return impB - impA;
};
lowerBig.sort(byImpact);
lowerMod.sort(byImpact);
lowerSmall.sort(byImpact);
raise.sort(byImpact);

function tierStats(items) {
    const oldVal = items.reduce((s, r) => s + r.currentPrice * r.qty, 0);
    const newVal = items.reduce((s, r) => s + r.quickSellPrice * r.qty, 0);
    const totalQty = items.reduce((s, r) => s + r.qty, 0);
    return { count: items.length, totalQty, oldVal, newVal, diff: newVal - oldVal };
}

const bigStats = tierStats(lowerBig);
const modStats = tierStats(lowerMod);
const smallStats = tierStats(lowerSmall);
const raiseStats = tierStats(raise);
const allStats = tierStats(data);

function makeRow(r) {
    const name = (r.name.length > 50 ? r.name.substring(0, 47) + '...' : r.name);
    const dir = r.pctChange < 0 ? 'down' : 'up';
    const dirClass = dir === 'down' ? 'lower' : 'higher';
    const badgeClass = dir === 'down' ? 'change-down' : 'change-up';
    const dollarImpact = (r.quickSellPrice - r.currentPrice) * r.qty;
    const condClass = r.condition === 'N' ? 'cond-N' : 'cond-U';
    const condLabel = r.condition === 'N' ? 'New' : 'Used';
    const blLink = 'https://www.bricklink.com/v2/catalog/catalogitem.page?M=' + r.itemNo;
    const imgUrl = 'https://img.bricklink.com/M/' + r.itemNo + '.jpg';

    return `<tr data-id="${r.itemNo}-${r.inventoryId}">
        <td class="center"><input type="checkbox" class="row-checkbox"></td>
        <td><div class="item-cell"><img class="item-img" src="${imgUrl}" loading="lazy"><div class="item-info"><div class="item-id"><a href="${blLink}" target="_blank">${r.itemNo}</a></div><div class="item-name" title="${r.name}">${name}</div></div></div></td>
        <td class="center"><span class="cond-badge ${condClass}">${condLabel}</span></td>
        <td class="right">${r.qty}</td>
        <td class="right"><span class="price-old">$${r.currentPrice.toFixed(2)}</span></td>
        <td class="right"><span class="price-new ${dirClass}">$${r.quickSellPrice.toFixed(2)}</span></td>
        <td class="right"><span class="change-badge ${badgeClass}">${r.pctChange > 0 ? '+' : ''}${r.pctChange.toFixed(0)}%</span></td>
        <td class="right impact ${dirClass}">${dollarImpact >= 0 ? '+' : '-'}$${Math.abs(dollarImpact).toFixed(2)}</td>
        <td class="right market-info">${r.soldAvg ? '$' + r.soldAvg.toFixed(2) : '—'}</td>
        <td class="right market-info">${r.stockMin ? '$' + r.stockMin.toFixed(2) : '—'}</td>
        <td class="right market-info sold-vol">${r.soldCount || 0}</td>
        <td class="strategy-text">${r.strategyLabel}</td>
        <td class="location">${r.remarks || ''}</td>
    </tr>`;
}

function makeTable(items, label, colorClass, description) {
    if (items.length === 0) return '';
    const stats = tierStats(items);
    const rows = items.map(makeRow).join('\n');

    return `
    <div class="section-title">
        <h2>${label}</h2>
        <span class="badge ${colorClass}">${stats.count} lots / ${stats.totalQty} figs</span>
        <span class="section-desc">${description}</span>
    </div>
    <div class="table-container">
    <table>
    <thead><tr>
        <th style="width:30px"></th>
        <th>Item</th>
        <th>Cond</th>
        <th class="right">Qty</th>
        <th class="right">Current</th>
        <th class="right">Change To</th>
        <th class="right">%</th>
        <th class="right">$ Impact</th>
        <th class="right">Avg Sold</th>
        <th class="right">Cheapest</th>
        <th class="right">Vol (6mo)</th>
        <th>Why</th>
        <th>Loc</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
        <td></td><td><strong>Subtotal</strong></td><td></td>
        <td class="right"><strong>${stats.totalQty}</strong></td>
        <td class="right"><strong>$${stats.oldVal.toFixed(2)}</strong></td>
        <td class="right"><strong>$${stats.newVal.toFixed(2)}</strong></td>
        <td></td>
        <td class="right impact ${stats.diff < 0 ? 'lower' : 'higher'}"><strong>${stats.diff >= 0 ? '+' : '-'}$${Math.abs(stats.diff).toFixed(2)}</strong></td>
        <td colspan="5"></td>
    </tr></tfoot>
    </table>
    </div>`;
}

// If you know your total lot count, set it here. Otherwise this just won't show.
const TOTAL_LOTS = parseInt(process.env.TOTAL_LOTS || '0');
const noChangeCount = TOTAL_LOTS > data.length ? TOTAL_LOTS - data.length : 0;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Quick-Sell Pricing Guide</title>
<style>
:root {
    --lego-red: #c91a09;
    --lego-yellow: #f5cd2f;
    --lego-blue: #0055bf;
    --lego-green: #237841;
    --text-primary: #2d2d2d;
    --text-secondary: #666;
    --bg-primary: #ffffff;
    --bg-secondary: #f8f9fa;
    --border-light: #e9ecef;
    --shadow-sm: 0 1px 3px rgba(0,0,0,0.08);
    --shadow-md: 0 4px 12px rgba(0,0,0,0.1);
    --radius-sm: 8px;
    --radius-md: 12px;
    --radius-lg: 16px;
    --action-red: #dc3545;
    --review-yellow: #ffc107;
    --good-green: #28a745;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif; line-height: 1.6; background: var(--bg-secondary); color: var(--text-primary); padding: 24px; }

.header { background: var(--bg-primary); border-radius: var(--radius-lg); padding: 32px; margin-bottom: 24px; box-shadow: var(--shadow-md); position: relative; overflow: hidden; }
.header::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 8px; background: linear-gradient(90deg, var(--lego-red) 0%, var(--lego-red) 25%, var(--lego-yellow) 25%, var(--lego-yellow) 50%, var(--lego-blue) 50%, var(--lego-blue) 75%, var(--lego-green) 75%, var(--lego-green) 100%); }
.header h1 { font-size: 2rem; color: var(--lego-red); margin-bottom: 4px; }
.header-subtitle { color: var(--text-secondary); font-size: 0.95rem; }

.stats-bar { display: flex; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
.stat-card { background: var(--bg-primary); border-radius: var(--radius-md); padding: 20px 24px; flex: 1; min-width: 150px; box-shadow: var(--shadow-sm); text-align: center; }
.stat-label { font-size: 0.75rem; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; }
.stat-value { font-size: 1.6rem; font-weight: 700; margin-top: 4px; }
.stat-card.red { border-bottom: 4px solid var(--action-red); }
.stat-card.orange { border-bottom: 4px solid #fd7e14; }
.stat-card.yellow { border-bottom: 4px solid var(--review-yellow); }
.stat-card.green { border-bottom: 4px solid var(--good-green); }
.stat-card.blue { border-bottom: 4px solid var(--lego-blue); }
.stat-card.dark { background: linear-gradient(135deg, #343a40, #212529); color: white; }
.stat-card.dark .stat-label { color: rgba(255,255,255,0.7); }

.callout { background: var(--bg-primary); border-radius: var(--radius-md); padding: 20px 24px; margin-bottom: 24px; box-shadow: var(--shadow-sm); border-left: 5px solid var(--lego-blue); }
.callout h3 { font-size: 0.95rem; margin-bottom: 8px; }
.callout p { font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 4px; }

.progress-summary { background: var(--bg-primary); border-radius: var(--radius-md); padding: 16px 24px; margin-bottom: 24px; box-shadow: var(--shadow-sm); display: flex; align-items: center; gap: 16px; }
.progress-text { font-weight: 600; white-space: nowrap; min-width: 200px; }
.progress-bar-container { flex: 1; height: 8px; background: #e9ecef; border-radius: 4px; overflow: hidden; }
.progress-bar { height: 100%; background: linear-gradient(90deg, var(--lego-green), #2ecc71); border-radius: 4px; transition: width 0.3s ease; }

.section-title { background: var(--bg-primary); border-radius: var(--radius-md); padding: 16px 24px; margin: 32px 0 12px 0; box-shadow: var(--shadow-sm); display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.section-title h2 { font-size: 1.15rem; }
.badge { padding: 4px 12px; border-radius: 12px; font-size: 0.8rem; font-weight: 700; white-space: nowrap; }
.badge-red { background: #f8d7da; color: #721c24; }
.badge-orange { background: #ffe5cc; color: #8a4500; }
.badge-yellow { background: #fff3cd; color: #856404; }
.badge-green { background: #d4edda; color: #155724; }
.section-desc { color: var(--text-secondary); font-size: 0.85rem; margin-left: auto; }

.table-container { background: var(--bg-primary); border-radius: var(--radius-md); box-shadow: var(--shadow-sm); overflow-x: auto; margin-bottom: 16px; }
table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
thead th { background: linear-gradient(135deg, #fafafa 0%, #f0f0f0 100%); padding: 10px 12px; text-align: left; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-secondary); border-bottom: 2px solid var(--border-light); white-space: nowrap; position: sticky; top: 0; z-index: 1; }
thead th.right { text-align: right; }
tbody tr { border-bottom: 1px solid var(--border-light); transition: background 0.15s; }
tbody tr:hover { background: #f8f9ff; }
tbody tr:last-child { border-bottom: none; }
tbody tr.done { opacity: 0.35; background: #f5f5f5; }
td { padding: 10px 12px; vertical-align: middle; }
td.right { text-align: right; }
td.center { text-align: center; }
tfoot td { padding: 12px; background: linear-gradient(135deg, #fafafa 0%, #f0f0f0 100%); font-weight: 700; border-top: 2px solid var(--border-light); }

.item-cell { display: flex; align-items: center; gap: 8px; }
.item-img { width: 40px; height: 40px; object-fit: contain; background: white; border-radius: 4px; padding: 2px; border: 1px solid var(--border-light); flex-shrink: 0; }
.item-info { min-width: 0; }
.item-id { font-family: 'SF Mono', Monaco, 'Courier New', monospace; font-weight: 700; font-size: 0.82rem; }
.item-id a { color: var(--lego-blue); text-decoration: none; }
.item-id a:hover { text-decoration: underline; }
.item-name { font-size: 0.72rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 200px; }

.cond-badge { padding: 1px 7px; border-radius: 8px; font-size: 0.65rem; font-weight: 700; text-transform: uppercase; }
.cond-N { background: #d4edda; color: #155724; }
.cond-U { background: #fff3cd; color: #856404; }

.price-old { color: var(--text-secondary); text-decoration: line-through; }
.price-new { font-weight: 700; }
.price-new.lower { color: var(--action-red); }
.price-new.higher { color: var(--good-green); }

.change-badge { padding: 2px 7px; border-radius: 8px; font-size: 0.72rem; font-weight: 700; white-space: nowrap; }
.change-down { background: #f8d7da; color: #721c24; }
.change-up { background: #d4edda; color: #155724; }

.impact { font-weight: 700; font-size: 0.82rem; }
.impact.lower { color: var(--action-red); }
.impact.higher { color: var(--good-green); }

.market-info { font-size: 0.78rem; color: var(--text-secondary); }
.sold-vol { font-weight: 600; }
.strategy-text { font-size: 0.72rem; color: var(--text-secondary); max-width: 180px; }
.location { font-size: 0.72rem; color: var(--text-secondary); }

.row-checkbox { width: 18px; height: 18px; cursor: pointer; accent-color: var(--lego-green); }

@media (max-width: 768px) {
    body { padding: 12px; }
    .header { padding: 20px; }
    .header h1 { font-size: 1.5rem; }
    .stats-bar { flex-direction: column; }
    table { min-width: 900px; }
}
@media print {
    .progress-summary { display: none; }
    tbody tr.done { opacity: 1; }
    .row-checkbox { display: none; }
}
</style>
</head>
<body>

<div class="header">
    <h1>Quick-Sell Pricing Guide</h1>
    <p class="header-subtitle">${new Date().toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} &bull; Prices optimized for faster sell-through</p>
</div>

<div class="callout">
    <h3>How these prices were calculated</h3>
    <p><strong>Goal:</strong> Price each item to sell quickly while staying reasonable — not a fire sale.</p>
    <p><strong>Method:</strong> For each item, take 95% of the average actually-sold price (what buyers are really paying). Then check if anyone's already listed cheaper — if so, match them. Uses median as a floor to avoid getting dragged down by bulk/freebie sales.</p>
    <p><strong>${noChangeCount} items</strong> are already well-priced and don't appear in this report.</p>
</div>

<div class="stats-bar">
    <div class="stat-card red">
        <div class="stat-label">Big Drops (30%+)</div>
        <div class="stat-value">${bigStats.count}</div>
    </div>
    <div class="stat-card orange">
        <div class="stat-label">Moderate (15-30%)</div>
        <div class="stat-value">${modStats.count}</div>
    </div>
    <div class="stat-card yellow">
        <div class="stat-label">Small Tweaks (8-15%)</div>
        <div class="stat-value">${smallStats.count}</div>
    </div>
    <div class="stat-card green">
        <div class="stat-label">Raise Price</div>
        <div class="stat-value">${raiseStats.count}</div>
    </div>
    <div class="stat-card dark">
        <div class="stat-label">Net Value Change</div>
        <div class="stat-value" style="color: ${allStats.diff < 0 ? '#ff6b6b' : '#51cf66'};">${allStats.diff >= 0 ? '+' : '-'}$${Math.abs(allStats.diff).toFixed(2)}</div>
    </div>
</div>

<div class="progress-summary">
    <div class="progress-text"><span id="done-count">0</span> of ${data.length} updated</div>
    <div class="progress-bar-container">
        <div class="progress-bar" id="progress-bar" style="width: 0%"></div>
    </div>
</div>

${makeTable(lowerBig, 'Priority: Big Price Drops', 'badge-red', 'These are 30%+ overpriced — most likely to be sitting unsold. Fix these first.')}

${makeTable(lowerMod, 'Moderate Price Drops', 'badge-orange', '15-30% above market. Lowering these will noticeably improve sell-through.')}

${makeTable(raise, 'Raise These Prices', 'badge-green', 'You are leaving money on the table. Raise to match market.')}

${makeTable(lowerSmall, 'Minor Tweaks (Optional)', 'badge-yellow', '8-15% above market. Smaller adjustments — do these if you have time.')}

<script>
const STORAGE_KEY = 'quicksell-done-v2';
function getDone() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { return {}; } }
function saveDone(d) { localStorage.setItem(STORAGE_KEY, JSON.stringify(d)); }
function updateProgress() {
    const done = getDone();
    const total = document.querySelectorAll('.row-checkbox').length;
    const checked = Object.values(done).filter(Boolean).length;
    document.getElementById('done-count').textContent = checked;
    document.getElementById('progress-bar').style.width = (total > 0 ? checked / total * 100 : 0) + '%';
}
const saved = getDone();
document.querySelectorAll('.row-checkbox').forEach((cb, i) => {
    const row = cb.closest('tr');
    const id = row.dataset.id || 'row-' + i;
    if (saved[id]) { cb.checked = true; row.classList.add('done'); }
    cb.addEventListener('change', () => {
        const d = getDone();
        d[id] = cb.checked;
        saveDone(d);
        row.classList.toggle('done', cb.checked);
        updateProgress();
    });
});
updateProgress();
</script>
</body>
</html>`;

fs.writeFileSync('minifig_quicksell_guide_' + new Date().toISOString().split('T')[0] + '.html', html);
console.log('Report generated!');
console.log('');
console.log('Summary:');
console.log('  Big drops (30%+):     ' + bigStats.count + ' lots  |  $' + bigStats.oldVal.toFixed(2) + ' -> $' + bigStats.newVal.toFixed(2) + '  (' + (bigStats.diff >= 0 ? '+' : '') + '$' + bigStats.diff.toFixed(2) + ')');
console.log('  Moderate (15-30%):    ' + modStats.count + ' lots  |  $' + modStats.oldVal.toFixed(2) + ' -> $' + modStats.newVal.toFixed(2) + '  (' + (modStats.diff >= 0 ? '+' : '') + '$' + modStats.diff.toFixed(2) + ')');
console.log('  Small tweaks (8-15%): ' + smallStats.count + ' lots  |  $' + smallStats.oldVal.toFixed(2) + ' -> $' + smallStats.newVal.toFixed(2) + '  (' + (smallStats.diff >= 0 ? '+' : '') + '$' + smallStats.diff.toFixed(2) + ')');
console.log('  Raise price:          ' + raiseStats.count + ' lots  |  $' + raiseStats.oldVal.toFixed(2) + ' -> $' + raiseStats.newVal.toFixed(2) + '  (+$' + (raiseStats.newVal - raiseStats.oldVal).toFixed(2) + ')');
console.log('  ---');
console.log('  Total:                ' + data.length + ' lots  |  $' + allStats.oldVal.toFixed(2) + ' -> $' + allStats.newVal.toFixed(2) + '  (' + (allStats.diff >= 0 ? '+' : '') + '$' + allStats.diff.toFixed(2) + ')');
