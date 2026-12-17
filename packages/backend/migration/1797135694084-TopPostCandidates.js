/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { TopPostsOptimize1746304875484 } from './1746304875484-OptimizeTopPosts.js';

export class TopPostCandidates1797135694084 {
	name = 'TopPostCandidates1797135694084'

	async up(queryRunner) {
		await queryRunner.query(`
			DROP MATERIALIZED VIEW IF EXISTS top_interesting_posts_for_local_users;
			CREATE MATERIALIZED VIEW top_interesting_posts_for_local_users AS
			WITH counts AS MATERIALIZED (
				SELECT n.id AS post_id, n."userId" AS author_id, n.created_at,
					EXTRACT(EPOCH FROM (now() - n.created_at))::float8 / 3600 AS hours_old,
					CASE WHEN n."userHost" IS NULL THEN 1.5 ELSE 1 END::float8 AS local_factor,
					GREATEST(n."renoteCount", 0) AS renotes,
					GREATEST(n."repliesCount", 0) AS replies,
					(SELECT COALESCE(SUM(GREATEST(value::int, 0)), 0)::float8
					 FROM jsonb_each_text(n.reactions)) AS reactions
				FROM note n
				JOIN "user" a ON a.id = n."userId"
				WHERE n.created_at BETWEEN now() - INTERVAL '24 hours' AND now()
					AND n.visibility = 'public' AND n."channelId" IS NULL AND n."replyId" IS NULL
					AND (n."renoteId" IS NULL OR n.text IS NOT NULL OR n.cw IS NOT NULL
						OR n."hasPoll" OR n."fileIds" != '{}')
					AND NOT a."isSuspended" AND NOT a."isDeleted" AND a."isExplorable"
					AND (n."renoteCount" > 0 OR n."repliesCount" > 0 OR n.reactions != '{}')
			), scored AS (
				SELECT counts.*,
					ln(1 + 2 * renotes + sqrt(replies) + reactions) AS engagement,
					power(0.5::float8, hours_old / 8) AS recency
				FROM counts
				WHERE renotes + replies + reactions > 0
			), ranked AS (
				SELECT scored.*, row_number() OVER (
					PARTITION BY author_id ORDER BY engagement * recency DESC, created_at DESC, post_id DESC
				) AS author_rank
				FROM scored
			), diverse AS (
				SELECT ranked.*, CASE WHEN author_rank = 1 THEN 1 ELSE 0.65 END::float8 AS author_factor
				FROM ranked WHERE author_rank <= 2
			)
			SELECT diverse.*, engagement * recency * local_factor * author_factor AS base_score
			FROM diverse;

			CREATE UNIQUE INDEX idx_top_posts_post ON top_interesting_posts_for_local_users (post_id);
			CREATE INDEX idx_top_posts_score ON top_interesting_posts_for_local_users (base_score DESC, created_at DESC, post_id DESC);
			CREATE INDEX idx_top_posts_author ON top_interesting_posts_for_local_users (author_id);
		`);
	}

	async down(queryRunner) {
		await new TopPostsOptimize1746304875484().up(queryRunner);
		await queryRunner.query(`
			CREATE UNIQUE INDEX idx_top_interesting_posts_user_post ON top_interesting_posts_for_local_users (user_id, post_id);
			CREATE INDEX idx_top_interesting_posts_user_rank ON top_interesting_posts_for_local_users (user_id, rank);
		`);
	}
}
