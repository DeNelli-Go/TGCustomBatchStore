import http from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, rmSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const engine = process.env.MOSS_ENGINE || join(root, "..", "moss", "bin", "moss.js");
const stateDir = "/tmp/moss-store-test";
const statePath = join(stateDir, "state.json");
const PORT = 8099;

rmSync(stateDir, { recursive: true, force: true });
mkdirSync(stateDir, { recursive: true });

let updates = [];
let nextUpdate = 1;
let nextMessage = 100;
let calls = [];
let members = {};
let floodOnce = false;
let waiters = [];

const botName = "TestStoreBot";

function respond(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function wake() {
  const pending = waiters;
  waiters = [];
  for (const fn of pending) fn();
}

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : {};
    if (req.url === "/_control/push") {
      updates.push({ update_id: nextUpdate++, ...body });
      wake();
      return respond(res, 200, { ok: true });
    }
    if (req.url === "/_control/calls") return respond(res, 200, { calls });
    if (req.url === "/_control/flood") {
      floodOnce = true;
      return respond(res, 200, { ok: true });
    }
    if (req.url === "/_control/member") {
      members[`${body.chat}:${body.user}`] = body.status;
      return respond(res, 200, { ok: true });
    }
    if (req.url.startsWith("/bot")) {
      const method = req.url.split("/").pop();
      calls.push({ method, body });
      switch (method) {
        case "getMe":
          return respond(res, 200, { ok: true, result: { id: 999, is_bot: true, username: botName, first_name: "Moss Store" } });
        case "getUpdates": {
          const send = () => {
            const batch = updates;
            updates = [];
            respond(res, 200, { ok: true, result: batch });
          };
          if (updates.length) return send();
          const timer = setTimeout(() => {
            waiters = waiters.filter((fn) => fn !== check);
            send();
          }, 700);
          const check = () => {
            clearTimeout(timer);
            send();
          };
          waiters.push(check);
          return;
        }
        case "sendMessage":
          return respond(res, 200, { ok: true, result: { message_id: nextMessage++, chat: { id: body.chat_id }, text: body.text, date: Math.floor(Date.now() / 1000) } });
        case "editMessageText":
          return respond(res, 200, { ok: true, result: { message_id: body.message_id, chat: { id: body.chat_id }, text: body.text } });
        case "copyMessage":
          if (!body.from_chat_id) return respond(res, 400, { ok: false, description: "Bad Request: chat_id is empty" });
          if (floodOnce) {
            floodOnce = false;
            return respond(res, 429, { ok: false, error_code: 429, description: "Too Many Requests: retry after 1" });
          }
          return respond(res, 200, { ok: true, result: { message_id: nextMessage++ } });
        case "deleteMessage":
          return respond(res, 200, { ok: true, result: true });
        case "getChat": {
          const raw = String(body.chat_id);
          let id = Number(raw);
          if (Number.isNaN(id)) id = -1001234;
          return respond(res, 200, { ok: true, result: { id, title: "Channel " + raw, type: "channel", invite_link: "https://t.me/+invite" + raw } });
        }
        case "getChatMember":
          return respond(res, 200, { ok: true, result: { status: members[`${body.chat_id}:${body.user_id}`] || "left" } });
        case "answerCallbackQuery":
          return respond(res, 200, { ok: true, result: true });
        default:
          return respond(res, 200, { ok: false, description: "unknown method " + method });
      }
    }
    respond(res, 404, { ok: false });
  });
});

await new Promise((r) => server.listen(PORT, r));

const bot = spawn(process.execPath, [engine, "src/main.moss"], {
  cwd: root,
  env: {
    ...process.env,
    BOT_TOKEN: "TESTTOKEN",
    TELEGRAM_API_BASE: `http://127.0.0.1:${PORT}`,
    STATE_PATH: statePath,
    ADMIN_IDS: "1001",
    STORE_CHANNEL: "-1009999",
    FSUB_CHANNELS: "-1005555"
  }
});

