import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, Request, type RequestId, RequestInbox, sessionOf, ThingsList, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { McpServerKind } from "../contract.ts";
import { permissionFor } from "../tool-policy.ts";
import { httpMcp } from "./http-server.ts";

test("tool policy applies to the original tool name, including unusual property names", () => {
	const tools = JSON.parse('{"echo":"allow","__proto__":"ask"}');
	assert.equal(permissionFor({ fallback: "block", tools }, "echo"), "allow");
	assert.equal(permissionFor({ fallback: "block", tools }, "__proto__"), "ask");
	assert.equal(permissionFor({ fallback: "block", tools }, "constructor"), "block");
	assert.equal(permissionFor({ fallback: "block", tools }, "unconfigured"), "block");
});

test("only Admin can manage a server's policy; Use cannot bypass Block or Ask", async () => {
	const http = await httpMcp();
	// Tests in a built checkout use its MCP. The override also lets an installed Pi test a draft in isolation.
	const builtIn = process.env.PI_MCP_TEST_BUILT_IN;
	const pi = await testServer(builtIn ? { builtIn } : {}, context);
	try {
		const admin = await owner(pi, context);
		const by = { kind: "person", person: admin.person } as const;
		const { project, server, session } = await pi.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { workspace: project } = await makeWorkspace(things, Project, {
				workspace: await things.pi({}, ctx), name: "Test", input: { folder: ids.folder(pi.home) }, by,
			}, ctx);
			const { thing: server } = await makeThing(things, McpServerKind, {
				workspace: project, name: "Test MCP", input: { transport: { kind: "http", url: http.url } }, by,
			}, ctx);
			const { workspace: session } = await makeWorkspace(things, SessionWorkspace, {
				workspace: project, name: "Agent", input: {}, by,
			}, ctx);
			return { project, server, session: sessionOf(session) };
		}, context);
		const editor = await person(pi, { name: "Editor", in: [project], role: "editor" }, context);
		const input = { workspace: project, thing: server };
		await (await pi.client(editor, context)).root(async (ctx) => {
			const ref = await ctx.get(McpServerKind.contract, input);
			assert.ok(withTicks(ref, "configure"), "can manage the connection");
			assert.equal(withTicks(ref, "manageToolPolicy"), undefined, "cannot change tool permissions");
		}, context);
		const set = async (mode: "allow" | "block" | "ask") => (await pi.client(admin, context)).root(async (ctx) => {
			const ref = await ctx.get(McpServerKind.contract, input);
			const manage = withTicks(ref, "manageToolPolicy")!;
			await manage.setToolPolicy({ policy: { fallback: "block", tools: { echo: mode } } }, ctx);
		}, context);
		const call = () => pi.host.root(async (ctx) => {
			const use = withTicks(await ctx.get(McpServerKind.contract, { workspace: session, thing: server }), "use")!;
			await until(use.status, (s) => s.kind === "connected", within("MCP connection", ctx));
			return use.call({ tool: "echo", arguments: { text: "hello", confirm: true } }, ctx);
		}, context, { principal: { kind: "worker", session } });
		await set("block");
		await assert.rejects(call(), /blocked by its administrator/);
		await set("ask");
		await assert.rejects(call(), /requires approval/);
		await set("allow");
		assert.deepEqual(await call(), { content: [{ type: "text", text: "hello" }] });
	} finally {
		await pi.close(context);
		await http.close();
	}
});

