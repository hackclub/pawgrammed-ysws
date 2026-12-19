import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { DATABASE_URL } from '$app/env/private';
import { decrypt, encrypt } from '../crypto';
import * as schema from './schema';

schema.installColumnCodec((plain) => encrypt(plain), decrypt);

export const client = postgres(DATABASE_URL, {
	max: 10,
	connect_timeout: 10,
	idle_timeout: 30,
	// A stuck query becomes an error instead of a hung request.
	connection: { statement_timeout: 10_000, lock_timeout: 5_000 },
	onnotice: () => {}
});

export const db = drizzle(client, { schema, casing: 'snake_case' });

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Anything queries can run on: the pool or an open transaction. */
export type Executor = Db | Tx;
