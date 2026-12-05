import { and, count, eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "../lib/auth/password.ts";
import { db, ensureDatabaseReady } from "./index.ts";
import { ensureKarainagarTrackerSeeded } from "./karainagar-tracker-seed.ts";
import {
  auditLogs,
  costEstimates,
  geographicUnits,
  loginAttempts,
  priorityAssessments,
  projectDoubts,
  projectFieldEvents,
  projectSubmissions,
  projects,
  roles,
  userRoleAssignments,
  users,
  verificationDecisions,
} from "./schema.ts";

export function getEffectiveDemoPassword(): string {
  const envPwd = process.env.DEMO_SEED_PASSWORD?.trim();
  if (envPwd && !envPwd.startsWith("replace_with_")) {
    return envPwd;
  }
  return "NppDemo#2026";
}

export const DEMO_ACCOUNTS_METADATA = [
  {
    phoneNumber: "+94770000101",
    fullName: "K. Arulanandam (Demo)",
    roleCode: "BOARD_MEMBER",
    unitCode: "LK-NP-JA-KR-V01",
    preferredLanguage: "ta",
    description: "Board Member — Karainagar East Vaddara (J/42)",
  },
  {
    phoneNumber: "+94770000102",
    fullName: "S. Selvakumar (Demo)",
    roleCode: "VADDARA_PRESIDENT",
    unitCode: "LK-NP-JA-KR-V01",
    preferredLanguage: "ta",
    description: "Vaddara President — Karainagar East Vaddara (J/42)",
  },
  {
    phoneNumber: "+94770000108",
    fullName: "T. Sivakumar (Demo)",
    roleCode: "BOARD_MEMBER",
    unitCode: "LK-NP-JA-KR-V02",
    preferredLanguage: "ta",
    description: "Board Member — Karainagar North Vaddara (J/46)",
  },
  {
    phoneNumber: "+94770000103",
    fullName: "R. Thiruchelvam (Demo)",
    roleCode: "DIVISIONAL_COORDINATOR",
    unitCode: "LK-NP-JA-KR",
    preferredLanguage: "ta",
    description: "Divisional Coordinator — Karainagar Division (Jaffna)",
  },
  {
    phoneNumber: "+94770000104",
    fullName: "M. Jayaseelan (Demo)",
    roleCode: "DISTRICT_COORDINATOR",
    unitCode: "LK-NP-JA",
    preferredLanguage: "en",
    description: "District Coordinator — Jaffna District",
  },
  {
    phoneNumber: "+94770000105",
    fullName: "N. Ratnayake (Demo)",
    roleCode: "PROVINCIAL_COORDINATOR",
    unitCode: "LK-NP",
    preferredLanguage: "en",
    description: "Provincial Coordinator — Northern Province",
  },
  {
    phoneNumber: "+94770000106",
    fullName: "D. Wickramasinghe (Demo)",
    roleCode: "COUNTRY_COORDINATOR",
    unitCode: "LK",
    preferredLanguage: "si",
    description: "Country Coordinator — Sri Lanka",
  },
  {
    phoneNumber: "+94770000107",
    fullName: "P. Fernando (Demo)",
    roleCode: "BOARD_MEMBER",
    unitCode: "LK-WP-CO-KD-V01",
    preferredLanguage: "si",
    description: "Board Member — Malabe East Vaddara (Colombo)",
  },
  {
    phoneNumber: "+94770000100",
    fullName: "System Administrator (Demo)",
    roleCode: "SUPER_ADMIN",
    unitCode: null,
    preferredLanguage: "en",
    description:
      "Super Admin — Technical Administration Only (No Verification Authority)",
  },
] as const;

const PRIMARY_SUPER_ADMIN_EMAIL = "ragulan28@gmail.com";

const DEMO_PROJECT_TITLES = {
  valanthalaiDrain:
    "Valanthalai Junction Stormwater Drainage Rehabilitation (Demo)",
  ponnalaiWater:
    "Community Drinking Water Pipeline Extension — Ponnalai Approach Road (Demo)",
  casuarinaRoad:
    "Casuarina Beach & Kalaboomi Fisheries Access Road Resurfacing (Demo)",
  malabeRoad: "Malabe East Rural Access Road Resurfacing (Demo)",
} as const;

let seedPromise: Promise<void> | null = null;

/**
 * Idempotent bootstrapper: ensures core roles, Karainagar/Jaffna demo hierarchy,
 * and the designated primary Super Admin (ragulan28@gmail.com) exist in PostgreSQL.
 */
export async function ensureDemoDataSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      await ensureDatabaseReady();
      await runSeedInternal();
      await migrateLegacyNallurDemoToKarainagar();
      await ensureDemoAccountPasswordsSynced();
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
    .where(eq(roles.code, "SUPER_ADMIN"))
    .limit(1);

  if (!superAdminRole) {
    return;
  }

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        phoneNumber: "+94000000001",
        email: PRIMARY_SUPER_ADMIN_EMAIL,
        passwordHash: "GOOGLE_AUTH_ONLY_SET_PASSWORD_IN_PROFILE",
        fullName: "Primary Super Admin",
        preferredLanguage: "en",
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
      action: "PRIMARY_SUPER_ADMIN_PROVISIONED",
      targetType: "USER",
      targetId: created.id,
      newState: {
        email: PRIMARY_SUPER_ADMIN_EMAIL,
        roleCode: "SUPER_ADMIN",
        note: "Initial Super Admin provisioned for Google Sign-In; phone/password can be set in Profile.",
      },
    });
  });
}

