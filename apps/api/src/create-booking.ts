import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Router, json, type Request, type Response } from "express";
import {
  getBookingSchedule,
  getScheduledSlotEnd,
  type prepareBookingOverlapLookup,
  type prepareEventTypeDurationLookup,
} from "./availability.js";
import { serializeBooking } from "./booking.js";
import { invalidInput, rejectInvalidJson } from "./json-input.js";

type BookingInput = {
  eventTypeId: string;
  start: NonNullable<ReturnType<typeof parseUtcStart>>;
  guestName: string;
  guestEmail: string;
  comment?: string;
};

function parseUtcStart(value: unknown) {
  if (typeof value !== "string" || !value.endsWith("Z")) {
    return undefined;
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(value);
  if (!match) {
    return undefined;
  }
  const [, seconds, fraction = ""] = match;
  const epochSecondsInMs = Date.parse(`${seconds}Z`);
  if (!Number.isFinite(epochSecondsInMs) || new Date(epochSecondsInMs).toISOString().slice(0, 19) !== seconds) {
    return undefined;
  }
  return {
    milliseconds: epochSecondsInMs + Number(fraction.slice(0, 3).padEnd(3, "0")),
    hasSubMillisecondTime: /[1-9]/.test(fraction.slice(3)),
  };
}

export function bookingCreation(
  database: DatabaseSync,
  now: () => number,
  findEventTypeDuration: ReturnType<typeof prepareEventTypeDurationLookup>,
  findBookingOverlaps: ReturnType<typeof prepareBookingOverlapLookup>,
) {
  const router = Router();
  const insertBooking = database.prepare(`
    INSERT INTO bookings (id, event_type_id, starts_at, ends_at, guest_name, guest_email, comment)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const findBookingForCancellation = database.prepare(`
    SELECT starts_at AS startsAt, cancelled_at AS cancelledAt
    FROM bookings
    WHERE id = ?
  `);
  const cancelBooking = database.prepare(`
    UPDATE bookings SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL
  `);

  router.post("/:bookingId/cancel", (request: Request, response: Response) => {
    const bookingId = typeof request.params.bookingId === "string"
      ? request.params.bookingId
      : "";
    try {
      database.exec("BEGIN IMMEDIATE");
      const booking = findBookingForCancellation.get(bookingId) as
        | { startsAt: number; cancelledAt: number | null }
        | undefined;
      if (!booking) {
        database.exec("COMMIT");
        response.status(404).json({
          code: "BOOKING_NOT_FOUND",
          message: "Встреча не найдена.",
        });
        return;
      }
      const cancelledAt = now();
      if (booking.cancelledAt !== null || booking.startsAt <= cancelledAt) {
        database.exec("COMMIT");
        response.status(409).json({
          code: "BOOKING_NOT_CANCELLABLE",
          message: "Встречу уже нельзя отменить.",
        });
        return;
      }

      cancelBooking.run(cancelledAt, bookingId);
      database.exec("COMMIT");
      response.status(204).end();
    } catch (error) {
      console.error("Could not cancel a booking", error);
      response.status(503).json({
        code: "TEMPORARY_UNAVAILABLE",
        message: "Не удалось отменить встречу. Попробуйте позже.",
      });
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  });

  function confirmBooking({ eventTypeId, start, guestName, guestEmail, comment }: BookingInput) {
    database.exec("BEGIN IMMEDIATE");
    try {
      const eventType = findEventTypeDuration(eventTypeId);
      if (!eventType) {
        return {
          status: 404,
          body: { code: "EVENT_TYPE_NOT_FOUND", message: "Тип встречи не найден." },
        };
      }

      const startsAt = start.milliseconds;
      const endsAt = getScheduledSlotEnd(getBookingSchedule(now()), startsAt, eventType.durationMinutes);
      if (endsAt === undefined || start.hasSubMillisecondTime) {
        return {
          status: 422,
          body: { code: "INVALID_SLOT", message: "Это время недоступно. Выберите другое время." },
        };
      }

      if (findBookingOverlaps(startsAt, endsAt).length > 0) {
        return {
          status: 409,
          body: { code: "SLOT_TAKEN", message: "Это время уже занято. Выберите другое время." },
        };
      }

      const id = randomUUID();
      const booking = serializeBooking({
        id,
        eventTypeId,
        startsAt,
        endsAt,
        guestName,
        guestEmail,
        comment: comment ?? null,
      });
      insertBooking.run(id, eventTypeId, startsAt, endsAt, guestName, guestEmail, comment ?? null);
      database.exec("COMMIT");
      return { status: 201, body: booking };
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  router.post("/", json(), rejectInvalidJson, (request: Request, response: Response) => {
    const body: unknown = request.body;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      invalidInput(response, "Передайте данные записи в виде объекта JSON.");
      return;
    }

    const { eventTypeId, startsAt, guestName, guestEmail, comment } = body as Record<string, unknown>;
    const invalidFields = "Проверьте данные записи.";
    if (typeof eventTypeId !== "string" || eventTypeId.length === 0) {
      invalidInput(response, invalidFields, { eventTypeId: "Укажите идентификатор типа встречи." });
      return;
    }
    const start = parseUtcStart(startsAt);
    if (!start) {
      invalidInput(response, invalidFields, { startsAt: "Укажите время в UTC со знаком Z." });
      return;
    }
    if (typeof guestName !== "string" || guestName.trim().length === 0) {
      invalidInput(response, invalidFields, { guestName: "Укажите имя." });
      return;
    }
    if (
      typeof guestEmail !== "string" ||
      guestEmail.trim() !== guestEmail ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)
    ) {
      invalidInput(response, invalidFields, { guestEmail: "Укажите корректный email." });
      return;
    }
    if (comment !== undefined && typeof comment !== "string") {
      invalidInput(response, invalidFields, { comment: "Комментарий должен быть текстом." });
      return;
    }

    try {
      const result = confirmBooking({ eventTypeId, start, guestName, guestEmail, comment });
      response.status(result.status).json(result.body);
    } catch (error) {
      console.error("Could not save a booking", error);
      response.status(503).json({
        code: "TEMPORARY_UNAVAILABLE",
        message: "Не удалось сохранить запись. Попробуйте позже.",
      });
    }
  });

  return router;
}
