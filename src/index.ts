// Load env FIRST (before db/ai/auth modules read process.env at import time).
import "dotenv/config";

import express from "express";
import cors from "cors";
import http from "http";
import { initDb, dbMode } from "./db.js";
import { authRouter } from "./auth.js";
import { aiRouter, attachLiveWebSocket } from "./ai.js";
import { billingRouter, razorpayWebhookHandler } from "./billing.js";
import { notebookRouter } from "./notebook.js";
import { ingestKnowledge } from "./knowledge.js";

const app = express();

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

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// db reports which engine is live ("postgres" | "memory") so a production
// instance that silently lost its real database is detectable from outside.
app.get("/api/health", (_req, res) => res.json({ ok: true, db: dbMode }));
app.use("/api", authRouter);
app.use("/api", billingRouter);
app.use("/api", notebookRouter);
app.use("/api", aiRouter);

const PORT = Number(process.env.PORT) || 4000;
const server = http.createServer(app);
attachLiveWebSocket(server);

// await initDb();
// server.listen(PORT, () => console.log(`Clarify.AI backend running on http://localhost:${PORT}`));

// // Seed the RAG knowledge base in the background (doesn't block startup).
// ingestKnowledge().catch((e) => console.warn("[RAG] ingest error:", e.message));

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
