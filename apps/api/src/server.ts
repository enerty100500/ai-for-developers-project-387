import { createApp } from "./app.js";
import { openDatabase } from "./database.js";

const port = Number(process.env.PORT ?? 3000);
const database = openDatabase(process.env.DATABASE_PATH ?? "calendar.sqlite");
createApp(database).listen(port, "0.0.0.0", () => {
  console.log(`API listening on http://0.0.0.0:${port}`);
});
