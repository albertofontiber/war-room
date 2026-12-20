/**
 * Sincronización del correo histórico de los contactos.
 *
 * El cron en vivo (`email-tasks`) solo ve correo posterior a su cursor: un
 * contacto dado de alta tarde —o al que se le corrige el email— no recupera lo
 * que se habló con él antes. Este proceso cubre ese hueco: toma los contactos
 * con `emailBackfillAt = null` y rellena su histórico desde `since`.
 *
 * Un contacto se marca como sincronizado solo si todos los buzones se leyeron
 * sin error; si no, se queda pendiente y se reintenta en la siguiente ronda.
 * Reprocesar es idempotente (dedup por internetMessageId).
 */

import { prisma } from "@/lib/prisma";
import { backfillContactEmails } from "@/lib/email-task-matcher";

/** Inicio del histórico: el mismo que el backfill inicial de mayo de 2026. */
export const DEFAULT_BACKFILL_SINCE = "2026-01-01T00:00:00Z";

/** Contactos como máximo por ronda; el presupuesto de tiempo suele cortar antes. */
const BATCH_SIZE = 25;

/** `EMAIL_BACKFILL_SINCE` si es una fecha válida; si no, el valor por defecto. */
export function backfillSince(raw = process.env.EMAIL_BACKFILL_SINCE): Date {
  const fallback = new Date(DEFAULT_BACKFILL_SINCE);
  if (!raw) return fallback;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

export type PendingBackfillResult = {
  /** Contactos pendientes leídos al empezar (hasta BATCH_SIZE). */
  pending: number;
  processed: number;
  completed: number;
  tareasCreated: number;
  errors: number;
  /** Contactos que siguen pendientes al terminar. */
  remaining: number;
};

const PENDING_WHERE = { email: { not: null }, emailBackfillAt: null } as const;

/**
 * Procesa contactos pendientes, del más antiguo al más reciente, hasta agotar
 * `budgetMs`. El presupuesto se comprueba antes de empezar cada contacto: deja
 * margen para terminar el que está en curso dentro del `maxDuration` de la
 * función.
 */
export async function runPendingContactBackfills(opts: {
  upns: string[];
  since: Date;
  budgetMs: number;
  now?: () => number;
}): Promise<PendingBackfillResult> {
  const now = opts.now ?? Date.now;
  const startedAt = now();

  const pending = await prisma.contacto.findMany({
    where: PENDING_WHERE,
    select: { id: true, email: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: BATCH_SIZE,
  });

  const result: PendingBackfillResult = {
    pending: pending.length,
    processed: 0,
    completed: 0,
    tareasCreated: 0,
    errors: 0,
    remaining: 0,
  };

  for (const contacto of pending) {
    if (now() - startedAt >= opts.budgetMs) break;
    if (!contacto.email) continue;

    const stats = await backfillContactEmails(contacto.email, opts.upns, opts.since);
    result.processed++;
    result.tareasCreated += stats.tareasCreated;
    result.errors += stats.errors;

    if (stats.errors === 0) {
      // Solo si nadie cambió el email mientras tanto: un email nuevo necesita
      // su propia sincronización.
      const updated = await prisma.contacto.updateMany({
        where: { id: contacto.id, email: contacto.email, emailBackfillAt: null },
        data: { emailBackfillAt: new Date(now()) },
      });
      result.completed += updated.count;
    }
  }

  result.remaining = await prisma.contacto.count({ where: PENDING_WHERE });
  return result;
}
