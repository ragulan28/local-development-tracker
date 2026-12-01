import fs from 'node:fs';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { db } from '../../db/index.ts';
import { generatedDocuments } from '../../db/schema.ts';
import {
  type DocumentFormat,
  type DocumentTemplateKey,
  draftDocumentNarrative,
} from '../../lib/ai/gemini-provider.ts';
import type { ActiveRoleAssignment } from '../../lib/permissions/policy.ts';
import type { LanguageCode } from '../../lib/validation/schemas.ts';
import { recordAuditLog } from '../audit/audit.service.ts';
import {
  applyProjectFilters,
  listScopedProjects,
  type ProjectFilterCriteria,
} from '../projects/projects.service.ts';

export const DOCUMENT_TEMPLATE_LABELS: Record<
  DocumentTemplateKey,
  { en: string; ta: string; si: string }
> = {
  DEVELOPMENT_PROPOSAL: {
    en: 'Community Development Proposal',
    ta: 'சமூக அபிவிருத்தி முன்மொழிவு',
    si: 'ප්‍රජා සංවර්ධන යෝජනාව',
  },
  FUNDING_REQUEST: {
    en: 'Funding Request Letter',
    ta: 'நிதி உதவி கோரிக்கை கடிதம்',
    si: 'අරමුදල් ඉල්ලීම් ලිපිය',
  },
  DIVISIONAL_SECRETARY_LETTER: {
    en: 'Official Letter to Divisional Secretary',
    ta: 'பிரதேச செயலாளருக்கான உத்தியோகபூர்வ கடிதம்',
    si: 'ප්‍රාදේශීය ලේකම් වෙත නිල ලිපිය',
  },
  VADDARA_SUMMARY: {
    en: 'Vaddara Development Summary',
    ta: 'வட்டார அபிவிருத்தி சுருக்க அறிக்கை',
    si: 'වට්ටාරම් සංවර්ධන සාරාංශය',
  },
  DIVISIONAL_PLAN: {
    en: 'Consolidated Development Plan',
    ta: 'ஒருங்கிணைந்த அபிவிருத்தி திட்டம்',
    si: 'ඒකාබද්ධ සංවර්ධන සැලැස්ම',
  },
  VERIFIED_PROJECTS_REPORT: {
    en: 'Verified Projects Report',
    ta: 'உறுதிப்படுத்தப்பட்ட திட்டங்களின் அறிக்கை',
    si: 'තහවුරු කළ ව්‍යාපෘති වාර්තාව',
  },
  GENERAL_OFFICIAL_LETTER: {
    en: 'General Official Letter / Brief',
    ta: 'பொது உத்தியோகபூர்வ கடிதம்',
    si: 'පොදු නිල ලිපිය',
  },
};

function sanitizeFilename(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'GramaVoice_Document';
}

function getScopeLabel(assignments: ActiveRoleAssignment[]): string {
  const unitNames = assignments
    .map((a) => a.geographicUnitNameEn)
    .filter((v): v is string => Boolean(v));
  if (unitNames.length > 0) {
    return Array.from(new Set(unitNames)).join(', ');
  }
  return 'Sri Lanka (System Administration)';
}

function collectMissingFields(
  selectedProjects: Awaited<ReturnType<typeof listScopedProjects>>
): string[] {
  const missing = new Set<string>();
  if (selectedProjects.length === 0) {
    missing.add('No authorized projects currently match this filter in your geographic scope.');
    return Array.from(missing);
  }
  for (const p of selectedProjects) {
    if (!p.gsDivision) missing.add(`GS Division missing for "${p.title}"`);
    if (!p.affectedHouseholds) missing.add(`Affected household count missing for "${p.title}"`);
    if (!p.beneficiaries) missing.add(`Beneficiary description missing for "${p.title}"`);
    if (!p.latestCostEstimate) {
      missing.add(`Indicative or official cost estimate missing for "${p.title}"`);
    } else if (p.latestCostEstimate.estimateType === 'AI_INDICATIVE') {
      missing.add(
        `Official government engineering estimate pending for "${p.title}" (indicative AI estimate only)`
      );
      if (p.latestCostEstimate.missingInformation) {
        missing.add(`${p.title}: ${p.latestCostEstimate.missingInformation}`);
      }
    }
    if (p.status === 'SUBMITTED') {
      missing.add(`Formal Vaddara President verification pending for "${p.title}"`);
    }
  }
  return Array.from(missing).slice(0, 12);
}

