import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

const guest = {
  eventTypeId: "review",
  startsAt: "2026-12-15T07:00:00Z",
  guestName: "Анна",
  guestEmail: "anna@example.com",
};

function bookingClient(port: number) {
  const url = `http://127.0.0.1:${port}`;

  function post(path: string, body: string) {
    return fetch(`${url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  return {
    async addEventType(id: string, durationMinutes: number) {
      const response = await post("/event-types", JSON.stringify({
        id,
        title: id,
        description: "",
        durationMinutes,
      }));
      assert.equal(response.status, 201);
      await response.json();
    },
    book(body: unknown) {
      return post("/bookings", JSON.stringify(body));
    },
    bookJson(body: string) {
      return post("/bookings", body);
    },
    cancel(id: string) {
      return fetch(`${url}/bookings/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    },
    getSlots() {
      return fetch(`${url}/event-types/review/slots`);
    },
    getBookings() {
      return fetch(`${url}/bookings`);
    },
  };
}

async function startCalendar(t: TestContext, databasePath = ":memory:") {
  let now = Date.parse("2026-12-15T06:59:00Z");
  let nowCalls = 0;
  let queuedNowValues: number[] = [];
  const database = openDatabase(databasePath);
  const server = createApp(database, () => {
    nowCalls += 1;
    return queuedNowValues.shift() ?? now;
  }).listen(0, "127.0.0.1");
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
  return {
    ...bookingClient(port),
    setNow(value: string) {
      now = Date.parse(value);
    },
    setNowSequence(...values: string[]) {
      queuedNowValues = values.map(Date.parse);
    },
    resetNowCalls() {
      nowCalls = 0;
    },
    nowCallCount() {
      return nowCalls;
    },
  };
}

