import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes, randomInt, randomUUID } from 'crypto';
import { UserRole } from '@prisma/client';
import { OutboxService } from '@database/outbox.service';
import { PrismaService } from '@database/prisma.service';
import { RoutePinPointDto } from '@common/dto/geo-capture.dto';
import {
  ConvertLeadDto,
  CreateLeadDto,
  PublicLeadDto,
  UpdateLeadLocationDto,
} from './dto/platform-admin.dto';

export function buildSwahiliLeadActivationSms(merchantName: string, pin4: string): string {
  const cleanName = merchantName.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32) || 'Mfanyabiashara';
  const msg = `Karibu SokoKuu TZ! Akaunti ya ${cleanName} imethibitishwa. PIN ya kuingia: ${pin4}. Tumia app kukamilisha usajili.`;
  return msg.length <= 160 ? msg : msg.slice(0, 160);
}

/** Ordered, storage-safe pin-point array for main-road-to-doorstep routing. */
export function normalizeRoutePinPoints(points?: RoutePinPointDto[]): RoutePinPointDto[] {
  if (!Array.isArray(points)) return [];
  return points
    .map((point, index) => ({
      step: Number(point.step ?? index + 1),
      title: String(point.title ?? '').slice(0, 240),
      instruction: String(point.instruction ?? '').slice(0, 500),
      latitude: Number(point.latitude),
      longitude: Number(point.longitude),
      capturedAt: point.capturedAt ?? new Date().toISOString(),
    }))
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .sort((a, b) => a.step - b.step)
    .map((point, index) => ({ ...point, step: index + 1 }));
}