async function runSeedInternal(): Promise<void> {
  const [{ totalRoles }] = await db.select({ totalRoles: count() }).from(roles);
  if (Number(totalRoles) > 0) {
    return;
  }

  const demoPassword = getEffectiveDemoPassword();
  const passwordHash = hashPassword(demoPassword);

  await db.transaction(async (tx) => {
    // 1. Seed Confirmed Organizational Roles
    const insertedRoles = await tx
      .insert(roles)
      .values([
        {
          code: "BOARD_MEMBER",
          hierarchyRank: 10,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: "Vaddara Sabai Board Member",
          labelTa: "வட்டார சபை உறுப்பினர்",
          labelSi: "වට්ටාර සභා සාමාජික",
        },
        {
          code: "VADDARA_PRESIDENT",
          hierarchyRank: 20,
          isSystemAdmin: false,
          canVerifyProjects: true,
          labelEn: "Vaddara Sabai President",
          labelTa: "வட்டார சபை தலைவர்",
          labelSi: "වට්ටාර සභා සභාපති",
        },
        {
          code: "DIVISIONAL_COORDINATOR",
          hierarchyRank: 30,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: "Divisional Coordinator",
          labelTa: "பிரதேச ஒருங்கிணைப்பாளர்",
          labelSi: "ප්‍රාදේශීය සම්බන්ධීකාරක",
        },
        {
          code: "DISTRICT_COORDINATOR",
          hierarchyRank: 40,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: "District Coordinator",
          labelTa: "மாவட்ட ஒருங்கிணைப்பாளர்",
          labelSi: "දිස්ත්‍රික් සම්බන්ධීකාරක",
        },
        {
          code: "PROVINCIAL_COORDINATOR",
          hierarchyRank: 50,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: "Provincial Coordinator",
          labelTa: "மாகாண ஒருங்கிணைப்பாளர்",
          labelSi: "පළාත් සම්බන්ධීකාරක",
        },
        {
          code: "COUNTRY_COORDINATOR",
          hierarchyRank: 60,
          isSystemAdmin: false,
          canVerifyProjects: false,
          labelEn: "Country Coordinator",
          labelTa: "தேசிய ஒருங்கிணைப்பாளர்",
          labelSi: "ජාතික සම්බන්ධීකාරක",
        },
        {
          code: "SUPER_ADMIN",
          hierarchyRank: 100,
          isSystemAdmin: true,
          canVerifyProjects: false, // Explicitly separated from political verification
          labelEn: "System Administrator",
          labelTa: "கணினி நிர்வாகி",
          labelSi: "පද්ධති පරිපාලක",
        },
      ])
      .onConflictDoNothing()
      .returning();

    const roleByCode = new Map(insertedRoles.map((r) => [r.code, r.id]));

    // 2. Seed Sri Lanka Geographic Hierarchy (Karainagar, Jaffna primary + Colombo out-of-scope demo)
    const [country] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK",
        level: "COUNTRY",
        nameEn: "Sri Lanka",
        nameTa: "இலங்கை",
        nameSi: "ශ්‍රී ලංකාව",
        parentId: null,
        lineagePath: "/LK/",
        latitude: 7.8731,
        longitude: 80.7718,
        isDemo: true,
      })
      .returning();

    const [northernProv] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP",
        level: "PROVINCE",
        nameEn: "Northern Province",
        nameTa: "வடக்கு மாகாணம்",
        nameSi: "උතුරු පළාත",
        parentId: country.id,
        lineagePath: "/LK/LK-NP/",
        latitude: 9.6615,
        longitude: 80.0255,
        isDemo: true,
      })
      .returning();

    const [westernProv] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-WP",
        level: "PROVINCE",
        nameEn: "Western Province",
        nameTa: "மேல் மாகாணம்",
        nameSi: "බස්නාහිර පළාත",
        parentId: country.id,
        lineagePath: "/LK/LK-WP/",
        latitude: 6.9271,
        longitude: 79.8612,
        isDemo: true,
      })
      .returning();

    const [jaffnaDist] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA",
        level: "DISTRICT",
        nameEn: "Jaffna District",
        nameTa: "யாழ்ப்பாண மாவட்டம்",
        nameSi: "යාපනය දිස්ත්‍රික්කය",
        parentId: northernProv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/",
        latitude: 9.6615,
        longitude: 80.0255,
        isDemo: true,
      })
      .returning();

    const [colomboDist] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-WP-CO",
        level: "DISTRICT",
        nameEn: "Colombo District",
        nameTa: "கொழும்பு மாவட்டம்",
        nameSi: "කොළඹ දිස්ත්‍රික්කය",
        parentId: westernProv.id,
        lineagePath: "/LK/LK-WP/LK-WP-CO/",
        latitude: 6.9271,
        longitude: 79.8612,
        isDemo: true,
      })
      .returning();

    const [karainagarDiv] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR",
        level: "DIVISION",
        nameEn: "Karainagar Division",
        nameTa: "காரைநகர் பிரதேசம்",
        nameSi: "කරෙයිනගර් කොට්ඨාසය",
        parentId: jaffnaDist.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/",
        latitude: 9.7445,
        longitude: 79.8832,
        isDemo: true,
      })
      .returning();

    const [kaduwelaDiv] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-WP-CO-KD",
        level: "DIVISION",
        nameEn: "Kaduwela Division",
        nameTa: "கடுவெல பிரதேசம்",
        nameSi: "කඩුවෙල කොට්ඨාසය",
        parentId: colomboDist.id,
        lineagePath: "/LK/LK-WP/LK-WP-CO/LK-WP-CO-KD/",
        latitude: 6.9355,
        longitude: 79.9844,
        isDemo: true,
      })
      .returning();

    const [karainagarEastVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR-V01",
        level: "VADDARA",
        nameEn: "Karainagar East Vaddara",
        nameTa: "காரைநகர் கிழக்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් නැගෙනහිර වට්ටාරම",
        parentId: karainagarDiv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V01/",
        latitude: 9.7468,
        longitude: 79.8942,
        isDemo: true,
      })
      .returning();

    const [karainagarNorthVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR-V02",
        level: "VADDARA",
        nameEn: "Karainagar North Vaddara",
        nameTa: "காரைநகர் வடக்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් උතුරු වට්ටාරම",
        parentId: karainagarDiv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V02/",
        latitude: 9.7615,
        longitude: 79.8838,
        isDemo: true,
      })
      .returning();

    const [karainagarSouthVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR-V03",
        level: "VADDARA",
        nameEn: "Karainagar South Vaddara",
        nameTa: "காரைநகர் தெற்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් දකුණු වට්ටාරම",
        parentId: karainagarDiv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V03/",
        latitude: 9.7185,
        longitude: 79.8835,
        isDemo: true,
      })
      .returning();

    const [karainagarCentreVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR-V04",
        level: "VADDARA",
        nameEn: "Karainagar Centre Vaddara",
        nameTa: "காரைநகர் மத்தி வட்டாரம்",
        nameSi: "කරෙයිනගර් මධ්‍යම වට්ටාරම",
        parentId: karainagarDiv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V04/",
        latitude: 9.7422,
        longitude: 79.8825,
        isDemo: true,
      })
      .returning();

    const [karainagarWestVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-NP-JA-KR-V05",
        level: "VADDARA",
        nameEn: "Karainagar West Vaddara",
        nameTa: "காரைநகர் மேற்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් බටහිර වට්ටාරම",
        parentId: karainagarDiv.id,
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V05/",
        latitude: 9.743,
        longitude: 79.8695,
        isDemo: true,
      })
      .returning();

    const [malabeEastVad] = await tx
      .insert(geographicUnits)
      .values({
        code: "LK-WP-CO-KD-V01",
        level: "VADDARA",
        nameEn: "Malabe East Vaddara",
        nameTa: "மாலபே கிழக்கு வட்டாரம்",
        nameSi: "මාලබේ නැගෙනහිර වට්ටාරම",
        parentId: kaduwelaDiv.id,
        lineagePath: "/LK/LK-WP/LK-WP-CO/LK-WP-CO-KD/LK-WP-CO-KD-V01/",
        latitude: 6.9061,
        longitude: 79.9696,
        isDemo: true,
      })
      .returning();

    const unitByCode = new Map<string, string>([
      ["LK", country.id],
      ["LK-NP", northernProv.id],
      ["LK-WP", westernProv.id],
      ["LK-NP-JA", jaffnaDist.id],
      ["LK-WP-CO", colomboDist.id],
      ["LK-NP-JA-KR", karainagarDiv.id],
      ["LK-WP-CO-KD", kaduwelaDiv.id],
      ["LK-NP-JA-KR-V01", karainagarEastVad.id],
      ["LK-NP-JA-KR-V02", karainagarNorthVad.id],
      ["LK-NP-JA-KR-V03", karainagarSouthVad.id],
      ["LK-NP-JA-KR-V04", karainagarCentreVad.id],
      ["LK-NP-JA-KR-V05", karainagarWestVad.id],
      ["LK-WP-CO-KD-V01", malabeEastVad.id],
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
          geographicUnitId: demo.unitCode
            ? (unitByCode.get(demo.unitCode) ?? null)
            : null,
          isAlternateAppointment: false,
          isActive: true,
        });
      }
    }

    // 4. Seed Realistic Karainagar, Jaffna Demo Proposals (clearly marked isDemo: true)
    const boardKarainagarEastId = userByPhone.get("+94770000101")!;
    const presidentKarainagarEastId = userByPhone.get("+94770000102")!;
    const boardKarainagarNorthId = userByPhone.get("+94770000108")!;
    const boardMalabeId = userByPhone.get("+94770000107")!;

    const [proj1] = await tx
      .insert(projects)
      .values({
        title: DEMO_PROJECT_TITLES.valanthalaiDrain,
        category: "DRAINAGE_FLOOD",
        projectType: "Stormwater Concrete Culvert",
        vaddaraId: karainagarEastVad.id,
        gsDivision: "J/42 Karainagar East",
        locationDescription: "Valanthalai Main Road, Karainagar East",
        landmark:
          "Near Valanthalai Junction & Karainagar Hindu College Approach",
        latitude: 9.7468,
        longitude: 79.8942,
        existingProblem:
          "During northeast monsoon rains, 650m of unlined roadside drain near Valanthalai Junction overflows into 42 households and disrupts daily school and Ponnalai Causeway commuter access for 4 days.",
        proposedSolution:
          "Construct 650m concrete-lined side drain with two box culverts discharging safely toward the lagoon outfall.",
        beneficiaries:
          "Local residents, Karainagar schoolchildren, and daily causeway commuters",
        affectedHouseholds: 42,
        technicalAttributes: {
          drainLengthMeters: 650,
          proposedMaterial: "Reinforced concrete U-drain",
          culvertsRequired: 2,
          monsoonFloodDepthCm: 45,
        },
        status: "SUBMITTED",
        submittedByUserId: boardKarainagarEastId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj1.id,
      submitterUserId: boardKarainagarEastId,
      originalPayload: {
        title: proj1.title,
        category: proj1.category,
        gsDivision: proj1.gsDivision,
        locationDescription: proj1.locationDescription,
        existingProblem: proj1.existingProblem,
        proposedSolution: proj1.proposedSolution,
        affectedHouseholds: 42,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: proj1.id,
      communityPriority: "URGENT",
      proposalReadiness: "PARTIAL",
      isAiRecommendation: false,
      assessedByUserId: boardKarainagarEastId,
      rationale:
        "Recurring monsoon flooding near Valanthalai Junction disrupts school access; technical survey pending.",
    });

    await tx.insert(costEstimates).values({
      projectId: proj1.id,
      estimateType: "AI_INDICATIVE",
      amountLkr: 4850000,
      assumptions:
        "Indicative only: assumes ~LKR 6,800/m concrete U-drain + 2 standard box culverts.",
      calculationExplanation:
        "650m x LKR 6,800 + 2 culverts x LKR 215,000 = LKR 4,850,000 (excluding soil testing).",
      missingInformation:
        "Soil bearing survey, official Divisional Engineering BSR rates, and utility relocation check.",
      unitCostSource:
        "Indicative Northern Province Reference Range (Not an official engineering estimate)",
    });

    const [proj2] = await tx
      .insert(projects)
      .values({
        title: DEMO_PROJECT_TITLES.ponnalaiWater,
        category: "DRINKING_WATER",
        projectType: "NWSDB Pipe Extension",
        vaddaraId: karainagarEastVad.id,
        gsDivision: "J/42 Karainagar East",
        locationDescription:
          "Ponnalai Approach Road & Kovil Lane, Karainagar East",
        landmark: "Opposite Karainagar East Community Centre",
        latitude: 9.7484,
        longitude: 79.8965,
        existingProblem:
          "Island groundwater salinity increases severely during May–September dry months, leaving 68 Karainagar East families reliant on water bowsers.",
        proposedSolution:
          "Extend 900m of 90mm PVC drinking water distribution main from the existing NWSDB Karainagar main line with two public standposts.",
        beneficiaries:
          "68 coastal and low-income households in Karainagar East",
        affectedHouseholds: 68,
        technicalAttributes: {
          pipelineLengthMeters: 900,
          pipeDiameterMm: 90,
          connectionAuthority: "National Water Supply and Drainage Board",
        },
        status: "VERIFIED",
        submittedByUserId: boardKarainagarEastId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj2.id,
      submitterUserId: boardKarainagarEastId,
      originalPayload: {
        title: proj2.title,
        category: proj2.category,
        gsDivision: proj2.gsDivision,
        affectedHouseholds: 68,
      },
    });

    const [verif2] = await tx
      .insert(verificationDecisions)
      .values({
        projectId: proj2.id,
        decidedByUserId: presidentKarainagarEastId,
        isAlternatePresident: false,
        decision: "VERIFY",
        reason:
          "Confirmed during Karainagar East Vaddara Sabai meeting; severe dry-season salinity verified.",
      })
      .returning();

    await tx.insert(priorityAssessments).values({
      projectId: proj2.id,
      communityPriority: "URGENT",
      proposalReadiness: "COMPLETE",
      isAiRecommendation: false,
      assessedByUserId: presidentKarainagarEastId,
      rationale:
        "Essential island public health need with clear NWSDB pipe routing.",
    });

    const [proj3] = await tx
      .insert(projects)
      .values({
        title: DEMO_PROJECT_TITLES.casuarinaRoad,
        category: "ROADS_TRANSPORT",
        projectType: "Concrete Coastal Access Road",
        vaddaraId: karainagarNorthVad.id,
        gsDivision: "J/46 Karainagar North",
        locationDescription:
          "Kalaboomi Inner Coastal Lane to Casuarina Landing Point, Karainagar North",
        landmark: "Near Casuarina Beach Fisheries Cooperative Shed",
        latitude: 9.7618,
        longitude: 79.8842,
        existingProblem:
          "520m sandy and potholed coastal lane slows fish transport vehicles and blocks three-wheeler ambulance access for 55 fishing families during monsoon rains.",
        proposedSolution:
          "Concrete surfacing of 520m x 3.5m coastal lane using salt-resistant concrete mix with compacted shoulders.",
        beneficiaries: "55 fishing households and Casuarina coastal workers",
        affectedHouseholds: 55,
        technicalAttributes: {
          roadLengthMeters: 520,
          roadWidthMeters: 3.5,
          surfaceType: "Salt-Resistant Rigid Concrete",
        },
        status: "SUBMITTED",
        submittedByUserId: boardKarainagarNorthId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj3.id,
      submitterUserId: boardKarainagarNorthId,
      originalPayload: {
        title: proj3.title,
        category: proj3.category,
        gsDivision: proj3.gsDivision,
        affectedHouseholds: 55,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: proj3.id,
      communityPriority: "HIGH",
      proposalReadiness: "NEEDS_TECHNICAL_DATA",
      isAiRecommendation: false,
      assessedByUserId: boardKarainagarNorthId,
      rationale:
        "Critical fisheries livelihood and ambulance access lane; coastal drainage cross-section pending.",
    });

    const [proj4] = await tx
      .insert(projects)
      .values({
        title: DEMO_PROJECT_TITLES.malabeRoad,
        category: "ROADS_TRANSPORT",
        projectType: "Concrete Rural By-Road",
        vaddaraId: malabeEastVad.id,
        gsDivision: "472C Malabe East",
        locationDescription: "Wewa Mawatha Inner Lane, Malabe East",
        landmark: "Near Cooperative Store",
        latitude: 6.9065,
        longitude: 79.9702,
        existingProblem:
          "420m gravel by-road has deep potholes making three-wheeler ambulance access difficult for elderly residents.",
        proposedSolution:
          "Concrete surfacing of 420m x 3.2m lane with roadside shoulder compaction.",
        beneficiaries: "55 households along Wewa Mawatha",
        affectedHouseholds: 55,
        technicalAttributes: {
          roadLengthMeters: 420,
          roadWidthMeters: 3.2,
          surfaceType: "Interlock or Rigid Concrete",
        },
        status: "SUBMITTED",
        submittedByUserId: boardMalabeId,
        isDemo: true,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: proj4.id,
      submitterUserId: boardMalabeId,
      originalPayload: {
        title: proj4.title,
        category: proj4.category,
        gsDivision: proj4.gsDivision,
        affectedHouseholds: 55,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: proj4.id,
      communityPriority: "HIGH",
      proposalReadiness: "NEEDS_TECHNICAL_DATA",
      isAiRecommendation: false,
      assessedByUserId: boardMalabeId,
      rationale:
        "Ambulance access constraint; missing drainage cross-section details.",
    });

    // 5. Initial Audit Trail Entries
    await tx.insert(auditLogs).values([
      {
        actorUserId: userByPhone.get("+94770000100")!,
        action: "SYSTEM_DEMO_SEED_INITIALIZED",
        targetType: "SYSTEM",
        targetId: country.id,
        newState: {
          note: "Demo Sri Lanka hierarchy (Karainagar, Jaffna primary + Colombo out-of-scope), roles, and sample proposals seeded.",
        },
      },
      {
        actorUserId: presidentKarainagarEastId,
        action: "PROJECT_VERIFIED",
        targetType: "PROJECT",
        targetId: proj2.id,
        previousState: { status: "SUBMITTED" },
        newState: { status: "VERIFIED", verificationDecisionId: verif2.id },
        reason: "Confirmed during Karainagar East Vaddara Sabai meeting.",
      },
    ]);
  });
}

