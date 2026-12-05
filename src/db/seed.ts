import { count, eq } from 'drizzle-orm';
import { db, ensureDatabaseReady } from './index.ts';
import {
  auditLogs,
  costEstimates,
  geographicUnits,
  priorityAssessments,
  projectDoubts,
  projectFieldEvents,
  projects,
  projectSubmissions,
  roles,
  userRoleAssignments,
  users,
  verificationDecisions,
} from './schema.ts';
import { hashPassword } from '../lib/auth/password.ts';
import { ensureKarainagarTrackerSeeded } from './karainagar-tracker-seed.ts';

export const DEMO_ACCOUNTS_METADATA = [
  {
    phoneNumber: '+94770000101',
    fullName: 'K. Arulanandam (Demo)',
    roleCode: 'BOARD_MEMBER',
    unitCode: 'LK-NP-JA-NL-V01',
    preferredLanguage: 'ta',
    description: 'Board Member — Nallur North Vaddara',
  },
  {
    phoneNumber: '+94770000102',
    fullName: 'S. Selvakumar (Demo)',
    roleCode: 'VADDARA_PRESIDENT',
    unitCode: 'LK-NP-JA-NL-V01',
    preferredLanguage: 'ta',
    description: 'Vaddara President — Nallur North Vaddara',
  },
  {
    phoneNumber: '+94770000103',
    fullName: 'R. Thiruchelvam (Demo)',
    roleCode: 'DIVISIONAL_COORDINATOR',
    unitCode: 'LK-NP-JA-NL',
    preferredLanguage: 'ta',
    description: 'Divisional Coordinator — Nallur Division',
  },
  {
    phoneNumber: '+94770000104',
    fullName: 'M. Jayaseelan (Demo)',
    roleCode: 'DISTRICT_COORDINATOR',
    unitCode: 'LK-NP-JA',
    preferredLanguage: 'en',
    description: 'District Coordinator — Jaffna District',
  },
  {
    phoneNumber: '+94770000105',
    fullName: 'N. Ratnayake (Demo)',
    roleCode: 'PROVINCIAL_COORDINATOR',
    unitCode: 'LK-NP',
    preferredLanguage: 'en',
    description: 'Provincial Coordinator — Northern Province',
  },
  {
    phoneNumber: '+94770000106',
    fullName: 'D. Wickramasinghe (Demo)',
    roleCode: 'COUNTRY_COORDINATOR',
    unitCode: 'LK',
    preferredLanguage: 'si',
    description: 'Country Coordinator — Sri Lanka',
  },
  {
    phoneNumber: '+94770000107',
    fullName: 'P. Fernando (Demo)',
    roleCode: 'BOARD_MEMBER',
    unitCode: 'LK-WP-CO-KD-V01',
    preferredLanguage: 'si',
    description: 'Board Member — Malabe East Vaddara (Colombo)',
  },
  {
    phoneNumber: '+94770000100',
    fullName: 'System Administrator (Demo)',
    roleCode: 'SUPER_ADMIN',
    unitCode: null,
    preferredLanguage: 'en',
    description: 'Super Admin — Technical Administration Only (No Verification Authority)',
  },
] as const;

const PRIMARY_SUPER_ADMIN_EMAIL = 'ragulan28@gmail.com';

let seedPromise: Promise<void> | null = null;

/**
 * Idempotent bootstrapper: ensures core roles, demo hierarchy, and the designated
 * primary Super Admin (ragulan28@gmail.com) exist in PostgreSQL.
 */
export async function ensureDemoDataSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      await ensureDatabaseReady();
      await runSeedInternal();
      await ensurePrimarySuperAdmin();
      await backfillDemoGsDivisions();
      await backfillDemoLifecycleSamples();
      await backfillDemoTranslations();
      await ensureKarainagarTrackerSeeded();
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

export async function ensurePrimarySuperAdmin(): Promise<void> {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, PRIMARY_SUPER_ADMIN_EMAIL))
    .limit(1);

  if (existing) {
    return;
  }

  const [superAdminRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.code, 'SUPER_ADMIN'))
    .limit(1);

  if (!superAdminRole) {
    return;
  }

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        phoneNumber: '+94000000001',
        email: PRIMARY_SUPER_ADMIN_EMAIL,
        passwordHash: 'GOOGLE_AUTH_ONLY_SET_PASSWORD_IN_PROFILE',
        fullName: 'Primary Super Admin',
        preferredLanguage: 'en',
        isActive: true,
        isDemo: false,
        mustChangePassword: true,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) return;

    await tx.insert(userRoleAssignments).values({
      userId: created.id,
      roleId: superAdminRole.id,
      geographicUnitId: null,
      isAlternateAppointment: false,
      isActive: true,
    });

    await tx.insert(auditLogs).values({
      actorUserId: created.id,
      action: 'PRIMARY_SUPER_ADMIN_PROVISIONED',
      targetType: 'USER',
      targetId: created.id,
      newState: {
        email: PRIMARY_SUPER_ADMIN_EMAIL,
        roleCode: 'SUPER_ADMIN',
        note: 'Initial Super Admin provisioned for Google Sign-In; phone/password can be set in Profile.',
      },
    });
  });
}

