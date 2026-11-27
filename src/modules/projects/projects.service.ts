import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  attachments,
  costEstimates,
  geographicUnits,
  priorityAssessments,
  projectChangeRequests,
  projectDoubts,
  projectFieldEvents,
  projects,
  projectSubmissions,
  users,
  verificationDecisions,
} from '../../db/schema.ts';
import {
  detectSemanticDuplicateProjects,
  type DuplicateCandidateRecord,
  type SemanticDuplicateMatch,
} from '../../lib/ai/gemini-provider.ts';
import {
  mergeLanguageTranslations,
  type MultilingualTranslations,
  pickLocalizedText,
  translateFieldsToAllLanguages,
  translateFlatMapToLanguage,
} from '../../lib/ai/translation.service.ts';
import {
  type ActiveRoleAssignment,
  canApproveProjectChange,
  canEditProject,
  canSubmitProposal,
  canVerifyProject,
  canViewProjectInScope,
} from '../../lib/permissions/policy.ts';
import type { LanguageCode } from '../../lib/validation/schemas.ts';
import { recordAuditLog } from '../audit/audit.service.ts';

const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB strict limit
const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export interface ResolvedHierarchyAddress {
  vaddaraNameEn: string | null;
  vaddaraNameTa: string | null;
  vaddaraNameSi: string | null;
  dsDivisionNameEn: string | null;
  dsDivisionNameTa: string | null;
  dsDivisionNameSi: string | null;
  districtNameEn: string | null;
  districtNameTa: string | null;
  districtNameSi: string | null;
  provinceNameEn: string | null;
  provinceNameTa: string | null;
  provinceNameSi: string | null;
}

export interface ProjectFilterCriteria {
  status?: string | null;
  category?: string | null;
  priority?: string | null;
  province?: string | null;
  district?: string | null;
  dsDivision?: string | null;
  gsDivision?: string | null;
  vaddaram?: string | null;
  search?: string | null;
  hasOpenDamage?: boolean | null;
  hasPendingChange?: boolean | null;
}

export function resolveHierarchyFromLineage(
  lineagePath: string | null | undefined,
  unitByCode: Map<string, typeof geographicUnits.$inferSelect>
): ResolvedHierarchyAddress {
  const result: ResolvedHierarchyAddress = {
    vaddaraNameEn: null,
    vaddaraNameTa: null,
    vaddaraNameSi: null,
    dsDivisionNameEn: null,
    dsDivisionNameTa: null,
    dsDivisionNameSi: null,
    districtNameEn: null,
    districtNameTa: null,
    districtNameSi: null,
    provinceNameEn: null,
    provinceNameTa: null,
    provinceNameSi: null,
  };
  if (!lineagePath) return result;
  const codes = lineagePath.split('/').filter(Boolean);
  for (const code of codes) {
    const unit = unitByCode.get(code);
    if (!unit) continue;
    if (unit.level === 'VADDARA') {
      result.vaddaraNameEn = unit.nameEn;
      result.vaddaraNameTa = unit.nameTa;
      result.vaddaraNameSi = unit.nameSi;
    } else if (unit.level === 'DIVISION') {
      result.dsDivisionNameEn = unit.nameEn;
      result.dsDivisionNameTa = unit.nameTa;
      result.dsDivisionNameSi = unit.nameSi;
    } else if (unit.level === 'DISTRICT') {
      result.districtNameEn = unit.nameEn;
      result.districtNameTa = unit.nameTa;
      result.districtNameSi = unit.nameSi;
    } else if (unit.level === 'PROVINCE') {
      result.provinceNameEn = unit.nameEn;
      result.provinceNameTa = unit.nameTa;
      result.provinceNameSi = unit.nameSi;
    }
  }
  return result;
}

