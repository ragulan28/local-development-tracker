import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  HelpCircle,
  MapPin,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { ApiError, apiFetch, apiPostDownloadFile } from '../../lib/api-client.ts';
import {
  CATEGORY_LABELS,
  CHANGE_FIELD_LABELS_I18N,
  EVENT_TYPE_LABELS,
  labelOf,
  PRIORITY_LABELS,
  READINESS_LABELS,
  SEVERITY_LABELS,
  SOURCE_LANG_LABELS,
  STATUS_LABELS,
  TRANSLATIONS,
} from '../../lib/i18n.ts';
import {
  DocumentFormat,
  GroundingSourceDTO,
  LanguageCode,
  PotentialDuplicateDTO,
  ProjectChangeRequestDTO,
  ProjectDTO,
  UserProfileDTO,
} from '../../types/app.ts';
import { ProjectPhotoThumb } from './ProjectPhotoThumb.tsx';

interface ProjectsViewProps {
  user: UserProfileDTO;
  language: LanguageCode;
  projects: ProjectDTO[];
  loading: boolean;
  onRefresh: () => void;
}

type ProjectSectionTab = 'doubts' | 'field' | 'photos';

const ALL_CATEGORIES = Object.keys(CATEGORY_LABELS);

function localizedUnit(
  en: string | null | undefined,
  ta: string | null | undefined,
  si: string | null | undefined,
  language: LanguageCode,
  fallback: string
): string {
  if (language === 'ta') return ta || en || fallback;
  if (language === 'si') return si || en || fallback;
  return en || fallback;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(file);
  });
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  user,
  language,
  projects,
  loading,
  onRefresh,
}) => {
  const t = TRANSLATIONS[language];

  // Multi-condition filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [provinceFilter, setProvinceFilter] = useState<string>('ALL');
  const [districtFilter, setDistrictFilter] = useState<string>('ALL');
  const [dsFilter, setDsFilter] = useState<string>('ALL');
  const [vaddaramFilter, setVaddaramFilter] = useState<string>('ALL');
  const [gsFilter, setGsFilter] = useState<string>('ALL');
  const [onlyOpenDamage, setOnlyOpenDamage] = useState(false);
  const [onlyPendingChange, setOnlyPendingChange] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Export state
  const [exportingFormat, setExportingFormat] = useState<DocumentFormat | null>(null);
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Change-Approval Request Modal
  const [editingProject, setEditingProject] = useState<ProjectDTO | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editGsDivision, setEditGsDivision] = useState('');
  const [editLandmark, setEditLandmark] = useState('');
  const [editProblem, setEditProblem] = useState('');
  const [editSolution, setEditSolution] = useState('');
  const [editBeneficiaries, setEditBeneficiaries] = useState('');
  const [editHouseholds, setEditHouseholds] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [duplicateMatches, setDuplicateMatches] = useState<PotentialDuplicateDTO[]>([]);

  // Per-project expandable workspace tabs
  const [openTabs, setOpenTabs] = useState<Record<string, ProjectSectionTab | null>>({});

  // Doubts state
  const [doubtDraftByProject, setDoubtDraftByProject] = useState<Record<string, string>>({});
  const [answerDraftByDoubt, setAnswerDraftByDoubt] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Change request rejection notes
  const [rejectChangeId, setRejectChangeId] = useState<string | null>(null);
  const [rejectChangeNote, setRejectChangeNote] = useState('');

  // Field Visit / Maintenance / Damage Report form modal
  const [eventProject, setEventProject] = useState<ProjectDTO | null>(null);
  const [eventType, setEventType] = useState<'FIELD_VISIT' | 'MAINTENANCE' | 'DAMAGE_REPORT'>('FIELD_VISIT');
  const [eventTitle, setEventTitle] = useState('');
  const [eventNotes, setEventNotes] = useState('');
  const [eventSeverity, setEventSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [eventLocationNote, setEventLocationNote] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eventPhotoFile, setEventPhotoFile] = useState<File | null>(null);
  const [eventPhotoCaption, setEventPhotoCaption] = useState('');
  const [savingEvent, setSavingEvent] = useState(false);

  // Direct New Project Creation Modal (supports creating in Tamil, Sinhala, or English)
  const submittableAssignments = useMemo(
    () =>
      user.assignments.filter(
        (a) =>
          (a.roleCode === 'BOARD_MEMBER' || a.roleCode === 'VADDARA_PRESIDENT') &&
          Boolean(a.geographicUnitId)
      ),
    [user.assignments]
  );
  const canCreateNewProject = submittableAssignments.length > 0;

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newVaddaraId, setNewVaddaraId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('DRINKING_WATER');
  const [newPriority, setNewPriority] = useState<'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW'>('HIGH');
  const [newProjectType, setNewProjectType] = useState('');
  const [newGsDivision, setNewGsDivision] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newLandmark, setNewLandmark] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [newSolution, setNewSolution] = useState('');
  const [newBeneficiaries, setNewBeneficiaries] = useState('');
  const [newHouseholds, setNewHouseholds] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  // Direct photo upload modal
  const [uploadPhotoProject, setUploadPhotoProject] = useState<ProjectDTO | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoCaption, setPhotoCaption] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Google Maps Grounding verification per project
  const [mapsLookupLoadingId, setMapsLookupLoadingId] = useState<string | null>(null);
  const [mapsLookupByProject, setMapsLookupByProject] = useState<
    Record<string, { replyText: string; sources: GroundingSourceDTO[] }>
  >({});

  const handleVerifyLocationOnMaps = async (
    p: ProjectDTO,
    geo: {
      vaddaramName: string;
      dsDivisionName: string;
      districtName: string;
      provinceName: string;
    }
  ) => {
    setMapsLookupLoadingId(p.id);
    setBanner(null);
    try {
      const userLocation =
        typeof navigator !== 'undefined' && navigator.geolocation
          ? await new Promise<{ latitude: number; longitude: number } | null>((resolve) => {
              navigator.geolocation.getCurrentPosition(
                (pos) =>
                  resolve({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                  }),
                () => resolve(null),
                { timeout: 3000, maximumAge: 120_000 }
              );
            })
          : null;

      const addressQuery = [
        p.title,
        p.locationDescription,
        p.landmark,
        p.gsDivision ? `GS ${p.gsDivision}` : null,
        geo.vaddaramName,
        geo.dsDivisionName,
        geo.districtName,
        geo.provinceName,
        'Sri Lanka',
      ]
        .filter(Boolean)
        .join(', ');

      const res = await apiFetch<{ replyText: string; sources: GroundingSourceDTO[] }>(
        '/api/grounding/maps',
        {
          method: 'POST',
          body: {
            query: `Verify this location and nearby roads or landmarks on Google Maps: ${addressQuery}`,
            language,
            scopeContext: `${geo.vaddaramName}, ${geo.dsDivisionName}, ${geo.districtName}, ${geo.provinceName}`,
            ...(userLocation ? { userLocation } : {}),
          },
        }
      );

      setMapsLookupByProject((prev) => ({
        ...prev,
        [p.id]: {
          replyText: res.replyText,
          sources: res.sources || [],
        },
      }));
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not verify location with Google Maps.',
      });
    } finally {
      setMapsLookupLoadingId(null);
    }
  };

  // Dynamic filter option lists from authorized projects (preserving localized labels)
  const filterOptions = useMemo(() => {
    const uniqStrings = (arr: Array<string | null | undefined>) =>
      Array.from(new Set(arr.filter((v): v is string => Boolean(v && v.trim())))).sort();

    const uniqPairs = (
      items: Array<{ en: string | null | undefined; ta: string | null | undefined; si: string | null | undefined }>
    ) => {
      const map = new Map<string, string>();
      for (const item of items) {
        if (!item.en || !item.en.trim()) continue;
        if (!map.has(item.en)) {
          map.set(item.en, localizedUnit(item.en, item.ta, item.si, language, item.en));
        }
      }
      return Array.from(map.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
    };

    return {
      categories: uniqStrings(projects.map((p) => p.category)),
      provinces: uniqPairs(
        projects.map((p) => ({ en: p.provinceNameEn, ta: p.provinceNameTa, si: p.provinceNameSi }))
      ),
      districts: uniqPairs(
        projects.map((p) => ({ en: p.districtNameEn, ta: p.districtNameTa, si: p.districtNameSi }))
      ),
      dsDivisions: uniqPairs(
        projects.map((p) => ({
          en: p.dsDivisionNameEn,
          ta: p.dsDivisionNameTa,
          si: p.dsDivisionNameSi,
        }))
      ),
      vaddarams: uniqPairs(
        projects.map((p) => ({ en: p.vaddaraNameEn, ta: p.vaddaraNameTa, si: p.vaddaraNameSi }))
      ),
      gsDivisions: uniqStrings(projects.map((p) => p.gsDivision)),
    };
  }, [projects, language]);

  const canRequestChange = (p: ProjectDTO) => {
    if (canApproveChange(p)) return true;
    return user.assignments.some(
      (a) =>
        a.roleCode === 'BOARD_MEMBER' &&
        a.geographicUnitId === p.vaddaraId &&
        p.submittedByUserId === user.id
    );
  };

  const canApproveChange = (p: ProjectDTO) => {
    const isPresident = user.assignments.some(
      (a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId === p.vaddaraId
    );
    if (isPresident) return true;
    return user.assignments.some(
      (a) =>
        !a.isSystemAdmin &&
        (a.roleCode === 'DIVISIONAL_COORDINATOR' ||
          a.roleCode === 'DISTRICT_COORDINATOR' ||
          a.roleCode === 'PROVINCIAL_COORDINATOR' ||
          a.roleCode === 'COUNTRY_COORDINATOR') &&
        a.lineagePath &&
        p.vaddaraLineagePath.startsWith(a.lineagePath)
    );
  };

  const activeFiltersPayload = useMemo(
    () => ({
      status: statusFilter !== 'ALL' ? statusFilter : null,
      category: categoryFilter !== 'ALL' ? categoryFilter : null,
      priority: priorityFilter !== 'ALL' ? priorityFilter : null,
      province: provinceFilter !== 'ALL' ? provinceFilter : null,
      district: districtFilter !== 'ALL' ? districtFilter : null,
      dsDivision: dsFilter !== 'ALL' ? dsFilter : null,
      vaddaram: vaddaramFilter !== 'ALL' ? vaddaramFilter : null,
      gsDivision: gsFilter !== 'ALL' ? gsFilter : null,
      search: search.trim() || null,
      hasOpenDamage: onlyOpenDamage || null,
      hasPendingChange: onlyPendingChange || null,
    }),
    [
      statusFilter,
      categoryFilter,
      priorityFilter,
      provinceFilter,
      districtFilter,
      dsFilter,
      vaddaramFilter,
      gsFilter,
      search,
      onlyOpenDamage,
      onlyPendingChange,
    ]
  );

  const hasAnyActiveFilter = Object.values(activeFiltersPayload).some((v) => v !== null);

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setCategoryFilter('ALL');
    setPriorityFilter('ALL');
    setProvinceFilter('ALL');
    setDistrictFilter('ALL');
    setDsFilter('ALL');
    setVaddaramFilter('ALL');
    setGsFilter('ALL');
    setOnlyOpenDamage(false);
    setOnlyPendingChange(false);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (priorityFilter !== 'ALL' && (p.latestPriority?.communityPriority ?? '') !== priorityFilter) {
        return false;
      }
      if (provinceFilter !== 'ALL' && p.provinceNameEn !== provinceFilter) return false;
      if (districtFilter !== 'ALL' && p.districtNameEn !== districtFilter) return false;
      if (dsFilter !== 'ALL' && p.dsDivisionNameEn !== dsFilter) return false;
      if (vaddaramFilter !== 'ALL' && p.vaddaraNameEn !== vaddaramFilter) return false;
      if (gsFilter !== 'ALL' && p.gsDivision !== gsFilter) return false;
      if (
        onlyOpenDamage &&
        !(p.fieldEvents || []).some((e) => e.eventType === 'DAMAGE_REPORT' && e.status !== 'RESOLVED')
      ) {
        return false;
      }
      if (
        onlyPendingChange &&
        !(p.changeRequests || []).some((c) => c.status === 'PENDING')
      ) {
        return false;
      }
      if (q) {
        const hay = [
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
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    projects,
    search,
    statusFilter,
    categoryFilter,
    priorityFilter,
    provinceFilter,
    districtFilter,
    dsFilter,
    vaddaramFilter,
    gsFilter,
    onlyOpenDamage,
    onlyPendingChange,
  ]);

  const openCreateProjectModal = () => {
    setNewVaddaraId(submittableAssignments[0]?.geographicUnitId || '');
    setNewTitle('');
    setNewCategory('DRINKING_WATER');
    setNewPriority('HIGH');
    setNewProjectType('');
    setNewGsDivision('');
    setNewLocation('');
    setNewLandmark('');
    setNewProblem('');
    setNewSolution('');
    setNewBeneficiaries('');
    setNewHouseholds('');
    setModalError(null);
    setDuplicateMatches([]);
    setShowCreateModal(true);
  };

  const submitCreateProject = async (confirmNotDuplicate: boolean) => {
    setCreatingProject(true);
    setModalError(null);
    try {
      const parsedHouseholds =
        newHouseholds.trim() === '' ? null : Math.max(0, parseInt(newHouseholds, 10) || 0);

      await apiFetch('/api/projects', {
        method: 'POST',
        body: {
          vaddaraId: newVaddaraId || submittableAssignments[0]?.geographicUnitId || null,
          title: newTitle.trim(),
          category: newCategory,
          projectType: newProjectType.trim() || null,
          gsDivision: newGsDivision.trim() || null,
          locationDescription: newLocation.trim(),
          landmark: newLandmark.trim() || null,
          existingProblem: newProblem.trim(),
          proposedSolution: newSolution.trim(),
          beneficiaries: newBeneficiaries.trim() || null,
          affectedHouseholds: parsedHouseholds,
          communityPriority: newPriority,
          confirmNotDuplicate,
        },
      });
      setDuplicateMatches([]);
      setShowCreateModal(false);
      setBanner({
        type: 'success',
        text: t.projects.projectCreatedToast,
      });
      onRefresh();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'DUPLICATE_CONFIRMATION_REQUIRED' &&
        Array.isArray(err.data?.duplicates)
      ) {
        setDuplicateMatches(err.data.duplicates as PotentialDuplicateDTO[]);
        setModalError(null);
      } else {
        setModalError(err instanceof Error ? err.message : 'Could not create project.');
      }
    } finally {
      setCreatingProject(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCreateProject(false);
  };

  const handleFilteredExport = async (format: DocumentFormat) => {
    setExportingFormat(format);
    setBanner(null);
    try {
      await apiPostDownloadFile(
        '/api/projects/export',
        {
          format,
          language,
          templateKey: statusFilter === 'VERIFIED' ? 'VERIFIED_PROJECTS_REPORT' : 'DIVISIONAL_PLAN',
          filters: activeFiltersPayload,
        },
        `GramaVoice_Filtered_Projects.${format.toLowerCase()}`
      );
      setBanner({
        type: 'success',
        text: `${t.projects.exportedToast} (${filtered.length} · ${format})`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : `Could not export ${format}.`,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const openChangeRequestModal = (p: ProjectDTO) => {
    setEditingProject(p);
    setEditTitle(p.title);
    setEditLocation(p.locationDescription);
    setEditGsDivision(p.gsDivision ?? '');
    setEditLandmark(p.landmark ?? '');
    setEditProblem(p.existingProblem);
    setEditSolution(p.proposedSolution);
    setEditBeneficiaries(p.beneficiaries ?? '');
    setEditHouseholds(p.affectedHouseholds !== null ? String(p.affectedHouseholds) : '');
    setChangeReason('');
    setModalError(null);
  };

  const handleSubmitChangeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject) return;
    if (changeReason.trim().length < 5) {
      setModalError(t.projects.reasonForChangePlaceholder);
      return;
    }
    setSaving(true);
    setModalError(null);
    try {
      const parsedHouseholds =
        editHouseholds.trim() === '' ? null : Math.max(0, parseInt(editHouseholds, 10) || 0);

      await apiFetch(`/api/projects/${editingProject.id}/change-requests`, {
        method: 'POST',
        body: {
          reason: changeReason.trim(),
          proposedChanges: {
            title: editTitle.trim(),
            gsDivision: editGsDivision.trim() || null,
            locationDescription: editLocation.trim(),
            landmark: editLandmark.trim() || null,
            existingProblem: editProblem.trim(),
            proposedSolution: editSolution.trim(),
            beneficiaries: editBeneficiaries.trim() || null,
            affectedHouseholds: parsedHouseholds,
          },
        },
      });
      setEditingProject(null);
      setBanner({
        type: 'success',
        text: t.projects.changeSubmittedToast,
      });
      onRefresh();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not submit change request.');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewChange = async (
    projectId: string,
    requestId: string,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    setBusyKey(`chg-${requestId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/projects/${projectId}/change-requests/${requestId}/review`, {
        method: 'POST',
        body: {
          decision,
          reviewNotes: decision === 'REJECT' ? rejectChangeNote.trim() : undefined,
        },
      });
      setRejectChangeId(null);
      setRejectChangeNote('');
      setBanner({
        type: 'success',
        text:
          decision === 'APPROVE'
            ? t.governance.changeApprovedToast
            : t.governance.changeRejectedToast,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not review change request.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLifecycleStatus = async (projectId: string, status: 'IN_PROGRESS' | 'COMPLETED') => {
    setBusyKey(`life-${projectId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/projects/${projectId}/lifecycle-status`, {
        method: 'POST',
        body: { status },
      });
      setBanner({
        type: 'success',
        text: t.projects.lifecycleUpdatedToast,
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update project status.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAskDoubt = async (projectId: string) => {
    const question = (doubtDraftByProject[projectId] || '').trim();
    if (question.length < 5) return;
    setBusyKey(`doubt-ask-${projectId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/projects/${projectId}/doubts`, {
        method: 'POST',
        body: { question },
      });
      setDoubtDraftByProject((prev) => ({ ...prev, [projectId]: '' }));
      setBanner({ type: 'success', text: t.projects.doubtPostedToast });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not post doubt.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAnswerDoubt = async (projectId: string, doubtId: string) => {
    const answer = (answerDraftByDoubt[doubtId] || '').trim();
    if (answer.length < 3) return;
    setBusyKey(`doubt-ans-${doubtId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/projects/${projectId}/doubts/${doubtId}/answer`, {
        method: 'POST',
        body: { answer },
      });
      setAnswerDraftByDoubt((prev) => ({ ...prev, [doubtId]: '' }));
      setBanner({ type: 'success', text: t.projects.doubtAnsweredToast });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not post answer.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitFieldEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventProject) return;
    setSavingEvent(true);
    setModalError(null);
    try {
      let photoPayload: {
        fileName: string;
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        base64Data: string;
        caption?: string;
      } | null = null;

      if (eventPhotoFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(eventPhotoFile.type)) {
          throw new Error('Only JPEG, PNG, or WebP images are supported.');
        }
        if (eventPhotoFile.size > 5 * 1024 * 1024) {
          throw new Error('Image must be 5 MB or smaller.');
        }
        const base64Data = await readFileAsBase64(eventPhotoFile);
        photoPayload = {
          fileName: eventPhotoFile.name,
          mimeType: eventPhotoFile.type as 'image/jpeg' | 'image/png' | 'image/webp',
          base64Data,
          caption: eventPhotoCaption.trim() || eventTitle.trim(),
        };
      }

      await apiFetch(`/api/projects/${eventProject.id}/field-events`, {
        method: 'POST',
        body: {
          eventType,
          title: eventTitle.trim(),
          notes: eventNotes.trim(),
          severity: eventType === 'FIELD_VISIT' ? 'LOW' : eventSeverity,
          locationNote: eventLocationNote.trim() || null,
          eventDate: eventDate || null,
          photo: photoPayload,
        },
      });

      const targetId = eventProject.id;
      setEventProject(null);
      setEventTitle('');
      setEventNotes('');
      setEventLocationNote('');
      setEventPhotoFile(null);
      setEventPhotoCaption('');
      setOpenTabs((prev) => ({ ...prev, [targetId]: 'field' }));
      setBanner({
        type: 'success',
        text: t.projects.eventSavedToast,
      });
      onRefresh();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not save record.');
    } finally {
      setSavingEvent(false);
    }
  };

  const handleFieldEventStatus = async (
    projectId: string,
    eventId: string,
    status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'
  ) => {
    setBusyKey(`evt-${eventId}`);
    try {
      await apiFetch(`/api/projects/${projectId}/field-events/${eventId}`, {
        method: 'PATCH',
        body: { status },
      });
      onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update status.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUploadStandalonePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadPhotoProject || !photoFile) return;
    setUploadingPhoto(true);
    setModalError(null);
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photoFile.type)) {
        throw new Error('Only JPEG, PNG, or WebP images are supported.');
      }
      if (photoFile.size > 5 * 1024 * 1024) {
        throw new Error('Image must be 5 MB or smaller.');
      }
      const base64Data = await readFileAsBase64(photoFile);
      await apiFetch(`/api/projects/${uploadPhotoProject.id}/attachments`, {
        method: 'POST',
        body: {
          fileName: photoFile.name,
          mimeType: photoFile.type,
          base64Data,
          caption: photoCaption.trim() || photoFile.name,
        },
      });
      const targetId = uploadPhotoProject.id;
      setUploadPhotoProject(null);
      setPhotoFile(null);
      setPhotoCaption('');
      setOpenTabs((prev) => ({ ...prev, [targetId]: 'photos' }));
      setBanner({ type: 'success', text: t.projects.photoUploadedToast });
      onRefresh();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not upload photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const toggleProjectTab = (projectId: string, tab: ProjectSectionTab) => {
    setOpenTabs((prev) => ({
      ...prev,
      [projectId]: prev[projectId] === tab ? null : tab,
    }));
  };

  const statusTone = (status: string) => {
    if (status === 'COMPLETED') return 'text-blue-700 font-semibold';
    if (status === 'IN_PROGRESS') return 'text-indigo-700 font-semibold';
    if (status === 'VERIFIED') return 'text-emerald-700 font-semibold';
    if (status === 'REJECTED') return 'text-red-700 font-semibold';
    if (status === 'SUBMITTED') return 'text-amber-700 font-semibold';
    return 'text-slate-700 font-medium';
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-rose-200/80 bg-white p-6 text-sm text-slate-600 shadow-xs">
        {t.common.loading}
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Multi-Condition Filter, Create New Project & Multi-Format Export Toolbar */}
      <section className="space-y-3 rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-3.5 shadow-xs sm:p-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.projects.searchPlaceholder}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-rose-700 focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex items-center gap-2">
              {canCreateNewProject && (
                <button
                  type="button"
                  onClick={openCreateProjectModal}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-800 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-900 whitespace-nowrap shrink-0 sm:min-h-[42px] sm:flex-initial"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t.projects.newProjectBtn}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAdvancedFilters((v) => !v)}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 sm:min-h-[42px] sm:flex-initial ${
                  showAdvancedFilters || hasAnyActiveFilter
                    ? 'border-rose-300 bg-rose-50 text-rose-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {showAdvancedFilters ? t.projects.hideFilters : t.projects.moreFilters}
                </span>
                {hasAnyActiveFilter && <span className="font-mono">({filtered.length})</span>}
              </button>
            </div>

            {/* Multi-format Filtered Export Controls */}
            <div className="grid w-full grid-cols-4 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 sm:flex sm:w-auto">
              <span className="hidden px-1.5 text-[11px] font-medium text-slate-500 sm:inline">
                {t.projects.exportFilteredLabel}
              </span>
              {(['PDF', 'DOCX', 'XLSX', 'CSV'] as DocumentFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={exportingFormat !== null || filtered.length === 0}
                  onClick={() => handleFilteredExport(fmt)}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-md border border-transparent bg-white px-2 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:border-rose-300 hover:text-rose-900 disabled:opacity-40 whitespace-nowrap shrink-0 sm:min-h-[34px] sm:px-2.5"
                >
                  {fmt === 'XLSX' || fmt === 'CSV' ? (
                    <FileSpreadsheet className="h-3 w-3 shrink-0 text-emerald-700" />
                  ) : fmt === 'DOCX' ? (
                    <FileText className="h-3 w-3 shrink-0 text-blue-700" />
                  ) : (
                    <Download className="h-3 w-3 shrink-0 text-rose-700" />
                  )}
                  <span>{exportingFormat === fmt ? '...' : fmt}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Status Quick Tabs (single-row horizontal scroll on mobile, wrapped on sm+) */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 sm:flex-wrap">
            {['ALL', 'SUBMITTED', 'VERIFIED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[36px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:min-h-[34px] ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {labelOf(STATUS_LABELS, st, language)}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 text-xs text-slate-500 sm:justify-end">
            <span className="font-mono tabular-nums">
              {t.projects.showingPrefix} {filtered.length} {t.projects.ofLabel} {projects.length}{' '}
              {t.projects.projectsLabel}
            </span>
            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="font-medium text-rose-800 hover:underline"
              >
                {t.projects.clearFilters}
              </button>
            )}
          </div>
        </div>

        {/* Multi-Condition Address, Category, Priority & Monitoring Filters */}
        {showAdvancedFilters && (
          <div className="border-t border-slate-200 pt-3 space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.projects.categoryLabel}
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allCategories}</option>
                  {filterOptions.categories.map((c) => (
                    <option key={c} value={c}>
                      {labelOf(CATEGORY_LABELS, c, language)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.projects.priority}
                </label>
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allPriorities}</option>
                  {['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((pr) => (
                    <option key={pr} value={pr}>
                      {labelOf(PRIORITY_LABELS, pr, language)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.address.province}
                </label>
                <select
                  value={provinceFilter}
                  onChange={(e) => setProvinceFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allProvinces}</option>
                  {filterOptions.provinces.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.address.district}
                </label>
                <select
                  value={districtFilter}
                  onChange={(e) => setDistrictFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allDistricts}</option>
                  {filterOptions.districts.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.address.dsDivision}
                </label>
                <select
                  value={dsFilter}
                  onChange={(e) => setDsFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allDsDivisions}</option>
                  {filterOptions.dsDivisions.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.address.vaddaram}
                </label>
                <select
                  value={vaddaramFilter}
                  onChange={(e) => setVaddaramFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allVaddarams}</option>
                  {filterOptions.vaddarams.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {t.address.gsDivision}
                </label>
                <select
                  value={gsFilter}
                  onChange={(e) => setGsFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                >
                  <option value="ALL">{t.projects.allGsDivisions}</option>
                  {filterOptions.gsDivisions.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={onlyPendingChange}
                  onChange={(e) => setOnlyPendingChange(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-rose-800"
                />
                <span>{t.projects.filterPendingChange}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={onlyOpenDamage}
                  onChange={(e) => setOnlyOpenDamage(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-rose-800"
                />
                <span>{t.projects.filterOpenDamage}</span>
              </label>
            </div>
          </div>
        )}
      </section>

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
            banner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-medium underline"
          >
            ×
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-rose-200/80 bg-white p-8 text-center shadow-xs">
          <Filter className="mx-auto h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-800">
            {t.projects.noProjectsMatch}
          </p>
          {hasAnyActiveFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="mt-3 min-h-[38px] rounded-lg border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t.projects.clearFilters}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((p) => {
            const vaddaramName = localizedUnit(
              p.vaddaraNameEn,
              p.vaddaraNameTa,
              p.vaddaraNameSi,
              language,
              t.address.notSpecified
            );
            const dsDivisionName = localizedUnit(
              p.dsDivisionNameEn,
              p.dsDivisionNameTa,
              p.dsDivisionNameSi,
              language,
              t.address.notSpecified
            );
            const districtName = localizedUnit(
              p.districtNameEn,
              p.districtNameTa,
              p.districtNameSi,
              language,
              t.address.notSpecified
            );
            const provinceName = localizedUnit(
              p.provinceNameEn,
              p.provinceNameTa,
              p.provinceNameSi,
              language,
              t.address.notSpecified
            );

            const pendingChanges = (p.changeRequests || []).filter((c) => c.status === 'PENDING');
            const doubts = p.doubts || [];
            const openDoubtsCount = doubts.filter((d) => d.status === 'OPEN').length;
            const fieldEvents = p.fieldEvents || [];
            const openDamageCount = fieldEvents.filter(
              (e) => e.eventType === 'DAMAGE_REPORT' && e.status !== 'RESOLVED'
            ).length;
            const photos = p.attachments || [];
            const activeSection = openTabs[p.id] ?? null;
            const approver = canApproveChange(p);

            return (
              <article key={p.id} className="rounded-xl border border-rose-200 bg-white p-4 shadow-sm sm:p-6">
                {/* Card Header */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{p.title}</h2>
                      {p.sourceLanguage && p.sourceLanguage !== language && (
                        <span className="inline-flex items-center gap-1 rounded border border-rose-200/80 bg-rose-50/70 px-1.5 py-0.5 text-[11px] font-medium text-rose-900">
                          <Globe className="h-3 w-3 text-rose-700" />
                          {SOURCE_LANG_LABELS[p.sourceLanguage][language]}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className={statusTone(p.status)}>
                        {labelOf(STATUS_LABELS, p.status, language)}
                      </span>
                      {p.completedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700">
                            {t.projects.completedOn}{' '}
                            {new Date(p.completedAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{labelOf(CATEGORY_LABELS, p.category, language)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t.governance.submittedBy} {p.submitterName}
                      </span>
                      {p.isDemo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">{t.common.demoTag}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {approver && p.status === 'VERIFIED' && (
                      <button
                        type="button"
                        disabled={busyKey === `life-${p.id}`}
                        onClick={() => handleLifecycleStatus(p.id, 'COMPLETED')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 text-xs font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t.projects.markCompleted}
                      </button>
                    )}
                    {canRequestChange(p) && (
                      <button
                        type="button"
                        onClick={() => openChangeRequestModal(p)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/40 px-3 text-xs font-medium text-rose-900 hover:border-rose-300 hover:bg-rose-50 whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="h-3.5 w-3.5 text-rose-700" />
                        {t.projects.requestUpdate}
                      </button>
                    )}
                  </div>
                </div>

                {/* Structured 5-Level Sri Lankan Address Block */}
                <div className="mt-3.5 rounded-lg border border-rose-200/75 bg-rose-50/35 p-3.5">
                  <div className="flex items-start gap-2 text-xs text-slate-700">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-700" />
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900">{p.locationDescription}</span>
                      {p.landmark && <span className="text-slate-500"> · {p.landmark}</span>}
                    </div>
                  </div>
                  <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-rose-200/60 pt-2.5 text-xs sm:grid-cols-5">
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.vaddaram}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">{vaddaramName}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.gsDivision}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {p.gsDivision || (
                          <span className="font-normal text-slate-400">{t.address.notSpecified}</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.dsDivision}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">{dsDivisionName}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.district}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">{districtName}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.province}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">{provinceName}</dd>
                    </div>
                  </dl>

                  {(() => {
                    const savedSources = Array.isArray(p.technicalAttributes?.verifiedMapsSources)
                      ? (p.technicalAttributes.verifiedMapsSources as GroundingSourceDTO[])
                      : [];
                    const savedSummary =
                      typeof p.technicalAttributes?.verifiedMapsSummary === 'string'
                        ? p.technicalAttributes.verifiedMapsSummary
                        : '';
                    const liveLookup = mapsLookupByProject[p.id];
                    const activeSources = liveLookup ? liveLookup.sources : savedSources;
                    const activeSummary = liveLookup ? liveLookup.replyText : savedSummary;

                    return (
                      <>
                        {(activeSummary || activeSources.length > 0) ? (
                          <div className="mt-2.5 space-y-1.5 border-t border-rose-200/60 pt-2.5 text-xs text-slate-700">
                            {activeSummary && (
                              <p className="whitespace-pre-wrap leading-relaxed">{activeSummary}</p>
                            )}
                            {activeSources.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {activeSources.map((src) => (
                                  <a
                                    key={src.uri}
                                    href={src.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-900 hover:bg-rose-50"
                                  >
                                    <MapPin className="h-3 w-3 shrink-0 text-rose-700" />
                                    <span>{src.title}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="mt-2 border-t border-rose-200/60 pt-2">
                            <button
                              type="button"
                              disabled={mapsLookupLoadingId === p.id}
                              onClick={() =>
                                void handleVerifyLocationOnMaps(p, {
                                  vaddaramName,
                                  dsDivisionName,
                                  districtName,
                                  provinceName,
                                })
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-rose-800 hover:text-rose-950 hover:underline disabled:opacity-50"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              <span>
                                {mapsLookupLoadingId === p.id
                                  ? language === 'ta'
                                    ? 'இட விவரங்களைப் பெறுகிறது...'
                                    : language === 'si'
                                    ? 'ස්ථාන විස්තර ලබා ගනිමින්...'
                                    : 'Loading map references...'
                                  : language === 'ta'
                                  ? 'Google Maps இட இணைப்புகளைக் காட்டு'
                                  : language === 'si'
                                  ? 'Google Maps ස්ථාන සබැඳි පෙන්වන්න'
                                  : 'Show Google Maps references'}
                              </span>
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                {/* Pending Change Approval Requests Banner */}
                {pendingChanges.length > 0 && (
                  <div className="mt-3.5 space-y-2.5 rounded-lg border border-amber-300 bg-amber-50/80 p-3.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                      <span>
                        {pendingChanges.length} {t.projects.pendingChangesBanner}
                      </span>
                    </div>
                    {pendingChanges.map((cr: ProjectChangeRequestDTO) => (
                      <div
                        key={cr.id}
                        className="rounded-lg border border-amber-200 bg-white p-3 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                          <span>
                            {t.governance.requestedBy}{' '}
                            <strong className="text-slate-900">{cr.requestedByName}</strong>
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {new Date(cr.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-slate-800">
                          <span className="font-medium text-slate-600">
                            {t.governance.changeReason}:{' '}
                          </span>
                          {cr.reason}
                        </div>
                        <div className="divide-y divide-slate-100 rounded border border-slate-100 bg-slate-50/70">
                          {Object.entries(cr.proposedChanges).map(([field, nextVal]) => (
                            <div key={field} className="grid grid-cols-1 gap-1 px-2.5 py-1.5 sm:grid-cols-3">
                              <div className="font-medium text-slate-600">
                                {labelOf(CHANGE_FIELD_LABELS_I18N, field, language, field)}
                              </div>
                              <div className="text-slate-500 line-through">
                                {String(cr.previousSnapshot[field] ?? '—')}
                              </div>
                              <div className="font-medium text-emerald-800">
                                → {String(nextVal ?? '—')}
                              </div>
                            </div>
                          ))}
                        </div>

                        {approver && (
                          <div className="pt-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busyKey === `chg-${cr.id}`}
                                onClick={() => handleReviewChange(p.id, cr.id, 'APPROVE')}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {t.governance.approveApplyChange}
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `chg-${cr.id}`}
                                onClick={() => {
                                  setRejectChangeId(rejectChangeId === cr.id ? null : cr.id);
                                  setRejectChangeNote('');
                                }}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                {t.governance.rejectChange}
                              </button>
                            </div>
                            {rejectChangeId === cr.id && (
                              <div className="flex flex-col gap-2 sm:flex-row">
                                <input
                                  type="text"
                                  value={rejectChangeNote}
                                  onChange={(e) => setRejectChangeNote(e.target.value)}
                                  placeholder={t.governance.rejectChangePlaceholder}
                                  className="min-h-[36px] flex-1 rounded-lg border border-slate-300 px-3 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={rejectChangeNote.trim().length < 5 || busyKey === `chg-${cr.id}`}
                                  onClick={() => handleReviewChange(p.id, cr.id, 'REJECT')}
                                  className="min-h-[36px] rounded-lg bg-red-700 px-3 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                                >
                                  {t.governance.confirmRejectChange}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-medium text-slate-500">
                      {t.projects.existingProblem}
                    </div>
                    <p className="mt-1 leading-relaxed text-slate-800">{p.existingProblem}</p>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500">
                      {t.projects.proposedSolution}
                    </div>
                    <p className="mt-1 leading-relaxed text-slate-800">{p.proposedSolution}</p>
                  </div>
                </div>

                {/* Separated Priority, Readiness, and Indicative Costing */}
                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-rose-100 pt-4 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-500">{t.projects.priorityLabel}</span>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {p.latestPriority?.communityPriority
                        ? labelOf(PRIORITY_LABELS, p.latestPriority.communityPriority, language)
                        : t.projects.unrated}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.projects.readiness}</span>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {p.latestPriority?.proposalReadiness
                        ? labelOf(READINESS_LABELS, p.latestPriority.proposalReadiness, language)
                        : t.projects.pending}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {p.latestCostEstimate?.estimateType === 'OFFICIAL_GOVERNMENT'
                        ? t.projects.officialCost
                        : t.projects.indicativeCost}
                    </span>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {p.latestCostEstimate
                        ? `LKR ${p.latestCostEstimate.amountLkr.toLocaleString()}`
                        : t.address.notSpecified}
                    </div>
                    {p.latestCostEstimate?.estimateType === 'AI_INDICATIVE' && (
                      <p className="mt-0.5 text-[11px] text-amber-800">
                        {t.governance.indicativeCostWarning}
                      </p>
                    )}
                  </div>
                </div>

                {p.verificationHistory.length > 0 && (
                  <div className="mt-3 border-t border-rose-100 pt-3 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">
                      {t.projects.verificationHistory}:{' '}
                    </span>
                    {labelOf(STATUS_LABELS, p.verificationHistory[0].decision, language)} —{' '}
                    {p.verificationHistory[0].decidedByName}
                    {p.verificationHistory[0].isAlternatePresident
                      ? ` (${t.projects.alternatePresident})`
                      : ''}
                    {p.verificationHistory[0].reason ? ` — ${p.verificationHistory[0].reason}` : ''}
                  </div>
                )}

                {/* Interactive Project Workspace Bar: Doubts Q&A · Field Visits / Maintenance / Damage · Photos */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-rose-200/70 pt-3.5">
                  <button
                    type="button"
                    onClick={() => toggleProjectTab(p.id, 'doubts')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      activeSection === 'doubts'
                        ? 'border-rose-400 bg-rose-50 text-rose-900 shadow-2xs'
                        : 'border-rose-200/80 bg-rose-50/35 text-slate-800 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-900'
                    }`}
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-rose-700" />
                    <span>
                      {t.projects.tabDoubts} ({doubts.length})
                    </span>
                    {openDoubtsCount > 0 && (
                      <span className="font-semibold text-amber-700">
                        · {openDoubtsCount} {labelOf(STATUS_LABELS, 'OPEN', language)}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleProjectTab(p.id, 'field')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      activeSection === 'field'
                        ? 'border-rose-400 bg-rose-50 text-rose-900 shadow-2xs'
                        : 'border-rose-200/80 bg-rose-50/35 text-slate-800 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-900'
                    }`}
                  >
                    <Wrench className="h-3.5 w-3.5 text-rose-700" />
                    <span>
                      {t.projects.tabFieldEvents} ({fieldEvents.length})
                    </span>
                    {openDamageCount > 0 && (
                      <span className="font-semibold text-red-700">
                        · {openDamageCount} {labelOf(EVENT_TYPE_LABELS, 'DAMAGE_REPORT', language)}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleProjectTab(p.id, 'photos')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      activeSection === 'photos'
                        ? 'border-rose-400 bg-rose-50 text-rose-900 shadow-2xs'
                        : 'border-rose-200/80 bg-rose-50/35 text-slate-800 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-900'
                    }`}
                  >
                    <Camera className="h-3.5 w-3.5 text-rose-700" />
                    <span>
                      {t.projects.tabPhotos} ({photos.length})
                    </span>
                  </button>
                </div>

                {/* EXPANDED SECTION 1: PROJECT DOUBTS & CLARIFICATIONS */}
                {activeSection === 'doubts' && (
                  <div className="mt-3 rounded-lg border border-rose-200/75 bg-rose-50/35 p-4 space-y-3">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={doubtDraftByProject[p.id] || ''}
                        onChange={(e) =>
                          setDoubtDraftByProject((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder={t.projects.askDoubtPlaceholder}
                        className="min-h-[40px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={
                          busyKey === `doubt-ask-${p.id}` ||
                          (doubtDraftByProject[p.id] || '').trim().length < 5
                        }
                        onClick={() => handleAskDoubt(p.id)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {t.projects.postDoubt}
                      </button>
                    </div>

                    {doubts.length === 0 ? (
                      <p className="text-xs text-slate-500">{t.projects.doubtsEmpty}</p>
                    ) : (
                      <div className="space-y-2.5">
                        {doubts.map((d) => (
                          <div
                            key={d.id}
                            className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-medium text-slate-900">Q: {d.question}</div>
                              <span
                                className={`shrink-0 font-semibold ${
                                  d.status === 'ANSWERED' ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {labelOf(STATUS_LABELS, d.status, language)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {t.projects.askedBy} {d.askedByName} ·{' '}
                              {new Date(d.createdAt).toLocaleDateString()}
                            </div>

                            {d.answer ? (
                              <div className="rounded-md border border-emerald-100 bg-emerald-50/70 p-2.5 text-slate-800">
                                <div className="font-medium text-emerald-950">A: {d.answer}</div>
                                <div className="mt-1 text-[11px] text-emerald-800/80">
                                  {t.projects.answeredBy} {d.answeredByName}
                                  {d.answeredAt
                                    ? ` · ${new Date(d.answeredAt).toLocaleDateString()}`
                                    : ''}
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                                <input
                                  type="text"
                                  value={answerDraftByDoubt[d.id] || ''}
                                  onChange={(e) =>
                                    setAnswerDraftByDoubt((prev) => ({
                                      ...prev,
                                      [d.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={t.projects.answerPlaceholder}
                                  className="min-h-[36px] flex-1 rounded-lg border border-slate-300 px-3 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    busyKey === `doubt-ans-${d.id}` ||
                                    (answerDraftByDoubt[d.id] || '').trim().length < 3
                                  }
                                  onClick={() => handleAnswerDoubt(p.id, d.id)}
                                  className="min-h-[36px] rounded-lg bg-rose-800 px-3 text-xs font-semibold text-white hover:bg-rose-900 disabled:opacity-40"
                                >
                                  {t.projects.submitAnswer}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* EXPANDED SECTION 2: FIELD VISITS, MAINTENANCE & DAMAGE REPORTS */}
                {activeSection === 'field' && (
                  <div className="mt-3 rounded-lg border border-rose-200/75 bg-rose-50/35 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-600">{t.projects.eventModalTitle}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['FIELD_VISIT', 'MAINTENANCE', 'DAMAGE_REPORT'] as const).map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => {
                              setEventProject(p);
                              setEventType(type);
                              setEventTitle('');
                              setEventNotes('');
                              setEventSeverity(type === 'DAMAGE_REPORT' ? 'HIGH' : 'MEDIUM');
                              setEventLocationNote('');
                              setEventPhotoFile(null);
                              setEventPhotoCaption('');
                              setModalError(null);
                            }}
                            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                              type === 'DAMAGE_REPORT'
                                ? 'border-red-300 bg-white text-red-700 hover:bg-red-50'
                                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                            }`}
                          >
                            {type === 'FIELD_VISIT' ? (
                              <ClipboardCheck className="h-3.5 w-3.5 text-blue-700" />
                            ) : type === 'MAINTENANCE' ? (
                              <Wrench className="h-3.5 w-3.5 text-amber-700" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-red-700" />
                            )}
                            <span>{labelOf(EVENT_TYPE_LABELS, type, language)}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {fieldEvents.length === 0 ? (
                      <p className="text-xs text-slate-500">{t.projects.fieldEventsEmpty}</p>
                    ) : (
                      <div className="space-y-2.5">
                        {fieldEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-2"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`font-semibold ${
                                      ev.eventType === 'DAMAGE_REPORT'
                                        ? 'text-red-700'
                                        : ev.eventType === 'MAINTENANCE'
                                        ? 'text-amber-800'
                                        : 'text-blue-800'
                                    }`}
                                  >
                                    {labelOf(EVENT_TYPE_LABELS, ev.eventType, language)}
                                  </span>
                                  {ev.severity && (
                                    <>
                                      <span className="text-slate-300">·</span>
                                      <span className="font-medium text-slate-600">
                                        {t.projects.eventSeverityLabel}:{' '}
                                        {labelOf(SEVERITY_LABELS, ev.severity, language)}
                                      </span>
                                    </>
                                  )}
                                  <span className="text-slate-300">·</span>
                                  <span className="font-semibold text-slate-800">
                                    {labelOf(STATUS_LABELS, ev.status, language)}
                                  </span>
                                </div>
                                <div className="mt-1 text-sm font-semibold text-slate-900">
                                  {ev.title}
                                </div>
                              </div>

                              {approver && ev.eventType !== 'FIELD_VISIT' && ev.status !== 'RESOLVED' && (
                                <div className="flex items-center gap-1.5">
                                  {ev.status === 'OPEN' && (
                                    <button
                                      type="button"
                                      disabled={busyKey === `evt-${ev.id}`}
                                      onClick={() => handleFieldEventStatus(p.id, ev.id, 'IN_PROGRESS')}
                                      className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      {t.projects.markEventInProgress}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyKey === `evt-${ev.id}`}
                                    onClick={() => handleFieldEventStatus(p.id, ev.id, 'RESOLVED')}
                                    className="min-h-[32px] rounded-md bg-emerald-700 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                                  >
                                    {t.projects.markResolved}
                                  </button>
                                </div>
                              )}
                            </div>

                            <p className="leading-relaxed text-slate-700">{ev.notes}</p>
                            <div className="text-[11px] text-slate-500">
                              {ev.recordedByName} · {new Date(ev.eventDate).toLocaleDateString()}
                              {ev.locationNote ? ` · ${ev.locationNote}` : ''}
                            </div>

                            {ev.photos && ev.photos.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {ev.photos.map((ph) => (
                                  <ProjectPhotoThumb key={ph.id} photo={ph} compact />
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* EXPANDED SECTION 3: PROJECT PHOTO EVIDENCE GALLERY & UPLOAD */}
                {activeSection === 'photos' && (
                  <div className="mt-3 rounded-lg border border-rose-200/75 bg-rose-50/35 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-600">{t.projects.selectImageLabel}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setUploadPhotoProject(p);
                          setPhotoFile(null);
                          setPhotoCaption('');
                          setModalError(null);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-rose-800 px-3 text-xs font-semibold text-white hover:bg-rose-900"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {t.projects.uploadPhotoBtn}
                      </button>
                    </div>

                    {photos.length === 0 ? (
                      <p className="text-xs text-slate-500">{t.projects.photosEmpty}</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                        {photos.map((ph) => (
                          <ProjectPhotoThumb key={ph.id} photo={ph} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* MODAL 0: CREATE NEW PROJECT IN TAMIL, SINHALA, OR ENGLISH (AUTO-TRANSLATED TO ALL 3) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-t-3xl border border-rose-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[90vh] sm:rounded-xl sm:p-6">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {t.projects.newProjectTitle}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">{t.projects.newProjectHint}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                {modalError}
              </div>
            )}

            <form onSubmit={handleCreateProject} className="mt-4 space-y-4">
              {submittableAssignments.length > 1 && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.address.vaddaram}
                  </label>
                  <select
                    required
                    value={newVaddaraId}
                    onChange={(e) => setNewVaddaraId(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    {submittableAssignments.map((a) => (
                      <option key={a.assignmentId} value={a.geographicUnitId || ''}>
                        {localizedUnit(
                          a.geographicUnitNameEn,
                          a.geographicUnitNameTa,
                          a.geographicUnitNameSi,
                          language,
                          a.geographicUnitCode || ''
                        )}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.projectTitleLabel}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={newTitle}
                  onChange={(e) => {
                    setNewTitle(e.target.value);
                    if (duplicateMatches.length > 0) setDuplicateMatches([]);
                  }}
                  placeholder={t.projects.projectTitlePlaceholder}
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.categoryLabel}
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    {ALL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {labelOf(CATEGORY_LABELS, c, language)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.priorityLabel}
                  </label>
                  <select
                    value={newPriority}
                    onChange={(e) =>
                      setNewPriority(e.target.value as 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW')
                    }
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    {(['URGENT', 'HIGH', 'MEDIUM', 'LOW'] as const).map((pr) => (
                      <option key={pr} value={pr}>
                        {labelOf(PRIORITY_LABELS, pr, language)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.projectTypeLabel}
                  </label>
                  <input
                    type="text"
                    value={newProjectType}
                    onChange={(e) => setNewProjectType(e.target.value)}
                    placeholder={t.projects.projectTypePlaceholder}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-800">{t.address.heading}</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {t.address.streetLocation}
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newLocation}
                      onChange={(e) => {
                        setNewLocation(e.target.value);
                        if (duplicateMatches.length > 0) setDuplicateMatches([]);
                      }}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {t.address.gsDivision}
                    </label>
                    <input
                      type="text"
                      value={newGsDivision}
                      onChange={(e) => {
                        setNewGsDivision(e.target.value);
                        if (duplicateMatches.length > 0) setDuplicateMatches([]);
                      }}
                      placeholder={t.address.gsPlaceholder}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.address.landmark}
                  </label>
                  <input
                    type="text"
                    value={newLandmark}
                    onChange={(e) => setNewLandmark(e.target.value)}
                    placeholder={t.address.landmarkPlaceholder}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.beneficiariesLabel}
                  </label>
                  <input
                    type="text"
                    value={newBeneficiaries}
                    onChange={(e) => setNewBeneficiaries(e.target.value)}
                    placeholder={t.projects.beneficiariesPlaceholder}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.householdsLabel}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={newHouseholds}
                    onChange={(e) => setNewHouseholds(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.existingProblem}
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  value={newProblem}
                  onChange={(e) => setNewProblem(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.proposedSolution}
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  value={newSolution}
                  onChange={(e) => setNewSolution(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>

              {duplicateMatches.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                    <div>
                      <h4 className="text-sm font-semibold text-amber-950">
                        {t.duplicateCheck.heading}
                      </h4>
                      <p className="mt-0.5 text-xs text-amber-900">
                        {t.duplicateCheck.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {duplicateMatches.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-lg border border-amber-200 bg-white p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{m.title}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                              {m.similarityScore}
                              {t.duplicateCheck.similaritySuffix}
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                              {labelOf(STATUS_LABELS, m.status, language)}
                            </span>
                          </div>
                        </div>
                        <p className="mt-1 text-slate-600">
                          {m.locationDescription}
                          {m.gsDivision ? ` · ${t.address.gsDivision}: ${m.gsDivision}` : ''}
                          {m.vaddaraName ? ` · ${m.vaddaraName}` : ''}
                        </p>
                        <p className="mt-1 text-amber-900">{m.reason}</p>
                        <div className="mt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowCreateModal(false);
                              setDuplicateMatches([]);
                              setStatusFilter('ALL');
                              setCategoryFilter('ALL');
                              setPriorityFilter('ALL');
                              setSearch(m.title);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                          >
                            {t.duplicateCheck.viewExisting}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDuplicateMatches([]);
                        setShowCreateModal(false);
                      }}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      disabled={creatingProject}
                      onClick={() => submitCreateProject(true)}
                      className="min-h-[40px] rounded-lg bg-amber-700 px-4 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                    >
                      {creatingProject ? t.duplicateCheck.submitting : t.duplicateCheck.confirmSeparate}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDuplicateMatches([]);
                    setShowCreateModal(false);
                  }}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[42px] sm:flex-initial"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={creatingProject}
                  className="min-h-[44px] flex-1 rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[42px] sm:flex-initial"
                >
                  {creatingProject ? t.projects.creatingProject : t.projects.createProjectSubmit}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 1: REQUEST UPDATE (CHANGE APPROVAL WORKFLOW) */}
      {editingProject && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl border border-rose-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[90vh] sm:rounded-xl sm:p-6">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {t.projects.changeModalTitle}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">{t.projects.changeModalHint}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSubmitChangeRequest} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.projectTitleLabel}
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>

              {/* Structured 5-Level Address Section */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-800">{t.address.heading}</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {t.address.streetLocation}
                    </label>
                    <input
                      type="text"
                      required
                      value={editLocation}
                      onChange={(e) => setEditLocation(e.target.value)}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      {t.address.gsDivision}
                    </label>
                    <input
                      type="text"
                      value={editGsDivision}
                      onChange={(e) => setEditGsDivision(e.target.value)}
                      placeholder={t.address.gsPlaceholder}
                      className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.address.landmark}
                  </label>
                  <input
                    type="text"
                    value={editLandmark}
                    onChange={(e) => setEditLandmark(e.target.value)}
                    placeholder={t.address.landmarkPlaceholder}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5 border-t border-slate-200 pt-2.5 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] text-slate-500">{t.address.vaddaram}</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {localizedUnit(
                        editingProject.vaddaraNameEn,
                        editingProject.vaddaraNameTa,
                        editingProject.vaddaraNameSi,
                        language,
                        t.address.notSpecified
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t.address.dsDivision}</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {localizedUnit(
                        editingProject.dsDivisionNameEn,
                        editingProject.dsDivisionNameTa,
                        editingProject.dsDivisionNameSi,
                        language,
                        t.address.notSpecified
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t.address.district}</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {localizedUnit(
                        editingProject.districtNameEn,
                        editingProject.districtNameTa,
                        editingProject.districtNameSi,
                        language,
                        t.address.notSpecified
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t.address.province}</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {localizedUnit(
                        editingProject.provinceNameEn,
                        editingProject.provinceNameTa,
                        editingProject.provinceNameSi,
                        language,
                        t.address.notSpecified
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.beneficiaries}
                  </label>
                  <input
                    type="text"
                    value={editBeneficiaries}
                    onChange={(e) => setEditBeneficiaries(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.householdsLabel}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editHouseholds}
                    onChange={(e) => setEditHouseholds(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.existingProblem}
                </label>
                <textarea
                  rows={2}
                  required
                  value={editProblem}
                  onChange={(e) => setEditProblem(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.proposedSolution}
                </label>
                <textarea
                  rows={2}
                  required
                  value={editSolution}
                  onChange={(e) => setEditSolution(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-rose-900">
                  {t.projects.reasonForChange}
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  value={changeReason}
                  onChange={(e) => setChangeReason(e.target.value)}
                  placeholder={t.projects.reasonForChangePlaceholder}
                  className="w-full rounded-lg border border-rose-300 bg-rose-50/30 p-2.5 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[42px] sm:flex-initial"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] flex-1 rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[42px] sm:flex-initial"
                >
                  {saving ? t.projects.submittingChange : t.projects.submitForApproval}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: LOG FIELD VISIT / MAINTENANCE / DAMAGE REPORT (WITH OPTIONAL PHOTO) */}
      {eventProject && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-rose-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[90vh] sm:rounded-xl sm:p-6">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {labelOf(EVENT_TYPE_LABELS, eventType, language)}
                </h3>
                <p className="mt-0.5 truncate text-xs text-slate-500">{eventProject.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setEventProject(null)}
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSubmitFieldEvent} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.eventTypeLabel}
                  </label>
                  <select
                    value={eventType}
                    onChange={(e) =>
                      setEventType(e.target.value as 'FIELD_VISIT' | 'MAINTENANCE' | 'DAMAGE_REPORT')
                    }
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="FIELD_VISIT">
                      {labelOf(EVENT_TYPE_LABELS, 'FIELD_VISIT', language)}
                    </option>
                    <option value="MAINTENANCE">
                      {labelOf(EVENT_TYPE_LABELS, 'MAINTENANCE', language)}
                    </option>
                    <option value="DAMAGE_REPORT">
                      {labelOf(EVENT_TYPE_LABELS, 'DAMAGE_REPORT', language)}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.eventDateLabel}
                  </label>
                  <input
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              {eventType !== 'FIELD_VISIT' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.projects.eventSeverityLabel}
                  </label>
                  <select
                    value={eventSeverity}
                    onChange={(e) =>
                      setEventSeverity(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')
                    }
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((sev) => (
                      <option key={sev} value={sev}>
                        {labelOf(SEVERITY_LABELS, sev, language)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.eventTitleLabel}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder={t.projects.eventTitlePlaceholder}
                  className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.eventNotesLabel}
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={eventNotes}
                  onChange={(e) => setEventNotes(e.target.value)}
                  placeholder={t.projects.eventNotesPlaceholder}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.eventLocationLabel}
                </label>
                <input
                  type="text"
                  value={eventLocationNote}
                  onChange={(e) => setEventLocationNote(e.target.value)}
                  placeholder={t.address.landmarkPlaceholder}
                  className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  {t.projects.eventAttachPhoto}
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setEventPhotoFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-200 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-300"
                />
                {eventPhotoFile && (
                  <input
                    type="text"
                    value={eventPhotoCaption}
                    onChange={(e) => setEventPhotoCaption(e.target.value)}
                    placeholder={t.projects.eventPhotoCaption}
                    className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEventProject(null)}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 sm:min-h-[40px] sm:flex-initial"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingEvent}
                  className="min-h-[44px] flex-1 rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[40px] sm:flex-initial"
                >
                  {savingEvent ? t.profile.saving : t.projects.saveEvent}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: DIRECT PROJECT PHOTO UPLOAD */}
      {uploadPhotoProject && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl border border-rose-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-xl sm:p-6">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {t.projects.photoModalTitle}
                </h3>
                <p className="mt-0.5 truncate text-xs text-slate-500">{uploadPhotoProject.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setUploadPhotoProject(null)}
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {modalError}
              </div>
            )}

            <form onSubmit={handleUploadStandalonePhoto} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.selectImageLabel}
                </label>
                <input
                  type="file"
                  required
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-rose-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-rose-900 hover:file:bg-rose-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.projects.captionLabel}
                </label>
                <input
                  type="text"
                  value={photoCaption}
                  onChange={(e) => setPhotoCaption(e.target.value)}
                  placeholder={t.projects.captionPlaceholder}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm sm:min-h-[40px]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadPhotoProject(null)}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 sm:min-h-[40px] sm:flex-initial"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={uploadingPhoto || !photoFile}
                  className="min-h-[44px] flex-1 rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[40px] sm:flex-initial"
                >
                  {uploadingPhoto ? t.projects.uploading : t.projects.uploadNow}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
