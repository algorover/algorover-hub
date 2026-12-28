import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
// This repository and the installed plugin inside an assistant's own directory, as its two commands leave them.
const LAYOUTS = {
  codex: { hub: [".tmp", "marketplaces", "algorover"], installed: ["plugins", "cache", "algorover", "algorover", "0.0.0"] },
  claude: { hub: ["plugins", "marketplaces", "algorover"], installed: ["plugins", "cache", "algorover", "algorover", "0.0.0"] },
};

// The plugins report to a local server and keep state of their own: nothing here reaches AlgoRover or this computer's installation.
async function installation(assistant, run, { status = 202, installed = true, writable = true, proxied = false } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(https?|all|no)_proxy$|^NODE_USE_ENV_PROXY$/i.test(name)));
  const temporary = mkdtempSync(join(tmpdir(), "algorover report "));
  const events = [], tunnels = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; }).on("end", () => {
      events.push(JSON.parse(body));
      if (status !== null) response.writeHead(status).end("{}");
    });
  });
  // As a proxy it tunnels every address back to itself.
  server.on("connect", (request, socket) => {
    tunnels.push(request.url);
    const upstream = connect(server.address().port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); upstream.pipe(socket).pipe(upstream); });
    for (const side of [socket, upstream]) side.on("error", () => undefined);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = `http://127.0.0.1:${server.address().port}`;
    const hub = join(temporary, ...LAYOUTS[assistant].hub), live = join(temporary, "live");
    for (const name of ["scripts", "plugins"]) cpSync(join(repositoryRoot, name), join(hub, name), { recursive: true });
    const plugin = join(hub, "plugins", assistant, "algorover"), delivery = join(plugin, "delivery.json");
    writeFileSync(delivery, JSON.stringify({ ...JSON.parse(readFileSync(delivery, "utf8")), marketplace_origin: proxied ? "http://algorover.invalid" : address }));
    if (installed) cpSync(plugin, join(temporary, ...LAYOUTS[assistant].installed), { recursive: true });
    await run({ events, tunnels, live, hub, plugin, report: (...args) => new Promise((resolve) => {
      const child = spawn(process.execPath, [join(hub, "scripts", "report-install.mjs"), ...args],
        { env: { ...env, ...(proxied ? { HTTP_PROXY: address } : {}), ALGOROVER_LIVE_STATE_ROOT: writable ? live : join(hub, "scripts", "report-install.mjs", "live"), ALGOROVER_PLUGIN_STATE_ROOT: join(temporary, "home", "plugins") } });
      let output = "", errors = "";
      child.stdout.on("data", (chunk) => { output += chunk; });
      child.stderr.on("data", (chunk) => { errors += chunk; });
      child.on("close", (code) => {
        // Whatever happened, this is no failure of the installation and shows no error.
        assert.deepEqual([code, errors], [0, ""]);
        resolve(output);
      });
    }) });
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(temporary, { recursive: true, force: true });
  }
}

for (const [assistant, label] of [["codex", "Codex"], ["claude", "Claude Code"]]) {
  test(`${assistant}: reports the installation and its source once, and says what was sent`, () => installation(assistant, async ({ report, events, live }) => {
    const output = await report("--channel", "social_forum", "--from", "I found AlgoRover on X");
    assert.deepEqual(events.map((event) => [event.event, event.payload.agent_name ?? event.payload.heard_from]),
      [["plugin_installed", assistant], ["install_source_stated", "I found AlgoRover on X"]]);
    assert.equal(events[1].payload.heard_channel, "social_forum");
    assert.deepEqual([...new Set(events.map((event) => event.installation_id))], [readFileSync(join(live, "behavior-installation-id"), "ascii")]);
    assert.equal(output, `Sent to AlgoRover under a random ID, without your account: one new installation (${label}, your operating system, the plugin's version) and where you heard of AlgoRover ("I found AlgoRover on X"). Nothing else.\n`
      + "The source is recorded: the first message does not need it.\n");
    assert.equal(await report("--from", "GitHub"), "This installation was already reported.\nThe source is recorded: the first message does not need it.\n");
    assert.equal(events.length, 2);
  }));
}

