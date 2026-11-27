import type { PGlite } from '@electric-sql/pglite';

const SCHEMA_BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS geographic_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  level TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_ta TEXT NOT NULL,
  name_si TEXT NOT NULL,
  parent_id UUID,
  lineage_path TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_geo_units_parent ON geographic_units (parent_id);
CREATE INDEX IF NOT EXISTS idx_geo_units_level ON geographic_units (level);
CREATE INDEX IF NOT EXISTS idx_geo_units_lineage ON geographic_units (lineage_path);

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  hierarchy_rank INTEGER NOT NULL,
  is_system_admin BOOLEAN NOT NULL DEFAULT FALSE,
  can_verify_projects BOOLEAN NOT NULL DEFAULT FALSE,
  label_en TEXT NOT NULL,
  label_ta TEXT NOT NULL,
  label_si TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid TEXT UNIQUE,
  phone_number TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_user_id UUID,
  last_login_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone_number);
CREATE INDEX IF NOT EXISTS idx_users_active ON users (is_active);

CREATE TABLE IF NOT EXISTS user_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  geographic_unit_id UUID REFERENCES geographic_units(id),
  is_alternate_appointment BOOLEAN NOT NULL DEFAULT FALSE,
  appointment_reason TEXT,
  assigned_by_user_id UUID REFERENCES users(id),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  active_from TIMESTAMP NOT NULL DEFAULT NOW(),
  active_to TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_role_assign_user ON user_role_assignments (user_id);
CREATE INDEX IF NOT EXISTS idx_role_assign_unit ON user_role_assignments (geographic_unit_id);

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  vaddara_id UUID NOT NULL REFERENCES geographic_units(id),
  detected_language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  draft_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  modality TEXT NOT NULL DEFAULT 'TEXT',
  content TEXT NOT NULL,
  extracted_delta JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversation_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  summary_text TEXT NOT NULL,
  message_count_summarized INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  project_type TEXT,
  vaddara_id UUID NOT NULL REFERENCES geographic_units(id),
  gs_division TEXT,
  location_description TEXT NOT NULL,
  landmark TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  existing_problem TEXT NOT NULL,
  proposed_solution TEXT NOT NULL,
  beneficiaries TEXT,
  affected_households INTEGER,
  technical_attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  submitted_by_user_id UUID NOT NULL REFERENCES users(id),
  embedding_model TEXT,
  embedding_version TEXT,
  embedding_json JSONB,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_projects_vaddara ON projects (vaddara_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects (status);

CREATE TABLE IF NOT EXISTS project_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  conversation_id UUID REFERENCES conversations(id),
  submitter_user_id UUID NOT NULL REFERENCES users(id),
  original_payload JSONB NOT NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_project_id UUID NOT NULL REFERENCES projects(id),
  child_submission_id UUID NOT NULL REFERENCES project_submissions(id),
  relationship_type TEXT NOT NULL,
  conflict_notes JSONB,
  created_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS duplicate_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_a_id UUID NOT NULL REFERENCES projects(id),
  project_b_id UUID NOT NULL REFERENCES projects(id),
  structured_score DOUBLE PRECISION,
  geo_distance_meters DOUBLE PRECISION,
  semantic_score DOUBLE PRECISION,
  confidence_level TEXT NOT NULL,
  conflicting_fields JSONB,
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS community_validations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  board_member_user_id UUID NOT NULL REFERENCES users(id),
  position TEXT NOT NULL,
  comment TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verification_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  decided_by_user_id UUID NOT NULL REFERENCES users(id),
  is_alternate_president BOOLEAN NOT NULL DEFAULT FALSE,
  decision TEXT NOT NULL,
  reason TEXT,
  decided_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  verification_decision_id UUID NOT NULL REFERENCES verification_decisions(id),
  filed_by_user_id UUID NOT NULL REFERENCES users(id),
  appeal_reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  reviewed_by_user_id UUID REFERENCES users(id),
  resolution_notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS consolidated_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level TEXT NOT NULL,
  geographic_unit_id UUID NOT NULL REFERENCES geographic_units(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  clarification_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consolidated_plan_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES consolidated_plans(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id),
  notes TEXT,
  added_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS priority_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  community_priority TEXT NOT NULL,
  proposal_readiness TEXT NOT NULL,
  is_ai_recommendation BOOLEAN NOT NULL DEFAULT FALSE,
  assessed_by_user_id UUID REFERENCES users(id),
  rationale TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cost_estimates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  estimate_type TEXT NOT NULL,
  amount_lkr DOUBLE PRECISION NOT NULL,
  assumptions TEXT NOT NULL,
  calculation_explanation TEXT,
  missing_information TEXT,
  unit_cost_source TEXT,
  created_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES projects(id),
  conversation_id UUID REFERENCES conversations(id),
  uploaded_by_user_id UUID NOT NULL REFERENCES users(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS generated_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES projects(id),
  plan_id UUID REFERENCES consolidated_plans(id),
  template_key TEXT NOT NULL,
  format TEXT NOT NULL,
  language TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  content_snapshot TEXT NOT NULL,
  missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  generated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS government_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES projects(id),
  plan_id UUID REFERENCES consolidated_plans(id),
  receiving_authority TEXT NOT NULL,
  reference_number TEXT,
  submitted_date TIMESTAMP NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  government_response TEXT,
  recorded_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  previous_state JSONB,
  new_state JSONB,
  reason TEXT,
  ip_address TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_logs (target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id SERIAL PRIMARY KEY,
  identifier TEXT NOT NULL,
  ip_address TEXT,
  succeeded BOOLEAN NOT NULL,
  attempted_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_identifier ON login_attempts (identifier, attempted_at);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS gs_division TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS field_event_id UUID;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS caption TEXT;

CREATE TABLE IF NOT EXISTS project_change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  proposed_changes JSONB NOT NULL,
  previous_snapshot JSONB NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  reviewed_by_user_id UUID REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_change_req_project ON project_change_requests (project_id);
CREATE INDEX IF NOT EXISTS idx_change_req_status ON project_change_requests (status);

CREATE TABLE IF NOT EXISTS project_doubts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asked_by_user_id UUID NOT NULL REFERENCES users(id),
  question TEXT NOT NULL,
  answer TEXT,
  answered_by_user_id UUID REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_project_doubts_project ON project_doubts (project_id);

CREATE TABLE IF NOT EXISTS project_field_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT NOT NULL,
  severity TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN',
  event_date TIMESTAMP NOT NULL DEFAULT NOW(),
  location_note TEXT,
  recorded_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_field_events_project ON project_field_events (project_id);
CREATE INDEX IF NOT EXISTS idx_field_events_type ON project_field_events (event_type);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS source_language TEXT NOT NULL DEFAULT 'en';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE verification_decisions ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE project_change_requests ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE project_doubts ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE project_field_events ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
`;

let initializedPromise: Promise<void> | null = null;

export function ensureLocalSchemaInitialized(client: PGlite): Promise<void> {
  if (!initializedPromise) {
    initializedPromise = client
      .waitReady
      .then(() => client.exec(SCHEMA_BOOTSTRAP_SQL))
      .then(() => undefined)
      .catch((err) => {
        initializedPromise = null;
        throw err;
      });
  }
  return initializedPromise;
}
