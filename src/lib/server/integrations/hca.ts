import { HCA_CLIENT_ID, HCA_CLIENT_SECRET, HCA_SCOPE, PUBLIC_URL } from '$app/env/private';
import type { Address } from '../db/schema';
import { fetchWithTimeout, readJson } from '../http';

export const HCA = 'https://auth.hackclub.com';

export const hcaRedirectUri = () => `${PUBLIC_URL}/auth/callback`;

export function hcaAuthorizeUrl(state: string, loginHint?: string) {
	const params = new URLSearchParams({
		client_id: HCA_CLIENT_ID,
		redirect_uri: hcaRedirectUri(),
		response_type: 'code',
		scope: HCA_SCOPE,
		state
	});
	if (loginHint) params.set('login_hint', loginHint);
	return `${HCA}/oauth/authorize?${params}`;
}

type TokenResponse = { access_token?: string; refresh_token?: string };

export async function exchangeHcaCode(code: string) {
	const res = await fetchWithTimeout(`${HCA}/oauth/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			client_id: HCA_CLIENT_ID,
			client_secret: HCA_CLIENT_SECRET,
			redirect_uri: hcaRedirectUri(),
			code
		})
	});
	if (!res.ok) return null;
	const data = await readJson<TokenResponse>(res);
	return data?.access_token
		? { accessToken: data.access_token, refreshToken: data.refresh_token ?? null }
		: null;
}

export async function refreshHcaToken(refreshToken: string) {
	const res = await fetchWithTimeout(`${HCA}/oauth/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'refresh_token',
			refresh_token: refreshToken,
			client_id: HCA_CLIENT_ID,
			client_secret: HCA_CLIENT_SECRET
		})
	});
	if (!res.ok) return null;
	const data = await readJson<TokenResponse>(res);
	return data?.access_token
		? { accessToken: data.access_token, refreshToken: data.refresh_token ?? refreshToken }
		: null;
}

type RawAddress = Record<string, unknown>;
type Identity = {
	id?: string;
	primary_email?: string;
	email?: string;
	first_name?: string;
	last_name?: string;
	name?: string;
	nickname?: string;
	slack_id?: string;
	verification_status?: string;
	ysws_eligible?: boolean;
	birthday?: string;
	phone_number?: string;
	addresses?: RawAddress[];
	primary_address?: RawAddress;
	address?: RawAddress;
};
type UserInfo = {
	sub?: string;
	email?: string;
	email_verified?: boolean;
	given_name?: string;
	family_name?: string;
	name?: string;
	nickname?: string;
	picture?: string;
	slack_id?: string;
	verification_status?: string;
	ysws_eligible?: boolean;
	birthdate?: string;
	addresses?: RawAddress[];
	address?: RawAddress & {
		street_address?: string;
		formatted?: string;
		locality?: string;
		region?: string;
	};
};

export type HcaProfile = {
	hcaId: string;
	email: string;
	firstName: string;
	lastName: string;
	name: string;
	nickname: string;
	slackId: string | null;
	picture: string | null;
	verificationStatus: string | null;
	yswsEligible: boolean;
	birthday: string | null;
	phone: string | null;
	address: Address | null;
};

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function toAddress(raw: RawAddress | undefined, fallbackName: string): Address | null {
	if (!raw || typeof raw !== 'object') return null;
	const street = s(raw.street_address) || s(raw.formatted);
	const [streetLine1 = '', ...streetRest] = street.split(/\r?\n/);
	const address: Address = {
		name: [s(raw.first_name), s(raw.last_name)].filter(Boolean).join(' ') || fallbackName,
		line1: s(raw.line_1) || s(raw.line1) || streetLine1.trim(),
		line2: s(raw.line_2) || s(raw.line2) || streetRest.join(' ').trim(),
		city: s(raw.city) || s(raw.locality),
		state: s(raw.state) || s(raw.region),
		postalCode: s(raw.postal_code) || s(raw.postcode) || s(raw.zip),
		country: s(raw.country)
	};
	return address.line1 || address.city || address.country ? address : null;
}

function pickAddress(identity: Identity, userinfo: UserInfo, name: string) {
	const list = identity.addresses ?? userinfo.addresses;
	if (Array.isArray(list) && list.length) {
		return toAddress(list.find((a) => a.primary) ?? list[0], name);
	}
	return (
		toAddress(identity.primary_address, name) ??
		toAddress(identity.address, name) ??
		toAddress(userinfo.address, name)
	);
}

/** Reads the signed-in person from both HCA endpoints; either may be missing fields. */
export async function fetchHcaProfile(accessToken: string): Promise<HcaProfile | null> {
	const headers = { Authorization: `Bearer ${accessToken}` };
	const [meRes, infoRes] = await Promise.all([
		fetchWithTimeout(`${HCA}/api/v1/me`, { headers }).catch(() => null),
		fetchWithTimeout(`${HCA}/oauth/userinfo`, { headers }).catch(() => null)
	]);
	const me = meRes?.ok ? await readJson<{ identity?: Identity; id?: string }>(meRes) : null;
	const userinfo = (infoRes?.ok ? await readJson<UserInfo>(infoRes) : null) ?? {};
	const identity = me?.identity ?? {};

	const hcaId = s(identity.id) || s(userinfo.sub) || s(me?.id);
	if (!hcaId) return null;
	const firstName = s(identity.first_name) || s(userinfo.given_name);
	const lastName = s(identity.last_name) || s(userinfo.family_name);
	const name =
		s(userinfo.name) ||
		s(identity.name) ||
		[firstName, lastName].filter(Boolean).join(' ') ||
		'Maker';
	const verificationStatus =
		s(identity.verification_status) || s(userinfo.verification_status) || null;

	return {
		hcaId,
		email: (s(identity.primary_email) || s(identity.email) || s(userinfo.email)).toLowerCase(),
		firstName,
		lastName,
		name,
		nickname: s(identity.nickname) || s(userinfo.nickname),
		slackId: s(identity.slack_id) || s(userinfo.slack_id) || null,
		picture: s(userinfo.picture) || null,
		verificationStatus,
		yswsEligible: identity.ysws_eligible === true || userinfo.ysws_eligible === true,
		birthday: s(identity.birthday) || s(userinfo.birthdate) || null,
		phone: s(identity.phone_number) || null,
		address: pickAddress(identity, userinfo, name)
	};
}

export type VerificationResult =
	| 'verified_eligible'
	| 'verified_but_over_18'
	| 'needs_submission'
	| 'pending'
	| 'rejected'
	| 'not_found'
	| 'unknown';

/**
 * HCA's public eligibility lookup. Returns null when HCA can't be reached, which callers
 * must treat as "don't know", never as "ineligible".
 */
export async function checkVerification(query: { idvId?: string; email?: string }) {
	const params = new URLSearchParams();
	if (query.idvId) params.set('idv_id', query.idvId);
	else if (query.email) params.set('email', query.email);
	else return null;
	try {
		const res = await fetchWithTimeout(`${HCA}/api/external/check?${params}`, {}, 8_000);
		if (!res.ok) return null;
		const data = await readJson<{ result?: VerificationResult }>(res);
		return data?.result ?? null;
	} catch {
		return null;
	}
}
