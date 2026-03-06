const crypto = require('crypto');
const https = require('https');
const querystring = require('querystring');
const fs = require('fs');
require('dotenv').config();

function cleanEnv(val) { return val ? val.replace(/^['";]+|['";]+$/g, '').trim() : ''; }
const CK = cleanEnv(process.env.CONSUMER_KEY);
const CS = cleanEnv(process.env.CONSUMER_SECRET);
const AT = cleanEnv(process.env.ACCESS_TOKEN);
const TS = cleanEnv(process.env.TOKEN_SECRET);

function percentEncode(s) { return encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()); }
function makeRequest(endpoint, params = {}) {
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
        const opts = {
            hostname: urlParts.hostname,
            path: urlParts.pathname + (Object.keys(params).length ? '?' + querystring.stringify(params) : ''),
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
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function decodeHTML(str) {
    return str.replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n))
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
}

async function main() {
    console.log('Fetching inventory...');
    const invResp = await makeRequest('/inventories', { item_type: 'MINIFIG' });
    const allItems = invResp.data;

    const grouped = {};
    for (const lot of allItems) {
        const no = lot.item.no;
        if (!grouped[no]) grouped[no] = { itemNo: no, name: lot.item.name, lots: [] };
        grouped[no].lots.push({
            inventoryId: lot.inventory_id,
            quantity: lot.quantity,
            newOrUsed: lot.new_or_used,
            unitPrice: parseFloat(lot.unit_price),
            remarks: lot.remarks || ''
        });
    }

    const uniqueItems = Object.values(grouped);
    console.log(uniqueItems.length + ' unique minifigs. Fetching price guides...');

    const allResults = [];
    let count = 0;

    for (const item of uniqueItems) {
        count++;
        if (count % 20 === 0) console.log('  ' + count + '/' + uniqueItems.length + '...');

        for (const lot of item.lots) {
            const cond = lot.newOrUsed;
            let soldData = null, stockData = null;
            try {
                const sold = await makeRequest('/items/minifig/' + item.itemNo + '/price', { guide_type: 'sold', new_or_used: cond });
                if (sold.data) soldData = sold.data;
                await sleep(150);
                const stock = await makeRequest('/items/minifig/' + item.itemNo + '/price', { guide_type: 'stock', new_or_used: cond });
                if (stock.data) stockData = stock.data;
                await sleep(150);
            } catch (e) { }

            const soldAvg = soldData ? parseFloat(soldData.avg_price) : null;
            const soldMin = soldData ? parseFloat(soldData.min_price) : null;
            const soldMax = soldData ? parseFloat(soldData.max_price) : null;
            const soldCount = soldData ? soldData.total_quantity : 0;
            const soldOrders = soldData ? soldData.unit_quantity : 0;
            const stockMin = stockData ? parseFloat(stockData.min_price) : null;
            const stockAvg = stockData ? parseFloat(stockData.avg_price) : null;
            const stockSellers = stockData ? stockData.unit_quantity : 0;
            const stockQty = stockData ? stockData.total_quantity : 0;

            // Compute percentile-based sold prices from detail
            let soldP25 = null, soldMedian = null;
            if (soldData && soldData.price_detail && soldData.price_detail.length > 0) {
                const prices = [];
                for (const d of soldData.price_detail) {
                    for (let i = 0; i < (d.quantity || 1); i++) {
                        prices.push(parseFloat(d.unit_price));
                    }
                }
                prices.sort((a, b) => a - b);
                soldP25 = prices[Math.floor(prices.length * 0.25)];
                soldMedian = prices[Math.floor(prices.length * 0.5)];
            }

            // Quick-sell price strategy:
            // Goal: price to actually sell, not give away.
            //
            // Core idea: the "sweet spot" is at or slightly below the avg sold price.
            // That's the price buyers are ACTUALLY paying. Then cross-check against
            // the cheapest current listing — if someone's already listed lower, match them.
            //
            // Strategy:
            // 1. Start with avg sold price * 0.95 (slightly below what people pay)
            // 2. If cheapest listing is lower than that, match the cheapest listing
            // 3. Never go below cheapest listing * 0.90 (no race to the bottom)
            // 4. For items with no sales: match cheapest listing

            let quickSellPrice = lot.unitPrice;
            let strategy = '';
            let strategyLabel = '';

            if (soldAvg && soldCount >= 1) {
                // Start at 95% of avg sold — competitive but not crazy
                let target = soldAvg * 0.95;

                // If cheapest listing is below our target, match it (someone's already cheaper)
                if (stockMin && stockMin < target) {
                    target = stockMin;
                }

                // Use median as a floor — don't go below what half of sales went for
                // (protects against outlier cheap sales dragging avg down)
                if (soldMedian && target < soldMedian * 0.80) {
                    target = soldMedian * 0.80;
                }

                quickSellPrice = Math.round(target * 100) / 100;

                if (soldCount >= 50) {
                    strategy = 'high-vol';
                    strategyLabel = soldAvg.toFixed(2) + ' avg sold (' + soldCount + ' units) — priced to move';
                } else if (soldCount >= 10) {
                    strategy = 'mid-vol';
                    strategyLabel = soldAvg.toFixed(2) + ' avg sold (' + soldCount + ' units) — competitive price';
                } else {
                    strategy = 'low-vol';
                    strategyLabel = 'Low demand (' + soldCount + ' sold) — priced below market';
                }
            } else if (stockMin) {
                // No sales at all — match cheapest listing
                quickSellPrice = Math.round(stockMin * 100) / 100;
                strategy = 'no-sales';
                strategyLabel = 'No recent sales — matching cheapest at $' + stockMin.toFixed(2);
            } else {
                strategy = 'no-data';
                strategyLabel = 'No market data available';
            }

            quickSellPrice = Math.max(quickSellPrice, 0.05);

            // Only flag if the change is meaningful (>= 8% difference)
            const pctChange = lot.unitPrice > 0 ? ((quickSellPrice - lot.unitPrice) / lot.unitPrice * 100) : 0;
            const needsChange = Math.abs(pctChange) >= 8;

            if (needsChange) {
                allResults.push({
                    itemNo: item.itemNo,
                    name: decodeHTML(item.name),
                    inventoryId: lot.inventoryId,
                    condition: cond,
                    qty: lot.quantity,
                    currentPrice: lot.unitPrice,
                    quickSellPrice,
                    pctChange,
                    strategy,
                    strategyLabel,
                    soldAvg, soldMin, soldMax, soldCount, soldOrders,
                    soldP25, soldMedian,
                    stockMin, stockAvg, stockSellers, stockQty,
                    remarks: lot.remarks
                });
            }
        }
    }

    // Sort: biggest overpriced first, then underpriced
    allResults.sort((a, b) => {
        // Decreases first (overpriced), then increases (underpriced)
        if (a.pctChange < 0 && b.pctChange >= 0) return -1;
        if (a.pctChange >= 0 && b.pctChange < 0) return 1;
        if (a.pctChange < 0 && b.pctChange < 0) return a.pctChange - b.pctChange; // most overpriced first
        return b.pctChange - a.pctChange; // most underpriced first
    });

    fs.writeFileSync('quick-sell-data.json', JSON.stringify(allResults, null, 2));
    console.log('\nDone! ' + allResults.length + ' items need price changes.');

    const decreases = allResults.filter(r => r.pctChange < 0);
    const increases = allResults.filter(r => r.pctChange > 0);
    console.log('  ' + decreases.length + ' prices to lower');
    console.log('  ' + increases.length + ' prices to raise');

    const oldTotal = allResults.reduce((s, r) => s + r.currentPrice * r.qty, 0);
    const newTotal = allResults.reduce((s, r) => s + r.quickSellPrice * r.qty, 0);
    console.log('  Old total: $' + oldTotal.toFixed(2));
    console.log('  New total: $' + newTotal.toFixed(2));
    console.log('  Net change: $' + (newTotal - oldTotal).toFixed(2));
}

main().catch(console.error);