let log = "";
const echo = process.env.MOSS_ECHO === "1";
bot.stdout.on("data", (d) => { log += d; if (echo) process.stdout.write("[bot] " + d); });
bot.stderr.on("data", (d) => { log += d; if (echo) process.stdout.write("[bot] " + d); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 6000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const hit = fn();
    if (hit) return hit;
    await sleep(60);
  }
  return null;
}

async function push(body) {
  await fetch(`http://127.0.0.1:${PORT}/_control/push`, { method: "POST", body: JSON.stringify(body) });
}

function textMessage(chat, from, text, extra = {}) {
  return { message: { message_id: nextMessage++, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: "private" }, from: { id: from, is_bot: false, first_name: "U" + from }, text, ...extra } };
}

function callback(chat, from, data, messageId) {
  return { callback_query: { id: "cb" + nextUpdate, from: { id: from, is_bot: false, first_name: "U" + from }, data, message: { message_id: messageId, chat: { id: chat, type: "private" }, date: 1 } } };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : "  -> " + detail}`);
}

const sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body);
const edits = () => calls.filter((c) => c.method === "editMessageText").map((c) => c.body);
const copies = () => calls.filter((c) => c.method === "copyMessage").map((c) => c.body);

function lastSentTo(chat) {
  const list = sent().filter((m) => String(m.chat_id) === String(chat));
  return list[list.length - 1];
}

try {
  const ready = await waitFor(() => log.includes("listening as @TestStoreBot"));
  check("bot boots and reports its username", !!ready, log.slice(0, 400));

  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  check("state file is written on first boot", state().settings.store_channel === -1009999, JSON.stringify(state().settings));

  await push(textMessage(1001, 1001, "/start"));
  const home = await waitFor(() => {
    const m = lastSentTo(1001);
    return m && m.text && m.text.includes("TGCustomBatchStore") ? m : null;
  });
  check("/start sends the home text", !!home, JSON.stringify(lastSentTo(1001)));
  check("/start carries the settings button for an admin", !!home && JSON.stringify(home.reply_markup || {}).includes("t:protect"));

  await push({ message: { message_id: 5001, date: 1, chat: { id: 1001, type: "private" }, from: { id: 1001, first_name: "Admin" }, photo: [{ file_id: "p1", width: 1, height: 1 }], caption: "keep me" } });
  const kept = await waitFor(() => {
    const m = lastSentTo(1001);
    return m && m.text && m.text.includes("?start=") ? m : null;
  });
  check("a forwarded file is copied into the storage channel", copies().some((c) => String(c.chat_id) === "-1009999" && String(c.from_chat_id) === "1001"), JSON.stringify(copies()));
  check("the admin gets a share link back", !!kept, JSON.stringify(lastSentTo(1001)));

  const token = kept ? (kept.text.match(/[?&]start=([A-Za-z0-9_-]+)/) || [])[1] || "" : "";
  const decoded = Buffer.from(token.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  check("the link decodes to the stored copy", /^copy_-1009999_\d+_\d+$/.test(decoded), decoded);

  await push(textMessage(2002, 2002, "/start " + token));
  const gate = await waitFor(() => {
    const m = lastSentTo(2002);
    return m && m.text && m.text.includes("Join first") ? m : null;
  });
  check("force subscribe stops a visitor who has not joined", !!gate, JSON.stringify(lastSentTo(2002)));
  check("the gate carries a join button and a retry", !!gate && JSON.stringify(gate.reply_markup).includes("Retry") && JSON.stringify(gate.reply_markup).includes("https://t.me/+invite"));

  await fetch(`http://127.0.0.1:${PORT}/_control/member`, { method: "POST", body: JSON.stringify({ chat: -1005555, user: 2002, status: "member" }) });
  const before = copies().length;
  await push(textMessage(2002, 2002, "/start " + token));
  const done = await waitFor(() => {
    const m = edits().filter((e) => String(e.chat_id) === "2002" && e.text.includes("Done"));
    return m.length ? m[m.length - 1] : null;
  });
  check("a member gets the content copied to them", copies().length > before && copies().some((c) => String(c.chat_id) === "2002"), JSON.stringify(copies().slice(-2)));
  check("the status message reports the delivery", !!done, JSON.stringify(edits().slice(-2)));
  check("the open is counted in the state file", (state().links[token] || {}).opens === 1, JSON.stringify(state().links[token]));

  await push(callback(1001, 1001, "t:protect", 42));
  const toggled = await waitFor(() => edits().find((e) => String(e.chat_id) === "1001" && e.text.includes("Protect content: <b>on</b>")));
  check("the settings panel toggles protect content", !!toggled, JSON.stringify(edits().slice(-1)));
  check("the toggle is saved without a restart", state().settings.protect === true, JSON.stringify(state().settings.protect));
  check("the callback is answered", calls.some((c) => c.method === "answerCallbackQuery"));

  await push(textMessage(2002, 2002, "/start " + token));
  await waitFor(() => copies().filter((c) => String(c.chat_id) === "2002").length >= 2);
  const protectedCopy = copies().filter((c) => String(c.chat_id) === "2002").pop();
  check("protect content reaches the copy", protectedCopy && protectedCopy.protect_content === true, JSON.stringify(protectedCopy));

  await push(callback(1001, 1001, "a", 42));
  await waitFor(() => state().settings.autodelete === 5);
  await push(callback(1001, 1001, "a", 42));
  await waitFor(() => state().settings.autodelete === 15);
  check("auto delete cycles through its steps", state().settings.autodelete === 15, JSON.stringify(state().settings.autodelete));

  await push(callback(1001, 1001, "cs:store", 42));
  await waitFor(() => sent().some((m) => m.text && m.text.includes("Forward a post from the channel")));
  await push(textMessage(1001, 1001, "-1007777"));
  const changed = await waitFor(() => sent().find((m) => m.text && m.text.includes("Storage channel") && m.text.includes("now")));
  check("a channel can be set from the panel by id", !!changed && state().settings.store_channel === -1007777, JSON.stringify(state().settings.store_channel));

  await push(textMessage(1001, 1001, "/batch https://t.me/c/1005555/1 https://t.me/c/1005555/100"));
  const tooBig = await waitFor(() => sent().find((m) => m.text && m.text.includes("more than 50")));
  check("a batch over the limit is refused", !!tooBig, JSON.stringify(lastSentTo(1001)));

  const linksBefore = sent().filter((x) => x.text && x.text.includes("Link ready")).length;
  await push(textMessage(1001, 1001, "/batch https://t.me/c/1005555/1 https://t.me/c/1005555/5"));
  const batchLink = await waitFor(() => {
    const m = sent().filter((x) => x.text && x.text.includes("Link ready"));
    return m.length > linksBefore ? m[m.length - 1] : null;
  });
  const batchToken = batchLink ? (batchLink.text.match(/[?&]start=([A-Za-z0-9_-]+)/) || [])[1] || "" : "";
  const batchDecoded = Buffer.from(batchToken.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  check("a batch link covers the whole range", batchDecoded === "copy_-1001005555_1_5", batchDecoded);

  const batchOfThree = Buffer.from("copy_-1009999_201_203").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await push(textMessage(2002, 2002, "/start " + batchOfThree));
  const menu = await waitFor(() => sent().find((m) => m.text && m.text.includes("items in this batch")));
  check("a batch link opens a menu instead of dumping it all", !!menu && JSON.stringify(menu.reply_markup || {}).includes("ball:"), JSON.stringify(menu && menu.reply_markup));
  await fetch(`http://127.0.0.1:${PORT}/_control/flood`, { method: "POST", body: "{}" });
  const copiesBeforeBatch = copies().length;
  await push(callback(2002, 2002, "ball:" + batchOfThree, 77));
  const batchDone = await waitFor(() => edits().find((e) => String(e.chat_id) === "2002" && e.text.includes("Done. 3 sent")), 15000);
  const batchCopies = copies().slice(copiesBeforeBatch).filter((c) => String(c.chat_id) === "2002").map((c) => c.message_id);
  const inOrder = batchCopies.filter((id, i) => i === 0 || id !== batchCopies[i - 1]);
  check("a batch of three delivers every message in order", JSON.stringify(inOrder) === JSON.stringify([201, 202, 203]), JSON.stringify(batchCopies));
  check("a batch reports the whole set", !!batchDone, JSON.stringify(edits().slice(-2)));
  check("a flood wait is retried instead of dropping the message", copies().length - copiesBeforeBatch >= 4, String(copies().length - copiesBeforeBatch));

  await push(textMessage(1001, 1001, "/upload"));
  await waitFor(() => sent().find((m) => String(m.chat_id) === "1001" && m.text && m.text.includes("What are you adding")));
  await push(callback(1001, 1001, "uk:series", 55));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("What is it called")));
  await push(textMessage(1001, 1001, "Breaking Bad"));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("How many seasons")));
  await push(textMessage(1001, 1001, "1"));
  await waitFor(() => sent().find((m) => JSON.stringify(m.reply_markup || {}).includes("us:1")));
  await push(callback(1001, 1001, "us:1", 55));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("How many episodes")));
  await push(textMessage(1001, 1001, "1"));
  await waitFor(() => sent().find((m) => JSON.stringify(m.reply_markup || {}).includes("ue:1")));
  await push(callback(1001, 1001, "ue:1", 55));
  const qualityAsk = await waitFor(() => sent().find((m) => m.text && m.text.includes("Pick a quality")));
  check("upload asks the title, the counts, the pickers then the quality", !!qualityAsk && JSON.stringify(qualityAsk.reply_markup || {}).includes("uq:720p"), JSON.stringify(qualityAsk && qualityAsk.reply_markup));
  await push(callback(1001, 1001, "uq:720p", 55));
  const fileAsk = await waitFor(() => sent().find((m) => m.text && m.text.includes("Now send the file")));
  check("upload then asks for the file", !!fileAsk, JSON.stringify(lastSentTo(1001)));
  await push({ message: { message_id: 6100, date: 1, chat: { id: 1001, type: "private" }, from: { id: 1001, first_name: "Admin" }, video: { file_id: "v1", duration: 10, width: 1, height: 1 } } });
  const saved = await waitFor(() => sent().find((m) => m.text && m.text.includes("Saved")));
  check("the file is stored under the path and the saved menu comes back", !!saved && JSON.stringify(saved.reply_markup || {}).includes('"uf"'), JSON.stringify(lastSentTo(1001)));
  const beforeShowLink = sent().length;
  await push(callback(1001, 1001, "uf", 56));
  const showLink = await waitFor(() => sent().slice(beforeShowLink).find((m) => m.text && m.text.includes("Link ready")));
  const showToken = showLink ? (showLink.text.match(/[?&]start=([A-Za-z0-9_-]+)/) || [])[1] || "" : "";
  const stateAfterUpload = state();
  check("the catalog holds the file at show/season/episode/quality", !!(stateAfterUpload.catalog["breaking-bad"] || {}).seasons, JSON.stringify(stateAfterUpload.catalog).slice(0, 200));

  await push(textMessage(1001, 1001, "/upload"));
  await waitFor(() => sent().find((m) => String(m.chat_id) === "1001" && m.text && m.text.includes("What is the show called")));
  const beforeEscape = sent().length;
  await push(textMessage(1001, 1001, "/start"));
  const escaped = await waitFor(() => sent().slice(beforeEscape).find((m) => m.text && m.text.includes("Files and messages, kept here")));
  check("a command gets through even while an upload is half done", !!escaped, JSON.stringify(lastSentTo(1001)));

  await push(callback(1001, 1001, "na:add", 42));
  await waitFor(() => sent().find((m) => String(m.chat_id) === "1001" && m.text && m.text.includes("Label|https://link")));
  await push(textMessage(1001, 1001, "Movies|https://t.me/movies"));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("Added: Movies|")));
  await push(callback(1001, 1001, "adtext", 42));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("Send the ad line")));
  await push(textMessage(1001, 1001, "No ads: this file came from a premium member."));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("Ad line saved")));
  await push(callback(1001, 1001, "adurl", 42));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("Send the premium link")));
  await push(textMessage(1001, 1001, "https://t.me/premium"));
  await waitFor(() => sent().find((m) => m.text && m.text.includes("Ad link saved")));
  await push(callback(1001, 1001, "t:ad_on", 42));
  await waitFor(() => state().settings.ad_on === true);
  check("the nav buttons and the ad line are set from the panel", state().settings.nav.length === 1 && state().settings.ad_on === true, JSON.stringify(state().settings.nav));

  await push(textMessage(4004, 4004, "/start " + showToken));
  const rangeMenu = await waitFor(() => sent().find((m) => String(m.chat_id) === "4004" && m.text && m.text.includes("Choose Options")));
  check("a show link asks for the range first, like the reference", !!rangeMenu && JSON.stringify(rangeMenu.reply_markup || {}).includes("[1-1] Season 1"), JSON.stringify(rangeMenu && rangeMenu.reply_markup));
  const sendsBefore = sent().filter((m) => String(m.chat_id) === "4004").length;
  await push(callback(4004, 4004, "ss:breaking-bad:1", 66));
  const qualMenu = await waitFor(() => edits().find((e) => String(e.chat_id) === "4004" && e.text && e.text.includes("Season 1")));
  check("the range edits the same message into quality buttons with the episode count", !!qualMenu && JSON.stringify(qualMenu.reply_markup || {}).includes("720p (1 Eps)"), JSON.stringify(qualMenu && qualMenu.reply_markup));
  check("the drill down edits in place instead of sending a new message", sent().filter((m) => String(m.chat_id) === "4004").length === sendsBefore, String(sent().filter((m) => String(m.chat_id) === "4004").length - sendsBefore));

  const beforeShow = copies().length;
  await push(callback(4004, 4004, "sq:breaking-bad:1:720p", 66));
  const gated = await waitFor(() => sent().find((m) => String(m.chat_id) === "4004" && m.text && m.text.includes("Join first")));
  check("the join check happens at the last step", !!gated && copies().length === beforeShow, JSON.stringify(lastSentTo(4004)));
  await push({ chat_join_request: { chat: { id: -1005555, type: "channel", title: "Join" }, from: { id: 4004, first_name: "U4004" }, date: 1 } });
  await sleep(300);
  check("a pending join request is recorded instead of approved", JSON.parse(readFileSync(statePath, "utf8")).requests["-1005555:4004"] !== undefined);
  await push(callback(4004, 4004, "sq:breaking-bad:1:720p", 66));
  await waitFor(() => copies().length > beforeShow);
  const delivered = copies().filter((c) => String(c.chat_id) === "4004").pop();
  check("after joining, the last step sends the file itself", !!delivered, JSON.stringify(copies().slice(-2)));
  check("every delivered file carries the nav keyboard", !!delivered && JSON.stringify(delivered.reply_markup || {}).includes("Movies"), JSON.stringify(delivered && delivered.reply_markup));
  const adLine = await waitFor(() => sent().find((m) => String(m.chat_id) === "4004" && m.text && m.text.includes("premium member")));
  check("the ad line follows the files with its premium button", !!adLine && JSON.stringify(adLine.reply_markup || {}).includes("Get Premium"), JSON.stringify(adLine && adLine.reply_markup));

  await push(textMessage(3003, 3003, "/genlink"));
  const refused = await waitFor(() => sent().find((m) => String(m.chat_id) === "3003" && m.text && m.text.includes("Only an admin")));
  check("a visitor cannot create links", !!refused, JSON.stringify(lastSentTo(3003)));

  await push(textMessage(3003, 3003, "/what"));
  const unknown = await waitFor(() => sent().find((m) => String(m.chat_id) === "3003" && m.text && m.text.includes("do not know that command")));
  check("an unknown command gets a plain answer", !!unknown, JSON.stringify(lastSentTo(3003)));

  await push(textMessage(1001, 1001, "/id"));
  const ids = await waitFor(() => sent().find((m) => String(m.chat_id) === "1001" && m.text && m.text.includes("Ids")));
  check("/id answers with the chat id", !!ids, JSON.stringify(lastSentTo(1001)));
} catch (error) {
  check("the run finished without a crash", false, String(error));
} finally {
  bot.kill("SIGKILL");
  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("\n--- bot log tail ---\n" + log.slice(-2500));
  }
  process.exit(failed.length ? 1 : 0);
}
