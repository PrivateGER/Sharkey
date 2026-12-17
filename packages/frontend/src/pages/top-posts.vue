<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkStickyContainer>
	<template #header><MkPageHeader :actions="headerActions" :tabs="headerTabs"/></template>
	<MkPullToRefresh :refresher="fetchPosts">
		<div class="_spacer" style="--MI_SPACER-w: 800px;">
			<div class="top-posts">
				<div v-if="!$i" class="empty">
					<img src="https://raw.githubusercontent.com/misskey-dev/misskey/develop/packages/frontend/assets/about-icon.png" class="_ghost"/>
					<div>{{ i18n.ts.signinRequired }}</div>
				</div>
				<div v-else-if="error" class="empty">
					<img src="https://raw.githubusercontent.com/misskey-dev/misskey/develop/packages/frontend/assets/about-icon.png" class="_ghost"/>
					<div>{{ error }}</div>
				</div>
				<div v-else-if="loading && posts.length === 0" class="empty">
					<MkLoading/>
				</div>
				<div v-else-if="posts.length === 0" class="empty">
					<img src="https://raw.githubusercontent.com/misskey-dev/misskey/develop/packages/frontend/assets/about-icon.png" class="_ghost"/>
					<div>{{ i18n.ts.noNotes }}</div>
				</div>
				<div v-else>
					<MkInfo v-if="showInfo" class="info" :closable="true" @close="hideInfo">
						<b>About Top Posts</b>
						<p>Top Posts shows up to 25 public posts and quotes from the past 24 hours.</p>
						<ul>
							<li>Reactions, renotes and replies raise a post’s score. Each extra interaction counts a little less.</li>
							<li>Scores halve every eight hours. Local posts get a 1.5× boost.</li>
							<li>The ten strongest posts from people you follow get a 2× boost. Other posts from them can still qualify.</li>
							<li>Each author gets up to two spots. Their second post scores 35% less.</li>
						</ul>
						<p>Select a score to see how it was calculated at the last update.</p>
					</MkInfo>

					<div class="timeline">
						<TransitionGroup name="post-list">
							<div v-for="post in posts" :key="post.note.id" class="post-item">
								<div class="post-content">
									<MkNote :note="post.note"/>
									<button class="score-badge _button" :aria-label="`Show how the score of ${formatNumber(post.score)} was calculated`" @click="showScoreDetails(post)">
										<i class="ph-trophy ph-bold"></i>
										<span>Score {{ formatNumber(post.score) }}</span>
										<i class="ph-info ph-bold"></i>
									</button>
								</div>
							</div>
						</TransitionGroup>
					</div>
				</div>
			</div>
		</div>
	</MkPullToRefresh>
</MkStickyContainer>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import type { entities } from 'misskey-js';
import MkNote from '@/components/MkNote.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import MkInfo from '@/components/MkInfo.vue';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { ensureSignin } from '@/i.js';
import { definePage } from '@/page.js';

const $i = ensureSignin();

type Post = entities.TopPostsResponse[number];

const posts = ref<Post[]>([]);
const error = ref<string | null>(null);
const loading = ref(true);
const showInfo = ref(localStorage.getItem('topPostsInfoDismissed') !== 'true');

const headerActions = computed(() => [{
	icon: 'ti ti-refresh',
	text: 'Refresh',
	handler: fetchPosts,
}]);

const headerTabs = computed(() => []);

async function fetchPosts() {
	loading.value = true;
	error.value = null;
	try {
		const data = await misskeyApi('top-posts', {
			limit: 25,
		});

		if (Array.isArray(data)) {
			posts.value = data;
		} else {
			posts.value = [];
			error.value = 'Unexpected API response format';
			console.error('Unexpected API response format', data);
		}
	} catch (err) {
		// API failures are rejected with the plain error object from the response, not an Error.
		error.value = err != null && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
			? err.message
			: 'Could not load top posts';
		console.error('Error fetching top posts:', err);
	} finally {
		loading.value = false;
	}
}

function showScoreDetails(post: Post) {
	const { engagement, recency, local, diversity, following } = post.scoreExplanation.components;
	const followReason = !following.is_following ? 'You don’t follow this author'
		: following.boost > 1 ? 'Top ten from people you follow' : 'Following, outside the top ten';

	os.alert({
		type: 'info',
		title: `Score ${formatNumber(post.score)}`,
		text: `${post.scoreExplanation.formula}
${formatNumber(engagement.score)} × ${formatNumber(recency.factor)} × ${local.factor} × ${diversity.factor} × ${following.boost}

Engagement • ${formatNumber(engagement.score)}
${engagement.formula}
${engagement.renotes.count} renotes × ${engagement.renotes.weight} = ${engagement.renotes.contribution}
√${engagement.replies.count} replies ≈ ${formatNumber(engagement.replies.contribution)}
${engagement.reactions.count} reactions

${formatNumber(recency.hours_old, 1)} hours old • ×${formatNumber(recency.factor)}
${local.factor > 1 ? 'Local post' : 'Remote post'} • ×${local.factor}
${diversity.factor < 1 ? 'Second' : 'First'} post by this author • ×${diversity.factor}
${followReason} • ×${following.boost}`,
	});
}

function formatNumber(num: number, precision = 2): string {
	return (Math.round(num * Math.pow(10, precision)) / Math.pow(10, precision)).toString();
}

function hideInfo() {
	showInfo.value = false;
	localStorage.setItem('topPostsInfoDismissed', 'true');
}

onMounted(() => {
	fetchPosts();
});

definePage(() => ({
	title: 'Top Posts',
	icon: 'ph-trend-up ph-bold ph-lg',
}));
</script>

<style lang="scss" scoped>
.top-posts {
	margin: var(--MI-margin);
}

.info {
	padding: 8px;
	border-radius: 8px;
	margin: 20px;

	:deep(p) {
		margin: 0.5em 0;
	}

	:deep(ul) {
		margin: 0.5em 0;
		padding-left: 1.5em;
	}

	:deep(li) {
		margin: 0.3em 0;
	}
}

.post-list-enter-active,
.post-list-leave-active {
	transition: all 0.3s ease;
}

.post-list-enter-from,
.post-list-leave-to {
	opacity: 0;
	transform: translateY(10px);
}

.post-item {
	background: color-mix(in srgb, var(--MI_THEME-panel) 65%, transparent);

	&:not(:last-child) {
		border-bottom: 1px solid var(--MI_THEME-divider);
	}
}

.post-content {
	display: flow-root;
}

.score-badge {
	display: flex;
	align-items: center;
	gap: 0.4em;
	margin: 0 var(--MI-margin) 12px auto;
	padding: 4px 10px;
	border-radius: var(--MI-radius-ellipse);
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 0.85em;
	font-weight: bold;
	font-variant-numeric: tabular-nums;

	&:hover, &:focus-visible {
		background: var(--MI_THEME-accent);
		color: var(--MI_THEME-fgOnAccent);
	}
}

.empty {
	margin: auto;
	padding: 32px;
	text-align: center;
	color: var(--MI_THEME-fg);

	img {
		vertical-align: middle;
		height: 128px;
		margin-bottom: 16px;
		opacity: 0.5;
	}
}
</style>
