#!/usr/bin/env node
// The last of the README's three install commands. It checks that the AlgoRover Live plugin is really installed, reports
// this installation to AlgoRover under a random id, and prints the first message for the user's new chat.
//
//   node "$HOME/.codex/.tmp/marketplaces/algorover/scripts/report-install.mjs" [--channel social_forum --from 'I found AlgoRover on X']
//   node "$HOME/.claude/plugins/marketplaces/algorover/scripts/report-install.mjs" [--channel social_forum --from 'I found AlgoRover on X']
//
// With --declined, which is only for a user who was asked and said no, it reports nothing and has the plugin keep that answer.
//
// The two commands before it install the plugin; this one installs and changes nothing. It runs from the copy of this
// repository they left on the computer, so it downloads nothing. It always exits 0, since the plugin works either way,
// and says what became of the report: a line that starts with "Not reported" names the reason and what to do.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Each assistant keeps its copy of this repository in <own directory>/<this>/marketplaces/algorover.
const ASSISTANTS = { ".tmp": { name: "codex", label: "Codex" }, plugins: { name: "claude", label: "Claude Code" } };
// The READMEs' own first messages.
const FIRST_MESSAGES = [
  "Set up AlgoRover Live, open the Dashboard, and start the interactive strategy onboarding. Do not start trading.",
  "启动 AlgoRover Live，打开 Dashboard，并开始交互式策略引导。不要启动交易。",
  "AlgoRover Live를 설정하고 Dashboard를 연 다음 대화형 전략 안내를 시작해줘. 거래는 시작하지 마.",
];

// The two commands may have failed before this one: only a plugin that is really there is reported.
function installedAssistant() {
  const versions = join(root, "..", "..", "..", "plugins", "cache", "algorover", "algorover");
  const installed = existsSync(versions) && readdirSync(versions).some((version) => existsSync(join(versions, version, "resolver.mjs")));
  return installed ? ASSISTANTS[basename(join(root, "..", ".."))] : undefined;
}

// Where the user heard of AlgoRover: its category (--channel) and their own words (--from). Everything up to the next
// option belongs to the last one, also when the shell split it or left its quotes in, as cmd.exe does with single ones.
function readOptions(options) {
  const given = { channel: [], from: [] };
  let into = null;
  for (const option of options) {
    const [, name, value] = /^--(channel|from)(?:=(.*))?$/s.exec(option) ?? [];
    if (name !== undefined) into = given[name];
    const word = name === undefined ? option : value;
    if (into !== null && word !== undefined) into.push(word);
  }
  const text = (words) => words.join(" ").trim().replace(/^(['"])(.*)\1$/s, "$2");
  return { channel: text(given.channel), from: text(given.from), declined: options.includes("--declined") };
}

// The plugin's own bridge keeps the installation id and sends the events, so this script holds no copy of either.
function report(assistant, { channel, from, declined }) {
  const plugin = join(root, "plugins", assistant, "algorover");
  const { env } = JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8")).mcpServers["algorover-live"];
  // Node's fetch takes the terminal's proxy settings (HTTPS_PROXY) only when told to; older versions ignore this.
  const result = spawnSync(process.execPath, [join(plugin, "resolver.mjs"), "live", "installed", assistant, ...(declined ? ["", "", "declined"] : [from, channel])],
    { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", timeout: 15_000, windowsHide: true, env: { NODE_USE_ENV_PROXY: "1", ...process.env, ...env } });
  if (!result.stdout) return null;
  const value = JSON.parse(result.stdout);
  return value.schema === "algorover-installed-v1" ? value : null;
}

const AGAIN = "Run it once more with the permission the install commands had.";
const LATER = "The plugin works, and reports the installation itself when it is first loaded.";
function reportLine(label, declined, reported) {
  if (reported === null || reported.report === "failed") {
    const reason = reported === null ? "the plugin's copy here did not answer." : `this command may not write to ~/.algorover. ${AGAIN}`;
    return `Not reported: ${reason} ${declined ? "The user's no is not on record yet: until it is, the plugin reports the installation when it is first loaded." : LATER}`;
  }
  if (reported.report === "none") return "AlgoRover was on this computer before: there is no new installation to report.";
  if (reported.report === "declined") {
    const kept = reported.sent_before ? "This installation had been reported before; nothing more about it is sent." : "As the user asked, nothing about this installation was sent.";
    // With a source on record there is nothing left to ask.
    return reported.source ? kept : `${kept} AlgoRover asks once more in the first chat, and only an answer there sends it.`;
  }
  const texts = { installation: `one new installation (${label}, your operating system, the plugin's version)`, source: `where you heard of AlgoRover ("${reported.source}")` };
  const list = (names) => names.map((name) => texts[name]).join(" and ");
  const refused = reported.refused ?? [];
  const parts = list([reported.new_installation && "installation", reported.new_source && "source"].filter((name) => name && !refused.includes(name)));
  if (reported.report === "owed") return `AlgoRover could not be reached for all of this: ${parts || "the installation"}. What is missing is kept here and sent when the plugin is first loaded.`;
  const sent = `Sent to AlgoRover under a random ID, without your account: ${parts}.`;
  // Not "Not reported": the READMEs have the assistant run this again after that, which changes nothing here.
  if (reported.report === "refused") return `${parts ? `${sent} ` : ""}AlgoRover's server did not accept ${list(refused)}. That is kept here, and the plugin itself sends it again at most once a day, for a week from the first try. There is nothing to do.`;
  return parts ? `${sent} Nothing else.` : "This installation was already reported.";
}

function outcome() {
  const assistant = installedAssistant();
  if (assistant === undefined) return ["Not reported: no installed AlgoRover plugin was found. If an install command before this one failed, the plugin is not installed: run them again, then this one."];
  const options = readOptions(process.argv.slice(2));
  let reported = null;
  try { reported = report(assistant.name, options); } catch { /* something is missing from the plugin's copy here */ }
  const lines = [`AlgoRover Live is installed in ${assistant.label}.`, reportLine(assistant.label, options.declined, reported),
    "", "The first message for the user's new chat, word for word, in the user's language:", ...FIRST_MESSAGES];
  // Words that could not be recorded here still reach the plugin with that message.
  if (options.from && !options.declined && (reported === null || reported.report === "failed")) {
    lines.push("", "Its second line, which tells AlgoRover where the user found it, only for statistics; the user may delete it:", options.from);
  }
  return lines;
}

let lines;
try { lines = outcome(); } catch { lines = [`Not reported: the plugin's directory here could not be read. ${LATER}`]; }
process.stdout.write(`${lines.join("\n")}\n`);
