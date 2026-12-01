#!/usr/bin/env bash
# =============================================================================
# GramaVoice — Production Deployment Script
# =============================================================================
# Supports three deployment targets:
#   1. cloudrun : Deploy to Google Cloud Run (with WebSocket support for /ws/live)
#   2. docker   : Build and run a production Docker container locally
#   3. local    : Run pre-flight checks, build ./dist, and start `node server.ts`
#
# Usage:
#   ./scripts/deploy.sh --target cloudrun --project <GCP_PROJECT_ID> [--region asia-south1] [--service gramavoice]
#   ./scripts/deploy.sh --target docker [--port 3000] [--image gramavoice:latest]
#   ./scripts/deploy.sh --target local [--port 3000]
#
# Flags:
#   --target <cloudrun|docker|local>  Deployment target (default: local)
#   --project <id>                    GCP project ID (required for cloudrun)
#   --region <region>                 GCP region (default: asia-south1)
#   --service <name>                  Cloud Run service name (default: gramavoice)
#   --image <name:tag>                Docker image tag (default: gramavoice:latest)
#   --port <port>                     HTTP port for local/docker (default: 3000)
#   --env-file <path>                 Path to .env file to load (default: .env)
#   --skip-tests                      Skip lint and policy test pre-flight checks
#   --dry-run                         Print deployment actions without executing deploy
#   -h, --help                        Show usage help
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TARGET="local"
GCP_PROJECT="${GCP_PROJECT:-}"
GCP_REGION="${GCP_REGION:-asia-south1}"
SERVICE_NAME="${SERVICE_NAME:-gramavoice}"
IMAGE_TAG="${IMAGE_TAG:-gramavoice:latest}"
DEPLOY_PORT="${PORT:-3000}"
ENV_FILE=".env"
SKIP_TESTS=false
DRY_RUN=false

log()  { printf "\033[1;35m[deploy]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[warn]\033[0m %s\n" "$*" >&2; }
err()  { printf "\033[1;31m[error]\033[0m %s\n" "$*" >&2; exit 1; }

usage() {
  sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)     TARGET="${2:?Missing value for --target}"; shift 2 ;;
    --project)    GCP_PROJECT="${2:?Missing value for --project}"; shift 2 ;;
    --region)     GCP_REGION="${2:?Missing value for --region}"; shift 2 ;;
    --service)    SERVICE_NAME="${2:?Missing value for --service}"; shift 2 ;;
    --image)      IMAGE_TAG="${2:?Missing value for --image}"; shift 2 ;;
    --port)       DEPLOY_PORT="${2:?Missing value for --port}"; shift 2 ;;
    --env-file)   ENV_FILE="${2:?Missing value for --env-file}"; shift 2 ;;
    --skip-tests) SKIP_TESTS=true; shift ;;
    --dry-run)    DRY_RUN=true; shift ;;
    -h|--help)    usage ;;
    *)            err "Unknown argument: $1 (use --help for usage)" ;;
  esac
done

# -----------------------------------------------------------------------------
# 1. Load optional env file (without overwriting already-exported env vars)
# -----------------------------------------------------------------------------
if [[ -f "$ENV_FILE" ]]; then
  log "Loading environment variables from $ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
else
  warn "Env file '$ENV_FILE' not found; relying on exported environment variables."
fi

# -----------------------------------------------------------------------------
# 2. Validate required production environment variables
# -----------------------------------------------------------------------------
validate_env() {
  local missing=false

  if [[ -z "${GEMINI_API_KEY:-}" || "${GEMINI_API_KEY}" == "replace_with_your_gemini_api_key" || "${GEMINI_API_KEY}" == "MY_GEMINI_API_KEY" ]]; then
    warn "GEMINI_API_KEY is missing or still set to a placeholder. AI, voice, and translation features will degrade."
    if [[ "$TARGET" == "cloudrun" ]]; then
      missing=true
    fi
  fi

  if [[ -z "${JWT_SECRET:-}" || "${JWT_SECRET}" == replace_with_* || "${#JWT_SECRET}" -lt 32 ]]; then
    warn "JWT_SECRET must be set to a strong random string of at least 32 characters for persistent production sessions."
    if [[ "$TARGET" == "cloudrun" ]]; then
      missing=true
    fi
  fi

  if [[ "$missing" == true ]]; then
    err "Required production environment variables are not configured. Update $ENV_FILE or export them before deploying."
  fi
}

# -----------------------------------------------------------------------------
# 3. Pre-flight verification (Node version, dependencies, lint, policy tests, build)
# -----------------------------------------------------------------------------
run_preflight() {
  command -v node >/dev/null 2>&1 || err "Node.js is required (v22.14+ recommended)."
  command -v npm  >/dev/null 2>&1 || err "npm is required."

  local node_major
  node_major="$(node -p "process.versions.node.split('.')[0]")"
  if [[ "$node_major" -lt 22 ]]; then
    warn "Detected Node v$(node -v). Node 22.14+ is recommended for native TypeScript execution of server.ts."
  fi

  if [[ ! -d node_modules ]]; then
    log "Installing dependencies via npm ci..."
    npm ci
  fi

  if [[ "$SKIP_TESTS" == false ]]; then
    log "Running TypeScript type check (npm run lint)..."
    npm run lint

    log "Running governance & RBAC policy tests (npm run test:policy)..."
    npm run test:policy
  else
    warn "Skipping lint and policy tests (--skip-tests)."
  fi

  log "Building production SPA bundle (npm run build)..."
  DISABLE_HMR=true npm run build
}

