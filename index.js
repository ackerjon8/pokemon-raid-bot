
require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder
} = require("discord.js");

const axios = require("axios");
const fs = require("fs");
const path = require("path");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction
  ]
});

const PREFIX = "!";

/* CHANNEL IDS */

const RAID_NOTIFICATION_CHANNEL = "1478302015577919510";
const VERIFICATION_CHANNEL = "1478475843595538672";
const RULE_MESSAGE_ID = "1478306983957233754";

/* NEWS SETTINGS */

const NEWS_CHANNEL_ID = process.env.NEWS_CHANNEL_ID;

const NEWS_URL = "https://pokemongo.com/en/news";
const NEWS_CHECK_INTERVAL = 10 * 60 * 1000;

const NEWS_STATE_FILE = path.join(__dirname, "news-state.json");

let newsChecking = false;

/* ROLE IDS */

const ROLE_UNVERIFIED = "1478536945427546112";
const ROLE_TRAINER = "1478302012675461188";

const TEAM_MYSTIC = "1478302012675461184";
const TEAM_VALOR = "1478302012675461185";
const TEAM_INSTINCT = "1478302012675461183";

/* GITHUB IMAGE PATH */

const GITHUB_RAID_IMAGES =
  "https://raw.githubusercontent.com/ackerjon8/pokemon-raid-bot/main/assets/raids/";

/* READY */

client.once("ready", async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);

  console.log("🗞 Starting official Pokémon GO news feed...");

  await checkOfficialNews();

  setInterval(checkOfficialNews, NEWS_CHECK_INTERVAL);
});

/* ==========================================
   POKEMON RAID IMAGE FETCH
========================================== */

async function getPokemonImage(name) {
  const formatted = name.toLowerCase().replace(/ /g, "-");

  const githubImage = `${GITHUB_RAID_IMAGES}${formatted}.png`;

  try {
    await axios.get(githubImage, { timeout: 10000 });
    return githubImage;
  } catch {}

  try {
    const apiName = formatted
      .replace("mega-", "")
      .replace("gigantamax-", "")
      .replace("dynamax-", "")
      .replace("gmax-", "");

    const res = await axios.get(
      `https://pokeapi.co/api/v2/pokemon/${apiName}`,
      { timeout: 10000 }
    );

    return res.data.sprites.other["official-artwork"].front_default;
  } catch {
    return null;
  }
}

/* ==========================================
   OFFICIAL POKEMON GO NEWS FEED
========================================== */

/* LOAD PREVIOUSLY POSTED NEWS */

function loadNewsState() {
  try {
    return JSON.parse(
      fs.readFileSync(NEWS_STATE_FILE, "utf8")
    );
  } catch {
    return {};
  }
}

/* SAVE LATEST NEWS */

function saveNewsState(state) {
  fs.writeFileSync(
    NEWS_STATE_FILE,
    JSON.stringify(state, null, 2)
  );
}

/* DECODE WEBSITE TEXT */

function decodeHtml(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'");
}

/* FIND OFFICIAL NEWS ARTICLES */

async function getOfficialNews() {
  const response = await axios.get(NEWS_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0"
    },
    timeout: 20000
  });

  const html = response.data;

  const regex =
    /href=["'](\/(?:en\/)?news\/[^"'?#]+|https:\/\/pokemongo\.com\/(?:en\/)?news\/[^"'?#]+)["']/g;

  const articles = [];
  const seen = new Set();

  let match;

  while ((match = regex.exec(html)) !== null) {
    let url = match[1];

    if (url.startsWith("/")) {
      url = `https://pokemongo.com${url}`;
    }

    if (!seen.has(url)) {
      seen.add(url);
      articles.push(url);
    }
  }

  return articles;
}

/* GET ARTICLE INFORMATION */

