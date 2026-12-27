import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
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