@Injectable()
export class SalesLeadsService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly outboxService: OutboxService,
  ) {}

  async listLeads(status?: string) {
    const normalizedStatus =
      status && ['PROSPECT', 'CONVERTED', 'ARCHIVED'].includes(status.toUpperCase())
        ? (status.toUpperCase() as 'PROSPECT' | 'CONVERTED' | 'ARCHIVED')
        : undefined;

    const leads = await this.prismaService.sokoLead.findMany({
      where: normalizedStatus ? { status: normalizedStatus } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return {
      count: leads.length,
      leads: leads.map((lead) => ({
        leadId: lead.id,
        merchantName: lead.merchantName,
        ownerName: lead.ownerName,
        ownerPhoneE164: lead.ownerPhoneE164,
        countryName: lead.countryName,
        regionName: lead.regionName,
        districtName: lead.districtName,
        wardName: lead.wardName,
        streetAddress: lead.streetAddress,
        postcode: lead.postcode,
        businessTier: lead.businessTier,
        latitude: lead.latitude,
        longitude: lead.longitude,
        gpsAccuracyMeters: lead.gpsAccuracyMeters,
        zoneWard: lead.zoneWard,
        mainRoadName: lead.mainRoadName,
        destinationLatitude: lead.destinationLatitude,
        destinationLongitude: lead.destinationLongitude,
        routePinPoints: lead.routePinPoints,
        quoteRequest: lead.quoteRequest,
        status: lead.status,
        version: Number(lead.version),
        convertedBusinessId: lead.convertedBusinessId,
        capturedAtEat: lead.createdAt.toISOString(),
        convertedAtEat: lead.convertedAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Public registration / quote requests arrive without an authenticated
   * field agent. Attribute them to the platform's Super Admin lead inbox so
   * the team sees them in the standard Sales Leads dashboard.
   */
  async capturePublicProspectLead(dto: PublicLeadDto) {
    if (!dto.privacyAccepted || !dto.termsAccepted) {
      throw new BadRequestException('Privacy Policy and Terms of Service acceptance is required.');
    }
    const leadInboxAgent = await this.prismaService.user.findFirst({
      where: { role: UserRole.SUPER_ADMIN },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!leadInboxAgent) {
      throw new ServiceUnavailableException(
        'Public lead inbox is not configured. Please contact SokoKuu support.',
      );
    }

    const created = await this.captureProspectLead(dto, leadInboxAgent.id);
    return {
      ...created,
      message: 'Lead received. SokoKuu team will contact you to complete verification.',
    };
  }

  async captureProspectLead(dto: CreateLeadDto | PublicLeadDto, agentUserId: string) {
    const leadId = randomUUID();
    const accuracy = dto.gpsAccuracyMeters ?? 10;
    // Attribution is always derived from the authenticated caller (or the
    // platform inbox for public registrations). Never accept an agent ID from
    // the request body, which would let a caller impersonate another agent.
    const capturedBy = agentUserId;
    const publicConsent = 'legalPolicyVersion' in dto ? new Date() : null;
    const legalPolicyVersion = 'legalPolicyVersion' in dto ? dto.legalPolicyVersion : null;

    return this.prismaService.runInTransaction('ReadCommitted', async (tx) => {
      try {
        await tx.$executeRaw`
          INSERT INTO soko_leads (
            id,
            shop_name,
            owner_name,
            owner_phone_e164,
            country_name,
            region_name,
            district_name,
            ward_name,
            street_address,
            postcode,
            zone_ward,
            main_road_name,
            destination_latitude,
            destination_longitude,
            route_pin_points,
            privacy_consent_at,
            terms_accepted_at,
            legal_policy_version,
            business_tier,
            latitude,
            longitude,
            gps_accuracy_meters,
            quote_request,
            location,
            status,
            version,
            captured_by_agent_id
          ) VALUES (
            ${leadId}::uuid,
            ${dto.merchantName.trim()},
            ${dto.ownerName.trim()},
            ${dto.ownerPhoneE164.trim()},
            ${(dto.countryName?.trim() || 'Tanzania').slice(0, 64)},
            ${dto.regionName?.trim() || ''},
            ${dto.districtName?.trim() || ''},
            ${dto.wardName.trim()},
            ${dto.streetAddress?.trim() || ''},
            ${dto.postcode?.trim() || ''},
            ${dto.zoneWard?.trim() || dto.wardName.trim()},
            ${dto.mainRoadName?.trim() || ''},
            ${dto.destinationLatitude ?? dto.latitude}::double precision,
            ${dto.destinationLongitude ?? dto.longitude}::double precision,
            ${JSON.stringify(normalizeRoutePinPoints(dto.routePinPoints))}::jsonb,
            ${publicConsent},
            ${publicConsent},
            ${legalPolicyVersion},
            ${dto.businessTier}::business_tier,
            ${dto.latitude}::double precision,
            ${dto.longitude}::double precision,
            ${accuracy}::integer,
            ${dto.quoteRequest?.trim() ?? ''}::text,
            ST_SetSRID(ST_MakePoint(${dto.longitude}::double precision, ${dto.latitude}::double precision), 4326)::geography,
            'PROSPECT'::lead_status,
            1,
            ${capturedBy}::uuid
          )
        `;
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002'
        ) {
          throw new ConflictException('A lead with this owner phone number already exists.');
        }
        throw error;
      }

      return {
        leadId,
        merchantName: dto.merchantName.trim(),
        status: 'PROSPECT',
        version: 1,
        storageCluster: 'SokoKuu Cloud SQL Database Cluster',
        capturedAtEat: new Date().toISOString(),
      };
    });
  }

  /** Sales Agent can refine the destination pin and main-road pin-points after initial capture. */
  async updateLeadLocation(leadId: string, dto: UpdateLeadLocationDto) {
    const lead = await this.prismaService.sokoLead.findUnique({
      where: { id: leadId },
      select: { id: true, latitude: true, longitude: true, wardName: true, version: true },
    });
    if (!lead) {
      throw new NotFoundException(`Field lead ${leadId} was not found.`);
    }

    const latitude =
      dto.destinationLatitude !== undefined ? dto.destinationLatitude : lead.latitude;
    const longitude =
      dto.destinationLongitude !== undefined ? dto.destinationLongitude : lead.longitude;
    const routePinPoints = normalizeRoutePinPoints(dto.routePinPoints);

    await this.prismaService.runInTransaction('ReadCommitted', async (tx) => {
      const result = await tx.$executeRaw`
        UPDATE soko_leads
           SET zone_ward = ${dto.zoneWard?.trim() || lead.wardName},
               main_road_name = ${dto.mainRoadName?.trim() || ''},
               destination_latitude = ${latitude}::double precision,
               destination_longitude = ${longitude}::double precision,
               route_pin_points = ${JSON.stringify(routePinPoints)}::jsonb,
               latitude = ${latitude}::double precision,
               longitude = ${longitude}::double precision,
               location = ST_SetSRID(ST_MakePoint(${longitude}::double precision, ${latitude}::double precision), 4326)::geography,
               version = version + 1,
               updated_at = NOW()
         WHERE id = ${leadId}::uuid
      `;
      if (result === 0) {
        throw new NotFoundException(`Field lead ${leadId} was not found.`);
      }
    });

    return {
      leadId,
      zoneWard: dto.zoneWard?.trim() || lead.wardName,
      mainRoadName: dto.mainRoadName?.trim() || '',
      destinationLatitude: latitude,
      destinationLongitude: longitude,
      routePinPoints,
      version: Number(lead.version) + 1,
      gpsCaptured: true,
    };
  }

  async convertLeadToMerchant(leadId: string, dto: ConvertLeadDto, adminUserId: string) {
    const deviceSmsPin4 = String(randomInt(1000, 10000));
    const temporaryPassword = randomBytes(12).toString('base64url');
    const passwordHash = await argon2.hash(temporaryPassword, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    const smsHmacSecret = randomBytes(32).toString('hex');
    const businessId = randomUUID();
    const shortCode = `M${randomBytes(3).toString('hex').toUpperCase()}`;

    // Lead activation performs several PostGIS-backed writes plus an outbox
    // insert on a remote Neon branch. Allow enough headroom for that whole
    // critical section; the default 20s timeout can expire mid-transaction and
    // leave a P2028 "transaction not found" after the optimistic lock update.
    return this.prismaService.runInTransaction('RepeatableRead', async (tx) => {
      const existingLead = await tx.sokoLead.findUnique({
        where: { id: leadId },
        select: {
          id: true,
          merchantName: true,
          ownerName: true,
          ownerPhoneE164: true,
          countryName: true,
          regionName: true,
          districtName: true,
          wardName: true,
          streetAddress: true,
          postcode: true,
          businessTier: true,
          latitude: true,
          longitude: true,
          zoneWard: true,
          mainRoadName: true,
          destinationLatitude: true,
          destinationLongitude: true,
          routePinPoints: true,
          status: true,
          version: true,
          convertedBusinessId: true,
          convertedAt: true,
        },
      });

      if (!existingLead) {
        throw new NotFoundException(`Field lead ${leadId} was not found.`);
      }

      // Idempotent return: if this lead was already converted, return the
      // existing merchant instead of throwing an optimistic-lock conflict.
      if (existingLead.status === 'CONVERTED' && existingLead.convertedBusinessId) {
        return {
          leadId,
          merchantId: existingLead.convertedBusinessId,
          ownerUserId: null,
          merchantName: existingLead.merchantName,
          smsShortCode: null,
          isPlatformManaged: true,
          geospatialMapEnabled: false,
          status: 'CONVERTED',
          newVersion: Number(existingLead.version),
          nextSmsQueued: false,
          convertedAtEat:
            existingLead.convertedAt?.toISOString?.() ??
            new Date().toISOString(),
        };
      }

      // Strict Optimistic Lock: only 1 concurrent worker with matching version & PROSPECT status succeeds
      const updatedRows = await tx.$executeRaw`
        UPDATE soko_leads
           SET status = 'CONVERTED'::lead_status,
               version = version + 1,
               converted_by_admin_id = ${adminUserId}::uuid,
               converted_at = NOW(),
               updated_at = NOW()
         WHERE id = ${leadId}::uuid
           AND ${businessId}::uuid IS NOT NULL
           AND version = ${BigInt(dto.expectedVersion)}
           AND status = 'PROSPECT'::lead_status
      `;

      if (updatedRows === 0) {
        throw new ConflictException(
          'Optimistic lock conflict: this Merchant lead was already converted or modified concurrently.',
        );
      }

      // Converted supplier leads must own a SUPPLIER account so the supplier
      // module's role + tier checks pass after activation.
      const ownerRoleByTier: Record<string, UserRole> = {
        WHOLESALE: UserRole.WHOLESALER,
        RETAIL_DUKA: UserRole.RETAILER,
        HYBRID_STORE: UserRole.WHOLESALER,
        MANUFACTURER_SUPPLIER: UserRole.SUPPLIER,
      };
      const ownerRole = ownerRoleByTier[existingLead.businessTier] ?? UserRole.RETAILER;

      let ownerUser = await tx.user.findUnique({
        where: { phoneE164: existingLead.ownerPhoneE164 },
        select: { id: true },
      });

      if (!ownerUser) {
        ownerUser = await tx.user.create({
          data: {
            phoneE164: existingLead.ownerPhoneE164,
            fullName: existingLead.ownerName,
            passwordHash,
            role: ownerRole,
            preferredLocale: 'sw',
            smsHmacSecret,
          },
          select: { id: true },
        });
      }

      await tx.$executeRaw`
        INSERT INTO business_profiles (
          id,
          owner_user_id,
          sms_short_code,
          business_name,
          tier,
          street_address,
          ward,
          district,
          latitude,
          longitude,
          is_open,
          is_platform_managed,
          geospatial_map_enabled
        ) VALUES (
          ${businessId}::uuid,
          ${ownerUser.id}::uuid,
          ${shortCode},
          ${existingLead.merchantName},
          ${existingLead.businessTier}::business_tier,
          ${dto.streetAddress?.trim() || existingLead.streetAddress?.trim() || existingLead.wardName},
          ${existingLead.wardName},
          ${dto.district?.trim() || existingLead.districtName?.trim() || existingLead.regionName?.trim() || 'Dar es Salaam'},
          ${existingLead.latitude}::numeric(9,6),
          ${existingLead.longitude}::numeric(9,6),
          TRUE,
          TRUE,
          FALSE
        )
      `;

      // Link the converted business after it exists (avoids FK violation).
      await tx.$executeRaw`
        UPDATE soko_leads
           SET converted_business_id = ${businessId}::uuid,
               updated_at = NOW()
         WHERE id = ${leadId}::uuid
      `;

      // Carry verified geo-capture into the Merchant profile and its first
      // "My Locations" entry, so dispatch uses the same doorstep pin.
      const destinationLatitude = existingLead.destinationLatitude ?? existingLead.latitude;
      const destinationLongitude = existingLead.destinationLongitude ?? existingLead.longitude;
      const zoneWard = existingLead.zoneWard?.trim() || existingLead.wardName;
      const pinPoints = normalizeRoutePinPoints(
        (existingLead.routePinPoints as unknown as RoutePinPointDto[]) ?? [],
      );

      await tx.$executeRaw`
        UPDATE business_profiles
           SET latitude = ${destinationLatitude}::numeric(9,6),
               longitude = ${destinationLongitude}::numeric(9,6),
               ward_name = ${zoneWard},
               route_waypoints = ${JSON.stringify(
                 pinPoints.map((point) => ({
                   step: point.step,
                   label: point.title,
                   hint: point.instruction ?? '',
                   lat: point.latitude,
                   lng: point.longitude,
                 })),
               )}::jsonb,
               updated_at = NOW()
         WHERE id = ${businessId}::uuid
      `;

      const savedLocationId = randomUUID();
      await tx.$executeRaw`
        INSERT INTO user_saved_locations (
          id, user_id, business_profile_id, label, location_type, zone_ward,
          main_road_name, latitude, longitude, location, route_pin_points, is_default
        ) VALUES (
          ${savedLocationId}::uuid,
          ${ownerUser.id}::uuid,
          ${businessId}::uuid,
          ${`Duka Kuu - ${existingLead.merchantName}`.slice(0, 140)},
          'SHOP',
          ${zoneWard},
          ${existingLead.mainRoadName?.trim() || ''},
          ${destinationLatitude}::double precision,
          ${destinationLongitude}::double precision,
          ST_SetSRID(ST_MakePoint(${destinationLongitude}::double precision, ${destinationLatitude}::double precision), 4326)::geography,
          ${JSON.stringify(pinPoints)}::jsonb,
          TRUE
        )
      `;

      const smsMessage = buildSwahiliLeadActivationSms(
        existingLead.merchantName,
        deviceSmsPin4,
      );

      await this.outboxService.enqueue(
        {
          aggregateType: 'SokoLead',
          aggregateId: leadId,
          eventType: 'LeadConvertedEvent',
          routingKey: 'sales.lead.converted',
          payload: {
            leadId,
            merchantId: businessId,
            merchantName: existingLead.merchantName,
            ownerUserId: ownerUser.id,
            ownerPhoneE164: existingLead.ownerPhoneE164,
            smsShortCode: shortCode,
            deviceSmsPin4,
            smsMessage,
            smsLength: smsMessage.length,
          },
        },
        tx,
      );

      return {
        leadId,
        merchantId: businessId,
        ownerUserId: ownerUser.id,
        merchantName: existingLead.merchantName,
        smsShortCode: shortCode,
        isPlatformManaged: true,
        geospatialMapEnabled: false,
        defaultSavedLocationId: savedLocationId,
        status: 'CONVERTED',
        newVersion: dto.expectedVersion + 1,
        nextSmsQueued: true,
        convertedAtEat: new Date().toISOString(),
      };
    }, 60000);
  }
}
