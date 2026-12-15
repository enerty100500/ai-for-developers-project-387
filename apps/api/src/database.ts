import { DatabaseSync } from "node:sqlite";

export function openDatabase(path: string) {
  const database = new DatabaseSync(path, { timeout: 1_000 });
  database.exec(`
    CREATE TABLE IF NOT EXISTS event_types (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      event_type_id TEXT NOT NULL REFERENCES event_types(id),
      starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
      guest_name TEXT NOT NULL,
      guest_email TEXT NOT NULL,
      comment TEXT
    ) STRICT;

    CREATE INDEX IF NOT EXISTS bookings_ends_at ON bookings (ends_at);
    CREATE INDEX IF NOT EXISTS bookings_starts_at ON bookings (starts_at);
  `);
  try {
    database.exec("BEGIN IMMEDIATE");
    const bookingColumns = database.prepare("PRAGMA table_info(bookings)").all() as { name: string }[];
    if (!bookingColumns.some(({ name }) => name === "cancelled_at")) {
      database.exec("ALTER TABLE bookings ADD COLUMN cancelled_at INTEGER");
    }
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    database.close();
    throw error;
  }
  return database;
}
