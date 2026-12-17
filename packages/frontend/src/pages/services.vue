<!--
SPDX-FileCopyrightText: PrivateGER and other Sharkey contributors
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :tabs="headerTabs" :swipable="true">
	<div v-if="tab === 'features'" class="_spacer" style="--MI_SPACER-w: 800px; --MI_SPACER-min: 20px;">
		<div class="_gaps_m">
			<div class="_panel" :class="$style.banner">
				<img :src="logoUrl" alt="" :class="$style.bannerLogo"/>
				<div :class="$style.bannerTitle">Welcome to PlasmaTrap</div>
				<div :class="$style.bannerText">
					PlasmaTrap runs a modified version of Sharkey, so quite a few things work differently here than on other servers. This page lists what we have added, along with the other services we host next to it.
				</div>
			</div>

			<FormSection first>
				<template #label>Chat</template>
				<template #description>Our Fluxer and Discord are bridged, so messages sent in one show up in the other and you can join whichever you prefer.</template>

				<div class="_gaps_s">
					<FormLink to="https://chat.plasmatrap.com/" external>
						<template #icon><img :src="fluxerlogo" alt="" :class="$style.linkLogo"/></template>
						Fluxer
						<template #suffix>Our own instance</template>
					</FormLink>
					<FormLink to="https://discord.gg/2yFXBDAPAJ" external>
						<template #icon><i class="ph-discord-logo ph-bold ph-lg"></i></template>
						Discord
					</FormLink>
				</div>
			</FormSection>

			<FormSection v-for="group in featureGroups" :key="group.title">
				<template #label>{{ group.title }}</template>

				<div class="_gaps_s">
					<MkFolder v-for="feature in group.features" :key="feature.title">
						<template #icon><i :class="feature.icon"></i></template>
						<template #label>{{ feature.title }}</template>
						<template #caption>{{ feature.caption }}</template>
						<template v-if="feature.beta" #suffix><span :class="$style.beta">{{ i18n.ts.beta }}</span></template>

						<div class="_gaps_m">
							<div v-for="paragraph in feature.body" :key="paragraph">{{ paragraph }}</div>
							<ul v-if="feature.points" :class="$style.points">
								<li v-for="point in feature.points" :key="point.text"><code v-if="point.code">{{ point.code }}</code> {{ point.text }}</li>
							</ul>
							<FormLink v-if="feature.link" :to="feature.link.to">
								<template #icon><i :class="feature.icon"></i></template>
								{{ feature.link.label }}
							</FormLink>
						</div>
					</MkFolder>
				</div>
			</FormSection>
		</div>
	</div>

	<div v-else-if="tab === 'services'" class="_spacer" style="--MI_SPACER-w: 800px; --MI_SPACER-min: 20px;">
		<div class="_gaps_m">
			<div>There are several more things being hosted by PlasmaTrap, we aren't just a Sharkey server!</div>

			<div class="_gaps_s">
				<MkFolder>
					<template #icon><i class="ph-planet ph-bold ph-lg"></i></template>
					<template #label>PlasmaTrap.NET</template>
					<template #caption>Sister instance running Iceshrimp.NET</template>

					<div class="_gaps_m">
						<div>PlasmaTrap.NET is our sister instance running Iceshrimp.NET, another ActivityPub-compatible social media platform. While PlasmaTrap runs on Sharkey (based on Misskey), PlasmaTrap.NET offers an alternative experience with Iceshrimp.NET's more Mastodon-like functionality. If you don't get along with its own web interface, the Mastodon and Akkoma ones are available as well.</div>
						<div class="_gaps_s">
							<FormLink to="https://shrimp.plasmatrap.net" external>
								<template #icon><i class="ph-planet ph-bold ph-lg"></i></template>
								Open PlasmaTrap.NET
							</FormLink>
							<FormLink to="https://mastodon.plasmatrap.net/" external>
								<template #icon><i class="ph-app-window ph-bold ph-lg"></i></template>
								Mastodon interface
							</FormLink>
							<FormLink to="https://akkoma.plasmatrap.net/" external>
								<template #icon><i class="ph-app-window ph-bold ph-lg"></i></template>
								Akkoma interface
							</FormLink>
						</div>
					</div>
				</MkFolder>

				<MkFolder>
					<template #icon><img :src="uptimekumalogo" alt="" :class="$style.folderLogo"/></template>
					<template #label>Uptime Kuma</template>
					<template #caption>Status page</template>

					<div class="_gaps_m">
						<div>Uptime Kuma is used for the status page for PlasmaTrap. It shows the current status of all services, as well as historical data.</div>
						<FormLink to="https://status.plasmatrap.com/status/plasmatrap" external>
							<template #icon><i class="ph-heartbeat ph-bold ph-lg"></i></template>
							View status page
						</FormLink>
					</div>
				</MkFolder>

				<MkFolder>
					<template #icon><img :src="excalidrawlogo" alt="" :class="$style.folderLogo"/></template>
					<template #label>Excalidraw</template>
					<template #caption>Whiteboard</template>

					<div class="_gaps_m">
						<div>Excalidraw is a whiteboard tool that lets you sketch diagrams that have a hand-drawn feel to them. Data is stored locally in the browser and never reaches the server.</div>
						<MkInfo warn>The sharing and collaboration features are not enabled.</MkInfo>
						<FormLink to="https://draw.plasmatrap.com" external>
							<template #icon><i class="ph-pencil-simple-line ph-bold ph-lg"></i></template>
							Open Excalidraw
						</FormLink>
					</div>
				</MkFolder>

				<MkFolder>
					<template #icon><img :src="ntfylogo" alt="" :class="$style.folderLogo"/></template>
					<template #label>Ntfy</template>
					<template #caption>Push notifications</template>

					<div class="_gaps_m">
						<div>Ntfy is a simple notification service that allows you to send notifications to your phone, computer, or other devices. It's extremely easy to integrate into things, posting messages is just one single HTTP request.</div>
						<FormLink to="https://ntfy.plasmatrap.com" external>
							<template #icon><i class="ph-bell-ringing ph-bold ph-lg"></i></template>
							Open Ntfy
						</FormLink>
					</div>
				</MkFolder>

				<MkFolder>
					<template #icon><img :src="bskylogo" alt="" :class="$style.folderLogo"/></template>
					<template #label>Bluesky PDS</template>
					<template #caption>Invite only</template>

					<div class="_gaps_m">
						<MkInfo warn>
							Bluesky is <b>NOT</b> a fully decentralized protocol, account identifiers are currently stored in a centralized database controlled by Bluesky. Alternatives to this are seemingly being explored.<br/>
							The PDS itself is also beta software.<br/>
							Migrations are a manual process and not fully finished.<br/>
							Here be dragons. If things go wrong, I cannot help you.
						</MkInfo>
						<div>Bluesky is the main implementation of ATProto, a protocol that aims to be a decentralized social media protocol, similar to ActivityPub. The PDS is a server storing user content.</div>
						<div>To receive an invite code for the PlasmaTrap PDS, send a message to <MkMention username="admin" host="plasmatrap.com"/>.</div>
					</div>
				</MkFolder>

				<MkFolder>
					<template #icon><img :src="torlogo" alt="" :class="$style.folderLogo"/></template>
					<template #label>Hidden Service</template>
					<template #caption>PlasmaTrap over Tor</template>

					<div class="_gaps_m">
						<div>PlasmaTrap is also available as a Tor hidden service, which is a mirror of the main site and will behave mostly the same. It's a bit slower than the main site (but still a very fast Hidden Service). It will be available wherever you can connect to Tor.</div>
						<FormLink to="http://plasmalm6ssxnlmwuq7jxhiusttqmrip4xrx7lj5zvyefgmb34miwjqd.onion" external>
							<template #icon><i class="ph-globe-hemisphere-west ph-bold ph-lg"></i></template>
							Open hidden service
						</FormLink>
					</div>
				</MkFolder>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkMention from '@/components/MkMention.vue';
