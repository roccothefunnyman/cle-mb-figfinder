/**
 * Inventory Snapshot Capture
 *
 * This script saves a snapshot of your current BrickLink inventory to a local JSON file.
 * Run this periodically (weekly recommended) to build up historical data.
 *
 * The stored data helps calculate accurate "time to sell" since BrickLink deletes
 * inventory records after items completely sell out.
 *
 * Usage: node capture-inventory-snapshot.js
 *
 * Data is stored in: inventory-history.json
 */

require('dotenv').config();
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const path = require('path');

function cleanEnv(val) { return val ? val.replace(/^['\";]+|['\";]+$/g, '').trim() : ''; }
const CONSUMER_KEY = cleanEnv(process.env.CONSUMER_KEY);
const CONSUMER_SECRET = cleanEnv(process.env.CONSUMER_SECRET);
const ACCESS_TOKEN = cleanEnv(process.env.ACCESS_TOKEN);
const TOKEN_SECRET = cleanEnv(process.env.TOKEN_SECRET);

const HISTORY_FILE = path.join(__dirname, '..', '..', 'inventory-history.json');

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
        oauthParams.oauth_signature = generateSignature('GET', `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`, oauthParams, CONSUMER_SECRET, TOKEN_SECRET);
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}\"`).join(', ');
        const req = https.request({ hostname: urlParts.hostname, path: urlParts.pathname + urlParts.search, method: 'GET',
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, res => { let data = ''; res.on('data', c => data += c); res.on('end', () => resolve(JSON.parse(data))); });
        req.on('error', reject); req.end();
    });
}

function loadHistory() {
    try {
        if (fs.existsSync(HISTORY_FILE)) {
            return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
        }
    } catch (e) {
        console.log('Could not load existing history, starting fresh.');
    }
    return {
        snapshots: [],
        items: {} // Key: "TYPE:ITEMNO:COLORID", Value: { firstSeen, dateCreated, name, ... }
    };
}

function saveHistory(history) {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
}

async function main() {
    console.log('=== Inventory Snapshot Capture ===\n');

    // Load existing history
    const history = loadHistory();
    const existingCount = Object.keys(history.items).length;
    console.log(`Existing history: ${existingCount} unique items tracked`);
    console.log(`Previous snapshots: ${history.snapshots.length}\n`);

    // Fetch current inventory
    console.log('Fetching current inventory from BrickLink...');
    const response = await makeRequest('/inventories');

    if (!response.data) {
        console.error('Failed to fetch inventory:', response.meta?.message || 'Unknown error');
        return;
    }

    const inventory = response.data;
    console.log(`Fetched ${inventory.length} inventory lots\n`);

    // Process each item
    let newItems = 0;
    let updatedItems = 0;

    for (const item of inventory) {
        const key = `${item.item?.type}:${item.item?.no}:${item.color_id}`;
        const dateCreated = item.date_created;

        if (!history.items[key]) {
            // New item we haven't seen before
            history.items[key] = {
                type: item.item?.type,
                itemNo: item.item?.no,
                name: item.item?.name,
                colorId: item.color_id,
                colorName: item.color_name,
                dateCreated: dateCreated,
                firstSeen: new Date().toISOString(),
                lastSeen: new Date().toISOString()
            };
            newItems++;
        } else {
            // Item exists - update lastSeen and potentially dateCreated if it's older
            history.items[key].lastSeen = new Date().toISOString();

            // If BrickLink shows an older date_created, use that
            // (This handles cases where we started tracking after the item was listed)
            if (dateCreated && (!history.items[key].dateCreated ||
                new Date(dateCreated) < new Date(history.items[key].dateCreated))) {
                history.items[key].dateCreated = dateCreated;
                updatedItems++;
            }
        }
    }

    // Record this snapshot
    history.snapshots.push({
        date: new Date().toISOString(),
        totalLots: inventory.length,
        newItems: newItems,
        updatedItems: updatedItems
    });

    // Keep only last 100 snapshot records (metadata only, not full data)
    if (history.snapshots.length > 100) {
        history.snapshots = history.snapshots.slice(-100);
    }

    // Save updated history
    saveHistory(history);

    // Summary
    const totalTracked = Object.keys(history.items).length;
    console.log('=== Summary ===');
    console.log(`New items added: ${newItems}`);
    console.log(`Items with updated dates: ${updatedItems}`);
    console.log(`Total unique items now tracked: ${totalTracked}`);
    console.log(`\nHistory saved to: ${HISTORY_FILE}`);

    // Show some stats about date coverage
    const withDates = Object.values(history.items).filter(i => i.dateCreated).length;
    console.log(`\nItems with listing dates: ${withDates} (${Math.round(withDates/totalTracked*100)}%)`);
}

main().catch(console.error);
