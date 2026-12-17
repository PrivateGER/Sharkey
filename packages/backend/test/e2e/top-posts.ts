/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { api, initTestDb, post, signup } from '../utils.js';
import { TopPostCandidates1797135694084 } from '../../migration/1797135694084-TopPostCandidates.js';
import { genAidx } from '@/misc/id/aidx.js';
import { MiFollowing, MiMuting, MiNote, MiUser, MiUserProfile } from '@/models/_.js';
import type { DataSource } from 'typeorm';
import type * as misskey from 'misskey-js';

describe('Top Posts', () => {
	let db: DataSource;
	let reader: misskey.entities.SignupResponse;
	let friend: misskey.entities.SignupResponse;
	let stranger: misskey.entities.SignupResponse;

	beforeAll(async () => {
		db = await initTestDb(true);
		await db.query('ALTER TABLE note ADD created_at timestamp DEFAULT CURRENT_TIMESTAMP');
		await new TopPostCandidates1797135694084().up(db);
		reader = await signup();
		friend = await signup();
		stranger = await signup();
	});

	afterAll(async () => {
		await db.query('DROP MATERIALIZED VIEW IF EXISTS top_interesting_posts_for_local_users');
		await db.destroy();
	});

	beforeEach(async () => {
		await db.query('DELETE FROM note');
		await db.query('DELETE FROM following');
		await db.query('DELETE FROM muting');
		await db.query('DELETE FROM blocking');
	});

	async function refresh() {
		await db.query('REFRESH MATERIALIZED VIEW CONCURRENTLY top_interesting_posts_for_local_users');
	}

	async function candidate(author: typeof friend, reactions: number, hoursOld = 0) {
		const note = await post(author, { text: 'Candidate' });
		await db.query(`UPDATE note SET reactions = $2, created_at = now() - $3 * interval '1 hour' WHERE id = $1`,
			[note.id, { like: reactions }, hoursOld]);
		return note.id;
	}

	// Bulk helpers for tests that need more authors than signing up one by one allows.
	async function insertAuthors(prefix: string, count: number) {
		const now = Date.now();
		const authors = Array.from({ length: count }, (_, i) => ({
			id: genAidx(now), username: prefix + i, usernameLower: prefix + i,
		}));
		await db.getRepository(MiUser).insert(authors);
		await db.getRepository(MiUserProfile).insert(authors.map(author => ({ userId: author.id })));
		return authors;
	}

	async function insertCandidates(authors: { id: string }[], reactions: (index: number) => number) {
		const now = Date.now();
		const notes = authors.map((author, i) => ({
			id: genAidx(now), userId: author.id, text: 'Candidate', visibility: 'public' as const,
			reactions: { like: reactions(i) },
		}));
		await db.getRepository(MiNote).insert(notes);
		return notes.map(note => note.id);
	}

	async function follow(authors: { id: string }[]) {
		const now = Date.now();
		await db.getRepository(MiFollowing).insert(authors.map(author => ({
			id: genAidx(now), followerId: reader.id, followeeId: author.id,
		})));
	}

	async function feed(limit = 25) {
		const res = await api('top-posts', { limit }, reader);
		if (res.status !== 200) throw new Error(JSON.stringify(res.body));
		return res.body;
	}

	test('a personalized feed requires credentials and is empty without eligible notes', async () => {
		await refresh();
		expect((await api('top-posts', {})).status).toBe(401);
		expect(await feed()).toEqual([]);
	});

	test('finds followed posts below the discovery cutoff and leaves room for discovery', async () => {
		const authors = await insertAuthors('author', 120);
		await follow(authors.slice(0, 12));
		const notes = await insertCandidates(authors, i => i < 12 ? 9 : 24);
		await refresh();

		const results = await feed();
		const expected = [...notes.slice(2, 12).reverse(), ...notes.slice(-15).reverse()];
		expect(results.map(p => p.note.id)).toEqual(expected);
		expect((await feed(5)).map(p => p.note.id)).toEqual(expected.slice(0, 5));
	});

	test('follows change the ranking without waiting for a refresh, and scores explain the result', async () => {
		const popular = await candidate(stranger, 24);
		const personal = await candidate(friend, 8);
		await db.query(`UPDATE note SET "renoteCount" = 2, "repliesCount" = 4, reactions = '{"a":3,"b":5}' WHERE id = $1`, [personal]);
		await refresh();
		expect((await feed(1))[0].note.id).toBe(popular);
		await api('following/create', { userId: friend.id }, reader);
		const results = await feed();
		expect(results.map(p => p.note.id)).toEqual([personal, popular]);
		expect(results[0].score).toBeCloseTo(Math.log(15) * 1.5 * 2, 2);
		expect(results[0].scoreExplanation).toMatchObject({
			total_score: results[0].score,
			components: {
				engagement: { reactions: { count: 8 }, replies: { contribution: 2 }, renotes: { contribution: 4 } },
				following: { is_following: true, boost: 2 },
			},
		});
	});

	test('applies time decay, dampens repeat authors and caps them at two', async () => {
		const first = await candidate(friend, 100);
		const second = await candidate(friend, 80);
		await candidate(friend, 60);
		const different = await candidate(stranger, 30);
		const older = await candidate(stranger, 100, 8);
		await refresh();
		const results = await feed();
		expect(results.map(p => p.note.id)).toEqual([first, different, second, older]);
		expect(results[3].score / results[0].score).toBeCloseTo(0.5 * 0.65, 3);
	});

	test('keeps quotes but skips replies, bare boosts, private, future, expired, own and unengaged notes', async () => {
		const original = await candidate(reader, 100);
		const quote = await post(friend, { text: 'A new perspective', renoteId: original });
		await post(friend, { renoteId: original });
		await post(friend, { text: 'Reply', replyId: original });
		await post(friend, { text: 'Private', visibility: 'followers' });
		await db.query(`UPDATE note SET reactions = '{"like":100}'`);
		await candidate(stranger, 0);
		await candidate(stranger, 500, -1);
		await candidate(stranger, 500, 25);
		await refresh();
		expect((await feed()).map(p => p.note.id)).toEqual([quote.id]);
	});

	test('rechecks visibility, mutes and blocks after refresh and fills the page from lower ranks', async () => {
		const muted = await signup();
		const blocked = await signup();
		const blocker = await signup();
		const hidden = await candidate(friend, 200);
		await candidate(muted, 180);
		await candidate(blocked, 150);
		await candidate(blocker, 100);
		const visible = await candidate(stranger, 2);
		await refresh();
		await db.query(`UPDATE note SET visibility = 'home' WHERE id = $1`, [hidden]);
		await api('mute/create', { userId: muted.id }, reader);
		await api('blocking/create', { userId: blocked.id }, reader);
		await api('blocking/create', { userId: reader.id }, blocker);
		expect((await feed(1)).map(p => p.note.id)).toEqual([visible]);
	});

	test('drops stale candidates when a thread is muted or an author opts out of discovery', async () => {
		const thread = await candidate(stranger, 60);
		const optedOut = await signup();
		await candidate(optedOut, 100);
		const deleted = await candidate(friend, 70);
		await refresh();
		await api('notes/thread-muting/create', { noteId: thread }, reader);
		await db.query('UPDATE "user" SET "isExplorable" = false WHERE id = $1', [optedOut.id]);
		await db.query('DELETE FROM note WHERE id = $1', [deleted]);
		expect(await feed()).toEqual([]);
	});

	test('backfills when a public note becomes followers-only during packing', async () => {
		const restricted = await signup();
		await candidate(restricted, 200);
		const visible = await candidate(stranger, 3);
		await refresh();
		await api('i/update', { makeNotesFollowersOnlyBefore: Math.ceil(Date.now() / 1000) + 60 }, restricted);
		expect((await feed(1)).map(p => p.note.id)).toEqual([visible]);
	});

	test('looks past excluded posts that outrank every visible one in both pools', async () => {
		const mutedFollowed = await insertAuthors('mutedfollowed', 105);
		const mutedStrangers = await insertAuthors('mutedstranger', 105);
		await insertCandidates([...mutedFollowed, ...mutedStrangers], () => 500);
		const fromFriend = await candidate(friend, 2);
		const fromStranger = await candidate(stranger, 3);
		await refresh();
		await follow([...mutedFollowed, friend]);
		await db.getRepository(MiMuting).insert([...mutedFollowed, ...mutedStrangers].map(author => ({
			id: genAidx(Date.now()), muterId: reader.id, muteeId: author.id,
		})));
		expect((await feed()).map(p => p.note.id)).toEqual([fromFriend, fromStranger]);
	});

	test('scores an author\'s second post in full when the reader cannot see their first', async () => {
		const first = await candidate(friend, 100);
		const second = await candidate(friend, 80);
		const different = await candidate(stranger, 30);
		await refresh();
		// Marked down, the second post ranks below the stranger's. At full score it ranks above.
		expect((await feed()).map(p => p.note.id)).toEqual([first, different, second]);
		await api('notes/thread-muting/create', { noteId: first }, reader);
		const results = await feed();
		expect(results.map(p => p.note.id)).toEqual([second, different]);
		expect(results[0].score).toBeCloseTo(Math.log(81) * 1.5, 2);
		expect(results[0].scoreExplanation.components.diversity.factor).toBe(1);
	});

	test('passes a follow boost on when a boosted post is hidden during packing', async () => {
		const restricted = await signup();
		const followed = await insertAuthors('boosted', 10);
		await follow([restricted, ...followed]);
		// Eleven followed posts: the restricted one is strongest, so the weakest starts out as the eleventh, unboosted.
		await candidate(restricted, 40);
		const fromFollowed = await insertCandidates(followed, i => 30 - i);
		const fromStranger = await candidate(stranger, 60);
		await refresh();
		const before = await feed();
		expect(before.map(p => p.note.id).slice(-2)).toEqual([fromStranger, fromFollowed[9]]);
		expect(before[11].scoreExplanation.components.following).toEqual({ is_following: true, boost: 1 });

		await api('i/update', { makeNotesFollowersOnlyBefore: Math.ceil(Date.now() / 1000) + 60 }, restricted);
		const results = await feed();
		expect(results.map(p => p.note.id)).toEqual([...fromFollowed, fromStranger]);
		expect(results[9].scoreExplanation.components.following).toEqual({ is_following: true, boost: 2 });
		expect(results[9].score).toBeCloseTo(Math.log(22) * 1.5 * 2, 2);
		expect(results[9].score).toBeCloseTo(before[11].score * 2, 2);
	});

	test('rollback restores viewer rankings and concurrent refresh', async () => {
		const noteId = await candidate(friend, 10);
		const migration = new TopPostCandidates1797135694084();
		await migration.down(db);
		try {
			await refresh();
			expect(await db.query('SELECT post_id FROM top_interesting_posts_for_local_users WHERE user_id = $1 AND rank = 1', [reader.id]))
				.toEqual([{ post_id: noteId }]);
		} finally {
			await migration.up(db);
		}
	});
});