import FormLink from '@/components/form/link.vue';
import FormSection from '@/components/form/section.vue';
import ntfylogo from '/client-assets/ntfy.svg';
import bskylogo from '/client-assets/bsky.svg';
import torlogo from '/client-assets/tor.svg';
import excalidrawlogo from '/client-assets/excalidraw.svg';
import uptimekumalogo from '/client-assets/uptimekuma.svg';
import fluxerlogo from '/client-assets/fluxer.png';

type Feature = {
	icon: string;
	title: string;
	caption: string;
	beta?: boolean;
	body: string[];
	points?: {
		code?: string;
		text: string;
	}[];
	link?: {
		to: string;
		label: string;
	};
};

type FeatureGroup = {
	title: string;
	features: Feature[];
};

const props = withDefaults(defineProps<{
	initialTab?: string;
}>(), {
	initialTab: 'features',
});

const logoUrl = 'https://minio.plasmatrap.com/plasmatrap/b3839ce5-d4e9-428e-b6f9-28a325ea65b2.webp';

const tab = ref(props.initialTab === 'services' ? 'services' : 'features');

const headerTabs = computed<Tab[]>(() => [{
	key: 'features',
	title: 'Features',
	icon: 'ph-star ph-bold ph-lg',
}, {
	key: 'services',
	title: 'Services',
	icon: 'ph-hard-drives ph-bold ph-lg',
}]);

