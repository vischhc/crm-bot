const { Telegraf, session, Markup } = require("telegraf");
const { google } = require("googleapis");
const path = require("path");

// ================= CONFIG =================
const TOKEN = "8456722147:AAE_NGunT6zvCQoyRn-d6V5XUyckOsYxRhE";
const SS_ID = "1DBrolL403njbeDsqCoz_nz8fYQ0dizV7yun-9qIAw7Q";
const SHEET_MAIN = "номера ники";
const SHEET_MGRS = "Менеджеры";
const MARKET_CHAT_ID = "-1003206031002";
const THREAD_ID = "4"; 

const STATUSES = ["NEW", "ДОКИ", "КОНТРАКТ", "ПЕРВЫЙ", "ВТОРОЙ", "ЕВРОСЧЕТ", "СТРАХОВКА", "ВТОРОЙ ЕВРОСЧЕТ", "ФИНМОНИТОРИНГ", "ФУЛ НО ПЛАТИТ"];

const bot = new Telegraf(TOKEN);
bot.use(session());

const auth = new google.auth.GoogleAuth({
  keyFile: path.join(__dirname, "crm-bot-495916-9e427e32cce3.json"),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});

async function getSheets() {
  const client = await auth.getClient();
  return google.sheets({ version: "v4", auth: client });
}

let clientCache = [];
let managerCache = [];

async function refreshData() {
  try {
    const s = await getSheets();
    const mRes = await s.spreadsheets.values.get({ spreadsheetId: SS_ID, range: `${SHEET_MGRS}!A:B` });
    managerCache = mRes.data.values || [];
    const cRes = await s.spreadsheets.values.get({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!A:J` });
    clientCache = (cRes.data.values || []).map((r, i) => ({ data: r, index: i + 1 }));
    console.log(`[CACHE] ОК: ${clientCache.length} строк.`);
  } catch (e) { console.log("Ошибка кэша:", e.message); }
}

// АВТО-ОБНОВЛЕНИЕ ДАННЫХ (каждые 30 секунд)
setInterval(refreshData, 30000);

const norm = (v) => {
  const s = String(v || "").trim().toLowerCase();
  if (s === "-" || s === "hidden" || s === "клиент" || s === "") return "";
  return s.replace(/[^a-z0-9а-яё.]/g, "");
};

function findClientEnhanced(val, name, username) {
  const tId = norm(val);
  const tName = norm(name);
  const tUser = norm(username);

  if (!tId && !tName && !tUser) return null;

  if (tId && tId.length > 5) {
    const exact = clientCache.find(c => norm(c.data[1]) === tId || norm(c.data[2]) === tId);
    if (exact) return { type: 'EXACT', client: exact };
  }

  if (tUser) {
    const exactUser = clientCache.find(c => norm(c.data[4]) === tUser);
    if (exactUser) return { type: 'EXACT', client: exactUser };
  }

  if (tName && tName.length >= 4) {
    const similar = clientCache.find(c => {
      const dbName = norm(c.data[3]);
      return dbName.length >= 4 && (dbName.includes(tName) || tName.includes(dbName));
    });
    if (similar) return { type: 'SIMILAR', client: similar };
  }

  return null;
}

const isManager = (id) => managerCache.some(m => String(m[1]) === String(id));

function getClientCard(r, isOwner, isMarket = false) {
  const clientId = r[1] || "HIDDEN";
  const phone = r[2] || "-";
  const name = r[3] || "-";
  const status = r[7] || "NEW";
  const ownerName = r[5] || "-";
  const note = r[9] || "-";

  const idDisplay = (clientId !== "HIDDEN" && clientId !== "-" && !isNaN(clientId)) 
    ? `<a href="tg://user?id=${clientId}">${clientId}</a>` 
    : `👤 Скрыт (${clientId})`;

  const text = [
    `👤 <b>Имя:</b> ${name}`,
    `📞 <b>Тел:</b> <code>${phone}</code>`,
    `🆔 <b>ID:</b> ${idDisplay}`,
    '',
    `📊 <b>Статус:</b> ${status}`,
    `👨‍💼 <b>Владелец:</b> ${ownerName}`,
    `📝 <b>Заметка:</b> ${note}`
  ].join('\n');

  const btns = [];
  const key = (clientId !== "HIDDEN" && clientId !== "-") ? clientId : name;

  if (isMarket) {
    btns.push([Markup.button.callback("📥 Забрать себе", `take_${key}`)]);
  } else {
    btns.push([Markup.button.callback("📝 Заметка", `note_${key}`), Markup.button.callback("📊 Статус", `statlist_${key}`)]);
    btns.push([Markup.button.callback("➕ Данные (Юз/Тел)", `edit_${key}`)]);
    if (isOwner) btns.push([Markup.button.callback("📤 В ОБМЕН", `mkt_${key}`)]);
  }
  return { text, kb: Markup.inlineKeyboard(btns) };
}

bot.action(/statlist_(.+)/, (ctx) => {
  const key = ctx.match[1];
  const btns = STATUSES.map(s => [Markup.button.callback(s, `setstat_${key}_${s}`)]);
  return ctx.editMessageText("🎯 Выберите статус:", Markup.inlineKeyboard(btns));
});

bot.action(/setstat_(.+)_(.+)/, async (ctx) => {
  const [_, key, newStatus] = ctx.match;
  const c = clientCache.find(item => String(item.data[1]) === String(key) || String(item.data[3]) === String(key));
  if (!c) return ctx.answerCbQuery("Ошибка");
  const s = await getSheets();
  await s.spreadsheets.values.update({
    spreadsheetId: SS_ID, range: `${SHEET_MAIN}!H${c.index}`,
    valueInputOption: "RAW", requestBody: { values: [[newStatus]] },
  });
  await refreshData();
  return ctx.editMessageText(`✅ Статус <b>${c.data[3]}</b> -> <b>${newStatus}</b>`, { parse_mode: "HTML" });
});

bot.action(/edit_(.+)/, (ctx) => {
  ctx.session = ctx.session || {};
  ctx.session.editKey = ctx.match[1];
  return ctx.reply("Пришли данные: <code>@username 79991234567</code>", { parse_mode: "HTML" });
});

bot.action("force_add", async (ctx) => {
  if (!ctx.session.pendingClient) return ctx.answerCbQuery("Данные устарели");
  const s = await getSheets();
  await s.spreadsheets.values.append({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!A:J`, valueInputOption: "RAW", requestBody: { values: [ctx.session.pendingClient] } });
  ctx.session.pendingClient = null;
  await refreshData();
  return ctx.editMessageText("🆕 <b>КЛИЕНТ ЗАПИСАН КАК ДУБЛЬ</b>", { parse_mode: "HTML" });
});

