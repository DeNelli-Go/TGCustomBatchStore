// A walk of the Skip buttons in the upload wizard, and of the link a skipped
// step leaves behind. Runs against a fake Bot API, no Telegram account needed.
//
//   node test/skip_run.js

import http from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, rmSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const engine = process.env.MOSS_ENGINE || join(root, "..", "moss", "bin", "moss.js");
const stateDir = "/tmp/moss-skip-test";
const statePath = join(stateDir, "state.json");
const PORT = 8098;

rmSync(stateDir, { recursive: true, force: true });
mkdirSync(stateDir, { recursive: true });

let updates = [];
let nextUpdate = 1;
let nextMessage = 100;
let calls = [];
let waiters = [];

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
    if (req.url.startsWith("/bot")) {
      const method = req.url.split("/").pop();
      calls.push({ method, body });
      switch (method) {
        case "getMe":
          return respond(res, 200, { ok: true, result: { id: 999, is_bot: true, username: "TestStoreBot", first_name: "Moss Store" } });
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
          return respond(res, 200, { ok: true, result: { message_id: nextMessage++ } });
        case "deleteMessage":
          return respond(res, 200, { ok: true, result: true });
        case "getChat": {
          const raw2 = String(body.chat_id);
          let id = Number(raw2);
          if (Number.isNaN(id)) id = -1001234;
          return respond(res, 200, { ok: true, result: { id, title: "Channel " + raw2, type: "channel", invite_link: "https://t.me/+invite" + raw2 } });
        }
        case "getChatMember":
          return respond(res, 200, { ok: true, result: { status: "member" } });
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
    STORE_CHANNEL: "-1009999"
  }
});

let log = "";
bot.stdout.on("data", (d) => (log += d));
bot.stderr.on("data", (d) => (log += d));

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

function textMessage(chat, from, text) {
  return { message: { message_id: nextMessage++, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: "private" }, from: { id: from, is_bot: false, first_name: "U" + from }, text } };
}

function videoMessage(chat, from) {
  return { message: { message_id: nextMessage++, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: "private" }, from: { id: from, is_bot: false, first_name: "U" + from }, video: { file_id: "v" + nextMessage, duration: 5, width: 2, height: 2 } } };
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
const markupOf = (m) => JSON.stringify((m && m.reply_markup) || {});
const buttonsOf = (m) => {
  const rows = ((m && m.reply_markup) || {}).inline_keyboard || [];
  return rows.flat().map((b) => b.text + "|" + (b.callback_data || b.url || ""));
};
const labelsOf = (m) => {
  const rows = ((m && m.reply_markup) || {}).inline_keyboard || [];
  return rows.flat().map((b) => b.text);
};

function lastTo(chat) {
  const list = sent().filter((m) => String(m.chat_id) === String(chat));
  return list[list.length - 1];
}

function sinceTo(chat, index, needle) {
  return sent().slice(index).filter((m) => String(m.chat_id) === String(chat)).find((m) => (m.text || "").includes(needle)) || null;
}

const tokenFor = (slug) => Buffer.from("show_" + slug).toString("base64url");