// Everything listed here is specific to PlasmaTrap's fork: keep it in step with what is actually deployed.
const featureGroups: FeatureGroup[] = [{
	title: 'Discovery',
	features: [{
		icon: 'ph-trend-up ph-bold ph-lg',
		title: 'Top Posts',
		caption: 'Popular posts from the last 24 hours',
		beta: true,
		body: [
			'Top Posts is a feed of the 25 highest-scoring posts from the last 24 hours. A post\'s score is based on its reactions, replies and boosts, drops off as the post gets older and is higher for people you follow, which means the feed looks different for every account.',
			'If you want to know why a post ranks where it does, the info icon next to its score shows the whole calculation.',
		],
		link: { to: '/top-posts', label: 'Open Top Posts' },
	}, {
		icon: 'ph-broadcast ph-bold ph-lg',
		title: 'Global Antennas',
		caption: 'Antennas that also listen to a relay',
		beta: true,
		body: [
			'Antennas can normally only match posts that have already reached PlasmaTrap through federation. If you turn on "Use Global Relay" for an antenna, it will also match posts coming in from the fedi.buzz relay and import them, which lets you follow a topic on servers we would otherwise never hear from.',
			'Relays carry a lot of traffic, so it is worth keeping the keywords fairly specific to avoid filling the antenna with unrelated posts.',
		],
		link: { to: '/my/antennas', label: 'Manage antennas' },
	}, {
		icon: 'ph-magnifying-glass ph-bold ph-lg',
		title: 'Enhanced Search',
		caption: 'Full-text search with operators',
		body: [
			'Post search uses a full-text index, so it stays fast even though it covers every post the server knows about. Besides the filters for user, server and file type, you can sort the results newest or oldest first and use the following operators:',
		],
		points: [
			{ code: 'apple orange', text: 'matches posts that contain both words' },
			{ code: 'apple OR orange', text: 'matches posts that contain either word' },
			{ code: 'apple -orange', text: 'leaves out posts that contain the second word' },
			{ code: '"neocat woozy"', text: 'matches the exact phrase' },
		],
		link: { to: '/search', label: 'Open search' },
	}, {
		icon: 'ph-star ph-bold ph-lg',
		title: 'Searchable Favorites',
		caption: 'Search and filter your favorites',
		body: [
			'Favorites tend to pile up, so the favorites page has a search box that covers both post text and content warnings, and the list can be narrowed down to posts from one user or to posts with attachments. When you open a post from the list and go back, you end up where you left off instead of at the top.',
		],
		link: { to: '/my/favorites', label: 'Open favorites' },
	}],
}, {
	title: 'Conversations',
	features: [{
		icon: 'ph-cloud-arrow-down ph-bold ph-lg',
		title: 'Reply Backfilling',
		caption: 'Fetches replies that never federated to us',
		body: [
			'Replies only get delivered to servers that have some connection to the people involved, so threads from other servers often look emptier here than they really are. When you open a public post from another server, we ask that server for its list of replies and import the ones we are missing in the background.',
			'You can also start this yourself with the "Fetch replies from the origin server" button below a post. It works with any software that publishes its replies over ActivityPub, which covers Mastodon, Misskey and most of their forks.',
		],
	}, {
		icon: 'ph-sort-ascending ph-bold ph-lg',
		title: 'Reply Order',
		caption: 'Show replies from people you know first',
		beta: true,
		body: [
			'Replies are listed newest first by default. The alternative, "People you know first", starts with the replies from the thread\'s author, followed by your own, those of your mutuals and those of people you follow, and only then shows everyone else.',
			'You can switch between the two in the Replies tab of any post and choose which one is the default in the settings.',
		],
		link: { to: '/settings/preferences', label: 'Open preferences' },
	}, {
		icon: 'ph-hand-palm ph-bold ph-lg',
		title: 'Held Replies',
		caption: 'New replies wait until you ask for them',
		body: [
			'Since replies can now arrive while you are in the middle of reading a thread, they are collected behind a "Show new replies" button instead of being inserted right away, so the thread does not move around under you. If you would rather see them immediately or have them added at the bottom, that can be changed in the settings.',
		],
		link: { to: '/settings/preferences', label: 'Open preferences' },
	}],
}, {
	title: 'Media & accessibility',
	features: [{
		icon: 'ph-eye ph-bold ph-lg',
		title: 'Generated Alt Text',
		caption: 'Alt text drafted by a VLM',
		body: [
			'If you do not have the time or energy to describe an image yourself, a vision language model (VLM) can write a first draft of the alt text for you. It works for images and for videos of up to one minute, and there are three models to choose from depending on whether you care more about speed or quality. For screenshots and other images that are mostly text there is also a "Text only" mode, which transcribes the text exactly and does not describe anything else.',
			'You will find the button wherever a file\'s description can be edited, including the upload dialog. The result is only a suggestion, so please read it before posting, and if you do not like it the previous text can be restored.',
		],
	}, {
		icon: 'ph-subtitles ph-bold ph-lg',
		title: 'Alt Text Badges',
		caption: 'Read alt text by tapping the ALT badge',
		body: [
			'Images and videos that have a description show an ALT badge, and tapping it opens the text, which helps on phones where there is nothing to hover over. Media without a description is marked too, so it is easy to see what is missing.',
		],
	}, {
		icon: 'ph-upload-simple ph-bold ph-lg',
		title: 'Upload Dialog',
		caption: 'Review files before they are uploaded',
		body: [
			'Picking a file no longer uploads it straight away. Instead you get a dialog, ported over from Misskey and extended, where each file can be renamed, cropped, compressed and given alt text before anything is sent.',
			'Compression runs in your browser, and files that would barely get smaller are left alone so they do not lose quality for nothing. The default compression levels for images and videos are in the Drive settings.',
		],
		link: { to: '/settings/drive', label: 'Open Drive settings' },
	}, {
		icon: 'ph-shield-check ph-bold ph-lg',
		title: 'Metadata Removal',
		caption: 'Covers far more formats than stock Sharkey',
		body: [
			'Photos and videos usually contain metadata you may not want to publish, such as GPS coordinates, the serial number of your camera or the name set on your phone. Stock Sharkey only removes it from a handful of common image formats, whereas PlasmaTrap does so for practically everything a camera or phone produces, including HEIC, JPEG XL, TIFF, camera RAW files, animated images and videos.',
			'Only what is needed to display the file properly is kept, namely its orientation and colour profile, and if the metadata cannot be removed the upload is blocked instead of going through with it still attached.',
		],
	}, {
		icon: 'ph-lightning ph-bold ph-lg',
		title: 'Faster Media',
		caption: 'Quicker video playback and remote images',
		body: [
			'Uploaded videos are rearranged so that they can start playing before they have been downloaded completely, and images from other servers are resized and served through our own imgproxy, which keeps timelines light even when the original files are large.',
		],
	}],
}, {
	title: 'Community',
	features: [{
		icon: 'ph-smiley-sticker ph-bold ph-lg',
		title: 'Emoji Suggestions',
		caption: 'Suggest custom emojis for the server',
		body: [
			'If there is an emoji you would like to have here, you can suggest it yourself, either by uploading an image or by picking one from the emojis we have already seen on other servers. The moderators go through the suggestions, and you get a notification once yours has been added.',
		],
		link: { to: '/emoji-suggestions', label: 'Suggest an emoji' },
	}, {
		icon: 'ph-megaphone ph-bold ph-lg',
		title: 'Announcement Notifications',
		caption: 'Important admin posts as a notification',
		body: [
			'When something affects everyone on the server, such as planned downtime, the admins can send a post to all users as a notification. These show up regardless of your notification settings, so they are only used for announcements of that kind.',
		],
	}],
}, {
	title: 'Apps',
	features: [{
		icon: 'ph-device-mobile ph-bold ph-lg',
		title: 'Mastodon App Support',
		caption: 'More features work in third-party apps',
		body: [
			'If you use PlasmaTrap through a Mastodon app, a lot of things that used to fail or do nothing should work now, because large parts of the Mastodon-compatible API have been rewritten. Among other things, apps can now:',
		],
		points: [
			{ text: 'bookmark posts and mute conversations' },
			{ text: 'report posts and accounts' },
			{ text: 'translate posts' },
			{ text: 'remember your read position across devices' },
			{ text: 'send emoji reactions and show which emoji a reaction notification is about' },
			{ text: 'show the server rules and the extended description' },
			{ text: 'fetch missing replies when you open a thread' },
		],
	}],
}, {
	title: 'Behind the scenes',
	features: [{
		icon: 'ph-gauge ph-bold ph-lg',
		title: 'Stability and Performance',
		caption: 'Backend work on speed, load and bug fixes',
		body: [
			'A good part of the work on PlasmaTrap goes into the backend and never shows up as a feature. We have put significant effort into stability, mostly by finding and removing performance problems and by fixing bugs as they turn up.',
			'Requests are also load balanced across several backend processes, so the site stays responsive even when a wave of federation traffic comes in.',
		],
	}, {
		icon: 'ph-house-line ph-bold ph-lg',
		title: 'Hosted at Home',
		caption: 'Runs on our own server-grade hardware',
		body: [
			'Despite everything listed on this page, PlasmaTrap is not hosted in a data centre. It still runs fully at home, though on proper server hardware these days: a Proxmox host with a 56-core AMD EPYC, 256 GB of ECC memory, enterprise SSDs and 10 Gbit networking, which we own and look after ourselves.',
		],
	}, {
		icon: 'ph-database ph-bold ph-lg',
		title: 'Backups',
		caption: 'Twice a day, with an offsite copy',
		body: [
			'PlasmaTrap is backed up twice a day, and the backups are synced to offsite storage so that a problem at home, such as a hardware failure, would not take your account and posts with it.',
		],
	}],
}];

definePage(() => ({
	title: 'PlasmaTrap Info',
	icon: 'ti ti-world',
}));
</script>

<style lang="scss" module>
.banner {
	padding: 32px 24px;
	text-align: center;
}

.bannerLogo {
	display: block;
	margin: 0 auto;
	max-width: 160px;
	height: auto;
}

.bannerTitle {
	margin-top: 16px;
	font-size: 1.5em;
	font-weight: bold;
}

.bannerText {
	max-width: 560px;
	margin: 8px auto 0 auto;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.linkLogo {
	display: block;
	width: 1.25em;
	height: 1.25em;
	border-radius: var(--MI-radius-xs);
}

.folderLogo {
	display: block;
	width: 20px;
	height: 20px;
	object-fit: contain;
}

// The folder header clips its label, which cuts off the top of the global `_beta` badge, so this one sits in the suffix instead.
.beta {
	padding: 2px 5px;
	font-size: 0.75em;
	color: var(--MI_THEME-accent);
	border: solid 1px var(--MI_THEME-accent);
	border-radius: var(--MI-radius-xs);
}

.points {
	margin: 0;
	padding-left: 1.5em;
}
</style>
