import type { Rule } from "eslint";

type Declarator = Parameters<NonNullable<Rule.RuleListener["VariableDeclarator"]>>[0];
type Pattern = Declarator["id"];
type Expression = NonNullable<Declarator["init"]>;
type Key = Parameters<NonNullable<Rule.RuleListener["MemberExpression"]>>[0]["property"];
type Node = Extract<Rule.ReportDescriptorLocation, { node: unknown }>["node"];

const EFFECTS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect", "useEffectEvent"]);
const REACT = "react";

function nameOf(key: Key, computed: boolean): string | undefined {
    if (key.type === "Identifier" && !computed) return key.name;
    if (key.type === "Literal" && typeof key.value === "string") return key.value;
    return undefined;
}

function isRequireOfReact(node: Expression): boolean {
    return (
        node.type === "CallExpression" &&
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        node.arguments[0]?.type === "Literal" &&
        node.arguments[0].value === REACT
    );
}

export const noEffects: Rule.RuleModule = {
    meta: {
        type: "problem",
        schema: [],
        docs: { description: "Refuse React's effect hooks: what an effect does has a hook of React that does not hide it" },
        messages: {
            effect: "Do not use {{name}}: compute a value during render, react to an event in its handler, read data with use() or an action (useActionState), subscribe to something outside React with useSyncExternalStore, set up or clean up a DOM node in a ref callback that returns its cleanup, and reset state with a key.",
            everything: "Do not re-export everything of React: it passes its effect hooks on; name the hooks you re-export.",
        },
    },
    create(context) {
        const namespaces = new Set<string>();
        const report = (node: Node, name: string | undefined) => {
            if (name !== undefined && EFFECTS.has(name)) context.report({ node, messageId: "effect", data: { name } });
        };
        const reportPattern = (pattern: Pattern) => {
            if (pattern.type === "Identifier") namespaces.add(pattern.name);
            if (pattern.type !== "ObjectPattern") return;
            for (const property of pattern.properties) {
                if (property.type === "Property") report(property, nameOf(property.key, property.computed));
            }
        };
        return {
            ImportDeclaration(node) {
                if (node.source.value !== REACT) return;
                for (const specifier of node.specifiers) {
                    if (specifier.type === "ImportSpecifier") report(specifier, nameOf(specifier.imported, false));
                    else namespaces.add(specifier.local.name);
                }
            },
            ExportNamedDeclaration(node) {
                if (node.source?.value !== REACT) return;
                for (const specifier of node.specifiers) report(specifier, nameOf(specifier.local, false));
            },
            ExportAllDeclaration(node) {
                if (node.source.value === REACT) context.report({ node, messageId: "everything" });
            },
            VariableDeclarator(node) {
                if (node.init === null || node.init === undefined) return;
                const fromNamespace = node.init.type === "Identifier" && namespaces.has(node.init.name);
                if (fromNamespace || isRequireOfReact(node.init)) reportPattern(node.id);
            },
            MemberExpression(node) {
                if (node.object.type !== "Identifier" || !namespaces.has(node.object.name)) return;
                report(node, nameOf(node.property, node.computed));
            },
        };
    },
};
