import type { Guard } from "../../gate/contract.ts";
import { connectionHost } from "./connectionHost.ts";
import { migrationsUnchanged } from "./migrationsUnchanged.ts";
import { oneClock } from "./oneClock.ts";

export const databaseGuards: readonly Guard[] = [connectionHost, migrationsUnchanged, oneClock];