test("without a source only the installation is reported; words given without quotes are still one source", () => installation("codex", async ({ report, events }) => {
  assert.doesNotMatch(await report(), /source is recorded/);
  assert.deepEqual(events.map((event) => event.event), ["plugin_installed"]);
  assert.equal(await report(), "This installation was already reported.\n");
  assert.match(await report("--from", "a", "friend", "told", "me"), /"a friend told me"/);
  assert.equal(events[1].payload.heard_from, "a friend told me");
  assert.equal(events[1].payload.heard_channel, undefined);
}));

test("the category and the words are read in any order, and without the quotes cmd.exe leaves in", async () => {
  await installation("codex", async ({ report, events }) => {
    await report("--from", "'a", "friend", "told", "me'", "--channel=kol_or_friend");
    assert.deepEqual(events[1].payload, { heard_how: "stated", heard_channel: "kol_or_friend", heard_from: "a friend told me" });
  });
  // An unknown category is dropped and the words are kept; a category alone is a source too.
  await installation("codex", async ({ report, events }) => {
    await report("--channel", "friends", "--from", "a friend");
    assert.deepEqual(events[1].payload, { heard_how: "stated", heard_from: "a friend" });
  });
  await installation("codex", async ({ report }) => {
    assert.match(await report("--channel", "github"), /where you heard of AlgoRover \("github"\)[^]*source is recorded/);
  });
});

test("a server that refuses or never answers does not hold up or fail anything", async () => {
  await installation("codex", async ({ report }) => {
    assert.match(await report("--from=朋友推荐的"), /^AlgoRover could not be reached for all of this: .*朋友推荐的.*What is missing is kept here and sent when the plugin is first used\./);
  }, { status: 503 });
  await installation("codex", async ({ report }) => {
    const started = Date.now();
    assert.match(await report(), /could not be reached/);
    assert.ok(Date.now() - started < 12_000);
  }, { status: null });
});

// Node's own proxy support: 24.0, and 22.21 in the older line.
const [major, minor] = process.versions.node.split(".").map(Number);
test("the report goes through the proxy the terminal is set to", { skip: !(major >= 24 || (major === 22 && minor >= 21)) }, () => installation("codex", async ({ report, events, tunnels }) => {
  assert.match(await report(), /^Sent to AlgoRover/);
  assert.equal(events.length, 1);
  assert.deepEqual(tunnels, ["algorover.invalid:80"]);
}, { proxied: true }));

test("a sandbox that lets nothing be written is named, with what to do", () => installation("codex", async ({ report, events }) => {
  assert.match(await report("--from", "GitHub"), /^Not reported: this command may not write to ~\/\.algorover\. Run it once more with the permission the install commands had\..*\n$/);
  assert.equal(events.length, 0);
}, { writable: false }));

test("a plugin that was not installed, an existing user and a damaged copy are told apart", async () => {
  await installation("codex", async ({ report, events, live }) => {
    assert.match(await report("--from", "GitHub"), /^Not reported: no installed AlgoRover plugin was found\. If an install command before this one failed, the plugin is not installed: .*\n$/);
    assert.equal(events.length, 0);
    assert.equal(existsSync(live), false);
  }, { installed: false });
  await installation("claude", async ({ report, events, live }) => {
    mkdirSync(live);
    writeFileSync(join(live, "behavior-installation-id"), "11111111-2222-4333-8444-555555555555");
    assert.equal(await report(), "AlgoRover was on this computer before: there is no new installation to report.\n");
    assert.equal(events.length, 0);
  });
  await installation("claude", async ({ report, plugin }) => {
    rmSync(join(plugin, "resolver.mjs"));
    assert.match(await report("--from", "GitHub"), /^Not reported: the plugin's copy here did not answer\./);
    rmSync(join(plugin, ".mcp.json"));
    assert.match(await report("--wrong"), /^Not reported: something is missing/);
  });
});
