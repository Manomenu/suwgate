import type { Guard } from "../../gate/contract.ts";
import { criteriaKinds } from "./criteriaKinds.ts";
import { criterionTests } from "./criterionTests.ts";
import { specAuthors } from "./specAuthors.ts";

export const criteriaGuards: readonly Guard[] = [criteriaKinds, criterionTests, specAuthors];
