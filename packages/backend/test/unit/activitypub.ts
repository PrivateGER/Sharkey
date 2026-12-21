/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { generateKeyPair } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { jest } from '@jest/globals';
import { MockApResolverService } from '../misc/MockApResolverService.js';
import { MockConsole } from '../misc/MockConsole.js';
import { FakeQueueService } from '../misc/FakeQueueService.js';
import { MockResolver } from '../misc/mock-resolver.js';
import type { Config } from '@/config.js';
import type {
	MiMeta,
	UserProfilesRepository,
	UserPublickeysRepository,
	UserKeypairsRepository,
	UsersRepository,
	NotesRepository,
	UserNotePiningsRepository,
	MetasRepository,
} from '@/models/_.js';
import type { IActor, IApDocument, ICollection, IObject, IPost } from '@/core/activitypub/type.js';
import { MiUser, type MiLocalUser, type MiRemoteUser } from '@/models/User.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import { MiUserKeypair } from '@/models/UserKeypair.js';
import { MiNote } from '@/models/Note.js';
import { QueueService } from '@/core/QueueService.js';
import { ApImageService } from '@/core/activitypub/models/ApImageService.js';
import { ApNoteService } from '@/core/activitypub/models/ApNoteService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { CacheManagementService } from '@/global/CacheManagementService.js';
import { ApResolverService } from '@/core/activitypub/ApResolverService.js';
import { DI } from '@/di-symbols.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { DownloadService } from '@/core/DownloadService.js';
import { genAidx } from '@/misc/id/aidx.js';
import { IdService } from '@/core/IdService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { isRetryableError } from '@/misc/is-retryable-error.js';

const host = 'https://host1.test';

type NonTransientIActor = IActor & { id: string };
type NonTransientIPost = IPost & { id: string };

function createRandomActor({ actorHost = host } = {}): NonTransientIActor {
	const preferredUsername = secureRndstr(8);
	const actorId = `${actorHost}/users/${preferredUsername.toLowerCase()}`;

	return {
		'@context': 'https://www.w3.org/ns/activitystreams',
		id: actorId,
		type: 'Person',
		preferredUsername,
		inbox: `${actorId}/inbox`,
		outbox: `${actorId}/outbox`,
	};
}

function createRandomNote(actor: NonTransientIActor): NonTransientIPost {
	const id = secureRndstr(8);
	const noteId = `${new URL(actor.id).origin}/notes/${id}`;

	return {
		id: noteId,
		type: 'Note',
		attributedTo: actor.id,
		content: 'test test foo',
	};
}

function createRandomNotes(actor: NonTransientIActor, length: number): NonTransientIPost[] {
	return new Array(length).fill(null).map(() => createRandomNote(actor));
}

function createRandomFeaturedCollection(actor: NonTransientIActor, length: number): ICollection {
	const items = createRandomNotes(actor, length);

	return {
		'@context': 'https://www.w3.org/ns/activitystreams',
		type: 'Collection',
		id: actor.featured as string | null ?? `${actor.id}/featured`,
		totalItems: items.length,
		items,
	};
}

async function createRandomRemoteUser(
	resolver: MockResolver,
	personService: ApPersonService,
): Promise<MiRemoteUser> {
	const actor = createRandomActor();
	resolver.register(actor.id, actor);

	return await personService.createPerson(actor.id, resolver);
}