function pickLocalizedUnit(
  en: string | null | undefined,
  ta: string | null | undefined,
  si: string | null | undefined,
  language: LanguageCode
): string {
  if (language === 'ta') return ta || en || 'Not specified';
  if (language === 'si') return si || en || 'Not specified';
  return en || 'Not specified';
}

/**
 * Template-first document generator:
 * 1. Enforces strict server-side authorization via listScopedProjects.
 * 2. Populates deterministic structured template sections from PostgreSQL.
 * 3. Uses Gemini ONLY for concise formal narrative / translation while preserving facts.
 * 4. Persists immutable versioned snapshot in generated_documents + audit_logs.
 */
export async function generateStructuredDocument(params: {
  actorUserId: string;
  actorName: string;
  actorAssignments: ActiveRoleAssignment[];
  templateKey: DocumentTemplateKey;
  format: DocumentFormat;
  language: LanguageCode;
  projectId?: string | null;
  filters?: ProjectFilterCriteria | null;
  recipientAuthority?: string | null;
  customInstructions?: string | null;
  ipAddress: string | null;
}) {
  const scopedProjects = await listScopedProjects(
    params.actorAssignments,
    undefined,
    params.language
  );
  let selectedProjects = scopedProjects;

  if (params.projectId) {
    const matched = scopedProjects.find((p) => p.id === params.projectId);
    if (!matched) {
      throw Object.assign(
        new Error('Requested project was not found within your authorized geographic scope.'),
        { statusCode: 403 }
      );
    }
    selectedProjects = [matched];
  } else {
    if (params.templateKey === 'VERIFIED_PROJECTS_REPORT') {
      selectedProjects = scopedProjects.filter((p) => p.status === 'VERIFIED');
    }
    if (params.filters) {
      selectedProjects = applyProjectFilters(selectedProjects, params.filters);
    }
  }

  const activeFilterSummary = params.filters
    ? Object.entries(params.filters)
        .filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== 'ALL' && v !== false)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')
    : '';

  const scopeLabel = getScopeLabel(params.actorAssignments);
  const missingFields = collectMissingFields(selectedProjects);

  const structuredFacts = {
    preparedBy: params.actorName,
    geographicScope: scopeLabel,
    appliedFilters: activeFilterSummary || 'None',
    generatedDate: new Date().toISOString().slice(0, 10),
    projectCount: selectedProjects.length,
    projects: selectedProjects.slice(0, 15).map((p) => ({
      title: p.title,
      vaddaram: p.vaddaraNameEn,
      gsDivision: p.gsDivision ?? 'Not specified',
      dsDivision: p.dsDivisionNameEn ?? 'Not specified',
      district: p.districtNameEn ?? 'Not specified',
      province: p.provinceNameEn ?? 'Not specified',
      category: p.category,
      location: p.locationDescription,
      landmark: p.landmark ?? null,
      status: p.status,
      existingProblem: p.existingProblem,
      proposedSolution: p.proposedSolution,
      affectedHouseholds: p.affectedHouseholds,
      communityPriority: p.latestPriority?.communityPriority ?? 'Unassessed',
      proposalReadiness: p.latestPriority?.proposalReadiness ?? 'Pending',
      costEstimateLkr: p.latestCostEstimate?.amountLkr ?? null,
      costEstimateType: p.latestCostEstimate?.estimateType ?? null,
      costAssumptions: p.latestCostEstimate?.assumptions ?? null,
    })),
  };

  let narrative = {
    executiveNarrative:
      'This document has been compiled from authorized structured records in the GramaVoice platform. All facts and assumptions are preserved from their original community submissions.',
    formalClosing: 'Respectfully submitted for official review and consideration.',
  };

  try {
    narrative = await draftDocumentNarrative({
      templateKey: params.templateKey,
      language: params.language,
      scopeLabel,
      recipientAuthority: params.recipientAuthority ?? null,
      customInstructions: params.customInstructions ?? null,
      structuredFacts,
      missingFields,
    });
  } catch (err) {
    console.warn('Fallback narrative used during document generation:', err);
  }

  const templateTitle = DOCUMENT_TEMPLATE_LABELS[params.templateKey][params.language];
  const primaryProject = selectedProjects.length === 1 ? selectedProjects[0] : null;
  const docTitle = primaryProject
    ? `${templateTitle} — ${primaryProject.title}`
    : `${templateTitle} — ${scopeLabel}`;

  const dateStr = new Date().toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const projectBlocks =
    selectedProjects.length === 0
      ? 'No matching authorized projects are currently recorded in this scope.'
      : selectedProjects
          .map((p, idx) => {
            const costLine = p.latestCostEstimate
              ? `LKR ${p.latestCostEstimate.amountLkr.toLocaleString()} (${
                  p.latestCostEstimate.estimateType === 'OFFICIAL_GOVERNMENT'
                    ? 'Official Government Estimate'
                    : 'INDICATIVE AI ESTIMATE ONLY — Not an official engineering estimate'
                })\n   Assumptions: ${p.latestCostEstimate.assumptions}`
              : 'Not yet estimated';

            const verifLine =
              p.verificationHistory.length > 0
                ? `${p.verificationHistory[0].decision} by ${p.verificationHistory[0].decidedByName}${
                    p.verificationHistory[0].isAlternatePresident ? ' (Alternate President)' : ''
                  }`
                : 'Awaiting Vaddara President formal decision';

            const vaddaramName = pickLocalizedUnit(
              p.vaddaraNameEn,
              p.vaddaraNameTa,
              p.vaddaraNameSi,
              params.language
            );
            const dsDivisionName = pickLocalizedUnit(
              p.dsDivisionNameEn,
              p.dsDivisionNameTa,
              p.dsDivisionNameSi,
              params.language
            );
            const districtName = pickLocalizedUnit(
              p.districtNameEn,
              p.districtNameTa,
              p.districtNameSi,
              params.language
            );
            const provinceName = pickLocalizedUnit(
              p.provinceNameEn,
              p.provinceNameTa,
              p.provinceNameSi,
              params.language
            );
            const gsDivisionText = p.gsDivision || 'Not specified';

            return [
              `${idx + 1}. ${p.title}`,
              `   Street / Location: ${p.locationDescription}${p.landmark ? ` (Landmark: ${p.landmark})` : ''}`,
              `   Address Hierarchy: Vaddaram: ${vaddaramName} | GS Division: ${gsDivisionText} | DS Division: ${dsDivisionName} | District: ${districtName} | Province: ${provinceName}`,
              `   Category / Status: ${p.category.replace(/_/g, ' ')} | Status: ${p.status}`,
              `   Community Priority: ${
                p.latestPriority?.communityPriority ?? 'Not assessed'
              } | Proposal Readiness: ${
                p.latestPriority?.proposalReadiness?.replace(/_/g, ' ') ?? 'Pending'
              }`,
              `   Affected Households: ${p.affectedHouseholds ?? 'Not specified'}`,
              `   Existing Problem: ${p.existingProblem}`,
              `   Proposed Solution: ${p.proposedSolution}`,
              `   Cost Estimate: ${costLine}`,
              `   Verification Status: ${verifLine}`,
              `   Lifecycle & Monitoring: Field Visits: ${
                p.fieldEvents.filter((e) => e.eventType === 'FIELD_VISIT').length
              } | Maintenance: ${
                p.fieldEvents.filter((e) => e.eventType === 'MAINTENANCE').length
              } | Damage Reports: ${
                p.fieldEvents.filter((e) => e.eventType === 'DAMAGE_REPORT').length
              } | Open Doubts: ${
                p.doubts.filter((d) => d.status === 'OPEN').length
              } | Pending Change Approvals: ${
                p.changeRequests.filter((c) => c.status === 'PENDING').length
              } | Photos: ${p.attachments.length}`,
            ].join('\n');
          })
          .join('\n\n');

  const contentSnapshot = [
    `GRAMAVOICE — OFFICIAL PLANNING DOCUMENT`,
    `Document Type: ${templateTitle}`,
    `Date: ${dateStr}`,
    `Geographic Scope: ${scopeLabel}`,
    activeFilterSummary ? `Applied Filters: ${activeFilterSummary}` : null,
    `Prepared By: ${params.actorName}`,
    params.recipientAuthority ? `Recipient Authority: ${params.recipientAuthority}` : null,
    ``,
    `1. EXECUTIVE SUMMARY`,
    narrative.executiveNarrative,
    ``,
    `2. STRUCTURED PROJECT DETAILS (${selectedProjects.length} record${
      selectedProjects.length === 1 ? '' : 's'
    })`,
    projectBlocks,
    ``,
    `3. MISSING INFORMATION & ASSUMPTIONS DISCLOSURE`,
    missingFields.length > 0
      ? missingFields.map((m) => `- ${m}`).join('\n')
      : '- All core structured fields are populated.',
    ``,
    `4. GOVERNANCE & SUBMISSION BOUNDARY NOTICE`,
    `This platform prepares grassroots development proposals for submission to relevant Sri Lankan government authorities. Indicative cost estimates are for planning guidance only and do not constitute official government engineering estimates, procurement approvals, or construction authorizations.`,
    ``,
    narrative.formalClosing,
  ]
    .filter((line) => line !== null)
    .join('\n');

  // Determine next version number for this user + template + target project
  const existingVersions = await db
    .select({ version: generatedDocuments.version })
    .from(generatedDocuments)
    .where(eq(generatedDocuments.generatedByUserId, params.actorUserId))
    .orderBy(desc(generatedDocuments.version));

  const nextVersion =
    existingVersions.length > 0 && params.projectId
      ? Math.max(...existingVersions.map((v) => v.version)) + 1
      : 1;

  const [savedDoc] = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(generatedDocuments)
      .values({
        projectId: primaryProject?.id ?? null,
        planId: null,
        templateKey: params.templateKey,
        format: params.format,
        language: params.language,
        version: nextVersion,
        title: docTitle,
        contentSnapshot,
        missingFields,
        generatedByUserId: params.actorUserId,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'DOCUMENT_GENERATED',
        targetType: 'GENERATED_DOCUMENT',
        targetId: inserted.id,
        newState: {
          templateKey: inserted.templateKey,
          format: inserted.format,
          language: inserted.language,
          version: inserted.version,
          projectId: inserted.projectId,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return [inserted];
  });

  return savedDoc;
}

