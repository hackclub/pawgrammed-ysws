import { error } from '@sveltejs/kit';
import { getUpload } from '#lib/server/services/uploads.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const upload = await getUpload(params.name);
	if (!upload) error(404, 'Not found');
	return new Response(new Uint8Array(upload.data), {
		headers: {
			'Content-Type': upload.mime,
			// Served bytes can never run as a page, whatever they contain.
			'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
			'Cache-Control': 'public, max-age=31536000, immutable'
		}
	});
};
