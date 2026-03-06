// Quick script to find out what categories we're missing
require('dotenv').config();
const crypto = require('crypto');
const https = require('https');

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
        oauthParams.oauth_signature = generateSignature('GET', `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`, oauthParams, CONSUMER_SECRET, TOKEN_SECRET);
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}\"`).join(', ');
        const req = https.request({ hostname: urlParts.hostname, path: urlParts.pathname + urlParts.search, method: 'GET',
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, res => { let data = ''; res.on('data', c => data += c); res.on('end', () => resolve(JSON.parse(data))); });
        req.on('error', reject); req.end();
    });
}

async function main() {
    // Get categories from BrickLink
    console.log('Fetching categories from BrickLink API...\n');
    const response = await makeRequest('/categories');

    if (response.data) {
        // Build a lookup object
        const categories = {};
        response.data.forEach(cat => {
            categories[cat.category_id] = cat.category_name;
        });

        console.log('const CATEGORY_NAMES = {');
        Object.entries(categories).sort((a, b) => a[0] - b[0]).forEach(([id, name]) => {
            console.log(`    ${id}: '${name.replace(/'/g, "\\'")}',`);
        });
        console.log('};');
    } else {
        console.log('Failed to fetch categories:', response.meta);
    }
}

main();