/**
 * Saves user edits from the preview screen as a new immutable version (v2, v3, ...).
 */
export async function reviseGeneratedDocument(params: {
  actorUserId: string;
  sourceDocumentId: string;
  title: string;
  contentSnapshot: string;
  format?: DocumentFormat;
  ipAddress: string | null;
}) {
  const [source] = await db
    .select()
    .from(generatedDocuments)
    .where(eq(generatedDocuments.id, params.sourceDocumentId))
    .limit(1);

  if (!source || source.generatedByUserId !== params.actorUserId) {
    throw Object.assign(new Error('Document not found in your workspace.'), { statusCode: 404 });
  }

  return await db.transaction(async (tx) => {
    const [revised] = await tx
      .insert(generatedDocuments)
      .values({
        projectId: source.projectId,
        planId: source.planId,
        templateKey: source.templateKey,
        format: params.format || source.format,
        language: source.language,
        version: source.version + 1,
        title: params.title.trim(),
        contentSnapshot: params.contentSnapshot,
        missingFields: source.missingFields,
        generatedByUserId: params.actorUserId,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'DOCUMENT_VERSION_REVISED',
        targetType: 'GENERATED_DOCUMENT',
        targetId: revised.id,
        previousState: { sourceDocumentId: source.id, version: source.version },
        newState: { version: revised.version, format: revised.format },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return revised;
  });
}

export async function listUserDocuments(userId: string) {
  return db
    .select()
    .from(generatedDocuments)
    .where(eq(generatedDocuments.generatedByUserId, userId))
    .orderBy(desc(generatedDocuments.createdAt))
    .limit(40);
}

/**
 * Exports any authorized persisted document into authentic binary PDF, DOCX, or XLSX.
 */
export async function exportDocumentBinary(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  documentId: string;
  requestedFormat?: DocumentFormat;
  filters?: ProjectFilterCriteria | null;
}): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const [doc] = await db
    .select()
    .from(generatedDocuments)
    .where(eq(generatedDocuments.id, params.documentId))
    .limit(1);

  if (!doc || doc.generatedByUserId !== params.actorUserId) {
    throw Object.assign(new Error('Document not found or unauthorized.'), { statusCode: 404 });
  }

  const format = (params.requestedFormat || doc.format || 'PDF') as DocumentFormat;
  const baseName = `${sanitizeFilename(doc.title)}_v${doc.version}`;

  if (format === 'CSV') {
    const scopedProjects = await listScopedProjects(
      params.actorAssignments,
      params.filters ?? undefined,
      (doc.language as LanguageCode) || 'en'
    );
    const exportProjects = doc.projectId
      ? scopedProjects.filter((p) => p.id === doc.projectId)
      : doc.templateKey === 'VERIFIED_PROJECTS_REPORT'
      ? scopedProjects.filter((p) => p.status === 'VERIFIED')
      : scopedProjects;

    const csvEscape = (v: unknown) => {
      const str = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };

    const headers = [
      'Title',
      'Status',
      'Category',
      'Street / Location',
      'Landmark',
      'Vaddaram',
      'GS Division',
      'DS Division',
      'District',
      'Province',
      'Community Priority',
      'Proposal Readiness',
      'Affected Households',
      'Estimate (LKR)',
      'Estimate Classification',
      'Field Visits',
      'Maintenance',
      'Damage Reports',
      'Open Doubts',
      'Pending Change Approvals',
      'Photos',
    ];

    const csvLines = [
      headers.map(csvEscape).join(','),
      ...exportProjects.map((p) =>
        [
          p.title,
          p.status,
          p.category,
          p.locationDescription,
          p.landmark ?? '',
          p.vaddaraNameEn,
          p.gsDivision ?? '',
          p.dsDivisionNameEn ?? '',
          p.districtNameEn ?? '',
          p.provinceNameEn ?? '',
          p.latestPriority?.communityPriority ?? 'Not assessed',
          p.latestPriority?.proposalReadiness ?? 'Pending',
          p.affectedHouseholds ?? '',
          p.latestCostEstimate?.amountLkr ?? '',
          p.latestCostEstimate?.estimateType === 'OFFICIAL_GOVERNMENT'
            ? 'Official Government Estimate'
            : p.latestCostEstimate
            ? 'AI Indicative Only'
            : 'Not estimated',
          p.fieldEvents.filter((e) => e.eventType === 'FIELD_VISIT').length,
          p.fieldEvents.filter((e) => e.eventType === 'MAINTENANCE').length,
          p.fieldEvents.filter((e) => e.eventType === 'DAMAGE_REPORT').length,
          p.doubts.filter((d) => d.status === 'OPEN').length,
          p.changeRequests.filter((c) => c.status === 'PENDING').length,
          p.attachments.length,
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];

    // UTF-8 BOM ensures Excel opens Tamil & Sinhala Unicode characters cleanly
    const csvBuffer = Buffer.from('\uFEFF' + csvLines.join('\r\n'), 'utf8');
    return {
      buffer: csvBuffer,
      mimeType: 'text/csv; charset=utf-8',
      fileName: `${baseName}.csv`,
    };
  }

  if (format === 'DOCX') {
    const paragraphs = doc.contentSnapshot.split('\n').map((line) => {
      const trimmed = line.trim();
      if (/^[1-4]\.\s+[A-Z]/.test(trimmed) || trimmed.startsWith('GRAMAVOICE') || trimmed.startsWith('NPP DEVELOPMENT AI')) {
        return new Paragraph({
          text: trimmed,
          heading: trimmed.startsWith('GRAMAVOICE') || trimmed.startsWith('NPP') ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 100 },
        });
      }
      return new Paragraph({
        children: [new TextRun({ text: line, size: 22 })],
        spacing: { after: 80 },
      });
    });

    const missingRows =
      (doc.missingFields || []).length > 0
        ? [
            new Paragraph({
              text: 'Verified Missing Information Checklist',
              heading: HeadingLevel.HEADING_3,
              spacing: { before: 240, after: 80 },
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: doc.missingFields.map(
                (item) =>
                  new TableRow({
                    children: [
                      new TableCell({
                        children: [new Paragraph({ text: item })],
                      }),
                    ],
                  })
              ),
            }),
          ]
        : [];

    const wordDoc = new Document({
      sections: [
        {
          properties: {},
          children: [
            new Paragraph({
              text: doc.title,
              heading: HeadingLevel.TITLE,
              alignment: AlignmentType.LEFT,
              spacing: { after: 160 },
            }),
            ...paragraphs,
            ...missingRows,
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(wordDoc);
    return {
      buffer: Buffer.from(buffer),
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileName: `${baseName}.docx`,
    };
  }

  if (format === 'XLSX') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GramaVoice';
    workbook.created = new Date();

    const summarySheet = workbook.addWorksheet('Document Summary');
    summarySheet.columns = [
      { header: 'Field', key: 'field', width: 28 },
      { header: 'Value', key: 'value', width: 85 },
    ];
    summarySheet.getRow(1).font = { bold: true };
    summarySheet.addRows([
      { field: 'Title', value: doc.title },
      { field: 'Template', value: doc.templateKey },
      { field: 'Language', value: doc.language.toUpperCase() },
      { field: 'Version', value: `v${doc.version}` },
      { field: 'Generated At', value: new Date(doc.createdAt).toISOString() },
      {
        field: 'Missing Information',
        value: doc.missingFields.length > 0 ? doc.missingFields.join('; ') : 'None flagged',
      },
      { field: 'Document Narrative', value: doc.contentSnapshot },
    ]);

    const scopedProjects = await listScopedProjects(
      params.actorAssignments,
      params.filters ?? undefined,
      (doc.language as LanguageCode) || 'en'
    );
    const exportProjects = doc.projectId
      ? scopedProjects.filter((p) => p.id === doc.projectId)
      : doc.templateKey === 'VERIFIED_PROJECTS_REPORT'
      ? scopedProjects.filter((p) => p.status === 'VERIFIED')
      : scopedProjects;

    const projSheet = workbook.addWorksheet('Projects Register');
    projSheet.columns = [
      { header: 'Title', key: 'title', width: 38 },
      { header: 'Street / Location', key: 'location', width: 32 },
      { header: 'Landmark', key: 'landmark', width: 24 },
      { header: 'Vaddaram', key: 'vaddaram', width: 24 },
      { header: 'GS Division', key: 'gsDivision', width: 24 },
      { header: 'DS Division', key: 'dsDivision', width: 24 },
      { header: 'District', key: 'district', width: 20 },
      { header: 'Province', key: 'province', width: 22 },
      { header: 'Category', key: 'category', width: 22 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Community Priority', key: 'priority', width: 18 },
      { header: 'Proposal Readiness', key: 'readiness', width: 22 },
      { header: 'Affected Households', key: 'households', width: 18 },
      { header: 'Estimate (LKR)', key: 'costLkr', width: 18 },
      { header: 'Estimate Classification', key: 'costType', width: 28 },
      { header: 'Field Visits', key: 'fieldVisits', width: 14 },
      { header: 'Maintenance', key: 'maintenance', width: 14 },
      { header: 'Damage Reports', key: 'damageReports', width: 16 },
      { header: 'Open Doubts', key: 'openDoubts', width: 14 },
      { header: 'Pending Changes', key: 'pendingChanges', width: 16 },
      { header: 'Photos', key: 'photos', width: 12 },
    ];
    projSheet.getRow(1).font = { bold: true };

    for (const p of exportProjects) {
      projSheet.addRow({
        title: p.title,
        location: p.locationDescription,
        landmark: p.landmark ?? '',
        vaddaram: p.vaddaraNameEn,
        gsDivision: p.gsDivision ?? '',
        dsDivision: p.dsDivisionNameEn ?? '',
        district: p.districtNameEn ?? '',
        province: p.provinceNameEn ?? '',
        category: p.category,
        status: p.status,
        priority: p.latestPriority?.communityPriority ?? 'Not assessed',
        readiness: p.latestPriority?.proposalReadiness ?? 'Pending',
        households: p.affectedHouseholds ?? '',
        costLkr: p.latestCostEstimate?.amountLkr ?? '',
        costType:
          p.latestCostEstimate?.estimateType === 'OFFICIAL_GOVERNMENT'
            ? 'Official Government Estimate'
            : p.latestCostEstimate
            ? 'AI Indicative Only (Non-Official)'
            : 'Not estimated',
        fieldVisits: p.fieldEvents.filter((e) => e.eventType === 'FIELD_VISIT').length,
        maintenance: p.fieldEvents.filter((e) => e.eventType === 'MAINTENANCE').length,
        damageReports: p.fieldEvents.filter((e) => e.eventType === 'DAMAGE_REPORT').length,
        openDoubts: p.doubts.filter((d) => d.status === 'OPEN').length,
        pendingChanges: p.changeRequests.filter((c) => c.status === 'PENDING').length,
        photos: p.attachments.length,
      });
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `${baseName}.xlsx`,
    };
  }

  // Authentic Unicode PDF binary generation via pdfkit with embedded Noto Sans (Latin, Tamil, Sinhala)
  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const pdf = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const resolveFontPath = (fileName: string): string | null => {
      const candidates = [
        path.resolve(process.cwd(), 'src', 'assets', 'fonts', fileName),
        path.resolve(process.cwd(), 'dist', 'src', 'assets', 'fonts', fileName),
        path.join('/usr/share/fonts/truetype/noto', fileName),
      ];
      return candidates.find((p) => fs.existsSync(p)) ?? null;
    };

    const latinRegular = resolveFontPath('NotoSans-Regular.ttf');
    const latinBold = resolveFontPath('NotoSans-Bold.ttf');
    const tamilRegular = resolveFontPath('NotoSansTamil-Regular.ttf');
    const tamilBold = resolveFontPath('NotoSansTamil-Bold.ttf');
    const sinhalaRegular = resolveFontPath('NotoSansSinhala-Regular.ttf');
    const sinhalaBold = resolveFontPath('NotoSansSinhala-Bold.ttf');

    const fontMap = {
      latin: latinRegular ? 'NotoLatin' : 'Helvetica',
      latinBold: latinBold ? 'NotoLatinBold' : latinRegular ? 'NotoLatin' : 'Helvetica-Bold',
      tamil: tamilRegular ? 'NotoTamil' : latinRegular ? 'NotoLatin' : 'Helvetica',
      tamilBold: tamilBold ? 'NotoTamilBold' : tamilRegular ? 'NotoTamil' : 'Helvetica-Bold',
      sinhala: sinhalaRegular ? 'NotoSinhala' : latinRegular ? 'NotoLatin' : 'Helvetica',
      sinhalaBold: sinhalaBold
        ? 'NotoSinhalaBold'
        : sinhalaRegular
        ? 'NotoSinhala'
        : 'Helvetica-Bold',
    };

    if (latinRegular) pdf.registerFont('NotoLatin', latinRegular);
    if (latinBold) pdf.registerFont('NotoLatinBold', latinBold);
    if (tamilRegular) pdf.registerFont('NotoTamil', tamilRegular);
    if (tamilBold) pdf.registerFont('NotoTamilBold', tamilBold);
    if (sinhalaRegular) pdf.registerFont('NotoSinhala', sinhalaRegular);
    if (sinhalaBold) pdf.registerFont('NotoSinhalaBold', sinhalaBold);

    type ScriptKind = 'latin' | 'tamil' | 'sinhala';
    const classifyChar = (codePoint: number): ScriptKind | 'neutral' => {
      if (codePoint >= 0x0b80 && codePoint <= 0x0bff) return 'tamil';
      if (codePoint >= 0x0d80 && codePoint <= 0x0dff) return 'sinhala';
      if (codePoint === 0x20 || codePoint === 0x200c || codePoint === 0x200d) return 'neutral';
      return 'latin';
    };

    const splitScriptRuns = (text: string): Array<{ script: ScriptKind; text: string }> => {
      const runs: Array<{ script: ScriptKind; text: string }> = [];
      let currentScript: ScriptKind = 'latin';
      let buffer = '';

      for (const ch of text) {
        const cp = ch.codePointAt(0) ?? 32;
        const kind = classifyChar(cp);
        const effectiveScript: ScriptKind = kind === 'neutral' ? currentScript : kind;
        if (buffer.length > 0 && effectiveScript !== currentScript) {
          runs.push({ script: currentScript, text: buffer });
          buffer = ch;
          currentScript = effectiveScript;
        } else {
          if (buffer.length === 0) currentScript = effectiveScript;
          buffer += ch;
        }
      }
      if (buffer.length > 0) {
        runs.push({ script: currentScript, text: buffer });
      }
      return runs;
    };

    const pickFont = (script: ScriptKind, bold: boolean): string => {
      if (script === 'tamil') return bold ? fontMap.tamilBold : fontMap.tamil;
      if (script === 'sinhala') return bold ? fontMap.sinhalaBold : fontMap.sinhala;
      return bold ? fontMap.latinBold : fontMap.latin;
    };

    const renderMixedLine = (
      line: string,
      opts: { fontSize: number; color: string; bold?: boolean; lineGap?: number }
    ) => {
      const bold = Boolean(opts.bold);
      const lineGap = opts.lineGap ?? 3;
      if (!line) {
        pdf.font(fontMap.latin).fontSize(opts.fontSize).text(' ', { lineGap });
        return;
      }
      const runs = splitScriptRuns(line);
      pdf.fillColor(opts.color).fontSize(opts.fontSize);
      runs.forEach((run, idx) => {
        pdf.font(pickFont(run.script, bold)).text(run.text, {
          continued: idx < runs.length - 1,
          align: 'left',
          lineGap,
        });
      });
    };

    renderMixedLine('GramaVoice', {
      fontSize: 16,
      color: '#8A0032',
      bold: true,
      lineGap: 2,
    });
    pdf.moveDown(0.25);
    renderMixedLine(doc.title, {
      fontSize: 13,
      color: '#0F172A',
      bold: true,
      lineGap: 3,
    });
    pdf.moveDown(0.15);
    renderMixedLine(
      `Template: ${doc.templateKey}  |  Version: v${doc.version}  |  Language: ${doc.language.toUpperCase()}  |  Generated: ${new Date(
        doc.createdAt
      ).toISOString().slice(0, 10)}`,
      { fontSize: 9, color: '#475569', lineGap: 2 }
    );
    pdf.moveDown(0.7);
    pdf.moveTo(50, pdf.y).lineTo(545, pdf.y).strokeColor('#CBD5E1').stroke();
    pdf.moveDown(0.7);

    const lines = doc.contentSnapshot.split('\n');
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        pdf.moveDown(0.45);
        continue;
      }
      const isSectionHeading =
        /^[1-4]\.\s+/.test(trimmed) || trimmed.startsWith('GRAMAVOICE') || trimmed.startsWith('NPP DEVELOPMENT AI');
      if (isSectionHeading) {
        pdf.moveDown(0.3);
        renderMixedLine(trimmed, {
          fontSize: 11,
          color: '#0F172A',
          bold: true,
          lineGap: 4,
        });
      } else {
        renderMixedLine(rawLine, {
          fontSize: 10,
          color: '#0F172A',
          bold: false,
          lineGap: 3,
        });
      }
    }

    pdf.end();
  });

  return {
    buffer: pdfBuffer,
    mimeType: 'application/pdf',
    fileName: `${baseName}.pdf`,
  };
}
