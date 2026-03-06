/**
 * Minifig Pricing Update Tool
 *
 * Usage:
 *   node pricing-update.js backup       - Create XML backup of current prices
 *   node pricing-update.js execute      - Apply price changes from quick-sell-data.json
 *   node pricing-update.js rollback     - Restore all prices from backup XML
 *   node pricing-update.js dry-run      - Show what would change without doing it
 */

const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
require('dotenv').config();

function cleanEnv(val) { return val ? val.replace(/^['";]+|['";]+$/g, '').trim() : ''; }
const CK = cleanEnv(process.env.CONSUMER_KEY);
const CS = cleanEnv(process.env.CONSUMER_SECRET);
const AT = cleanEnv(process.env.ACCESS_TOKEN);
const TS = cleanEnv(process.env.TOKEN_SECRET);

function percentEncode(s) { return encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()); }

function apiRequest(method, endpoint, body) {
    return new Promise((resolve, reject) => {
        const baseUrl = 'https://api.bricklink.com/api/store/v1';
        const fullUrl = baseUrl + endpoint;
        const urlParts = new URL(fullUrl);
        const oauthParams = {
            oauth_consumer_key: CK, oauth_token: AT,
            oauth_signature_method: 'HMAC-SHA1',
            oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
            oauth_nonce: crypto.randomBytes(16).toString('hex'),
            oauth_version: '1.0'
        };
        const sorted = Object.keys(oauthParams).sort();
        const paramStr = sorted.map(k => percentEncode(k) + '=' + percentEncode(oauthParams[k])).join('&');
        const base = method.toUpperCase() + '&' + percentEncode(urlParts.protocol + '//' + urlParts.host + urlParts.pathname) + '&' + percentEncode(paramStr);
        const key = percentEncode(CS) + '&' + percentEncode(TS);
        oauthParams.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => percentEncode(k) + '="' + percentEncode(oauthParams[k]) + '"').join(', ');
        const bodyStr = body ? JSON.stringify(body) : '';
        const opts = {
            hostname: urlParts.hostname,
            path: urlParts.pathname,
            method: method.toUpperCase(),
            headers: { 'Authorization': authHeader, 'Content-Type': 'application/json', 'Accept': 'application/json' }
        };
        if (bodyStr) opts.headers['Content-Length'] = Buffer.byteLength(bodyStr);
        const req = https.request(opts, res => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch (e) { resolve({ status: res.statusCode, raw: data }); } });
        });
        req.on('error', reject);
        if (bodyStr) req.write(bodyStr);
        req.end();
    });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function decodeHTML(str) {
    return str.replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n))
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
}

