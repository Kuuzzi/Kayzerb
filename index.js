const { Bot, InlineKeyboard } = require("grammy");
const express = require("express");

// Setup bot
const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN);
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
const KEY_TTL_HOURS = 24;

const keys = new Map();
const users = new Map();

function genKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let k = "KZR-";
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) k += chars[Math.floor(Math.random() * chars.length)];
    if (i < 3) k += "-";
  }
  return k;
}

function isPremium(userId) {
  const u = users.get(userId);
  if (!u) return false;
  if (Date.now() > u.expiresAt) { users.delete(userId); return false; }
  return true;
}

bot.command("start", (ctx) => {
  const kb = new InlineKeyboard()
    .text("🔑 Redeem key", "redeem").row()
    .text("⭐ My status", "status").row()
    .text("ℹ️ Help", "help");
  ctx.reply(
    `*KayzerPrems*\n\nPremium access, keyed.\n\nTap *Redeem key* and paste yours, or send /redeem <key>.`,
    { parse_mode: "Markdown", reply_markup: kb }
  );
});

bot.command("redeem", async (ctx) => {
  const arg = ctx.match?.trim();
  if (!arg) return ctx.reply("Usage: /redeem KZR-XXXX-XXXX-XXXX-XXXX");
  const entry = keys.get(arg.toUpperCase());
  if (!entry) return ctx.reply("❌ Invalid key.");
  if (entry.usedBy) return ctx.reply("❌ Key already used.");
  const expiresAt = Date.now() + entry.hours * 3600 * 1000;
  entry.usedBy = ctx.from.id;
  users.set(ctx.from.id, { key: arg.toUpperCase(), expiresAt });
  await ctx.reply(`✅ Key redeemed.\nPremium until: ${new Date(expiresAt).toUTCString()}`);
});

bot.command("status", (ctx) => {
  if (!isPremium(ctx.from.id)) return ctx.reply("You're not premium. /redeem <key>");
  const u = users.get(ctx.from.id);
  ctx.reply(`⭐ Premium active.\nKey: \`${u.key}\`\nExpires: ${new Date(u.expiresAt).toUTCString()}`, { parse_mode: "Markdown" });
});

bot.command("genkey", async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.reply("Admin only.");
  const hours = Number(ctx.match?.trim()) || KEY_TTL_HOURS;
  const k = genKey();
  keys.set(k, { hours, usedBy: null, createdAt: Date.now() });
  ctx.reply(`🔑 New key (\`${hours}h\`):\n\`${k}\``, { parse_mode: "Markdown" });
});

bot.command("revoke", async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.reply("Admin only.");
  const id = Number(ctx.match?.trim());
  if (!id) return ctx.reply("Usage: /revoke <user_id>");
  users.delete(id);
  ctx.reply(`Revoked premium for ${id}.`);
});

bot.callbackQuery("redeem", (ctx) => { ctx.answerCallbackQuery(); ctx.reply("Send: /redeem KZR-XXXX-XXXX-XXXX-XXXX"); });
bot.callbackQuery("status", (ctx) => {
  ctx.answerCallbackQuery();
  if (!isPremium(ctx.from.id)) return ctx.reply("You're not premium.");
  const u = users.get(ctx.from.id);
  ctx.reply(`⭐ Active. Expires ${new Date(u.expiresAt).toUTCString()}`);
});
bot.callbackQuery("help", (ctx) => {
  ctx.answerCallbackQuery();
  ctx.reply(`/start — menu\n/redeem <key> — activate premium\n/status — your status\n\nAdmin: /genkey [hours], /revoke <user_id>`);
});

bot.command("premium", (ctx) => {
  if (!isPremium(ctx.from.id)) return ctx.reply("🔒 Premium only. /redeem <key>");
  ctx.reply("✅ This is the premium-only command. Put your real feature here.");
});

// --- Keep-alive web server for Render ---
const app = express();
app.get("/", (req, res) => res.send("Bot is online and polling."));
app.listen(process.env.PORT || 3000, () => {
  console.log("Express server listening for Render health checks");
});

// --- Start the bot (Polling mode) ---
bot.start();
console.log("Telegram bot polling started.");
