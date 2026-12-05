import { eq } from "drizzle-orm";
import { db } from "./index.ts";
import {
  KARAINAGAR_TRACKER_RECORDS,
  type KarainagarTrackerRecord,
} from "./karainagar-tracker-seed-data.ts";
import {
  auditLogs,
  costEstimates,
  geographicUnits,
  priorityAssessments,
  projectSubmissions,
  projects,
  users,
} from "./schema.ts";

const KARAINAGAR_DIVISION_CODE = "LK-NP-JA-KR";
const DEFAULT_KARAINAGAR_VADDARA_CODE = "LK-NP-JA-KR-V04"; // Karainagar Centre (division-wide fallback)
const SOURCE_NAME = "NPP Development Plan Tracker (Karainagar)";

/**
 * Maps Karainagar GN divisions (J/040–J/048) to the 5 canonical Karainagar Vaddaras
 * seeded in src/db/seed.ts (V01 East, V02 North, V03 South, V04 Centre, V05 West).
 */
const GN_TO_VADDARA_CODE: Record<string, string> = {
  "J/040": "LK-NP-JA-KR-V05", // Karainagar West
  "J/041": "LK-NP-JA-KR-V05", // Karainagar North-West
  "J/042": "LK-NP-JA-KR-V01", // Karainagar East
  "J/043": "LK-NP-JA-KR-V01", // Karainagar South-East
  "J/044": "LK-NP-JA-KR-V03", // Karainagar South-West
  "J/045": "LK-NP-JA-KR-V03", // Karainagar South
  "J/046": "LK-NP-JA-KR-V02", // Karainagar North-East
  "J/047": "LK-NP-JA-KR-V02", // Karainagar North
  "J/048": "LK-NP-JA-KR-V04", // Karainagar Centre
};

function mapTrackerCategory(rec: KarainagarTrackerRecord): string {
  const tagsLower = rec.tags.map((t) => t.toLowerCase());
  const hasTag = (needle: string) => tagsLower.some((t) => t.includes(needle));

  switch (rec.sector) {
    case "Infrastructure & Transport":
      if (hasTag("electricity") || hasTag("street light"))
        return "ELECTRICITY_STREETLIGHTS";
      if (hasTag("toilet") || hasTag("sanitation")) return "HEALTH_SANITATION";
      if (
        (hasTag("drainage") || hasTag("canal") || hasTag("culvert")) &&
        !hasTag("road")
      ) {
        return "DRAINAGE_FLOOD";
      }
      return "ROADS_TRANSPORT";
    case "Education & Skills":
      return "EDUCATION_YOUTH";
    case "Agriculture":
    case "Veterinary":
      return "AGRICULTURE_IRRIGATION";
    case "Fisheries":
    case "Economic Development":
    case "Tourism & Heritage":
      return "LIVELIHOOD_ECONOMY";
    case "Healthcare & Sanitation":
      if (hasTag("drinking water") || hasTag("well")) return "DRINKING_WATER";
      return "HEALTH_SANITATION";
    case "Hospital Development":
      return "HEALTH_SANITATION";
    case "Social Welfare":
      return "COMMUNITY_INFRASTRUCTURE";
    case "Environment & Green Energy":
      return "ENVIRONMENT_WASTE";
    default:
      return "OTHER";
  }
}

function resolveKarainagarLocation(location: string): {
  vaddaraCode: string;
  gsDivision: string | null;
} {
  const gnMatches = [...location.matchAll(/J\/0?(4[0-8])\b/gi)];
  if (gnMatches.length > 0) {
    const normalizedGns = Array.from(
      new Set(gnMatches.map((m) => `J/0${m[1]}`)),
    );
    const primaryGn = normalizedGns[0];
    return {
      vaddaraCode:
        GN_TO_VADDARA_CODE[primaryGn] ?? DEFAULT_KARAINAGAR_VADDARA_CODE,
      gsDivision: `${normalizedGns.join(" & ")} Karainagar`,
    };
  }
  return {
    vaddaraCode: DEFAULT_KARAINAGAR_VADDARA_CODE,
    gsDivision: null,
  };
}

function parseAffectedHouseholds(beneficiaries: string): number | null {
  const match = beneficiaries.match(/(\d+)\s+Famil(?:y|ies)\b/i);
  if (!match) return null;
  const count = Number.parseInt(match[1], 10);
  return Number.isFinite(count) && count > 0 ? count : null;
}

function mapTrackerPriority(
  priority: KarainagarTrackerRecord["priority"],
): "HIGH" | "MEDIUM" | "LOW" {
  if (priority === "High") return "HIGH";
  if (priority === "Low") return "LOW";
  return "MEDIUM";
}

async function resolveSeedSubmitterId(): Promise<string | null> {
  const [jaffnaCoord] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, "+94770000104"))
    .limit(1);
  if (jaffnaCoord) return jaffnaCoord.id;

  const [fallbackUser] = await db.select({ id: users.id }).from(users).limit(1);
  return fallbackUser?.id ?? null;
}

/**
 * Idempotently seeds Karainagar Division (LK-NP-JA-KR), its GN Vaddaras (J/040–J/048 + Division-Wide),
 * and all 277 NPP Development Plan Tracker records (NPP-DP-001 through NPP-DP-277).
 */