/**
 * Idempotent in-place migration: upgrades existing persisted databases that were
 * initialized with the earlier Nallur demo dataset to Karainagar, Jaffna without
 * breaking foreign keys or removing any non-demo accounts or user-created proposals.
 */
async function migrateLegacyNallurDemoToKarainagar(): Promise<void> {
  const [legacyDiv] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA-NL"))
    .limit(1);

  if (legacyDiv) {
    const [existingKrDiv] = await db
      .select()
      .from(geographicUnits)
      .where(eq(geographicUnits.code, "LK-NP-JA-KR"))
      .limit(1);

    if (existingKrDiv) {
      await db
        .update(geographicUnits)
        .set({ parentId: existingKrDiv.id })
        .where(eq(geographicUnits.parentId, legacyDiv.id));
      await db
        .update(userRoleAssignments)
        .set({ geographicUnitId: existingKrDiv.id })
        .where(eq(userRoleAssignments.geographicUnitId, legacyDiv.id));
      await db
        .delete(geographicUnits)
        .where(eq(geographicUnits.id, legacyDiv.id));
    } else {
      await db
        .update(geographicUnits)
        .set({
          code: "LK-NP-JA-KR",
          nameEn: "Karainagar Division",
          nameTa: "காரைநகர் பிரதேசம்",
          nameSi: "කරෙයිනගර් කොට්ඨාසය",
          lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/",
          latitude: 9.7445,
          longitude: 79.8832,
        })
        .where(eq(geographicUnits.id, legacyDiv.id));
    }
  }

  const [legacyV01] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA-NL-V01"))
    .limit(1);

  if (legacyV01) {
    await db
      .update(geographicUnits)
      .set({
        code: "LK-NP-JA-KR-V01",
        nameEn: "Karainagar East Vaddara",
        nameTa: "காரைநகர் கிழக்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් නැගෙනහිර වට්ටාරම",
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V01/",
        latitude: 9.7468,
        longitude: 79.8942,
      })
      .where(eq(geographicUnits.id, legacyV01.id));
  }

  const [legacyV02] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA-NL-V02"))
    .limit(1);

  if (legacyV02) {
    await db
      .update(geographicUnits)
      .set({
        code: "LK-NP-JA-KR-V02",
        nameEn: "Karainagar North Vaddara",
        nameTa: "காரைநகர் வடக்கு வட்டாரம்",
        nameSi: "කරෙයිනගර් උතුරු වට්ටාරම",
        lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V02/",
        latitude: 9.7615,
        longitude: 79.8838,
      })
      .where(eq(geographicUnits.id, legacyV02.id));
  }

  // Ensure Karainagar Division & all 5 Karainagar Vaddaras exist
  const [karainagarDiv] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA-KR"))
    .limit(1);

  if (!karainagarDiv) {
    return;
  }

  const extraVaddaras = [
    {
      code: "LK-NP-JA-KR-V03",
      nameEn: "Karainagar South Vaddara",
      nameTa: "காரைநகர் தெற்கு வட்டாரம்",
      nameSi: "කරෙයිනගර් දකුණු වට්ටාරම",
      lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V03/",
      latitude: 9.7185,
      longitude: 79.8835,
    },
    {
      code: "LK-NP-JA-KR-V04",
      nameEn: "Karainagar Centre Vaddara",
      nameTa: "காரைநகர் மத்தி வட்டாரம்",
      nameSi: "කරෙයිනගර් මධ්‍යම වට්ටාරම",
      lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V04/",
      latitude: 9.7422,
      longitude: 79.8825,
    },
    {
      code: "LK-NP-JA-KR-V05",
      nameEn: "Karainagar West Vaddara",
      nameTa: "காரைநகர் மேற்கு வட்டாரம்",
      nameSi: "කරෙයිනගර් බටහිර වට්ටාරම",
      lineagePath: "/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V05/",
      latitude: 9.743,
      longitude: 79.8695,
    },
  ];

  for (const v of extraVaddaras) {
    await db
      .insert(geographicUnits)
      .values({
        code: v.code,
        level: "VADDARA",
        nameEn: v.nameEn,
        nameTa: v.nameTa,
        nameSi: v.nameSi,
        parentId: karainagarDiv.id,
        lineagePath: v.lineagePath,
        latitude: v.latitude,
        longitude: v.longitude,
        isDemo: true,
      })
      .onConflictDoNothing();
  }

  // Ensure Karainagar North demo board member (+94770000108) exists
  const [karainagarNorthVad] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA-KR-V02"))
    .limit(1);

  let boardKarainagarNorthId: string | null = null;
  const [existingNorthUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, "+94770000108"))
    .limit(1);

  if (existingNorthUser) {
    boardKarainagarNorthId = existingNorthUser.id;
  } else if (karainagarNorthVad) {
    const [boardRole] = await db
      .select()
      .from(roles)
      .where(eq(roles.code, "BOARD_MEMBER"))
      .limit(1);
    if (boardRole) {
      const demoPassword = getEffectiveDemoPassword();
      const [created] = await db
        .insert(users)
        .values({
          phoneNumber: "+94770000108",
          fullName: "T. Sivakumar (Demo)",
          passwordHash: hashPassword(demoPassword),
          preferredLanguage: "ta",
          isActive: true,
          isDemo: true,
          mustChangePassword: false,
        })
        .onConflictDoNothing()
        .returning();

      if (created) {
        boardKarainagarNorthId = created.id;
        await db.insert(userRoleAssignments).values({
          userId: created.id,
          roleId: boardRole.id,
          geographicUnitId: karainagarNorthVad.id,
          isAlternateAppointment: false,
          isActive: true,
        });
      }
    }
  }

  // Upgrade legacy Nallur demo projects in-place
  const [legacyProj1] = await db
    .select()
    .from(projects)
    .where(
      eq(
        projects.title,
        "Temple Lane Stormwater Drainage Rehabilitation (Demo)",
      ),
    )
    .limit(1);

  if (legacyProj1) {
    await db
      .update(projects)
      .set({
        title: DEMO_PROJECT_TITLES.valanthalaiDrain,
        gsDivision: "J/42 Karainagar East",
        locationDescription: "Valanthalai Main Road, Karainagar East",
        landmark:
          "Near Valanthalai Junction & Karainagar Hindu College Approach",
        latitude: 9.7468,
        longitude: 79.8942,
        existingProblem:
          "During northeast monsoon rains, 650m of unlined roadside drain near Valanthalai Junction overflows into 42 households and disrupts daily school and Ponnalai Causeway commuter access for 4 days.",
        proposedSolution:
          "Construct 650m concrete-lined side drain with two box culverts discharging safely toward the lagoon outfall.",
        beneficiaries:
          "Local residents, Karainagar schoolchildren, and daily causeway commuters",
        translations: {},
      })
      .where(eq(projects.id, legacyProj1.id));

    await db
      .update(projectDoubts)
      .set({
        question:
          "Does the 650m drain plan cover the culvert crossing right outside Valanthalai Junction towards Karainagar Hindu College?",
        answer:
          "Yes — two reinforced box culverts are included specifically at Valanthalai Junction and the school approach lane.",
        translations: {},
      })
      .where(eq(projectDoubts.projectId, legacyProj1.id));
  }

  const [legacyProj2] = await db
    .select()
    .from(projects)
    .where(
      eq(
        projects.title,
        "Community Drinking Water Pipeline Extension — Kovil Road (Demo)",
      ),
    )
    .limit(1);

  if (legacyProj2) {
    await db
      .update(projects)
      .set({
        title: DEMO_PROJECT_TITLES.ponnalaiWater,
        gsDivision: "J/42 Karainagar East",
        locationDescription:
          "Ponnalai Approach Road & Kovil Lane, Karainagar East",
        landmark: "Opposite Karainagar East Community Centre",
        latitude: 9.7484,
        longitude: 79.8965,
        existingProblem:
          "Island groundwater salinity increases severely during May–September dry months, leaving 68 Karainagar East families reliant on water bowsers.",
        proposedSolution:
          "Extend 900m of 90mm PVC drinking water distribution main from the existing NWSDB Karainagar main line with two public standposts.",
        beneficiaries:
          "68 coastal and low-income households in Karainagar East",
        translations: {},
      })
      .where(eq(projects.id, legacyProj2.id));

    await db
      .update(verificationDecisions)
      .set({
        reason:
          "Confirmed during Karainagar East Vaddara Sabai meeting; severe dry-season salinity verified.",
        translations: {},
      })
      .where(eq(verificationDecisions.projectId, legacyProj2.id));

    const legacyEvents = await db
      .select()
      .from(projectFieldEvents)
      .where(eq(projectFieldEvents.projectId, legacyProj2.id));

    for (const ev of legacyEvents) {
      if (ev.title.includes("Initial Pipeline Alignment Site Inspection")) {
        await db
          .update(projectFieldEvents)
          .set({
            locationNote:
              "Ponnalai Approach Road Junction near Karainagar East Community Centre",
            translations: {},
          })
          .where(eq(projectFieldEvents.id, ev.id));
      } else if (ev.title.includes("Standpost Valve Preventive Inspection")) {
        await db
          .update(projectFieldEvents)
          .set({
            locationNote:
              "Ponnalai Approach Road & Kovil Lane, Karainagar East",
            translations: {},
          })
          .where(eq(projectFieldEvents.id, ev.id));
      }
    }
  }

  // Ensure Karainagar North demo project (Casuarina Beach & Kalaboomi Road) exists
  const [existingCasuarina] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.title, DEMO_PROJECT_TITLES.casuarinaRoad))
    .limit(1);

  if (!existingCasuarina && karainagarNorthVad && boardKarainagarNorthId) {
    const [createdCasuarina] = await db
      .insert(projects)
      .values({
        title: DEMO_PROJECT_TITLES.casuarinaRoad,
        category: "ROADS_TRANSPORT",
        projectType: "Concrete Coastal Access Road",
        vaddaraId: karainagarNorthVad.id,
        gsDivision: "J/46 Karainagar North",
        locationDescription:
          "Kalaboomi Inner Coastal Lane to Casuarina Landing Point, Karainagar North",
        landmark: "Near Casuarina Beach Fisheries Cooperative Shed",
        latitude: 9.7618,
        longitude: 79.8842,
        existingProblem:
          "520m sandy and potholed coastal lane slows fish transport vehicles and blocks three-wheeler ambulance access for 55 fishing families during monsoon rains.",
        proposedSolution:
          "Concrete surfacing of 520m x 3.5m coastal lane using salt-resistant concrete mix with compacted shoulders.",
        beneficiaries: "55 fishing households and Casuarina coastal workers",
        affectedHouseholds: 55,
        technicalAttributes: {
          roadLengthMeters: 520,
          roadWidthMeters: 3.5,
          surfaceType: "Salt-Resistant Rigid Concrete",
        },
        status: "SUBMITTED",
        submittedByUserId: boardKarainagarNorthId,
        isDemo: true,
      })
      .returning();

    await db.insert(projectSubmissions).values({
      projectId: createdCasuarina.id,
      submitterUserId: boardKarainagarNorthId,
      originalPayload: {
        title: createdCasuarina.title,
        category: createdCasuarina.category,
        gsDivision: createdCasuarina.gsDivision,
        affectedHouseholds: 55,
      },
    });

    await db.insert(priorityAssessments).values({
      projectId: createdCasuarina.id,
      communityPriority: "HIGH",
      proposalReadiness: "NEEDS_TECHNICAL_DATA",
      isAiRecommendation: false,
      assessedByUserId: boardKarainagarNorthId,
      rationale:
        "Critical fisheries livelihood and ambulance access lane; coastal drainage cross-section pending.",
    });
  }
}