export async function listScopedProjects(
  actorAssignments: ActiveRoleAssignment[],
  filters?: ProjectFilterCriteria,
  targetLang?: LanguageCode
) {
  try {
    const [
      rows,
      allUnits,
      allUsers,
      priorityRows,
      costRows,
      decisionRows,
      changeRows,
      doubtRows,
      fieldEventRows,
      attachmentRows,
    ] = await Promise.all([
      db
        .select({
          id: projects.id,
          title: projects.title,
          category: projects.category,
          projectType: projects.projectType,
          vaddaraId: projects.vaddaraId,
          gsDivision: projects.gsDivision,
          locationDescription: projects.locationDescription,
          landmark: projects.landmark,
          existingProblem: projects.existingProblem,
          proposedSolution: projects.proposedSolution,
          beneficiaries: projects.beneficiaries,
          affectedHouseholds: projects.affectedHouseholds,
          technicalAttributes: projects.technicalAttributes,
          status: projects.status,
          completedAt: projects.completedAt,
          sourceLanguage: projects.sourceLanguage,
          translations: projects.translations,
          submittedByUserId: projects.submittedByUserId,
          isDemo: projects.isDemo,
          createdAt: projects.createdAt,
          updatedAt: projects.updatedAt,
          vaddaraNameEn: geographicUnits.nameEn,
          vaddaraNameTa: geographicUnits.nameTa,
          vaddaraNameSi: geographicUnits.nameSi,
          vaddaraLineagePath: geographicUnits.lineagePath,
          submitterName: users.fullName,
        })
        .from(projects)
        .innerJoin(geographicUnits, eq(projects.vaddaraId, geographicUnits.id))
        .innerJoin(users, eq(projects.submittedByUserId, users.id))
        .orderBy(desc(projects.createdAt)),
      db.select().from(geographicUnits),
      db.select({ id: users.id, fullName: users.fullName }).from(users),
      db.select().from(priorityAssessments).orderBy(desc(priorityAssessments.createdAt)),
      db.select().from(costEstimates).orderBy(desc(costEstimates.createdAt)),
      db
        .select({
          id: verificationDecisions.id,
          projectId: verificationDecisions.projectId,
          decision: verificationDecisions.decision,
          reason: verificationDecisions.reason,
          translations: verificationDecisions.translations,
          isAlternatePresident: verificationDecisions.isAlternatePresident,
          decidedAt: verificationDecisions.decidedAt,
          decidedByName: users.fullName,
        })
        .from(verificationDecisions)
        .innerJoin(users, eq(verificationDecisions.decidedByUserId, users.id))
        .orderBy(desc(verificationDecisions.decidedAt)),
      db.select().from(projectChangeRequests).orderBy(desc(projectChangeRequests.createdAt)),
      db.select().from(projectDoubts).orderBy(desc(projectDoubts.createdAt)),
      db.select().from(projectFieldEvents).orderBy(desc(projectFieldEvents.eventDate)),
      db.select().from(attachments).orderBy(desc(attachments.createdAt)),
    ]);

    const unitByCode = new Map(allUnits.map((u) => [u.code, u]));
    const userNameById = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const scoped = rows.filter((row) =>
      canViewProjectInScope(actorAssignments, row.vaddaraLineagePath)
    );
    const scopedIdSet = new Set(scoped.map((r) => r.id));

    // Lazy on-demand batched translation + PostgreSQL caching when targetLang is requested
    const projectTransMap = new Map<string, MultilingualTranslations>(
      scoped.map((p) => [p.id, (p.translations as MultilingualTranslations) ?? {}])
    );
    const doubtTransMap = new Map<string, MultilingualTranslations>(
      doubtRows
        .filter((d) => scopedIdSet.has(d.projectId))
        .map((d) => [d.id, (d.translations as MultilingualTranslations) ?? {}])
    );
    const eventTransMap = new Map<string, MultilingualTranslations>(
      fieldEventRows
        .filter((e) => scopedIdSet.has(e.projectId))
        .map((e) => [e.id, (e.translations as MultilingualTranslations) ?? {}])
    );
    const changeTransMap = new Map<string, MultilingualTranslations>(
      changeRows
        .filter((c) => scopedIdSet.has(c.projectId))
        .map((c) => [c.id, (c.translations as MultilingualTranslations) ?? {}])
    );
    const verifTransMap = new Map<string, MultilingualTranslations>(
      decisionRows
        .filter((v) => scopedIdSet.has(v.projectId))
        .map((v) => [v.id, (v.translations as MultilingualTranslations) ?? {}])
    );
    const attTransMap = new Map<string, MultilingualTranslations>(
      attachmentRows
        .filter((a) => a.projectId && scopedIdSet.has(a.projectId))
        .map((a) => [a.id, (a.translations as MultilingualTranslations) ?? {}])
    );

    if (targetLang) {
      const missingEntries: Record<string, string> = {};
      const enqueueIfMissing = (
        prefix: string,
        id: string,
        field: string,
        original: string | null | undefined,
        existingMap: MultilingualTranslations | undefined
      ) => {
        if (!original || !original.trim()) return;
        const already = existingMap?.[targetLang]?.[field];
        if (!already || !already.trim()) {
          missingEntries[`${prefix}:${id}:${field}`] = original.trim();
        }
      };

      for (const p of scoped) {
        const tm = projectTransMap.get(p.id);
        const gs =
          p.gsDivision ??
          (typeof p.technicalAttributes?.gsDivision === 'string'
            ? p.technicalAttributes.gsDivision
            : null);
        enqueueIfMissing('p', p.id, 'title', p.title, tm);
        enqueueIfMissing('p', p.id, 'projectType', p.projectType, tm);
        enqueueIfMissing('p', p.id, 'gsDivision', gs, tm);
        enqueueIfMissing('p', p.id, 'locationDescription', p.locationDescription, tm);
        enqueueIfMissing('p', p.id, 'landmark', p.landmark, tm);
        enqueueIfMissing('p', p.id, 'existingProblem', p.existingProblem, tm);
        enqueueIfMissing('p', p.id, 'proposedSolution', p.proposedSolution, tm);
        enqueueIfMissing('p', p.id, 'beneficiaries', p.beneficiaries, tm);
      }

      for (const d of doubtRows) {
        if (!scopedIdSet.has(d.projectId)) continue;
        const tm = doubtTransMap.get(d.id);
        enqueueIfMissing('d', d.id, 'question', d.question, tm);
        enqueueIfMissing('d', d.id, 'answer', d.answer, tm);
      }

      for (const e of fieldEventRows) {
        if (!scopedIdSet.has(e.projectId)) continue;
        const tm = eventTransMap.get(e.id);
        enqueueIfMissing('e', e.id, 'title', e.title, tm);
        enqueueIfMissing('e', e.id, 'notes', e.notes, tm);
        enqueueIfMissing('e', e.id, 'locationNote', e.locationNote, tm);
      }

      for (const c of changeRows) {
        if (!scopedIdSet.has(c.projectId)) continue;
        const tm = changeTransMap.get(c.id);
        enqueueIfMissing('c', c.id, 'reason', c.reason, tm);
        enqueueIfMissing('c', c.id, 'reviewNotes', c.reviewNotes, tm);
      }

      for (const v of decisionRows) {
        if (!scopedIdSet.has(v.projectId)) continue;
        const tm = verifTransMap.get(v.id);
        enqueueIfMissing('v', v.id, 'reason', v.reason, tm);
      }

      for (const a of attachmentRows) {
        if (!a.projectId || !scopedIdSet.has(a.projectId)) continue;
        const tm = attTransMap.get(a.id);
        enqueueIfMissing('a', a.id, 'caption', a.caption, tm);
      }

      if (Object.keys(missingEntries).length > 0) {
        const translated = await translateFlatMapToLanguage(missingEntries, targetLang);
        const dirtyProjects = new Map<string, Record<string, string>>();
        const dirtyDoubts = new Map<string, Record<string, string>>();
        const dirtyEvents = new Map<string, Record<string, string>>();
        const dirtyChanges = new Map<string, Record<string, string>>();
        const dirtyVerifs = new Map<string, Record<string, string>>();
        const dirtyAtts = new Map<string, Record<string, string>>();

        const pushDirty = (
          bucket: Map<string, Record<string, string>>,
          id: string,
          field: string,
          val: string
        ) => {
          const cur = bucket.get(id) ?? {};
          cur[field] = val;
          bucket.set(id, cur);
        };

        for (const [compoundKey, translatedVal] of Object.entries(translated)) {
          const [prefix, id, ...fieldParts] = compoundKey.split(':');
          const field = fieldParts.join(':');
          if (!id || !field || !translatedVal) continue;
          if (prefix === 'p') pushDirty(dirtyProjects, id, field, translatedVal);
          else if (prefix === 'd') pushDirty(dirtyDoubts, id, field, translatedVal);
          else if (prefix === 'e') pushDirty(dirtyEvents, id, field, translatedVal);
          else if (prefix === 'c') pushDirty(dirtyChanges, id, field, translatedVal);
          else if (prefix === 'v') pushDirty(dirtyVerifs, id, field, translatedVal);
          else if (prefix === 'a') pushDirty(dirtyAtts, id, field, translatedVal);
        }

        const persistOps: Array<Promise<unknown>> = [];
        for (const [id, fields] of dirtyProjects) {
          const merged = mergeLanguageTranslations(projectTransMap.get(id), targetLang, fields);
          projectTransMap.set(id, merged);
          persistOps.push(db.update(projects).set({ translations: merged }).where(eq(projects.id, id)));
        }
        for (const [id, fields] of dirtyDoubts) {
          const merged = mergeLanguageTranslations(doubtTransMap.get(id), targetLang, fields);
          doubtTransMap.set(id, merged);
          persistOps.push(
            db.update(projectDoubts).set({ translations: merged }).where(eq(projectDoubts.id, id))
          );
        }
        for (const [id, fields] of dirtyEvents) {
          const merged = mergeLanguageTranslations(eventTransMap.get(id), targetLang, fields);
          eventTransMap.set(id, merged);
          persistOps.push(
            db.update(projectFieldEvents).set({ translations: merged }).where(eq(projectFieldEvents.id, id))
          );
        }
        for (const [id, fields] of dirtyChanges) {
          const merged = mergeLanguageTranslations(changeTransMap.get(id), targetLang, fields);
          changeTransMap.set(id, merged);
          persistOps.push(
            db
              .update(projectChangeRequests)
              .set({ translations: merged })
              .where(eq(projectChangeRequests.id, id))
          );
        }
        for (const [id, fields] of dirtyVerifs) {
          const merged = mergeLanguageTranslations(verifTransMap.get(id), targetLang, fields);
          verifTransMap.set(id, merged);
          persistOps.push(
            db
              .update(verificationDecisions)
              .set({ translations: merged })
              .where(eq(verificationDecisions.id, id))
          );
        }
        for (const [id, fields] of dirtyAtts) {
          const merged = mergeLanguageTranslations(attTransMap.get(id), targetLang, fields);
          attTransMap.set(id, merged);
          persistOps.push(
            db.update(attachments).set({ translations: merged }).where(eq(attachments.id, id))
          );
        }

        if (persistOps.length > 0) {
          await Promise.allSettled(persistOps);
        }
      }
    }

    const enriched = scoped.map((p) => {
      const hierarchy = resolveHierarchyFromLineage(p.vaddaraLineagePath, unitByCode);
      const rawGsDivision =
        p.gsDivision ??
        (typeof p.technicalAttributes?.gsDivision === 'string'
          ? p.technicalAttributes.gsDivision
          : null);
      const pTrans = projectTransMap.get(p.id) ?? {};
      const loc = (orig: string | null | undefined, key: string) =>
        targetLang ? pickLocalizedText(orig, pTrans, key, targetLang) : orig ?? null;

      const projectAttachments = attachmentRows
        .filter((a) => a.projectId === p.id)
        .map((a) => {
          const aTrans = attTransMap.get(a.id) ?? {};
          return {
            id: a.id,
            projectId: a.projectId,
            fieldEventId: a.fieldEventId,
            fileName: a.fileName,
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
            caption: targetLang
              ? pickLocalizedText(a.caption, aTrans, 'caption', targetLang)
              : a.caption,
            uploadedByName: userNameById.get(a.uploadedByUserId) || 'Authorized User',
            createdAt: a.createdAt,
          };
        });

      return {
        ...p,
        originalTitle: p.title,
        sourceLanguage: (p.sourceLanguage || 'en') as LanguageCode,
        translations: pTrans,
        title: loc(p.title, 'title') || p.title,
        projectType: loc(p.projectType, 'projectType'),
        gsDivision: loc(rawGsDivision, 'gsDivision'),
        locationDescription: loc(p.locationDescription, 'locationDescription') || p.locationDescription,
        landmark: loc(p.landmark, 'landmark'),
        existingProblem: loc(p.existingProblem, 'existingProblem') || p.existingProblem,
        proposedSolution: loc(p.proposedSolution, 'proposedSolution') || p.proposedSolution,
        beneficiaries: loc(p.beneficiaries, 'beneficiaries'),
        dsDivisionNameEn: hierarchy.dsDivisionNameEn,
        dsDivisionNameTa: hierarchy.dsDivisionNameTa,
        dsDivisionNameSi: hierarchy.dsDivisionNameSi,
        districtNameEn: hierarchy.districtNameEn,
        districtNameTa: hierarchy.districtNameTa,
        districtNameSi: hierarchy.districtNameSi,
        provinceNameEn: hierarchy.provinceNameEn,
        provinceNameTa: hierarchy.provinceNameTa,
        provinceNameSi: hierarchy.provinceNameSi,
        latestPriority: priorityRows.find((pr) => pr.projectId === p.id) ?? null,
        latestCostEstimate: costRows.find((ce) => ce.projectId === p.id) ?? null,
        verificationHistory: decisionRows
          .filter((d) => d.projectId === p.id)
          .map((d) => {
            const vTrans = verifTransMap.get(d.id) ?? {};
            return {
              ...d,
              reason: targetLang
                ? pickLocalizedText(d.reason, vTrans, 'reason', targetLang)
                : d.reason,
            };
          }),
        changeRequests: changeRows
          .filter((c) => c.projectId === p.id)
          .map((c) => {
            const cTrans = changeTransMap.get(c.id) ?? {};
            return {
              id: c.id,
              projectId: c.projectId,
              requestedByUserId: c.requestedByUserId,
              requestedByName: userNameById.get(c.requestedByUserId) || 'Authorized User',
              proposedChanges: c.proposedChanges,
              previousSnapshot: c.previousSnapshot,
              reason:
                (targetLang
                  ? pickLocalizedText(c.reason, cTrans, 'reason', targetLang)
                  : c.reason) || c.reason,
              status: c.status,
              reviewedByName: c.reviewedByUserId
                ? userNameById.get(c.reviewedByUserId) || 'Reviewer'
                : null,
              reviewNotes: targetLang
                ? pickLocalizedText(c.reviewNotes, cTrans, 'reviewNotes', targetLang)
                : c.reviewNotes,
              reviewedAt: c.reviewedAt,
              createdAt: c.createdAt,
            };
          }),
        doubts: doubtRows
          .filter((d) => d.projectId === p.id)
          .map((d) => {
            const dTrans = doubtTransMap.get(d.id) ?? {};
            return {
              id: d.id,
              projectId: d.projectId,
              askedByUserId: d.askedByUserId,
              askedByName: userNameById.get(d.askedByUserId) || 'Authorized User',
              question:
                (targetLang
                  ? pickLocalizedText(d.question, dTrans, 'question', targetLang)
                  : d.question) || d.question,
              answer: targetLang
                ? pickLocalizedText(d.answer, dTrans, 'answer', targetLang)
                : d.answer,
              answeredByName: d.answeredByUserId
                ? userNameById.get(d.answeredByUserId) || 'Official'
                : null,
              status: d.status,
              createdAt: d.createdAt,
              answeredAt: d.answeredAt,
            };
          }),
        fieldEvents: fieldEventRows
          .filter((e) => e.projectId === p.id)
          .map((e) => {
            const eTrans = eventTransMap.get(e.id) ?? {};
            return {
              id: e.id,
              projectId: e.projectId,
              eventType: e.eventType,
              title:
                (targetLang
                  ? pickLocalizedText(e.title, eTrans, 'title', targetLang)
                  : e.title) || e.title,
              notes:
                (targetLang
                  ? pickLocalizedText(e.notes, eTrans, 'notes', targetLang)
                  : e.notes) || e.notes,
              severity: e.severity,
              status: e.status,
              eventDate: e.eventDate,
              locationNote: targetLang
                ? pickLocalizedText(e.locationNote, eTrans, 'locationNote', targetLang)
                : e.locationNote,
              recordedByName: userNameById.get(e.recordedByUserId) || 'Authorized User',
              createdAt: e.createdAt,
              photos: projectAttachments.filter((a) => a.fieldEventId === e.id),
            };
          }),
        attachments: projectAttachments,
      };
    });

    return applyProjectFilters(enriched, filters);
  } catch (error) {
    console.error('Failed to list scoped projects:', error);
    throw new Error('Could not load projects.', { cause: error });
  }
}

