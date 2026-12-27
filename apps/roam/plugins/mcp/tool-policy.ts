import { map, obj, oneOf, type Static } from "@earendil-works/pi-roam/v1";

/** A choice for a tool's original name, before Pi applies an alias or disambiguation. */
export const McpToolPermission = oneOf("allow", "ask", "block");
export type McpToolPermission = Static<typeof McpToolPermission>;

export const McpToolPolicy = obj({
	fallback: McpToolPermission,
	tools: map(McpToolPermission),
});
export type McpToolPolicy = Static<typeof McpToolPolicy>;

/** Preserve access for existing server things until their administrator sets a policy. */
export const LEGACY_TOOL_POLICY: McpToolPolicy = { fallback: "allow", tools: {} };

/** No annotation, alias, inherited key, or call argument can grant a permission. */
export function permissionFor(policy: McpToolPolicy, tool: string): McpToolPermission {
	return Object.hasOwn(policy.tools, tool) ? policy.tools[tool]! : policy.fallback;
}
