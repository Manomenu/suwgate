import type { Rule } from "eslint";

const EFFECTS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect", "useEffectEvent"]);
const REACT = new Set(["react", "preact/compat"]);

export const noEffects: Rule.RuleModule = {
    meta: {
        type: "problem",
        schema: [],
        docs: { description: "Refuse React's effect hooks: what an effect does has a hook of React that does not hide it" },
        messages: {
            effect: "Do not use {{name}}: compute a value during render, react to an event in its handler, read data with use() or an action (useActionState), subscribe to something outside React with useSyncExternalStore, set up or clean up a DOM node in a ref callback that returns its cleanup, and reset state with a key.",
        },
    },
    create(context) {
        const namespaces = new Set<string>();
        return {
            ImportDeclaration(node) {
                if (typeof node.source.value !== "string" || !REACT.has(node.source.value)) return;
                for (const specifier of node.specifiers) {
                    if (specifier.type !== "ImportSpecifier") {
                        namespaces.add(specifier.local.name);
                        continue;
                    }
                    const imported = specifier.imported;
                    const name = imported.type === "Identifier" ? imported.name : String(imported.value);
                    if (EFFECTS.has(name)) context.report({ node: specifier, messageId: "effect", data: { name } });
                }
            },
            MemberExpression(node) {
                const property = node.property;
                const name =
                    property.type === "Identifier" && !node.computed
                        ? property.name
                        : property.type === "Literal" && typeof property.value === "string"
                          ? property.value
                          : undefined;
                if (name === undefined || !EFFECTS.has(name)) return;
                if (node.object.type !== "Identifier" || !namespaces.has(node.object.name)) return;
                context.report({ node, messageId: "effect", data: { name } });
            },
        };
    },
};