bot.action(/transfer_(.+)_(.+)/, async (ctx) => {
  const [_, key, newMgrId] = ctx.match;
  const c = clientCache.find(item => String(item.data[1]) === String(key) || String(item.data[3]) === String(key));
  const newMgr = managerCache.find(m => String(m[1]) === String(newMgrId));
  if (!c || !newMgr) return;
  const s = await getSheets();
  await s.spreadsheets.values.update({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!F${c.index}:H${c.index}`, valueInputOption: "RAW", requestBody: { values: [[newMgr[0], String(newMgrId), "TRANSFERRED"]] } });
  await refreshData();
  await ctx.editMessageText(`✅ Передано: ${newMgr[0]}`);
  bot.telegram.sendMessage(newMgrId, `🎁 Вам передали клиента: ${c.data[3]}`);
});

bot.action(/mkt_(.+)/, async (ctx) => {
  const c = clientCache.find(item => String(item.data[1]) === String(ctx.match[1]) || String(item.data[3]) === String(ctx.match[1]));
  if (!c) return;
  const { text } = getClientCard(c.data, false, true);
  await bot.telegram.sendMessage(MARKET_CHAT_ID, `💎 <b>ОБМЕН</b>\n\n${text}`, { parse_mode: "HTML", message_thread_id: THREAD_ID, ...Markup.inlineKeyboard([[Markup.button.callback("📥 Забрать", `take_${ctx.match[1]}`)]]) });
  ctx.reply("📤 В маркете.");
});

bot.action(/take_(.+)/, async (ctx) => {
  const c = clientCache.find(item => String(item.data[1]) === String(ctx.match[1]) || String(item.data[3]) === String(ctx.match[1]));
  if (!c) return;
  const mgr = managerCache.find(m => String(m[1]) === String(ctx.from.id));
  const s = await getSheets();
  await s.spreadsheets.values.update({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!F${c.index}:H${c.index}`, valueInputOption: "RAW", requestBody: { values: [[mgr ? mgr[0] : ctx.from.first_name, String(ctx.from.id), "TAKEN"]] } });
  await refreshData();
  ctx.editMessageText("✅ Клиент теперь ваш.");
});

bot.action(/note_(.+)/, (ctx) => { ctx.session = ctx.session || {}; ctx.session.waitingNote = ctx.match[1]; ctx.reply("📝 Текст заметки:"); });

bot.start(async (ctx) => {
  if (!isManager(ctx.from.id)) return ctx.reply("Доступ запрещен.");
  return ctx.reply("Меню:", Markup.keyboard([["🔍 Поиск", "📊 Мой отчет"], ["📤 В ОБМЕН"]]).resize());
});

bot.hears("🔍 Поиск", (ctx) => { ctx.session = ctx.session || {}; ctx.session.viewOnly = true; ctx.reply("🔎 Режим просмотра. Жду данные:"); });

bot.hears("📊 Мой отчет", async (ctx) => {
  if (!isManager(ctx.from.id)) return;
  await refreshData();
  const today = new Date().toLocaleDateString('ru-RU');
  const mine = clientCache.filter(c => String(c.data[6]) === String(ctx.from.id) && String(c.data[0]).includes(today));
  if (!mine.length) return ctx.reply("Сегодня пусто.");
  let rep = `📊 <b>ИТОГ (${today}): ${mine.length}</b>\n\n`;
  mine.forEach((c, i) => rep += `${i+1}. 👤 ${c.data[3]} [${c.data[7] || "NEW"}]\n`);
  ctx.reply(rep, { parse_mode: "HTML" });
});

