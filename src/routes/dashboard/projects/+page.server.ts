import { requireUser } from '#lib/server/auth.ts';
import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import {
	createProject,
	deleteProject,
	listUserProjects,
	ProjectError,
	projectInput,
	submitProject,
	updateProject,
	withdrawProject
} from '#lib/server/services/projects.ts';
import { storeScreenshot } from '#lib/server/services/uploads.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({
	projects: await listUserProjects(requireUser(locals).id)
});

const idInput = z.object({ id: z.string().min(1).max(100) });

/** Turns expected failures into form errors; anything else is a real bug and is rethrown. */
async function attempt<T>(fn: () => Promise<T>) {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof ProjectError) return fail(err.status, { message: err.message });
		throw err;
	}
}

export const actions: Actions = {
	save: async ({ request, locals }) => {
		const form = formToObject(await request.formData());
		const parsed = projectInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		const id = typeof form.id === 'string' ? form.id : '';
		return attempt(async () => {
			const project = id
				? await updateProject(requireUser(locals), id, parsed.data)
				: await createProject(requireUser(locals), parsed.data);
			return { saved: true, id: project.id };
		});
	},

	submit: async ({ request, locals }) => {
		const parsed = idInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick a project to ship.' });
		return attempt(async () => {
			await submitProject(requireUser(locals), parsed.data.id);
			return { submitted: true };
		});
	},

	// An approved project, shipped again with the maker's edits and what's new.
	shipUpdate: async ({ request, locals }) => {
		const form = formToObject(await request.formData());
		const parsed = projectInput.safeParse(form);
		if (!parsed.success) return fail(400, { message: firstIssue(parsed.error) });
		const id = typeof form.id === 'string' ? form.id : '';
		if (!id) return fail(400, { message: 'Pick a project to update.' });
		return attempt(async () => {
			await submitProject(requireUser(locals), id, parsed.data);
			return { submitted: true };
		});
	},

	withdraw: async ({ request, locals }) => {
		const parsed = idInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick a project to withdraw.' });
		return attempt(async () => {
			await withdrawProject(requireUser(locals), parsed.data.id);
			return { withdrawn: true };
		});
	},

	delete: async ({ request, locals }) => {
		const parsed = idInput.safeParse(formToObject(await request.formData()));
		if (!parsed.success) return fail(400, { message: 'Pick a project to delete.' });
		return attempt(async () => {
			await deleteProject(requireUser(locals), parsed.data.id);
			return { deleted: true };
		});
	},

	upload: async ({ request, locals }) => {
		const file = (await request.formData()).get('screenshot');
		if (!(file instanceof File)) return fail(400, { message: 'Choose an image to upload.' });
		const result = await storeScreenshot(file, requireUser(locals).id);
		if (!result.ok) return fail(400, { message: result.error });
		return { url: result.url };
	}
};