async function runSeedInternal(): Promise<void> {
  const [{ totalRoles }] = await db.select({ totalRoles: count() }).from(roles);
  if (Number(totalRoles) > 0) {
    return;
  }

  const demoPassword = process.env.DEMO_SEED_PASSWORD || 'NppDemo#2026';
  const passwordHash = hashPassword(demoPassword);

  await db.transaction(async (tx) => {
    // 1. Seed Confirmed Organizational Roles
    const insertedRoles = await tx
      .insert(roles)
      .values([
        {
          code: 'BOARD_MEMBER',
          hierarchyRank: 10,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: 'Vaddara Sabai Board Member',
          labelTa: 'வட்டார சபை உறுப்பினர்',
          labelSi: 'වට්ටාර සභා සාමාජික',
        },
        {
          code: 'VADDARA_PRESIDENT',
          hierarchyRank: 20,
          isSystemAdmin: false,
          canVerifyProjects: true,
          labelEn: 'Vaddara Sabai President',
          labelTa: 'வட்டார சபை தலைவர்',
          labelSi: 'වට්ටාර සභා සභාපති',
        },
        {
          code: 'DIVISIONAL_COORDINATOR',
          hierarchyRank: 30,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: 'Divisional Coordinator',
          labelTa: 'பிரதேச ஒருங்கிணைப்பாளர்',
          labelSi: 'ප්‍රාදේශීය සම්බන්ධීකාරක',
        },
        {
          code: 'DISTRICT_COORDINATOR',
          hierarchyRank: 40,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: 'District Coordinator',
          labelTa: 'மாவட்ட ஒருங்கிணைப்பாளர்',
          labelSi: 'දිස්ත්‍රික් සම්බන්ධීකාරක',
        },
        {
          code: 'PROVINCIAL_COORDINATOR',
          hierarchyRank: 50,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: 'Provincial Coordinator',
          labelTa: 'மாகாண ஒருங்கிணைப்பாளர்',
          labelSi: 'පළාත් සම්බන්ධීකාරක',
        },
        {
          code: 'COUNTRY_COORDINATOR',
          hierarchyRank: 60,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: 'Country Coordinator',
          labelTa: 'தேசிய ஒருங்கிணைப்பாளர்',
          labelSi: 'ජාතික සම්බන්ධීකාරක',
        },
        {
          code: 'SUPER_ADMIN',
          hierarchyRank: 100,
          isSystemAdmin: true,
          canVerifyProjects: false, // Explicitly separated from political verification
          labelEn: 'System Administrator',
          labelTa: 'கணினி நிர்வாகி',
          labelSi: 'පද්ධති පරිපාලක',
        },
      ])
      .onConflictDoNothing()
      .returning();

    const roleByCode = new Map(insertedRoles.map((r) => [r.code, r.id]));

    // 2. Seed Sri Lanka Geographic Hierarchy (Demo Structure)
    const [country] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK',
        level: 'COUNTRY',
        nameEn: 'Sri Lanka',
        nameTa: 'இலங்கை',
        nameSi: 'ශ්‍රී ලංකාව',
        parentId: null,
        lineagePath: '/LK/',
        latitude: 7.8731,
        longitude: 80.7718,
        isDemo: true,
      })
      .returning();

    const [northernProv] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-NP',
        level: 'PROVINCE',
        nameEn: 'Northern Province',
        nameTa: 'வடக்கு மாகாணம்',
        nameSi: 'උතුරු පළාත',
        parentId: country.id,
        lineagePath: '/LK/LK-NP/',
        latitude: 9.6615,
        longitude: 80.0255,
        isDemo: true,
      })
      .returning();

    const [westernProv] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-WP',
        level: 'PROVINCE',
        nameEn: 'Western Province',
        nameTa: 'மேல் மாகாணம்',
        nameSi: 'බස්නාහිර පළාත',
        parentId: country.id,
        lineagePath: '/LK/LK-WP/',
        latitude: 6.9271,
        longitude: 79.8612,
        isDemo: true,
      })
      .returning();

    const [jaffnaDist] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-NP-JA',
        level: 'DISTRICT',
        nameEn: 'Jaffna District',
        nameTa: 'யாழ்ப்பாண மாவட்டம்',
        nameSi: 'යාපනය දිස්ත්‍රික්කය',
        parentId: northernProv.id,
        lineagePath: '/LK/LK-NP/LK-NP-JA/',
        latitude: 9.6615,
        longitude: 80.0255,
        isDemo: true,
      })
      .returning();

    const [colomboDist] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-WP-CO',
        level: 'DISTRICT',
        nameEn: 'Colombo District',
        nameTa: 'கொழும்பு மாவட்டம்',
        nameSi: 'කොළඹ දිස්ත්‍රික්කය',
        parentId: westernProv.id,
        lineagePath: '/LK/LK-WP/LK-WP-CO/',
        latitude: 6.9271,
        longitude: 79.8612,
        isDemo: true,
      })
      .returning();

    const [nallurDiv] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-NP-JA-NL',
        level: 'DIVISION',
        nameEn: 'Nallur Division',
        nameTa: 'நல்லூர் பிரதேசம்',
        nameSi: 'නල්ලූර් කොට්ඨාසය',
        parentId: jaffnaDist.id,
        lineagePath: '/LK/LK-NP/LK-NP-JA/LK-NP-JA-NL/',
        latitude: 9.6746,
        longitude: 80.0307,
        isDemo: true,
      })
      .returning();

    const [kaduwelaDiv] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-WP-CO-KD',
        level: 'DIVISION',
        nameEn: 'Kaduwela Division',
        nameTa: 'கடுவெல பிரதேசம்',
        nameSi: 'කඩුවෙල කොට්ඨාසය',
        parentId: colomboDist.id,
        lineagePath: '/LK/LK-WP/LK-WP-CO/LK-WP-CO-KD/',
        latitude: 6.9355,
        longitude: 79.9844,
        isDemo: true,
      })
      .returning();

    const [nallurNorthVad] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-NP-JA-NL-V01',
        level: 'VADDARA',
        nameEn: 'Nallur North Vaddara',
        nameTa: 'நல்லூர் வடக்கு வட்டாரம்',
        nameSi: 'නල්ලූර් උතුරු වට්ටාරම',
        parentId: nallurDiv.id,
        lineagePath: '/LK/LK-NP/LK-NP-JA/LK-NP-JA-NL/LK-NP-JA-NL-V01/',
        latitude: 9.6789,
        longitude: 80.0315,
        isDemo: true,
      })
      .returning();

    const [chundikuliVad] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-NP-JA-NL-V02',
        level: 'VADDARA',
        nameEn: 'Chundikuli East Vaddara',
        nameTa: 'சுண்டிக்குளி கிழக்கு வட்டாரம்',
        nameSi: 'චුන්ඩිකුලි නැගෙනහිර වට්ටාරම',
        parentId: nallurDiv.id,
        lineagePath: '/LK/LK-NP/LK-NP-JA/LK-NP-JA-NL/LK-NP-JA-NL-V02/',
        latitude: 9.6601,
        longitude: 80.0298,
        isDemo: true,
      })
      .returning();

    const [malabeEastVad] = await tx
      .insert(geographicUnits)
      .values({
        code: 'LK-WP-CO-KD-V01',
        level: 'VADDARA',
        nameEn: 'Malabe East Vaddara',
        nameTa: 'மாலபே கிழக்கு வட்டாரம்',
        nameSi: 'මාලබේ නැගෙනහිර වට්ටාරම',
        parentId: kaduwelaDiv.id,
        lineagePath: '/LK/LK-WP/LK-WP-CO/LK-WP-CO-KD/LK-WP-CO-KD-V01/',
        latitude: 6.9061,
        longitude: 79.9696,
        isDemo: true,
      })
      .returning();

    const unitByCode = new Map<string, string>([
      ['LK', country.id],
      ['LK-NP', northernProv.id],
      ['LK-WP', westernProv.id],
      ['LK-NP-JA', jaffnaDist.id],
      ['LK-WP-CO', colomboDist.id],
      ['LK-NP-JA-NL', nallurDiv.id],
      ['LK-WP-CO-KD', kaduwelaDiv.id],
      ['LK-NP-JA-NL-V01', nallurNorthVad.id],
      ['LK-NP-JA-NL-V02', chundikuliVad.id],
      ['LK-WP-CO-KD-V01', malabeEastVad.id],
    ]);

    // 3. Seed Demo Users & Role Assignments
    const userByPhone = new Map<string, string>();
    for (const demo of DEMO_ACCOUNTS_METADATA) {
      const [createdUser] = await tx
        .insert(users)
        .values({
          phoneNumber: demo.phoneNumber,
          fullName: demo.fullName,
          passwordHash,
          preferredLanguage: demo.preferredLanguage,
          isActive: true,
          isDemo: true,
          mustChangePassword: false,
        })
        .returning();

      userByPhone.set(demo.phoneNumber, createdUser.id);

      const roleId = roleByCode.get(demo.roleCode);
      if (roleId) {
        await tx.insert(userRoleAssignments).values({
          userId: createdUser.id,
          roleId,
          geographicUnitId: demo.unitCode ? (unitByCode.get(demo.unitCode) ?? null) : null,
          isAlternateAppointment: false,
          isActive: true,
        });
      }
    }

    // 4. Seed Realistic Demo Proposals (clearly marked isDemo: true)
    const boardNallurId = userByPhone.get('+94770000101')!;
    const presidentNallurId = userByPhone.get('+94770000102')!;
    const boardMalabeId = userByPhone.get('+94770000107')!;

    const [proj1] = await tx
      .insert(projects)
      .values({
        title: 'Temple Lane Stormwater Drainage Rehabilitation (Demo)',
        category: 'DRAINAGE_FLOOD',
        projectType: 'Stormwater Concrete Culvert',
        vaddaraId: nallurNorthVad.id,
        gsDivision: 'J/108 Nallur North',
        locationDescription: 'Temple Lane 3rd Cross Street, Nallur North',
        landmark: 'Near Nallur Primary School Gate',
        latitude: 9.6791,
        longitude: 80.0319,
        existingProblem:
          'During northeast monsoon rains, 650m of unlined roadside drain overflows into 42 households and blocks school access for 4 days.',
        proposedSolution:
          'Construct 650m concrete-lined side drain with two box culverts at the main junction.',
        beneficiaries: 'Local residents, schoolchildren, and elderly pedestrians',
        affectedHouseholds: 42,
        technicalAttributes: {
          drainLengthMeters: 650,
          proposedMaterial: 'Reinforced concrete U-drain',
          culvertsRequired: 2,
          monsoonFloodDepthCm: 45,
        },
        status: 'SUBMITTED',
        submittedByUserId: boardNallurId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj1.id,
      submitterUserId: boardNallurId,
      originalPayload: {
        title: proj1.title,
        category: proj1.category,
        locationDescription: proj1.locationDescription,
        existingProblem: proj1.existingProblem,
        proposedSolution: proj1.proposedSolution,
        affectedHouseholds: 42,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: proj1.id,
      communityPriority: 'URGENT',
      proposalReadiness: 'PARTIAL',
      isAiRecommendation: false,
      assessedByUserId: boardNallurId,
      rationale: 'Recurring monsoon flooding directly affects school safety; technical survey pending.',
    });

    await tx.insert(costEstimates).values({
      projectId: proj1.id,
      estimateType: 'AI_INDICATIVE',
      amountLkr: 4850000,
      assumptions: 'Indicative only: assumes ~LKR 6,800/m concrete U-drain + 2 standard box culverts.',
      calculationExplanation: '650m x LKR 6,800 + 2 culverts x LKR 215,000 = LKR 4,850,000 (excluding soil testing).',
      missingInformation: 'Soil bearing survey, official Divisional Engineering BSR rates, and utility relocation check.',
      unitCostSource: 'Indicative Northern Province Reference Range (Not an official engineering estimate)',
    });

    const [proj2] = await tx
      .insert(projects)
      .values({
        title: 'Community Drinking Water Pipeline Extension — Kovil Road (Demo)',
        category: 'DRINKING_WATER',
        projectType: 'NWSDB Pipe Extension',
        vaddaraId: nallurNorthVad.id,
        gsDivision: 'J/109 Nallur North West',
        locationDescription: 'Kovil Road West Section, Nallur North',
        landmark: 'Opposite Community Library',
        latitude: 9.6775,
        longitude: 80.0301,
        existingProblem:
          'Groundwater salinity increases severely during May–September dry months, leaving 68 families reliant on water bowsers.',
        proposedSolution:
          'Extend 900m of 90mm PVC drinking water distribution main from existing NWSDB junction.',
        beneficiaries: '68 low-income households',
        affectedHouseholds: 68,
        technicalAttributes: {
          pipelineLengthMeters: 900,
          pipeDiameterMm: 90,
          connectionAuthority: 'National Water Supply and Drainage Board',
        },
        status: 'VERIFIED',
        submittedByUserId: boardNallurId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj2.id,
      submitterUserId: boardNallurId,
      originalPayload: {
        title: proj2.title,
        category: proj2.category,
        affectedHouseholds: 68,
      },
    });

    const [verif2] = await tx
      .insert(verificationDecisions)
      .values({
        projectId: proj2.id,
        decidedByUserId: presidentNallurId,
        isAlternatePresident: false,
        decision: 'VERIFY',
        reason: 'Confirmed during Nallur North Vaddara Sabai meeting; severe dry-season salinity verified.',
      })
      .returning();

    await tx.insert(priorityAssessments).values({
      projectId: proj2.id,
      communityPriority: 'URGENT',
      proposalReadiness: 'COMPLETE',
      isAiRecommendation: false,
      assessedByUserId: presidentNallurId,
      rationale: 'Essential public health need with clear pipe routing.',
    });

    const [proj3] = await tx
      .insert(projects)
      .values({
        title: 'Malabe East Rural Access Road Resurfacing (Demo)',
        category: 'ROADS_TRANSPORT',
        projectType: 'Concrete Rural By-Road',
        vaddaraId: malabeEastVad.id,
        gsDivision: '472C Malabe East',
        locationDescription: 'Wewa Mawatha Inner Lane, Malabe East',
        landmark: 'Near Cooperative Store',
        latitude: 6.9065,
        longitude: 79.9702,
        existingProblem:
          '420m gravel by-road has deep potholes making three-wheeler ambulance access difficult for elderly residents.',
        proposedSolution: 'Concrete surfacing of 420m x 3.2m lane with roadside shoulder compaction.',
        beneficiaries: '55 households along Wewa Mawatha',
        affectedHouseholds: 55,
        technicalAttributes: {
          roadLengthMeters: 420,
          roadWidthMeters: 3.2,
          surfaceType: 'Interlock or Rigid Concrete',
        },
        status: 'SUBMITTED',
        submittedByUserId: boardMalabeId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj3.id,
      submitterUserId: boardMalabeId,
      originalPayload: {
        title: proj3.title,
        category: proj3.category,
        affectedHouseholds: 55,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: proj3.id,
      communityPriority: 'HIGH',
      proposalReadiness: 'NEEDS_TECHNICAL_DATA',
      isAiRecommendation: false,
      assessedByUserId: boardMalabeId,
      rationale: 'Ambulance access constraint; missing drainage cross-section details.',
    });

    // 5. Initial Audit Trail Entries
    await tx.insert(auditLogs).values([
      {
        actorUserId: userByPhone.get('+94770000100')!,
        action: 'SYSTEM_DEMO_SEED_INITIALIZED',
        targetType: 'SYSTEM',
        targetId: country.id,
        newState: {
          note: 'Demo Sri Lanka hierarchy, roles, and sample proposals seeded for Phase 1 foundation.',
        },
      },
      {
        actorUserId: presidentNallurId,
        action: 'PROJECT_VERIFIED',
        targetType: 'PROJECT',
        targetId: proj2.id,
        previousState: { status: 'SUBMITTED' },
        newState: { status: 'VERIFIED', verificationDecisionId: verif2.id },
        reason: 'Confirmed during Nallur North Vaddara Sabai meeting.',
      },
    ]);
  });
}

