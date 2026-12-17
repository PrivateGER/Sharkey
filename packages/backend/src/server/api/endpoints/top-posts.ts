/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { NotBrackets } from 'typeorm';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MiFollowing, type NotesRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { topPostScoreExplanation } from '@/models/json-schema/top-post.js';
import { DI } from '@/di-symbols.js';
import { explainTopPost, rankTopPosts, type TopPostCandidate } from '@/misc/top-posts.js';
import type { Packed } from '@/misc/json-schema.js';

export const meta = {
	tags: ['notes'],
	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				note: {
					type: 'object',
					optional: false, nullable: false,
					ref: 'Note',
				},
				score: {
					type: 'number',
					optional: false, nullable: false,
				},
				scoreExplanation: topPostScoreExplanation,
			},
		},
	},

	limit: {
		duration: 1000 * 60,
		max: 30,
		minInterval: 500,
	},
} as const;

// How many visible candidates to rank from each of the followed and discovery pools.
const POOL_SIZE = 100;

export const paramDef = {
	type: 'object',
	properties: {
		limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const pools = await Promise.all([this.fetchPool(me, true), this.fetchPool(me, false)]);
			const candidates = pools.flatMap(pool => pool.candidates);
			if (candidates.length === 0) return [];

			const notes = new Map(pools.flatMap(pool => pool.notes).map(note => [note.id, note]));
			const packed = new Map<string, Packed<'Note'>>();
			let ranked = rankTopPosts(candidates.filter(p => notes.has(p.post_id)));
			let batch = ranked.slice(0, ps.limit);
			while (batch.length > 0) {
				const results = await this.noteEntityService.packMany(batch.map(p => notes.get(p.post_id)!), me);
				for (const note of results) {
					if (!note.isHidden && note.visibility === 'public') packed.set(note.id, note);
				}
				for (const { post_id } of batch) {
					if (!packed.has(post_id)) notes.delete(post_id);
				}
				if (ranked.slice(0, ps.limit).every(p => packed.has(p.post_id))) break;
				// A note hidden during packing can free up a follow boost for the next eligible note.
				ranked = rankTopPosts(candidates.filter(p => notes.has(p.post_id)));
				batch = ranked.filter(p => !packed.has(p.post_id)).slice(0, 25);
			}
			return ranked.slice(0, ps.limit).map(item => ({
				note: packed.get(item.post_id)!, score: item.score, scoreExplanation: explainTopPost(item),
			}));
		});
	}

	/**
	 * Fetches the strongest candidates the reader can see, from authors they follow or from everyone else.
	 * Exclusions run in the same query as the limit, so that excluded notes cannot use up the pool.
	 */
	private async fetchPool(me: MiLocalUser, following: boolean) {
		const query = this.notesRepository.createQueryBuilder('note')
			.innerJoin('top_interesting_posts_for_local_users', 'p', 'p.post_id = note.id')
			.addSelect('to_jsonb(p)', 'candidate');

		if (following) {
			// Joined ahead of the other tables, so that the planner can start from the reader's follows.
			query.innerJoin(MiFollowing, 'followed', 'followed.followerId = :meId AND followed.followeeId = p.author_id');
		} else {
			query.andWhere(new NotBrackets(qb => this.queryService.orFollowingUser(qb, ':meId', 'p.author_id')));
		}

		query
			.innerJoinAndSelect('note.user', 'user')
			.andWhere('p.author_id <> :meId AND p.created_at >= now() - INTERVAL \'24 hours\'', { meId: me.id })
			.andWhere('note.visibility = \'public\' AND note.channelId IS NULL AND note.replyId IS NULL')
			.andWhere('user.isExplorable = TRUE AND user.isDeleted = FALSE')
			.orderBy('p.base_score', 'DESC')
			.addOrderBy('p.created_at', 'DESC')
			.addOrderBy('p.post_id', 'DESC')
			.limit(POOL_SIZE);

		this.queryService.generateExcludedRenotesQueryForNotes(query);
		this.queryService.generateBlockedHostQueryForNote(query);
		this.queryService.generateSuspendedUserQueryForNote(query);
		this.queryService.generateSilencedUserQueryForNotes(query, me);
		this.queryService.generateMutedUserQueryForNotes(query, me);
		this.queryService.generateMutedNoteThreadQuery(query, me);
		this.queryService.generateBlockedUserQueryForNotes(query, me);
		this.queryService.andNotBlockingUser(query, ':meId', 'note.userId');
		this.queryService.andNotBlockingUser(query, ':meId', 'note.renoteUserId');

		const { entities, raw } = await query.getRawAndEntities<{ candidate: Omit<TopPostCandidate, 'is_following'> }>();
		return {
			notes: entities,
			candidates: raw.map(row => ({ ...row.candidate, is_following: following })),
		};
	}
}
