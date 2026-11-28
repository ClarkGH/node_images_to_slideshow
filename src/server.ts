// Entry point: read the settings and listen. Everything else is in app.ts.
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";

const config = readConfig(process.env);

createApp().listen(config.port, () => {
  console.log(`Server listening at http://localhost:${config.port}`);
});
