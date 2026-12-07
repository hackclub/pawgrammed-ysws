import type { User } from '#lib/server/db/schema.ts';

declare global {
	namespace App {
		interface Locals {
			user: User | null;
			isAdmin: boolean;
		}
		interface Error {
			message: string;
		}
	}
}

export {};
