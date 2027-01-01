import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  DEFAULT_WORKSPACE_SLUG,
  User,
  Workspace,
  WorkspaceMembership,
  WORKSPACES_ENABLED,
  getWorkspaceId,
  runWithWorkspace,
} from "./db.js";

const SALT_ROUNDS = 10;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "8h";
export const ROLES = ["admin", "staff", "doctor", "client"];
// Roles that can see clinic-wide data. Clients only see their own appointments.
export const STAFF_ROLES = ["admin", "staff", "doctor"];
export const FALLBACK_ADMIN_ID = "fallback-admin";

function getJwtSecret() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (secret) return secret;

  if (process.env.NODE_ENV !== "production") {
    throw new Error(
      "JWT_SECRET is required. Set it in .env before starting the authentication service.",
    );
  }
  throw new Error("JWT_SECRET is required in production.");
}

export function validateAuthEnvironment(env = process.env) {
  if (!String(env.JWT_SECRET || "").trim()) {
    throw new Error(
      env.NODE_ENV === "production"
        ? "JWT_SECRET is required in production."
        : "JWT_SECRET is required. Set it in .env before starting the authentication service.",
    );
  }
  if (!String(env.ADMIN_PASSWORD || "").trim()) {
    throw new Error(
      env.NODE_ENV === "production"
        ? "ADMIN_PASSWORD is required in production."
        : "ADMIN_PASSWORD is required. Set it in .env before starting the authentication service.",
    );
  }
  return true;
}

export function createLoginRateLimiter({ windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }
    const email = String(req.body?.email || "").trim().toLowerCase();
    const key = `${req.ip || "unknown"}:${email || "missing"}`;
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 0, resetAt: now + windowMs });
    } else if (entry.count >= max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ message: "Too many login attempts. Please try again later." });
    }

    const current = hits.get(key);
    res.once?.("finish", () => {
      if (res.statusCode === 401) {
        current.count += 1;
      }
    });
    next();
  };
}

export async function hashPassword(password) {
  return bcrypt.hash(String(password), SALT_ROUNDS);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(String(password || ""), String(hash || ""));
}

export function signToken(user, membership = null) {
  return jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      role: membership?.role ?? user.role,
      providerId: membership?.providerId ?? null,
      workspaceId: membership?.workspaceId ?? user.workspaceId ?? null,
    },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES_IN },
  );
}

export function verifyToken(token) {
  return jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
}

export function sanitizeUser(user) {
  if (!user) return null;
  const plain = typeof user.get === "function" ? user.get({ plain: true }) : user;
  const { passwordHash, ...rest } = plain;
  return rest;
}

function extractToken(req) {
  const header = String(req.headers.authorization || "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

// Lazily builds the demo administrator used only while PostgreSQL is not connected,
// mirroring the in-memory fallback data used elsewhere in the server (orders, calls, questions).
let fallbackAdminPromise = null;
export function getFallbackAdmin() {
  if (!fallbackAdminPromise) {
    const password = String(process.env.ADMIN_PASSWORD || "").trim();
    if (!password) {
      return Promise.reject(new Error("ADMIN_PASSWORD is required. Set it in .env."));
    }
    fallbackAdminPromise = hashPassword(password).then((passwordHash) => ({
      id: FALLBACK_ADMIN_ID,
      fullName: process.env.ADMIN_NAME || "Clinic Administrator",
      email: (process.env.ADMIN_EMAIL || "admin@clinic.local").toLowerCase(),
      passwordHash,
      role: "admin",
      active: true,
    }));
  }
  return fallbackAdminPromise;
}

// Creates the initial administrator account from environment variables when no users exist yet.
export async function ensureDefaultAdmin() {
  const count = await User.count();
  if (count > 0) return null;

  const email = (process.env.ADMIN_EMAIL || "admin@clinic.local").toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "").trim();
  if (!password) {
    throw new Error("ADMIN_PASSWORD is required. Set it in .env.");
  }
  const fullName = process.env.ADMIN_NAME || "Clinic Administrator";

  const passwordHash = await hashPassword(password);
  const admin = await User.create({
    workspaceId: getWorkspaceId(),
    fullName,
    email,
    passwordHash,
    role: "admin",
    active: true,
  });

  return admin;
}

// Looks up a user by email, using PostgreSQL when connected, otherwise the in-memory demo admin.
export async function findUserForLogin(email, isDatabaseReady) {
  if (isDatabaseReady()) return User.findOne({ where: { email } });
  const fallback = await getFallbackAdmin();
  return fallback.email === email ? fallback : null;
}

// Builds auth middleware bound to the server's current database-connection state, so
// authentication keeps working in the same offline demo mode as the rest of the app.
export function createAuthMiddleware(isDatabaseReady) {
  async function requireAuth(req, res, next) {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ message: "Authentication required." });
    }

    let payload;
    try {
      payload = verifyToken(token);
    } catch (error) {
      return res.status(401).json({ message: "Invalid or expired session." });
    }

    try {
      let user;
      if (payload.sub === FALLBACK_ADMIN_ID) {
        user = isDatabaseReady() ? null : await getFallbackAdmin();
      } else {
        user = isDatabaseReady() ? await User.findByPk(payload.sub) : null;
      }
      if (!user || !user.active) {
        return res.status(401).json({ message: "Invalid or expired session." });
      }
      if (isDatabaseReady()) {
        const workspaceId = Number(payload.workspaceId ?? user.workspaceId);
        const workspace =
          Number.isInteger(workspaceId) && workspaceId > 0
            ? await Workspace.findByPk(workspaceId)
            : null;
        if (
          !workspace ||
          !workspace.active ||
          (!WORKSPACES_ENABLED && workspace.slug !== DEFAULT_WORKSPACE_SLUG)
        ) {
          return res.status(401).json({ message: "Invalid or expired session." });
        }
        const membership = await WorkspaceMembership.findOne({
          where: { userId: user.id, workspaceId: workspace.id },
          hooks: false,
        });
        if (!membership?.active) {
          return res.status(401).json({ message: "Invalid or expired session." });
        }
        req.workspaceId = workspace.id;
        req.membership = membership;
        req.user = {
          ...sanitizeUser(user),
          role: membership.role,
          providerId: membership.providerId,
          workspaceId: workspace.id,
        };
      } else {
        req.user = user;
      }
      if (req.workspaceId != null) {
        return runWithWorkspace(req.workspaceId, next);
      }
      next();
    } catch (error) {
      return res.status(503).json({ message: "Authentication service temporarily unavailable." });
    }
  }

  // Must run after requireAuth. Restricts access to the given roles.
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user || !roles.includes(req.user.role)) {
        return res
          .status(403)
          .json({ message: "You do not have permission to perform this action." });
      }
      next();
    };
  }

  return { requireAuth, requireRole };
}
