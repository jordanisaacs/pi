import { bool, custom, editor, nul, obj, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { mcpPlugin } from "./plugin.ts";

const MAX_REVIEW = 20_000;
const APPROVAL_LIFETIME = 15 * 60_000;
export const DISPATCH_WINDOW = 2 * 60_000;

const Review = obj({
	server: str({ min: 1, max: 200 }),
	serverName: str({ min: 1, max: 200 }),
	session: SessionId,
	tool: str({ min: 1, max: 1024 }),
	arguments: str({ max: MAX_REVIEW }),
	scope: str({ min: 64, max: 64 }),
});
export type ToolApprovalReview = Static<typeof Review>;

const Answer = obj({ allow: bool() });
const Result = obj({ approvedMcpCall: union([Review, nul()]) });

/** The server's resolver attests to the actual input reviewed in the request, not input submitted with the answer. */
export const McpToolApproval = mcpPlugin.request("tool-approval", {
	version: 1,
	input: Review,
	answer: Answer,
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	lasts: APPROVAL_LIFETIME,
	answeredBy: { atLeast: editor },
	resolve: (input) => custom<Static<typeof Answer>, typeof Result>(
		({ responses }) => {
			const choice = responses[0];
			return choice === undefined ? undefined : { approvedMcpCall: choice.kind === "answer" && choice.answer.allow === true
				? input : null };
		},
		Result,
	),
	describe: ({ serverName, tool }) => `Run ${tool} on ${serverName}?`,
	waiting: "Waiting for a person to approve the MCP call",
});

/** A lossless, bounded human review; invisible formatting controls are not rendered as controls. */
export function reviewArguments(value: unknown): string | undefined {
	const text = JSON.stringify(value, null, 2)?.replace(/[\u007f-\u009f\p{Cf}\u2028\u2029]/gu, (c) =>
		Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""),
	);
	return text !== undefined && text.length <= MAX_REVIEW ? text : undefined;
}

export function approves(result: unknown, expected: Omit<ToolApprovalReview, "serverName">): boolean {
	if (result === null || typeof result !== "object" || !("approvedMcpCall" in result)) return false;
	const review = result.approvedMcpCall;
	if (review === null || typeof review !== "object") return false;
	return Object.entries(expected).every(([key, value]) => Object.hasOwn(review, key) && Reflect.get(review, key) === value);
}