export interface FilterableProject {
  title: string;
  originalTitle?: string;
  translations?: MultilingualTranslations;
  status: string;
  category: string;
  locationDescription: string | null;
  landmark: string | null;
  gsDivision: string | null;
  existingProblem: string | null;
  proposedSolution: string | null;
  vaddaraNameEn: string | null;
  vaddaraNameTa: string | null;
  vaddaraNameSi: string | null;
  dsDivisionNameEn: string | null;
  dsDivisionNameTa: string | null;
  dsDivisionNameSi: string | null;
  districtNameEn: string | null;
  districtNameTa: string | null;
  districtNameSi: string | null;
  provinceNameEn: string | null;
  provinceNameTa: string | null;
  provinceNameSi: string | null;
  latestPriority: { communityPriority: string | null } | null;
  fieldEvents: Array<{ eventType: string; status: string }>;
  changeRequests: Array<{ status: string }>;
}

export type EnrichedProject = Awaited<ReturnType<typeof listScopedProjects>>[number];

export function applyProjectFilters<T extends FilterableProject>(
  items: T[],
  filters?: ProjectFilterCriteria
): T[] {
  if (!filters) return items;
  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

  return items.filter((p) => {
    if (filters.status && filters.status !== 'ALL' && p.status !== filters.status) {
      return false;
    }
    if (filters.category && filters.category !== 'ALL' && p.category !== filters.category) {
      return false;
    }
    if (
      filters.priority &&
      filters.priority !== 'ALL' &&
      (p.latestPriority?.communityPriority ?? '') !== filters.priority
    ) {
      return false;
    }
    if (filters.province && filters.province !== 'ALL') {
      const target = norm(filters.province);
      if (
        !norm(p.provinceNameEn).includes(target) &&
        !norm(p.provinceNameTa).includes(target) &&
        !norm(p.provinceNameSi).includes(target)
      ) {
        return false;
      }
    }
    if (filters.district && filters.district !== 'ALL') {
      const target = norm(filters.district);
      if (
        !norm(p.districtNameEn).includes(target) &&
        !norm(p.districtNameTa).includes(target) &&
        !norm(p.districtNameSi).includes(target)
      ) {
        return false;
      }
    }
    if (filters.dsDivision && filters.dsDivision !== 'ALL') {
      const target = norm(filters.dsDivision);
      if (
        !norm(p.dsDivisionNameEn).includes(target) &&
        !norm(p.dsDivisionNameTa).includes(target) &&
        !norm(p.dsDivisionNameSi).includes(target)
      ) {
        return false;
      }
    }
    if (filters.gsDivision && filters.gsDivision !== 'ALL') {
      const target = norm(filters.gsDivision);
      const gsCandidates = [
        p.gsDivision,
        p.translations?.en?.gsDivision,
        p.translations?.ta?.gsDivision,
        p.translations?.si?.gsDivision,
      ];
      if (!gsCandidates.some((g) => norm(g).includes(target))) {
        return false;
      }
    }
    if (filters.vaddaram && filters.vaddaram !== 'ALL') {
      const target = norm(filters.vaddaram);
      if (
        !norm(p.vaddaraNameEn).includes(target) &&
        !norm(p.vaddaraNameTa).includes(target) &&
        !norm(p.vaddaraNameSi).includes(target)
      ) {
        return false;
      }
    }
    if (filters.hasOpenDamage) {
      const hasDamage = p.fieldEvents.some(
        (e) => e.eventType === 'DAMAGE_REPORT' && e.status !== 'RESOLVED'
      );
      if (!hasDamage) return false;
    }
    if (filters.hasPendingChange) {
      const hasPending = p.changeRequests.some((c) => c.status === 'PENDING');
      if (!hasPending) return false;
    }
    if (filters.search && filters.search.trim()) {
      const q = norm(filters.search);
      const allTranslatedStrings = p.translations
        ? Object.values(p.translations).flatMap((langObj) =>
            langObj ? Object.values(langObj) : []
          )
        : [];
      const haystack = [
        p.title,
        p.originalTitle,
        p.locationDescription,
        p.landmark,
        p.gsDivision,
        p.vaddaraNameEn,
        p.vaddaraNameTa,
        p.vaddaraNameSi,
        p.dsDivisionNameEn,
        p.dsDivisionNameTa,
        p.dsDivisionNameSi,
        p.districtNameEn,
        p.districtNameTa,
        p.districtNameSi,
        p.provinceNameEn,
        p.provinceNameTa,
        p.provinceNameSi,
        p.existingProblem,
        p.proposedSolution,
        ...allTranslatedStrings,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Direct multilingual project creation (accepts Tamil, Sinhala, or English)
 * and automatically translates all fields into all 3 languages (en, ta, si).
 */
export interface PotentialDuplicateDTO {
  id: string;
  title: string;
  status: string;
  category: string;
  locationDescription: string;
  gsDivision: string | null;
  landmark: string | null;
  vaddaraName: string;
  similarityScore: number;
  matchType: 'NAME_AND_ADDRESS' | 'SIMILAR_ADDRESS' | 'SIMILAR_NAME' | 'SAME_ISSUE_LOCATION';
  reason: string;
  createdAt: string;
}

function normalizeForFuzzy(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s/]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeGsCode(gs: string | null | undefined): string {
  if (!gs) return '';
  const m = gs.match(/([A-Za-z]{1,2})\s*[-/]?\s*(\d{1,3}[A-Za-z]?)/);
  if (m) return `${m[1].toUpperCase()}/${m[2].toUpperCase()}`;
  return normalizeForFuzzy(gs);
}

function diceBigramSimilarity(a: string, b: string): number {
  const s1 = a.replace(/\s+/g, '');
  const s2 = b.replace(/\s+/g, '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const map = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = map.get(bg) ?? 0;
    if (count > 0) {
      map.set(bg, count - 1);
      matches++;
    }
  }
  return (2 * matches) / (s1.length - 1 + (s2.length - 1));
}

function tokenOverlapSimilarity(a: string, b: string): number {
  const stopWords = new Set([
    'the', 'of', 'in', 'at', 'on', 'for', 'and', 'to', 'road', 'rd', 'lane', 'ln', 'street', 'st',
    'project', 'work', 'demo', 'வீதி', 'தெரு', 'ஒழுங்கை', 'திட்டம்', 'மாதிரி', 'පාර', 'මාර්ගය', 'ව්‍යාපෘතිය',
  ]);
  const toSet = (s: string) =>
    new Set(s.split(' ').filter((w) => w.length >= 2 && !stopWords.has(w)));
  const setA = toSet(a);
  const setB = toSet(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  return inter / Math.min(setA.size, setB.size);
}

function maxStringSimilarity(candidate: string, variants: string[]): number {
  const normCand = normalizeForFuzzy(candidate);
  if (!normCand) return 0;
  let best = 0;
  for (const v of variants) {
    const normV = normalizeForFuzzy(v);
    if (!normV) continue;
    if (normCand === normV) return 1;
    if (normCand.length >= 5 && normV.length >= 5 && (normCand.includes(normV) || normV.includes(normCand))) {
      best = Math.max(best, 0.88);
    }
    const dice = diceBigramSimilarity(normCand, normV);
    const tok = tokenOverlapSimilarity(normCand, normV);
    best = Math.max(best, dice * 0.65 + tok * 0.35, tok * 0.9);
  }
  return best;
}

function localizedFuzzyReason(
  matchType: PotentialDuplicateDTO['matchType'],
  lang: LanguageCode
): string {
  const map: Record<PotentialDuplicateDTO['matchType'], Record<LanguageCode, string>> = {
    NAME_AND_ADDRESS: {
      en: 'Very similar project name and location already exist in your scope.',
      ta: 'இதே போன்ற திட்டப் பெயரும் இடமும் ஏற்கனவே உங்கள் பிரிவில் பதிவு செய்யப்பட்டுள்ளன.',
      si: 'මෙයට බෙහෙවින් සමාන ව්‍යාපෘති නමක් සහ ලිපිනයක් දැනටමත් ඔබේ ප්‍රදේශයේ ලියාපදිංචි වී ඇත.',
    },
    SIMILAR_ADDRESS: {
      en: 'An existing project is already recorded at a very similar street/address or GS division.',
      ta: 'இதே போன்ற வீதி/முகவரி அல்லது கிராம அலுவலர் பிரிவில் ஏற்கனவே ஒரு திட்டம் பதிவு செய்யப்பட்டுள்ளது.',
      si: 'මෙයට සමාන මාර්ගයක/ලිපිනයක හෝ ග්‍රාම නිලධාරී වසමක දැනටමත් ව්‍යාපෘතියක් සටහන් වී ඇත.',
    },
    SIMILAR_NAME: {
      en: 'An existing project has a very similar title in this area.',
      ta: 'இப்பகுதியில் இதே போன்ற தலைப்புடன் ஏற்கனவே ஒரு திட்டம் உள்ளது.',
      si: 'මෙම ප්‍රදේශයේ මෙයට බෙහෙවින් සමාන නමක් ඇති ව්‍යාපෘතියක් දැනටමත් පවතී.',
    },
    SAME_ISSUE_LOCATION: {
      en: 'Same category and administrative division/address overlap with an existing project.',
      ta: 'இதே வகை மற்றும் முகவரி/பிரிவில் ஏற்கனவே ஒரு திட்டம் உள்ளதால் நகலாக இருக்கலாம்.',
      si: 'එම කාණ්ඩය සහ ලිපිනය/වසම යටතේ දැනටමත් සමාන ව්‍යාපෘතියක් පවතී.',
    },
  };
  return map[matchType][lang];
}

/**
 * Checks whether a candidate new project has a similar name, street/address, landmark,
 * or GS division to any existing project in the actor's authorized scope — combining
 * deterministic multilingual fuzzy matching with Gemini cross-language semantic matching.
 */
export async function findPotentialDuplicateProjects(params: {
  actorAssignments: ActiveRoleAssignment[];
  language: LanguageCode;
  vaddaraId?: string | null;
  title: string;
  category: string;
  locationDescription: string;
  gsDivision?: string | null;
  landmark?: string | null;
  existingProblem?: string | null;
}): Promise<PotentialDuplicateDTO[]> {
  const [projectRows, unitRows] = await Promise.all([
    db.select().from(projects).orderBy(desc(projects.createdAt)),
    db.select().from(geographicUnits),
  ]);

  const unitById = new Map(unitRows.map((u) => [u.id, u]));
  const scopedRows = projectRows.filter((p) => {
    const unit = unitById.get(p.vaddaraId);
    if (!unit) return false;
    return canViewProjectInScope(params.actorAssignments, unit.lineagePath);
  });

  if (scopedRows.length === 0) return [];

  const collectFieldVariants = (
    raw: string | null | undefined,
    translations: MultilingualTranslations | null | undefined,
    key: string
  ): string[] => {
    const set = new Set<string>();
    if (raw && raw.trim()) set.add(raw.trim());
    for (const l of ['en', 'ta', 'si'] as const) {
      const val = translations?.[l]?.[key];
      if (typeof val === 'string' && val.trim()) set.add(val.trim());
    }
    return Array.from(set);
  };

  const candGs = normalizeGsCode(params.gsDivision);
  const candidateRecords: DuplicateCandidateRecord[] = [];
  const fuzzyById = new Map<string, SemanticDuplicateMatch>();
  const rowById = new Map(scopedRows.map((r) => [r.id, r]));

  for (const row of scopedRows) {
    const trans = (row.translations as MultilingualTranslations | null) ?? null;
    const unit = unitById.get(row.vaddaraId);
    const titles = collectFieldVariants(row.title, trans, 'title');
    const locations = collectFieldVariants(row.locationDescription, trans, 'locationDescription');
    const landmarks = collectFieldVariants(row.landmark, trans, 'landmark');

    candidateRecords.push({
      id: row.id,
      category: row.category,
      status: row.status,
      gsDivision: row.gsDivision ?? null,
      vaddaram: unit?.nameEn ?? null,
      titles,
      locations,
      landmarks,
    });

    const titleSim = maxStringSimilarity(params.title, titles);
    const locSim = maxStringSimilarity(params.locationDescription, locations);
    const landmarkSim = params.landmark ? maxStringSimilarity(params.landmark, [...landmarks, ...locations]) : 0;
    const rowGs = normalizeGsCode(row.gsDivision);
    const sameGs = Boolean(candGs && rowGs && candGs === rowGs);
    const sameCategory = row.category === params.category;
    const sameVaddara = Boolean(params.vaddaraId && row.vaddaraId === params.vaddaraId);

    const addressSim = Math.max(locSim, landmarkSim * 0.9);
    let score = 0;
    let matchType: PotentialDuplicateDTO['matchType'] | null = null;

    if (titleSim >= 0.55 && (addressSim >= 0.5 || sameGs)) {
      score = Math.round(Math.min(99, (titleSim * 0.55 + Math.max(addressSim, sameGs ? 0.75 : 0) * 0.45) * 100));
      matchType = 'NAME_AND_ADDRESS';
    } else if (addressSim >= 0.62) {
      score = Math.round(Math.min(95, (addressSim * 0.8 + (sameCategory ? 0.15 : 0) + (sameGs ? 0.08 : 0)) * 100));
      matchType = 'SIMILAR_ADDRESS';
    } else if (titleSim >= 0.65) {
      score = Math.round(Math.min(94, (titleSim * 0.85 + (sameCategory ? 0.1 : 0) + (sameVaddara ? 0.05 : 0)) * 100));
      matchType = 'SIMILAR_NAME';
    } else if (sameGs && sameCategory && (titleSim >= 0.35 || addressSim >= 0.35)) {
      score = Math.round(Math.min(85, 58 + (titleSim + addressSim) * 35));
      matchType = 'SAME_ISSUE_LOCATION';
    }

    if (matchType && score >= 55) {
      fuzzyById.set(row.id, {
        projectId: row.id,
        similarityScore: score,
        matchType,
        reason: localizedFuzzyReason(matchType, params.language),
      });
    }
  }

  // Run cross-language & semantic Gemini check against existing projects in scope
  const targetUnit = params.vaddaraId ? unitById.get(params.vaddaraId) : null;
  const semanticMatches = await detectSemanticDuplicateProjects({
    candidate: {
      title: params.title,
      category: params.category,
      locationDescription: params.locationDescription,
      gsDivision: params.gsDivision ?? null,
      landmark: params.landmark ?? null,
      existingProblem: params.existingProblem ?? null,
      vaddaram: targetUnit?.nameEn ?? null,
    },
    existingProjects: candidateRecords,
    language: params.language,
  });

  // Merge deterministic fuzzy + semantic Gemini matches (prefer Gemini's richer reason when both fire)
  const merged = new Map<string, SemanticDuplicateMatch>(fuzzyById);
  for (const sm of semanticMatches) {
    const existing = merged.get(sm.projectId);
    if (!existing || sm.similarityScore >= existing.similarityScore - 10) {
      merged.set(sm.projectId, {
        projectId: sm.projectId,
        similarityScore: Math.max(sm.similarityScore, existing?.similarityScore ?? 0),
        matchType: sm.matchType,
        reason: sm.reason,
      });
    }
  }

  const pickUnitName = (unit: (typeof unitRows)[number] | undefined): string => {
    if (!unit) return '';
    if (params.language === 'ta') return unit.nameTa || unit.nameEn;
    if (params.language === 'si') return unit.nameSi || unit.nameEn;
    return unit.nameEn;
  };

  return Array.from(merged.values())
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, 5)
    .map((m) => {
      const row = rowById.get(m.projectId)!;
      const trans = (row.translations as MultilingualTranslations | null) ?? null;
      const unit = unitById.get(row.vaddaraId);
      return {
        id: row.id,
        title: pickLocalizedText(row.title, trans, 'title', params.language) || row.title,
        status: row.status,
        category: row.category,
        locationDescription:
          pickLocalizedText(row.locationDescription, trans, 'locationDescription', params.language) ||
          row.locationDescription,
        gsDivision: pickLocalizedText(row.gsDivision, trans, 'gsDivision', params.language) ?? row.gsDivision ?? null,
        landmark: pickLocalizedText(row.landmark, trans, 'landmark', params.language) ?? row.landmark ?? null,
        vaddaraName: pickUnitName(unit),
        similarityScore: m.similarityScore,
        matchType: m.matchType,
        reason: m.reason,
        createdAt: row.createdAt.toISOString(),
      };
    });
}

/**
 * Direct multilingual project submission from the Projects UI (available to Board Members / Vaddara Presidents).
 * Supports creation in Tamil, Sinhala, or English, checks for potential duplicates (requiring explicit confirmation),
 * and automatically proofreads & translates all fields into all 3 languages (en, ta, si).
 */
export async function createDirectProject(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  preferredLanguage: LanguageCode;
  vaddaraId?: string | null;
  title: string;
  category: string;
  projectType?: string | null;
  gsDivision?: string | null;
  locationDescription: string;
  landmark?: string | null;
  existingProblem: string;
  proposedSolution: string;
  beneficiaries?: string | null;
  affectedHouseholds?: number | null;
  communityPriority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  confirmNotDuplicate?: boolean;
  ipAddress: string | null;
}) {
  if (!canSubmitProposal(params.actorAssignments)) {
    throw Object.assign(
      new Error('Only authorized Vaddara Sabai Board Members or Vaddara Presidents can submit proposals.'),
      { statusCode: 403 }
    );
  }

  const eligibleAssignment =
    (params.vaddaraId
      ? params.actorAssignments.find(
          (a) =>
            (a.roleCode === 'BOARD_MEMBER' || a.roleCode === 'VADDARA_PRESIDENT') &&
            a.geographicUnitId === params.vaddaraId
        )
      : null) ??
    params.actorAssignments.find(
      (a) =>
        (a.roleCode === 'BOARD_MEMBER' || a.roleCode === 'VADDARA_PRESIDENT') &&
        a.geographicUnitId !== null
    );

  if (!eligibleAssignment || !eligibleAssignment.geographicUnitId) {
    throw Object.assign(new Error('No authorized Vaddara assignment found for project submission.'), {
      statusCode: 403,
    });
  }

  if (!params.confirmNotDuplicate) {
    const potentialDuplicates = await findPotentialDuplicateProjects({
      actorAssignments: params.actorAssignments,
      language: params.preferredLanguage,
      vaddaraId: eligibleAssignment.geographicUnitId,
      title: params.title,
      category: params.category,
      locationDescription: params.locationDescription,
      gsDivision: params.gsDivision ?? null,
      landmark: params.landmark ?? null,
      existingProblem: params.existingProblem,
    });

    if (potentialDuplicates.length > 0) {
      throw Object.assign(
        new Error('Similar project(s) already exist in the database. Please confirm whether this is a duplicate.'),
        {
          statusCode: 409,
          code: 'DUPLICATE_CONFIRMATION_REQUIRED',
          duplicates: potentialDuplicates,
        }
      );
    }
  }

  const { sourceLanguage, normalizedFields, translations } = await translateFieldsToAllLanguages(
    {
      title: params.title,
      projectType: params.projectType ?? null,
      gsDivision: params.gsDivision ?? null,
      locationDescription: params.locationDescription,
      landmark: params.landmark ?? null,
      existingProblem: params.existingProblem,
      proposedSolution: params.proposedSolution,
      beneficiaries: params.beneficiaries ?? null,
    },
    params.preferredLanguage,
    eligibleAssignment.geographicUnitNameEn
  );

  return await db.transaction(async (tx) => {
    const [createdProject] = await tx
      .insert(projects)
      .values({
        title: normalizedFields.title || params.title.trim(),
        category: params.category,
        projectType: normalizedFields.projectType || params.projectType?.trim() || null,
        vaddaraId: eligibleAssignment.geographicUnitId!,
        gsDivision: normalizedFields.gsDivision || params.gsDivision?.trim() || null,
        locationDescription: normalizedFields.locationDescription || params.locationDescription.trim(),
        landmark: normalizedFields.landmark || params.landmark?.trim() || null,
        existingProblem: normalizedFields.existingProblem || params.existingProblem.trim(),
        proposedSolution: normalizedFields.proposedSolution || params.proposedSolution.trim(),
        beneficiaries: normalizedFields.beneficiaries || params.beneficiaries?.trim() || null,
        affectedHouseholds: params.affectedHouseholds ?? null,
        technicalAttributes: {},
        status: 'SUBMITTED',
        sourceLanguage,
        translations,
        submittedByUserId: params.actorUserId,
        isDemo: false,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: createdProject.id,
      submitterUserId: params.actorUserId,
      originalPayload: {
        title: createdProject.title,
        category: createdProject.category,
        gsDivision: createdProject.gsDivision,
        locationDescription: createdProject.locationDescription,
        landmark: createdProject.landmark,
        existingProblem: createdProject.existingProblem,
        proposedSolution: createdProject.proposedSolution,
        beneficiaries: createdProject.beneficiaries,
        affectedHouseholds: createdProject.affectedHouseholds,
        sourceLanguage,
      },
    });

    await tx.insert(priorityAssessments).values({
      projectId: createdProject.id,
      communityPriority: params.communityPriority || 'MEDIUM',
      proposalReadiness: params.gsDivision ? 'PARTIAL' : 'NEEDS_TECHNICAL_DATA',
      isAiRecommendation: false,
      assessedByUserId: params.actorUserId,
      rationale: 'Submitted directly via multilingual project creation form.',
    });

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_SUBMITTED',
        targetType: 'PROJECT',
        targetId: createdProject.id,
        newState: {
          title: createdProject.title,
          vaddaraId: createdProject.vaddaraId,
          gsDivision: createdProject.gsDivision,
          sourceLanguage,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return createdProject;
  });
}

async function loadProjectWithLineage(projectId: string) {
  const [row] = await db
    .select({
      project: projects,
      vaddaraLineagePath: geographicUnits.lineagePath,
    })
    .from(projects)
    .innerJoin(geographicUnits, eq(projects.vaddaraId, geographicUnits.id))
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!row) {
    throw Object.assign(new Error('Project not found.'), { statusCode: 404 });
  }
  return row;
}

/**
 * Confirmed governance rule:
 * Vaddara President has EXACTLY two formal decisions: VERIFY or REJECT (reason mandatory).
 * No return-for-correction action exists for this role.
 * Super Admin cannot verify or reject projects without a separate Vaddara President appointment.
 */
export async function recordFormalVerificationDecision(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  decision: 'VERIFY' | 'REJECT';
  reason?: string;
  ipAddress: string | null;
}) {
  const { project } = await loadProjectWithLineage(params.projectId);

  const authCheck = canVerifyProject(params.actorAssignments, project.vaddaraId);
  if (!authCheck.allowed) {
    throw Object.assign(new Error(authCheck.reason || 'Forbidden'), { statusCode: 403 });
  }

  if (params.decision === 'REJECT' && (!params.reason || params.reason.trim().length < 5)) {
    throw Object.assign(new Error('Rejection requires a clear formal reason.'), { statusCode: 400 });
  }

  const nextStatus = params.decision === 'VERIFY' ? 'VERIFIED' : 'REJECTED';
  const trimmedReason = params.reason?.trim() || null;
  const reasonTrans = trimmedReason
    ? (await translateFieldsToAllLanguages({ reason: trimmedReason })).translations
    : {};

  return await db.transaction(async (tx) => {
    const [decisionRow] = await tx
      .insert(verificationDecisions)
      .values({
        projectId: project.id,
        decidedByUserId: params.actorUserId,
        isAlternatePresident: authCheck.isAlternatePresident,
        decision: params.decision,
        reason: trimmedReason,
        translations: reasonTrans,
      })
      .returning();

    await tx
      .update(projects)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(projects.id, project.id));

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: params.decision === 'VERIFY' ? 'PROJECT_VERIFIED' : 'PROJECT_REJECTED',
        targetType: 'PROJECT',
        targetId: project.id,
        previousState: { status: project.status },
        newState: {
          status: nextStatus,
          verificationDecisionId: decisionRow.id,
          isAlternatePresident: authCheck.isAlternatePresident,
        },
        reason: params.reason?.trim() || null,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return decisionRow;
  });
}

export async function updateProjectDetails(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  patch: {
    title?: string;
    gsDivision?: string | null;
    locationDescription?: string;
    landmark?: string | null;
    existingProblem?: string;
    proposedSolution?: string;
    beneficiaries?: string;
    affectedHouseholds?: number | null;
  };
  ipAddress: string | null;
}) {
  const { project } = await loadProjectWithLineage(params.projectId);

  const decision = canEditProject(params.actorUserId, params.actorAssignments, {
    vaddaraId: project.vaddaraId,
    submittedByUserId: project.submittedByUserId,
  });

  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  return await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projects)
      .set({
        ...(params.patch.title ? { title: params.patch.title } : {}),
        ...(params.patch.gsDivision !== undefined
          ? { gsDivision: params.patch.gsDivision?.trim() || null }
          : {}),
        ...(params.patch.locationDescription
          ? { locationDescription: params.patch.locationDescription }
          : {}),
        ...(params.patch.landmark !== undefined
          ? { landmark: params.patch.landmark?.trim() || null }
          : {}),
        ...(params.patch.existingProblem ? { existingProblem: params.patch.existingProblem } : {}),
        ...(params.patch.proposedSolution
          ? { proposedSolution: params.patch.proposedSolution }
          : {}),
        ...(params.patch.beneficiaries !== undefined
          ? { beneficiaries: params.patch.beneficiaries }
          : {}),
        ...(params.patch.affectedHouseholds !== undefined
          ? { affectedHouseholds: params.patch.affectedHouseholds }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(projects.id, project.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_UPDATED',
        targetType: 'PROJECT',
        targetId: project.id,
        previousState: {
          title: project.title,
          gsDivision: project.gsDivision,
          locationDescription: project.locationDescription,
          landmark: project.landmark,
        },
        newState: {
          title: updated.title,
          gsDivision: updated.gsDivision,
          locationDescription: updated.locationDescription,
          landmark: updated.landmark,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updated;
  });
}

/**
 * Submits a formal Change Approval Request for updating project details.
 * Every update request records exact before/after field diff and mandatory justification.
 */
export async function submitProjectChangeRequest(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  proposedChanges: {
    title?: string;
    gsDivision?: string | null;
    locationDescription?: string;
    landmark?: string | null;
    existingProblem?: string;
    proposedSolution?: string;
    beneficiaries?: string | null;
    affectedHouseholds?: number | null;
  };
  reason: string;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);

  const editCheck = canEditProject(params.actorUserId, params.actorAssignments, {
    vaddaraId: project.vaddaraId,
    submittedByUserId: project.submittedByUserId,
  });
  const approveCheck = canApproveProjectChange(
    params.actorAssignments,
    project.vaddaraId,
    vaddaraLineagePath
  );

  if (!editCheck.allowed && !approveCheck.allowed) {
    throw Object.assign(
      new Error('You are not authorized to request updates on this project.'),
      { statusCode: 403 }
    );
  }

  const normalizedChanges: Record<string, unknown> = {};
  const previousSnapshot: Record<string, unknown> = {};

  const trackField = <K extends keyof typeof params.proposedChanges>(
    key: K,
    currentVal: unknown
  ) => {
    const nextRaw = params.proposedChanges[key];
    if (nextRaw === undefined) return;
    const nextVal = typeof nextRaw === 'string' ? nextRaw.trim() || null : nextRaw;
    const currNorm = typeof currentVal === 'string' ? currentVal.trim() || null : currentVal ?? null;
    if (nextVal !== currNorm) {
      normalizedChanges[key] = nextVal;
      previousSnapshot[key] = currNorm;
    }
  };

  trackField('title', project.title);
  trackField('gsDivision', project.gsDivision);
  trackField('locationDescription', project.locationDescription);
  trackField('landmark', project.landmark);
  trackField('existingProblem', project.existingProblem);
  trackField('proposedSolution', project.proposedSolution);
  trackField('beneficiaries', project.beneficiaries);
  trackField('affectedHouseholds', project.affectedHouseholds);

  if (Object.keys(normalizedChanges).length === 0) {
    throw Object.assign(new Error('No field changes were detected to submit for approval.'), {
      statusCode: 400,
    });
  }

  const reasonTrans = (
    await translateFieldsToAllLanguages({ reason: params.reason.trim() })
  ).translations;

  return await db.transaction(async (tx) => {
    const [requestRow] = await tx
      .insert(projectChangeRequests)
      .values({
        projectId: project.id,
        requestedByUserId: params.actorUserId,
        proposedChanges: normalizedChanges,
        previousSnapshot,
        reason: params.reason.trim(),
        translations: reasonTrans,
        status: 'PENDING',
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_CHANGE_REQUESTED',
        targetType: 'PROJECT_CHANGE_REQUEST',
        targetId: requestRow.id,
        previousState: previousSnapshot,
        newState: { projectId: project.id, proposedChanges: normalizedChanges },
        reason: params.reason.trim(),
        ipAddress: params.ipAddress,
      },
      tx
    );

    return requestRow;
  });
}

/**
 * Approves or rejects a pending project change request.
 * On APPROVE, atomically applies the proposed changes to the project record.
 */
export async function reviewProjectChangeRequest(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  requestId: string;
  decision: 'APPROVE' | 'REJECT';
  reviewNotes?: string;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);

  const authCheck = canApproveProjectChange(
    params.actorAssignments,
    project.vaddaraId,
    vaddaraLineagePath
  );
  if (!authCheck.allowed) {
    throw Object.assign(new Error(authCheck.reason || 'Forbidden'), { statusCode: 403 });
  }

  const [reqRow] = await db
    .select()
    .from(projectChangeRequests)
    .where(eq(projectChangeRequests.id, params.requestId))
    .limit(1);

  if (!reqRow || reqRow.projectId !== project.id) {
    throw Object.assign(new Error('Change request not found.'), { statusCode: 404 });
  }
  if (reqRow.status !== 'PENDING') {
    throw Object.assign(new Error('This change request has already been reviewed.'), {
      statusCode: 400,
    });
  }

  if (params.decision === 'REJECT' && (!params.reviewNotes || params.reviewNotes.trim().length < 5)) {
    throw Object.assign(new Error('Rejecting a change request requires a clear review reason.'), {
      statusCode: 400,
    });
  }

  const trimmedReviewNotes = params.reviewNotes?.trim() || null;
  const reviewNoteTrans = trimmedReviewNotes
    ? (await translateFieldsToAllLanguages({ reviewNotes: trimmedReviewNotes })).translations
    : {};

  // If approving, re-translate any changed text fields into all 3 languages (en, ta, si)
  let updatedProjectTranslations: MultilingualTranslations | null = null;
  if (params.decision === 'APPROVE') {
    const changes = reqRow.proposedChanges || {};
    const changedTextFields: Record<string, string | null> = {};
    for (const key of [
      'title',
      'gsDivision',
      'locationDescription',
      'landmark',
      'existingProblem',
      'proposedSolution',
      'beneficiaries',
    ] as const) {
      if (key in changes) {
        const v = changes[key];
        changedTextFields[key] = typeof v === 'string' && v.trim() ? v.trim() : null;
      }
    }
    if (Object.keys(changedTextFields).length > 0) {
      const existingProjTrans = (project.translations as MultilingualTranslations) ?? {};
      const fresh = (await translateFieldsToAllLanguages(changedTextFields)).translations;
      updatedProjectTranslations = {
        en: { ...(existingProjTrans.en ?? {}), ...(fresh.en ?? {}) },
        ta: { ...(existingProjTrans.ta ?? {}), ...(fresh.ta ?? {}) },
        si: { ...(existingProjTrans.si ?? {}), ...(fresh.si ?? {}) },
      };
      for (const [k, v] of Object.entries(changedTextFields)) {
        if (v === null) {
          if (updatedProjectTranslations.en) delete updatedProjectTranslations.en[k];
          if (updatedProjectTranslations.ta) delete updatedProjectTranslations.ta[k];
          if (updatedProjectTranslations.si) delete updatedProjectTranslations.si[k];
        }
      }
    }
  }

  const existingReqTrans = (reqRow.translations as MultilingualTranslations) ?? {};
  const mergedReqTrans: MultilingualTranslations = {
    en: { ...(existingReqTrans.en ?? {}), ...(reviewNoteTrans.en ?? {}) },
    ta: { ...(existingReqTrans.ta ?? {}), ...(reviewNoteTrans.ta ?? {}) },
    si: { ...(existingReqTrans.si ?? {}), ...(reviewNoteTrans.si ?? {}) },
  };

  return await db.transaction(async (tx) => {
    const nextReqStatus = params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

    if (params.decision === 'APPROVE') {
      const changes = reqRow.proposedChanges || {};
      const updatePayload: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof changes.title === 'string' && changes.title.trim()) {
        updatePayload.title = changes.title.trim();
      }
      if ('gsDivision' in changes) {
        updatePayload.gsDivision =
          typeof changes.gsDivision === 'string' ? changes.gsDivision.trim() || null : null;
      }
      if (typeof changes.locationDescription === 'string' && changes.locationDescription.trim()) {
        updatePayload.locationDescription = changes.locationDescription.trim();
      }
      if ('landmark' in changes) {
        updatePayload.landmark =
          typeof changes.landmark === 'string' ? changes.landmark.trim() || null : null;
      }
      if (typeof changes.existingProblem === 'string' && changes.existingProblem.trim()) {
        updatePayload.existingProblem = changes.existingProblem.trim();
      }
      if (typeof changes.proposedSolution === 'string' && changes.proposedSolution.trim()) {
        updatePayload.proposedSolution = changes.proposedSolution.trim();
      }
      if ('beneficiaries' in changes) {
        updatePayload.beneficiaries =
          typeof changes.beneficiaries === 'string' ? changes.beneficiaries.trim() || null : null;
      }
      if ('affectedHouseholds' in changes) {
        updatePayload.affectedHouseholds =
          typeof changes.affectedHouseholds === 'number' ? changes.affectedHouseholds : null;
      }
      if (updatedProjectTranslations) {
        updatePayload.translations = updatedProjectTranslations;
      }

      await tx.update(projects).set(updatePayload).where(eq(projects.id, project.id));
    }

    const [updatedReq] = await tx
      .update(projectChangeRequests)
      .set({
        status: nextReqStatus,
        reviewedByUserId: params.actorUserId,
        reviewNotes: trimmedReviewNotes,
        translations: mergedReqTrans,
        reviewedAt: new Date(),
      })
      .where(eq(projectChangeRequests.id, reqRow.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action:
          params.decision === 'APPROVE' ? 'PROJECT_CHANGE_APPROVED' : 'PROJECT_CHANGE_REJECTED',
        targetType: 'PROJECT_CHANGE_REQUEST',
        targetId: reqRow.id,
        previousState: reqRow.previousSnapshot,
        newState: {
          projectId: project.id,
          status: nextReqStatus,
          appliedChanges: params.decision === 'APPROVE' ? reqRow.proposedChanges : null,
        },
        reason: params.reviewNotes?.trim() || reqRow.reason,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updatedReq;
  });
}

/**
 * Transitions a verified project to IN_PROGRESS or COMPLETED so post-completion
 * maintenance, damage reports, and field visits are clearly tracked.
 */
export async function updateProjectLifecycleStatus(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  note?: string;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);

  const authCheck = canApproveProjectChange(
    params.actorAssignments,
    project.vaddaraId,
    vaddaraLineagePath
  );
  if (!authCheck.allowed) {
    throw Object.assign(new Error(authCheck.reason || 'Forbidden'), { statusCode: 403 });
  }

  if (!['VERIFIED', 'IN_PROGRESS', 'COMPLETED'].includes(project.status)) {
    throw Object.assign(
      new Error('Only formally verified projects can be marked In Progress or Completed.'),
      { statusCode: 400 }
    );
  }

  return await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projects)
      .set({
        status: params.status,
        completedAt: params.status === 'COMPLETED' ? new Date() : project.completedAt,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, project.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action:
          params.status === 'COMPLETED' ? 'PROJECT_MARKED_COMPLETED' : 'PROJECT_MARKED_IN_PROGRESS',
        targetType: 'PROJECT',
        targetId: project.id,
        previousState: { status: project.status },
        newState: { status: params.status, completedAt: updated.completedAt },
        reason: params.note?.trim() || null,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updated;
  });
}