/**
 * Keeps seeded demo accounts (`isDemo: true`) aligned with the current
 * `getEffectiveDemoPassword()` so clicking any account in the demo directory
 * always signs in reliably even if an older persisted database had a different
 * seed password. Never modifies non-demo user accounts.
 */
async function ensureDemoAccountPasswordsSynced(): Promise<void> {
  const demoPassword = getEffectiveDemoPassword();
  const demoUsers = await db
    .select({
      id: users.id,
      phoneNumber: users.phoneNumber,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.isDemo, true));

  let sharedHash: string | null = null;
  for (const row of demoUsers) {
    if (!verifyPassword(demoPassword, row.passwordHash)) {
      if (!sharedHash) {
        sharedHash = hashPassword(demoPassword);
      }
      await db
        .update(users)
        .set({ passwordHash: sharedHash, updatedAt: new Date() })
        .where(eq(users.id, row.id));
      await db
        .delete(loginAttempts)
        .where(
          and(
            eq(loginAttempts.identifier, row.phoneNumber),
            eq(loginAttempts.succeeded, false),
          ),
        );
    }
  }
}

async function backfillDemoGsDivisions(): Promise<void> {
  const demoGsMap: Array<{ title: string; gsDivision: string }> = [
    {
      title: DEMO_PROJECT_TITLES.valanthalaiDrain,
      gsDivision: "J/42 Karainagar East",
    },
    {
      title: DEMO_PROJECT_TITLES.ponnalaiWater,
      gsDivision: "J/42 Karainagar East",
    },
    {
      title: DEMO_PROJECT_TITLES.casuarinaRoad,
      gsDivision: "J/46 Karainagar North",
    },
    {
      title: DEMO_PROJECT_TITLES.malabeRoad,
      gsDivision: "472C Malabe East",
    },
  ];
  const existingDemoProjects = await db
    .select({
      id: projects.id,
      title: projects.title,
      gsDivision: projects.gsDivision,
    })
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
  const [existingEvents] = await db
    .select({ total: count() })
    .from(projectFieldEvents);
  const [existingDoubts] = await db
    .select({ total: count() })
    .from(projectDoubts);
  if (existingEvents.total > 0 && existingDoubts.total > 0) return;

  const demoProjects = await db
    .select({
      id: projects.id,
      title: projects.title,
      submittedByUserId: projects.submittedByUserId,
    })
    .from(projects)
    .where(eq(projects.isDemo, true));

  const ponnalaiWater = demoProjects.find((p) =>
    p.title.includes("Ponnalai Approach Road"),
  );
  const valanthalaiDrain = demoProjects.find((p) =>
    p.title.includes("Valanthalai Junction"),
  );
  const [president] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, "+94770000102"))
    .limit(1);

  if (ponnalaiWater && existingEvents.total === 0) {
    await db.insert(projectFieldEvents).values([
      {
        projectId: ponnalaiWater.id,
        eventType: "FIELD_VISIT",
        title: "Initial Pipeline Alignment Site Inspection (Demo)",
        notes:
          "Verified 900m roadside trench clearance with NWSDB technical officer and Karainagar East representatives.",
        severity: "LOW",
        status: "RECORDED",
        locationNote:
          "Ponnalai Approach Road Junction near Karainagar East Community Centre",
        recordedByUserId: president?.id ?? ponnalaiWater.submittedByUserId,
      },
      {
        projectId: ponnalaiWater.id,
        eventType: "MAINTENANCE",
        title: "Standpost Valve Preventive Inspection (Demo)",
        notes:
          "Scheduled quarterly valve pressure check and standpost concrete apron inspection after commissioning.",
        severity: "MEDIUM",
        status: "OPEN",
        locationNote: "Ponnalai Approach Road & Kovil Lane, Karainagar East",
        recordedByUserId: ponnalaiWater.submittedByUserId,
      },
    ]);
  }

  if (valanthalaiDrain && existingDoubts.total === 0) {
    await db.insert(projectDoubts).values({
      projectId: valanthalaiDrain.id,
      askedByUserId: president?.id ?? valanthalaiDrain.submittedByUserId,
      question:
        "Does the 650m drain plan cover the culvert crossing right outside Valanthalai Junction towards Karainagar Hindu College?",
      answer:
        "Yes — two reinforced box culverts are included specifically at Valanthalai Junction and the school approach lane.",
      answeredByUserId: valanthalaiDrain.submittedByUserId,
      status: "ANSWERED",
      answeredAt: new Date(),
    });
  }
}

