/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { NotesRepository } from '@/models/_.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { topPostScoreExplanation } from '@/models/json-schema/top-post.js';
import { DI } from '@/di-symbols.js';
import { explainTopPost, rankTopPosts, type TopPostCandidate } from '@/misc/top-posts.js';
import type { Packed } from '@/misc/json-schema.js';
import type { DataSource } from 'typeorm';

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

		@Inject(DI.db)
		private db: DataSource,

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const candidates = await this.db.query<TopPostCandidate[]>(`
				WITH eligible AS NOT MATERIALIZED (
					SELECT * FROM top_interesting_posts_for_local_users
					WHERE author_id <> $1 AND created_at >= now() - INTERVAL '24 hours'
				)
				(SELECT p.*, true AS is_following FROM eligible p
				 JOIN following f ON f."followerId" = $1 AND f."followeeId" = p.author_id
				 ORDER BY base_score DESC, created_at DESC, post_id DESC LIMIT 100)
				UNION ALL
				(SELECT p.*, false AS is_following FROM eligible p
				 WHERE NOT EXISTS (SELECT 1 FROM following f WHERE f."followerId" = $1 AND f."followeeId" = p.author_id)
				 ORDER BY base_score DESC, created_at DESC, post_id DESC LIMIT 100)
				ORDER BY base_score DESC, created_at DESC, post_id DESC
			`, [me.id]);
			if (candidates.length === 0) return [];

			const query = this.notesRepository.createQueryBuilder('note')
				.where('note.id IN (:...ids)', { ids: candidates.map(p => p.post_id) })
				.innerJoinAndSelect('note.user', 'user')
				.andWhere('note.visibility = \'public\' AND note.channelId IS NULL AND note.replyId IS NULL')
				.andWhere('user.isExplorable = TRUE AND user.isDeleted = FALSE');

			this.queryService.generateExcludedRenotesQueryForNotes(query);
			this.queryService.generateBlockedHostQueryForNote(query);
			this.queryService.generateSuspendedUserQueryForNote(query);
			this.queryService.generateSilencedUserQueryForNotes(query, me);
			this.queryService.generateMutedUserQueryForNotes(query, me);
			this.queryService.generateMutedNoteThreadQuery(query, me);
			this.queryService.generateBlockedUserQueryForNotes(query, me);
			this.queryService.andNotBlockingUser(query, ':meId', 'note.userId');
			this.queryService.andNotBlockingUser(query, ':meId', 'note.renoteUserId');

			const notes = new Map((await query.getMany()).map(note => [note.id, note]));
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
}
