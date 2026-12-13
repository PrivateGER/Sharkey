/*
 * SPDX-FileCopyrightText: Sharkey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const number = { type: 'number', optional: false, nullable: false } as const;
const formula = { type: 'string', optional: false, nullable: false } as const;
const object = { type: 'object', optional: false, nullable: false } as const;
const count = { ...object, properties: { count: number, weight: number, contribution: number } } as const;
const factor = { ...object, properties: { factor: number } } as const;

export const topPostScoreExplanation = {
	...object,
	properties: {
		total_score: number,
		formula,
		components: {
			...object,
			properties: {
				engagement: {
					...object,
					properties: {
						score: number,
						formula,
						renotes: count,
						replies: { ...object, properties: { count: number, contribution: number } },
						reactions: count,
					},
				},
				recency: { ...object, properties: { hours_old: number, factor: number, formula } },
				local: factor,
				diversity: factor,
				following: {
					...object,
					properties: {
						is_following: { type: 'boolean', optional: false, nullable: false },
						boost: number,
					},
				},
			},
		},
	},
} as const;
