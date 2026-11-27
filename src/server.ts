// Entry point: read the settings and listen. Everything else is in app.ts.
import { createApp } from "./app.ts";
import { readPort } from "./config.ts";

const port = readPort(process.env);

createApp().listen(port, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