// ============================================================
// BACKUP: Save current prices to XML
// ============================================================
async function doBackup() {
    console.log('Fetching current inventory from BrickLink...');

    // Use GET with query params properly
    function apiGet(endpoint, params) {
        return new Promise((resolve, reject) => {
            const baseUrl = 'https://api.bricklink.com/api/store/v1';
            const fullUrl = baseUrl + endpoint;
            const urlParts = new URL(fullUrl);
            const oauthParams = {
                oauth_consumer_key: CK, oauth_token: AT,
                oauth_signature_method: 'HMAC-SHA1',
                oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
                oauth_nonce: crypto.randomBytes(16).toString('hex'),
                oauth_version: '1.0'
            };
            const allParams = { ...oauthParams, ...params };
            const sorted = Object.keys(allParams).sort();
            const paramStr = sorted.map(k => percentEncode(k) + '=' + percentEncode(allParams[k])).join('&');
            const base = 'GET&' + percentEncode(urlParts.protocol + '//' + urlParts.host + urlParts.pathname) + '&' + percentEncode(paramStr);
            const key = percentEncode(CS) + '&' + percentEncode(TS);
            oauthParams.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
            const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => percentEncode(k) + '="' + percentEncode(oauthParams[k]) + '"').join(', ');
            const qs = Object.keys(params).length ? '?' + Object.entries(params).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&') : '';
            const opts = {
                hostname: urlParts.hostname,
                path: urlParts.pathname + qs,
                method: 'GET',
                headers: { 'Authorization': authHeader, 'Content-Type': 'application/json', 'Accept': 'application/json' }
            };
            const req = https.request(opts, res => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
            });
            req.on('error', reject);
            req.end();
        });
    }

    const allResp = await apiGet('/inventories', { item_type: 'MINIFIG' });
    if (!allResp.data) {
        console.error('Failed to fetch inventory:', allResp.meta);
        return;
    }

    const minifigs = allResp.data;
    console.log(`Found ${minifigs.length} minifigure lots`);

    // Build XML
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<!-- BACKUP: Minifigure prices before quick-sell update -->\n';
    xml += `<!-- Generated: ${new Date().toISOString()} -->\n`;
    xml += `<!-- Total lots: ${minifigs.length} -->\n`;
    xml += '<INVENTORY>\n';

    for (const lot of minifigs) {
        xml += '  <ITEM>\n';
        xml += `    <LOTID>${lot.inventory_id}</LOTID>\n`;
        xml += `    <ITEMID>${lot.item.no}</ITEMID>\n`;
        xml += `    <ITEMTYPE>M</ITEMTYPE>\n`;
        xml += `    <COLOR>${lot.color_id || 0}</COLOR>\n`;
        xml += `    <QTY>${lot.quantity}</QTY>\n`;
        xml += `    <CONDITION>${lot.new_or_used}</CONDITION>\n`;
        xml += `    <PRICE>${parseFloat(lot.unit_price).toFixed(4)}</PRICE>\n`;
        xml += `    <REMARKS>${lot.remarks || ''}</REMARKS>\n`;
        xml += '  </ITEM>\n';
    }

    xml += '</INVENTORY>\n';

    const filename = `price_backup_${new Date().toISOString().replace(/[:.]/g, '-').split('T')[0]}_${Date.now()}.xml`;
    fs.writeFileSync(filename, xml);
    console.log(`\nBackup saved to: ${filename}`);
    console.log(`Contains ${minifigs.length} lots with their current prices.`);
    console.log('Use "node pricing-update.js rollback ' + filename + '" to restore.');
    return filename;
}

// ============================================================
// EXECUTE: Apply price changes
// ============================================================
async function doExecute() {
    const dataFile = 'quick-sell-data.json';
    if (!fs.existsSync(dataFile)) {
        console.error('quick-sell-data.json not found. Run quick-sell-analysis.js first.');
        return;
    }

    const changes = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    console.log(`Loaded ${changes.length} price changes from ${dataFile}`);

    const results = [];
    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        const newPrice = c.quickSellPrice;

        process.stdout.write(`[${i + 1}/${changes.length}] ${c.itemNo} (lot ${c.inventoryId}): $${c.currentPrice.toFixed(2)} -> $${newPrice.toFixed(2)} ... `);

        try {
            const resp = await apiRequest('PUT', `/inventories/${c.inventoryId}`, {
                unit_price: newPrice
            });

            if (resp.body && resp.body.meta && resp.body.meta.code === 200) {
                const confirmedPrice = parseFloat(resp.body.data.unit_price);
                console.log(`OK (confirmed: $${confirmedPrice.toFixed(2)})`);
                results.push({
                    ...c,
                    success: true,
                    confirmedPrice,
                    error: null
                });
                successCount++;
            } else {
                const errMsg = resp.body?.meta?.message || 'Unknown error';
                console.log(`FAILED: ${errMsg}`);
                results.push({
                    ...c,
                    success: false,
                    confirmedPrice: null,
                    error: errMsg
                });
                failCount++;
            }
        } catch (e) {
            console.log(`ERROR: ${e.message}`);
            results.push({
                ...c,
                success: false,
                confirmedPrice: null,
                error: e.message
            });
            failCount++;
        }

        await sleep(200); // Rate limiting
    }

    // Save results
    const resultsFile = `price_update_results_${new Date().toISOString().split('T')[0]}.json`;
    fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));

    console.log('\n========================================');
    console.log(`DONE: ${successCount} succeeded, ${failCount} failed`);
    console.log(`Results saved to: ${resultsFile}`);

    // Generate HTML report
    generateReport(results);

    return results;
}