test("an Ask call parks for a human, and a reviewed call reaches the MCP exactly once", { timeout: 90_000 }, async () => {
	const http = await httpMcp();
	const builtIn = process.env.PI_MCP_TEST_BUILT_IN;
	const pi = await testServer({ ...(builtIn ? { builtIn } : {}), plugins: builtIn ? [] : [TEST_MODEL_PROVIDER] }, context);
	try {
		const admin = await owner(pi, context);
		const by = { kind: "person", person: admin.person } as const;
		const client = await pi.client(admin, context);
		const { project, server } = await pi.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { workspace: project } = await makeWorkspace(things, Project, {
				workspace: await things.pi({}, ctx), name: "Approval project", input: { folder: ids.folder(pi.home) }, by,
			}, ctx);
			const { thing: server } = await makeThing(things, McpServerKind, {
				workspace: project, name: "fastmail", input: { transport: { kind: "http", url: http.url } }, by,
			}, ctx);
			return { project, server };
		}, context);
		const setPolicy = () => client.root(async (ctx) => {
			const ref = await ctx.get(McpServerKind.contract, { workspace: project, thing: server });
			await withTicks(ref, "manageToolPolicy")!.setToolPolicy({ policy: { fallback: "block", tools: { echo: "ask" } } }, ctx);
		}, context);
		await setPolicy();
		const messages = ["approved", "rejected", "policy changed"];
		const provider = await testModelProvider(pi, { workspace: project, by: admin, script: [
			...messages.map((text) => callAnswer("codemode", {
				code: `return await tools.mcp__fastmail__echo({ text: ${JSON.stringify(text)} });`,
			})),
			"Finished.",
		] }, context);
		const session = await pi.host.root(async (ctx) => sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, {
			workspace: project, name: "Approval session", input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } }, by,
		}, ctx)).workspace), context);
		const direct = (request: RequestId, text: string) => pi.host.root(async (ctx) => {
			const use = withTicks(await ctx.get(McpServerKind.contract, { workspace: session, thing: server }), "use")!;
			return use.callApproved({ tool: "echo", arguments: { text }, request }, ctx);
		}, context, { principal: { kind: "worker", session } });
		await client.root(async (ctx) => {
			const rows = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(rows.list, (v) => v.rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (v) => v !== null, within("main conversation", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session, conversation: main });
			await withTicks(feed, "send")!.submit({ parts: ["Run the mock calls."], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const inbox = await ctx.get(RequestInbox, {});
			const watch = await inbox.revision.watch(ctx);
			async function ask(text: string, allow: boolean, beforeAnswer?: () => Promise<unknown>) {
				for (;;) {
					const rev = inbox.revision.value;
					const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
					if (row) {
						const request = await ctx.get(Request, { request: row.request });
						const card = await request.read({}, ctx);
						assert.equal(card.conversation?.session, session);
						assert.equal((card.input as { tool: string }).tool, "echo");
						assert.deepEqual(JSON.parse((card.input as { arguments: string }).arguments), { text });
						assert.ok(!http.toolCalls().some(({ arguments: arg }) => (arg as { text: string }).text === text));
						await assert.rejects(direct(row.request, text), /no matching, current approval/);
						await beforeAnswer?.();
						await request.answer!({ answer: { allow } }, ctx);
						return row.request;
					}
					await until(inbox.revision, (v) => v !== rev, within(`approval for ${text}`, ctx));
				}
			}
			try {
				const approved = await ask("approved", true);
				const rejected = await ask("rejected", false);
				await assert.rejects(direct(approved, "different arguments"), /no matching, current approval/);
				await assert.rejects(direct(approved, "approved"), /already used/);
				await assert.rejects(direct(rejected, "rejected"), /no matching, current approval/);
				await ask("policy changed", true, setPolicy);
				const read = withTicks(feed, "read")!;
				await until(read.view, (view) => (view as ConversationView | null)?.entries.some((entry) => {
					const m = entry.model?.[0];
					return m?.role === "assistant" && m.content.some((part) => part.type === "text" && part.text === "Finished.");
				}) === true, within("completed tool calls", ctx));
			} finally { await watch.stop(); }
		}, context);
		assert.deepEqual(http.toolCalls(), [{ name: "echo", arguments: { text: "approved" } }]);
	} finally {
		await pi.close(context);
		await http.close();
	}
});
