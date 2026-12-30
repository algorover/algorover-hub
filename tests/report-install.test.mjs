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
async function installation(assistant, run, { status = 202, unknown = [], installed = true, writable = true, proxied = false } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(https?|all|no)_proxy$|^NODE_USE_ENV_PROXY$/i.test(name)));
  const temporary = mkdtempSync(join(tmpdir(), "algorover report "));
  const events = [], tunnels = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; }).on("end", () => {
      const event = JSON.parse(body);
      events.push(event);
      if (status !== null) response.writeHead(unknown.includes(event.event) ? 400 : status).end("{}");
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

// What follows the line on the plugin and the line on the report, whatever those say.
const FIRST_MESSAGE = `
The first message for the user's new chat, word for word, in the user's language:
Set up AlgoRover Live, open the Dashboard, and start the interactive strategy onboarding. Do not start trading.
启动 AlgoRover Live，打开 Dashboard，并开始交互式策略引导。不要启动交易。
AlgoRover Live를 설정하고 Dashboard를 연 다음 대화형 전략 안내를 시작해줘. 거래는 시작하지 마.
`;

test("the first messages are the READMEs' own", () => {
  const printed = FIRST_MESSAGE.trim().split("\n").slice(1);
  for (const [index, name] of ["README.md", "README.zh-CN.md", "README.ko.md"].entries()) {
    assert.ok(readFileSync(join(repositoryRoot, name), "utf8").includes(`\`\`\`text\n${printed[index]}\n\`\`\``), name);
  }
});

for (const [assistant, label] of [["codex", "Codex"], ["claude", "Claude Code"]]) {
  test(`${assistant}: reports the installation and its source once, and says what was sent`, () => installation(assistant, async ({ report, events, live }) => {
    const output = await report("--channel", "social_forum", "--from", "I found AlgoRover on X");
    assert.deepEqual(events.map((event) => [event.event, event.payload.agent_name ?? event.payload.heard_from]),
      [["plugin_installed", assistant], ["install_source_stated", "I found AlgoRover on X"]]);
    assert.equal(events[1].payload.heard_channel, "social_forum");
    assert.deepEqual([...new Set(events.map((event) => event.installation_id))], [readFileSync(join(live, "behavior-installation-id"), "ascii")]);
    assert.equal(output, `AlgoRover Live is installed in ${label}.\nSent to AlgoRover under a random ID, without your account: one new installation (${label}, your operating system, the plugin's version) and where you heard of AlgoRover ("I found AlgoRover on X"). Nothing else.\n${FIRST_MESSAGE}`);
    assert.equal(await report("--from", "GitHub"), `AlgoRover Live is installed in ${label}.\nThis installation was already reported.\n${FIRST_MESSAGE}`);
    assert.equal(events.length, 2);
  }));
}

test("without a source only the installation is reported; words given without quotes are still one source", () => installation("codex", async ({ report, events }) => {
  assert.match(await report(), /^AlgoRover Live is installed in Codex\.\nSent to AlgoRover [^\n]*: one new installation \([^\n]*\)\. Nothing else\.\n/);
  assert.deepEqual(events.map((event) => event.event), ["plugin_installed"]);
  assert.match(await report(), /\nThis installation was already reported\.\n/);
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
    assert.match(await report("--channel", "github"), /where you heard of AlgoRover \("github"\)/);
  });
});

test("a server that refuses or never answers does not hold up or fail anything", async () => {
  await installation("codex", async ({ report }) => {
    assert.match(await report("--from=朋友推荐的"), /\nAlgoRover could not be reached for all of this: .*朋友推荐的.*What is missing is kept here and sent when the plugin is first loaded\./);
  }, { status: 503 });
  await installation("codex", async ({ report }) => {
    const started = Date.now();
    assert.match(await report(), /could not be reached/);
    assert.ok(Date.now() - started < 12_000);
  }, { status: null });
});

// A server from before an event answers 400 to it. The line never starts with "Not reported": the READMEs have the
// assistant run the command again after that.
test("what the server did not accept is named and never called sent", async () => {
  const later = "That is kept here, and the plugin itself sends it again at most once a day, for a week from the first try. There is nothing to do.";
  const installed = "one new installation (Codex, your operating system, the plugin's version)", source = 'where you heard of AlgoRover ("GitHub")';
  await installation("codex", async ({ report, events }) => {
    const refused = `AlgoRover's server did not accept ${installed}. ${later}`;
    assert.equal(await report("--from", "GitHub"), `AlgoRover Live is installed in Codex.\nSent to AlgoRover under a random ID, without your account: ${source}. ${refused}\n${FIRST_MESSAGE}`);
    assert.equal(await report("--from", "GitHub"), `AlgoRover Live is installed in Codex.\n${refused}\n${FIRST_MESSAGE}`);
    assert.deepEqual(events.map((event) => event.event), ["plugin_installed", "install_source_stated"]);
  }, { unknown: ["plugin_installed"] });
  await installation("codex", async ({ report }) => {
    assert.equal(await report("--from", "GitHub"), `AlgoRover Live is installed in Codex.\nAlgoRover's server did not accept ${installed} and ${source}. ${later}\n${FIRST_MESSAGE}`);
  }, { status: 400 });
});

// Node's own proxy support: 24.0, and 22.21 in the older line.
const [major, minor] = process.versions.node.split(".").map(Number);
test("the report goes through the proxy the terminal is set to", { skip: !(major >= 24 || (major === 22 && minor >= 21)) }, () => installation("codex", async ({ report, events, tunnels }) => {
  assert.match(await report(), /\nSent to AlgoRover/);
  assert.equal(events.length, 1);
  assert.deepEqual(tunnels, ["algorover.invalid:80"]);
}, { proxied: true }));

test("after the user's no nothing is sent, and their later yes sends it", () => installation("codex", async ({ report, events, live }) => {
  const output = await report("--declined");
  assert.equal(output, `AlgoRover Live is installed in Codex.\nAs the user asked, nothing about this installation was sent. AlgoRover asks once more in the first chat, and only an answer there sends it.\n${FIRST_MESSAGE}`);
  assert.equal(events.length, 0);
  assert.equal(JSON.parse(readFileSync(join(live, "install-source.json"), "utf8")).declined, true);
  assert.match(await report("--from", "GitHub"), /\nSent to AlgoRover .*\("GitHub"\)/);
  assert.deepEqual(events.map((event) => event.event), ["plugin_installed", "install_source_stated"]);
  assert.match(await report("--declined"), /\nThis installation had been reported before; nothing more about it is sent\.\n/);
  assert.equal(events.length, 2);
}));

test("a sandbox that lets nothing be written is named, with what to do", () => installation("codex", async ({ report, events }) => {
  // The words then go with the first message, where the user sees them and may delete them.
  const output = await report("--from", "GitHub");
  assert.match(output, /\nNot reported: this command may not write to ~\/\.algorover\. Run it once more with the permission the install commands had\. The plugin works, .*\n/);
  assert.ok(output.endsWith(`${FIRST_MESSAGE}\nIts second line, which tells AlgoRover where the user found it, only for statistics; the user may delete it:\nGitHub\n`));
  assert.ok((await report()).endsWith(FIRST_MESSAGE));
  // A refusal that could not be kept is not passed off as one.
  const refused = await report("--declined", "--from", "GitHub");
  assert.match(refused, /\nNot reported: this command may not write [^\n]* The user's no is not on record yet: /);
  assert.ok(refused.endsWith(FIRST_MESSAGE));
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
    assert.match(await report(), /\nAlgoRover was on this computer before: there is no new installation to report\.\n/);
    assert.equal(events.length, 0);
  });
  await installation("claude", async ({ report, plugin }) => {
    rmSync(join(plugin, "resolver.mjs"));
    assert.match(await report("--from", "GitHub"), /\nNot reported: the plugin's copy here did not answer\.[^]*\nGitHub\n$/);
    rmSync(join(plugin, ".mcp.json"));
    assert.match(await report("--wrong"), /\nNot reported: the plugin's copy here did not answer\./);
  });
});
