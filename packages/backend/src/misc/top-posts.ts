/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface TopPostCandidate {
	post_id: string;
	author_id: string;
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

// Scores only tie exactly between posts of the same age, so the newer ID is tiebreak enough.
function byDescending<T extends { post_id: string }>(score: (post: T) => number) {
	return (a: T, b: T) => score(b) - score(a) || (a.post_id < b.post_id ? 1 : a.post_id > b.post_id ? -1 : 0);
}

/**
 * Applies the factors that depend on which candidates the reader can see.
 * Call it again with the remaining candidates whenever one is removed.
 */
export function rankTopPosts(candidates: TopPostCandidate[]) {
	// The view marks an author's second post down. That only stands while their first post is still a candidate.
	const authorsWithFirstPost = new Set(candidates.filter(p => p.author_factor === 1).map(p => p.author_id));
	let followed = 0;
	return candidates
		.map(post => {
			const author_factor = authorsWithFirstPost.has(post.author_id) ? post.author_factor : 1;
			return { ...post, author_factor, base_score: post.engagement * post.recency * post.local_factor * author_factor };
		})
		.sort(byDescending(post => post.base_score))
		.map(post => {
			if (post.is_following) followed++;
			const boost = post.is_following && followed <= 10 ? 2 : 1;
			return { ...post, boost, score: post.base_score * boost };
		})
		.sort(byDescending(post => post.score));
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
