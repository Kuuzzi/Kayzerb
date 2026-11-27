const { Bot, InlineKeyboard } = require("grammy");
const express = require("express");
const axios = require("axios");
const cheerio = require("cheerio");

const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN);
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);

// Helper: Parse Cookie string
function parseCookie(cookieStr) {
  if (typeof cookieStr === 'object') {
    return `NetflixId=${cookieStr.NetflixId}; SecureNetflixId=${cookieStr.SecureNetflixId};`;
  }
  const parts = cookieStr.split(';').map(p => p.trim());
  const nfId = parts.find(p => p.startsWith('NetflixId='));
  const secId = parts.find(p => p.startsWith('SecureNetflixId='));
  if (!nfId || !secId) return null;
  return `${nfId}; ${secId};`;
}

// Helper: Get NFToken
async function getNFToken(cookieHeader) {
  try {
    const url = "https://www.netflix.com/api/graphql";
    const payload = {
      operationName: "CreateAutoLoginToken",
      variables: {},
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: "b6c1f0f7f2a6f8e2a5e2b3d4c5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4" // Need real hash or query
        }
      }
    };
    
    // Note: This requires the query string if hash fails, 
    // but we can use a standard GraphQL query block.
    const query = `
      mutation createAutoLoginToken($locale: String, $input: CreateAutoLoginTokenInput!) {
        createAutoLoginToken(locale: $locale, input: $input) {
          token
        }
      }
    `;
    
    // The actual GraphQL request to generate the token
    const response = await axios.post(url, {
      query: query,
      variables: { 
        locale: "en-US", 
        input: { type: "LOGIN" } 
      }
    }, {
      headers: {
        'Cookie': cookieHeader,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    });

    const token = response.data?.data?.createAutoLoginToken?.token;
    if (!token) return null;
    
    return {
      pc: `https://www.netflix.com/?nftoken=${token}`,
      mobile: `https://www.netflix.com/unsupported?nftoken=${token}`,
      tv: `https://www.netflix.com/tv2?nftoken=${token}`
    };
  } catch (e) {
    return null;
  }
}

// Helper: Check Account
async function checkNetflixAccount(cookieHeader) {
  try {
    const response = await axios.get("https://www.netflix.com/YourAccount", {
      headers: {
        'Cookie': cookieHeader,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      validateStatus: () => true
    });

    if (response.status !== 200) {
      return { status: "❌ Dead/Invalid Cookie" };
    }

    const $ = cheerio.load(response.data);
    const pageText = $('body').text();
    
    // Simple heuristic parsing based on account page text
    const emailMatch = pageText.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/);
    const planMatch = pageText.match(/(Premium|Standard|Basic|Mobile)/i);
    
    if (!emailMatch && !planMatch) {
      return { status: "❌ Failed to parse account info (Cookie might be expired)" };
    }

    return {
      status: "✅ Valid Account",
      email: emailMatch ? emailMatch[1] : "Unknown",
      plan: planMatch ? planMatch[1] : "Unknown"
    };
  } catch (e) {
    return { status: "❌ Check Failed (Network Error)" };
  }
}

// Bot Command: /check
bot.command("check", async (ctx) => {
  const args = ctx.match?.trim();
  if (!args) {
    return ctx.reply("Send a cookie string like:\n`/check NetflixId=xxx; SecureNetflixId=xxx` or upload a `.txt` or `.json` file.", { parse_mode: "Markdown" });
  }

  const cookieHeader = parseCookie(args);
  if (!cookieHeader) {
    return ctx.reply("❌ Missing NetflixId or SecureNetflixId in cookie string.");
  }

  const msg = await ctx.reply("⏳ Checking account and generating links...");

  const account = await checkNetflixAccount(cookieHeader);
  
  if (account.status.includes("❌")) {
    return ctx.api.editMessageText(ctx.chat.id, msg.message_id, account.status);
  }

  const links = await getNFToken(cookieHeader);
  
  let text = `*Account Info:*\n`;
  text += `Status: ${account.status}\n`;
  text += `Email: \`${account.email}\`\n`;
  text += `Plan: ${account.plan}\n\n`;

  if (links) {
    text += `*NFToken Links:*\n`;
    text += `[PC](${links.pc})\n`;
    text += `[Mobile](${links.mobile})\n`;
    text += `[TV](${links.tv})\n`;
  } else {
    text += `⚠️ *NFToken Generation Failed* (Plan might not support it or request blocked).`;
  }

  ctx.api.editMessageText(ctx.chat.id, msg.message_id, text, { parse_mode: "Markdown", disable_web_page_preview: true });
});

// Bot Document Handler (.txt / .json)
bot.on("message:document", async (ctx) => {
  const doc = ctx.message.document;
  if (!doc.file_name.endsWith('.txt') && !doc.file_name.endsWith('.json')) {
    return ctx.reply("❌ Please upload a `.txt` or `.json` file containing the cookie.");
  }

  const msg = await ctx.reply("📥 Downloading and reading file...");
  
  try {
    const fileLink = await ctx.api.getFile(doc.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileLink.file_path}`;
    
    const response = await axios.get(fileUrl);
    const content = response.data;
    
    let cookieHeader = null;
    
    if (doc.file_name.endsWith('.json')) {
      cookieHeader = parseCookie(JSON.parse(content));
    } else {
      // Netscape format or raw string
      if (content.includes('\t')) {
        // Netscape
        const lines = content.split('\n');
        let nfId = "", secId = "";
        for (const line of lines) {
          const parts = line.split('\t');
          if (parts.length >= 7) {
            if (parts[5] === 'NetflixId') nfId = parts[6];
            if (parts[5] === 'SecureNetflixId') secId = parts[6];
          }
        }
        if (nfId && secId) cookieHeader = `NetflixId=${nfId}; SecureNetflixId=${secId};`;
      } else {
        // Raw string
        cookieHeader = parseCookie(content);
      }
    }

    if (!cookieHeader) {
      return ctx.api.editMessageText(ctx.chat.id, msg.message_id, "❌ Could not find valid Netflix cookies in the file.");
    }

    await ctx.api.editMessageText(ctx.chat.id, msg.message_id, "⏳ Checking account...");
    
    const account = await checkNetflixAccount(cookieHeader);
    if (account.status.includes("❌")) {
      return ctx.api.editMessageText(ctx.chat.id, msg.message_id, account.status);
    }

    const links = await getNFToken(cookieHeader);
    
    let text = `*Account Info:*\nStatus: ${account.status}\nEmail: \`${account.email}\`\nPlan: ${account.plan}\n\n`;
    if (links) {
      text += `*NFToken Links:*\n[PC](${links.pc})\n[Mobile](${links.mobile})\n[TV](${links.tv})\n`;
    } else {
      text += `⚠️ *NFToken Generation Failed*.`;
    }

    ctx.api.editMessageText(ctx.chat.id, msg.message_id, text, { parse_mode: "Markdown", disable_web_page_preview: true });

  } catch (e) {
    ctx.api.editMessageText(ctx.chat.id, msg.message_id, "❌ Error processing file.");
  }
});

// --- Keep-alive web server ---
const app = express();
app.get("/", (req, res) => res.send("Netflix Checker Bot is online."));
app.listen(process.env.PORT || 3000);

// --- Start Polling ---
bot.start();
console.log("Bot started.");
