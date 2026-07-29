# ═══════════════════════════════════════════════════════════════════════════════
# Stage 1: builder
# Install ALL dependencies (including devDependencies for tests if needed).
# This stage is discarded in production — no build tools leak into the final image.
# ═══════════════════════════════════════════════════════════════════════════════
FROM node:18-alpine AS builder

LABEL stage="builder"

WORKDIR /app

# Copy dependency manifests first (layer caching: only invalidated on dep changes)
COPY package*.json ./

# Install all dependencies (including dev deps needed for test runner)
RUN npm ci --include=dev

# Copy source code AFTER installing deps (better cache hit ratio)
COPY src/ ./src/
COPY jest.config.js ./
COPY tests/ ./tests/

# ═══════════════════════════════════════════════════════════════════════════════
# Stage 2: production
# Lean, minimal image. Contains only the runtime and application source.
# Dev dependencies, npm cache, and build tools are NOT present.
# ═══════════════════════════════════════════════════════════════════════════════
FROM node:18-alpine AS production

# Security best practice: set production mode early
ENV NODE_ENV=production

WORKDIR /app

# Copy only production dependency manifests
COPY package*.json ./

# Install ONLY production dependencies (--omit=dev removes jest, nodemon, etc.)
RUN npm ci --omit=dev && \
    # Remove npm cache to reduce image size
    npm cache clean --force && \
    # Remove unnecessary files
    rm -rf /tmp/*

# Copy compiled source from builder stage (not entire repository root)
COPY --from=builder /app/src ./src

# Drop root privileges — run as the built-in 'node' user (UID 1000)
USER node

# Document the port (informational — actual binding set via docker-compose)
EXPOSE 3000

# Health check so docker-compose and orchestrators know when the app is ready
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

# Start the server
CMD ["node", "src/server.js"]