/**
 * Structured Project Doubts / Clarifications Q&A
 */
export async function askProjectDoubt(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  question: string;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);
  if (!canViewProjectInScope(params.actorAssignments, vaddaraLineagePath)) {
    throw Object.assign(new Error('Project is outside your authorized geographic scope.'), {
      statusCode: 403,
    });
  }

  const questionResult = await translateFieldsToAllLanguages({ question: params.question.trim() });

  return await db.transaction(async (tx) => {
    const [doubt] = await tx
      .insert(projectDoubts)
      .values({
        projectId: project.id,
        askedByUserId: params.actorUserId,
        question: questionResult.normalizedFields.question || params.question.trim(),
        translations: questionResult.translations,
        status: 'OPEN',
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_DOUBT_ASKED',
        targetType: 'PROJECT_DOUBT',
        targetId: doubt.id,
        newState: { projectId: project.id, question: doubt.question },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return doubt;
  });
}

export async function answerProjectDoubt(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  doubtId: string;
  answer: string;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);
  if (!canViewProjectInScope(params.actorAssignments, vaddaraLineagePath)) {
    throw Object.assign(new Error('Project is outside your authorized geographic scope.'), {
      statusCode: 403,
    });
  }

  const [existing] = await db
    .select()
    .from(projectDoubts)
    .where(eq(projectDoubts.id, params.doubtId))
    .limit(1);

  if (!existing || existing.projectId !== project.id) {
    throw Object.assign(new Error('Doubt record not found.'), { statusCode: 404 });
  }

  const answerResult = await translateFieldsToAllLanguages({ answer: params.answer.trim() });
  const answerTrans = answerResult.translations;
  const existingDoubtTrans = (existing.translations as MultilingualTranslations) ?? {};
  const mergedDoubtTrans: MultilingualTranslations = {
    en: { ...(existingDoubtTrans.en ?? {}), ...(answerTrans.en ?? {}) },
    ta: { ...(existingDoubtTrans.ta ?? {}), ...(answerTrans.ta ?? {}) },
    si: { ...(existingDoubtTrans.si ?? {}), ...(answerTrans.si ?? {}) },
  };

  return await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projectDoubts)
      .set({
        answer: answerResult.normalizedFields.answer || params.answer.trim(),
        answeredByUserId: params.actorUserId,
        status: 'ANSWERED',
        translations: mergedDoubtTrans,
        answeredAt: new Date(),
      })
      .where(eq(projectDoubts.id, existing.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_DOUBT_ANSWERED',
        targetType: 'PROJECT_DOUBT',
        targetId: existing.id,
        newState: { projectId: project.id, answer: updated.answer },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updated;
  });
}

