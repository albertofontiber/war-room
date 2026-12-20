-- Sincronización del correo histórico de cada contacto.
--
-- El cron de correo solo procesa mensajes nuevos desde su cursor: un contacto
-- dado de alta tarde, o al que se le corrige el email, no recupera los correos
-- anteriores. La columna marca qué contactos tienen ya el histórico
-- sincronizado; null = pendiente, y el cron email-backfill los procesa.
--
-- Todos los contactos existentes quedan pendientes. Los del import del
-- 19/05/2026 ya pasaron por scripts/backfill-email-tasks.ts, pero los creados
-- o editados después no, y repasarlos es idempotente: EmailIngest deduplica
-- por internetMessageId, así que solo entra el correo que falte.

-- AlterTable
ALTER TABLE "Contacto" ADD COLUMN "emailBackfillAt" TIMESTAMP(3);
