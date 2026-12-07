// Postgres storage, used when DATABASE_URL is set (Orchard). Without it the app
// keeps using the JSON files in ./data and ./uploads.
//
// Each data set (users, sessions, projects, ...) is one JSONB row in
// pawgrammed_store, keyed by its old file name without ".json". Screenshots are
// rows in pawgrammed_uploads. The app keeps an in-memory copy of each data set,
// so run a single replica.
import pg from 'pg';

const RAW_URL = (process.env.DATABASE_URL || '').trim();
export const dbEnabled = Boolean(RAW_URL);

function connectionConfig() {
    const url = new URL(RAW_URL);
    const mode = (process.env.PGSSLMODE || url.searchParams.get('sslmode') || '').toLowerCase();
    url.searchParams.delete('sslmode');
    let ssl = false;
    if (mode === 'verify-full' || mode === 'verify-ca') ssl = { rejectUnauthorized: true };
    else if (mode === 'require' || mode === 'prefer') ssl = { rejectUnauthorized: false };
    // Give up on a query after 10 s so a stuck database turns into an error instead of
    // requests that hang forever.
    return { connectionString: url.toString(), ssl, max: 5, connectionTimeoutMillis: 10000, query_timeout: 10000, statement_timeout: 10000 };
}

let pool = null;
let ready = null;

function getPool() {
    if (!pool) {
        pool = new pg.Pool(connectionConfig());
        pool.on('error', err => console.error('Postgres pool error:', err.message));
    }
    return pool;
}

export function initDb() {
    if (!ready) {
        ready = getPool().query(`
            CREATE TABLE IF NOT EXISTS pawgrammed_store (
                key text PRIMARY KEY,
                value jsonb NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS pawgrammed_uploads (
                name text PRIMARY KEY,
                mime text NOT NULL,
                data bytea NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now()
            );
        `).catch(err => {
            ready = null;
            throw err;
        });
    }
    return ready;
}

export async function dbGet(key) {
    await initDb();
    const { rows } = await pool.query('SELECT value FROM pawgrammed_store WHERE key = $1', [key]);
    return rows.length ? rows[0].value : undefined;
}

export async function dbSet(key, value) {
    await initDb();
    await pool.query(
        `INSERT INTO pawgrammed_store (key, value, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)]
    );
}

export async function dbPutUpload(name, mime, data) {
    await initDb();
    await pool.query(
        `INSERT INTO pawgrammed_uploads (name, mime, data) VALUES ($1, $2, $3)
         ON CONFLICT (name) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data`,
        [name, mime, data]
    );
}

export async function dbGetUpload(name) {
    await initDb();
    const { rows } = await pool.query('SELECT mime, data FROM pawgrammed_uploads WHERE name = $1', [name]);
    return rows[0] || null;
}

export async function closeDb() {
    if (pool) await pool.end();
    pool = null;
    ready = null;
}
