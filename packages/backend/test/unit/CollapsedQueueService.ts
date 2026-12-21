/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { In } from 'typeorm';
import { MockRedis } from '../misc/MockRedis.js';
import { FakeCacheManagementService } from '../misc/FakeCacheManagementService.js';
import type { TestingModule } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import type { InstancesRepository } from '@/models/_.js';
import type { MiInstance } from '@/models/Instance.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CollapsedQueueService } from '@/core/CollapsedQueueService.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { AntennaService } from '@/core/AntennaService.js';
import { CacheService } from '@/core/CacheService.js';
import { IdService } from '@/core/IdService.js';
import { CacheManagementService } from '@/global/CacheManagementService.js';
import { DI } from '@/di-symbols.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';

const day = 1000 * 60 * 60 * 24;

describe(CollapsedQueueService, () => {
	let app: TestingModule;
	let service: CollapsedQueueService;
	let idService: IdService;
	let instancesRepository: InstancesRepository;
	const createdHosts: string[] = [];

	async function createInstance(data: Partial<MiInstance> = {}): Promise<string> {
		const host = `${secureRndstr(12).toLowerCase()}.test`;
		await instancesRepository.insert({ id: idService.gen(), host, firstRetrievedAt: new Date(), ...data });
		createdHosts.push(host);
		return host;
	}

	async function updateInstance(host: string, job: Parameters<CollapsedQueueService['updateInstanceQueue']['enqueue']>[1]): Promise<MiInstance> {
		service.updateInstanceQueue.enqueue(host, job);
		await service.updateInstanceQueue.performNow(host);
		return await instancesRepository.findOneByOrFail({ host });
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule],
			providers: [
				CollapsedQueueService,
				IdService,
				{ provide: FederatedInstanceService, useValue: { refresh: jest.fn() } },
				{ provide: AntennaService, useValue: {} },
				{ provide: CacheService, useValue: {} },
			],
		})
			.overrideProvider(DI.redis).useClass(MockRedis)
			.overrideProvider(DI.redisForPub).useFactory({ inject: [DI.redis], factory: (redisClient: Redis) => redisClient })
			.overrideProvider(DI.redisForSub).useFactory({ inject: [DI.redis], factory: (redisClient: Redis) => redisClient })
			.overrideProvider(DI.redisForRateLimit).useFactory({ inject: [DI.redis], factory: (redisClient: Redis) => redisClient })
			.overrideProvider(DI.redisForReactions).useFactory({ inject: [DI.redis], factory: (redisClient: Redis) => redisClient })
			.overrideProvider(DI.redisForTimelines).useFactory({ inject: [DI.redis], factory: (redisClient: Redis) => redisClient })
			.overrideProvider(CacheManagementService).useClass(FakeCacheManagementService)
			.compile();

		await app.init();

		service = app.get(CollapsedQueueService);
		idService = app.get(IdService);
		instancesRepository = app.get(DI.instancesRepository);
	});

	afterAll(async () => {
		await instancesRepository.delete({ host: In(createdHosts) });
		await app.close();
	});

	describe('updateInstanceQueue', () => {
		test('records the first failure of a responding instance', async () => {
			const host = await createInstance();
			const failedAt = new Date('2026-12-01T00:00:00Z');

			const instance = await updateInstance(host, { notRespondingSince: failedAt });

			expect(instance.notRespondingSince).toEqual(failedAt);
			expect(instance.isNotResponding).toBe(true);
		});

		test('repairs an instance marked not responding without a date', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: null });
			const failedAt = new Date('2026-12-01T00:00:00Z');

			const instance = await updateInstance(host, { notRespondingSince: failedAt });

			expect(instance.notRespondingSince).toEqual(failedAt);
		});

		test('keeps the earliest failure when a later one arrives', async () => {
			const firstFailure = new Date('2026-11-01T00:00:00Z');
			const host = await createInstance({ isNotResponding: true, notRespondingSince: firstFailure });

			const instance = await updateInstance(host, { notRespondingSince: new Date('2026-12-01T00:00:00Z') });

			expect(instance.notRespondingSince).toEqual(firstFailure);
		});

		test('moves the date earlier when an older failure arrives late', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date('2026-12-01T00:00:00Z') });
			const olderFailure = new Date('2026-11-01T00:00:00Z');

			const instance = await updateInstance(host, { notRespondingSince: olderFailure });

			expect(instance.notRespondingSince).toEqual(olderFailure);
		});

		test('clears the date after a successful delivery', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date('2026-11-01T00:00:00Z') });

			const instance = await updateInstance(host, { notRespondingSince: null });

			expect(instance.notRespondingSince).toBeNull();
			expect(instance.isNotResponding).toBe(false);
		});

		test('clears a stale date when the instance sends us a request', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date('2026-11-01T00:00:00Z') });

			const afterInbound = await updateInstance(host, { latestRequestReceivedAt: new Date('2026-12-10T00:00:00Z') });
			expect(afterInbound.notRespondingSince).toBeNull();
			expect(afterInbound.isNotResponding).toBe(false);

			const nextFailure = new Date('2026-12-11T00:00:00Z');
			const afterFailure = await updateInstance(host, { notRespondingSince: nextFailure });
			expect(afterFailure.notRespondingSince).toEqual(nextFailure);
		});

		test('an inbound request wins over a failure collapsed into the same job', async () => {
			const host = await createInstance();

			service.updateInstanceQueue.enqueue(host, { notRespondingSince: new Date('2026-12-01T00:00:00Z') });
			const instance = await updateInstance(host, { latestRequestReceivedAt: new Date('2026-12-01T00:00:01Z') });

			expect(instance.notRespondingSince).toBeNull();
			expect(instance.isNotResponding).toBe(false);
		});

		test('auto-suspends an instance with a recorded outage', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date(Date.now() - 8 * day) });

			const instance = await updateInstance(host, { shouldSuspendNotResponding: true });

			expect(instance.suspensionState).toBe('autoSuspendedForNotResponding');
		});

		test('does not auto-suspend an instance without a recorded outage', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: null });

			const instance = await updateInstance(host, { shouldSuspendNotResponding: true });

			expect(instance.suspensionState).toBe('none');
		});

		test('a success after a failure in the same job marks the instance responding', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: null });

			service.updateInstanceQueue.enqueue(host, { notRespondingSince: new Date('2026-12-01T00:00:00Z') });
			const instance = await updateInstance(host, { notRespondingSince: null });

			expect(instance.notRespondingSince).toBeNull();
			expect(instance.isNotResponding).toBe(false);
		});

		test('a failure after a success in the same job marks the instance not responding', async () => {
			const host = await createInstance();
			const failedAt = new Date('2026-12-01T00:00:01Z');

			service.updateInstanceQueue.enqueue(host, { notRespondingSince: null });
			const instance = await updateInstance(host, { notRespondingSince: failedAt });

			expect(instance.notRespondingSince).toEqual(failedAt);
			expect(instance.isNotResponding).toBe(true);
		});

		test('consecutive failures in the same job keep the earliest date', async () => {
			const host = await createInstance();
			const firstFailure = new Date('2026-12-01T00:00:00Z');

			service.updateInstanceQueue.enqueue(host, { notRespondingSince: firstFailure });
			const instance = await updateInstance(host, { notRespondingSince: new Date('2026-12-02T00:00:00Z') });

			expect(instance.notRespondingSince).toEqual(firstFailure);
		});

		test.each([
			['a successful delivery', { notRespondingSince: null }],
			['an inbound request', { latestRequestReceivedAt: new Date() }],
		])('does not auto-suspend when %s is collapsed into the same job', async (_, job) => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date(Date.now() - 8 * day) });

			service.updateInstanceQueue.enqueue(host, { shouldSuspendNotResponding: true });
			const instance = await updateInstance(host, job);

			expect(instance.suspensionState).toBe('none');
			expect(instance.isNotResponding).toBe(false);
		});

		test('auto-suspension does not override a manual suspension', async () => {
			const host = await createInstance({ isNotResponding: true, notRespondingSince: new Date(Date.now() - 8 * day), suspensionState: 'manuallySuspended' });

			const instance = await updateInstance(host, { shouldSuspendNotResponding: true });

			expect(instance.suspensionState).toBe('manuallySuspended');
		});
	});
});
