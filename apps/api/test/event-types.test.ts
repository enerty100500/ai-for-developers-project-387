import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

async function startCatalog(t: TestContext) {
  const database = openDatabase(":memory:");
  const server = createApp(database).listen(0, "127.0.0.1");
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
  return { database, url: `http://127.0.0.1:${port}/event-types` };
}

test("the event type catalog returns exactly the types saved in SQLite", async (t) => {
  const { database, url } = await startCatalog(t);

  const emptyResponse = await fetch(url);
  assert.equal(emptyResponse.status, 200);
  assert.deepEqual(await emptyResponse.json(), []);

  database
    .prepare("INSERT INTO event_types (id, title, description, duration_minutes) VALUES (?, ?, ?, ?)")
    .run("consultation", "Консультация", "Обсудим ваш вопрос", 45);

  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [
    {
      id: "consultation",
      title: "Консультация",
      description: "Обсудим ваш вопрос",
      durationMinutes: 45,
    },
  ]);
});

const eventType = {
  id: "intro-30",
  title: "Знакомство",
  description: "Обсудим ваши задачи",
  durationMinutes: 30,
};

function postEventType(url: string, body: string) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

test("the owner creates an event type that guests can read in the catalog", async (t) => {
  const { url } = await startCatalog(t);
  const response = await postEventType(url, JSON.stringify(eventType));

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), eventType);

  const catalog = await fetch(url);
  assert.equal(catalog.status, 200);
  assert.deepEqual(await catalog.json(), [eventType]);
});

test("invalid event type submissions return an input error and leave the catalog empty", async (t) => {
  const { url } = await startCatalog(t);
  const cases = {
    "malformed JSON": "{",
    "non-object body": "[]",
    "missing id": JSON.stringify({ ...eventType, id: undefined }),
    "empty id": JSON.stringify({ ...eventType, id: "" }),
    "numeric id": JSON.stringify({ ...eventType, id: 123 }),
    "empty title": JSON.stringify({ ...eventType, title: "" }),
    "missing description": JSON.stringify({ ...eventType, description: undefined }),
    "non-string description": JSON.stringify({ ...eventType, description: false }),
    "zero duration": JSON.stringify({ ...eventType, durationMinutes: 0 }),
    "fractional duration": JSON.stringify({ ...eventType, durationMinutes: 1.5 }),
    "string duration": JSON.stringify({ ...eventType, durationMinutes: "30" }),
    "unsafe duration": JSON.stringify({ ...eventType, durationMinutes: 9_007_199_254_740_992 }),
  };

  for (const [label, body] of Object.entries(cases)) {
    const response = await postEventType(url, body);
    assert.equal(response.status, 400, label);
    const error = await response.json();
    assert.equal(error.code, "INVALID_INPUT", label);
    assert.equal(typeof error.message, "string", label);
  }

  const catalog = await fetch(url);
  assert.equal(catalog.status, 200);
  assert.deepEqual(await catalog.json(), []);
});

test("a duplicate event type id is rejected without changing the existing type", async (t) => {
  const { url } = await startCatalog(t);
  const created = await postEventType(url, JSON.stringify(eventType));
  assert.equal(created.status, 201);
  await created.json();

  const duplicate = await postEventType(url, JSON.stringify({ ...eventType, durationMinutes: 45 }));
  assert.equal(duplicate.status, 409);
  const error = await duplicate.json();
  assert.equal(error.code, "EVENT_TYPE_ID_TAKEN");
  assert.equal(typeof error.message, "string");

  const catalog = await fetch(url);
  assert.equal(catalog.status, 200);
  assert.deepEqual(await catalog.json(), [eventType]);
});

test("the owner can retry after a temporary SQLite write failure", async (t) => {
  const { database, url } = await startCatalog(t);
  database.exec("PRAGMA query_only = ON");

  const unavailable = await postEventType(url, JSON.stringify(eventType));
  assert.equal(unavailable.status, 503);
  const error = await unavailable.json();
  assert.equal(error.code, "TEMPORARY_UNAVAILABLE");
  assert.equal(typeof error.message, "string");

  database.exec("PRAGMA query_only = OFF");
  const retry = await postEventType(url, JSON.stringify(eventType));
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), eventType);
});
