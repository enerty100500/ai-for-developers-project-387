import express from "express";
import { fileURLToPath } from "node:url";
import {
  getAvailableSlots,
  getBookingSchedule,
  prepareBookingOverlapLookup,
  prepareEventTypeDurationLookup,
} from "./availability.js";
import { serializeBooking, type StoredBooking } from "./booking.js";
import { bookingCreation } from "./create-booking.js";
import { eventTypeCreation } from "./create-event-type.js";
import { openDatabase } from "./database.js";

export function createApp(database = openDatabase(":memory:"), now = Date.now) {
  const app = express();
  app.use("/event-types", eventTypeCreation(database));
  const listEventTypes = database.prepare(`
    SELECT id, title, description, duration_minutes AS durationMinutes
    FROM event_types
    ORDER BY id
  `);
  const findEventTypeDuration = prepareEventTypeDurationLookup(database);
  const findBookingOverlaps = prepareBookingOverlapLookup(database);
  app.use("/bookings", bookingCreation(database, now, findEventTypeDuration, findBookingOverlaps));
  const listUpcomingBookings = database.prepare(`
    SELECT id, event_type_id AS eventTypeId, starts_at AS startsAt, ends_at AS endsAt,
           guest_name AS guestName, guest_email AS guestEmail, comment
    FROM bookings
    WHERE cancelled_at IS NULL AND starts_at > ?
    ORDER BY starts_at
  `);

  app.get("/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.get("/event-types", (_request, response) => {
    try {
      response.status(200).json(listEventTypes.all());
    } catch (error) {
      console.error("Could not read event types", error);
      response.status(503).json({
        code: "TEMPORARY_UNAVAILABLE",
        message: "Каталог пока недоступен. Попробуйте позже.",
      });
    }
  });

  app.get("/event-types/:eventTypeId/slots", (request, response) => {
    try {
      const eventType = findEventTypeDuration(request.params.eventTypeId);
      if (!eventType) {
        response.status(404).json({
          code: "EVENT_TYPE_NOT_FOUND",
          message: "Тип встречи не найден.",
        });
        return;
      }

      const schedule = getBookingSchedule(now());
      const slots = getAvailableSlots(schedule, eventType.durationMinutes, findBookingOverlaps);
      response.status(200).json({
        dateFrom: schedule.dateFrom,
        dateTo: schedule.dateTo,
        timeZone: schedule.timeZone,
        slots: slots.map(({ startsAt, endsAt }) => ({
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
        })),
      });
    } catch (error) {
      console.error("Could not read available slots", error);
      response.status(503).json({
        code: "TEMPORARY_UNAVAILABLE",
        message: "Свободное время пока недоступно. Попробуйте позже.",
      });
    }
  });

  app.get("/bookings", (_request, response) => {
    try {
      const bookings = listUpcomingBookings.all(now()) as StoredBooking[];
      response.status(200).json(bookings.map(serializeBooking));
    } catch (error) {
      console.error("Could not read upcoming bookings", error);
      response.status(503).json({
        code: "TEMPORARY_UNAVAILABLE",
        message: "Предстоящие записи пока недоступны. Попробуйте позже.",
      });
    }
  });

  if (process.env.NODE_ENV === "production") {
    const webDistPath = fileURLToPath(new URL("../../web/dist", import.meta.url));
    app.use(express.static(webDistPath));
    app.get("/{*path}", (request, response, next) => {
      if (request.path.startsWith("/event-types") || request.path.startsWith("/bookings")) {
        next();
        return;
      }

      response.sendFile("index.html", { root: webDistPath }, (error) => {
        if (error) {
          next(error);
        }
      });
    });
  }

  return app;
}