try {
  const ready = await waitFor(() => log.includes("listening as @TestStoreBot"));
  check("bot boots and reports its username", !!ready, log.slice(0, 400));

  const state = () => JSON.parse(readFileSync(statePath, "utf8"));

  // ---------- kind step: Skip lands on Movie ----------
  let n = sent().length;
  await push(textMessage(1001, 1001, "/upload"));
  const kindAsk = await waitFor(() => sinceTo(1001, n, "What are you adding"));
  check("the kind question carries a Skip", !!kindAsk && markupOf(kindAsk).includes('"callback_data":"uks"'), markupOf(kindAsk));

  n = sent().length;
  await push(callback(1001, 1001, "uks", 60));
  const titleAsk = await waitFor(() => sinceTo(1001, n, "What is it called"));
  check("Skip on the kind step goes straight to the movie path and asks the title", !!titleAsk, JSON.stringify(lastTo(1001)));

  // ---------- movie: language typed, quality skipped ----------
  n = sent().length;
  await push(textMessage(1001, 1001, "Skip Movie Test"));
  const langAsk = await waitFor(() => sinceTo(1001, n, "Which language"));
  check("the movie language question keeps its own Skip", !!langAsk && markupOf(langAsk).includes('"callback_data":"usk"'));

  n = sent().length;
  await push(textMessage(1001, 1001, "Malayalam"));
  const qualAsk = await waitFor(() => sinceTo(1001, n, "Pick a quality"));
  const qualButtons = buttonsOf(qualAsk);
  check("the quality menu carries a Skip", qualButtons.includes("Skip|uqk"), JSON.stringify(qualButtons));
  check("the quality menu still offers the real qualities", qualButtons.includes("720p|umq:720p"), JSON.stringify(qualButtons));

  n = sent().length;
  await push(callback(1001, 1001, "uqk", 61));
  const fileAsk = await waitFor(() => sinceTo(1001, n, "Now send the file"));
  check("the file prompt drops the quality word", !!fileAsk && fileAsk.text === "Now send the file for Skip Movie Test (Malayalam).", fileAsk && fileAsk.text);

  n = sent().length;
  await push(videoMessage(1001, 1001));
  const saved = await waitFor(() => sinceTo(1001, n, "Saved"));
  check("the saved line drops the quality word", !!saved && saved.text.includes("Skip Movie Test (Malayalam)\nAdd another"), saved && saved.text);
  check("the saved menu keeps Back and Finish and gains no Skip", !!saved && markupOf(saved).includes('"ub"') && markupOf(saved).includes('"uf"') && !markupOf(saved).includes("uqk"), markupOf(saved));
  check("the skipped quality is stored in the default bucket", !!(state().catalog["skip-movie-test"].files["Malayalam"]["default"]), JSON.stringify(state().catalog["skip-movie-test"]));

  // ---------- the link a quality-only movie leaves ----------
  n = sent().length;
  await push(textMessage(4004, 4004, "/start " + tokenFor("skip-movie-test")));
  const movieMenu = await waitFor(() => sent().slice(n).find((m) => String(m.chat_id) === "4004"));
  const movieButtons = buttonsOf(movieMenu);
  check("a quality-only movie link shows the title and one Send button", movieButtons.join(" | ") === "Send|mf:skip-movie-test:Malayalam:default" && (movieMenu.text || "").includes("Tap Send to get the file.") && (movieMenu.text || "").includes("Malayalam"), JSON.stringify(movieButtons) + " / " + JSON.stringify(movieMenu.text));
  check("the link never shows the internal word", !labelsOf(movieMenu).join(" ").toLowerCase().includes("default") && !(movieMenu.text || "").toLowerCase().includes("default"), JSON.stringify(labelsOf(movieMenu)));

  n = copies().length;
  await push(callback(4004, 4004, "mf:skip-movie-test:Malayalam:default", 70));
  const delivered = await waitFor(() => copies().slice(n).find((c) => String(c.chat_id) === "4004"));
  check("tapping it delivers the skipped file", !!delivered, JSON.stringify(copies().slice(n)));

  // ---------- series: seasons skipped, episodes numbered ----------
  n = sent().length;
  await push(textMessage(1001, 1001, "/upload"));
  await waitFor(() => sinceTo(1001, n, "What are you adding"));
  n = sent().length;
  await push(callback(1001, 1001, "uk:series", 62));
  await waitFor(() => sinceTo(1001, n, "What is it called"));
  n = sent().length;
  await push(textMessage(1001, 1001, "Skip Series Test"));
  const seasonsCount = await waitFor(() => sinceTo(1001, n, "How many seasons"));
  check("the typed seasons count question stays", !!seasonsCount, JSON.stringify(lastTo(1001)));

  n = sent().length;
  await push(textMessage(1001, 1001, "3"));
  const seasonMenu = await waitFor(() => sinceTo(1001, n, "How many seasons"));
  const seasonButtons = buttonsOf(seasonMenu);
  check("the seasons picker carries a Skip beside the seasons", seasonButtons.includes("Skip|uss") && seasonButtons.includes("Season 2|us:2"), JSON.stringify(seasonButtons));

  n = sent().length;
  await push(callback(1001, 1001, "uss", 63));
  const episodesCount = await waitFor(() => sinceTo(1001, n, "How many episodes are in season 1"));
  check("Skip on the seasons picker lands in Season 1 and keeps the episodes count question", !!episodesCount, JSON.stringify(lastTo(1001)));

  n = sent().length;
  await push(textMessage(1001, 1001, "2"));
  const episodeMenu = await waitFor(() => sinceTo(1001, n, "How many episodes"));
  const episodeButtons = buttonsOf(episodeMenu);
  check("the episodes picker carries a Skip", episodeButtons.includes("Skip|ues"), JSON.stringify(episodeButtons));

  // first file: Skip numbers it episode 1
  n = sent().length;
  await push(callback(1001, 1001, "ues", 64));
  const seriesQual = await waitFor(() => sinceTo(1001, n, "Pick a quality"));
  check("Skip on the episodes picker goes to the quality menu", !!seriesQual, JSON.stringify(lastTo(1001)));
  n = sent().length;
  await push(callback(1001, 1001, "uqk", 65));
  const seriesFileAsk = await waitFor(() => sinceTo(1001, n, "Now send the file"));
  check("the series file prompt drops the quality word and names episode 1", !!seriesFileAsk && seriesFileAsk.text === "Now send the file for Skip Series Test S1E1.", seriesFileAsk && seriesFileAsk.text);
  n = sent().length;
  await push(videoMessage(1001, 1001));
  const seriesSaved = await waitFor(() => sinceTo(1001, n, "Saved"));
  check("the series saved line drops the quality word", !!seriesSaved && seriesSaved.text.includes("Skip Series Test S1E1\nAdd another"), seriesSaved && seriesSaved.text);

  // back to the episodes picker, Skip again: episode 2, nothing overwritten
  n = sent().length;
  await push(callback(1001, 1001, "ub", 66));
  const backToEpisodes = await waitFor(() => sinceTo(1001, n, "How many episodes"));
  check("Back from the saved menu returns to the episodes picker", !!backToEpisodes, JSON.stringify(lastTo(1001)));
  n = sent().length;
  await push(callback(1001, 1001, "ues", 67));
  await waitFor(() => sinceTo(1001, n, "Pick a quality"));
  n = sent().length;
  await push(callback(1001, 1001, "uqk", 68));
  const secondFileAsk = await waitFor(() => sinceTo(1001, n, "Now send the file"));
  check("the next Skip numbers the next file 2", !!secondFileAsk && secondFileAsk.text === "Now send the file for Skip Series Test S1E2.", secondFileAsk && secondFileAsk.text);
  n = sent().length;
  await push(videoMessage(1001, 1001));
  await waitFor(() => sinceTo(1001, n, "Saved"));
  const seriesState = state().catalog["skip-series-test"];
  check("both files sit in Season 1 as episodes 1 and 2, neither overwritten", !!seriesState && !!seriesState.seasons["1"]["1"]["default"] && !!seriesState.seasons["1"]["2"]["default"], JSON.stringify(seriesState));

  n = sent().length;
  await push(callback(1001, 1001, "uf", 69));
  const seriesLink = await waitFor(() => sinceTo(1001, n, "Link ready"));
  check("Finish hands over the show link", !!seriesLink && seriesLink.text.includes("?start="), seriesLink && seriesLink.text);

  // ---------- a title that exists as a movie does not take series files ----------
  n = sent().length;
  await push(textMessage(1001, 1001, "/upload"));
  await waitFor(() => sinceTo(1001, n, "What are you adding"));
  n = sent().length;
  await push(callback(1001, 1001, "uk:series", 76));
  await waitFor(() => sinceTo(1001, n, "What is it called"));
  n = sent().length;
  await push(textMessage(1001, 1001, "Skip Movie Test"));
  const crossKind = await waitFor(() => sinceTo(1001, n, "is already a"));
  check("a movie title is refused on the series path instead of taking series files", !!crossKind && crossKind.text === " Skip Movie Test is already a movie. \nSend a different title.", crossKind && crossKind.text);
  check("the wizard stays on the title step after the refusal", !sent().slice(n).some((m) => (m.text || "").includes("How many seasons")), JSON.stringify(sent().slice(n).map((m) => m.text)));

  // ---------- the link a skipped season and quality leave ----------
  n = sent().length;
  await push(textMessage(4005, 4005, "/start " + tokenFor("skip-series-test")));
  const showSeasons = await waitFor(() => sent().slice(n).find((m) => String(m.chat_id) === "4005"));
  check("the link is left as it is: one season entry with the episode span", !!showSeasons && markupOf(showSeasons).includes("[1-2] Season 1"), markupOf(showSeasons));
  n = edits().length;
  await push(callback(4005, 4005, "ss:skip-series-test:1", 71));
  const showQualities = await waitFor(() => edits().slice(n).find((e) => String(e.chat_id) === "4005"));
  check("the quality button reads No quality with its episode count", !!showQualities && markupOf(showQualities).includes("No quality (2 Eps)"), markupOf(showQualities));

  // ---------- combined: quality skipped ----------
  n = sent().length;
  await push(textMessage(1001, 1001, "/upload"));
  await waitFor(() => sinceTo(1001, n, "What are you adding"));
  n = sent().length;
  await push(callback(1001, 1001, "uk:combined", 72));
  await waitFor(() => sinceTo(1001, n, "Which language or languages"));
  n = sent().length;
  await push(textMessage(1001, 1001, "English"));
  await waitFor(() => sinceTo(1001, n, "What is the title"));
  n = sent().length;
  await push(textMessage(1001, 1001, "Skip Combined Test"));
  const combinedLang = await waitFor(() => sinceTo(1001, n, "Pick the one you want to work in"));
  check("the combined language menu keeps its Skip", !!combinedLang && markupOf(combinedLang).includes('"callback_data":"usk"'));
  n = sent().length;
  await push(callback(1001, 1001, "ul:0", 73));
  const combinedCount = await waitFor(() => sinceTo(1001, n, "How many files in the English batch"));
  check("the typed count question stays on the combined path", !!combinedCount, JSON.stringify(lastTo(1001)));
  n = sent().length;
  await push(textMessage(1001, 1001, "2"));
  const combinedQual = await waitFor(() => sinceTo(1001, n, "Pick the quality for this batch"));
  check("the combined quality menu carries a Skip", !!combinedQual && markupOf(combinedQual).includes('"callback_data":"uqk"'), markupOf(combinedQual));
  n = sent().length;
  await push(callback(1001, 1001, "uqk", 74));
  const batchAsk = await waitFor(() => sinceTo(1001, n, "Send the files for"));
  check("the combined send prompt drops the quality word", !!batchAsk && batchAsk.text.startsWith(" Send the files for Skip Combined Test · English."), batchAsk && batchAsk.text);
  n = sent().length;
  await push(videoMessage(1001, 1001));
  await push(videoMessage(1001, 1001));
  const combinedSaved = await waitFor(() => sinceTo(1001, n, "Added 2 file(s)"));
  check("the combined saved line drops the quality word", !!combinedSaved && combinedSaved.text === "Added 2 file(s). Back for the next quality, or Finish for the link.", combinedSaved && combinedSaved.text);
  n = sent().length;
  await push(callback(1001, 1001, "uf", 75));
  await waitFor(() => sinceTo(1001, n, "Link ready"));

  const combinedSlug = Object.keys(state().catalog).find((k) => k.startsWith("skip-combined")) || "skip-combined-te";
  n = sent().length;
  await push(textMessage(4006, 4006, "/start " + tokenFor(combinedSlug)));
  const combinedLink = await waitFor(() => sent().slice(n).find((m) => String(m.chat_id) === "4006"));
  check("the combined link reads No quality with its file count", !!combinedLink && markupOf(combinedLink).includes("No quality (2 files)"), markupOf(combinedLink));

  // ---------- nothing internal reached the admin anywhere ----------
  const visible = (m) => ((m.text || "") + " " + labelsOf(m).join(" ")).toLowerCase();
  const adminTexts = sent().filter((m) => String(m.chat_id) === "1001");
  const leaked = adminTexts.filter((m) => visible(m).includes("default"));
  check("the word default never appears in anything the admin is shown", leaked.length === 0, JSON.stringify(leaked.slice(0, 2).map((m) => m.text)));
  const customerTexts = sent().filter((m) => ["4004", "4005", "4006"].includes(String(m.chat_id)));
  const customerLeak = customerTexts.filter((m) => visible(m).includes("default"));
  check("the word default never appears on a customer link", customerLeak.length === 0, JSON.stringify(customerLeak.slice(0, 2).map((m) => m.text)));
  // the walk itself: every message the admin and the visitors were shown, in order
  console.log("\n--- the walk ---");
  for (const m of sent()) {
    const who = String(m.chat_id) === "1001" ? "admin" : "visitor " + m.chat_id;
    const buttons = labelsOf(m);
    console.log(`[${who}] ${String(m.text || "").replace(/\n/g, " ⏎ ")}${buttons.length ? "   buttons: " + buttons.join(", ") : ""}`);
  }
} catch (error) {
  check("the run finished without a crash", false, String(error));
} finally {
  bot.kill("SIGKILL");
  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("\n--- bot log tail ---\n" + log.slice(-3000));
  }
  process.exit(failed.length ? 1 : 0);
}
