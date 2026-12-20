/**
 * Tests de la orquestación del correo histórico de contactos: qué contactos
 * se procesan, cuándo se marcan como sincronizados y el presupuesto de tiempo.
 * La búsqueda en Graph (`backfillContactEmails`) se mockea.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const findManyMock = vi.fn();
const updateManyMock = vi.fn();
const countMock = vi.fn();
const backfillMock = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    contacto: {
      findMany: (...a: unknown[]) => findManyMock(...a),
      updateMany: (...a: unknown[]) => updateManyMock(...a),
      count: (...a: unknown[]) => countMock(...a),
    },
  },
}));

vi.mock("@/lib/email-task-matcher", () => ({
  backfillContactEmails: (...a: unknown[]) => backfillMock(...a),
}));

import {
  DEFAULT_BACKFILL_SINCE,
  backfillSince,
  runPendingContactBackfills,
} from "./email-backfill";

const UPNS = ["alberto@fontiber.com", "gabriel@fontiber.com"];
const SINCE = new Date("2026-01-01T00:00:00Z");

function okStats(tareasCreated = 0) {
  return { sentFound: 0, receivedFound: 0, tareasCreated, alreadyIngested: 0, errors: 0 };
}

describe("backfillSince", () => {
  it("usa enero de 2026 si no hay variable", () => {
    expect(backfillSince(undefined).toISOString()).toBe(
      new Date(DEFAULT_BACKFILL_SINCE).toISOString()
    );
  });

  it("acepta una fecha válida", () => {
    expect(backfillSince("2026-03-01").toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("ignora un valor que no es fecha", () => {
    expect(backfillSince("ayer").toISOString()).toBe(
      new Date(DEFAULT_BACKFILL_SINCE).toISOString()
    );
  });
});

describe("runPendingContactBackfills", () => {
  beforeEach(() => {
    findManyMock.mockReset();
    updateManyMock.mockReset();
    countMock.mockReset();
    backfillMock.mockReset();
    updateManyMock.mockResolvedValue({ count: 1 });
    countMock.mockResolvedValue(0);
  });

  it("solo lee contactos con email y sin sincronizar, del más antiguo al más nuevo", async () => {
    findManyMock.mockResolvedValue([]);

    await runPendingContactBackfills({ upns: UPNS, since: SINCE, budgetMs: 1000 });

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: { not: null }, emailBackfillAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      })
    );
    expect(backfillMock).not.toHaveBeenCalled();
  });

  it("marca como sincronizado solo si no hubo errores y el email no cambió", async () => {
    findManyMock.mockResolvedValue([
      { id: 49, email: "barmananzas@icaestella.com" },
      { id: 71, email: "jcalavia@broseta.com" },
    ]);
    backfillMock.mockImplementation(async (email: string) =>
      email === "jcalavia@broseta.com" ? { ...okStats(), errors: 1 } : okStats(20)
    );
    countMock.mockResolvedValue(1);

    const result = await runPendingContactBackfills({
      upns: UPNS,
      since: SINCE,
      budgetMs: 10_000,
    });

    expect(backfillMock).toHaveBeenCalledWith("barmananzas@icaestella.com", UPNS, SINCE);
    expect(updateManyMock).toHaveBeenCalledTimes(1);
    expect(updateManyMock).toHaveBeenCalledWith({
      where: { id: 49, email: "barmananzas@icaestella.com", emailBackfillAt: null },
      data: { emailBackfillAt: expect.any(Date) },
    });
    expect(result).toEqual({
      pending: 2,
      processed: 2,
      completed: 1,
      tareasCreated: 20,
      errors: 1,
      remaining: 1,
    });
  });

  it("no empieza otro contacto cuando se agota el presupuesto", async () => {
    findManyMock.mockResolvedValue([
      { id: 1, email: "a@x.com" },
      { id: 2, email: "b@x.com" },
    ]);
    backfillMock.mockResolvedValue(okStats());
    // Arranque en t=0; el primer contacto entra (t=0) y al volver ya es t=50.
    const ticks = [0, 0, 50, 50];
    const now = () => ticks.shift() ?? 50;

    const result = await runPendingContactBackfills({
      upns: UPNS,
      since: SINCE,
      budgetMs: 40,
      now,
    });

    expect(backfillMock).toHaveBeenCalledTimes(1);
    expect(result.processed).toBe(1);
  });
});