async function backfillDemoGsDivisions(): Promise<void> {
  const demoGsMap: Array<{ title: string; gsDivision: string }> = [
    {
      title: 'Temple Lane Stormwater Drainage Rehabilitation (Demo)',
      gsDivision: 'J/108 Nallur North',
    },
    {
      title: 'Community Drinking Water Pipeline Extension — Kovil Road (Demo)',
      gsDivision: 'J/109 Nallur North West',
    },
    {
      title: 'Malabe East Rural Access Road Resurfacing (Demo)',
      gsDivision: '472C Malabe East',
    },
  ];
  const existingDemoProjects = await db
    .select({ id: projects.id, title: projects.title, gsDivision: projects.gsDivision })
    .from(projects)
    .where(eq(projects.isDemo, true));

  for (const row of existingDemoProjects) {
    if (!row.gsDivision) {
      const match = demoGsMap.find((m) => m.title === row.title);
      if (match) {
        await db
          .update(projects)
          .set({ gsDivision: match.gsDivision })
          .where(eq(projects.id, row.id));
      }
    }
  }
}

async function backfillDemoLifecycleSamples(): Promise<void> {
  const [existingEvents] = await db.select({ total: count() }).from(projectFieldEvents);
  const [existingDoubts] = await db.select({ total: count() }).from(projectDoubts);
  if (existingEvents.total > 0 && existingDoubts.total > 0) return;

  const demoProjects = await db
    .select({ id: projects.id, title: projects.title, submittedByUserId: projects.submittedByUserId })
    .from(projects)
    .where(eq(projects.isDemo, true));

  const kovilWater = demoProjects.find((p) => p.title.includes('Kovil Road'));
  const templeDrain = demoProjects.find((p) => p.title.includes('Temple Lane'));
  const [president] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, '+94770000102'))
    .limit(1);

  if (kovilWater && existingEvents.total === 0) {
    await db.insert(projectFieldEvents).values([
      {
        projectId: kovilWater.id,
        eventType: 'FIELD_VISIT',
        title: 'Initial Pipeline Alignment Site Inspection (Demo)',
        notes: 'Verified 900m roadside trench clearance with NWSDB technical officer and community representatives.',
        severity: 'LOW',
        status: 'RECORDED',
        locationNote: 'Kovil Road West Junction near Library',
        recordedByUserId: president?.id ?? kovilWater.submittedByUserId,
      },
      {
        projectId: kovilWater.id,
        eventType: 'MAINTENANCE',
        title: 'Standpost Valve Preventive Inspection (Demo)',
        notes: 'Scheduled quarterly valve pressure check and standpost concrete apron inspection after commissioning.',
        severity: 'MEDIUM',
        status: 'OPEN',
        locationNote: 'Kovil Road West Section',
        recordedByUserId: kovilWater.submittedByUserId,
      },
    ]);
  }

  if (templeDrain && existingDoubts.total === 0) {
    await db.insert(projectDoubts).values({
      projectId: templeDrain.id,
      askedByUserId: president?.id ?? templeDrain.submittedByUserId,
      question: 'Does the 650m drain plan cover the culvert crossing right outside Nallur Primary School main gate?',
      answer: 'Yes — two reinforced box culverts are included specifically at the school gate junction and 3rd Cross Street.',
      answeredByUserId: templeDrain.submittedByUserId,
      status: 'ANSWERED',
      answeredAt: new Date(),
    });
  }
}