/**
 * Field Visits, Maintenance Records & Post-Completion Damage Reports
 */
export async function createProjectFieldEvent(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  eventType: 'FIELD_VISIT' | 'MAINTENANCE' | 'DAMAGE_REPORT';
  title: string;
  notes: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;
  locationNote?: string | null;
  eventDate?: string | null;
  photo?: {
    fileName: string;
    mimeType: string;
    base64Data: string;
    caption?: string | null;
  } | null;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);
  if (!canViewProjectInScope(params.actorAssignments, vaddaraLineagePath)) {
    throw Object.assign(new Error('Project is outside your authorized geographic scope.'), {
      statusCode: 403,
    });
  }

  const parsedDate = params.eventDate ? new Date(params.eventDate) : new Date();
  const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  const defaultStatus = params.eventType === 'FIELD_VISIT' ? 'RECORDED' : 'OPEN';

  const eventResult = await translateFieldsToAllLanguages({
    title: params.title.trim(),
    notes: params.notes.trim(),
    locationNote: params.locationNote?.trim() || null,
  });

  const eventRow = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(projectFieldEvents)
      .values({
        projectId: project.id,
        eventType: params.eventType,
        title: eventResult.normalizedFields.title || params.title.trim(),
        notes: eventResult.normalizedFields.notes || params.notes.trim(),
        severity: params.severity ?? (params.eventType === 'DAMAGE_REPORT' ? 'MEDIUM' : null),
        status: defaultStatus,
        eventDate: safeDate,
        locationNote: eventResult.normalizedFields.locationNote || params.locationNote?.trim() || null,
        translations: eventResult.translations,
        recordedByUserId: params.actorUserId,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: `PROJECT_${params.eventType}_LOGGED`,
        targetType: 'PROJECT_FIELD_EVENT',
        targetId: created.id,
        newState: {
          projectId: project.id,
          eventType: created.eventType,
          title: created.title,
          severity: created.severity,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return created;
  });

  if (params.photo) {
    await uploadProjectImage({
      actorUserId: params.actorUserId,
      actorAssignments: params.actorAssignments,
      projectId: project.id,
      fieldEventId: eventRow.id,
      fileName: params.photo.fileName,
      mimeType: params.photo.mimeType,
      base64Data: params.photo.base64Data,
      caption: params.photo.caption ?? params.title,
      ipAddress: params.ipAddress,
    });
  }

  return eventRow;
}