describe('ActivityPub', () => {
	let app: TestingModule;
	let userProfilesRepository: UserProfilesRepository;
	let imageService: ApImageService;
	let noteService: ApNoteService;
	let personService: ApPersonService;
	let rendererService: ApRendererService;
	let resolver: MockResolver;
	let idService: IdService;
	let userPublickeysRepository: UserPublickeysRepository;
	let userKeypairsRepository: UserKeypairsRepository;
	let usersRepository: UsersRepository;
	let config: Config;
	let cacheManagementService: CacheManagementService;
	let mockConsole: MockConsole;
	let notesRepository: NotesRepository;
	let userNotePiningsRepository: UserNotePiningsRepository;

	// This extends metaInitial, which extends the database-default meta
	let meta: MiMeta;

	// This extends the database-default meta
	const metaInitial: Partial<MiMeta> = {
		name: 'Test Instance',
		shortName: 'Test Instance',
		description: 'Test Instance',
		federation: 'all',
		allowUnsignedFetch: 'always',
		cacheRemoteFiles: true,
		cacheRemoteSensitiveFiles: true,
		enableFanoutTimeline: true,
		enableFanoutTimelineDbFallback: true,
		perUserHomeTimelineCacheMax: 800,
		perLocalUserUserTimelineCacheMax: 800,
		perRemoteUserUserTimelineCacheMax: 800,
	};

	function resetMeta() {
		// Delete any new keys
		for (const key of Reflect.ownKeys(meta)) {
			if (!Object.hasOwn(metaInitial, key)) {
				delete meta[key];
			}
		}

		// Restore any deleted or modified keys
		for (const key of Reflect.ownKeys(metaInitial)) {
			meta[key] = metaInitial[key];
		}
	}

	function updateMeta(newMeta: Partial<MiMeta>): void {
		Object.assign(meta, newMeta);
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		})
			.overrideProvider(DownloadService).useValue({
				async downloadUrl(): Promise<{ filename: string }> {
					return {
						filename: 'dummy.tmp',
					};
				},
			})
			.overrideProvider(DI.meta).useFactory({
				inject: [DI.metasRepository],
				factory: async (metasRepository: MetasRepository) => {
					// Upsert a default meta entity to get all the SQL defaults
					let defaultMeta = await metasRepository.findOneBy({});
					if (!defaultMeta) {
						await metasRepository.insert({ id: 'x' });
						defaultMeta = await metasRepository.findOneByOrFail({});
					}

					// Extend the actual entity so we can modify it
					return Object.create(defaultMeta);
				},
			})
			.overrideProvider(ApResolverService).useClass(MockApResolverService)
			.overrideProvider(DI.console).useClass(MockConsole)
			.overrideProvider(QueueService).useClass(FakeQueueService)
			.compile();

		await app.init();
		app.enableShutdownHooks();

		userProfilesRepository = app.get(DI.userProfilesRepository);

		noteService = app.get<ApNoteService>(ApNoteService);
		personService = app.get<ApPersonService>(ApPersonService);
		rendererService = app.get<ApRendererService>(ApRendererService);
		imageService = app.get<ApImageService>(ApImageService);
		resolver = app.get<MockApResolverService>(ApResolverService).resolver;
		idService = app.get<IdService>(IdService);
		userPublickeysRepository = app.get<UserPublickeysRepository>(DI.userPublickeysRepository);
		userKeypairsRepository = app.get<UserKeypairsRepository>(DI.userKeypairsRepository);
		usersRepository = app.get<UsersRepository>(DI.usersRepository);
		config = app.get<Config>(DI.config);
		cacheManagementService = app.get(CacheManagementService);
		mockConsole = app.get<MockConsole>(DI.console);
		notesRepository = app.get<NotesRepository>(DI.notesRepository);
		userNotePiningsRepository = app.get<UserNotePiningsRepository>(DI.userNotePiningsRepository);
		meta = app.get<MiMeta>(DI.meta);
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		// This will cascade-delete everything else
		await usersRepository.deleteAll();

		// Clear all caches app-wide
		await cacheManagementService.clear();

		// Reset mocks
		mockConsole.mockReset();
		resolver.clear();

		// Reset meta to revert the effects of updateMeta()
		resetMeta();
	});

	describe('Parse minimum object', () => {
		const actor = createRandomActor();

		const post = {
			'@context': 'https://www.w3.org/ns/activitystreams',
			id: `${host}/users/${secureRndstr(8)}`,
			type: 'Note',
			attributedTo: actor.id,
			to: 'https://www.w3.org/ns/activitystreams#Public',
			content: 'あ',
		};

		test('Minimum Actor', async () => {
			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			mockConsole.assertNoErrors();
			assert.deepStrictEqual(user.uri, actor.id);
			assert.deepStrictEqual(user.username, actor.preferredUsername);
			assert.deepStrictEqual(user.inbox, actor.inbox);
		});

		test('Minimum Note', async () => {
			resolver.register(actor.id, actor);
			resolver.register(post.id, post);

			const note = await noteService.createNote(post.id, undefined, resolver, true);

			mockConsole.assertNoErrors();
			assert.deepStrictEqual(note?.uri, post.id);
			assert.deepStrictEqual(note.visibility, 'public');
			assert.deepStrictEqual(note.text, post.content);
		});
	});

	describe('Reply chain failures', () => {
		function countReplyErrors(err: unknown): number {
			let count = 0;
			for (let e = err; e instanceof Error; e = e.cause) {
				if (e instanceof IdentifiableError && e.id === '1ebf0a96-2769-4973-a6c2-3dcbad409dff') count++;
			}
			return count;
		}

		async function createChain(rootRegistered: boolean): Promise<unknown> {
			const actor = createRandomActor();
			const root = { ...createRandomNote(actor), attributedTo: undefined };
			const middle = { ...createRandomNote(actor), inReplyTo: root.id };
			const leaf = { ...createRandomNote(actor), inReplyTo: middle.id };
			resolver.register(actor.id, actor);
			if (rootRegistered) resolver.register(root.id, root);
			resolver.register(middle.id, middle);
			resolver.register(leaf.id, leaf);

			return await noteService.createNote(leaf.id, undefined, resolver, true).then(() => assert.fail('expected createNote to fail'), (err: unknown) => err);
		}

		test('a permanently invalid ancestor is not retried and wrapped only once', async () => {
			const err = await createChain(true);

			assert.strictEqual(isRetryableError(err), false);
			assert.strictEqual(countReplyErrors(err), 1);
		});

		test('a temporary ancestor failure stays retryable', async () => {
			const err = await createChain(false);

			assert.strictEqual(isRetryableError(err), true);
			assert.strictEqual(countReplyErrors(err), 1);
		});
	});

	describe('Name field', () => {
		test('Truncate long name', async () => {
			const actor = {
				...createRandomActor(),
				name: secureRndstr(129),
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.deepStrictEqual(user.name, actor.name.slice(0, 128));
		});

		test('Normalize empty name', async () => {
			const actor = {
				...createRandomActor(),
				name: '',
			};

			resolver.register(actor.id, actor);

			const user = await personService.createPerson(actor.id, resolver);

			assert.strictEqual(user.name, null);
		});
	});

	describe('Collection visibility', () => {
		function createPublicTest(inline: boolean) {
			return async () => {
				const actor = createRandomActor();
				const following = {
					id: `${actor.id}/following`,
					type: 'OrderedCollection',
					totalItems: 0,
					first: `${actor.id}/following?page=1`,
				} as const;
				const followers = {
					id: `${actor.id}/followers`,
					type: 'OrderedCollection',
					totalItems: 0,
					first: `${actor.id}/followers?page=1`,
				} as const;

				if (inline) {
					actor.following = following;
					actor.followers = followers;
				} else {
					actor.following = following.id;
					actor.followers = followers.id;
				}

				resolver.register(actor.id, actor);
				resolver.register(following.id, following);
				resolver.register(followers.id, followers);

				const user = await personService.createPerson(actor.id, resolver);
				const userProfile = await userProfilesRepository.findOneByOrFail({ userId: user.id });

				mockConsole.assertNoErrors();
				assert.deepStrictEqual(userProfile.followingVisibility, 'public');
				assert.deepStrictEqual(userProfile.followersVisibility, 'public');
			};
		}

		test('Public following/followers (URI)', createPublicTest(false));
		test('Public following/followers (inline)', createPublicTest(true));

		test('Private following/followers', async () => {
			const actor = createRandomActor();
			actor.following = {
				id: `${actor.id}/following`,
				type: 'OrderedCollection',
				totalItems: 0,
				// first: …
			};
			actor.followers = `${actor.id}/followers`;

			resolver.register(actor.id, actor);
			//resolver.register(actor.followers, { … });

			const user = await personService.createPerson(actor.id, resolver);
			const userProfile = await userProfilesRepository.findOneByOrFail({ userId: user.id });

			assert.deepStrictEqual(userProfile.followingVisibility, 'private');
			assert.deepStrictEqual(userProfile.followersVisibility, 'private');
		});
	});

	describe('Renderer', () => {
		test('Render an announce with visibility: followers', () => {
			rendererService.renderAnnounce('https://example.com/notes/00example', {
				id: genAidx(Date.now()),
				visibility: 'followers',
			} as MiNote);
		});
	});

	describe('Featured', () => {
		test('Fetch featured notes from IActor', async () => {
			const actor = createRandomActor();
			actor.featured = `${actor.id}/collections/featured`;

			const featured = createRandomFeaturedCollection(actor, 5);

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);

			await personService.createPerson(actor.id, resolver);

			// All notes in `featured` are same-origin, no need to fetch notes again
			assert.deepStrictEqual(resolver.remoteGetTrials(), [actor.id, `${actor.id}/outbox`, actor.featured]);

			// Created notes without resolving anything
			for (const item of featured.items as IPost[]) {
				const note = await noteService.fetchNote(item);
				assert.ok(note);
				assert.strictEqual(note.text, 'test test foo');
				assert.strictEqual(note.uri, item.id);
			}

			mockConsole.assertNoErrors();
		});

		test('Fetch featured notes from IActor pointing to another remote server', async () => {
			const actor1 = createRandomActor();
			actor1.featured = `${actor1.id}/collections/featured`;
			const actor2 = createRandomActor({ actorHost: 'https://host2.test' });

			const actor2Note = createRandomNote(actor2);
			const featured = createRandomFeaturedCollection(actor1, 0);
			(featured.items as IPost[]).push({
				...actor2Note,
				content: 'test test bar', // fraud!
			});

			resolver.register(actor1.id, actor1);
			resolver.register(actor1.featured, featured);
			resolver.register(actor2.id, actor2);
			resolver.register(actor2Note.id, actor2Note);

			const created = await personService.createPerson(actor1.id, resolver);

			// actor2Note is from a different server and needs to be fetched again
			assert.deepStrictEqual(
				resolver.remoteGetTrials(),
				[actor1.id, `${actor1.id}/outbox`, actor1.featured, actor2Note.id, actor2.id, `${actor2.id}/outbox`],
			);

			const note = await noteService.fetchNote(actor2Note.id);
			assert.ok(note);

			// Reflects the original content instead of the fraud
			assert.strictEqual(note.text, 'test test foo');
			assert.strictEqual(note.uri, actor2Note.id);

			// Cross-user pin should be rejected
			const pinExists = await userNotePiningsRepository.existsBy({ userId: created.id, noteId: note.id });
			expect(pinExists).toBe(false);
		});

		test('Fetch a note that is a featured note of the attributed actor', async () => {
			const actor = createRandomActor();
			actor.featured = `${actor.id}/collections/featured`;

			const featured = createRandomFeaturedCollection(actor, 5);
			const firstNote = (featured.items as NonTransientIPost[])[0];

			resolver.register(actor.id, actor);
			resolver.register(actor.featured, featured);
			resolver.register(firstNote.id, firstNote);

			const note = await noteService.createNote(firstNote.id as string, undefined, resolver);
			assert.strictEqual(note?.uri, firstNote.id);
		});
	});

	describe('Replies backfill', () => {
		function createReply(actor: NonTransientIActor, parent: NonTransientIPost): NonTransientIPost {
			return { ...createRandomNote(actor), inReplyTo: parent.id };
		}

		// Mirrors Mastodon: the collection is inlined with an anonymous first page, which links to further pages.
		function setReplies(note: NonTransientIPost, ...pages: (string | IObject)[][]): void {
			const collectionId = `${note.id}/replies`;
			const pageIds = pages.map((_, i) => `${collectionId}?page=${i + 1}`);
			const renderedPages = pages.map((items, i) => ({
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'CollectionPage' as const,
				id: i === 0 ? undefined : pageIds[i],
				partOf: collectionId,
				next: pageIds[i + 1],
				items,
			}));

			for (const page of renderedPages.slice(1)) {
				resolver.register(page.id as string, page);
			}

			note.replies = {
				type: 'Collection',
				id: collectionId,
				totalItems: pages.flat().length,
				first: renderedPages[0],
			};
		}

		async function createRemoteNote(note: NonTransientIPost): Promise<MiNote> {
			const created = await noteService.createNote(note, undefined, resolver, true);
			assert.ok(created);
			return created;
		}

		test('Imports every reply in the thread across pages and nesting levels', async () => {
			const actor1 = createRandomActor();
			const actor2 = createRandomActor({ actorHost: 'https://host2.test' });
			const root = createRandomNote(actor1);
			const reply1 = createReply(actor2, root);
			const reply2 = createReply(actor1, root);
			const nested = createReply(actor1, reply1);

			setReplies(root, [reply1.id], [reply2.id]);
			setReplies(reply1, [nested.id]);

			resolver.register(actor1.id, actor1);
			resolver.register(actor2.id, actor2);
			resolver.register(root.id, root);
			resolver.register(reply1.id, reply1);
			resolver.register(reply2.id, reply2);
			resolver.register(nested.id, nested);

			const rootNote = await createRemoteNote(root);
			const { imported, complete } = await noteService.backfillReplies(root.id);

			assert.strictEqual(imported, 3);
			assert.strictEqual(complete, true);
			const reply1Note = await noteService.fetchNote(reply1.id);
			const reply2Note = await noteService.fetchNote(reply2.id);
			const nestedNote = await noteService.fetchNote(nested.id);
			assert.strictEqual(reply1Note?.replyId, rootNote.id);
			assert.strictEqual(reply2Note?.replyId, rootNote.id);
			assert.strictEqual(nestedNote?.replyId, reply1Note.id);
			mockConsole.assertNoErrors();
		});

		test('Ignores listed notes that their origin does not confirm as replies', async () => {
			const actor1 = createRandomActor();
			const actor2 = createRandomActor({ actorHost: 'https://host2.test' });
			const root = createRandomNote(actor1);
			const unrelated = createRandomNote(actor1);
			const foreignNote = createRandomNote(actor2);

			// host1 claims that a host2 note replies to the root, but host2 disagrees.
			setReplies(root, [unrelated.id, { ...foreignNote, inReplyTo: root.id }]);

			resolver.register(actor1.id, actor1);
			resolver.register(actor2.id, actor2);
			resolver.register(root.id, root);
			resolver.register(unrelated.id, unrelated);
			resolver.register(foreignNote.id, foreignNote);

			await createRemoteNote(root);
			const { imported } = await noteService.backfillReplies(root.id);

			assert.strictEqual(imported, 0);
			assert.strictEqual(await noteService.hasNote(unrelated.id), false);
			assert.strictEqual(await noteService.hasNote(foreignNote.id), false);
		});

		test('Descends into already-known replies without counting them', async () => {
			const actor = createRandomActor();
			const root = createRandomNote(actor);
			const knownReply = createReply(actor, root);
			const nested = createReply(actor, knownReply);

			setReplies(root, [knownReply.id]);
			setReplies(knownReply, [nested.id]);

			resolver.register(actor.id, actor);
			resolver.register(root.id, root);
			resolver.register(knownReply.id, knownReply);
			resolver.register(nested.id, nested);

			await createRemoteNote(root);
			const knownReplyNote = await createRemoteNote(knownReply);
			const { imported } = await noteService.backfillReplies(root.id);

			assert.strictEqual(imported, 1);
			assert.strictEqual((await noteService.fetchNote(nested.id))?.replyId, knownReplyNote.id);
		});

		test('Keeps quotes between replies listed in the same collection and reports both as new', async () => {
			const actor = createRandomActor();
			const root = createRandomNote(actor);
			const quoted = createReply(actor, root);
			const quoting = { ...createReply(actor, root), quote: quoted.id };

			setReplies(root, [quoting.id, quoted.id]);

			for (const object of [actor, root, quoting, quoted]) {
				resolver.register(object.id, object);
			}

			await createRemoteNote(root);
			const { imported } = await noteService.backfillReplies(root.id);

			const quotedNote = await noteService.fetchNote(quoted.id);
			const quotingNote = await noteService.fetchNote(quoting.id);
			assert.ok(quotedNote);
			assert.strictEqual(quotingNote?.renoteId, quotedNote.id);
			assert.strictEqual(imported, 2);
		});

		test('Stops walking the thread once imports have used up the fetch budget', async () => {
			const actor1 = createRandomActor();
			const actor2 = createRandomActor({ actorHost: 'https://host2.test' });
			const root = createRandomNote(actor1);
			const reply = createReply(actor2, root);
			const nested = createReply(actor1, reply);
			const nestedCollectionId = `${reply.id}/replies`;

			setReplies(root, [reply.id]);
			reply.replies = nestedCollectionId;

			for (const object of [actor1, actor2, root, reply, nested]) {
				resolver.register(object.id, object);
			}
			resolver.register(nestedCollectionId, {
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'Collection',
				id: nestedCollectionId,
				totalItems: 1,
				items: [nested.id],
			});

			await createRemoteNote(root);
			// Traversal fetches the root and the reply; importing the reply spends the rest on its unknown author.
			const { complete } = await noteService.backfillReplies(root.id, { maxFetches: 3 });

			assert.ok(await noteService.hasNote(reply.id));
			assert.ok(!resolver.remoteGetTrials().includes(nestedCollectionId), 'nested replies must not be fetched after the budget is spent');
			assert.strictEqual(await noteService.hasNote(nested.id), false);
			assert.strictEqual(complete, false);
		});

		test('Stops fetching once the reply limit is reached across pages', async () => {
			const actor = createRandomActor();
			const root = createRandomNote(actor);
			const replies = [createReply(actor, root), createReply(actor, root), createReply(actor, root)];

			setReplies(root, [replies[0].id], [replies[1].id, replies[2].id]);

			resolver.register(actor.id, actor);
			resolver.register(root.id, root);
			for (const reply of replies) {
				resolver.register(reply.id, reply);
			}

			await createRemoteNote(root);
			const { imported, complete } = await noteService.backfillReplies(root.id, { maxReplies: 2 });

			assert.strictEqual(imported, 2);
			assert.strictEqual(complete, false);
			const stored = await Promise.all(replies.map(reply => noteService.hasNote(reply.id)));
			assert.deepStrictEqual(stored, [true, true, false]);
			assert.ok(!resolver.remoteGetTrials().includes(replies[2].id), 'reply beyond the limit must not be fetched');
		});

		test('Does not count replies from this server as imported', async () => {
			const actor = createRandomActor();
			const root = createRandomNote(actor);
			resolver.register(actor.id, actor);
			const rootNote = await createRemoteNote(root);

			const localUser = new MiUser({
				id: idService.gen(),
				host: null,
				uri: null,
				username: 'localReplier',
				usernameLower: 'localreplier',
			});
			await usersRepository.insert(localUser);
			const localReply = new MiNote({
				id: idService.gen(),
				userId: localUser.id,
				userHost: null,
				replyId: rootNote.id,
				replyUserId: rootNote.userId,
				replyUserHost: rootNote.userHost,
				visibility: 'public',
				localOnly: false,
				text: 'local reply',
				cw: null,
				renoteCount: 0,
				repliesCount: 0,
				clippedCount: 0,
				reactions: {},
				fileIds: [],
				attachedFileTypes: [],
				visibleUserIds: [],
				mentions: [],
				mentionedRemoteUsers: '[]',
				reactionAndUserPairCache: [],
				emojis: [],
				tags: [],
				hasPoll: false,
			});
			await notesRepository.insert(localReply);

			// The remote server lists our reply by its local URL, as it would after receiving it via federation.
			const localReplyUri = `${config.url}/notes/${localReply.id}`;
			setReplies(root, [localReplyUri]);
			resolver.register(root.id, root);
			resolver.register(localReplyUri, {
				'@context': 'https://www.w3.org/ns/activitystreams',
				id: localReplyUri,
				type: 'Note',
				attributedTo: `${config.url}/users/${localUser.id}`,
				inReplyTo: root.id,
				content: 'local reply',
			});

			const { imported } = await noteService.backfillReplies(root.id);

			assert.strictEqual(imported, 0);
		});
	});

	describe('Collection items', () => {
		test('Keeps resolving a page after an ignored failure until the limit is reached', async () => {
			const collectionId = `${host}/collections/${secureRndstr(8)}`;
			const [first, second] = createRandomNotes(createRandomActor(), 2);
			const missing = `${host}/notes/${secureRndstr(8)}`;

			resolver.register(collectionId, {
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'OrderedCollection',
				id: collectionId,
				totalItems: 3,
				first: `${collectionId}?page=1`,
			});
			resolver.register(`${collectionId}?page=1`, {
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'OrderedCollectionPage',
				id: `${collectionId}?page=1`,
				next: `${collectionId}?page=2`,
				orderedItems: [first.id],
			});
			resolver.register(`${collectionId}?page=2`, {
				'@context': 'https://www.w3.org/ns/activitystreams',
				type: 'OrderedCollectionPage',
				id: `${collectionId}?page=2`,
				orderedItems: [missing, second.id],
			});
			resolver.register(first.id, first);
			resolver.register(second.id, second);

			const items = await resolver.resolveCollectionItems(collectionId, false, undefined, 2);

			assert.deepStrictEqual(items.map(item => item.id), [first.id, second.id]);
		});

		test('Resolves the replies collection of a local note', async () => {
			// The real resolver is needed here, because the mock never renders local objects.
			const localResolver = ApResolverService.prototype.createResolver.call(app.get(ApResolverService));
			const localUser = new MiUser({ id: idService.gen(), host: null, uri: null, username: 'localAuthor', usernameLower: 'localauthor' });
			await usersRepository.insert(localUser);
			const createLocalNote = async (replyId: string | null): Promise<MiNote> => {
				const note = new MiNote({
					id: idService.gen(),
					userId: localUser.id,
					userHost: null,
					replyId,
					replyUserId: replyId != null ? localUser.id : null,
					visibility: 'public',
					localOnly: false,
					text: 'local',
					cw: null,
					renoteCount: 0,
					repliesCount: 0,
					clippedCount: 0,
					reactions: {},
					fileIds: [],
					attachedFileTypes: [],
					visibleUserIds: [],
					mentions: [],
					mentionedRemoteUsers: '[]',
					reactionAndUserPairCache: [],
					emojis: [],
					tags: [],
					hasPoll: false,
				});
				await notesRepository.insert(note);
				return note;
			};
			const parent = await createLocalNote(null);
			const reply = await createLocalNote(parent.id);

			const items = await localResolver.resolveCollectionItems(`${config.url}/notes/${parent.id}/replies`);

			assert.deepStrictEqual(items.map(item => item.id), [`${config.url}/notes/${reply.id}`]);
		});
	});

	describe('Images', () => {
		test('Create images', async () => {
			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && !driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && !sensitiveDriveFile.isLink);
		});

		test('cacheRemoteFiles=false disables caching', async () => {
			updateMeta({ cacheRemoteFiles: false });

			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && sensitiveDriveFile.isLink);
		});

		test('cacheRemoteSensitiveFiles=false only affects sensitive files', async () => {
			updateMeta({ cacheRemoteSensitiveFiles: false });

			const imageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/foo.png',
				name: '',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				imageObject,
			);
			assert.ok(driveFile && !driveFile.isLink);

			const sensitiveImageObject: IApDocument = {
				type: 'Document',
				mediaType: 'image/png',
				url: 'http://host1.test/bar.png',
				name: '',
				sensitive: true,
			};
			const sensitiveDriveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				sensitiveImageObject,
			);
			assert.ok(sensitiveDriveFile && sensitiveDriveFile.isLink);
		});

		test('Link is not an attachment files', async () => {
			const linkObject: IObject = {
				type: 'Link',
				href: 'https://example.com/',
			};
			const driveFile = await imageService.createImage(
				await createRandomRemoteUser(resolver, personService),
				linkObject,
			);
			assert.strictEqual(driveFile, null);
		});
	});

	describe(ApRendererService, () => {
		let note: MiNote;
		let author: MiLocalUser;
		let keypair: MiUserKeypair;

		beforeEach(async () => {
			author = new MiUser({
				id: idService.gen(),
				host: null,
				uri: null,
				username: 'testAuthor',
				usernameLower: 'testauthor',
				name: 'Test Author',
				isCat: true,
				requireSigninToViewContents: true,
				makeNotesFollowersOnlyBefore: new Date(2025, 2, 20).valueOf() / 1000,
				makeNotesHiddenBefore: new Date(2025, 2, 21).valueOf() / 1000,
				isLocked: true,
				isExplorable: true,
				hideOnlineStatus: true,
				noindex: true,
				enableRss: true,
			}) as MiLocalUser;
			await usersRepository.insert(author);

			const [publicKey, privateKey] = await new Promise<[string, string]>((res, rej) =>
				generateKeyPair('rsa', {
					modulusLength: 2048,
					publicKeyEncoding: {
						type: 'spki',
						format: 'pem',
					},
					privateKeyEncoding: {
						type: 'pkcs8',
						format: 'pem',
						cipher: undefined,
						passphrase: undefined,
					},
				}, (err, publicKey, privateKey) =>
					err ? rej(err) : res([publicKey, privateKey]),
				));
			keypair = new MiUserKeypair({
				userId: author.id,
				user: author,
				publicKey,
				privateKey,
			});
			await userKeypairsRepository.insert(keypair);

			note = new MiNote({
				id: idService.gen(),
				userId: author.id,
				user: author,
				visibility: 'public',
				localOnly: false,
				text: 'Note text',
				cw: null,
				renoteCount: 0,
				repliesCount: 0,
				clippedCount: 0,
				reactions: {},
				fileIds: [],
				attachedFileTypes: [],
				visibleUserIds: [],
				mentions: [],
				// This is fucked tbh - it's JSON stored in a TEXT column that gets parsed/serialized all over the place
				mentionedRemoteUsers: '[]',
				reactionAndUserPairCache: [],
				emojis: [],
				tags: [],
				hasPoll: false,
			});
			await notesRepository.insert(note);
		});

		describe('renderNote', () => {
			describe('summary', () => {
				// I actually don't know why it does this, but the logic was already there so I've preserved it.
				it('should be zero-width space when CW is empty string', async () => {
					note.cw = '';

					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBe(String.fromCharCode(0x200B));
				});

				it('should be undefined when CW is null', async () => {
					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBeUndefined();
				});

				it('should be CW when present without mandatoryCW', async () => {
					note.cw = 'original';

					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBe('original');
				});

				it('should be mandatoryCW when present without CW', async () => {
					author.mandatoryCW = 'mandatory';

					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBe('mandatory');
				});

				it('should be merged when CW and mandatoryCW are both present', async () => {
					note.cw = 'original';
					author.mandatoryCW = 'mandatory';

					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBe('original, mandatory');
				});

				it('should be CW when CW includes mandatoryCW', async () => {
					note.cw = 'original and mandatory';
					author.mandatoryCW = 'mandatory';

					const result = await rendererService.renderNote(note, author, false);

					expect(result.summary).toBe('original and mandatory');
				});
			});

			describe('replies', () => {
				it('should be included when visibility=public', async () => {
					note.visibility = 'public';

					const rendered = await rendererService.renderNote(note, author, false);

					expect(rendered.replies).toBeDefined();
				});

				it('should be included when visibility=home', async () => {
					note.visibility = 'home';

					const rendered = await rendererService.renderNote(note, author, false);

					expect(rendered.replies).toBeDefined();
				});

				it('should be excluded when visibility=followers', async () => {
					note.visibility = 'followers';

					const rendered = await rendererService.renderNote(note, author, false);

					expect(rendered.replies).not.toBeDefined();
				});

				it('should be excluded when visibility=specified', async () => {
					note.visibility = 'specified';

					const rendered = await rendererService.renderNote(note, author, false);

					expect(rendered.replies).not.toBeDefined();
				});
			});
		});

		describe('renderPersonRedacted', () => {
			it('should include minimal properties', async () => {
				const result = await rendererService.renderPersonRedacted(author);

				expect(result.type).toBe('Person');
				expect(result.id).toBeTruthy();
				expect(result.inbox).toBeTruthy();
				expect(result.sharedInbox).toBeTruthy();
				expect(result.endpoints?.sharedInbox).toBeTruthy();
				expect(result.url).toBeTruthy();
				expect(result.preferredUsername).toBe(author.username);
				expect(result.publicKey?.owner).toBe(result.id);
				expect(result._misskey_requireSigninToViewContents).toBe(author.requireSigninToViewContents);
				expect(result._misskey_makeNotesFollowersOnlyBefore).toBe(author.makeNotesFollowersOnlyBefore);
				expect(result._misskey_makeNotesHiddenBefore).toBe(author.makeNotesHiddenBefore);
				expect(result.discoverable).toBe(author.isExplorable);
				expect(result.hideOnlineStatus).toBe(author.hideOnlineStatus);
				expect(result.noindex).toBe(author.noindex);
				expect(result.indexable).toBe(!author.noindex);
				expect(result.enableRss).toBe(author.enableRss);
			});

			it('should not include sensitive properties', async () => {
				const result = await rendererService.renderPersonRedacted(author) as IActor;

				expect(result.name).toBeUndefined();
			});
		});

		describe('renderRepliesCollection', () => {
			it('should include type', async () => {
				const collection = await rendererService.renderRepliesCollection(note.id);

				expect(collection.type).toBe('OrderedCollection');
			});

			it('should include id', async () => {
				const collection = await rendererService.renderRepliesCollection(note.id);

				expect(collection.id).toBe(`${config.url}/notes/${note.id}/replies`);
			});

			it('should include first', async () => {
				const collection = await rendererService.renderRepliesCollection(note.id);

				expect(collection.first).toBe(`${config.url}/notes/${note.id}/replies?page=true`);
			});

			it('should include totalItems', async () => {
				const collection = await rendererService.renderRepliesCollection(note.id);

				expect(collection.totalItems).toBe(0);
			});
		});

		describe('renderRepliesCollectionPage', () => {
			describe('with untilId', () => {
				it('should include type', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.type).toBe('OrderedCollectionPage');
				});

				it('should include id', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.id).toBe(`${config.url}/notes/${note.id}/replies?page=true&until_id=abc123`);
				});

				it('should include partOf', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.partOf).toBe(`${config.url}/notes/${note.id}/replies`);
				});

				it('should include first', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.first).toBe(`${config.url}/notes/${note.id}/replies?page=true`);
				});

				it('should include totalItems', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.totalItems).toBe(0);
				});

				it('should include orderedItems', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, 'abc123');

					expect(collection.orderedItems).toBeDefined();
				});
			});

			describe('without untilId', () => {
				it('should include type', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.type).toBe('OrderedCollectionPage');
				});

				it('should include id', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.id).toBe(`${config.url}/notes/${note.id}/replies?page=true`);
				});

				it('should include partOf', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.partOf).toBe(`${config.url}/notes/${note.id}/replies`);
				});

				it('should include first', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.first).toBe(`${config.url}/notes/${note.id}/replies?page=true`);
				});

				it('should include totalItems', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.totalItems).toBe(0);
				});

				it('should include orderedItems', async () => {
					const collection = await rendererService.renderRepliesCollectionPage(note.id, undefined);

					expect(collection.orderedItems).toBeDefined();
				});
			});
		});

		describe('renderDocument', () => {
			describe('properties', () => {
				it('should expose width and height for documents', async () => {
					const rendered = rendererService.renderDocument({
						id: genAidx(Date.now()),
						type: 'application/pdf',
						url: 'https://example.com/files/test.pdf',
						properties: { width: 210, height: 297 },
						userHost: null,
						isLink: false,
					} as MiDriveFile);

					assert.strictEqual(rendered.type, 'Document');
					assert.strictEqual(rendered.mediaType, 'application/pdf');
					assert.strictEqual(rendered.width, 210);
					assert.strictEqual(rendered.height, 297);
				});

				it('should expose width and height for images', async () => {
					const rendered = rendererService.renderImage({
						id: genAidx(Date.now()),
						type: 'image/webp',
						url: 'https://example.com/files/test.webp',
						properties: { width: 1024, height: 768 },
						userHost: null,
						isLink: false,
					} as MiDriveFile);

					assert.strictEqual(rendered.type, 'Image');
					assert.strictEqual(rendered.mediaType, 'image/webp');
					assert.strictEqual(rendered.width, 1024);
					assert.strictEqual(rendered.height, 768);
				});

				it('should not expose width and height when missing', async () => {
					const rendered = rendererService.renderDocument({
						id: genAidx(Date.now()),
						type: 'video/webm',
						url: 'https://example.com/files/test.webm',
						properties: { },
						userHost: null,
						isLink: false,
					} as MiDriveFile);

					assert.strictEqual(rendered.width, undefined);
					assert.strictEqual(rendered.height, undefined);
				});
			});
		});
	});

	describe(ApPersonService, () => {
		describe('createPerson', () => {
			it('should trim publicKey', async () => {
				const actor = createRandomActor();
				actor.publicKey = {
					type: 'Key',
					id: `${actor.id}#main-key`,
					publicKeyPem: '  key material\t\n\r\n \n',
				};
				resolver.register(actor.id, actor);

				const user = await personService.createPerson(actor.id, resolver);
				const publicKey = await userPublickeysRepository.findOneBy({ userId: user.id });

				expect(publicKey).not.toBeNull();
				expect(publicKey?.keyPem).toBe('key material');
				mockConsole.assertNoErrors();
			});

			it('should accept SocialHome actor', async () => {
				// This is taken from a real SocialHome actor, including the 13,905 newline characters in the public key.
				const actor = {
					'@context': ['https://www.w3.org/ns/activitystreams', 'https://w3id.org/security/v1', {
						'pyfed': 'https://docs.jasonrobinson.me/ns/python-federation#',
						'diaspora': 'https://diasporafoundation.org/ns/',
						'manuallyApprovesFollowers': 'as:manuallyApprovesFollowers',
					}],
					id: 'https://socialhome.network/u/hq/',
					type: 'Person',
					inbox: 'https://socialhome.network/u/hq/inbox/',
					'diaspora:guid': '7538bd1b-d3a8-49a5-bf00-db63fcc9114f',
					'diaspora:handle': 'hq@socialhome.network',
					publicKey: {
						id: 'https://socialhome.network/u/hq/#main-key',
						owner: 'https://socialhome.network/u/hq/',
						publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAg39sDmTAJ7l9bl5jYLmj\nKYnDZJgRiO/WR+V1HEMEsRoEPTxJzWe+Ou7YTUhOOvDRu5ncEn3ictF3/BxhhQC1\nQwUKYlfuU1R7PyGqWtGm6300mDAmbq+eyC+fwV9FbkCm9npRatZfnZXZWuCgA6f7\nWmmBw09QVZQ6Ypu+7CF/Q6bv0E5B2hieTSbRgavdSkEopMyJhPs5/X6Hh4XYSi7t\nYEg9vD0d0J9QJSnCTYIZT145cV1DANV/4KjhKkYgvt4hLNOKZ1v4QC57K+PFna9N\ntxm1nMxwjpBPus8LQeDii/MwKoiZ7LBjeflm0C9AMFlNPB9iq3rEXo3eyCEb7Lyr\nEp+oqYNfopFIRPNfhBxtkx5ioUXty3cx1WnZtehqGdpOcb1wUatW5IjV8tlfLIr7\nrDNCxgGnScR6h7++BHYDdDVBgGUkC5ELIxxSMqlYMiBGVmYdIoAGO6nuqw4bp5l3\nUf07d28GoZgcRBVZWC/xOtRb7E6PTzsE7xd51UijusRC79lnapzTWY9GAY0ZYu+w\nbAxO7u3+Knr6EXZkGkmrElKIT2N6SPJY3Xo91+PT1Y77JMFkkWlEX9IO08fALsqg\nbMSKNQ8WfyHCTjaiH3n4BdgTjP4kRm2OhczxvgCFvtcOK+M60YdwM6MOZDEOVtGU\nGIYA1mtQW7a8jb5QPTQu9GcCAwEAAQ==\n-----END PUBLIC KEY-----' + ''.padEnd(13905, '\n'),
					},
					endpoints: { 'sharedInbox': 'https://socialhome.network/receive/public/' },
					followers: 'https://socialhome.network/u/hq/followers/',
					following: 'https://socialhome.network/u/hq/following/',
					icon: {
						type: 'Image',
						'pyfed:inlineImage': false,
						mediaType: 'image/png',
						url: 'https://socialhome.network/media/__sized__/profiles/Socialhome-dark-600-crop-c0-5__0-5-300x300.png',
					},
					manuallyApprovesFollowers: false,
					name: 'Socialhome HQ',
					outbox: 'https://socialhome.network/u/hq/outbox/',
					preferredUsername: 'hq',
					published: '2017-01-29T19:28:19+00:00',
					updated: '2025-02-17T23:11:30+00:00',
					url: 'https://socialhome.network/p/7538bd1b-d3a8-49a5-bf00-db63fcc9114f/',
				};
				resolver.register(actor.id, actor);
				resolver.register(actor.publicKey.id, actor.publicKey);
				resolver.register(actor.followers, { id: actor.followers, type: 'Collection', totalItems: 0, items: [] } satisfies ICollection);
				resolver.register(actor.following, { id: actor.following, type: 'Collection', totalItems: 0, items: [] } satisfies ICollection);
				resolver.register(actor.outbox, { id: actor.outbox, type: 'Collection', totalItems: 0, items: [] } satisfies ICollection);

				const user = await personService.createPerson(actor.id, resolver);
				const publicKey = await userPublickeysRepository.findOneBy({ userId: user.id });

				expect(user.uri).toBe(actor.id);
				expect(publicKey).not.toBeNull();
				mockConsole.assertNoErrors();
			});
		});
	});
});