function createLegacyDatabase(path: string) {
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE event_types (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0)
    ) STRICT;
    CREATE TABLE bookings (
      id TEXT PRIMARY KEY,
      event_type_id TEXT NOT NULL REFERENCES event_types(id),
      starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
      guest_name TEXT NOT NULL,
      guest_email TEXT NOT NULL,
      comment TEXT
    ) STRICT;
    INSERT INTO event_types VALUES ('review', 'Review', '', 60);
    INSERT INTO bookings VALUES (
      'existing', 'review', 1797318000000, 1797321600000, 'Guest', 'guest@example.com', NULL
    );
  `);
  legacy.close();
}

test("the guest confirms a booking and gets their complete reservation in UTC", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const response = await calendar.book({
    ...guest,
    endsAt: "2026-12-15T07:15:00Z",
    comment: "Обсудим итоги",
  });

  assert.equal(response.status, 201);
  const { id, ...booking } = await response.json();
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  assert.deepEqual(booking, {
    ...guest,
    startsAt: "2026-12-15T07:00:00.000Z",
    endsAt: "2026-12-15T08:00:00.000Z",
    comment: "Обсудим итоги",
  });
});

test("the owner sees all upcoming bookings in chronological order across event types", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  await calendar.addEventType("consultation", 30);

  const latest = await calendar.book({
    ...guest,
    startsAt: "2026-12-15T10:00:00Z",
  });
  assert.equal(latest.status, 201);
  const { id: latestId } = await latest.json();

  const earliest = await calendar.book({
    ...guest,
    startsAt: "2026-12-15T07:00:00Z",
  });
  assert.equal(earliest.status, 201);
  await earliest.json();

  const startingNow = await calendar.book({
    ...guest,
    startsAt: "2026-12-15T08:00:00Z",
  });
  assert.equal(startingNow.status, 201);
  await startingNow.json();

  const next = await calendar.book({
    eventTypeId: "consultation",
    startsAt: "2026-12-15T09:00:00Z",
    guestName: "Иван",
    guestEmail: "ivan@example.com",
    comment: "Нужна консультация",
  });
  assert.equal(next.status, 201);
  const { id: nextId } = await next.json();

  calendar.setNow("2026-12-15T08:00:00Z");
  const response = await calendar.getBookings();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [
    {
      id: nextId,
      eventTypeId: "consultation",
      startsAt: "2026-12-15T09:00:00.000Z",
      endsAt: "2026-12-15T09:30:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
      comment: "Нужна консультация",
    },
    {
      ...guest,
      id: latestId,
      startsAt: "2026-12-15T10:00:00.000Z",
      endsAt: "2026-12-15T11:00:00.000Z",
    },
  ]);
});

test("booking rejects malformed data, including non-UTC and impossible timestamps", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const cases = {
    "offset instead of Z": { startsAt: "2026-12-15T10:00:00+03:00" },
    "impossible date": { startsAt: "2026-02-30T07:00:00Z" },
    "missing event type": { eventTypeId: undefined },
    "missing start": { startsAt: undefined },
    "blank name": { guestName: "  " },
    "missing email": { guestEmail: undefined },
    "invalid email": { guestEmail: "not-an-email" },
    "non-text comment": { comment: 123 },
  };
  for (const [label, overrides] of Object.entries(cases)) {
    const response = await calendar.book({ ...guest, ...overrides });
    assert.equal(response.status, 400, label);
    const error = await response.json();
    assert.equal(error.code, "INVALID_INPUT", label);
    assert.equal(typeof error.fieldErrors[Object.keys(overrides)[0]], "string", label);
  }

  const malformed = await calendar.bookJson("{");
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, "INVALID_INPUT");
});

test("booking distinguishes an unknown event type from a time that is off the schedule", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const missingType = await calendar.book({ ...guest, eventTypeId: "unknown" });
  assert.equal(missingType.status, 404);
  assert.equal((await missingType.json()).code, "EVENT_TYPE_NOT_FOUND");

  for (const startsAt of [
    "2026-12-15T07:01:00Z", // Not on a quarter-hour.
    "2026-12-15T07:00:00.000001Z", // Not on a quarter-hour, even at sub-millisecond precision.
    "2026-12-15T14:15:00Z", // Ends after 18:00 Moscow time.
    "2026-12-19T07:00:00Z", // Saturday.
    "2026-12-29T07:00:00Z", // The 15th Moscow date.
  ]) {
    const response = await calendar.book({ ...guest, startsAt });
    assert.equal(response.status, 422, startsAt);
    assert.equal((await response.json()).code, "INVALID_SLOT", startsAt);
  }
});

test("booking rechecks a displayed slot that has reached its start time", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const availability = await calendar.getSlots();
  assert.equal(availability.status, 200);
  const { slots } = await availability.json();
  assert.deepEqual(slots[0], {
    startsAt: "2026-12-15T07:00:00.000Z",
    endsAt: "2026-12-15T08:00:00.000Z",
  });

  calendar.setNow("2026-12-15T07:00:00Z");
  const response = await calendar.book({ ...guest, startsAt: slots[0].startsAt });
  assert.equal(response.status, 422);
  assert.equal((await response.json()).code, "INVALID_SLOT");
});

test("booking rejects a partial overlap across event types and allows adjacency", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  await calendar.addEventType("consultation", 30);

  const reserved = await calendar.book(guest);
  assert.equal(reserved.status, 201);
  await reserved.json();

  const overlap = await calendar.book({
    ...guest,
    eventTypeId: "consultation",
    startsAt: "2026-12-15T07:30:00Z",
  });
  assert.equal(overlap.status, 409);
  assert.equal((await overlap.json()).code, "SLOT_TAKEN");

  const adjacent = await calendar.book({
    ...guest,
    eventTypeId: "consultation",
    startsAt: "2026-12-15T08:00:00Z",
  });
  assert.equal(adjacent.status, 201);
  const booking = await adjacent.json();
  assert.equal(booking.endsAt, "2026-12-15T08:30:00.000Z");
  assert.equal(Object.hasOwn(booking, "comment"), false);
});

test("parallel overlapping bookings to independent servers persist only the winning confirmation", { timeout: 10_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-bookings-"));
  const path = join(directory, "bookings.sqlite");
  const workers: { worker: Worker; exited: Promise<unknown> }[] = [];
  t.after(async () => {
    for (const { worker } of workers) {
      worker.postMessage("close");
    }
    await Promise.all(workers.map(({ exited }) => exited));
    await rm(directory, { recursive: true, force: true });
  });

  async function startIndependentServer() {
    const worker = new Worker(
      new URL("fixtures/booking-server.mjs", import.meta.url),
      { workerData: path, execArgv: [] },
    );
    const exited = new Promise((resolve) => worker.once("exit", resolve));
    workers.push({ worker, exited });
    const [port] = await Promise.race([
      once(worker, "message"),
      exited.then(() => { throw new Error("Booking test server did not start"); }),
    ]);
    assert.equal(typeof port, "number");
    return bookingClient(port);
  }

  const first = await startIndependentServer();
  const second = await startIndependentServer();
  await first.addEventType("review", 60);
  await first.addEventType("consultation", 30);

  const responses = await Promise.all([
    first.book(guest),
    second.book({
      ...guest,
      eventTypeId: "consultation",
      startsAt: "2026-12-15T07:30:00Z",
    }),
  ]);
  const statuses = responses.map(({ status }) => status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  const payloads = await Promise.all(responses.map((response) => response.json()));
  const conflict = payloads[responses.findIndex(({ status }) => status === 409)];
  assert.equal(conflict.code, "SLOT_TAKEN");

  const confirmation = payloads[responses.findIndex(({ status }) => status === 201)];
  const bookings = await second.getBookings();
  assert.equal(bookings.status, 200);
  assert.deepEqual(await bookings.json(), [confirmation]);
});

test("temporary SQLite locks return 503 and the guest can retry after release", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-bookings-"));
  const path = join(directory, "bookings.sqlite");
  const calendar = await startCalendar(t, path);
  const blocker = openDatabase(path);
  t.after(async () => {
    blocker.close();
    await rm(directory, { recursive: true, force: true });
  });
  await calendar.addEventType("review", 60);

  // A competing write transaction prevents BEGIN IMMEDIATE.
  blocker.exec("BEGIN IMMEDIATE");
  const unavailableAtBegin = await calendar.book(guest);
  assert.equal(unavailableAtBegin.status, 503);
  assert.equal((await unavailableAtBegin.json()).code, "TEMPORARY_UNAVAILABLE");
  blocker.exec("ROLLBACK");

  // An active reader lets the booking write start but prevents COMMIT.
  blocker.exec("BEGIN");
  blocker.prepare("SELECT id FROM event_types").get();
  const unavailableAtCommit = await calendar.book(guest);
  assert.equal(unavailableAtCommit.status, 503);
  assert.equal((await unavailableAtCommit.json()).code, "TEMPORARY_UNAVAILABLE");
  blocker.exec("ROLLBACK");

  const retry = await calendar.book(guest);
  assert.equal(retry.status, 201);
  await retry.json();
});

test("the owner cancels a future booking and the freed slot can be booked again", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const created = await calendar.book(guest);
  const { id } = await created.json();

  const cancelled = await calendar.cancel(id);
  assert.equal(cancelled.status, 204);
  assert.equal(await cancelled.text(), "");
  assert.deepEqual(await (await calendar.getBookings()).json(), []);

  const slots = await (await calendar.getSlots()).json() as {
    slots: { startsAt: string; endsAt: string }[];
  };
  assert.ok(slots.slots.some(({ startsAt, endsAt }) =>
    startsAt === "2026-12-15T07:00:00.000Z" && endsAt === "2026-12-15T08:00:00.000Z",
  ));

  const replacement = await calendar.book(guest);
  assert.equal(replacement.status, 201);
  const bookings = await (await calendar.getBookings()).json();
  assert.equal(bookings.length, 1);
});

test("cancellation returns 404 for an unknown booking and 409 when repeated or already started", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);

  const missing = await calendar.cancel("missing");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, "BOOKING_NOT_FOUND");

  const created = await calendar.book(guest);
  const { id } = await created.json();
  assert.equal((await calendar.cancel(id)).status, 204);
  const repeated = await calendar.cancel(id);
  assert.equal(repeated.status, 409);
  assert.equal((await repeated.json()).code, "BOOKING_NOT_CANCELLABLE");

  const startedBooking = await calendar.book({
    ...guest,
    startsAt: "2026-12-15T08:00:00Z",
  });
  const started = await startedBooking.json();
  calendar.setNow(started.startsAt);
  const tooLate = await calendar.cancel(started.id);
  assert.equal(tooLate.status, 409);
  assert.equal((await tooLate.json()).code, "BOOKING_NOT_CANCELLABLE");
});

test("cancellation uses one timestamp when the booking start is crossed during the request", async (t) => {
  const calendar = await startCalendar(t);
  await calendar.addEventType("review", 60);
  const created = await calendar.book(guest);
  const { id } = await created.json();
  const startsAt = Date.parse(guest.startsAt);
  const firstTime = startsAt - 1;

  calendar.setNowSequence(new Date(firstTime).toISOString(), new Date(startsAt + 1).toISOString());
  calendar.resetNowCalls();
  const cancelled = await calendar.cancel(id);

  assert.equal(cancelled.status, 204);
  assert.equal(calendar.nowCallCount(), 1);
});

test("temporary SQLite locks preserve the booking and a cancellation can be retried", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-cancel-"));
  const path = join(directory, "bookings.sqlite");
  const calendar = await startCalendar(t, path);
  const blocker = openDatabase(path);
  t.after(async () => {
    blocker.close();
    await rm(directory, { recursive: true, force: true });
  });
  await calendar.addEventType("review", 60);
  const created = await calendar.book(guest);
  const { id } = await created.json();

  blocker.exec("BEGIN IMMEDIATE");
  const unavailable = await calendar.cancel(id);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, "TEMPORARY_UNAVAILABLE");
  blocker.exec("ROLLBACK");
  assert.equal((await (await calendar.getBookings()).json()).length, 1);
  assert.equal((await calendar.cancel(id)).status, 204);
});

test("parallel cancellation requests from independent servers produce one success and one conflict", { timeout: 10_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-cancel-"));
  const path = join(directory, "bookings.sqlite");
  const workers: { worker: Worker; exited: Promise<unknown> }[] = [];
  t.after(async () => {
    for (const { worker } of workers) {
      worker.postMessage("close");
    }
    await Promise.all(workers.map(({ exited }) => exited));
    await rm(directory, { recursive: true, force: true });
  });

  async function startIndependentServer() {
    const worker = new Worker(
      new URL("fixtures/booking-server.mjs", import.meta.url),
      { workerData: path, execArgv: [] },
    );
    const exited = new Promise((resolve) => worker.once("exit", resolve));
    workers.push({ worker, exited });
    const [port] = await Promise.race([
      once(worker, "message"),
      exited.then(() => { throw new Error("Booking test server did not start"); }),
    ]);
    assert.equal(typeof port, "number");
    return bookingClient(port);
  }

  const first = await startIndependentServer();
  const second = await startIndependentServer();
  await first.addEventType("review", 60);
  const created = await first.book(guest);
  const { id } = await created.json();

  const responses = await Promise.all([first.cancel(id), second.cancel(id)]);
  assert.deepEqual(
    responses.map(({ status }) => status).sort((a, b) => a - b),
    [204, 409],
  );
  assert.deepEqual(await (await second.getBookings()).json(), []);
});

test("opening a legacy database adds the cancellation column without hiding existing bookings", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-migration-"));
  const path = join(directory, "bookings.sqlite");
  const workers: { worker: Worker; exited: Promise<unknown> }[] = [];
  t.after(async () => {
    for (const { worker } of workers) {
      worker.postMessage("close");
    }
    await Promise.all(workers.map(({ exited }) => exited));
    await rm(directory, { recursive: true, force: true });
  });

  createLegacyDatabase(path);

  const worker = new Worker(
    new URL("fixtures/booking-server.mjs", import.meta.url),
    { workerData: path, execArgv: [] },
  );
  const exited = new Promise((resolve) => worker.once("exit", resolve));
  workers.push({ worker, exited });
  const [port] = await Promise.race([
    once(worker, "message"),
    exited.then(() => { throw new Error("Booking test server did not start"); }),
  ]);
  assert.equal(typeof port, "number");
  const calendar = bookingClient(port);
  const existingBookings = await calendar.getBookings();
  assert.equal(existingBookings.status, 200);
  assert.deepEqual(await existingBookings.json(), [{
    id: "existing",
    eventTypeId: "review",
    startsAt: "2026-12-15T07:00:00.000Z",
    endsAt: "2026-12-15T08:00:00.000Z",
    guestName: "Guest",
    guestEmail: "guest@example.com",
  }]);

  assert.equal((await calendar.cancel("existing")).status, 204);
  assert.deepEqual(await (await calendar.getBookings()).json(), []);
});

test("concurrent server startup safely migrates a legacy database", { timeout: 10_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "calendar-migration-race-"));
  const path = join(directory, "bookings.sqlite");
  const workers: { worker: Worker; exited: Promise<unknown> }[] = [];
  t.after(async () => {
    for (const { worker } of workers) {
      worker.postMessage("close");
    }
    await Promise.all(workers.map(({ exited }) => exited));
    await rm(directory, { recursive: true, force: true });
  });
  createLegacyDatabase(path);

  async function startIndependentServer() {
    const worker = new Worker(
      new URL("fixtures/booking-server.mjs", import.meta.url),
      { workerData: path, execArgv: [] },
    );
    const exited = new Promise((resolve) => worker.once("exit", resolve));
    workers.push({ worker, exited });
    const [port] = await Promise.race([
      once(worker, "message"),
      exited.then(() => { throw new Error("Booking test server did not start"); }),
    ]);
    assert.equal(typeof port, "number");
    return bookingClient(port);
  }

  const [first, second] = await Promise.all([startIndependentServer(), startIndependentServer()]);
  for (const calendar of [first, second]) {
    const existingBookings = await calendar.getBookings();
    assert.equal(existingBookings.status, 200);
    assert.deepEqual(await existingBookings.json(), [{
      id: "existing",
      eventTypeId: "review",
      startsAt: "2026-12-15T07:00:00.000Z",
      endsAt: "2026-12-15T08:00:00.000Z",
      guestName: "Guest",
      guestEmail: "guest@example.com",
    }]);
  }
  assert.equal((await first.cancel("existing")).status, 204);
  assert.deepEqual(await (await second.getBookings()).json(), []);
});
