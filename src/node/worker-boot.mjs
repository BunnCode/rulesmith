// Plain-JS entry for worker threads: registers the tsx loader, then loads the TS worker.
import { register } from "tsx/esm/api";
register();
await import("./worker.ts");
