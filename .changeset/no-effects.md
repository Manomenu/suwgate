---
"@maniumek/suwgate": minor
---

The ESLint preset refuses React's effect hooks (`useEffect`, `useLayoutEffect`, `useInsertionEffect`, `useEffectEvent`) with the new rule `suwgate/no-effects`, and the `lint` step fails when a repository turns it off. Its message names what to use instead: a value computed during render, an event handler, `use()` or an action, `useSyncExternalStore`, a ref callback that returns its cleanup, a key. A repository that still uses an effect rewrites it before taking this version.