async function getArticleDetails(url) {
  const response = await axios.get(url, {
    headers: {
      "User-Agent": "Mozilla/5.0"
    },
    timeout: 20000
  });

  const html = response.data;

  function getMeta(property) {
    const patterns = [
      new RegExp(
        `<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']*)["']`,
        "i"
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${property}["']`,
        "i"
      )
    ];

    for (const pattern of patterns) {
      const found = html.match(pattern);

      if (found) {
        return decodeHtml(found[1]);
      }
    }

    return null;
  }

  const title =
    getMeta("og:title") ||
    html.match(/<title>(.*?)<\/title>/i)?.[1] ||
    "Pokémon GO Announcement";

  const description =
    getMeta("og:description") ||
    "Read the latest official Pokémon GO announcement.";

  const image = getMeta("og:image");

  return {
    title: decodeHtml(title)
      .replace(/\s*\|\s*Pokémon GO.*$/i, ""),
    description,
    image,
    url
  };
}

/* CHECK FOR NEW OFFICIAL NEWS */

async function checkOfficialNews() {
  if (newsChecking || !NEWS_CHANNEL_ID) return;

  newsChecking = true;

  try {
    const articles = await getOfficialNews();
    console.log("📰 News articles detected:", articles.length);
    if (!articles.length) {
      console.log(
        "⚠️ No news articles found. The website may have changed."
      );
      return;
    }

    const state = loadNewsState();

    /*
      FIRST START:
      Save the newest article without posting old news.
    */

    if (!state.latestNewsUrl) {
      saveNewsState({
        latestNewsUrl: articles[0]
      });

      console.log(
        "✅ Official Pokémon GO news feed initialized."
      );

      return;
    }

    /*
      FIND ARTICLES NEWER THAN THE LAST POSTED ARTICLE.
    */

    const newArticles = [];

    for (const url of articles) {
      if (url === state.latestNewsUrl) break;

      newArticles.push(url);
    }

    if (!newArticles.length) {
      console.log("ℹ️ No new Pokémon GO news.");
      return;
    }

    const channel = await client.channels.fetch(
      NEWS_CHANNEL_ID
    );

    if (!channel || !channel.isTextBased()) {
      console.error(
        "❌ News channel could not be found."
      );
      return;
    }

    /*
      POST OLDEST FIRST.
    */

    newArticles.reverse();

    let successfullyPosted = [];

    for (const url of newArticles) {
      try {
        const article = await getArticleDetails(url);

        const embed = new EmbedBuilder()
          .setColor("#3478F6")
          .setTitle(article.title.slice(0, 256))
          .setURL(article.url)
          .setDescription(
            article.description.slice(0, 4000)
          )
          .setFooter({
            text: "Official Pokémon GO News"
          })
          .setTimestamp();

        if (article.image) {
          embed.setImage(article.image);
        }

        await channel.send({
          content:
            "@everyone 🗞 **New Pokémon GO News!**",
          embeds: [embed],
          allowedMentions: {
            parse: ["everyone"]
          }
        });

        successfullyPosted.push(url);

        console.log(
          `🗞 Posted news: ${article.title}`
        );

      } catch (error) {
        console.error(
          `❌ Failed to post article ${url}:`,
          error.message
        );

        break;
      }
    }

    /*
      SAVE ONLY AFTER SUCCESSFUL POSTING.
    */

    if (successfullyPosted.length > 0) {
      const latestSuccessful =
        successfullyPosted[successfullyPosted.length - 1];

      saveNewsState({
        latestNewsUrl: latestSuccessful
      });
    }

  } catch (error) {
    console.error(
      "❌ Official news feed error:",
      error.response?.status || error.message
    );
  } finally {
    newsChecking = false;
  }
}

/* ==========================================
   COMMAND HANDLER
========================================== */

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content
    .slice(PREFIX.length)
    .trim()
    .split(/ +/);

  const command = args.shift().toLowerCase();
  
/* NEWS FEED TEST COMMAND */

if (command === "newstest") {

  // Only server managers can run this command.
  if (!message.member.permissions.has("ManageGuild")) {
    return message.reply("You need Manage Server permission to run this test.");
  }

  const newsChannel = await client.channels.fetch(NEWS_CHANNEL_ID)
    .catch(() => null);

  if (!newsChannel || !newsChannel.isTextBased()) {
    return message.reply("❌ I couldn't find the news channel.");
  }

  const testEmbed = new EmbedBuilder()
    .setColor("#3478F6")
    .setTitle("⚡ Pokémon GO News Feed Test")
    .setURL("https://pokemongo.com/en/news")
    .setDescription(
      "This is a test announcement!\n\n" +
      "If you're seeing this in the news channel, the bot can successfully send news embeds."
    )
    .setThumbnail(client.user.displayAvatarURL())
    .setFooter({
      text: "POGO Global Raids • News Feed Test"
    })
    .setTimestamp();

  await newsChannel.send({
    content: "🗞 **News feed test — no @everyone notification.**",
    embeds: [testEmbed]
  });

  return message.reply("✅ Test announcement sent!");
}

  /* RAID COMMAND */

  if (command === "raid") {
    if (!args.length) {
      return message.reply(
        "Usage: `!raid pokemon`"
      );
    }

    const pokemon = args.join(" ");

    const image = await getPokemonImage(pokemon);

    const embed = new EmbedBuilder()
      .setTitle(`🔥 ${pokemon} Raid`)
      .setDescription(
        `A wild **${pokemon}** has appeared!\n\nReact below to join the raid.`
      )
      .setColor("Orange")
      .setTimestamp();

    if (image) {
      embed.setImage(image);
    }

    /* RAID CHANNEL */

    await message.channel.send({
      content: `@everyone 🚨 **${pokemon} Raid!**`,
      embeds: [embed]
    });

    /* NOTIFICATION CHANNEL */

    const bellChannel =
      message.guild.channels.cache.get(
        RAID_NOTIFICATION_CHANNEL
      );

    if (bellChannel) {
      await bellChannel.send(
        `@everyone 🚨 **${pokemon} Raid!**\nRaid location: <#${message.channel.id}>`
      );
    }
  }

  /* VERIFY COMMAND */

  if (command === "verify") {
    if (message.channel.id !== VERIFICATION_CHANNEL) {
      return message.reply(
        "Use this command in the verification channel."
      );
    }

    if (args.length < 2) {
      return message.reply(
        "Usage: `!verify IGN team`\nExample: `!verify Null mystic`"
      );
    }

    const ign = args[0];

    const team = args[
      args.length - 1
    ].toLowerCase();

    let teamRole;

    if (team.includes("mystic")) {
      teamRole = TEAM_MYSTIC;
    }

    if (team.includes("valor")) {
      teamRole = TEAM_VALOR;
    }

    if (team.includes("instinct")) {
      teamRole = TEAM_INSTINCT;
    }

    if (!teamRole) {
      return message.reply(
        "Team must be Mystic, Valor, or Instinct."
      );
    }

    const member = message.member;

    /* PREVENT MULTIPLE TEAM ROLES */

    if (
      member.roles.cache.has(TEAM_MYSTIC) ||
      member.roles.cache.has(TEAM_VALOR) ||
      member.roles.cache.has(TEAM_INSTINCT)
    ) {
      return message.reply(
        "You already selected a team."
      );
    }

    /* ADD TRAINER + TEAM ROLE */

    await member.roles.add([
      ROLE_TRAINER,
      teamRole
    ]);

    /* REMOVE UNVERIFIED */

    await member.roles.remove(
      ROLE_UNVERIFIED
    );

    /* SET IN-GAME NAME */

    try {
      await member.setNickname(ign);
    } catch {}

    /* SUCCESS */

    return message.reply(
      `✅ Verification complete!\nIGN set to **${ign}**`
    );
  }
});

/* ==========================================
   RULES REACTION ROLE
========================================== */

client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;

  if (reaction.message.id !== RULE_MESSAGE_ID) return;

  const member =
    await reaction.message.guild.members.fetch(user.id);

  if (!member.roles.cache.has(ROLE_TRAINER)) {
    await member.roles.add(ROLE_TRAINER);
  }

  /* REMOVE REACTION */

  reaction.users.remove(user.id);
});

/* ==========================================
   MEMBER JOIN
========================================== */

client.on("guildMemberAdd", async (member) => {
  await member.roles.add(ROLE_UNVERIFIED);

  /* 24 HOUR VERIFICATION TIMER */

  setTimeout(async () => {
    const refreshed =
      await member.guild.members
        .fetch(member.id)
        .catch(() => null);

    if (!refreshed) return;

    if (
      refreshed.roles.cache.has(ROLE_UNVERIFIED)
    ) {
      refreshed.kick(
        "Did not verify within 24 hours"
      ).catch(error => {
        console.error(
          "❌ Failed to kick unverified member:",
          error.message
        );
      });
    }

  }, 86400000);
});

/* ==========================================
   LOGIN
========================================== */

client.login(process.env.TOKEN);
