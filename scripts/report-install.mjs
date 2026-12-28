#!/usr/bin/env node
// The last of the README's three install commands: reports, under a random id, that the AlgoRover Live plugin was installed.
//
//   node "$HOME/.codex/.tmp/marketplaces/algorover/scripts/report-install.mjs" [--channel social_forum --from 'I found AlgoRover on X']
//   node "$HOME/.claude/plugins/marketplaces/algorover/scripts/report-install.mjs" [--channel social_forum --from 'I found AlgoRover on X']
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

// The two commands may have failed before this one: only a plugin that is really there is reported.
function installedAssistant() {
  const versions = join(root, "..", "..", "..", "plugins", "cache", "algorover", "algorover");
  const installed = existsSync(versions) && readdirSync(versions).some((version) => existsSync(join(versions, version, "resolver.mjs")));
  return installed ? ASSISTANTS[basename(join(root, "..", ".."))] : undefined;
}

// Where the user heard of AlgoRover: its category (--channel) and their own words (--from). Everything up to the next
// option belongs to the last one, also when the shell split it or left its quotes in, as cmd.exe does with single ones.
function statedSource(options) {
  const given = { channel: [], from: [] };
  let into = null;
  for (const option of options) {
    const [, name, value] = /^--(channel|from)(?:=(.*))?$/s.exec(option) ?? [];
    if (name !== undefined) into = given[name];
    const word = name === undefined ? option : value;
    if (into !== null && word !== undefined) into.push(word);
  }
  const text = (words) => words.join(" ").trim().replace(/^(['"])(.*)\1$/s, "$2");
  return { channel: text(given.channel), from: text(given.from) };
}

// The plugin's own bridge keeps the installation id and sends the events, so this script holds no copy of either.
function report(assistant, { channel, from }) {
  const plugin = join(root, "plugins", assistant, "algorover");
  const { env } = JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8")).mcpServers["algorover-live"];
  // Node's fetch takes the terminal's proxy settings (HTTPS_PROXY) only when told to; older versions ignore this.
  const result = spawnSync(process.execPath, [join(plugin, "resolver.mjs"), "live", "installed", assistant, from, channel],
    { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", timeout: 15_000, windowsHide: true, env: { NODE_USE_ENV_PROXY: "1", ...process.env, ...env } });
  if (!result.stdout) return null;
  const value = JSON.parse(result.stdout);
  return value.schema === "algorover-installed-v1" ? value : null;
}

const LATER = "The plugin works, and reports the installation itself when it is first used.";
function outcome() {
  const assistant = installedAssistant();
  if (assistant === undefined) return ["Not reported: no installed AlgoRover plugin was found. If an install command before this one failed, the plugin is not installed: run them again, then this one."];
  const reported = report(assistant.name, statedSource(process.argv.slice(2)));
  if (reported === null) return [`Not reported: the plugin's copy here did not answer. ${LATER}`];
  if (reported.report === "failed") {
    return [`Not reported: this command may not write to ~/.algorover. Run it once more with the permission the install commands had. ${LATER}`];
  }
  const parts = [reported.new_installation && `one new installation (${assistant.label}, your operating system, the plugin's version)`,
    reported.new_source && `where you heard of AlgoRover ("${reported.source}")`].filter(Boolean).join(" and ");
  const lines = [reported.report === "none" ? "AlgoRover was on this computer before: there is no new installation to report."
    : reported.report === "owed" ? `AlgoRover could not be reached for all of this: ${parts || "the installation"}. What is missing is kept here and sent when the plugin is first used.`
      : parts ? `Sent to AlgoRover under a random ID, without your account: ${parts}. Nothing else.` : "This installation was already reported."];
  if (reported.source) lines.push("The source is recorded: the first message does not need it.");
  return lines;
}

let lines;
try { lines = outcome(); } catch { lines = [`Not reported: something is missing from the plugin's copy here. ${LATER}`]; }
process.stdout.write(`${lines.join("\n")}\n`);
