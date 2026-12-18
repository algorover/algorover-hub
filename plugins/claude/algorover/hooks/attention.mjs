// Session-start notice. The local Runtime Host keeps a short summary of what needs the user's
// attention in <plugin state root>/attention/live.json; this script prints it in the form the
// assistant adds to the conversation's context. It reads that one file and nothing else: it never
// starts or calls the Runtime, opens the network or writes a file. Any problem means printing
// nothing and exiting 0, because a session-start hook must never break or delay a session.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const SCHEMA = "algorover-attention-summary-v1";
const MAX_FILE_BYTES = 8 * 1024;
const MAX_TEXT_CHARACTERS = 4000;
// The Host rewrites the file at least every minute; an older one may outlive its Runtime.
const STALE_AFTER_MS = 3 * 60 * 1000;
const IGNORED_AFTER_MS = 24 * 60 * 60 * 1000;

// The resolver's rule (resolver.mjs, pluginStateRoot): an explicit root must be absolute.
function pluginStateRoot() {
  const configured = process.env.ALGOROVER_PLUGIN_STATE_ROOT;
  if (configured === undefined) return join(homedir(), ".algorover-runtime-live-production", "plugins");
  return isAbsolute(configured) ? configured : null;
}

function readSummary(path) {
  if (!lstatSync(path).isFile()) return null; // a symlink, directory or device is not the Host's file
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const metadata = fstatSync(descriptor);
    if (!metadata.isFile() || metadata.size > MAX_FILE_BYTES) return null;
    // Text another account could write must not reach the assistant's context.
    if (process.platform !== "win32" && (metadata.mode & 0o022) !== 0) return null;
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(descriptor, buffer, length, buffer.length - length, length);
      if (count === 0) break;
      length += count;
    }
    return length > MAX_FILE_BYTES ? null : JSON.parse(buffer.toString("utf8", 0, length));
  } finally {
    closeSync(descriptor);
  }
}

function notice(summary, now) {
  if (summary === null || typeof summary !== "object" || summary.schema !== SCHEMA) return null;
  if (typeof summary.text !== "string" || typeof summary.generated_at !== "string") return null;
  const generatedAt = Date.parse(summary.generated_at);
  if (!Number.isFinite(generatedAt) || Math.abs(now - generatedAt) > IGNORED_AFTER_MS) return null;
  // Control characters other than the line feed are dropped; the cap counts characters, not bytes.
  const characters = Array.from(summary.text.replace(/(?!\n)\p{Cc}/gu, "").trim());
  if (characters.length === 0) return null;
  const text = characters.length > MAX_TEXT_CHARACTERS
    ? `${characters.slice(0, MAX_TEXT_CHARACTERS - 1).join("")}…`
    : characters.join("");
  if (now - generatedAt <= STALE_AFTER_MS) return text;
  const asOf = new Date(generatedAt).toISOString().slice(0, 19);
  return `This AlgoRover notice is as of ${asOf}Z; the AlgoRover Runtime may not be running now.\n${text}`;
}

try {
  const root = pluginStateRoot();
  const message = root === null ? null : notice(readSummary(join(root, "attention", "live.json")), Date.now());
  if (message !== null) {
    process.stdout.on("error", () => {});
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: message } })}\n`);
  }
} catch {
  // Missing, unreadable or malformed: nothing to say.
}