export async function ensureKarainagarTrackerSeeded(): Promise<void> {
  const [jaffnaDist] = await db
    .select({ id: geographicUnits.id })
    .from(geographicUnits)
    .where(eq(geographicUnits.code, "LK-NP-JA"))
    .limit(1);

  if (!jaffnaDist) {
    return;
  }

  const submitterUserId = await resolveSeedSubmitterId();
  if (!submitterUserId) {
    return;
  }

  const existingProjects = await db
    .select({ technicalAttributes: projects.technicalAttributes })
    .from(projects);
  const existingCodes = new Set<string>();
  for (const row of existingProjects) {
    const attrs = row.technicalAttributes as Record<string, unknown> | null;
    if (attrs && typeof attrs.trackerCode === "string") {
      existingCodes.add(attrs.trackerCode);
    }
  }

  const pendingRecords = KARAINAGAR_TRACKER_RECORDS.filter(
    (r) => !existingCodes.has(r.code),
  );
  if (pendingRecords.length === 0) {
    return;
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(geographicUnits)
      .values({
        code: KARAINAGAR_DIVISION_CODE,
        level: "DIVISION",
        nameEn: "Karainagar Division",
        nameTa: "காரைநகர் பிரதேசம்",
        nameSi: "කරෙයිනගර් කොට්ඨාසය",
        parentId: jaffnaDist.id,
        lineagePath: `/LK/LK-NP/LK-NP-JA/${KARAINAGAR_DIVISION_CODE}/`,
        latitude: 9.74,
        longitude: 79.8833,
        isDemo: false,
      })
      .onConflictDoNothing();

    const [karainagarDiv] = await tx
      .select({ id: geographicUnits.id })
      .from(geographicUnits)
      .where(eq(geographicUnits.code, KARAINAGAR_DIVISION_CODE))
      .limit(1);

    if (!karainagarDiv) return;

    const karainagarUnits = await tx
      .select({ id: geographicUnits.id, code: geographicUnits.code })
      .from(geographicUnits)
      .where(eq(geographicUnits.parentId, karainagarDiv.id));
    const vaddaraIdByCode = new Map(karainagarUnits.map((u) => [u.code, u.id]));
    const defaultVaddaraId =
      vaddaraIdByCode.get(DEFAULT_KARAINAGAR_VADDARA_CODE) ??
      karainagarUnits[0]?.id;
    if (!defaultVaddaraId) return;

    for (const rec of pendingRecords) {
      const { vaddaraCode, gsDivision } = resolveKarainagarLocation(
        rec.location,
      );
      const vaddaraId = vaddaraIdByCode.get(vaddaraCode) ?? defaultVaddaraId;
      const fullTitle = `${rec.code} — ${rec.title}`;
      const category = mapTrackerCategory(rec);
      const affectedHouseholds = parseAffectedHouseholds(rec.beneficiaries);

      const enTranslation: Record<string, string> = {
        title: fullTitle,
        projectType: rec.projectType,
        locationDescription: rec.location,
        existingProblem: rec.problem,
        proposedSolution: rec.proposedAction,
        beneficiaries: rec.beneficiaries,
      };
      if (gsDivision) {
        enTranslation.gsDivision = gsDivision;
      }

      const [insertedProject] = await tx
        .insert(projects)
        .values({
          title: fullTitle,
          category,
          projectType: rec.projectType,
          vaddaraId,
          gsDivision,
          locationDescription: rec.location,
          landmark: null,
          existingProblem: rec.problem,
          proposedSolution: rec.proposedAction,
          beneficiaries: rec.beneficiaries,
          affectedHouseholds,
          technicalAttributes: {
            trackerCode: rec.code,
            sector: rec.sector,
            tags: rec.tags,
            ...(rec.fundingSource ? { fundingSource: rec.fundingSource } : {}),
            ...(rec.responsibleAuthority
              ? { responsibleAuthority: rec.responsibleAuthority }
              : {}),
            ...(rec.timeline ? { timeline: rec.timeline } : {}),
            trackerStatus: rec.status,
            ...(rec.notes ? { notes: rec.notes } : {}),
          },
          status: "SUBMITTED",
          sourceLanguage: "en",
          translations: { en: enTranslation },
          submittedByUserId: submitterUserId,
          isDemo: false,
        })
        .returning({ id: projects.id });

      await tx.insert(projectSubmissions).values({
        projectId: insertedProject.id,
        submitterUserId,
        originalPayload: {
          ...rec,
          source: SOURCE_NAME,
        },
      });

      await tx.insert(priorityAssessments).values({
        projectId: insertedProject.id,
        communityPriority: mapTrackerPriority(rec.priority),
        proposalReadiness:
          rec.estimatedBudgetLkr && rec.responsibleAuthority
            ? "PARTIAL"
            : "NEEDS_TECHNICAL_DATA",
        isAiRecommendation: false,
        assessedByUserId: submitterUserId,
        rationale:
          rec.notes ??
          `Imported from Karainagar NPP Development Plan Tracker (${rec.code} · ${rec.status}).`,
      });

      if (rec.estimatedBudgetLkr !== null && rec.estimatedBudgetLkr > 0) {
        const assumptionParts = [
          rec.fundingSource ? `Funding Source: ${rec.fundingSource}` : null,
          rec.responsibleAuthority
            ? `Responsible Authority: ${rec.responsibleAuthority}`
            : null,
        ].filter(Boolean);

        await tx.insert(costEstimates).values({
          projectId: insertedProject.id,
          estimateType: "OFFICIAL_GOVERNMENT",
          amountLkr: rec.estimatedBudgetLkr,
          assumptions:
            assumptionParts.length > 0
              ? assumptionParts.join(" | ")
              : "Estimated budget recorded in Karainagar NPP Development Plan Tracker.",
          unitCostSource: "NPP Development Plan Tracker — Karainagar (CSV)",
          createdByUserId: submitterUserId,
        });
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: submitterUserId,
      action: "KARAINAGAR_TRACKER_SEED_IMPORTED",
      targetType: "SYSTEM",
      targetId: karainagarDiv.id,
      newState: {
        source: SOURCE_NAME,
        importedCount: pendingRecords.length,
        divisionCode: KARAINAGAR_DIVISION_CODE,
      },
    });
  });
}