// ============================================================
// ROLLBACK: Restore prices from backup XML
// ============================================================
async function doRollback(backupFile) {
    if (!backupFile || !fs.existsSync(backupFile)) {
        // Find most recent backup
        const backups = fs.readdirSync('.').filter(f => f.startsWith('price_backup_') && f.endsWith('.xml')).sort();
        if (backups.length === 0) {
            console.error('No backup file found! Run "node pricing-update.js backup" first.');
            return;
        }
        backupFile = backups[backups.length - 1];
        console.log(`Using most recent backup: ${backupFile}`);
    }

    const xml = fs.readFileSync(backupFile, 'utf8');

    // Parse XML to get lot IDs and prices
    const items = [];
    const itemRegex = /<ITEM>\s*<LOTID>(\d+)<\/LOTID>\s*<ITEMID>([^<]+)<\/ITEMID>[\s\S]*?<PRICE>([^<]+)<\/PRICE>[\s\S]*?<\/ITEM>/g;
    let match;
    while ((match = itemRegex.exec(xml)) !== null) {
        items.push({
            lotId: parseInt(match[1]),
            itemNo: match[2],
            price: parseFloat(match[3])
        });
    }

    console.log(`Parsed ${items.length} items from backup`);
    console.log('Rolling back prices...\n');

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        process.stdout.write(`[${i + 1}/${items.length}] ${item.itemNo} (lot ${item.lotId}): restoring to $${item.price.toFixed(2)} ... `);

        try {
            const resp = await apiRequest('PUT', `/inventories/${item.lotId}`, {
                unit_price: item.price
            });

            if (resp.body && resp.body.meta && resp.body.meta.code === 200) {
                console.log('OK');
                successCount++;
            } else {
                const errMsg = resp.body?.meta?.message || 'Unknown error';
                console.log(`FAILED: ${errMsg}`);
                failCount++;
            }
        } catch (e) {
            console.log(`ERROR: ${e.message}`);
            failCount++;
        }

        await sleep(200);
    }

    console.log('\n========================================');
    console.log(`ROLLBACK DONE: ${successCount} restored, ${failCount} failed`);
}

// ============================================================
// DRY RUN: Show what would change
// ============================================================
function doDryRun() {
    const dataFile = 'quick-sell-data.json';
    if (!fs.existsSync(dataFile)) {
        console.error('quick-sell-data.json not found.');
        return;
    }

    const changes = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    const decreases = changes.filter(c => c.pctChange < 0);
    const increases = changes.filter(c => c.pctChange > 0);

    console.log(`\nDRY RUN — ${changes.length} total changes\n`);
    console.log(`  ${decreases.length} prices to LOWER`);
    console.log(`  ${increases.length} prices to RAISE\n`);

    console.log('Top 10 biggest drops:');
    decreases.slice(0, 10).forEach(c => {
        console.log(`  ${c.itemNo.padEnd(12)} $${c.currentPrice.toFixed(2).padStart(7)} -> $${c.quickSellPrice.toFixed(2).padStart(7)}  (${c.pctChange.toFixed(0)}%)  ${c.name.substring(0, 40)}`);
    });

    if (increases.length > 0) {
        console.log('\nTop 10 biggest raises:');
        increases.slice(0, 10).forEach(c => {
            console.log(`  ${c.itemNo.padEnd(12)} $${c.currentPrice.toFixed(2).padStart(7)} -> $${c.quickSellPrice.toFixed(2).padStart(7)}  (+${c.pctChange.toFixed(0)}%)  ${c.name.substring(0, 40)}`);
        });
    }

    const oldTotal = changes.reduce((s, r) => s + r.currentPrice * r.qty, 0);
    const newTotal = changes.reduce((s, r) => s + r.quickSellPrice * r.qty, 0);
    console.log(`\n  Old total value: $${oldTotal.toFixed(2)}`);
    console.log(`  New total value: $${newTotal.toFixed(2)}`);
    console.log(`  Net change:      $${(newTotal - oldTotal).toFixed(2)}`);
}

