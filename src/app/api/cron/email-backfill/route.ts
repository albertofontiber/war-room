/**
 * /api/cron/email-backfill
 *
 * Sincroniza el correo histórico de los contactos pendientes
 * (`Contacto.emailBackfillAt = null`): los dados de alta después del backfill
 * inicial y aquellos a los que se les cambia el email. Busca en los buzones de
 * `EMAIL_TASK_OWNER_UPNS` los enviados al contacto y los recibidos de él desde
 * `EMAIL_BACKFILL_SINCE` (por defecto, enero de 2026) y crea las tareas igual
 * que el cron en vivo. Dedup por `internetMessageId`.
 *
 * GitHub Actions — cada 30 min (ver `.github/workflows/email-backfill-cron.yml`).
 * Sin contactos pendientes, la ronda solo hace una consulta.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  CRON_JOBS,
  completeCronRun,
  failCronRun,
  startCronRun,
} from "@/lib/cron-runs";
import { backfillSince, runPendingContactBackfills } from "@/lib/email-backfill";
import { log } from "@/lib/logger";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** No se empieza otro contacto pasado este tiempo: margen hasta maxDuration. */
const BUDGET_MS = 35_000;

export async function GET(req: NextRequest) {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || secret !== cronSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const tracker = await startCronRun({
    job: CRON_JOBS.emailBackfill,
    source: "github-actions",
  });

  try {
    const upns = (process.env.EMAIL_TASK_OWNER_UPNS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (upns.length === 0) {
      const durationMs = await completeCronRun(tracker, "WARNING", { configured: false });
      return NextResponse.json({
        ok: false,
        reason: "EMAIL_TASK_OWNER_UPNS not configured",
        execution: { id: tracker.runId, status: "WARNING", durationMs },
      });
    }

    const result = await runPendingContactBackfills({
      upns,
      since: backfillSince(),
      budgetMs: BUDGET_MS,
    });

    const status = result.errors > 0 ? "WARNING" : "SUCCESS";
    const durationMs = await completeCronRun(tracker, status, {
      configured: true,
      contactosProcesados: result.processed,
      contactosSincronizados: result.completed,
      contactosPendientes: result.remaining,
      tareasCreated: result.tareasCreated,
      errors: result.errors,
    });
    log.info("cron/email-backfill", "ejecutado", {
      ...result,
      runId: tracker.runId,
      status,
      durationMs,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      execution: { id: tracker.runId, status, durationMs },
    });
  } catch (err) {
    await failCronRun(tracker, err);
    return NextResponse.json({ ok: false, error: "Cron execution failed" }, { status: 500 });
  }
}
