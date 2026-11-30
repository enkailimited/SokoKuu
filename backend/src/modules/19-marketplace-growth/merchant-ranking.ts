import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma.service';
import { BOOST_CONFIG_ID } from './service-fee';

export function rankingScore(input: { distanceKm: number; completedDay: number; completedWeek: number; terminalWeek: number; averageRating: number; totalReviewsCount: number; multiplier: number }, config: { proximityWeight: number; organicVelocityWeight: number; sponsoredBoostWeight: number; isSponsoredBoostEnabled: boolean }) {
  const reliability = input.terminalWeek ? input.completedWeek / input.terminalWeek : 0;
  const velocity = Math.min(1, (input.completedDay + input.completedWeek / 7) / 20);
  const quality = input.totalReviewsCount ? input.averageRating / 5 : 0;
  const organic = config.organicVelocityWeight * (0.6 * velocity + 0.3 * reliability + 0.1 * quality);
  const isSponsored = config.isSponsoredBoostEnabled && input.multiplier > 0;
  return { rankingScore: organic + config.proximityWeight / (1 + Math.max(0, input.distanceKm)) + (isSponsored ? config.sponsoredBoostWeight * input.multiplier : 0),
    isSponsored, rankBadge: isSponsored ? 'Sponsored' : input.completedWeek >= 5 && reliability >= 0.9 ? 'Top Seller' : null };
}

export async function rankMerchants<T extends { merchantId: string; distanceKm?: number }>(db: PrismaService, merchants: T[]) {
  if (!merchants.length) return [];
  const config = await db.platformBoostConfig.findUniqueOrThrow({ where: { id: BOOST_CONFIG_ID } });
  const ids = Prisma.join(merchants.map(m => Prisma.sql`${m.merchantId}::uuid`));
  const rows = await db.$queryRaw<Array<{ id: string; averageRating: number; totalReviewsCount: number; completedDay: number; completedWeek: number; terminalWeek: number; multiplier: number }>>(Prisma.sql`
    SELECT b.id::text, b.average_rating AS "averageRating", b.total_reviews_count AS "totalReviewsCount",
      (SELECT COUNT(*)::int FROM orders o WHERE o.seller_business_id=b.id AND o.status='DELIVERED' AND o.delivered_at >= NOW()-INTERVAL '24 hours') AS "completedDay",
      (SELECT COUNT(*)::int FROM orders o WHERE o.seller_business_id=b.id AND o.status='DELIVERED' AND o.delivered_at >= NOW()-INTERVAL '7 days') AS "completedWeek",
      (SELECT COUNT(*)::int FROM orders o WHERE o.seller_business_id=b.id AND ((o.status='DELIVERED' AND o.delivered_at >= NOW()-INTERVAL '7 days') OR (o.status IN ('CANCELLED','DISPUTED') AND COALESCE(o.cancelled_at,o.placed_at) >= NOW()-INTERVAL '7 days'))) AS "terminalWeek",
      COALESCE((SELECT MAX(s.boost_multiplier) FROM merchant_sponsorships s WHERE s.business_profile_id=b.id AND s.status='ACTIVE' AND s.amount_paid_tzs>0 AND s.starts_at<=NOW() AND s.expires_at>NOW()),0)::int AS multiplier
    FROM business_profiles b WHERE b.id IN (${ids}) AND b.account_status='ACTIVE'
  `);
  const stats = new Map(rows.map(row => [row.id, row]));
  return merchants.filter(m => stats.has(m.merchantId)).map(m => {
    const s = stats.get(m.merchantId)!;
    return { ...m, averageRating: s.averageRating, totalReviewsCount: s.totalReviewsCount,
      ...rankingScore({ ...s, distanceKm: m.distanceKm ?? 1000 }, config) };
  }).sort((a,b) => b.rankingScore-a.rankingScore || a.merchantId.localeCompare(b.merchantId));
}