// ============================================================
// HTML REPORT of changes made
// ============================================================
function generateReport(results) {
    const succeeded = results.filter(r => r.success);
    const failed = results.filter(r => !r.success);
    const decreases = succeeded.filter(r => r.pctChange < 0);
    const increases = succeeded.filter(r => r.pctChange > 0);

    const oldTotal = succeeded.reduce((s, r) => s + r.currentPrice * r.qty, 0);
    const newTotal = succeeded.reduce((s, r) => s + r.quickSellPrice * r.qty, 0);

    function makeRows(items) {
        return items.map(r => {
            const name = decodeHTML(r.name);
            const shortName = name.length > 45 ? name.substring(0, 42) + '...' : name;
            const dir = r.pctChange < 0 ? 'lower' : 'higher';
            const badgeClass = r.pctChange < 0 ? 'change-down' : 'change-up';
            const dollarDiff = (r.quickSellPrice - r.currentPrice) * r.qty;
            const condClass = r.condition === 'N' ? 'cond-N' : 'cond-U';
            const condLabel = r.condition === 'N' ? 'New' : 'Used';
            const blLink = 'https://www.bricklink.com/v2/catalog/catalogitem.page?M=' + r.itemNo;
            const imgUrl = 'https://img.bricklink.com/M/' + r.itemNo + '.jpg';

            return `<tr>
                <td><div class="item-cell"><img class="item-img" src="${imgUrl}" loading="lazy"><div class="item-info"><div class="item-id"><a href="${blLink}" target="_blank">${r.itemNo}</a></div><div class="item-name" title="${name}">${shortName}</div></div></div></td>
                <td class="center"><span class="cond-badge ${condClass}">${condLabel}</span></td>
                <td class="right">${r.qty}</td>
                <td class="right"><span class="price-old">$${r.currentPrice.toFixed(2)}</span></td>
                <td class="right"><span class="price-new ${dir}">$${r.confirmedPrice.toFixed(2)}</span></td>
                <td class="right"><span class="change-badge ${badgeClass}">${r.pctChange > 0 ? '+' : ''}${r.pctChange.toFixed(0)}%</span></td>
                <td class="right impact ${dir}">${dollarDiff >= 0 ? '+' : '-'}$${Math.abs(dollarDiff).toFixed(2)}</td>
                <td class="right market-info">${r.soldAvg ? '$' + r.soldAvg.toFixed(2) : '—'}</td>
                <td class="right market-info">${r.stockMin ? '$' + r.stockMin.toFixed(2) : '—'}</td>
                <td class="location">${r.remarks || ''}</td>
            </tr>`;
        }).join('\n');
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Price Update Report</title>
<style>
:root { --lego-red: #c91a09; --lego-yellow: #f5cd2f; --lego-blue: #0055bf; --lego-green: #237841; --text-primary: #2d2d2d; --text-secondary: #666; --bg-primary: #ffffff; --bg-secondary: #f8f9fa; --border-light: #e9ecef; --shadow-sm: 0 1px 3px rgba(0,0,0,0.08); --shadow-md: 0 4px 12px rgba(0,0,0,0.1); --radius-sm: 8px; --radius-md: 12px; --radius-lg: 16px; --action-red: #dc3545; --good-green: #28a745; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; background: var(--bg-secondary); color: var(--text-primary); padding: 24px; }
.header { background: var(--bg-primary); border-radius: var(--radius-lg); padding: 32px; margin-bottom: 24px; box-shadow: var(--shadow-md); position: relative; overflow: hidden; }
.header::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 8px; background: linear-gradient(90deg, var(--lego-red) 25%, var(--lego-yellow) 25% 50%, var(--lego-blue) 50% 75%, var(--lego-green) 75%); }
.header h1 { font-size: 2rem; color: var(--lego-green); margin-bottom: 4px; }
.header-subtitle { color: var(--text-secondary); font-size: 0.95rem; }
.stats-bar { display: flex; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
.stat-card { background: var(--bg-primary); border-radius: var(--radius-md); padding: 20px 24px; flex: 1; min-width: 150px; box-shadow: var(--shadow-sm); text-align: center; }
.stat-label { font-size: 0.75rem; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; }
.stat-value { font-size: 1.6rem; font-weight: 700; margin-top: 4px; }
.stat-card.green { border-bottom: 4px solid var(--good-green); }
.stat-card.red { border-bottom: 4px solid var(--action-red); }
.stat-card.blue { border-bottom: 4px solid var(--lego-blue); }
.stat-card.dark { background: linear-gradient(135deg, var(--lego-green), #1a5c30); color: white; }
.stat-card.dark .stat-label { color: rgba(255,255,255,0.7); }
.callout { background: var(--bg-primary); border-radius: var(--radius-md); padding: 20px 24px; margin-bottom: 24px; box-shadow: var(--shadow-sm); border-left: 5px solid var(--lego-green); }
.callout.warning { border-left-color: var(--action-red); }
.callout h3 { font-size: 0.95rem; margin-bottom: 8px; }
.callout p { font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 4px; }
.callout code { background: #f0f0f0; padding: 2px 8px; border-radius: 4px; font-family: 'SF Mono', Monaco, monospace; font-size: 0.85rem; }
.section-title { background: var(--bg-primary); border-radius: var(--radius-md); padding: 16px 24px; margin: 24px 0 12px 0; box-shadow: var(--shadow-sm); display: flex; align-items: center; gap: 12px; }
.section-title h2 { font-size: 1.15rem; }
.badge { padding: 4px 12px; border-radius: 12px; font-size: 0.8rem; font-weight: 700; white-space: nowrap; }
.badge-green { background: #d4edda; color: #155724; }
.badge-red { background: #f8d7da; color: #721c24; }
.table-container { background: var(--bg-primary); border-radius: var(--radius-md); box-shadow: var(--shadow-sm); overflow-x: auto; margin-bottom: 16px; }
table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
thead th { background: linear-gradient(135deg, #fafafa 0%, #f0f0f0 100%); padding: 10px 12px; text-align: left; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-secondary); border-bottom: 2px solid var(--border-light); white-space: nowrap; }
thead th.right { text-align: right; }
tbody tr { border-bottom: 1px solid var(--border-light); }
tbody tr:hover { background: #f8f9ff; }
td { padding: 10px 12px; vertical-align: middle; }
td.right { text-align: right; }
td.center { text-align: center; }
tfoot td { padding: 12px; background: linear-gradient(135deg, #fafafa 0%, #f0f0f0 100%); font-weight: 700; border-top: 2px solid var(--border-light); }
.item-cell { display: flex; align-items: center; gap: 8px; }
.item-img { width: 40px; height: 40px; object-fit: contain; background: white; border-radius: 4px; padding: 2px; border: 1px solid var(--border-light); flex-shrink: 0; }
.item-info { min-width: 0; }
.item-id { font-family: 'SF Mono', Monaco, monospace; font-weight: 700; font-size: 0.82rem; }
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
.change-badge { padding: 2px 7px; border-radius: 8px; font-size: 0.72rem; font-weight: 700; }
.change-down { background: #f8d7da; color: #721c24; }
.change-up { background: #d4edda; color: #155724; }
.impact { font-weight: 700; }
.impact.lower { color: var(--action-red); }
.impact.higher { color: var(--good-green); }
.market-info { font-size: 0.78rem; color: var(--text-secondary); }
.location { font-size: 0.72rem; color: var(--text-secondary); }
@media (max-width: 768px) { body { padding: 12px; } .stats-bar { flex-direction: column; } table { min-width: 800px; } }
@media print { body { padding: 12px; } }
</style>
</head>
<body>
<div class="header">
    <h1>Price Update Complete</h1>
    <p class="header-subtitle">${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })} &bull; ${succeeded.length} prices updated</p>
</div>

<div class="stats-bar">
    <div class="stat-card green"><div class="stat-label">Successful</div><div class="stat-value">${succeeded.length}</div></div>
    ${failed.length > 0 ? `<div class="stat-card red"><div class="stat-label">Failed</div><div class="stat-value">${failed.length}</div></div>` : ''}
    <div class="stat-card blue"><div class="stat-label">Prices Lowered</div><div class="stat-value">${decreases.length}</div></div>
    <div class="stat-card blue"><div class="stat-label">Prices Raised</div><div class="stat-value">${increases.length}</div></div>
    <div class="stat-card dark"><div class="stat-label">Net Value Change</div><div class="stat-value">${(newTotal - oldTotal) >= 0 ? '+' : '-'}$${Math.abs(newTotal - oldTotal).toFixed(2)}</div></div>
</div>

<div class="callout warning">
    <h3>Rollback Instructions</h3>
    <p>If you need to undo ALL changes, run: <code>node pricing-update.js rollback</code></p>
    <p>This will restore every price to its pre-update value using the backup XML file.</p>
</div>

${succeeded.length > 0 ? `
<div class="section-title"><h2>Prices Lowered</h2><span class="badge badge-red">${decreases.length} lots</span></div>
<div class="table-container">
<table>
<thead><tr><th>Item</th><th>Cond</th><th class="right">Qty</th><th class="right">Was</th><th class="right">Now</th><th class="right">%</th><th class="right">$ Impact</th><th class="right">Avg Sold</th><th class="right">Cheapest</th><th>Loc</th></tr></thead>
<tbody>${makeRows(decreases)}</tbody>
<tfoot><tr><td><strong>Subtotal</strong></td><td></td><td class="right"><strong>${decreases.reduce((s, r) => s + r.qty, 0)}</strong></td><td class="right"><strong>$${decreases.reduce((s, r) => s + r.currentPrice * r.qty, 0).toFixed(2)}</strong></td><td class="right"><strong>$${decreases.reduce((s, r) => s + r.quickSellPrice * r.qty, 0).toFixed(2)}</strong></td><td></td><td class="right impact lower"><strong>-$${Math.abs(decreases.reduce((s, r) => s + (r.quickSellPrice - r.currentPrice) * r.qty, 0)).toFixed(2)}</strong></td><td colspan="3"></td></tr></tfoot>
</table></div>

${increases.length > 0 ? `
<div class="section-title"><h2>Prices Raised</h2><span class="badge badge-green">${increases.length} lots</span></div>
<div class="table-container">
<table>
<thead><tr><th>Item</th><th>Cond</th><th class="right">Qty</th><th class="right">Was</th><th class="right">Now</th><th class="right">%</th><th class="right">$ Impact</th><th class="right">Avg Sold</th><th class="right">Cheapest</th><th>Loc</th></tr></thead>
<tbody>${makeRows(increases)}</tbody>
<tfoot><tr><td><strong>Subtotal</strong></td><td></td><td class="right"><strong>${increases.reduce((s, r) => s + r.qty, 0)}</strong></td><td class="right"><strong>$${increases.reduce((s, r) => s + r.currentPrice * r.qty, 0).toFixed(2)}</strong></td><td class="right"><strong>$${increases.reduce((s, r) => s + r.quickSellPrice * r.qty, 0).toFixed(2)}</strong></td><td></td><td class="right impact higher"><strong>+$${increases.reduce((s, r) => s + (r.quickSellPrice - r.currentPrice) * r.qty, 0).toFixed(2)}</strong></td><td colspan="3"></td></tr></tfoot>
</table></div>` : ''}
` : ''}

${failed.length > 0 ? `
<div class="section-title"><h2>Failed Updates</h2><span class="badge badge-red">${failed.length} lots</span></div>
<div class="table-container">
<table>
<thead><tr><th>Item</th><th>Lot ID</th><th class="right">Attempted Price</th><th>Error</th></tr></thead>
<tbody>${failed.map(r => `<tr><td>${r.itemNo}</td><td>${r.inventoryId}</td><td class="right">$${r.quickSellPrice.toFixed(2)}</td><td style="color:var(--action-red)">${r.error}</td></tr>`).join('\n')}</tbody>
</table></div>` : ''}

</body></html>`;

    const reportFile = `price_update_report_${new Date().toISOString().split('T')[0]}.html`;
    fs.writeFileSync(reportFile, html);
    console.log(`HTML report saved to: ${reportFile}`);
}

// ============================================================
// MAIN
// ============================================================
const command = process.argv[2];
const arg = process.argv[3];

if (command === 'backup') {
    doBackup().catch(console.error);
} else if (command === 'execute') {
    doExecute().catch(console.error);
} else if (command === 'rollback') {
    doRollback(arg).catch(console.error);
} else if (command === 'dry-run') {
    doDryRun();
} else if (command === 'report') {
    // Regenerate HTML report from existing results JSON
    const resultsFile = arg || fs.readdirSync('.').filter(f => f.startsWith('price_update_results_') && f.endsWith('.json')).sort().pop();
    if (!resultsFile || !fs.existsSync(resultsFile)) {
        console.error('No results file found. Run "execute" first.');
    } else {
        console.log('Regenerating report from: ' + resultsFile);
        const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
        generateReport(results);
    }
} else {
    console.log('Usage:');
    console.log('  node pricing-update.js backup       Create XML backup of current prices');
    console.log('  node pricing-update.js dry-run       Show what would change');
    console.log('  node pricing-update.js execute       Apply all price changes');
    console.log('  node pricing-update.js rollback      Restore prices from backup');
    console.log('  node pricing-update.js report        Regenerate HTML report from results');
}
