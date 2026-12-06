/** fetch with a timeout, so a slow third party can't hang a request forever. */
export function fetchWithTimeout(url: string | URL, init: RequestInit = {}, timeoutMs = 15_000) {
	return fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}

export async function readJson<T>(res: Response): Promise<T | null> {
	try {
		return (await res.json()) as T;
	} catch {
		return null;
	}
}