async function backfillDemoTranslations(): Promise<void> {
  const demoProjectTranslations: Record<
    string,
    Partial<Record<"en" | "ta" | "si", Record<string, string>>>
  > = {
    [DEMO_PROJECT_TITLES.valanthalaiDrain]: {
      en: {
        title: DEMO_PROJECT_TITLES.valanthalaiDrain,
        projectType: "Stormwater Concrete Culvert",
        gsDivision: "J/42 Karainagar East",
        locationDescription: "Valanthalai Main Road, Karainagar East",
        landmark:
          "Near Valanthalai Junction & Karainagar Hindu College Approach",
        existingProblem:
          "During northeast monsoon rains, 650m of unlined roadside drain near Valanthalai Junction overflows into 42 households and disrupts daily school and Ponnalai Causeway commuter access for 4 days.",
        proposedSolution:
          "Construct 650m concrete-lined side drain with two box culverts discharging safely toward the lagoon outfall.",
        beneficiaries:
          "Local residents, Karainagar schoolchildren, and daily causeway commuters",
      },
      ta: {
        title: "வளந்தலை சந்தி மழைநீர் வடிகால் புனரமைப்பு (மாதிரி)",
        projectType: "மழைநீர் கான்கிரீட் மதகு மற்றும் வடிகால்",
        gsDivision: "J/42 காரைநகர் கிழக்கு",
        locationDescription: "வளந்தலை பிரதான வீதி, காரைநகர் கிழக்கு",
        landmark:
          "வளந்தலை சந்தி மற்றும் காரைநகர் இந்துக் கல்லூரி அணுகல் வீதி அருகில்",
        existingProblem:
          "வடகிழக்குப் பருவமழையின் போது, வளந்தலை சந்தி அருகிலுள்ள 650 மீட்டர் மண் வடிகால் நிரம்பி 42 வீடுகளுக்குள் வெள்ளம் புகுந்து, 4 நாட்களுக்குப் பாடசாலை மற்றும் பொன்னாலை தரைப்பாலப் போக்குவரத்தைப் பாதிக்கிறது.",
        proposedSolution:
          "கடல்நீரேரி வெளியேற்றத்தை நோக்கி பாதுகாப்பாக நீர் செல்ல இரு பெட்டி மதகுகளுடன் 650 மீட்டர் கான்கிரீட் பக்க வடிகால் அமைத்தல்.",
        beneficiaries:
          "பகுதி குடியிருப்பாளர்கள், காரைநகர் பாடசாலை மாணவர்கள் மற்றும் நாளாந்த பயணிகள்",
      },
      si: {
        title: "වලන්තලේ හන්දිය වැසි ජල කාණු පද්ධතිය ප්‍රතිසංස්කරණය (ආදර්ශ)",
        projectType: "වැසි ජල කොන්ක්‍රීට් බෝක්කු සහ කාණු පද්ධතිය",
        gsDivision: "J/42 කරෙයිනගර් නැගෙනහිර",
        locationDescription: "වලන්තලේ ප්‍රධාන පාර, කරෙයිනගර් නැගෙනහිර",
        landmark: "වලන්තලේ හන්දිය සහ කරෙයිනගර් හින්දු විද්‍යාලය අසල",
        existingProblem:
          "ඊසානදිග මෝසම් වැසි සමයේදී වලන්තලේ හන්දිය අසල මීටර් 650ක කාණු පද්ධතිය පිටාර ගොස් නිවාස 42ක් ජලයෙන් යටවී දින 4ක් පාසල් සහ පොන්නාලෙයි මාර්ග ගමනාගමනයට බාධා එල්ල වේ.",
        proposedSolution:
          "කලපු පිටවාන දෙසට ජලය බැස යන පරිදි බොක්ස් බෝක්කු දෙකක් සමඟ මීටර් 650ක කොන්ක්‍රීට් පැති කාණුවක් ඉදිකිරීම.",
        beneficiaries: "ප්‍රදේශවාසීන්, කරෙයිනගර් පාසල් ළමුන් සහ දෛනික මගීන්",
      },
    },
    [DEMO_PROJECT_TITLES.ponnalaiWater]: {
      en: {
        title: DEMO_PROJECT_TITLES.ponnalaiWater,
        projectType: "NWSDB Pipe Extension",
        gsDivision: "J/42 Karainagar East",
        locationDescription:
          "Ponnalai Approach Road & Kovil Lane, Karainagar East",
        landmark: "Opposite Karainagar East Community Centre",
        existingProblem:
          "Island groundwater salinity increases severely during May–September dry months, leaving 68 Karainagar East families reliant on water bowsers.",
        proposedSolution:
          "Extend 900m of 90mm PVC drinking water distribution main from the existing NWSDB Karainagar main line with two public standposts.",
        beneficiaries:
          "68 coastal and low-income households in Karainagar East",
      },
      ta: {
        title:
          "சமூக குடிநீர் குழாய் விஸ்தரிப்பு — பொன்னாலை இணைப்பு வீதி (மாதிரி)",
        projectType: "தேசிய நீர் வழங்கல் குழாய் விஸ்தரிப்பு",
        gsDivision: "J/42 காரைநகர் கிழக்கு",
        locationDescription:
          "பொன்னாலை இணைப்பு வீதி மற்றும் கோவில் ஒழுங்கை, காரைநகர் கிழக்கு",
        landmark: "காரைநகர் கிழக்கு சனசமூக நிலையத்திற்கு எதிரே",
        existingProblem:
          "மே–செப்டம்பர் வறண்ட மாதங்களில் தீவுப் பகுதி நிலத்தடி நீரின் உவர்ப்புத்தன்மை அதிகரிப்பதால் காரைநகர் கிழக்கிலுள்ள 68 குடும்பங்கள் நீர் பவுசர்களை நம்பியிருக்க வேண்டியுள்ளது.",
        proposedSolution:
          "தற்போதுள்ள தேசிய நீர் வழங்கல் காரைநகர் பிரதான குழாயிலிருந்து இரு பொது குழாய்களுடன் 90 மி.மீ PVC குடிநீர் விநியோகக் குழாயை 900 மீட்டருக்கு விஸ்தரித்தல்.",
        beneficiaries:
          "காரைநகர் கிழக்கிலுள்ள 68 கடற்கரை மற்றும் குறைந்த வருமானக் குடும்பங்கள்",
      },
      si: {
        title:
          "ප්‍රජා පානීය ජල නල මාර්ගය දීර්ඝ කිරීම — පොන්නාලෙයි ප්‍රවේශ මාර්ගය (ආදර්ශ)",
        projectType: "ජාතික ජල සම්පාදන නල දීර්ඝ කිරීම",
        gsDivision: "J/42 කරෙයිනගර් නැගෙනහිර",
        locationDescription:
          "පොන්නාලෙයි ප්‍රවේශ මාර්ගය සහ කෝවිල් පටුමග, කරෙයිනගර් නැගෙනහිර",
        landmark: "කරෙයිනගර් නැගෙනහිර ප්‍රජා මධ්‍යස්ථානය ඉදිරිපිට",
        existingProblem:
          "මැයි–සැප්තැම්බර් වියළි කාලයේදී දූපතේ භූගත ජලයේ ලවණතාව ඉහළ යාම නිසා කරෙයිනගර් නැගෙනහිර පවුල් 68කට ජල බවුසර් මත යැපීමට සිදුවේ.",
        proposedSolution:
          "පවතින ජල සම්පාදන කරෙයිනගර් ප්‍රධාන නලයේ සිට පොදු ජල කරාම දෙකක් සමඟ මි.මී. 90 PVC පානීය ජල නල මාර්ගය මීටර් 900ක් දීර්ඝ කිරීම.",
        beneficiaries: "කරෙයිනගර් නැගෙනහිර වෙරළබඩ හා අඩු ආදායම්ලාභී පවුල් 68ක්",
      },
    },
    [DEMO_PROJECT_TITLES.casuarinaRoad]: {
      en: {
        title: DEMO_PROJECT_TITLES.casuarinaRoad,
        projectType: "Concrete Coastal Access Road",
        gsDivision: "J/46 Karainagar North",
        locationDescription:
          "Kalaboomi Inner Coastal Lane to Casuarina Landing Point, Karainagar North",
        landmark: "Near Casuarina Beach Fisheries Cooperative Shed",
        existingProblem:
          "520m sandy and potholed coastal lane slows fish transport vehicles and blocks three-wheeler ambulance access for 55 fishing families during monsoon rains.",
        proposedSolution:
          "Concrete surfacing of 520m x 3.5m coastal lane using salt-resistant concrete mix with compacted shoulders.",
        beneficiaries: "55 fishing households and Casuarina coastal workers",
      },
      ta: {
        title:
          "சவுக்குமரக் கடற்கரை மற்றும் களபூமி மீன்பிடி அணுகல் வீதி புனரமைப்பு (மாதிரி)",
        projectType: "கான்கிரீட் கடற்கரை அணுகல் வீதி",
        gsDivision: "J/46 காரைநகர் வடக்கு",
        locationDescription:
          "களபூமி உள் கடற்கரை வீதி முதல் சவுக்குமர இறங்குதுறை வரை, காரைநகர் வடக்கு",
        landmark:
          "சவுக்குமரக் கடற்கரை மீனவர் கூட்டுறவுச் சங்கக் கொட்டகை அருகில்",
        existingProblem:
          "520 மீட்டர் மணலும் குழிகளும் நிறைந்த கடற்கரை வீதியால் மீன் போக்குவரத்து வாகனங்கள் தாமதமடைவதுடன், மழைக்காலத்தில் 55 மீனவக் குடும்பங்களுக்கான அவசர அம்புலன்ஸ் போக்குவரத்து தடைபடுகிறது.",
        proposedSolution:
          "உப்புநீர் தாங்கும் கான்கிரீட் கலவையுடன் பக்கவாட்டு அழுத்தம் செய்து 520 மீ x 3.5 மீ கடற்கரை அணுகல் வீதியை அமைத்தல்.",
        beneficiaries:
          "55 மீனவக் குடும்பங்கள் மற்றும் சவுக்குமரக் கடற்கரைத் தொழிலாளர்கள்",
      },
      si: {
        title:
          "කැසුවරිනා වෙරළ සහ කලබූමි ධීවර ප්‍රවේශ මාර්ගය ප්‍රතිසංස්කරණය (ආදර්ශ)",
        projectType: "කොන්ක්‍රීට් වෙරළබඩ ප්‍රවේශ මාර්ගය",
        gsDivision: "J/46 කරෙයිනගර් උතුර",
        locationDescription:
          "කලබූමි වෙරළබඩ අතුරු මාර්ගයේ සිට කැසුවරිනා තොටුපළ දක්වා, කරෙයිනගර් උතුර",
        landmark: "කැසුවරිනා වෙරළ ධීවර සමුපකාර ශාලාව අසල",
        existingProblem:
          "මීටර් 520ක වැලි සහ වළවල් සහිත වෙරළබඩ මාර්ගය නිසා මාළු ප්‍රවාහන රථ ප්‍රමාද වන අතර වැසි කාලයේදී ධීවර පවුල් 55කට හදිසි ගිලන් රථ ප්‍රවේශය අවහිර වේ.",
        proposedSolution:
          "ලවණ ප්‍රතිරෝධී කොන්ක්‍රීට් මිශ්‍රණයෙන් මාර්ග දෙපස තද කර මීටර් 520 x 3.5 ප්‍රමාණයට කොන්ක්‍රීට් ඇතිරීම.",
        beneficiaries: "ධීවර පවුල් 55ක් සහ කැසුවරිනා වෙරළබඩ කම්කරුවන්",
      },
    },
    [DEMO_PROJECT_TITLES.malabeRoad]: {
      en: {
        title: DEMO_PROJECT_TITLES.malabeRoad,
        projectType: "Concrete Rural By-Road",
        gsDivision: "472C Malabe East",
        locationDescription: "Wewa Mawatha Inner Lane, Malabe East",
        landmark: "Near Cooperative Store",
        existingProblem:
          "420m gravel by-road has deep potholes making three-wheeler ambulance access difficult for elderly residents.",
        proposedSolution:
          "Concrete surfacing of 420m x 3.2m lane with roadside shoulder compaction.",
        beneficiaries: "55 households along Wewa Mawatha",
      },
      ta: {
        title: "மாலபே கிழக்கு கிராமிய அணுகல் வீதி புனரமைப்பு (மாதிரி)",
        projectType: "கான்கிரீட் கிராமிய உப வீதி",
        gsDivision: "472C மாலபே கிழக்கு",
        locationDescription: "வெவ மாவத்தை உள் ஒழுங்கை, மாலபே கிழக்கு",
        landmark: "கூட்டுறவுக் கடை அருகில்",
        existingProblem:
          "420 மீட்டர் சரளை வீதியில் ஆழமான குழிகள் உள்ளதால் முதியோருக்கான அவசர முச்சக்கர வண்டி மற்றும் அம்புலன்ஸ் போக்குவரத்து கடினமாக உள்ளது.",
        proposedSolution:
          "420 மீ x 3.2 மீ வீதியை பக்கவாட்டு அழுத்தத்துடன் கான்கிரீட் வீதியாக அமைத்தல்.",
        beneficiaries: "வெவ மாவத்தையில் உள்ள 55 குடும்பங்கள்",
      },
      si: {
        title: "මාලබේ නැගෙනහිර ග්‍රාමීය ප්‍රවේශ මාර්ගය ප්‍රතිසංස්කරණය (ආදර්ශ)",
        projectType: "කොන්ක්‍රීට් ග්‍රාමීය අතුරු මාර්ගය",
        gsDivision: "472C මාලබේ නැගෙනහිර",
        locationDescription: "වැව මාවත ඇතුළු පටුමග, මාලබේ නැගෙනහිර",
        landmark: "සමුපකාර වෙළඳසැල අසල",
        existingProblem:
          "මීටර් 420ක බොරළු අතුරු මාර්ගයේ ගැඹුරු වළවල් නිසා වැඩිහිටියන් සඳහා ත්‍රිරෝද රථ සහ ගිලන් රථ ප්‍රවේශය දුෂ්කර වී ඇත.",
        proposedSolution:
          "මාර්ගයේ දෙපස තද කර මීටර් 420 x 3.2 ප්‍රමාණයට කොන්ක්‍රීට් ඇතිරීම.",
        beneficiaries: "වැව මාවතේ පවුල් 55ක්",
      },
    },
  };

  const existingDemoProjects = await db
    .select({
      id: projects.id,
      title: projects.title,
      translations: projects.translations,
    })
    .from(projects)
    .where(eq(projects.isDemo, true));

  for (const row of existingDemoProjects) {
    const tMap = demoProjectTranslations[row.title];
    if (
      tMap &&
      (!row.translations?.ta?.title || !row.translations?.si?.title)
    ) {
      await db
        .update(projects)
        .set({ sourceLanguage: "en", translations: tMap })
        .where(eq(projects.id, row.id));
    }
  }

  // Backfill demo field events translations
  const eventRows = await db.select().from(projectFieldEvents);
  for (const ev of eventRows) {
    if (
      ev.title.includes("Initial Pipeline Alignment Site Inspection") &&
      !ev.translations?.ta?.title
    ) {
      await db
        .update(projectFieldEvents)
        .set({
          translations: {
            en: {
              title: ev.title,
              notes: ev.notes,
              locationNote: ev.locationNote ?? "",
            },
            ta: {
              title: "ஆரம்பக் குழாய் பாதை களப் பரிசோதனை (மாதிரி)",
              notes:
                "தேசிய நீர் வழங்கல் தொழில்நுட்ப அதிகாரி மற்றும் காரைநகர் கிழக்குப் பிரதிநிதிகளுடன் 900 மீட்டர் வீதியோர அகழி இடவசதி சரிபார்க்கப்பட்டது.",
              locationNote:
                "காரைநகர் கிழக்கு சனசமூக நிலையம் அருகிலுள்ள பொன்னாலை இணைப்பு வீதி சந்தி",
            },
            si: {
              title: "මූලික ජල නල මාර්ග ක්ෂේත්‍ර පරීක්ෂාව (ආදර්ශ)",
              notes:
                "ජල සම්පාදන තාක්ෂණික නිලධාරියා සහ කරෙයිනගර් නැගෙනහිර නියෝජිතයින් සමඟ මීටර් 900ක මාර්ග අයිනේ ඉඩකඩ තහවුරු කරන ලදී.",
              locationNote:
                "කරෙයිනගර් නැගෙනහිර ප්‍රජා මධ්‍යස්ථානය අසල පොන්නාලෙයි ප්‍රවේශ හන්දිය",
            },
          },
        })
        .where(eq(projectFieldEvents.id, ev.id));
    } else if (
      ev.title.includes("Standpost Valve Preventive Inspection") &&
      !ev.translations?.ta?.title
    ) {
      await db
        .update(projectFieldEvents)
        .set({
          translations: {
            en: {
              title: ev.title,
              notes: ev.notes,
              locationNote: ev.locationNote ?? "",
            },
            ta: {
              title:
                "பொது குடிநீர் குழாய் வால்வு தடுப்பு பராமரிப்பு பரிசோதனை (மாதிரி)",
              notes:
                "திட்டம் செயற்படுத்தப்பட்ட பின்னர் காலாண்டு வால்வு அழுத்த சோதனை மற்றும் கான்கிரீட் தளம் பரிசோதனை திட்டமிடப்பட்டுள்ளது.",
              locationNote:
                "பொன்னாலை இணைப்பு வீதி மற்றும் கோவில் ஒழுங்கை, காரைநகர் கிழக்கு",
            },
            si: {
              title: "පොදු ජල කරාම කපාට නඩත්තු පරීක්ෂාව (ආදර්ශ)",
              notes:
                "ව්‍යාපෘතිය ආරම්භ කිරීමෙන් පසු කාර්තුමය කපාට පීඩන පරීක්ෂාව සහ කොන්ක්‍රීට් පාදම පරීක්ෂාව සැලසුම් කර ඇත.",
              locationNote:
                "පොන්නාලෙයි ප්‍රවේශ මාර්ගය සහ කෝවිල් පටුමග, කරෙයිනගර් නැගෙනහිර",
            },
          },
        })
        .where(eq(projectFieldEvents.id, ev.id));
    }
  }

  // Backfill demo doubts translations
  const doubtRows = await db.select().from(projectDoubts);
  for (const d of doubtRows) {
    if (
      d.question.includes("650m drain plan cover") &&
      !d.translations?.ta?.question
    ) {
      await db
        .update(projectDoubts)
        .set({
          translations: {
            en: {
              question: d.question,
              answer: d.answer ?? "",
            },
            ta: {
              question:
                "650 மீட்டர் வடிகால் திட்டத்தில் வளந்தலை சந்தியிலிருந்து காரைநகர் இந்துக் கல்லூரி நோக்கிச் செல்லும் மதகு கடப்பு உள்ளடக்கப்பட்டுள்ளதா?",
              answer:
                "ஆம் — வளந்தலை சந்தி மற்றும் பாடசாலை அணுகல் ஒழுங்கை ஆகிய இரு இடங்களிலும் வலுவூட்டப்பட்ட பெட்டி மதகுகள் சேர்க்கப்பட்டுள்ளன.",
            },
            si: {
              question:
                "මීටර් 650 කාණු සැලැස්මට වලන්තලේ හන්දියේ සිට කරෙයිනගර් හින්දු විද්‍යාලය දෙසට ඇති බෝක්කුව ඇතුළත් වේද?",
              answer:
                "ඔව් — වලන්තලේ හන්දියේ සහ පාසල් ප්‍රවේශ පටුමගේ ශක්තිමත් කළ බොක්ස් බෝක්කු දෙකක් විශේෂයෙන් ඇතුළත් කර ඇත.",
            },
          },
        })
        .where(eq(projectDoubts.id, d.id));
    }
  }

  // Backfill demo verification decision reason translations
  const verifRows = await db.select().from(verificationDecisions);
  for (const v of verifRows) {
    if (
      v.reason?.includes(
        "Confirmed during Karainagar East Vaddara Sabai meeting",
      ) &&
      !v.translations?.ta?.reason
    ) {
      await db
        .update(verificationDecisions)
        .set({
          translations: {
            en: { reason: v.reason },
            ta: {
              reason:
                "காரைநகர் கிழக்கு வட்டார சபை கூட்டத்தில் உறுதிப்படுத்தப்பட்டது; வறண்ட கால உவர்ப்பு நீர் பிரச்சினை சரிபார்க்கப்பட்டது.",
            },
            si: {
              reason:
                "කරෙයිනගර් නැගෙනහිර වට්ටාර සභා රැස්වීමේදී තහවුරු කරන ලදී; වියළි කාලයේ ලවණතා ගැටලුව සත්‍යාපනය විය.",
            },
          },
        })
        .where(eq(verificationDecisions.id, v.id));
    }
  }
}

// Allow running directly via `tsx src/db/seed.ts`
if (process.argv[1]?.endsWith("seed.ts")) {
  ensureDemoDataSeeded()
    .then(async () => {
      const [row] = await db.select({ totalUsers: count() }).from(users);
      console.log(`Seed verified. Total users: ${row.totalUsers}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