async function backfillDemoTranslations(): Promise<void> {
  const demoProjectTranslations: Record<
    string,
    Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>
  > = {
    'Temple Lane Stormwater Drainage Rehabilitation (Demo)': {
      en: {
        title: 'Temple Lane Stormwater Drainage Rehabilitation (Demo)',
        projectType: 'Stormwater Concrete Culvert',
        gsDivision: 'J/108 Nallur North',
        locationDescription: 'Temple Lane 3rd Cross Street, Nallur North',
        landmark: 'Near Nallur Primary School Gate',
        existingProblem:
          'During northeast monsoon rains, 650m of unlined roadside drain overflows into 42 households and blocks school access for 4 days.',
        proposedSolution:
          'Construct 650m concrete-lined side drain with two box culverts at the main junction.',
        beneficiaries: 'Local residents, schoolchildren, and elderly pedestrians',
      },
      ta: {
        title: 'கோவில் வீதி மழைநீர் வடிகால் புனரமைப்பு (மாதிரி)',
        projectType: 'மழைநீர் கான்கிரீட் மதகு மற்றும் வடிகால்',
        gsDivision: 'J/108 நல்லூர் வடக்கு',
        locationDescription: 'கோவில் வீதி 3ஆம் குறுக்குத் தெரு, நல்லூர் வடக்கு',
        landmark: 'நல்லூர் ஆரம்பப் பாடசாலை நுழைவாயில் அருகில்',
        existingProblem:
          'வடகிழக்குப் பருவமழையின் போது, 650 மீட்டர் மண் வடிகால் நிரம்பி 42 வீடுகளுக்குள் வெள்ளம் புகுந்து, 4 நாட்களுக்குப் பாடசாலை செல்லும் பாதையைத் துண்டிக்கிறது.',
        proposedSolution:
          'முக்கிய சந்தியில் இரு பெட்டி மதகுகளுடன் 650 மீட்டர் கான்கிரீட் பக்க வடிகால் அமைத்தல்.',
        beneficiaries: 'பகுதி குடியிருப்பாளர்கள், பாடசாலை மாணவர்கள் மற்றும் முதிய பாதசாரிகள்',
      },
      si: {
        title: 'කෝවිල් පටුමග වැසි ජල කාණු පද්ධතිය ප්‍රතිසංස්කරණය (ආදර්ශ)',
        projectType: 'වැසි ජල කොන්ක්‍රීට් බෝක්කු සහ කාණු පද්ධතිය',
        gsDivision: 'J/108 නල්ලූර් උතුර',
        locationDescription: 'කෝවිල් පටුමග 3 වන හරස් වීදිය, නල්ලූර් උතුර',
        landmark: 'නල්ලූර් ප්‍රාථමික පාසල් ගේට්ටුව අසල',
        existingProblem:
          'ඊසානදිග මෝසම් වැසි සමයේදී මීටර් 650ක කාණු පද්ධතිය පිටාර ගොස් නිවාස 42ක් ජලයෙන් යටවී දින 4ක් පාසල් ප්‍රවේශය අවහිර වේ.',
        proposedSolution:
          'ප්‍රධාන හන්දියේ බොක්ස් බෝක්කු දෙකක් සමඟ මීටර් 650ක කොන්ක්‍රීට් පැති කාණුවක් ඉදිකිරීම.',
        beneficiaries: 'ප්‍රදේශවාසීන්, පාසල් ළමුන් සහ වැඩිහිටි පදිකයින්',
      },
    },
    'Community Drinking Water Pipeline Extension — Kovil Road (Demo)': {
      en: {
        title: 'Community Drinking Water Pipeline Extension — Kovil Road (Demo)',
        projectType: 'NWSDB Pipe Extension',
        gsDivision: 'J/109 Nallur North West',
        locationDescription: 'Kovil Road West Section, Nallur North',
        landmark: 'Opposite Community Library',
        existingProblem:
          'Groundwater salinity increases severely during May–September dry months, leaving 68 families reliant on water bowsers.',
        proposedSolution:
          'Extend 900m of 90mm PVC drinking water distribution main from existing NWSDB junction.',
        beneficiaries: '68 low-income households',
      },
      ta: {
        title: 'சமூக குடிநீர் குழாய் விஸ்தரிப்பு — கோவில் வீதி (மாதிரி)',
        projectType: 'தேசிய நீர் வழங்கல் குழாய் விஸ்தரிப்பு',
        gsDivision: 'J/109 நல்லூர் வடமேற்கு',
        locationDescription: 'கோவில் வீதி மேற்குப் பகுதி, நல்லூர் வடக்கு',
        landmark: 'சமூக நூலகத்திற்கு எதிரே',
        existingProblem:
          'மே–செப்டம்பர் வறண்ட மாதங்களில் நிலத்தடி நீரின் உவர்ப்புத்தன்மை அதிகரிப்பதால் 68 குடும்பங்கள் நீர் பவுசர்களை நம்பியிருக்க வேண்டியுள்ளது.',
        proposedSolution:
          'தற்போதுள்ள தேசிய நீர் வழங்கல் சந்தியிலிருந்து 90 மி.மீ PVC குடிநீர் விநியோகக் குழாயை 900 மீட்டருக்கு விஸ்தரித்தல்.',
        beneficiaries: '68 குறைந்த வருமானக் குடும்பங்கள்',
      },
      si: {
        title: 'ප්‍රජා පානීය ජල නල මාර්ගය දීර්ඝ කිරීම — කෝවිල් පාර (ආදර්ශ)',
        projectType: 'ජාතික ජල සම්පාදන නල දීර්ඝ කිරීම',
        gsDivision: 'J/109 නල්ලූර් වයඹ',
        locationDescription: 'කෝවිල් පාර බටහිර කොටස, නල්ලූර් උතුර',
        landmark: 'ප්‍රජා පුස්තකාලය ඉදිරිපිට',
        existingProblem:
          'මැයි–සැප්තැම්බර් වියළි කාලයේදී භූගත ජලයේ ලවණතාව ඉහළ යාම නිසා පවුල් 68කට ජල බවුසර් මත යැපීමට සිදුවේ.',
        proposedSolution:
          'පවතින ජල සම්පාදන හන්දියේ සිට මි.මී. 90 PVC පානීය ජල නල මාර්ගය මීටර් 900ක් දීර්ඝ කිරීම.',
        beneficiaries: 'අඩු ආදායම්ලාභී පවුල් 68ක්',
      },
    },
    'Malabe East Rural Access Road Resurfacing (Demo)': {
      en: {
        title: 'Malabe East Rural Access Road Resurfacing (Demo)',
        projectType: 'Concrete Rural By-Road',
        gsDivision: '472C Malabe East',
        locationDescription: 'Wewa Mawatha Inner Lane, Malabe East',
        landmark: 'Near Cooperative Store',
        existingProblem:
          '420m gravel by-road has deep potholes making three-wheeler ambulance access difficult for elderly residents.',
        proposedSolution: 'Concrete surfacing of 420m x 3.2m lane with roadside shoulder compaction.',
        beneficiaries: '55 households along Wewa Mawatha',
      },
      ta: {
        title: 'மாலபே கிழக்கு கிராமிய அணுகல் வீதி புனரமைப்பு (மாதிரி)',
        projectType: 'கான்கிரீட் கிராமிய உப வீதி',
        gsDivision: '472C மாலபே கிழக்கு',
        locationDescription: 'வெவ மாவத்தை உள் ஒழுங்கை, மாலபே கிழக்கு',
        landmark: 'கூட்டுறவுக் கடை அருகில்',
        existingProblem:
          '420 மீட்டர் சரளை வீதியில் ஆழமான குழிகள் உள்ளதால் முதியோருக்கான அவசர முச்சக்கர வண்டி மற்றும் அம்புலன்ஸ் போக்குவரத்து கடினமாக உள்ளது.',
        proposedSolution:
          '420 மீ x 3.2 மீ வீதியை பக்கவாட்டு அழுத்தத்துடன் கான்கிரீட் வீதியாக அமைத்தல்.',
        beneficiaries: 'வெவ மாவத்தையில் உள்ள 55 குடும்பங்கள்',
      },
      si: {
        title: 'මාලබේ නැගෙනහිර ග්‍රාමීය ප්‍රවේශ මාර්ගය ප්‍රතිසංස්කරණය (ආදර්ශ)',
        projectType: 'කොන්ක්‍රීට් ග්‍රාමීය අතුරු මාර්ගය',
        gsDivision: '472C මාලබේ නැගෙනහිර',
        locationDescription: 'වැව මාවත ඇතුළු පටුමග, මාලබේ නැගෙනහිර',
        landmark: 'සමුපකාර වෙළඳසැල අසල',
        existingProblem:
          'මීටර් 420ක බොරළු අතුරු මාර්ගයේ ගැඹුරු වළවල් නිසා වැඩිහිටියන් සඳහා ත්‍රිරෝද රථ සහ ගිලන් රථ ප්‍රවේශය දුෂ්කර වී ඇත.',
        proposedSolution:
          'මාර්ගයේ දෙපස තද කර මීටර් 420 x 3.2 ප්‍රමාණයට කොන්ක්‍රීට් ඇතිරීම.',
        beneficiaries: 'වැව මාවතේ පවුල් 55ක්',
      },
    },
  };

  const existingDemoProjects = await db
    .select({ id: projects.id, title: projects.title, translations: projects.translations })
    .from(projects)
    .where(eq(projects.isDemo, true));

  for (const row of existingDemoProjects) {
    const tMap = demoProjectTranslations[row.title];
    if (tMap && (!row.translations?.ta?.title || !row.translations?.si?.title)) {
      await db
        .update(projects)
        .set({ sourceLanguage: 'en', translations: tMap })
        .where(eq(projects.id, row.id));
    }
  }

  // Backfill demo field events translations
  const eventRows = await db.select().from(projectFieldEvents);
  for (const ev of eventRows) {
    if (ev.title.includes('Initial Pipeline Alignment Site Inspection') && !ev.translations?.ta?.title) {
      await db
        .update(projectFieldEvents)
        .set({
          translations: {
            en: {
              title: ev.title,
              notes: ev.notes,
              locationNote: ev.locationNote ?? '',
            },
            ta: {
              title: 'ஆரம்பக் குழாய் பாதை களப் பரிசோதனை (மாதிரி)',
              notes: 'தேசிய நீர் வழங்கல் தொழில்நுட்ப அதிகாரி மற்றும் சமூகப் பிரதிநிதிகளுடன் 900 மீட்டர் வீதியோர அகழி இடவசதி சரிபார்க்கப்பட்டது.',
              locationNote: 'நூலகம் அருகிலுள்ள கோவில் வீதி மேற்கு சந்தி',
            },
            si: {
              title: 'මූලික ජල නල මාර්ග ක්ෂේත්‍ර පරීක්ෂාව (ආදර්ශ)',
              notes: 'ජල සම්පාදන තාක්ෂණික නිලධාරියා සහ ප්‍රජා නියෝජිතයින් සමඟ මීටර් 900ක මාර්ග අයිනේ ඉඩකඩ තහවුරු කරන ලදී.',
              locationNote: 'පුස්තකාලය අසල කෝවිල් පාර බටහිර හන්දිය',
            },
          },
        })
        .where(eq(projectFieldEvents.id, ev.id));
    } else if (ev.title.includes('Standpost Valve Preventive Inspection') && !ev.translations?.ta?.title) {
      await db
        .update(projectFieldEvents)
        .set({
          translations: {
            en: {
              title: ev.title,
              notes: ev.notes,
              locationNote: ev.locationNote ?? '',
            },
            ta: {
              title: 'பொது குடிநீர் குழாய் வால்வு தடுப்பு பராமரிப்பு பரிசோதனை (மாதிரி)',
              notes: 'திட்டம் செயற்படுத்தப்பட்ட பின்னர் காலாண்டு வால்வு அழுத்த சோதனை மற்றும் கான்கிரீட் தளம் பரிசோதனை திட்டமிடப்பட்டுள்ளது.',
              locationNote: 'கோவில் வீதி மேற்குப் பகுதி',
            },
            si: {
              title: 'පොදු ජල කරාම කපාට නඩත්තු පරීක්ෂාව (ආදර්ශ)',
              notes: 'ව්‍යාපෘතිය ආරම්භ කිරීමෙන් පසු කාර්තුමය කපාට පීඩන පරීක්ෂාව සහ කොන්ක්‍රීට් පාදම පරීක්ෂාව සැලසුම් කර ඇත.',
              locationNote: 'කෝවිල් පාර බටහිර කොටස',
            },
          },
        })
        .where(eq(projectFieldEvents.id, ev.id));
    }
  }

  // Backfill demo doubts translations
  const doubtRows = await db.select().from(projectDoubts);
  for (const d of doubtRows) {
    if (d.question.includes('650m drain plan cover') && !d.translations?.ta?.question) {
      await db
        .update(projectDoubts)
        .set({
          translations: {
            en: {
              question: d.question,
              answer: d.answer ?? '',
            },
            ta: {
              question: '650 மீட்டர் வடிகால் திட்டத்தில் நல்லூர் ஆரம்பப் பாடசாலை நுழைவாயில் முன்புற மதகு கடப்பு உள்ளடக்கப்பட்டுள்ளதா?',
              answer: 'ஆம் — பாடசாலை நுழைவாயில் சந்தி மற்றும் 3ஆம் குறுக்குத் தெரு ஆகிய இரு இடங்களிலும் வலுவூட்டப்பட்ட பெட்டி மதகுகள் சேர்க்கப்பட்டுள்ளன.',
            },
            si: {
              question: 'මීටර් 650 කාණු සැලැස්මට නල්ලූර් ප්‍රාථමික පාසල් ප්‍රධාන ගේට්ටුව ඉදිරිපිට බෝක්කුව ඇතුළත් වේද?',
              answer: 'ඔව් — පාසල් ගේට්ටු හන්දියේ සහ 3 වන හරස් වීදියේ ශක්තිමත් කළ බොක්ස් බෝක්කු දෙකක් විශේෂයෙන් ඇතුළත් කර ඇත.',
            },
          },
        })
        .where(eq(projectDoubts.id, d.id));
    }
  }

  // Backfill demo verification decision reason translations
  const verifRows = await db.select().from(verificationDecisions);
  for (const v of verifRows) {
    if (v.reason?.includes('Confirmed during Nallur North Vaddara Sabai meeting') && !v.translations?.ta?.reason) {
      await db
        .update(verificationDecisions)
        .set({
          translations: {
            en: { reason: v.reason },
            ta: {
              reason: 'நல்லூர் வடக்கு வட்டார சபை கூட்டத்தில் உறுதிப்படுத்தப்பட்டது; வறண்ட கால உவர்ப்பு நீர் பிரச்சினை சரிபார்க்கப்பட்டது.',
            },
            si: {
              reason: 'නල්ලූර් උතුරු වට්ටාර සභා රැස්වීමේදී තහවුරු කරන ලදී; වියළි කාලයේ ලවණතා ගැටලුව සත්‍යාපනය විය.',
            },
          },
        })
        .where(eq(verificationDecisions.id, v.id));
    }
  }
}

// Allow running directly via `tsx src/db/seed.ts`
if (process.argv[1]?.endsWith('seed.ts')) {
  ensureDemoDataSeeded()
    .then(async () => {
      const [row] = await db.select({ totalUsers: count() }).from(users);
      console.log(`Seed verified. Total users: ${row.totalUsers}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
