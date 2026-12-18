# syntax = docker/dockerfile:1.10

ARG NODE_VERSION=26.15.1-alpine3.24

FROM node:${NODE_VERSION} as build

RUN apk add git linux-headers alpine-sdk pixman pango cairo cairo-dev pango-dev pixman-dev

ENV PYTHONUNBUFFERED=1
RUN apk add --update python3 && ln -sf python3 /usr/bin/python
RUN apk add py3-pip py3-setuptools

RUN npm install -g corepack@0.36.0
RUN corepack enable

WORKDIR /sharkey

COPY --link . ./

RUN git submodule update --init --recursive
RUN pnpm config set fetch-retries 5
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --frozen-lockfile --aggregate-output
RUN pnpm build
# Must run on the exact files that ship: PostHog matches errors to maps via the injected chunk IDs.
# Gated on a build arg rather than the secret alone: secret contents are excluded from BuildKit cache keys,
# so enabling the key would otherwise reuse a cached layer where the upload was skipped.
ARG POSTHOG_SOURCEMAPS=false
RUN --mount=type=secret,id=posthog_cli_api_key,env=POSTHOG_CLI_API_KEY \
	if [ "$POSTHOG_SOURCEMAPS" = true ]; then \
		POSTHOG_CLI_HOST=https://eu.posthog.com POSTHOG_CLI_PROJECT_ID=290347 \
		pnpm dlx @posthog/cli@0.18.9 sourcemap process --directory built/_frontend_vite_ --release-name sharkey; \
	fi
RUN node scripts/trim-deps.js
RUN mv packages/frontend/assets sharkey-assets
RUN mv packages/frontend-embed/assets sharkey-embed-assets
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm prune
# Remove frontend packages (already built into root)
RUN rm -r node_modules packages/frontend packages/frontend-shared packages/frontend-embed packages/sw locales
# Remove dev packages (no longer needed)
RUN rm -r packages/shared packages/misskey-js/generator
RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --prod --frozen-lockfile --aggregate-output
RUN rm -rf .git

FROM node:${NODE_VERSION}

ARG UID="991"
ARG GID="991"

RUN apk add ffmpeg exiftool tini jemalloc pixman pango cairo libpng librsvg font-noto font-noto-cjk font-noto-thai \
  && npm install -g corepack@0.36.0 \
	&& corepack enable \
	&& addgroup -g "${GID}" sharkey \
	&& adduser -D -u "${UID}" -G sharkey -h /sharkey sharkey \
	&& mkdir /sharkey/files \
	&& chown sharkey:sharkey /sharkey/files \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /u+s -exec chmod u-s {} \; \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /g+s -exec chmod g-s {} \;

USER sharkey
WORKDIR /sharkey

# (root)
COPY --chown=sharkey:sharkey --from=build /sharkey/package.json ./package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/node_modules ./node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --chown=sharkey:sharkey --from=build /sharkey/built ./built
COPY --chown=sharkey:sharkey --from=build /sharkey/fluent-emojis ./fluent-emojis
COPY --chown=sharkey:sharkey --from=build /sharkey/tossface-emojis/dist ./tossface-emojis/dist
COPY --chown=sharkey:sharkey --from=build /sharkey/sharkey-assets ./packages/frontend/assets
COPY --chown=sharkey:sharkey --from=build /sharkey/sharkey-embed-assets ./packages/frontend-embed/assets

# locales
# (not needed, bundled into frontend)

# backend
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/package.json ./packages/backend/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/node_modules ./packages/backend/node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/built ./packages/backend/built
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/scripts/check_connect.js ./packages/backend/scripts/check_connect.js
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/ormconfig.js ./packages/backend/ormconfig.js
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/migration ./packages/backend/migration
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/backend/assets ./packages/backend/assets

# frontend
# (not needed, build artifacts are copied into root)

# frontend-embed
# (not needed, build artifacts are copied into root)

# frontend-shared
# (not needed, bundled into frontend)
#COPY --chown=sharkey:sharkey --from=build /sharkey/packages/frontend-shared/package.json ./packages/frontend-shared/package.json
#COPY --chown=sharkey:sharkey --from=build /sharkey/packages/frontend-shared/node_modules ./packages/frontend-shared/node_modules
#COPY --chown=sharkey:sharkey --from=build /sharkey/packages/frontend-shared/built ./packages/frontend-shared/built
#COPY --chown=sharkey:sharkey --from=build /sharkey/packages/frontend-shared/themes ./packages/frontend-shared/themes

# megalodon
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/megalodon/package.json ./packages/megalodon/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/megalodon/node_modules ./packages/megalodon/node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/megalodon/built ./packages/megalodon/built

# misskey-bubble-game
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-bubble-game/package.json ./packages/misskey-bubble-game/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-bubble-game/node_modules ./packages/misskey-bubble-game/node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-bubble-game/built ./packages/misskey-bubble-game/built

# misskey-js
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-js/package.json ./packages/misskey-js/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-js/node_modules ./packages/misskey-js/node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-js/built ./packages/misskey-js/built

# misskey-reversi
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-reversi/package.json ./packages/misskey-reversi/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-reversi/node_modules ./packages/misskey-reversi/node_modules
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/misskey-reversi/built ./packages/misskey-reversi/built

# shared
# (not needed, no build artifacts)

# stub
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/stub/package.json ./packages/stub/package.json
COPY --chown=sharkey:sharkey --from=build /sharkey/packages/stub/index.js ./packages/stub/index.js

# sw
# (not needed, build artifacts are copied into root)

# re-install pnpm into the final image
RUN corepack install

ENV LD_PRELOAD=/usr/lib/libjemalloc.so.2
ENV NODE_ENV=production
# Inside a container the reverse proxy is never on loopback, so listen on all interfaces unless the config says otherwise.
ENV MISSKEY_ADDRESS=0.0.0.0
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["pnpm", "run", "migrateandstart"]
