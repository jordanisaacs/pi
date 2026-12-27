import { bool, type FacetHost, forbidden, method, obj, type PiRoamPrincipal, type RequestId, str } from "@earendil-works/pi-roam/v1";
import { KeyedLine } from "./keyed-line.ts";
import { mcpPlugin } from "./plugin.ts";

/** Persist a claim before dispatch. A crash or uncertain upstream reply never permits replay. */
const Used = mcpPlugin.document("tool-approvals-used", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ used: bool() }),
	initial: () => ({ used: false }),
	checkpointWhen: () => true,
});

export const ApprovalUse = mcpPlugin.local("approval-use", {
	version: 1,
	params: {},
	members: { take: method(obj({ request: str<RequestId>({ min: 1, max: 200 }) })) },
});

export function serveApprovalUse(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ApprovalUse, (_, self) => {
		const used = self.document(Used);
		const line = new KeyedLine<RequestId>();
		return {
			take: ({ request }, ctx) => line.run(request, ctx, () => self.tx(async (tx) => {
				const draft = await tx.draft(used, request);
				if (draft.used) throw forbidden("This MCP approval was already used.");
				draft.used = true;
			}, ctx)),
		};
	});
}