export async function updateFieldEventStatus(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  eventId: string;
  status: 'RECORDED' | 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);
  const authCheck = canApproveProjectChange(
    params.actorAssignments,
    project.vaddaraId,
    vaddaraLineagePath
  );
  if (!authCheck.allowed) {
    throw Object.assign(new Error(authCheck.reason || 'Forbidden'), { statusCode: 403 });
  }

  const [existing] = await db
    .select()
    .from(projectFieldEvents)
    .where(eq(projectFieldEvents.id, params.eventId))
    .limit(1);

  if (!existing || existing.projectId !== project.id) {
    throw Object.assign(new Error('Field event record not found.'), { statusCode: 404 });
  }

  return await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projectFieldEvents)
      .set({ status: params.status })
      .where(eq(projectFieldEvents.id, existing.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_FIELD_EVENT_STATUS_UPDATED',
        targetType: 'PROJECT_FIELD_EVENT',
        targetId: existing.id,
        previousState: { status: existing.status },
        newState: { status: params.status },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updated;
  });
}

function validateImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Secure Image Upload for Projects, Field Visits, Maintenance, and Damage Reports
 */
export async function uploadProjectImage(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  fieldEventId?: string | null;
  fileName: string;
  mimeType: string;
  base64Data: string;
  caption?: string | null;
  ipAddress: string | null;
}) {
  const { project, vaddaraLineagePath } = await loadProjectWithLineage(params.projectId);
  if (!canViewProjectInScope(params.actorAssignments, vaddaraLineagePath)) {
    throw Object.assign(new Error('Project is outside your authorized geographic scope.'), {
      statusCode: 403,
    });
  }

  const ext = ALLOWED_IMAGE_MIMES[params.mimeType];
  if (!ext) {
    throw Object.assign(
      new Error('Only JPEG, PNG, and WebP images are permitted.'),
      { statusCode: 400 }
    );
  }

  const cleanBase64 = params.base64Data.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const buffer = Buffer.from(cleanBase64, 'base64');

  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw Object.assign(
      new Error('Image size must be greater than 0 bytes and at most 5 MB.'),
      { statusCode: 400 }
    );
  }

  if (!validateImageMagicBytes(buffer, params.mimeType)) {
    throw Object.assign(
      new Error('Uploaded file content does not match a valid JPEG, PNG, or WebP image.'),
      { statusCode: 400 }
    );
  }

  if (params.fieldEventId) {
    const [evt] = await db
      .select({ id: projectFieldEvents.id, projectId: projectFieldEvents.projectId })
      .from(projectFieldEvents)
      .where(eq(projectFieldEvents.id, params.fieldEventId))
      .limit(1);
    if (!evt || evt.projectId !== project.id) {
      throw Object.assign(new Error('Target field event was not found on this project.'), {
        statusCode: 400,
      });
    }
  }

  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const storageKey = `${crypto.randomUUID()}${ext}`;
  const fullPath = path.resolve(UPLOADS_DIR, storageKey);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw Object.assign(new Error('Invalid storage path.'), { statusCode: 500 });
  }

  await fs.writeFile(fullPath, buffer);

  const safeDisplayName = params.fileName
    .replace(/[^a-zA-Z0-9._ -]+/g, '_')
    .trim()
    .slice(0, 120) || `photo${ext}`;

  const trimmedCaption = params.caption?.trim() || null;
  const captionTrans = trimmedCaption
    ? (await translateFieldsToAllLanguages({ caption: trimmedCaption })).translations
    : {};

  return await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(attachments)
      .values({
        projectId: project.id,
        fieldEventId: params.fieldEventId ?? null,
        uploadedByUserId: params.actorUserId,
        fileName: safeDisplayName,
        mimeType: params.mimeType,
        sizeBytes: buffer.length,
        storageKey,
        caption: trimmedCaption,
        translations: captionTrans,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_IMAGE_UPLOADED',
        targetType: 'ATTACHMENT',
        targetId: row.id,
        newState: {
          projectId: project.id,
          fieldEventId: row.fieldEventId,
          fileName: row.fileName,
          sizeBytes: row.sizeBytes,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return row;
  });
}

export async function getAuthorizedAttachmentFile(params: {
  actorAssignments: ActiveRoleAssignment[];
  attachmentId: string;
}): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const [att] = await db
    .select()
    .from(attachments)
    .where(eq(attachments.id, params.attachmentId))
    .limit(1);

  if (!att || !att.projectId) {
    throw Object.assign(new Error('Attachment not found.'), { statusCode: 404 });
  }

  const { vaddaraLineagePath } = await loadProjectWithLineage(att.projectId);
  if (!canViewProjectInScope(params.actorAssignments, vaddaraLineagePath)) {
    throw Object.assign(new Error('Attachment is outside your authorized geographic scope.'), {
      statusCode: 403,
    });
  }

  const safeFile = path.basename(att.storageKey);
  const fullPath = path.resolve(UPLOADS_DIR, safeFile);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw Object.assign(new Error('Invalid attachment reference.'), { statusCode: 400 });
  }

  try {
    const buffer = await fs.readFile(fullPath);
    return { buffer, mimeType: att.mimeType, fileName: att.fileName };
  } catch {
    throw Object.assign(new Error('Attachment file could not be read from storage.'), {
      statusCode: 404,
    });
  }
}
