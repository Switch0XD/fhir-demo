import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3100);
createApp().listen(port, "127.0.0.1", () => console.log(`FHIR demo on http://127.0.0.1:${port}/metadata`));
