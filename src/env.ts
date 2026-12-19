import { defineEnvVars } from '@sveltejs/kit/env';

/** An optional value: empty or missing becomes undefined. */
const optional = (value: string | undefined) => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
};

const required = (name: string) => (value: string | undefined) => {
	const trimmed = value?.trim();
	if (!trimmed) throw new Error(`${name} must be set`);
	return trimmed;
};

const list = (value: string | undefined) =>
	(value ?? '')
		.split(',')
		.map((v) => v.trim())
		.filter(Boolean);

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'Postgres connection string.',
		schema: required('DATABASE_URL')
	},
	PUBLIC_URL: {
		description:
			'Public origin of the site, e.g. https://tailon.hackclub.com. OAuth callbacks are built from it.',
		schema: (value) => {
			const url = new URL(required('PUBLIC_URL')(value));
			if (
				url.protocol !== 'https:' &&
				url.hostname !== 'localhost' &&
				url.hostname !== '127.0.0.1'
			) {
				throw new Error('PUBLIC_URL must use https');
			}
			return url.origin;
		}
	},
	TOKEN_ENCRYPTION_KEY: {
		description:
			'32 random bytes, base64. Encrypts OAuth tokens at rest. Generate with: openssl rand -base64 32',
		schema: (value) => {
			const key = Buffer.from(required('TOKEN_ENCRYPTION_KEY')(value), 'base64');
			if (key.length !== 32)
				throw new Error('TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes');
			return value!.trim();
		}
	},
	HCA_CLIENT_ID: {
		description: 'Hack Club Auth OAuth client id.',
		schema: required('HCA_CLIENT_ID')
	},
	HCA_CLIENT_SECRET: {
		description: 'Hack Club Auth OAuth client secret.',
		schema: required('HCA_CLIENT_SECRET')
	},
	HCA_SCOPE: {
		description:
			'Space-separated Hack Club Auth scopes. birthdate/address need an HQ Official app (Tailon has one).',
		schema: (value) =>
			optional(value) ?? 'openid profile email slack_id verification_status birthdate address'
	},
	HACKATIME_CLIENT_ID: { description: 'Hackatime OAuth client id.', schema: optional },
	HACKATIME_CLIENT_SECRET: { description: 'Hackatime OAuth client secret.', schema: optional },
	ADMIN_EMAILS: { description: 'Comma-separated admin emails.', schema: list },
	ADMIN_SLACK_IDS: { description: 'Comma-separated admin Slack ids.', schema: list },
	AIRTABLE_TOKEN: { description: 'PAT for the program Airtable base.', schema: optional },
	AIRTABLE_BASE_ID: { description: 'Program Airtable base id.', schema: optional },
	AIRTABLE_TABLE_ID: { description: 'Table id of "YSWS Project Submission".', schema: optional },
	AIRTABLE_API_URL: {
		description: 'Airtable API root. Only overridden by tests.',
		schema: (value) => (optional(value) ?? 'https://api.airtable.com/v0').replace(/\/+$/, '')
	},
	GITHUB_TOKEN: {
		description:
			'Optional GitHub token with no scopes (public read only). Raises the limit on the repo and README check at ship time from 60 to 5,000 requests an hour.',
		schema: optional
	},
	UNIFIED_AIRTABLE_TOKEN: {
		description:
			'Optional read-only PAT (data.records:read) on the Unified YSWS base, for duplicate checks. Without it they go through the public Airbridge API, which only matches whole links.',
		schema: optional
	},
	UNIFIED_AIRTABLE_BASE_ID: {
		description: 'Unified YSWS base id.',
		schema: (value) => optional(value) ?? 'app3A5kJwYqxMLOgh'
	},
	UNIFIED_AIRTABLE_TABLE_ID: {
		description: 'Unified YSWS approved projects table id.',
		schema: (value) => optional(value) ?? 'tblzWWGUYHVH7Zyqf'
	},
	ARI_BASE_URL: {
		description: 'Ari review service root. Only overridden for testing.',
		schema: (value) => (optional(value) ?? 'https://webhooks.ari.hackclub.com').replace(/\/+$/, '')
	},
	ARI_PROGRAM_ID: {
		description:
			'Program id from Ari. With ARI_INGEST_SECRET set, shipped projects go to Ari for review.',
		schema: optional
	},
	ARI_INGEST_SECRET: {
		description: 'Ari ingest signing secret: signs ships and withdrawals sent to Ari.',
		schema: optional
	},
	ARI_WEBHOOK_SECRET: {
		description:
			'Ari outbound webhook secret: checks decisions Ari posts to /api/webhooks/ari. Separate from the ingest secret.',
		schema: optional
	},
	CDN_TOKEN: {
		description: 'Hack Club CDN API key (sk_cdn_…) for screenshot uploads.',
		schema: optional
	},
	SLACK_BOT_TOKEN: { description: 'Slack bot token for maker DMs.', schema: optional },
	LAZY_REX_BOT_TOKEN: {
		description: 'Lazy Rex Slack bot token: adds makers to the Tailon channels.',
		schema: optional
	},
	STAGING: {
		description: 'Set to 1 on staging copies: never writes to Airtable or sends Slack DMs.',
		schema: (value) => value === '1' || value === 'true'
	},
	DISABLE_JOBS: {
		description: 'Set to 1 to stop background jobs (tests, one-off scripts).',
		schema: (value) => value === '1' || value === 'true'
	}
});
