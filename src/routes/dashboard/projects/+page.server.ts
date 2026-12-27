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
import { getEventConfig } from '#lib/server/services/config.ts';
import { pawsForMinutes } from '#lib/server/services/paws.ts';
import { listItems } from '#lib/server/services/shop.ts';
import {
	LAPSE_CATEGORIES,
	categoriesForLanguages,
	ideaDescription,
	ideaFromKey
} from '#lib/ideas.ts';
import { firstIssue, formToObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals);
	const [projects, items, config] = await Promise.all([
		listUserProjects(user.id),
		listItems(),
		getEventConfig()
	]);
	return {
		projects,
		// What the idea machine needs to say what an idea is worth and which kinds to offer first.
		ideas: {
			pawsPerHour: pawsForMinutes(60, config.multiplier),
			prizes: items
				.filter((i) => i.inStock)
				.map((i) => ({ name: i.name, price: i.price, kind: i.kind })),
			suggested: categoriesForLanguages(user.hackatimeProjects)
		}
	};
};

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

	// A draft started from the idea machine. Only the idea's key is sent: the title and
	// description are written here, so nothing but our own ideas can come through.
	startIdea: async ({ request, locals }) => {
		const form = formToObject(await request.formData());
		const idea = typeof form.idea === 'string' ? ideaFromKey(form.idea) : null;
		if (!idea) return fail(400, { message: 'That idea got away. Roll again.' });
		const input = projectInput.parse({
			title: idea.title,
			description: ideaDescription(idea),
			// Gadgets and CAD models can't be tried through a link, so they start as hardware.
			track: LAPSE_CATEGORIES.includes(idea.category) ? 'hardware' : 'software'
		});
		return attempt(async () => {
			const project = await createProject(requireUser(locals), input, idea.key);
			return { started: true, id: project.id, title: project.title, firstHour: idea.firstHour };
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
