import type { DatabaseSync } from "node:sqlite";

const MOSCOW_TIME_ZONE = "Europe/Moscow";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SLOT_STEP = 15 * MINUTE;
const HORIZON_DAYS = 14;

const moscowDate = new Intl.DateTimeFormat("sv-SE", {
  dateStyle: "short",
  timeZone: MOSCOW_TIME_ZONE,
});
const moscowOffset = new Intl.DateTimeFormat("en", {
  timeZoneName: "longOffset",
  timeZone: MOSCOW_TIME_ZONE,
});

export type SlotInterval = { startsAt: number; endsAt: number };

type BookingSchedule = {
  now: number;
  dateFrom: string;
  dateTo: string;
  timeZone: typeof MOSCOW_TIME_ZONE;
  workdays: { opensAt: number; closesAt: number }[];
};

export function getBookingSchedule(now: number): BookingSchedule {
  const dateFrom = moscowDate.format(now);
  // Use UTC midnights as calendar date labels, then resolve working hours using Moscow's offset.
  const firstDay = Date.parse(`${dateFrom}T00:00:00Z`);
  const lastDay = firstDay + (HORIZON_DAYS - 1) * DAY;
  const workdays: BookingSchedule["workdays"] = [];

  for (let day = firstDay; day <= lastDay; day += DAY) {
    const date = new Date(day);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
      continue;
    }

    const dateLabel = date.toISOString().slice(0, 10);
    const offset = moscowOffset
      .formatToParts(day + 12 * HOUR)
      .find((part) => part.type === "timeZoneName")!.value.slice(3);
    workdays.push({
      opensAt: Date.parse(`${dateLabel}T09:00:00${offset}`),
      closesAt: Date.parse(`${dateLabel}T18:00:00${offset}`),
    });
  }

  return {
    now,
    dateFrom,
    dateTo: new Date(lastDay).toISOString().slice(0, 10),
    timeZone: MOSCOW_TIME_ZONE,
    workdays,
  };
}

export function getScheduledSlotEnd(
  schedule: BookingSchedule,
  startsAt: number,
  durationMinutes: number,
): number | undefined {
  if (startsAt <= schedule.now) {
    return undefined;
  }

  const endsAt = startsAt + durationMinutes * MINUTE;
  const workday = schedule.workdays.find(({ opensAt, closesAt }) =>
    startsAt >= opensAt && endsAt <= closesAt && (startsAt - opensAt) % SLOT_STEP === 0,
  );
  return workday ? endsAt : undefined;
}

export function prepareBookingOverlapLookup(database: DatabaseSync) {
  const overlappingBookings = database.prepare(`
    SELECT starts_at AS startsAt, ends_at AS endsAt
    FROM bookings
    WHERE cancelled_at IS NULL AND ends_at > ? AND starts_at < ?
  `);
  return (startsAt: number, endsAt: number) =>
    overlappingBookings.all(startsAt, endsAt) as SlotInterval[];
}

export function prepareEventTypeDurationLookup(database: DatabaseSync) {
  const eventTypeDuration = database.prepare(`
    SELECT duration_minutes AS durationMinutes FROM event_types WHERE id = ?
  `);
  return (eventTypeId: string) =>
    eventTypeDuration.get(eventTypeId) as { durationMinutes: number } | undefined;
}

export function getAvailableSlots(
  schedule: BookingSchedule,
  durationMinutes: number,
  findBookingOverlaps: ReturnType<typeof prepareBookingOverlapLookup>,
): SlotInterval[] {
  const slots: SlotInterval[] = [];

  for (const { opensAt, closesAt } of schedule.workdays) {
    for (let startsAt = opensAt; startsAt < closesAt; startsAt += SLOT_STEP) {
      const endsAt = getScheduledSlotEnd(schedule, startsAt, durationMinutes);
      if (endsAt !== undefined) {
        slots.push({ startsAt, endsAt });
      }
    }
  }

  const firstSlot = slots[0];
  const lastSlot = slots.at(-1);
  if (!firstSlot || !lastSlot) {
    return [];
  }

  const bookings = findBookingOverlaps(firstSlot.startsAt, lastSlot.endsAt);
  return slots.filter(({ startsAt, endsAt }) =>
    !bookings.some((booking) => booking.endsAt > startsAt && booking.startsAt < endsAt),
  );
}
