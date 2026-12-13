/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface TopPostCandidate {
	post_id: string;
	renotes: number;
	replies: number;
	reactions: number;
	engagement: number;
	hours_old: number;
	recency: number;
	local_factor: number;
	author_factor: number;
	base_score: number;
	is_following: boolean;
}

export function rankTopPosts(candidates: TopPostCandidate[]) {
	let followed = 0;
	return candidates.map(post => {
		if (post.is_following) followed++;
		const boost = post.is_following && followed <= 10 ? 2 : 1;
		return { ...post, boost, score: post.base_score * boost };
	}).sort((a, b) => b.score - a.score);
}

export function explainTopPost(post: ReturnType<typeof rankTopPosts>[number]) {
	return {
		total_score: post.score,
		formula: 'engagement × recency × local × author variety × following',
		components: {
			engagement: {
				score: post.engagement,
				formula: 'ln(1 + 2 × renotes + √replies + reactions)',
				renotes: { count: post.renotes, weight: 2, contribution: 2 * post.renotes },
				replies: { count: post.replies, contribution: Math.sqrt(post.replies) },
				reactions: { count: post.reactions, weight: 1, contribution: post.reactions },
			},
			recency: { hours_old: post.hours_old, factor: post.recency, formula: '0.5 ^ (hours_old / 8)' },
			local: { factor: post.local_factor },
			diversity: { factor: post.author_factor },
			following: { is_following: post.is_following, boost: post.boost },
		},
	};
}
