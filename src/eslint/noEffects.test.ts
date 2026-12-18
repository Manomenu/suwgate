import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import { noEffects } from "./noEffects.ts";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { sourceType: "module" } });
const effect = [{ messageId: "effect" }];

tester.run("suwgate/no-effects", noEffects, {
    valid: [
        { code: 'import { use, useActionState, useSyncExternalStore } from "react";' },
        { code: 'import React from "react";\nReact.useState(0);' },
        { code: 'import { useEffect } from "./effects";\nuseEffect();' },
        { code: "const React = { useEffect() {} };\nReact.useEffect();" },
        { code: 'export { useState } from "react";' },
        { code: 'const { useState } = require("react");' },
        { code: 'import React from "react";\nconst { useState } = React;' },
    ],
    invalid: [
        { code: 'import { useEffect } from "react";', errors: effect },
        { code: 'import { useLayoutEffect as layout } from "react";', errors: effect },
        { code: 'import { useInsertionEffect } from "react";', errors: effect },
        { code: 'import { useEffectEvent } from "react";', errors: effect },
        { code: 'import React from "react";\nReact.useEffect(() => {});', errors: effect },
        { code: 'import * as R from "react";\nR["useLayoutEffect"](() => {});', errors: effect },
        { code: 'import { useEffect, useState } from "react";\nuseState(0);', errors: effect },
        { code: 'import React from "react";\nconst { useEffect } = React;', errors: effect },
        { code: 'export { useEffect } from "react";', errors: effect },
        { code: 'export * from "react";', errors: [{ messageId: "everything" }] },
        { code: 'const { useLayoutEffect } = require("react");', errors: effect },
        { code: 'const React = require("react");\nReact.useEffect(() => {});', errors: effect },
    ],
});