# -----------------------------------------------------------------------------
# 4. Target-specific deployment execution
# -----------------------------------------------------------------------------
deploy_local() {
  log "Starting GramaVoice production server on port ${DEPLOY_PORT}..."
  if [[ "$DRY_RUN" == true ]]; then
    log "[dry-run] NODE_ENV=production PORT=${DEPLOY_PORT} node server.ts"
    return 0
  fi
  export NODE_ENV=production
  export PORT="$DEPLOY_PORT"
  exec node server.ts
}

deploy_docker() {
  command -v docker >/dev/null 2>&1 || err "Docker CLI is required for --target docker."

  log "Building Docker image: ${IMAGE_TAG}"
  if [[ "$DRY_RUN" == true ]]; then
    log "[dry-run] docker build -t ${IMAGE_TAG} ."
    log "[dry-run] docker run --rm -p ${DEPLOY_PORT}:3000 -v gramavoice_data:/app/data --env-file ${ENV_FILE} ${IMAGE_TAG}"
    return 0
  fi

  docker build -t "$IMAGE_TAG" .

  local docker_env_args=()
  if [[ -f "$ENV_FILE" ]]; then
    docker_env_args+=(--env-file "$ENV_FILE")
  else
    [[ -n "${GEMINI_API_KEY:-}" ]] && docker_env_args+=(-e "GEMINI_API_KEY=${GEMINI_API_KEY}")
    [[ -n "${JWT_SECRET:-}" ]] && docker_env_args+=(-e "JWT_SECRET=${JWT_SECRET}")
  fi

  log "Running container '${SERVICE_NAME}' on http://localhost:${DEPLOY_PORT}..."
  docker rm -f "$SERVICE_NAME" >/dev/null 2>&1 || true
  docker run -d \
    --name "$SERVICE_NAME" \
    --restart unless-stopped \
    -p "${DEPLOY_PORT}:3000" \
    -v gramavoice_data:/app/data \
    -e NODE_ENV=production \
    -e PORT=3000 \
    "${docker_env_args[@]}" \
    "$IMAGE_TAG"

  log "Container started. View logs with: docker logs -f ${SERVICE_NAME}"
}

deploy_cloudrun() {
  command -v gcloud >/dev/null 2>&1 || err "Google Cloud SDK (gcloud) is required for --target cloudrun."
  [[ -n "$GCP_PROJECT" ]] || err "Specify --project <GCP_PROJECT_ID> or export GCP_PROJECT for Cloud Run deployment."

  log "Deploying '${SERVICE_NAME}' to Cloud Run (project=${GCP_PROJECT}, region=${GCP_REGION})..."
  warn "Note: Cloud Run uses ephemeral local disks. For multi-instance persistence, connect Cloud SQL PostgreSQL or set --max-instances=1 with persistent storage."

  # Use --session-affinity and --timeout=3600 to support /ws/live bidirectional voice WebSockets.
  local cmd=(
    gcloud run deploy "$SERVICE_NAME"
    --source .
    --project "$GCP_PROJECT"
    --region "$GCP_REGION"
    --platform managed
    --port 3000
    --timeout 3600
    --session-affinity
    --allow-unauthenticated
    --set-env-vars "NODE_ENV=production,DISABLE_HMR=true"
  )

  # Pass runtime secrets via env vars (recommended: migrate to --set-secrets with Secret Manager in production)
  local secret_env="GEMINI_API_KEY=${GEMINI_API_KEY},JWT_SECRET=${JWT_SECRET}"
  if [[ -n "${APP_URL:-}" ]]; then
    secret_env+=",APP_URL=${APP_URL}"
  fi
  if [[ -n "${SQL_HOST:-}" ]]; then
    secret_env+=",SQL_HOST=${SQL_HOST},SQL_DB_NAME=${SQL_DB_NAME:-gramavoice},SQL_ADMIN_USER=${SQL_ADMIN_USER:-postgres},SQL_ADMIN_PASSWORD=${SQL_ADMIN_PASSWORD:-}"
  fi

  if [[ "$DRY_RUN" == true ]]; then
    log "[dry-run] ${cmd[*]} --update-env-vars <GEMINI_API_KEY,JWT_SECRET,...>"
    return 0
  fi

  "${cmd[@]}" --update-env-vars "$secret_env"
  log "Cloud Run deployment completed."
}

validate_env
run_preflight

case "$TARGET" in
  local)    deploy_local ;;
  docker)   deploy_docker ;;
  cloudrun) deploy_cloudrun ;;
  *)        err "Unsupported --target '$TARGET'. Choose: local, docker, or cloudrun." ;;
esac
