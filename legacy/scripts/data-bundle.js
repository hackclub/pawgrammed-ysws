#!/usr/bin/env node
// Move Pawgrammed data from the JSON files into Postgres.
//
//   node scripts/data-bundle.js export > bundle.txt
//       Packs ./data/*.json and ./uploads/screenshots/* into one line of text.
//
//   DATABASE_URL=... node scripts/data-bundle.js import bundle.txt --yes
//   DATABASE_URL=... node scripts/data-bundle.js import --yes < bundle.txt
//       Writes the bundle into Postgres, replacing data sets with the same name.
//       Restart the app afterwards: it keeps an in-memory copy of each data set.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const KEYS = ['users', 'sessions', 'orders', 'projects', 'event_config', 'paws_ledger', 'shop_items', 'unified_outbox'];
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

async function exportBundle() {
    const store = {};
    for (const key of KEYS) {
        try {
            store[key] = JSON.parse(await fs.readFile(path.resolve('data', `${key}.json`), 'utf-8'));
        } catch (err) {
            if (err.code !== 'ENOENT') throw err;
        }
    }
    const uploads = {};
    const dir = path.resolve('uploads', 'screenshots');
    let names = [];
    try {
        names = await fs.readdir(dir);
    } catch (err) {
        if (err.code !== 'ENOENT') throw err;
    }
    for (const name of names) {
        const mime = MIME[path.extname(name).slice(1).toLowerCase()];
        if (!mime) continue;
        uploads[name] = { mime, b64: (await fs.readFile(path.join(dir, name))).toString('base64') };
    }
    const json = JSON.stringify({ version: 1, store, uploads });
    process.stdout.write(zlib.gzipSync(json, { level: 9 }).toString('base64') + '\n');
    console.error(`Packed ${Object.keys(store).length} data sets and ${Object.keys(uploads).length} screenshots.`);
}

async function readInput(file) {
    if (file) return fs.readFile(file, 'utf-8');
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text;
}

async function importBundle(file, yes) {
    if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL first.');
    const text = (await readInput(file)).replace(/\s+/g, '');
    const bundle = JSON.parse(zlib.gunzipSync(Buffer.from(text, 'base64')).toString('utf-8'));
    if (bundle.version !== 1) throw new Error('Unknown bundle version.');
    const keys = Object.keys(bundle.store).filter(k => KEYS.includes(k));
    const names = Object.keys(bundle.uploads || {});
    for (const key of keys) {
        const v = bundle.store[key];
        console.log(`  ${key}: ${Array.isArray(v) ? `${v.length} items` : `${Object.keys(v || {}).length} keys`}`);
    }
    console.log(`  screenshots: ${names.length}`);
    if (!yes) {
        console.log('Nothing written. Run again with --yes to write this into Postgres.');
        return;
    }
    const { dbSet, dbPutUpload, closeDb } = await import('../db.js');
    for (const key of keys) await dbSet(key, bundle.store[key]);
    for (const name of names) {
        if (!/^[\w.-]+$/.test(name)) continue;
        await dbPutUpload(name, bundle.uploads[name].mime, Buffer.from(bundle.uploads[name].b64, 'base64'));
    }
    await closeDb();
    console.log('Imported. Restart the app so it loads the new data.');
}

const [cmd, ...rest] = process.argv.slice(2);
const yes = rest.includes('--yes');
const file = rest.find(a => !a.startsWith('--'));
const run = cmd === 'export' ? exportBundle() : cmd === 'import' ? importBundle(file, yes) : null;
if (!run) {
    console.error('Usage: data-bundle.js export > bundle.txt | data-bundle.js import [bundle.txt] --yes');
    process.exit(2);
}
run.catch(err => {
    console.error(err.message);
    process.exit(1);
});
