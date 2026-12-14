import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

type Slot = { startsAt: string; endsAt: string };
type Availability = {
  dateFrom: string;
  dateTo: string;
  timeZone: string;
  slots: Slot[];
};

async function startCalendar(t: TestContext, utcNow: string) {
  let now = Date.parse(utcNow);
  const database = openDatabase(":memory:");
  const server = createApp(database, () => now).listen(0, "127.0.0.1");
  t.after(async () => {
    try {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    } finally {
      database.close();
    }
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const addEventType = database.prepare(`
    INSERT INTO event_types (id, title, description, duration_minutes) VALUES (?, ?, ?, ?)
  `);
  addEventType.run("consultation", "Консультация", "Обсудим ваш вопрос", 30);

  function getSlots(eventTypeId = "consultation") {
    return fetch(`http://127.0.0.1:${port}/event-types/${encodeURIComponent(eventTypeId)}/slots`);
  }

  return {
    database,
    addEventType,
    getSlots,
    setNow: (value: string) => {
      now = Date.parse(value);
    },
  };
}

async function readAvailability(response: Response): Promise<Availability> {
  assert.equal(response.status, 200);
  return response.json();
}

test("the 14 inclusive dates move at Moscow midnight rather than UTC midnight", async (t) => {
  const calendar = await startCalendar(t, "2026-12-13T20:59:59.999Z");
  const before = await readAvailability(await calendar.getSlots());
  assert.equal(before.dateFrom, "2026-12-13");
  assert.equal(before.dateTo, "2026-12-26");
  assert.equal(before.timeZone, "Europe/Moscow");

  calendar.setNow("2026-12-13T21:00:00.000Z");
  const after = await readAvailability(await calendar.getSlots());
  assert.equal(after.dateFrom, "2026-12-14");
  assert.equal(after.dateTo, "2026-12-27");
  assert.equal(after.timeZone, "Europe/Moscow");
  assert.deepEqual(after.slots[0], {
    startsAt: "2026-12-14T06:00:00.000Z",
    endsAt: "2026-12-14T06:30:00.000Z",
  });
  assert.deepEqual(after.slots.at(-1), {
    startsAt: "2026-12-25T14:30:00.000Z",
    endsAt: "2026-12-25T15:00:00.000Z",
  });
});

test("slots start strictly in the future on weekday quarter-hours and may end at 18:00 Moscow time", async (t) => {
  const calendar = await startCalendar(t, "2026-12-15T07:00:00.000Z");
  const { dateFrom, dateTo, slots } = await readAvailability(await calendar.getSlots());
  assert.equal(dateFrom, "2026-12-15");
  assert.equal(dateTo, "2026-12-28");
  assert.deepEqual([...new Set(slots.map(({ startsAt }) => startsAt.slice(0, 10)))], [
    "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
    "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25",
    "2026-12-28",
  ]);
  const today = slots.filter(({ startsAt }) => startsAt.startsWith("2026-12-15"));
  assert.equal(today.length, 30);
  assert.deepEqual(today.slice(0, 2), [
    { startsAt: "2026-12-15T07:15:00.000Z", endsAt: "2026-12-15T07:45:00.000Z" },
    { startsAt: "2026-12-15T07:30:00.000Z", endsAt: "2026-12-15T08:00:00.000Z" },
  ]);
  assert.deepEqual(today.at(-1), {
    startsAt: "2026-12-15T14:30:00.000Z",
    endsAt: "2026-12-15T15:00:00.000Z",
  });
});

test("bookings for another event type block partial overlaps and allow adjacency on both sides", async (t) => {
  const calendar = await startCalendar(t, "2026-12-15T05:45:00.000Z");
  calendar.addEventType.run("review", "Обзор", "Обсудим итоги", 45);
  calendar.database.prepare(`
    INSERT INTO bookings (id, event_type_id, starts_at, ends_at, guest_name, guest_email)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    "existing-booking",
    "review",
    Date.parse("2026-12-15T07:15:00.000Z"),
    Date.parse("2026-12-15T08:00:00.000Z"),
    "Гость",
    "guest@example.com",
  );

  const { slots } = await readAvailability(await calendar.getSlots());
  const aroundBooking = slots.filter(({ startsAt }) =>
    startsAt >= "2026-12-15T06:45:00.000Z" && startsAt <= "2026-12-15T08:00:00.000Z",
  );
  assert.deepEqual(aroundBooking, [
    { startsAt: "2026-12-15T06:45:00.000Z", endsAt: "2026-12-15T07:15:00.000Z" },
    { startsAt: "2026-12-15T08:00:00.000Z", endsAt: "2026-12-15T08:30:00.000Z" },
  ]);
});

test("an unknown event type returns 404 EVENT_TYPE_NOT_FOUND", async (t) => {
  const calendar = await startCalendar(t, "2026-12-15T07:00:00.000Z");
  const response = await calendar.getSlots("not-found");
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    code: "EVENT_TYPE_NOT_FOUND",
    message: "Тип встречи не найден.",
  });
});
