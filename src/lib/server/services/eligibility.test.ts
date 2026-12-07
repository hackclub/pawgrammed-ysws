import { describe, expect, it } from 'vitest';
import { ageOn, eligibilityProblem } from './eligibility';

const base = {
	yswsEligible: true,
	verificationStatus: 'verified',
	birthday: null,
	hackatimeBannedAt: null,
	hackatimeId: null,
	hackatimeToken: null
};

describe('ageOn', () => {
	it('counts birthdays correctly', () => {
		const on = new Date('2026-12-15T00:00:00Z');
		expect(ageOn('2008-12-15', on)).toBe(18);
		expect(ageOn('2008-12-16', on)).toBe(17);
		expect(ageOn(null, on)).toBeNull();
		expect(ageOn('not a date', on)).toBeNull();
	});
});

describe('eligibilityProblem', () => {
	it('lets verified, eligible people through', () => {
		expect(eligibilityProblem(base)).toBeNull();
	});
	it('blocks over-18s by HCA status or birthday', () => {
		expect(
			eligibilityProblem({
				...base,
				yswsEligible: false,
				verificationStatus: 'verified_but_over_18'
			})
		).toMatch(/18 or under/);
		expect(eligibilityProblem({ ...base, birthday: '1990-01-01' })).toMatch(/18 or under/);
	});
	it('blocks unverified and Hackatime-flagged people', () => {
		expect(
			eligibilityProblem({ ...base, yswsEligible: false, verificationStatus: 'pending' })
		).toMatch(/verified Hack Club account/);
		expect(eligibilityProblem({ ...base, hackatimeBannedAt: new Date() })).toMatch(/Hackatime/);
	});
});