bot.on("message", async (ctx) => {
  if (!isManager(ctx.from.id)) return;
  ctx.session = ctx.session || {};

  if (ctx.session.editKey) {
    const c = clientCache.find(item => String(item.data[1]) === String(ctx.session.editKey) || String(item.data[3]) === String(ctx.session.editKey));
    if (c) {
      const parts = ctx.message.text.split(/\s+/);
      let newUser = parts.find(p => p.startsWith("@"));
      let newPhone = parts.find(p => /^\d{10,15}$/.test(p));
      const s = await getSheets();
      if (newPhone) await s.spreadsheets.values.update({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!C${c.index}`, valueInputOption: "RAW", requestBody: { values: [[newPhone]] } });
      if (newUser) await s.spreadsheets.values.update({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!E${c.index}`, valueInputOption: "RAW", requestBody: { values: [[newUser]] } });
      ctx.session.editKey = null; await refreshData();
      return ctx.reply("✅ Данные обновлены.");
    }
  }

  if (ctx.session.waitingNote) {
    const c = clientCache.find(item => String(item.data[1]) === String(ctx.session.waitingNote) || String(item.data[3]) === String(ctx.session.waitingNote));
    if (c) {
      const s = await getSheets();
      await s.spreadsheets.values.update({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!J${c.index}`, valueInputOption: "RAW", requestBody: { values: [[ctx.message.text]] } });
      ctx.session.waitingNote = null; await refreshData();
      return ctx.reply("✅ Заметка сохранена.");
    }
  }

  const fId = ctx.message.forward_from?.id;
  const fName = ctx.message.forward_from ? `${ctx.message.forward_from.first_name || ""} ${ctx.message.forward_from.last_name || ""}`.trim() : (ctx.message.forward_sender_name || "");
  const fUser = ctx.message.forward_from?.username ? `@${ctx.message.forward_from.username}` : "";
  const phone = ctx.message.contact?.phone_number;

  const res = findClientEnhanced(fId || phone || ctx.message.text, fName, fUser);

  if (res) {
    const isOwner = String(res.client.data[6]) === String(ctx.from.id);
    const { text, kb } = getClientCard(res.client.data, isOwner);
    const extraKb = kb.reply_markup.inline_keyboard;
    extraKb.push([Markup.button.callback("➕ Все равно создать новый", "force_add")]);
    ctx.session.pendingClient = [new Date().toLocaleDateString('ru-RU'), String(fId || "HIDDEN"), phone || "-", fName || "Клиент", fUser || "-", ctx.from.username || ctx.from.first_name, String(ctx.from.id), "NEW", "BOT", "-"];

    if (res.type === 'EXACT') {
      if (isOwner) return ctx.reply(`✅ <b>ВАШ</b>\n\n${text}`, { parse_mode: "HTML", reply_markup: { inline_keyboard: extraKb } });
      await ctx.reply(`⚠️ <b>У ДРУГОГО (${res.client.data[5]})</b>\n\n${text}`, { parse_mode: "HTML", reply_markup: { inline_keyboard: extraKb } });
      const oId = res.client.data[6];
      if (!ctx.session.viewOnly && oId && oId !== "-") {
        bot.telegram.sendMessage(oId, `🔔 <b>@${ctx.from.username || ctx.from.first_name}</b> открыл: ${res.client.data[3]}`, 
        Markup.inlineKeyboard([[Markup.button.callback("🤝 Отдать", `transfer_${res.client.data[1]}_${ctx.from.id}`), Markup.button.callback("🚫 Нет", "keep_client")]]));
      }
      ctx.session.viewOnly = false; return;
    } else {
      return ctx.reply(`⚠️ <b>ПОХОЖИЙ (${res.client.data[5]}):</b>\n\n${text}`, { parse_mode: "HTML", reply_markup: { inline_keyboard: extraKb } });
    }
  }

  if (ctx.message.contact || ctx.message.forward_from || ctx.message.forward_sender_name) {
    const row = [new Date().toLocaleDateString('ru-RU'), String(fId || "HIDDEN"), phone || "-", fName || "Клиент", fUser || "-", ctx.from.username || ctx.from.first_name, String(ctx.from.id), "NEW", "BOT", "-"];
    const s = await getSheets();
    await s.spreadsheets.values.append({ spreadsheetId: SS_ID, range: `${SHEET_MAIN}!A:J`, valueInputOption: "RAW", requestBody: { values: [row] } });
    await refreshData();
    const c = getClientCard(row, true);
    return ctx.reply("🆕 <b>ДОБАВЛЕН:</b>\n\n" + c.text, { parse_mode: "HTML", ...c.kb });
  }
});

(async () => { await refreshData(); bot.launch({ dropPendingUpdates: true }); })();