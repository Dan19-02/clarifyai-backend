// Load env FIRST (before db/ai/auth modules read process.env at import time).
import "dotenv/config";

import express from "express";
import cors from "cors";
import helmet from "helmet";
import http from "http";
import { initDb, dbMode } from "./db.js";
import { mailerStatus } from "./mailer.js";
import { authRouter } from "./auth.js";
import { aiRouter, attachLiveWebSocket } from "./ai.js";
import { billingRouter, razorpayWebhookHandler } from "./billing.js";
import { notebookRouter } from "./notebook.js";
import { ingestKnowledge } from "./knowledge.js";

const app = express();

// Security headers. This is a JSON API consumed cross-origin by the frontend,
// so CSP (a document-level control) and CORP (which would fight cross-origin
// API reads) are turned off; the still-valuable headers stay on: HSTS,
// X-Content-Type-Options: nosniff, X-Frame-Options: DENY, etc.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
  })
);

// CORS_ORIGIN may be a single origin, a comma-separated list (apex + www +
// the Render preview URL), or "*". A list is matched exactly per request.
const corsOrigins = (process.env.CORS_ORIGIN || "*")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: corsOrigins.includes("*")
      ? "*"
      : (origin, cb) => {
          // Allow same-origin / server-to-server (no Origin header) and any listed origin.
          if (!origin || corsOrigins.includes(origin)) return cb(null, true);
          return cb(new Error(`Origin ${origin} not allowed by CORS`));
        },
  })
);
// Razorpay webhook needs the raw bytes to verify its signature, so it is
// registered with a raw body parser BEFORE express.json() consumes the body.
app.post("/api/billing/webhook", express.raw({ type: "*/*" }), razorpayWebhookHandler);

// Body size: only the image-capable chat routes carry base64 photos (up to 6),
// so they keep a generous limit, and they sit behind requireAuth + per-user
// rate limiting. Every other route takes a tight 1mb cap to shrink the
// request-body DoS surface (a giant JSON blob no longer ties up the parser).
const imageJson = express.json({ limit: "25mb" });
const leanJson = express.json({ limit: "1mb" });
const IMAGE_ROUTES = new Set(["/api/chat", "/api/chat/stream"]);
app.use((req, res, next) =>
  (IMAGE_ROUTES.has(req.path) ? imageJson : leanJson)(req, res, next)
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// db reports which engine is live ("postgres" | "memory") so a production
// instance that silently lost its real database is detectable from outside.
app.get("/api/health", (_req, res) =>
  res.json({
    ok: true,
    db: dbMode,
    // Email is the only channel for verification/reset; surface it so a dead or
    // unconfigured provider is detectable from outside (not just via tickets).
    mail: { configured: mailerStatus.configured, sent: mailerStatus.sent, failed: mailerStatus.failed, lastError: mailerStatus.lastError || undefined },
  })
);
app.use("/api", authRouter);
app.use("/api", billingRouter);
app.use("/api", notebookRouter);
app.use("/api", aiRouter);

const PORT = Number(process.env.PORT) || 4000;
const server = http.createServer(app);
attachLiveWebSocket(server);

async function start() {
  await initDb();

  server.listen(PORT, () => {
    console.log(`Clarify.AI backend running on http://localhost:${PORT}`);
  });

  ingestKnowledge().catch((e) =>
    console.warn("[RAG] ingest error:", e.message)
  );
}

start().catch((err) => {
  console.error("Startup failed:", err);
  process.exit(1);
});
