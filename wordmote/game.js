/* ============================================================
   Wordmote — game controller
   ============================================================ */
(function () {
  "use strict";

  var Core = window.WordCore;
  var LIST = window.WORD_LIST || [];
  var DICT = new Set(LIST.map(function (word) { return word.toUpperCase(); }));
  var I18N = window.I18N || null;
  var LANG = window.WORD_LANG || "en";
  // Challenge links, and whether this is the browser version (link.js).
  var LINK = window.WMLink || { web: false, challenge: null, broken: false, site: "" };
  // Puzzle packs are solved against this language's word list, so a pack
  // built for another language (or an older list) is never offered.
  var PUZZLES = (function (data) {
    if (!data || data.lang !== LANG || data.words !== DICT.size || !Array.isArray(data.packs)) return null;
    return data;
  })(window.WORD_PUZZLES);
  // Each language deals its own letter frequencies onto the board.
  if (window.WORD_LETTERS && Core.setLetterWeights) Core.setLetterWeights(window.WORD_LETTERS);

  /** Translate a UI string. English text is the key; {name} fills params. */
  function t(text, params) {
    if (I18N) return I18N.t(text, params);
    return String(text).replace(/\{(\w+)\}/g, function (all, key) {
      return params && params[key] != null ? params[key] : all;
    });
  }
  /** Pick the singular or plural phrase, then translate it. */
  function tn(count, one, many, params) {
    var values = params || {};
    values.n = values.n == null ? count : values.n;
    return t(count === 1 ? one : many, values);
  }
  var LOCALE = I18N ? I18N.locale : "en-US";

  var ROWS = Core.DEFAULT_ROWS;
  var COLS = Core.DEFAULT_COLS;

  // Level variety. Each tier changes board size, move budget, letter mix,
  // special tiles and the score target. Targets are tuned against simulated
  // random play so every tier stays clearable (roughly 55-70% of runs).
  var TIERS = [
    { from: 1, to: 5, rows: 5, cols: 5, moves: 20, mix: "easy", wilds: 0, bonus: 0, base: 2100, step: 300 },
    { from: 6, to: 10, rows: 6, cols: 6, moves: 20, mix: "easy", wilds: 0, bonus: 0, base: 3700, step: 250 },
    { from: 11, to: 20, rows: 6, cols: 6, moves: 20, mix: "normal", wilds: 1, bonus: 2, base: 4400, step: 85 },
    { from: 21, to: 35, rows: 6, cols: 6, moves: 20, mix: "hard", wilds: 2, bonus: 3, base: 4700, step: 40 },
    { from: 36, to: 50, rows: 6, cols: 6, moves: 18, mix: "hard", wilds: 2, bonus: 4, base: 4900, step: 35 },
    { from: 51, to: 70, rows: 6, cols: 6, moves: 20, mix: "expert", wilds: 3, bonus: 5, base: 4200, step: 25 },
    { from: 71, to: 100, rows: 6, cols: 6, moves: 18, mix: "expert", wilds: 3, bonus: 6, base: 4000, step: 20 },
    // From 101 the board itself fights back: ice freezes letters for one
    // match, locks pin letters in place, bombs clear a whole row.
    { from: 101, to: 130, rows: 6, cols: 6, moves: 16, mix: "expert", wilds: 4, bonus: 6, base: 3900, step: 8, ice: 3 },
    { from: 131, to: 160, rows: 6, cols: 6, moves: 16, mix: "expert", wilds: 4, bonus: 6, base: 4140, step: 8, ice: 3, locks: 2 },
    { from: 161, to: Infinity, rows: 6, cols: 6, moves: 16, mix: "expert", wilds: 4, bonus: 6, base: 4380, step: 8, ice: 3, locks: 2, bombs: 2 }
  ];

  // Mirror levels read words backwards too: every tenth level from 41,
  // ending in 1 so they never collide with stone, word or long-word goals.
  function isMirrorLevel(level) {
    return level >= 41 && level % 10 === 1;
  }

  // Goal schedule. The first ten levels meet every kind of goal once, with
  // gentle amounts. From level 11, each block of ten levels holds five score
  // levels, two word-count levels, two stone levels and one long-word level,
  // dealt in a fixed shuffled order so the map never settles into a pattern.
  // The order is frozen: changing GOAL_SEED reshuffles every player's map.
  var EARLY_GOALS = ["score", "score", "words", "score", "long", "score", "stones", "score", "words", "stones"];
  var BLOCK_GOALS = ["score", "score", "score", "score", "score", "words", "words", "stones", "stones", "long"];
  var GOAL_SEED = 20261212;
  // Points for each extra tile a bomb sweeps off its row.
  var BOMB_TILE_POINTS = 10;
  // From this cascade step on, freshly dropped letters may not complete a
  // word, so a lucky chain still pays well but winds down in a few seconds.
  var CHAIN_SETTLE = 5;

  // Extra modes outside the campaign.
  var TIMED_SECONDS = 90;
  var MODE_EPOCH = "2026-01-01";

  // The 101+ score formula continues across its three tiers (bases step by
  // 30 levels x 8 points), so splitting the tier changed no targets.
  var WORDS_GOAL = { 1: 30, 6: 38, 11: 52, 21: 55, 36: 57, 51: 50, 71: 46, 101: 43, 131: 43, 161: 43 };

  // Target nudges from the simulated-play audit. The tier formula is a good
  // baseline, but these five score levels sat well below the 50% clear-rate
  // floor even after 40 simulated runs, so their targets are lowered to match
  // the median score the solver actually reaches.
  var TARGET_NUDGE = {
    68: -650,
    94: -200,
    108: -100,
    111: -100,
    152: -150,
    154: -400,
    156: -300,
    158: -300
  };

  var START_HINTS = 3;
  var BONUS_PER_MOVE = 50;
  var LONG_GOAL = 5;
  // Powers refill every level. Charges are separate from moves: hammer and
  // swap spend one move as well, because they change the board like a turn.
  var START_POWERS = { hint: 3, shuffle: 2, hammer: 2, wild: 1, swap: 2 };
  // Earned charges stack on top of the stipend, but only up to these caps so a
  // long hot streak cannot turn the powers into an unlimited supply.
  var POWER_CAP = { hint: 5, shuffle: 4, hammer: 4, wild: 3, swap: 4 };
  var POWER_ORDER = ["hint", "shuffle", "hammer", "wild", "swap"];
  // The POWER meter fills from skilful play. Reaching METER_MAX earns one
  // charge for the power furthest from its cap.
  var METER_MAX = 14;
  var METER_LONG_WORD = 2;
  var METER_LONGEST_WORD = 3;
  var METER_CASCADE = 2;
  var METER_STONE = 3;
  var FULL_POWER_BONUS = 150;
  var POWER_NAMES = {
    hint: "hint",
    shuffle: "shuffle",
    hammer: "hammer",
    wild: "wildcard",
    swap: "swap"
  };
  // Level preview card: long enough to read, short enough not to nag.
  var INTRO_AUTO_MS = 2200;

  var T = {
    swap: 175,
    bad: 210,
    match: 340,
    clear: 205,
    fall: 350,
    drop: 780
  };

  var STORE = {
    best: "wordmote.best",
    bestLevel: "wordmote.bestLevel",
    muted: "wordmote.muted",
    stars: "wordmote.stars",
    haptics: "wordmote.haptics",
    reducedMotion: "wordmote.reducedMotion",
    stats: "wordmote.stats",
    achievements: "wordmote.achievements",
    save: "wordmote.save",
    tutorial: "wordmote.tutorial",
    seenChain: "wordmote.seenChain",
    seenTiles: "wordmote.seenTiles",
    seenGoals: "wordmote.seenGoals",
    levelBest: "wordmote.levelBest",
    journal: "wordmote.journal." + LANG,
    // Puzzle boards differ per language, so each keeps its own stars.
    puzzles: "wordmote.puzzles." + LANG,
    colorAid: "wordmote.colorAid",
    name: "wordmote.name"
  };
  // The language choice survives a progress reset.
  var LANG_KEY = "wordmote.lang";

  var SAVE_VERSION = 1;
  var RESTORE_ID_BASE = 1000000000;

  var DEFAULT_STATS = {
    gamesPlayed: 0,
    levelsCompleted: 0,
    wordsFound: 0,
    longWords: 0,
    bestWord: "",
    longestChain: 0,
    stonesBroken: 0,
    threeStarLevels: 0,
    powersClaimed: 0,
    totalPoints: 0,
    bestRun: 0,
    dailyCompleted: 0,
    dailyStreak: 0,
    lastDaily: "",
    dailyBest: 0,
    // One missed day per calendar week is forgiven. Holds the week key
    // ("2026-W50") the shield was last spent in.
    shieldWeek: "",
    weeklyKey: "",
    weeklyBest: 0,
    weeklyCompleted: 0,
    zenBest: 0,
    timedBest: 0,
    iceMelted: 0,
    bombsBlown: 0,
    puzzlesSolved: 0,
    puzzlesPerfect: 0
  };
  // String stats that hold a word; every other string is a date or week key.
  var WORD_STATS = { bestWord: true };

  // Achievements are pure milestones: no currency, no store, nothing to buy.
  // Each one is evaluated against the lifetime stats kept on this device.
  var ACHIEVEMENTS = [
    { id: "first-word", name: "First Light", desc: "Spell your first word.", test: function (s) { return s.wordsFound >= 1; } },
    { id: "words-50", name: "Wordsmith", desc: "Spell 50 words.", test: function (s) { return s.wordsFound >= 50; } },
    { id: "words-250", name: "Lexicon", desc: "Spell 250 words.", test: function (s) { return s.wordsFound >= 250; } },
    { id: "long-5", name: "High Five", desc: "Spell a 5-letter word.", test: function (s) { return s.bestWord.length >= 5; } },
    { id: "long-6", name: "Six Shooter", desc: "Spell a 6-letter word.", test: function (s) { return s.bestWord.length >= 6; } },
    { id: "chain-3", name: "Chain Reaction", desc: "Reach a 3-step cascade.", test: function (s) { return s.longestChain >= 3; } },
    { id: "stones-20", name: "Stonebreaker", desc: "Crack 20 stones.", test: function (s) { return s.stonesBroken >= 20; } },
    { id: "claim-5", name: "Charge Up", desc: "Claim 5 power charges.", test: function (s) { return s.powersClaimed >= 5; } },
    { id: "levels-10", name: "Getting Started", desc: "Clear 10 levels.", test: function (s) { return s.levelsCompleted >= 10; } },
    { id: "levels-50", name: "Halfway There", desc: "Clear 50 levels.", test: function (s) { return s.levelsCompleted >= 50; } },
    { id: "levels-170", name: "Wordmote Master", desc: "Clear all 170 levels.", test: function (s) { return s.levelsCompleted >= 170; } },
    { id: "stars-100", name: "Star Collector", desc: "Earn 100 stars.", test: function () { return starTotal(state.stars) >= 100; } },
    { id: "stars-510", name: "Constellation", desc: "Earn all 510 stars.", test: function () { return starTotal(state.stars) >= 510; } },
    { id: "three-star-10", name: "Flawless Ten", desc: "Earn 3 stars on 10 levels.", test: function (s) { return s.threeStarLevels >= 10; } },
    { id: "daily-3", name: "Daily Habit", desc: "Complete 3 daily challenges.", test: function (s) { return s.dailyCompleted >= 3; } },
    { id: "daily-7", name: "Weekly Spark", desc: "Build a 7-day daily streak.", test: function (s) { return s.dailyStreak >= 7; } },
    { id: "best-10k", name: "High Roller", desc: "Score 10,000 in a single run.", test: function (s) { return s.bestRun >= 10000; } },
    { id: "long-25", name: "Long Haul", desc: "Spell 25 five-letter or longer words.", test: function (s) { return s.longWords >= 25; } },
    { id: "journal-300", name: "Collector", desc: "Discover 300 different words.", test: function () { return journalCount() >= 300; } },
    { id: "journal-1000", name: "Lexicographer", desc: "Discover 1,000 different words.", test: function () { return journalCount() >= 1000; } },
    { id: "weekly-1", name: "Weekly Warrior", desc: "Clear a weekly challenge.", test: function (s) { return s.weeklyCompleted >= 1; } },
    { id: "zen-5k", name: "Inner Calm", desc: "Score 5,000 in one Zen run.", test: function (s) { return s.zenBest >= 5000; } },
    { id: "timed-2k", name: "Beat the Clock", desc: "Score 2,000 in Time Attack.", test: function (s) { return s.timedBest >= 2000; } },
    { id: "ice-25", name: "Thaw", desc: "Melt 25 ice tiles.", test: function (s) { return s.iceMelted >= 25; } },
    { id: "puzzle-1", name: "Thinker", desc: "Solve your first puzzle.", test: function (s) { return s.puzzlesSolved >= 1; } },
    { id: "puzzle-20", name: "Clear Head", desc: "Solve 20 puzzles without a hint.", test: function (s) { return s.puzzlesPerfect >= 20; } }
  ];

  function $(selector) { return document.querySelector(selector); }
  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch];
    });
  }
  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function format(number) {
    try { return Math.round(number).toLocaleString(LOCALE); } catch (error) { return String(Math.round(number)); }
  }
  function readNumber(key, fallback) {
    try {
      var value = parseInt(window.localStorage.getItem(key), 10);
      return Number.isFinite(value) ? value : fallback;
    } catch (error) { return fallback; }
  }
  // Progress is mirrored into Android SharedPreferences through the bridge.
  // Android Auto Backup and device-to-device transfer copy that file, so
  // stars, stats and streaks survive a new phone even though WebView storage
  // itself is excluded from backup.
  function nativeStore() {
    try {
      return window.AndroidBridge && window.AndroidBridge.storeSet ? window.AndroidBridge : null;
    } catch (error) { return null; }
  }
  function mirrorSet(key, value) {
    var bridge = nativeStore();
    if (!bridge) return;
    try { bridge.storeSet(key, String(value)); } catch (error) { /* backup is best effort */ }
  }
  function mirrorRemove(key) {
    var bridge = nativeStore();
    if (!bridge) return;
    try { bridge.storeRemove(key); } catch (error) { /* backup is best effort */ }
  }
  // On a restored phone localStorage starts empty while the native copy came
  // back from backup: copy it in before anything reads progress. On the
  // first run after this update the opposite happens, and the existing
  // localStorage progress seeds the native copy.
  function syncNativeStore() {
    var bridge = nativeStore();
    if (!bridge) return;
    try {
      var native = JSON.parse(bridge.storeDump() || "{}") || {};
      var storage = window.localStorage;
      var hasLocal = false;
      for (var i = 0; i < storage.length; i++) {
        if (String(storage.key(i)).indexOf("wordmote.") === 0) { hasLocal = true; break; }
      }
      if (!hasLocal) {
        Object.keys(native).forEach(function (key) {
          if (key.indexOf("wordmote.") === 0) storage.setItem(key, native[key]);
        });
      } else if (!Object.keys(native).length) {
        for (var k = 0; k < storage.length; k++) {
          var name = String(storage.key(k));
          if (name.indexOf("wordmote.") === 0) bridge.storeSet(name, storage.getItem(name));
        }
      }
    } catch (error) { /* keep local progress as is */ }
  }
  syncNativeStore();

  function writeValue(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch (error) { /* private mode */ }
    mirrorSet(key, value);
  }
  function readBool(key, fallback) {
    try {
      var value = window.localStorage.getItem(key);
      return value === null ? fallback : value === "1";
    } catch (error) { return fallback; }
  }
  function readStars() {
    try {
      var raw = window.localStorage.getItem(STORE.stars);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return {};
      var result = {};
      Object.keys(parsed).forEach(function (key) {
        var level = parseInt(key, 10);
        var count = parseInt(parsed[key], 10);
        if (Number.isFinite(level) && level > 0 && Number.isFinite(count)) {
          result[level] = clamp(count, 0, 3);
        }
      });
      return result;
    } catch (error) { return {}; }
  }
  function writeStars(stars) {
    writeValue(STORE.stars, JSON.stringify(stars));
  }
  function readJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (error) { return fallback; }
  }
  function writeJson(key, value) {
    writeValue(key, JSON.stringify(value));
  }
  function removeValue(key) {
    try { window.localStorage.removeItem(key); } catch (error) { /* private mode */ }
    mirrorRemove(key);
  }
  function sanitizeStats(raw) {
    var stats = {};
    Object.keys(DEFAULT_STATS).forEach(function (key) {
      var fallback = DEFAULT_STATS[key];
      if (typeof fallback === "string") {
        var text = raw && typeof raw[key] === "string" ? raw[key] : fallback;
        // Only the best word is upper-cased and capped at 6 letters. Date
        // keys such as lastDaily must survive a reload intact, or the daily
        // streak and the "Daily ✓" chip reset every time the app restarts.
        stats[key] = WORD_STATS[key] ? text.toUpperCase().slice(0, 6) : text.slice(0, 16);
      } else {
        var value = raw ? parseInt(raw[key], 10) : NaN;
        stats[key] = Number.isFinite(value) && value >= 0 ? value : fallback;
      }
    });
    return stats;
  }
  function readStats() {
    return sanitizeStats(readJson(STORE.stats, {}));
  }
  function writeStats() {
    writeJson(STORE.stats, state.stats);
  }
  function readAchievements() {
    var raw = readJson(STORE.achievements, {});
    var result = {};
    if (!raw || typeof raw !== "object") return result;
    ACHIEVEMENTS.forEach(function (entry) {
      if (raw[entry.id]) result[entry.id] = true;
    });
    return result;
  }
  function writeAchievements() {
    writeJson(STORE.achievements, state.achievements);
  }
  function readSave() {
    var raw = readJson(STORE.save, null);
    if (!raw || raw.v !== SAVE_VERSION) return null;
    if (!Array.isArray(raw.board) || !raw.board.length) return null;
    if (raw.mode === "daily" || raw.mode === "weekly" || raw.mode === "zen") {
      if (typeof raw.date !== "string" || !raw.spec) return null;
    } else {
      var level = parseInt(raw.level, 10);
      if (!Number.isFinite(level) || level < 1 || level > 170) return null;
      raw.mode = "campaign";
    }
    return raw;
  }
  function localDateKey(date) {
    var value = date || new Date();
    var month = String(value.getMonth() + 1).padStart(2, "0");
    var day = String(value.getDate()).padStart(2, "0");
    return value.getFullYear() + "-" + month + "-" + day;
  }
  function previousDateKey(key) {
    var parts = key.split("-").map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    date.setDate(date.getDate() - 1);
    return localDateKey(date);
  }
  function dateLabel(key) {
    var parts = key.split("-").map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    try {
      return date.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" });
    } catch (error) {
      return key;
    }
  }
  // ISO-8601 week key ("2026-W50"): weeks start on Monday, and week 1 is
  // the one holding the year's first Thursday.
  function weekKey(date) {
    var value = date ? new Date(date.getTime()) : new Date();
    var day = new Date(value.getFullYear(), value.getMonth(), value.getDate());
    var weekday = (day.getDay() + 6) % 7;
    day.setDate(day.getDate() - weekday + 3);
    var firstThursday = new Date(day.getFullYear(), 0, 4);
    var week = 1 + Math.round(((day - firstThursday) / 86400000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
    return day.getFullYear() + "-W" + String(week).padStart(2, "0");
  }
  function dateFromKey(key) {
    var parts = key.split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }
  // Puzzle number shown in shared results: day 1 is MODE_EPOCH.
  function puzzleNumber(key) {
    var days = Math.round((dateFromKey(key) - dateFromKey(MODE_EPOCH)) / 86400000);
    return Math.max(1, days + 1);
  }
  function dateSeed(key) {
    var hash = 2166136261;
    for (var i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
  function starTotal(stars) {
    var sum = 0;
    Object.keys(stars).forEach(function (key) { sum += stars[key]; });
    return sum;
  }
  function achievementCount() {
    return Object.keys(state.achievements).length;
  }
  // The word journal: every distinct word ever spelled in this language.
  function readJournal() {
    var raw = readJson(STORE.journal, []);
    var set = new Set();
    if (Array.isArray(raw)) {
      raw.forEach(function (word) {
        if (typeof word === "string" && DICT.has(word.toUpperCase())) set.add(word.toUpperCase());
      });
    }
    return set;
  }
  function journalCount() {
    return state && state.journal ? state.journal.size : 0;
  }
  function prefersReducedMotion() {
    if (state.reducedMotion) return true;
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (error) { return false; }
  }

  var els = {
    app: $("#app"),
    levelPill: $("#levelPill"),
    levelValue: $("#levelValue"),
    levelCaption: $("#levelCaption"),
    scoreValue: $("#scoreValue"),
    captionLabel: $("#captionLabel"),
    targetValue: $("#targetValue"),
    captionUnit: $("#captionUnit"),
    progressFill: $("#progressFill"),
    progressPct: $("#progressPct"),
    toGoValue: $("#toGoValue"),
    movesValue: $("#movesValue"),
    hintBtn: $("#hintBtn"),
    hintCount: $("#hintCount"),
    shuffleBtn: $("#shuffleBtn"),
    shuffleCount: $("#shuffleCount"),
    hammerBtn: $("#hammerBtn"),
    hammerCount: $("#hammerCount"),
    wildBtn: $("#wildBtn"),
    wildCount: $("#wildCount"),
    swapBtn: $("#swapBtn"),
    swapCount: $("#swapCount"),
    powerMeter: $(".power-meter"),
    powerMeterFill: $("#powerMeterFill"),
    powerMeterText: $("#powerMeterText"),
    powerClaimBtn: $("#powerClaimBtn"),
    caption: $("#caption"),
    soundBtn: $("#soundBtn"),
    pauseBtn: $("#pauseBtn"),
    stage: $("#stage"),
    boardShell: $("#boardShell"),
    board: $("#board"),
    grid: $("#grid"),
    fx: $("#fx"),
    ticker: $("#ticker"),
    combo: $("#combo"),
    toast: $("#toast"),
    levelIntro: $("#levelIntro"),
    introLevel: $("#introLevel"),
    introLevelCaption: $("#introLevelCaption"),
    introGoalLabel: $("#introGoalLabel"),
    introScore: $("#introScore"),
    introTarget: $("#introTarget"),
    introMoves: $("#introMoves"),
    introScreen: $("#introScreen"),
    previewEyebrow: $("#previewEyebrow"),
    previewLevel: $("#previewLevel"),
    previewBoard: $("#previewBoard"),
    previewMix: $("#previewMix"),
    previewHeadline: $("#previewHeadline"),
    previewGoalLabel: $("#previewGoalLabel"),
    previewGoalValue: $("#previewGoalValue"),
    previewGoalTarget: $("#previewGoalTarget"),
    previewGoalNote: $("#previewGoalNote"),
    previewSpecials: $("#previewSpecials"),
    previewPowers: $("#previewPowers"),
    previewMoves: $("#previewMoves"),
    previewStartBtn: $("#previewStartBtn"),
    titleScreen: $("#titleScreen"),
    howScreen: $("#howScreen"),
    pauseScreen: $("#pauseScreen"),
    levelScreen: $("#levelScreen"),
    overScreen: $("#overScreen"),
    levelsScreen: $("#levelsScreen"),
    dailyScreen: $("#dailyScreen"),
    statsScreen: $("#statsScreen"),
    settingsScreen: $("#settingsScreen"),
    playBtn: $("#playBtn"),
    continueBtn: $("#continueBtn"),
    levelsBtn: $("#levelsBtn"),
    dailyBtn: $("#dailyBtn"),
    statsBtn: $("#statsBtn"),
    settingsBtn: $("#settingsBtn"),
    howBtn: $("#howBtn"),
    howCloseBtn: $("#howCloseBtn"),
    resumeBtn: $("#resumeBtn"),
    restartBtn: $("#restartBtn"),
    quitBtn: $("#quitBtn"),
    nextBtn: $("#nextBtn"),
    lcQuitBtn: $("#lcQuitBtn"),
    retryBtn: $("#retryBtn"),
    goHomeBtn: $("#goHomeBtn"),
    dailyEyebrow: $("#dailyEyebrow"),
    dailyTitle: $("#dailyTitle"),
    dailyNote: $("#dailyNote"),
    dailyStats: $("#dailyStats"),
    dailyPlayBtn: $("#dailyPlayBtn"),
    dailyCloseBtn: $("#dailyCloseBtn"),
    statsGrid: $("#statsGrid"),
    achCount: $("#achCount"),
    achList: $("#achList"),
    statsCloseBtn: $("#statsCloseBtn"),
    soundToggle: $("#soundToggle"),
    hapticsToggle: $("#hapticsToggle"),
    motionToggle: $("#motionToggle"),
    resetBtn: $("#resetBtn"),
    settingsCloseBtn: $("#settingsCloseBtn"),
    pauseSettingsBtn: $("#pauseSettingsBtn"),
    bestValue: $("#bestValue"),
    titleLevel: $("#titleLevel"),
    titleStars: $("#titleStars"),
    pauseLevel: $("#pauseLevel"),
    pauseGoal: $("#pauseGoal"),
    pauseScore: $("#pauseScore"),
    pauseToGo: $("#pauseToGo"),
    lcEyebrow: $("#lcEyebrow"),
    lcStars: $("#lcStars"),
    lcScore: $("#lcScore"),
    lcBonus: $("#lcBonus"),
    lcWords: $("#lcWords"),
    lcTotal: $("#lcTotal"),
    lcBestWord: $("#lcBestWord"),
    lcGoal: $("#lcGoal"),
    lcNextLevel: $("#lcNextLevel"),
    lcNextTarget: $("#lcNextTarget"),
    nextGoal: $("#nextGoal"),
    lcDailyNote: $("#lcDailyNote"),
    lcStarNote: $("#lcStarNote"),
    lcWordCount: $("#lcWordCount"),
    lcWordList: $("#lcWordList"),
    goScore: $("#goScore"),
    goLevelLine: $("#goLevelLine"),
    goGoal: $("#goGoal"),
    goRun: $("#goRun"),
    goBest: $("#goBest"),
    newBestBadge: $("#newBestBadge"),
    levelMap: $("#levelMap"),
    mapLevel: $("#mapLevel"),
    mapStars: $("#mapStars"),
    mapStarTotal: $("#mapStarTotal"),
    mapPlayBtn: $("#mapPlayBtn"),
    mapCloseBtn: $("#mapCloseBtn"),
    pauseMapBtn: $("#pauseMapBtn"),
    lcMapBtn: $("#lcMapBtn"),
    goMapBtn: $("#goMapBtn"),
    modesBtn: $("#modesBtn"),
    modesScreen: $("#modesScreen"),
    weeklyNote: $("#weeklyNote"),
    weeklyPlayBtn: $("#weeklyPlayBtn"),
    zenNote: $("#zenNote"),
    zenPlayBtn: $("#zenPlayBtn"),
    timedNote: $("#timedNote"),
    timedPlayBtn: $("#timedPlayBtn"),
    modesCloseBtn: $("#modesCloseBtn"),
    puzzleCard: $("#puzzleCard"),
    puzzleNote: $("#puzzleNote"),
    puzzlePlayBtn: $("#puzzlePlayBtn"),
    puzzlesScreen: $("#puzzlesScreen"),
    puzzlesProgress: $("#puzzlesProgress"),
    puzzlePacks: $("#puzzlePacks"),
    puzzlesCloseBtn: $("#puzzlesCloseBtn"),
    puzzleBar: $("#puzzleBar"),
    puzzleUndoBtn: $("#puzzleUndoBtn"),
    puzzleResetBtn: $("#puzzleResetBtn"),
    puzzleHintBtn: $("#puzzleHintBtn"),
    puzzleHintNote: $("#puzzleHintNote"),
    puzzleDoneScreen: $("#puzzleDoneScreen"),
    pdEyebrow: $("#pdEyebrow"),
    pdStars: $("#pdStars"),
    pdNote: $("#pdNote"),
    pdWords: $("#pdWords"),
    pdTotals: $("#pdTotals"),
    pdNextBtn: $("#pdNextBtn"),
    pdListBtn: $("#pdListBtn"),
    pdQuitBtn: $("#pdQuitBtn"),
    puzzleStuckScreen: $("#puzzleStuckScreen"),
    psEyebrow: $("#psEyebrow"),
    psTitle: $("#psTitle"),
    psNote: $("#psNote"),
    psUndoBtn: $("#psUndoBtn"),
    psRestartBtn: $("#psRestartBtn"),
    psListBtn: $("#psListBtn"),
    journalBtn: $("#journalBtn"),
    journalScreen: $("#journalScreen"),
    journalCount: $("#journalCount"),
    journalFill: $("#journalFill"),
    journalFilters: $("#journalFilters"),
    journalList: $("#journalList"),
    journalCloseBtn: $("#journalCloseBtn"),
    meaning: $("#meaning"),
    meaningWord: $("#meaningWord"),
    meaningPos: $("#meaningPos"),
    meaningText: $("#meaningText"),
    tutorSkip: $("#tutorSkip"),
    lcShareBtn: $("#lcShareBtn"),
    goShareBtn: $("#goShareBtn"),
    goAppBtn: $("#goAppBtn"),
    titleAppBtn: $("#titleAppBtn"),
    introAppBtn: $("#introAppBtn"),
    duelName: $("#duelName"),
    lcPbNote: $("#lcPbNote"),
    previewBest: $("#previewBest"),
    dailyShield: $("#dailyShield"),
    overTitle: $("#overTitle"),
    overEyebrow: $("#overEyebrow"),
    colorToggle: $("#colorToggle"),
    langSelect: $("#langSelect"),
    introMovesLabel: $("#introMovesLabel"),
    previewMovesLabel: $("#previewMovesLabel")
  };

  var state = {
    screen: "title",
    level: 1,
    spec: levelSpec(1),
    levelScore: 0,
    totalScore: 0,
    levelStartTotal: 0,
    target: targetFor(1),
    moves: 20,
    hints: START_HINTS,
    powers: { hint: START_POWERS.hint, shuffle: START_POWERS.shuffle, hammer: START_POWERS.hammer, wild: START_POWERS.wild, swap: START_POWERS.swap },
    armed: null,
    powerPick: null,
    meter: 0,
    dropping: false,
    levelWords: 0,
    levelLongest: 0,
    levelBestWord: "",
    levelWordList: [],
    stonesBroken: 0,
    board: null,
    busy: false,
    selected: null,
    drag: null,
    best: readNumber(STORE.best, 0),
    bestLevel: readNumber(STORE.bestLevel, 0),
    stars: readStars(),
    stats: readStats(),
    achievements: readAchievements(),
    savedRun: readSave(),
    mode: "campaign",
    dailyDate: "",
    returnScreen: "title",
    muted: readBool(STORE.muted, false),
    haptics: readBool(STORE.haptics, true),
    reducedMotion: readBool(STORE.reducedMotion, false),
    colorAid: readBool(STORE.colorAid, false),
    journal: readJournal(),
    levelBest: readJson(STORE.levelBest, {}) || {},
    // Puzzle stars per pack id: an array of 0-3, one entry per puzzle.
    puzzleStars: readJson(STORE.puzzles, {}) || {},
    // Undo snapshots, the swaps played (as move codes) and hints used on
    // the current puzzle.
    puzzleHistory: [],
    puzzleLine: [],
    puzzleHints: 0,
    // Time Attack clock, in milliseconds.
    timeLeft: 0,
    // Guided first level: 0 = off, 1 = swap the glowing pair, 2 = done.
    tutor: 0,
    tutorMove: null,
    resetArmed: false,
    rng: Core.makeRng((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0)
  };

  var tiles = new Map();
  var geo = { cell: 48, gap: 5, stride: 53 };
  var hintTimer = null;
  var introTimer = null;
  var toastTimer = null;
  var saveTimer = null;
  var resetTimer = null;
  var clockTimer = null;
  var meaningTimer = null;
  var journalTimer = null;
  var tutorTimer = null;
  var sound = createSound(function () { return state.muted; });

  /* ---------- sound ---------- */

  function createSound(isMuted) {
    var ctx = null;

    function ensure() {
      if (ctx) {
        if (ctx.state === "suspended") ctx.resume();
        return ctx;
      }
      var AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return null;
      try { ctx = new AudioCtor(); } catch (error) { return null; }
      return ctx;
    }

    function tone(frequency, delay, duration, type, volume, slideTo) {
      if (isMuted()) return;
      var context = ensure();
      if (!context) return;
      var start = context.currentTime + delay;
      var oscillator = context.createOscillator();
      var gain = context.createGain();
      oscillator.type = type || "sine";
      oscillator.frequency.setValueAtTime(frequency, start);
      if (slideTo) oscillator.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume || 0.05, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    }

    // Filtered noise adds texture (whooshes, stone cracks, sparkle) without any
    // audio files, so every cue stays original and licence-free.
    function noise(delay, duration, volume, filterType, frequency, q, slideTo) {
      if (isMuted()) return;
      var context = ensure();
      if (!context) return;
      var start = context.currentTime + delay;
      var length = Math.max(1, Math.floor(context.sampleRate * duration));
      var buffer = context.createBuffer(1, length, context.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      var source = context.createBufferSource();
      source.buffer = buffer;
      var filter = context.createBiquadFilter();
      filter.type = filterType || "bandpass";
      filter.frequency.setValueAtTime(frequency || 1200, start);
      if (slideTo) filter.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
      filter.Q.value = q || 0.8;
      var gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume || 0.02, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      source.start(start);
      source.stop(start + duration + 0.02);
    }

    function notes(frequencies, delay, step, duration, type, volume) {
      frequencies.forEach(function (frequency, index) {
        tone(frequency, delay + index * step, duration, type, volume);
      });
    }

    return {
      unlock: function () { ensure(); },
      tap: function () {
        tone(660, 0, 0.045, "triangle", 0.018);
        noise(0, 0.035, 0.006, "highpass", 2600, 1.2);
      },
      swap: function () {
        noise(0, 0.09, 0.012, "bandpass", 900, 0.9, 2100);
        tone(440, 0.01, 0.06, "triangle", 0.024);
        tone(590, 0.06, 0.07, "triangle", 0.02);
      },
      invalid: function () {
        tone(170, 0, 0.15, "sawtooth", 0.026, 120);
        tone(128, 0.04, 0.17, "square", 0.014, 96);
      },
      match: function (length, chain) {
        var scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
        var start = Math.max(0, Math.min(length, 6) - 3);
        var count = chain > 1 ? 4 : 3;
        for (var i = 0; i < count; i++) {
          var note = scale[(start + i) % scale.length];
          tone(note, i * 0.048, 0.2, i === 0 ? "triangle" : "sine", 0.038);
        }
        if (chain > 1) {
          notes(scale.slice(2, 2 + Math.min(chain, 3)), 0.16, 0.06, 0.18, "sine", 0.026);
        }
        noise(0, 0.14, 0.009, "highpass", 3000, 1.1);
      },
      stone: function () {
        noise(0, 0.2, 0.05, "lowpass", 950, 0.7, 180);
        tone(150, 0.01, 0.16, "square", 0.022, 88);
      },
      smash: function () {
        noise(0, 0.24, 0.05, "lowpass", 760, 0.7, 120);
        tone(112, 0.01, 0.2, "square", 0.026, 58);
        noise(0.02, 0.16, 0.018, "highpass", 2400, 1.1);
      },
      forge: function () {
        notes([659.25, 880, 1108.73, 1318.51], 0, 0.055, 0.19, "sine", 0.026);
        noise(0.02, 0.22, 0.01, "highpass", 3800, 1.2, 6200);
      },
      charge: function () {
        notes([587.33, 739.99, 880, 1174.66], 0, 0.06, 0.24, "triangle", 0.028);
        noise(0.05, 0.24, 0.012, "highpass", 3400, 1.1, 6800);
      },
      hint: function () {
        tone(880, 0, 0.09, "sine", 0.026);
        tone(1174.66, 0.09, 0.13, "sine", 0.02);
      },
      select: function () {
        tone(523.25, 0, 0.07, "triangle", 0.022);
        tone(783.99, 0.055, 0.1, "sine", 0.02);
      },
      shuffle: function () {
        noise(0, 0.26, 0.018, "bandpass", 600, 0.8, 2400);
        notes([300, 380, 470, 590], 0.02, 0.055, 0.12, "triangle", 0.022);
      },
      levelUp: function () {
        notes([523.25, 659.25, 783.99, 1046.5, 1318.5], 0, 0.085, 0.26, "sine", 0.042);
        notes([523.25, 659.25, 783.99], 0.42, 0, 0.5, "triangle", 0.03);
        noise(0.38, 0.3, 0.014, "highpass", 3200, 1, 5200);
      },
      star: function () {
        tone(1046.5, 0, 0.16, "sine", 0.03);
        tone(1567.98, 0.08, 0.24, "sine", 0.024);
      },
      gameOver: function () {
        notes([392, 349.23, 293.66, 220], 0, 0.13, 0.3, "triangle", 0.038);
        noise(0, 0.4, 0.012, "lowpass", 520, 0.7, 170);
      }
    };
  }

  function haptic(ms) {
    if (!state.haptics) return;
    try {
      if (window.AndroidBridge && window.AndroidBridge.vibrate) {
        window.AndroidBridge.vibrate(ms);
        return;
      }
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch (error) { /* no haptics */ }
  }

  /* ---------- screen / HUD ---------- */

  function setScreen(screen) {
    state.screen = screen;
    els.app.setAttribute("data-screen", screen);
    els.titleScreen.classList.toggle("hidden", screen !== "title");
    els.pauseScreen.classList.toggle("hidden", screen !== "paused");
    els.levelScreen.classList.toggle("hidden", screen !== "levelcomplete");
    els.overScreen.classList.toggle("hidden", screen !== "gameover");
    els.levelsScreen.classList.toggle("hidden", screen !== "levels");
    els.dailyScreen.classList.toggle("hidden", screen !== "daily");
    els.statsScreen.classList.toggle("hidden", screen !== "stats");
    els.settingsScreen.classList.toggle("hidden", screen !== "settings");
    els.modesScreen.classList.toggle("hidden", screen !== "modes");
    els.journalScreen.classList.toggle("hidden", screen !== "journal");
    els.introScreen.classList.toggle("hidden", screen !== "intro");
    els.puzzlesScreen.classList.toggle("hidden", screen !== "puzzles");
    els.puzzleDoneScreen.classList.toggle("hidden", screen !== "puzzledone");
    els.puzzleStuckScreen.classList.toggle("hidden", screen !== "puzzlestuck");
    els.app.setAttribute("data-mode", state.mode);
    hideMeaning();
    els.howScreen.classList.add("hidden");
    if (screen !== "intro" && introTimer) {
      clearTimeout(introTimer);
      introTimer = null;
    }
    els.pauseBtn.disabled = screen !== "playing";
    if (screen === "playing") {
      updateCaption();
    } else {
      disarmPower(false);
    }
    updateClock();
    updatePowerDock();
    if (screen === "title") {
      clearTicker();
      els.combo.classList.remove("show");
    }
  }

  /* ---------- modes ---------- */

  function isCampaign() { return state.mode === "campaign"; }
  // Daily and weekly boards are dated: the same puzzle for everyone.
  function isDated() { return state.mode === "daily" || state.mode === "weekly"; }
  // Zen and Time Attack have no goal and no move limit.
  function isOpenEnded() { return state.mode === "zen" || state.mode === "timed"; }
  // Puzzles are fixed boards that never refill, with undo instead of powers.
  function isPuzzle() { return state.mode === "puzzle"; }

  function modeCaption() {
    if (state.mode === "puzzle") return t("PUZZLE");
    if (state.mode === "daily") return t("DAILY");
    if (state.mode === "weekly") return t("WEEKLY");
    if (state.mode === "zen") return t("ZEN");
    if (state.mode === "timed") return t("TIMED");
    return t("LEVEL");
  }

  function modeName() {
    if (state.mode === "puzzle") return puzzleTitle(state.spec.pack, state.spec.index);
    if (state.mode === "daily") return t("Daily challenge");
    if (state.mode === "weekly") return t("Weekly challenge");
    if (state.mode === "zen") return t("Zen");
    if (state.challenge) return t("Challenge");
    if (state.mode === "timed") return t("Time Attack");
    return t("Level {n}", { n: state.level });
  }

  function clockText(ms) {
    var seconds = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }

  function openEndedBest() {
    return state.mode === "zen" ? state.stats.zenBest : state.stats.timedBest;
  }

  function goalValue() {
    if (state.spec.goal === "words") return state.levelWords;
    if (state.spec.goal === "stones") return state.stonesBroken;
    if (state.spec.goal === "long") return state.levelLongest;
    return state.levelScore;
  }

  function goalTarget() {
    if (state.spec.goal === "words") return state.spec.words;
    if (state.spec.goal === "stones") return state.spec.stones;
    if (state.spec.goal === "long") return state.spec.long;
    return state.target;
  }

  function goalReached() {
    if (isOpenEnded()) return false;
    return goalValue() >= goalTarget();
  }

  function goalToGo() {
    if (state.challenge) return t("To beat: {n}", { n: format(state.challenge.score) });
    if (isOpenEnded()) return t("Best {n}", { n: format(openEndedBest()) });
    var remaining = Math.max(0, goalTarget() - goalValue());
    if (remaining <= 0) return t("Goal reached");
    if (state.spec.goal === "words") return tn(remaining, "{n} word to go", "{n} words to go");
    if (state.spec.goal === "stones") return tn(remaining, "{n} stone to go", "{n} stones to go");
    if (state.spec.goal === "long") return tn(remaining, "{n} more letter", "{n} more letters");
    return t("{n} to go", { n: format(remaining) });
  }

  function goalRemainingText() {
    var remaining = Math.max(0, goalTarget() - goalValue());
    if (state.spec.goal === "words") return tn(remaining, "{n} word", "{n} words");
    if (state.spec.goal === "stones") return tn(remaining, "{n} stone", "{n} stones");
    if (state.spec.goal === "long") return tn(remaining, "{n} letter", "{n} letters");
    return format(remaining);
  }

  function levelLabel() {
    if (state.mode === "puzzle") return String(state.spec.index + 1);
    if (state.mode === "daily") return "★";
    if (state.mode === "weekly") return "W";
    if (state.mode === "zen") return "∞";
    if (state.mode === "timed") return "⏱";
    return String(state.level);
  }

  function updateHUD(bump) {
    var target = goalTarget();
    var value = goalValue();
    var pct = clamp((value / Math.max(1, target)) * 100, 0, 100);
    var remaining = Math.max(0, target - value);
    var isScore = state.spec.goal === "score";
    var open = isOpenEnded();
    var timed = state.mode === "timed";

    els.levelValue.textContent = levelLabel();
    els.levelCaption.textContent = modeCaption();
    els.scoreValue.textContent = format(state.levelScore);
    if (open) {
      // Zen measures you against your best run; Time Attack against the clock.
      var best = openEndedBest();
      els.captionLabel.textContent = t("BEST");
      els.targetValue.textContent = format(best);
      els.captionUnit.textContent = "";
      pct = timed
        ? clamp((state.timeLeft / (TIMED_SECONDS * 1000)) * 100, 0, 100)
        : clamp((state.levelScore / Math.max(1, best)) * 100, 0, 100);
      els.progressFill.style.width = pct + "%";
      els.progressPct.textContent = timed ? clockText(state.timeLeft) : Math.round(pct) + "%";
      els.toGoValue.textContent = goalToGo();
      els.toGoValue.classList.toggle("done", !timed && best > 0 && state.levelScore > best);
      els.movesValue.innerHTML = timed
        ? "<strong>" + clockText(state.timeLeft) + "</strong> " + escapeHtml(t("left"))
        : "<strong>∞</strong> " + escapeHtml(t("moves"));
      els.movesValue.classList.toggle("low", timed && state.timeLeft <= 15000);
    } else {
      els.captionLabel.textContent = isScore ? t("TARGET") : t("GOAL");
      els.targetValue.textContent = isScore ? format(target) : String(target);
      els.captionUnit.textContent = isScore ? "" : " " + goalUnit(state.spec);
      els.progressFill.style.width = pct + "%";
      els.progressPct.textContent = Math.round(pct) + "%";
      els.toGoValue.textContent = goalToGo();
      els.toGoValue.classList.toggle("done", remaining <= 0);
      els.movesValue.innerHTML = "<strong>" + state.moves + "</strong> " +
        escapeHtml(state.moves === 1 ? t("move left") : t("moves left"));
      els.movesValue.classList.toggle("low", state.moves <= 5);
    }

    els.introLevel.textContent = levelLabel();
    els.introLevelCaption.textContent = modeCaption();
    els.introGoalLabel.textContent = open ? t("SCORE") : goalLabel(state.spec);
    els.introScore.textContent = isScore || open ? format(value) : String(value);
    els.introTarget.textContent = open ? format(openEndedBest()) : isScore ? format(target) : String(target);
    els.introMoves.textContent = open ? (timed ? clockText(state.timeLeft) : "∞") : state.moves;
    els.introMoves.classList.toggle("low", open ? timed && state.timeLeft <= 15000 : state.moves <= 5);
    if (els.introMovesLabel) els.introMovesLabel.textContent = timed ? t("TIME") : t("MOVES");

    state.hints = state.powers.hint;
    updatePowerDock();
    updatePowerMeter();
    updatePuzzleBar();
    els.levelPill.disabled = state.screen !== "playing" || state.busy || !isCampaign();
    if (bump) {
      els.scoreValue.classList.remove("bump");
      void els.scoreValue.offsetWidth;
      els.scoreValue.classList.add("bump");
    }
    scheduleSave();
  }

  function unlockedLevel() {
    var next = Math.max(1, state.bestLevel + 1);
    return LINK.web ? Math.min(next, LINK.webLevels) : next;
  }

  function updateBestLabels() {
    var next = unlockedLevel();
    els.bestValue.textContent = format(state.best);
    els.titleLevel.textContent = next;
    els.titleStars.textContent = starTotal(state.stars);
    els.playBtn.textContent = state.bestLevel > 0 ? t("Continue · Level {n}", { n: next }) : t("Play");

    if (els.continueBtn) {
      var saved = state.savedRun;
      els.continueBtn.classList.toggle("hidden", !saved);
      if (saved) {
        var labels = {
          daily: t("Resume daily challenge"),
          weekly: t("Resume weekly challenge"),
          zen: t("Resume Zen run")
        };
        els.continueBtn.textContent = labels[saved.mode] || t("Resume level {n}", { n: saved.level });
      }
    }
    if (els.dailyBtn) {
      var done = state.stats.lastDaily === localDateKey();
      els.dailyBtn.classList.toggle("done", done);
      els.dailyBtn.textContent = done ? t("Daily") + " ✓" : t("Daily");
      els.dailyBtn.setAttribute("aria-label", done
        ? t("Daily challenge complete, open result")
        : t("Open daily challenge"));
    }
  }

  function isDailyComplete() {
    return state.stats.lastDaily === localDateKey();
  }

  function updateTitleButtons() {
    updateBestLabels();
  }

  /* ---------- stats & achievements ---------- */

  function checkAchievements(silent) {
    var unlocked = [];
    ACHIEVEMENTS.forEach(function (entry) {
      if (state.achievements[entry.id]) return;
      var earned = false;
      try { earned = !!entry.test(state.stats); } catch (error) { earned = false; }
      if (!earned) return;
      state.achievements[entry.id] = true;
      unlocked.push(entry);
    });
    if (!unlocked.length) return false;
    writeAchievements();
    if (!silent) {
      if (unlocked.length === 1) showToast(t("Achievement · {name}", { name: t(unlocked[0].name) }), 1800);
      else showToast(t("{n} achievements unlocked", { n: unlocked.length }), 1800);
      sound.star();
      haptic(14);
    }
    return true;
  }

  function recordWordStats(words, chain) {
    if (!words || !words.length) return;
    var discovered = 0;
    words.forEach(function (entry) {
      var word = entry.word || "";
      state.stats.wordsFound += 1;
      if (word.length >= 5) state.stats.longWords += 1;
      if (word.length > state.stats.bestWord.length) state.stats.bestWord = word;
      if (word && !state.journal.has(word)) {
        state.journal.add(word);
        discovered++;
      }
    });
    if (chain > state.stats.longestChain) state.stats.longestChain = chain;
    if (discovered) scheduleJournalSave();
    writeStats();
    checkAchievements(false);
  }

  function scheduleJournalSave() {
    if (journalTimer) return;
    journalTimer = setTimeout(function () {
      journalTimer = null;
      writeJson(STORE.journal, Array.from(state.journal));
    }, 600);
  }

  function recordStones(count) {
    if (!count) return;
    state.stats.stonesBroken += count;
    writeStats();
    checkAchievements(false);
  }

  function recordClaim() {
    state.stats.powersClaimed += 1;
    writeStats();
    checkAchievements(false);
  }

  function recordRunPoints(points) {
    if (!points) return;
    state.stats.totalPoints += points;
  }

  function recordLevelClear(stars, firstClear) {
    if (firstClear) state.stats.levelsCompleted += 1;
    if (stars === 3 && firstClear) state.stats.threeStarLevels += 1;
    state.stats.bestRun = Math.max(state.stats.bestRun, state.totalScore);
    writeStats();
    checkAchievements(false);
  }

  // A streak survives one missed day per calendar week: the shield is spent
  // automatically when the gap is exactly one day and refills each Monday.
  function shieldReady(today) {
    return state.stats.shieldWeek !== weekKey(dateFromKey(today || localDateKey()));
  }

  // The streak as it stands today: it is still alive if the last clear was
  // today or yesterday, or the day before that with the shield unspent.
  function liveStreak() {
    var today = localDateKey();
    var last = state.stats.lastDaily;
    if (!last || !state.stats.dailyStreak) return 0;
    var yesterday = previousDateKey(today);
    if (last === today || last === yesterday) return state.stats.dailyStreak;
    if (last === previousDateKey(yesterday) && shieldReady(today)) return state.stats.dailyStreak;
    return 0;
  }

  function recordDailyClear() {
    var today = localDateKey();
    if (state.stats.lastDaily !== today) {
      var yesterday = previousDateKey(today);
      var dayBefore = previousDateKey(yesterday);
      if (state.stats.lastDaily === yesterday) {
        state.stats.dailyStreak += 1;
      } else if (state.stats.lastDaily === dayBefore && state.stats.dailyStreak > 0 && shieldReady(today)) {
        state.stats.dailyStreak += 1;
        state.stats.shieldWeek = weekKey(dateFromKey(today));
        state.shieldUsed = true;
      } else {
        state.stats.dailyStreak = 1;
      }
      state.stats.dailyCompleted += 1;
      state.stats.lastDaily = today;
      state.stats.dailyBest = state.totalScore;
    } else {
      state.stats.dailyBest = Math.max(state.stats.dailyBest, state.totalScore);
    }
    state.stats.bestRun = Math.max(state.stats.bestRun, state.totalScore);
    writeStats();
    checkAchievements(false);
    updateBestLabels();
  }

  function recordGameOver() {
    state.stats.gamesPlayed += 1;
    writeStats();
    checkAchievements(false);
  }

  function applyMute() {
    els.soundBtn.classList.toggle("muted", state.muted);
    els.soundBtn.setAttribute("aria-label", state.muted ? t("Unmute sound") : t("Mute sound"));
  }

  function tierFor(level) {
    for (var i = 0; i < TIERS.length; i++) {
      if (level >= TIERS[i].from && level <= TIERS[i].to) return TIERS[i];
    }
    return TIERS[TIERS.length - 1];
  }

  // Filled on first use: levelSpec() already runs while the file loads.
  var goalBlocks = null;

  function goalBlock(index) {
    if (!goalBlocks) goalBlocks = [EARLY_GOALS];
    while (goalBlocks.length <= index) goalBlocks.push(dealGoalBlock(goalBlocks.length));
    return goalBlocks[index];
  }

  // Small LCG of its own, so engine changes can never move the schedule.
  function dealGoalBlock(index) {
    var seed = (GOAL_SEED + index * 7919) >>> 0;
    function next() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    var previous = goalBlocks[index - 1];
    var before = previous[previous.length - 1];
    for (var attempt = 0; attempt < 500; attempt++) {
      var deal = BLOCK_GOALS.slice();
      for (var i = deal.length - 1; i > 0; i--) {
        var j = Math.floor(next() * (i + 1));
        var swap = deal[i]; deal[i] = deal[j]; deal[j] = swap;
      }
      if (goodGoalBlock(deal, before)) return deal;
    }
    // Unreachable in practice; a fixed, valid order.
    return ["score", "words", "score", "stones", "score", "long", "score", "words", "score", "stones"];
  }

  // Rules for a block: it opens on a score level (levels ending in 1 carry
  // mirror boards and new tiles, which deserve a plain goal), the same
  // special goal never comes twice in a row, and at most two score levels
  // run back to back.
  function goodGoalBlock(deal, before) {
    if (deal[0] !== "score") return false;
    var last = before;
    var scoreRun = before === "score" ? 1 : 0;
    for (var i = 0; i < deal.length; i++) {
      var goal = deal[i];
      if (goal === "score") {
        scoreRun++;
        if (scoreRun > 2) return false;
      } else {
        if (goal === last) return false;
        scoreRun = 0;
      }
      last = goal;
    }
    return true;
  }

  function goalFor(level) {
    if (level < 1) return "score";
    var index = Math.floor((level - 1) / 10);
    return goalBlock(index)[(level - 1) % 10];
  }

  function stonesGoalFor(level) {
    if (level <= 10) return 3;
    if (level < 25) return 4;
    if (level < 50) return 5;
    return 6;
  }

  function targetFor(level) {
    var tier = tierFor(level);
    var offset = Math.min(level, tier.to) - tier.from;
    var target = tier.base + offset * tier.step + (TARGET_NUDGE[level] || 0);
    return Math.round(target / 50) * 50;
  }

  function applyBoardSize(spec) {
    var dims = Core.configure({ rows: spec.rows, cols: spec.cols, mix: spec.mix, mirror: !!spec.mirror });
    ROWS = dims.rows;
    COLS = dims.cols;
    state.spec = spec;
    state.target = spec.target;
    // Reset geo so layout uses the new column count on the next draw.
    geo.cell = 48;
    geo.gap = 5;
    geo.stride = 53;
  }

  function levelSpec(level) {
    var tier = tierFor(level);
    var goal = goalFor(level);
    return {
      level: level,
      rows: tier.rows,
      cols: tier.cols,
      // Stone boards are slower: obstacles block lines and limit swaps, so
      // give those levels a small move cushion.
      moves: tier.moves + (goal === "stones" ? 4 : 0),
      mix: tier.mix,
      goal: goal,
      target: targetFor(level),
      // A mirror board reads every line both ways, so a dealt wildcard
      // almost always spells something. Mirror deals carry one at most.
      wilds: isMirrorLevel(level) ? Math.min(1, tier.wilds) : tier.wilds,
      bonus: tier.bonus,
      stones: goal === "stones" ? stonesGoalFor(level) : 0,
      words: goal === "words" ? (WORDS_GOAL[tier.from] || 42) : 0,
      long: goal === "long" ? LONG_GOAL : 0,
      requireLong: goal === "long",
      ice: tier.ice || 0,
      locks: tier.locks || 0,
      bombs: tier.bombs || 0,
      mirror: isMirrorLevel(level)
    };
  }

  // Seeds for shared puzzles include the language, so players of the same
  // language share a board. English keeps its original seeds.
  function sharedSeed(key) {
    return dateSeed(LANG === "en" ? key : key + ":" + LANG);
  }

  // The weekly board is harder than the daily: expert letters, ice and a
  // locked tile, one score goal for the whole ISO week.
  function weeklySpec(key) {
    var week = key || weekKey();
    var seed = sharedSeed("weekly:" + week);
    var mirror = (seed >>> 4) % 3 === 0;
    return {
      level: 0,
      weekly: true,
      date: week,
      rows: 6,
      cols: 6,
      moves: 20,
      mix: "expert",
      goal: "score",
      target: 4600 + (seed % 5) * 150,
      wilds: mirror ? 1 : 3,
      bonus: 4,
      stones: 0,
      words: 0,
      long: 0,
      requireLong: false,
      ice: 2,
      locks: 1,
      bombs: 1,
      mirror: mirror
    };
  }

  function openSpec(mode) {
    return {
      level: 0,
      date: mode === "zen" ? "zen" : "timed",
      rows: 6,
      cols: 6,
      moves: 0,
      unlimited: true,
      mix: "normal",
      goal: mode,
      target: 0,
      wilds: 1,
      bonus: 2,
      stones: 0,
      words: 0,
      long: 0,
      requireLong: false,
      ice: 0,
      locks: 0,
      bombs: mode === "timed" ? 1 : 0,
      mirror: false
    };
  }

  // The daily board is derived only from the local date, so it works offline
  // and is the same for every player on that day without a server.
  function dailySpec(key) {
    var date = key || localDateKey();
    var seed = sharedSeed(date);
    var goals = ["score", "words", "stones", "long"];
    var mixes = ["normal", "hard", "hard", "expert"];
    var goal = goals[seed % goals.length];
    return {
      level: 0,
      daily: true,
      date: date,
      rows: 6,
      cols: 6,
      moves: goal === "stones" ? 22 : 20,
      mix: mixes[(seed >>> 3) % mixes.length],
      goal: goal,
      target: 3600 + ((seed >>> 6) % 5) * 150,
      wilds: 2,
      bonus: 3,
      stones: goal === "stones" ? 5 : 0,
      words: goal === "words" ? 38 + ((seed >>> 9) % 7) : 0,
      long: goal === "long" ? LONG_GOAL : 0,
      requireLong: goal === "long"
    };
  }

  function goalLabel(spec) {
    if (spec.goal === "words") return t("WORDS");
    if (spec.goal === "stones") return t("STONES");
    if (spec.goal === "long") return t("LONGEST");
    return t("SCORE");
  }

  function goalUnit(spec) {
    if (spec.goal === "words") return t("WORDS");
    if (spec.goal === "stones") return t("STONES");
    if (spec.goal === "long") return t("LETTERS");
    return "";
  }

  function summaryForSpec(spec) {
    if (spec.goal === "words") return t("{n} words", { n: spec.words });
    if (spec.goal === "stones") return t("clear {n} stones", { n: spec.stones });
    if (spec.goal === "long") return t("a {n}-letter word", { n: LONG_GOAL });
    if (spec.goal === "zen") return t("no goal, no limit");
    if (spec.goal === "timed") return t("score in {n} seconds", { n: TIMED_SECONDS });
    return t("{n} points", { n: format(spec.target) });
  }

  function goalSummary(level) {
    return summaryForSpec(levelSpec(level));
  }

  function pausedGoalText(spec) {
    if (spec.goal === "words") return t("{n} words", { n: spec.words });
    if (spec.goal === "stones") return t("clear {n} stones", { n: spec.stones });
    if (spec.goal === "long") return t("spell a {n}-letter word", { n: LONG_GOAL });
    if (spec.goal === "zen") return t("no goal, no limit");
    if (spec.goal === "timed") return t("{time} left", { time: clockText(state.timeLeft) });
    return t("target {n}", { n: format(spec.target) });
  }

  /* ---------- layout ---------- */

  function layout() {
    if (!els.stage) return;
    var stageWidth = els.stage.clientWidth;
    var stageHeight = els.stage.clientHeight;
    var introHeight = els.levelIntro.offsetHeight || 28;
    var tickerHeight = els.ticker.offsetHeight || 40;
    var captionHeight = 24;
    var available = Math.max(180, stageHeight - introHeight - tickerHeight - captionHeight - 28);
    var size = Math.min(stageWidth, available, 440);
    els.boardShell.style.width = Math.floor(size) + "px";

    var gridWidth = els.grid.clientWidth;
    if (!gridWidth) return;

    var gap = Math.max(3, Math.round(gridWidth * 0.014));
    var cell = (gridWidth - gap * (COLS - 1)) / COLS;
    geo.cell = cell;
    geo.gap = gap;
    geo.stride = cell + gap;

    els.grid.style.height = gridWidth + "px";
    els.grid.style.setProperty("--cell", cell + "px");
    els.grid.style.setProperty("--gap", gap + "px");

    if (state.board) positionAllTiles(false);
  }

  function placeTile(element, row, column, animate) {
    var transform = "translate(" + (column * geo.stride) + "px," + (row * geo.stride) + "px)";
    if (animate) {
      element.style.transform = transform;
      return;
    }
    element.classList.add("no-transition");
    element.style.transform = transform;
    void element.offsetWidth;
    element.classList.remove("no-transition");
  }

  function positionAllTiles(animate, excludeIds) {
    if (!state.board) return;
    var rows = Math.min(ROWS, state.board.length);
    for (var row = 0; row < rows; row++) {
      var line = state.board[row] || [];
      var cols = Math.min(COLS, line.length);
      for (var column = 0; column < cols; column++) {
        var cell = line[column];
        if (!cell) continue;
        if (excludeIds && excludeIds[cell.id]) continue;
        var tile = tiles.get(cell.id);
        if (tile) placeTile(tile.element, row, column, animate);
      }
    }
  }

  /* ---------- board rendering ---------- */

  var VOWELS = "AEIOU";
  var RARE = "JQXZ";
  var UNCOMMON = "BCFHKMPVWY";

  // Shades spread the same category across four related gradients so a board
  // full of common letters still looks lively. The base tone class stays on
  // every tile, so the colour key (and its tests) remain valid.
  var SHADE_SEQUENCE = "01232301312301230123123102";

  function tileTone(letter) {
    if (VOWELS.indexOf(letter) !== -1) return "tv";
    if (RARE.indexOf(letter) !== -1) return "tr";
    if (UNCOMMON.indexOf(letter) !== -1) return "tu";
    return "tc";
  }

  function tileShade(letter, id) {
    var code = letter.charCodeAt(0) - 65;
    var base = code >= 0 && code < SHADE_SEQUENCE.length
      ? SHADE_SEQUENCE.charCodeAt(code) - 48
      : 0;
    var index = (base + (id || 0)) & 3;
    return index === 0 ? "" : tileTone(letter) + ["", "a", "b", "c"][index];
  }

  function createTileElement(cell) {
    var element = document.createElement("div");
    element.className = "tile";
    element.dataset.id = String(cell.id);

    var face = document.createElement("div");
    var letter = document.createElement("span");
    letter.className = "tile-letter";

    if (cell.stone) {
      element.classList.add("stone");
      element.setAttribute("aria-label", t("Stone block, clear a word next to it"));
      face.className = "tile-face stone";
      letter.textContent = "◆";
      face.appendChild(letter);
    } else if (cell.wild) {
      element.classList.add("wild");
      element.setAttribute("role", "button");
      element.setAttribute("aria-label", t("Wildcard, matches any letter"));
      face.className = "tile-face wild";
      letter.textContent = "★";
      face.appendChild(letter);
    } else {
      element.setAttribute("role", "button");
      element.setAttribute("aria-label", t("Letter {letter}", { letter: cell.letter }));
      var tone = tileTone(cell.letter);
      var shade = tileShade(cell.letter, cell.id);
      face.className = "tile-face " + tone + (shade ? " " + shade : "");
      letter.textContent = cell.letter;
      face.appendChild(letter);
      if (cell.bonus) {
        face.classList.add("bonus");
        var badge = document.createElement("span");
        badge.className = "tile-bonus";
        badge.textContent = "×2";
        face.appendChild(badge);
      }
    }

    decorateBlocker(element, face, cell);
    element.appendChild(face);
    return { element: element, face: face };
  }

  // Ice, lock and bomb sit on top of a letter tile as an overlay and badge.
  function decorateBlocker(element, face, cell) {
    if (cell.stone) return;
    var extra = "";
    if (cell.ice) {
      element.classList.add("ice");
      face.classList.add("iced");
      extra = t("frozen, spell a word through it to melt the ice");
    } else if (cell.lock) {
      element.classList.add("locked");
      face.classList.add("lock");
      extra = t("locked, it cannot be swapped but still spells words");
    } else if (cell.bomb) {
      element.classList.add("bomb");
      face.classList.add("bomb");
      extra = t("bomb, clears its whole row when used in a word");
    }
    if (!extra) return;
    var mark = document.createElement("span");
    mark.className = "tile-mark";
    mark.setAttribute("aria-hidden", "true");
    face.appendChild(mark);
    element.setAttribute("aria-label", (element.getAttribute("aria-label") || "") + ", " + extra);
  }

  // Swap the overlay off a tile whose ice just melted.
  function refreshTile(cell) {
    var old = tiles.get(cell.id);
    if (!old) return;
    var fresh = createTileElement(cell);
    fresh.element.style.transform = old.element.style.transform;
    fresh.element.classList.add("no-transition");
    old.element.replaceWith(fresh.element);
    tiles.set(cell.id, fresh);
    void fresh.element.offsetWidth;
    fresh.element.classList.remove("no-transition");
  }

  function buildTiles(animate) {
    els.grid.innerHTML = "";
    tiles.clear();

    for (var row = 0; row < ROWS; row++) {
      for (var column = 0; column < COLS; column++) {
        var cell = state.board[row][column];
        // Puzzle boards keep empty cells where letters were cleared.
        if (!cell) continue;
        var tile = createTileElement(cell);
        tiles.set(cell.id, tile);
        els.grid.appendChild(tile.element);
        if (animate) {
          placeTile(tile.element, row - ROWS - 1, column, false);
          tile.element.style.transitionDelay = ((row * COLS + column) * 5) + "ms";
        } else {
          placeTile(tile.element, row, column, false);
        }
      }
    }

    if (animate) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          for (var r = 0; r < ROWS; r++) {
            for (var c = 0; c < COLS; c++) {
              var current = state.board[r][c];
              var tile = current && tiles.get(current.id);
              if (tile) placeTile(tile.element, r, c, true);
            }
          }
        });
      });
      setTimeout(function () {
        tiles.forEach(function (tile) { tile.element.style.transitionDelay = ""; });
      }, 900);
    }
  }

  function remainingFlag(flag, initial) {
    if (!initial) return 0;
    if (!state.board || state.freshLevel) return initial;
    var count = 0;
    state.board.forEach(function (row) {
      row.forEach(function (cell) { if (cell && cell[flag]) count++; });
    });
    return count;
  }

  function newBoard(animate) {
    state.busy = true;
    state.selected = null;
    clearHint();
    applyBoardSize(state.spec);
    layout();

    var wantStones = state.spec.goal === "stones"
      ? Math.max(0, state.spec.stones - state.stonesBroken)
      : 0;
    // A shuffle deals a fresh board, but it keeps only the ice, locks and
    // bombs still standing, just like stones, so it is never a free thaw.
    var options = {
      minMoves: 2,
      attempts: 400,
      wilds: state.spec.wilds,
      bonus: state.spec.bonus,
      stones: wantStones,
      requireLong: state.spec.requireLong,
      ice: remainingFlag("ice", state.spec.ice),
      locks: remainingFlag("lock", state.spec.locks),
      bombs: remainingFlag("bomb", state.spec.bombs)
    };

    if (state.spec.puzzle) {
      state.board = decodePuzzle(state.spec);
    } else {
      for (var attempt = 0; attempt < 3; attempt++) {
        state.board = Core.makeBoard(DICT, state.rng, options);
        if (!wantStones || Core.countStones(state.board) >= wantStones) break;
      }
    }
    state.freshLevel = false;

    buildTiles(animate);
    updateHUD();
    // The drop timer owns `busy` until the board has landed. If the player
    // skips the intro card early, input stays locked until this fires, so a
    // move can never begin while tiles are still animating in.
    state.dropping = true;
    setTimeout(function () {
      state.dropping = false;
      if (state.screen === "playing") state.busy = false;
      updateHUD();
      if (state.tutor === 1) pointTutor();
    }, animate ? T.drop : 260);
  }

  /* ---------- input ---------- */

  function findPosition(id) {
    if (!state.board) return null;
    for (var row = 0; row < ROWS; row++) {
      for (var column = 0; column < COLS; column++) {
        var cell = state.board[row][column];
        if (cell && cell.id === id) return { r: row, c: column, cell: cell };
      }
    }
    return null;
  }

  function inBounds(position) {
    return position.r >= 0 && position.r < ROWS && position.c >= 0 && position.c < COLS;
  }

  function eventPosition(event) {
    var tileElement = event.target.closest ? event.target.closest(".tile") : null;
    if (!tileElement) return null;
    var id = Number(tileElement.dataset.id);
    return findPosition(id);
  }

  function clearPressed() {
    tiles.forEach(function (tile) { tile.element.classList.remove("pressed"); });
  }

  function onPointerDown(event) {
    if (state.screen !== "playing" || state.busy) return;
    var position = eventPosition(event);
    if (!position) return;
    if (position.cell.stone && !state.armed) return;
    event.preventDefault();

    var tile = tiles.get(position.cell.id);
    if (tile) tile.element.classList.add("pressed");

    state.drag = {
      id: position.cell.id,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      swapped: false
    };

    try { els.grid.setPointerCapture(event.pointerId); } catch (error) { /* older webviews */ }
  }

  function onPointerMove(event) {
    var drag = state.drag;
    if (!drag || state.busy || state.screen !== "playing") return;
    if (state.armed) return;

    var dx = event.clientX - drag.startX;
    var dy = event.clientY - drag.startY;
    var threshold = Math.max(12, geo.cell * 0.28);

    if (!drag.moved && Math.max(Math.abs(dx), Math.abs(dy)) >= threshold) {
      drag.moved = true;
      var from = findPosition(drag.id);
      if (!from) return;

      var direction = Math.abs(dx) > Math.abs(dy)
        ? (dx > 0 ? "right" : "left")
        : (dy > 0 ? "down" : "up");

      var target = {
        r: from.r + (direction === "down" ? 1 : direction === "up" ? -1 : 0),
        c: from.c + (direction === "right" ? 1 : direction === "left" ? -1 : 0)
      };

      if (inBounds(target)) {
        drag.swapped = true;
        clearPressed();
        attemptSwap({ r: from.r, c: from.c }, target);
      }
    }
  }

  function onPointerUp(event) {
    var drag = state.drag;
    state.drag = null;
    clearPressed();
    if (!drag || state.busy || state.screen !== "playing") return;
    if (drag.swapped || drag.moved) return;

    var position = findPosition(drag.id);
    if (position) handleTap(position);
  }

  function selectTile(position) {
    deselectTile();
    state.selected = { r: position.r, c: position.c, id: position.cell.id };
    var tile = tiles.get(position.cell.id);
    if (tile) tile.element.classList.add("selected");
  }

  function deselectTile() {
    if (!state.selected) return;
    var tile = tiles.get(state.selected.id);
    if (tile) tile.element.classList.remove("selected");
    state.selected = null;
  }

  function handleTap(position) {
    if (state.armed) {
      handlePowerTap(position);
      return;
    }
    if (position.cell.stone) return;
    if (!state.selected) {
      selectTile(position);
      sound.tap();
      return;
    }

    if (state.selected.id === position.cell.id) {
      deselectTile();
      return;
    }

    if (Core.isFixed(position.cell) || Core.isFixed(state.selected && state.board[state.selected.r][state.selected.c])) {
      if (Core.isAdjacent(state.selected, position)) {
        explainFixed(Core.isFixed(position.cell) ? position.cell : state.board[state.selected.r][state.selected.c]);
        deselectTile();
        return;
      }
    }

    if (Core.isAdjacent(state.selected, position)) {
      var from = { r: state.selected.r, c: state.selected.c };
      deselectTile();
      attemptSwap(from, position);
      return;
    }

    selectTile(position);
    sound.tap();
  }

  /* ---------- swap / resolve ---------- */

  function clearHint() {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    tiles.forEach(function (tile) { tile.element.classList.remove("hint"); });
  }

  function attemptSwap(a, b) {
    if (state.busy || state.screen !== "playing") return;
    if (!Core.isAdjacent(a, b)) return;

    var cellA = state.board[a.r][a.c];
    var cellB = state.board[b.r][b.c];
    if (!cellA || !cellB || cellA.stone || cellB.stone) return;
    if (Core.isFixed(cellA) || Core.isFixed(cellB)) {
      explainFixed(Core.isFixed(cellA) ? cellA : cellB);
      deselectTile();
      return;
    }

    state.busy = true;
    deselectTile();
    clearHint();

    var tileA = tiles.get(cellA.id);
    var tileB = tiles.get(cellB.id);
    // A puzzle remembers the board before every swap that counts, for undo.
    var snapshot = isPuzzle() ? puzzleSnapshot() : null;

    Core.swapCells(state.board, a, b);
    if (tileA) placeTile(tileA.element, b.r, b.c, true);
    if (tileB) placeTile(tileB.element, a.r, a.c, true);
    sound.swap();

    setTimeout(function () {
      var words = Core.findWords(state.board, DICT);

      if (!words.length) {
        // Before undoing the swap, look for the word the player was
        // reaching for: a stretch through the swapped tiles that is one
        // letter away from a real word.
        explainMiss(a, b);
        Core.swapCells(state.board, a, b);
        if (tileA) placeTile(tileA.element, a.r, a.c, true);
        if (tileB) placeTile(tileB.element, b.r, b.c, true);
        sound.invalid();
        haptic(24);
        els.board.classList.remove("shake");
        void els.board.offsetWidth;
        els.board.classList.add("shake");
        setTimeout(function () {
          state.busy = false;
          updateHUD();
        }, T.bad);
        return;
      }

      if (snapshot) {
        state.puzzleHistory.push(snapshot);
        state.puzzleLine.push(puzzleMoveCode(a, b));
      }
      spendMove();
      updateHUD(true);
      resolveWords(words, 1);
    }, T.swap);
  }

  // Zen and Time Attack never run out of moves.
  function spendMove() {
    if (!state.spec.unlimited) state.moves--;
  }

  var fixedToastShown = {};
  function explainFixed(cell) {
    var kind = cell.ice ? "ice" : cell.lock ? "lock" : "stone";
    var text = kind === "ice"
      ? t("Frozen tiles can't move. Spell a word through one to melt it.")
      : kind === "lock"
        ? t("Locked tiles can't move, but they still spell words.")
        : t("Stones can't move. Clear a word beside them.");
    showToast(text, fixedToastShown[kind] ? 1300 : 2200);
    fixedToastShown[kind] = true;
    sound.invalid();
    haptic(16);
  }

  function explainMiss(a, b) {
    var rows = a.r === b.r ? [a.r] : [a.r, b.r];
    var cols = a.c === b.c ? [a.c] : [a.c, b.c];
    var near = Core.nearMiss ? Core.nearMiss(state.board, DICT, rows, cols, [a, b]) : null;
    var touches = near && near.cells.some(function (p) {
      return (p.r === a.r && p.c === a.c) || (p.r === b.r && p.c === b.c);
    });
    if (!near || !touches) {
      showToast(t("No word there. Try another swap."), 1100);
      return;
    }
    var pattern = near.cells.map(function (p, index) {
      if (index === near.missing) return "_";
      var cell = state.board[p.r][p.c];
      return cell.wild ? "★" : cell.letter;
    }).join("");
    showToast(t("So close: {pattern} could be {word}", { pattern: pattern, word: near.word }), 1700);
  }

  function uniqueCells(words) {
    var seen = new Set();
    var cells = [];
    words.forEach(function (word) {
      word.cells.forEach(function (position) {
        var key = position.r + ":" + position.c;
        if (seen.has(key)) return;
        seen.add(key);
        cells.push({ r: position.r, c: position.c });
      });
    });
    return cells;
  }

  function centroid(cells) {
    var row = 0;
    var column = 0;
    cells.forEach(function (position) {
      row += position.r;
      column += position.c;
    });
    return { r: row / cells.length, c: column / cells.length };
  }

  function showFloat(points, chain, center) {
    var element = document.createElement("div");
    element.className = "float-score";
    element.style.left = (center.c * geo.stride + geo.cell / 2) + "px";
    element.style.top = (center.r * geo.stride + geo.cell / 2) + "px";
    element.textContent = "+" + points;
    if (chain > 1) {
      var multiplier = document.createElement("small");
      multiplier.textContent = "×" + chain;
      element.appendChild(multiplier);
    }
    els.fx.appendChild(element);
    setTimeout(function () { element.remove(); }, 1000);
  }

  function addWordChip(word, points, chain) {
    var hint = document.getElementById("tickerHint");
    if (hint) hint.remove();

    // Chips are buttons: tapping one shows what the word means.
    var chip = document.createElement("button");
    chip.type = "button";
    chip.className = "ticker-chip";
    chip.dataset.word = word;
    chip.setAttribute("aria-label", t("{word}, {points} points. Tap for its meaning.", { word: word, points: points }));

    var label = document.createElement("b");
    label.textContent = word;

    var score = document.createElement("span");
    score.textContent = "+" + points + (chain > 1 ? " ×" + chain : "");

    chip.appendChild(label);
    chip.appendChild(score);
    els.ticker.appendChild(chip);

    // Keep the last few words on screen so the player can always see what
    // they spelled; only the oldest chip is dropped when space runs out.
    while (els.ticker.children.length > 3) {
      els.ticker.firstElementChild.remove();
    }
  }

  function clearTicker() {
    els.ticker.innerHTML = "";
    var hint = document.createElement("span");
    hint.id = "tickerHint";
    hint.className = "ticker-empty";
    hint.textContent = t("Words you spell stay here · tap one for its meaning");
    els.ticker.appendChild(hint);
  }

  function showCombo(chain) {
    els.combo.textContent = t("CHAIN") + " ×" + chain;
    els.combo.classList.remove("show");
    void els.combo.offsetWidth;
    els.combo.classList.add("show");
  }

  function resolveWords(words, chain) {
    var gained = Core.scoreWords(words, chain, state.board);
    var wordCells = uniqueCells(words);
    // Bombs inside a word sweep their whole row; each extra tile scores.
    var sweep = bombSweep(wordCells);
    gained += sweep.extra.length * BOMB_TILE_POINTS * Math.max(1, chain);
    state.levelScore += gained;
    state.totalScore += gained;
    state.levelWords += words.length;
    if (state.mode === "zen" && state.levelScore > state.stats.zenBest) state.stats.zenBest = state.levelScore;
    if (state.mode === "timed" && state.levelScore > state.stats.timedBest) state.stats.timedBest = state.levelScore;

    if (chain > 1) addPowerPoints(METER_CASCADE);

    var longest = 0;
    words.forEach(function (word) {
      if (word.word.length > state.levelLongest) state.levelLongest = word.word.length;
      if (word.word.length > longest) longest = word.word.length;
      if (word.word.length > state.levelBestWord.length) state.levelBestWord = word.word;
      if (state.levelWordList.indexOf(word.word) === -1) state.levelWordList.push(word.word);
      if (word.word.length >= 6) addPowerPoints(METER_LONGEST_WORD);
      else if (word.word.length === 5) addPowerPoints(METER_LONG_WORD);
    });
    state.stats.totalPoints += gained;
    recordWordStats(words, chain);

    // Iced letters in a word lose their ice and stay on the board; every
    // other letter in the word (and in a bomb's row) clears.
    var cells = [];
    var melted = [];
    wordCells.concat(sweep.extra).forEach(function (position) {
      var cell = state.board[position.r][position.c];
      if (!cell) return;
      if (cell.ice && !sweep.rows[position.r]) melted.push(position);
      else cells.push(position);
    });
    var stones = Core.adjacentStones(state.board, wordCells.concat(sweep.extra));
    sweep.stones.forEach(function (stone) {
      if (!stones.some(function (s) { return s.r === stone.r && s.c === stone.c; })) stones.push(stone);
    });

    wordCells.forEach(function (position) {
      var cell = state.board[position.r][position.c];
      if (!cell) return;
      var tile = tiles.get(cell.id);
      if (tile) tile.element.classList.add("matched");
    });

    showFloat(gained, chain, centroid(wordCells));
    words.forEach(function (word) {
      addWordChip(word.word, Core.wordPoints(word, state.board) * chain, chain);
    });
    if (chain > 1) showCombo(chain);
    if (chain > 1) explainChainOnce(chain);
    if (sweep.bombs) {
      state.stats.bombsBlown += sweep.bombs;
      sweep.bombs = 0;
      els.board.classList.remove("shake");
      void els.board.offsetWidth;
      els.board.classList.add("shake");
      Object.keys(sweep.rows).forEach(function (row) {
        showBurst({ r: Number(row), c: (COLS - 1) / 2 }, "bomb", 14);
      });
      sound.smash();
    }
    if (state.tutor === 1) advanceTutor(words[0].word);
    sound.match(longest, chain);
    haptic(chain > 1 ? 20 : 12);
    updateHUD(true);

    setTimeout(function () {
      cells.forEach(function (position) {
        var cell = state.board[position.r][position.c];
        if (!cell) return;
        var tile = tiles.get(cell.id);
        if (tile) tile.element.classList.add("clearing");
      });

      if (melted.length) {
        melted.forEach(function (position) {
          var cell = state.board[position.r][position.c];
          if (!cell) return;
          cell.ice = 0;
          refreshTile(cell);
          var tile = tiles.get(cell.id);
          if (tile) tile.element.classList.add("thawing");
          showBurst(position, "ice", 8);
        });
        state.stats.iceMelted += melted.length;
        sound.stone();
      }

      stones.forEach(function (stone) {
        var tile = tiles.get(stone.cell.id);
        if (tile) tile.element.classList.add("breaking");
      });
      if (stones.length) sound.stone();

      setTimeout(function () {
        cells.forEach(function (position) {
          var cell = state.board[position.r][position.c];
          if (!cell) return;
          var tile = tiles.get(cell.id);
          if (tile) {
            tile.element.remove();
            tiles.delete(cell.id);
          }
        });

        Core.clearCells(state.board, cells);

        var broken = 0;
        stones.forEach(function (stone) {
          if (state.board[stone.r][stone.c] && state.board[stone.r][stone.c].stone) {
            state.board[stone.r][stone.c] = null;
            var tile = tiles.get(stone.cell.id);
            if (tile) {
              tile.element.remove();
              tiles.delete(stone.cell.id);
            }
            state.stonesBroken++;
            broken++;
          }
        });

        if (broken) {
          showToast(broken + (broken === 1 ? " stone cracked" : " stones cracked"), 900);
          haptic(16);
          addPowerPoints(broken * METER_STONE);
          recordStones(broken);
          updateHUD();
        }

        collapseBoard(chain);
      }, T.clear);
    }, T.match);
  }

  function bombSweep(wordCells) {
    var inWord = {};
    var rows = {};
    var bombs = 0;
    wordCells.forEach(function (p) {
      inWord[p.r + ":" + p.c] = true;
      var cell = state.board[p.r][p.c];
      if (cell && cell.bomb && !rows[p.r]) {
        rows[p.r] = true;
        bombs++;
      }
    });
    var extra = [];
    var stones = [];
    Object.keys(rows).forEach(function (key) {
      var r = Number(key);
      for (var c = 0; c < COLS; c++) {
        var cell = state.board[r][c];
        if (!cell) continue;
        if (cell.stone) stones.push({ r: r, c: c, cell: cell });
        else if (!inWord[r + ":" + c]) extra.push({ r: r, c: c });
      }
    });
    return { extra: extra, rows: rows, stones: stones, bombs: bombs };
  }

  // The first cascade ever gets a one-line explanation.
  function explainChainOnce(chain) {
    if (readBool(STORE.seenChain, false)) return;
    writeValue(STORE.seenChain, "1");
    setTimeout(function () {
      showToast(t("Chain ×{n}! Words made by falling tiles score again, multiplied.", { n: chain }), 2600);
    }, 500);
  }

  /* ---------- guided first level ---------- */

  // Level 1 on a fresh install points at one real swap, then explains what
  // happened. Players who skip it, or have cleared a level, never see it.
  function tutorialWanted() {
    return isCampaign() && state.level === 1 && state.bestLevel === 0 && !readBool(STORE.tutorial, false);
  }

  function startTutor() {
    state.tutor = 1;
    els.tutorSkip.classList.remove("hidden");
    pointTutor();
  }

  // Highlight the swap with the shortest, friendliest word: a 3 or 4 letter
  // word is easiest to see.
  function pointTutor() {
    if (state.tutor !== 1 || !state.board) return;
    clearTutorMarks();
    var moves = Core.findMoves(state.board, DICT);
    if (!moves.length) return;
    moves.sort(function (x, y) {
      var lx = Math.min.apply(null, x.words.map(function (w) { return Math.abs(w.word.length - 3.5); }));
      var ly = Math.min.apply(null, y.words.map(function (w) { return Math.abs(w.word.length - 3.5); }));
      return lx - ly;
    });
    var move = moves[0];
    state.tutorMove = move;
    [move.a, move.b].forEach(function (p) {
      var cell = state.board[p.r][p.c];
      var tile = cell && tiles.get(cell.id);
      if (tile) tile.element.classList.add("tutor");
    });
    var word = move.words[0].word;
    els.caption.textContent = t("Swap the two glowing tiles to spell {word}", { word: word });
    els.caption.classList.add("prompt");
  }

  function clearTutorMarks() {
    tiles.forEach(function (tile) { tile.element.classList.remove("tutor"); });
  }

  function advanceTutor(word) {
    clearTutorMarks();
    state.tutor = 2;
    els.tutorSkip.classList.add("hidden");
    writeValue(STORE.tutorial, "1");
    els.caption.textContent = t("{word}! The word cleared and new letters fell in.", { word: word });
    els.caption.classList.add("prompt");
    if (tutorTimer) clearTimeout(tutorTimer);
    tutorTimer = setTimeout(function () {
      els.caption.textContent = t("Reach the target before your moves run out. Stuck? Tap the bulb for a hint.");
      els.hintBtn.classList.add("tutor-glow");
      tutorTimer = setTimeout(function () {
        els.hintBtn.classList.remove("tutor-glow");
        state.tutor = 0;
        tutorTimer = null;
        updateCaption();
      }, 4200);
    }, 2600);
  }

  function skipTutor() {
    clearTutorMarks();
    state.tutor = 0;
    state.tutorMove = null;
    writeValue(STORE.tutorial, "1");
    els.tutorSkip.classList.add("hidden");
    if (tutorTimer) clearTimeout(tutorTimer);
    tutorTimer = null;
    els.hintBtn.classList.remove("tutor-glow");
    updateCaption();
  }

  // Drop everything above cleared cells, animate the new tiles in, then let
  // cascades resolve. Shared by matches (chain N) and the hammer (chain 0).
  function collapseBoard(chain) {
    var spawned = Core.collapse(state.board, state.rng, chain >= CHAIN_SETTLE ? DICT : null,
      { noRefill: !!state.spec.noRefill });
    var spawnIds = {};

    spawned.forEach(function (spawn) {
      spawnIds[spawn.tile.id] = true;
      var tile = createTileElement(spawn.tile);
      tiles.set(spawn.tile.id, tile);
      els.grid.appendChild(tile.element);
      placeTile(tile.element, spawn.r - ROWS - 1, spawn.c, false);
    });

    positionAllTiles(true, spawnIds);

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        spawned.forEach(function (spawn) {
          var tile = tiles.get(spawn.tile.id);
          if (tile) placeTile(tile.element, spawn.r, spawn.c, true);
        });
      });
    });

    setTimeout(function () {
      var nextWords = Core.findWords(state.board, DICT);
      if (nextWords.length) {
        resolveWords(nextWords, chain + 1);
      } else {
        finishTurn();
      }
    }, T.fall);
  }

  function finishTurn() {
    state.busy = true;

    if (isPuzzle()) {
      if (goalReached()) puzzleSolved();
      // A puzzle never reshuffles: no swaps left, or no word left to spell,
      // means this line has failed and the player can undo or start over.
      else if (state.moves <= 0 || !Core.findMoves(state.board, DICT).length) puzzleStuck();
      else {
        state.busy = false;
        updateHUD();
      }
      return;
    }

    if (goalReached()) {
      levelComplete();
      return;
    }

    if (state.mode === "timed" && state.timeLeft <= 0) {
      timeUp();
      return;
    }

    if (!state.spec.unlimited && state.moves <= 0) {
      gameOver();
      return;
    }

    var moves = Core.findMoves(state.board, DICT);
    if (!moves.length) {
      reshuffle();
      return;
    }

    state.busy = false;
    updateHUD();
    if (state.tutor === 1) pointTutor();
  }

  /* ---------- level flow ---------- */

  function startGame() {
    state.mode = "campaign";
    state.dailyDate = "";
    state.level = unlockedLevel();
    state.totalScore = 0;
    state.levelStartTotal = 0;
    state.levelScore = 0;
    state.levelWords = 0;
    state.levelBestWord = "";
    state.stats.gamesPlayed += 1;
    writeStats();
    clearSave();
    startLevel();
  }

  function startDaily() {
    var key = localDateKey();
    var spec = dailySpec(key);
    state.mode = "daily";
    state.dailyDate = key;
    state.totalScore = 0;
    state.levelStartTotal = 0;
    state.levelScore = 0;
    state.levelWords = 0;
    state.levelBestWord = "";
    state.stats.gamesPlayed += 1;
    writeStats();
    clearSave();
    state.rng = Core.makeRng(sharedSeed(key) ^ 0x9e3779b9);
    startLevel(spec, "daily");
  }

  function resetRun() {
    state.totalScore = 0;
    state.levelStartTotal = 0;
    state.levelScore = 0;
    state.levelWords = 0;
    state.levelBestWord = "";
    state.stats.gamesPlayed += 1;
    writeStats();
    clearSave();
  }

  function startWeekly() {
    var key = weekKey();
    state.mode = "weekly";
    state.dailyDate = key;
    resetRun();
    state.rng = Core.makeRng(sharedSeed("weekly:" + key) ^ 0x85ebca6b);
    startLevel(weeklySpec(key), "weekly");
  }

  // A challenge is a Time Attack run on the board from a link.
  function startOpen(mode, challenge) {
    state.challenge = challenge || null;
    state.mode = mode;
    state.dailyDate = mode;
    resetRun();
    state.openSeed = challenge ? challenge.seed : (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    state.rng = Core.makeRng(state.openSeed);
    state.timeLeft = mode === "timed" ? TIMED_SECONDS * 1000 : 0;
    state.runStartBest = mode === "zen" ? state.stats.zenBest : state.stats.timedBest;
    startLevel(openSpec(mode), mode);
  }

  // Restart whatever kind of run is in progress.
  function restartMode() {
    if (state.mode === "puzzle") startPuzzle(state.spec.pack, state.spec.index);
    else if (state.mode === "daily") startDaily();
    else if (state.mode === "weekly") startWeekly();
    else if (state.mode === "zen" || state.mode === "timed") startOpen(state.mode, state.challenge);
    else return false;
    return true;
  }

  /* ---------- Time Attack clock ---------- */

  // The clock only runs while the board is in play: pausing, the preview
  // card and backgrounding the app all stop it.
  function updateClock() {
    var running = state.mode === "timed" && state.screen === "playing" && state.timeLeft > 0;
    if (running && !clockTimer) {
      var last = Date.now();
      clockTimer = setInterval(function () {
        var now = Date.now();
        state.timeLeft = Math.max(0, state.timeLeft - (now - last));
        last = now;
        updateHUD();
        if (state.timeLeft <= 10000 && state.timeLeft > 0 && Math.ceil(state.timeLeft / 1000) !== state.lastTick) {
          state.lastTick = Math.ceil(state.timeLeft / 1000);
          sound.tap();
        }
        if (state.timeLeft <= 0) {
          stopClock();
          // Let a cascade in flight finish; finishTurn ends the run then.
          if (!state.busy) {
            state.busy = true;
            timeUp();
          }
        }
      }, 200);
    } else if (!running) {
      stopClock();
    }
  }

  function stopClock() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
  }

  function startLevel(specOverride, mode) {
    if (mode) state.mode = mode;
    state.spec = specOverride || levelSpec(state.level);
    applyBoardSize(state.spec);
    state.moves = state.spec.moves;
    state.levelScore = 0;
    state.levelWords = 0;
    state.levelLongest = 0;
    state.levelBestWord = "";
    state.levelWordList = [];
    state.stonesBroken = 0;
    state.freshLevel = true;
    state.tutor = 0;
    state.shieldUsed = false;
    if (state.mode !== "timed") state.timeLeft = 0;
    state.hints = START_POWERS.hint;
    state.powers = {
      hint: START_POWERS.hint,
      shuffle: START_POWERS.shuffle,
      hammer: START_POWERS.hammer,
      wild: START_POWERS.wild,
      swap: START_POWERS.swap
    };
    state.armed = null;
    state.powerPick = null;
    state.meter = 0;
    state.levelStartTotal = state.totalScore;
    state.selected = null;
    state.drag = null;
    state.busy = true;
    clearTicker();
    updateHUD();
    renderLevelPreview();
    setScreen("intro");
    newBoard(true);
    armIntroTimer();
  }

  function serializeBoard() {
    if (!state.board) return [];
    return state.board.map(function (row) {
      return row.map(function (cell) {
        if (!cell) return null;
        return {
          i: cell.id,
          l: cell.letter,
          w: cell.wild ? 1 : 0,
          b: cell.bonus || 0,
          s: cell.stone ? 1 : 0,
          f: cell.ice ? 1 : 0,
          k: cell.lock ? 1 : 0,
          x: cell.bomb ? 1 : 0
        };
      });
    });
  }

  function restoreBoard(raw, spec) {
    if (!Array.isArray(raw) || raw.length !== spec.rows) return null;
    var board = [];
    for (var r = 0; r < spec.rows; r++) {
      if (!Array.isArray(raw[r]) || raw[r].length !== spec.cols) return null;
      var row = [];
      for (var c = 0; c < spec.cols; c++) {
        var saved = raw[r][c];
        if (!saved) {
          row.push(null);
          continue;
        }
        var cell = { id: RESTORE_ID_BASE + r * spec.cols + c, letter: "" };
        if (saved.s) {
          cell.stone = true;
        } else if (saved.w) {
          cell.wild = true;
          cell.letter = "?";
        } else {
          cell.letter = typeof saved.l === "string" && saved.l ? saved.l : "A";
          if (saved.b) cell.bonus = 2;
        }
        if (!cell.stone) {
          if (saved.f) cell.ice = 1;
          if (saved.k) cell.lock = true;
          if (saved.x) cell.bomb = true;
        }
        row.push(cell);
      }
      board.push(row);
    }
    return board;
  }

  function clearSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    // Opening a friend's link must not cost the player the run they left.
    if (state.challenge && state.mode === "timed") return;
    state.savedRun = null;
    removeValue(STORE.save);
    if (state.screen === "title") updateBestLabels();
  }

  function saveRun(force) {
    if (!state.board) return;
    // Time Attack is a single sitting; it is never saved. A puzzle takes a
    // minute and must not overwrite a saved campaign or daily run.
    if (state.mode === "timed" || state.mode === "puzzle") return;
    if (!force && (state.screen !== "playing" || state.busy || state.dropping)) return;
    var payload = {
      v: SAVE_VERSION,
      mode: state.mode,
      level: state.level,
      date: state.dailyDate,
      spec: state.spec,
      board: serializeBoard(),
      moves: state.moves,
      levelScore: state.levelScore,
      totalScore: state.totalScore,
      levelStartTotal: state.levelStartTotal,
      meter: state.meter,
      powers: {
        hint: state.powers.hint,
        shuffle: state.powers.shuffle,
        hammer: state.powers.hammer,
        wild: state.powers.wild,
        swap: state.powers.swap
      },
      stonesBroken: state.stonesBroken,
      levelWords: state.levelWords,
      levelLongest: state.levelLongest,
      levelBestWord: state.levelBestWord,
      levelWordList: state.levelWordList.slice()
    };
    state.savedRun = payload;
    writeJson(STORE.save, payload);
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      saveRun(false);
    }, 260);
  }

  // A level saved mid-play keeps the goal it was started with, even if an
  // update has since given that level a different goal.
  function campaignResumeSpec(save) {
    var level = parseInt(save.level, 10) || 1;
    var spec = levelSpec(level);
    var old = save.spec;
    var goals = ["score", "words", "stones", "long"];
    if (old && old.level === level && goals.indexOf(old.goal) >= 0) {
      ["goal", "target", "words", "stones", "long", "requireLong", "moves"].forEach(function (key) {
        if (old[key] !== undefined) spec[key] = old[key];
      });
    }
    return spec;
  }

  function resumeSavedRun() {
    var save = state.savedRun;
    if (!save) return false;
    if ((save.mode === "daily" && save.date !== localDateKey()) ||
        (save.mode === "weekly" && save.date !== weekKey())) {
      clearSave();
      updateBestLabels();
      return false;
    }

    var keepsSpec = save.mode === "daily" || save.mode === "weekly" || save.mode === "zen";
    var spec = keepsSpec ? save.spec : campaignResumeSpec(save);
    var level = parseInt(save.level, 10);
    var board = restoreBoard(save.board, spec);
    if (!board) {
      clearSave();
      updateBestLabels();
      return false;
    }

    state.mode = keepsSpec ? save.mode : "campaign";
    state.dailyDate = keepsSpec ? save.date : "";
    state.tutor = 0;
    state.level = Number.isFinite(level) && level > 0 ? level : 1;
    state.spec = spec;
    state.board = board;
    state.moves = Number.isFinite(parseInt(save.moves, 10)) ? Math.max(0, parseInt(save.moves, 10)) : spec.moves;
    state.levelScore = Math.max(0, parseInt(save.levelScore, 10) || 0);
    state.totalScore = Math.max(0, parseInt(save.totalScore, 10) || 0);
    state.levelStartTotal = Math.max(0, parseInt(save.levelStartTotal, 10) || 0);
    state.meter = Math.max(0, parseInt(save.meter, 10) || 0);
    state.powers = {
      hint: 0,
      shuffle: 0,
      hammer: 0,
      wild: 0,
      swap: 0
    };
    if (save.powers) {
      Object.keys(state.powers).forEach(function (id) {
        state.powers[id] = Math.max(0, parseInt(save.powers[id], 10) || 0);
      });
    }
    state.hints = state.powers.hint;
    state.stonesBroken = Math.max(0, parseInt(save.stonesBroken, 10) || 0);
    state.levelWords = Math.max(0, parseInt(save.levelWords, 10) || 0);
    state.levelLongest = Math.max(0, parseInt(save.levelLongest, 10) || 0);
    state.levelBestWord = typeof save.levelBestWord === "string" ? save.levelBestWord : "";
    state.levelWordList = Array.isArray(save.levelWordList) ? save.levelWordList.slice() : [];
    state.busy = true;
    state.dropping = false;
    state.selected = null;
    state.drag = null;
    state.armed = null;
    state.powerPick = null;

    applyBoardSize(spec);
    clearTicker();
    setScreen("playing");
    layout();
    buildTiles(false);
    state.busy = false;
    updateHUD();
    showLevelIntro();
    return true;
  }

  // A card between levels: what the goal is, how the board is shaped and
  // which specials are in play. It times out on its own, but a tap skips it.
  function previewFor(spec) {
    if (spec.puzzle) {
      return {
        headline: tn(spec.moves, "Break every stone in {n} swap", "Break every stone in {n} swaps"),
        label: t("STONE GOAL"),
        target: spec.stones,
        note: t("Letters never refill. Undo is free; a solve without hints earns 3 stars.")
      };
    }
    if (spec.goal === "words") {
      return {
        headline: t("Spell {n} words", { n: spec.words }),
        label: t("WORD GOAL"),
        target: spec.words,
        note: t("Short words count too. Chain reactions rack them up fastest.")
      };
    }
    if (spec.goal === "stones") {
      return {
        headline: t("Clear {n} stones", { n: spec.stones }),
        label: t("STONE GOAL"),
        target: spec.stones,
        note: t("Break a stone by clearing a word in the row or column beside it.")
      };
    }
    if (spec.goal === "long") {
      return {
        headline: t("Find a {n}-letter word", { n: spec.long }),
        label: t("LONGEST WORD"),
        target: spec.long,
        note: t("Any word of {n} letters or more clears the level.", { n: spec.long })
      };
    }
    if (spec.goal === "zen") {
      return {
        headline: t("Zen: no moves, no goal"),
        label: t("YOUR BEST"),
        target: state.stats.zenBest,
        note: t("Play as long as you like. Quit any time; your board is saved.")
      };
    }
    if (spec.goal === "timed" && state.challenge) {
      return {
        headline: state.challenge.by
          ? t("{name} scored {n}. Can you beat it?", { name: state.challenge.by, n: format(state.challenge.score) })
          : t("Can you beat {n} points?", { n: format(state.challenge.score) }),
        label: t("SCORE TO BEAT"),
        target: state.challenge.score,
        note: t("You get the same board and {n} seconds. Swap two neighboring letters to spell a word.", { n: TIMED_SECONDS })
      };
    }
    if (spec.goal === "timed") {
      return {
        headline: t("Score as much as you can in {n} seconds", { n: TIMED_SECONDS }),
        label: t("YOUR BEST"),
        target: state.stats.timedBest,
        note: t("Unlimited moves. The clock only runs while you play.")
      };
    }
    return {
      headline: t("Reach {n} points", { n: format(spec.target) }),
      label: t("SCORE TARGET"),
      target: spec.target,
      note: t("Every word scores. Chains multiply the points.")
    };
  }

  var MIX_LABEL = {
    easy: "Easy letters",
    normal: "Normal letters",
    hard: "Hard letters",
    expert: "Expert letters"
  };

  function renderLevelPreview() {
    var spec = state.spec;
    var preview = previewFor(spec);
    var open = isOpenEnded();

    if (state.mode === "daily") els.previewEyebrow.textContent = t("Daily") + " · " + dateLabel(state.dailyDate);
    else if (state.mode === "weekly") els.previewEyebrow.textContent = t("Weekly challenge") + " · " + state.dailyDate;
    else els.previewEyebrow.textContent = modeName();
    els.previewLevel.textContent = isCampaign() ? state.level : levelLabel();
    els.previewBoard.textContent = t("{rows} × {cols} board", { rows: spec.rows, cols: spec.cols });
    els.previewMix.textContent = t(MIX_LABEL[spec.mix] || "Normal letters");
    els.previewHeadline.textContent = preview.headline;
    els.previewGoalLabel.textContent = preview.label;
    els.previewGoalValue.textContent = open ? format(preview.target) : "0";
    els.previewGoalTarget.textContent = open ? "" : format(preview.target);
    els.previewGoalTarget.parentNode.classList.toggle("solo", open);
    els.previewGoalNote.textContent = preview.note;
    els.previewMoves.textContent = open ? (state.mode === "timed" ? clockText(TIMED_SECONDS * 1000) : "∞") : spec.moves;
    if (els.previewMovesLabel) els.previewMovesLabel.textContent = state.mode === "timed" ? t("time") : t("moves");

    els.previewSpecials.innerHTML = "";
    function addSpecial(swatch, count, singular, plural, note) {
      var chip = document.createElement("span");
      chip.className = "intro-special";
      var icon = document.createElement("i");
      icon.className = "legend-swatch " + swatch;
      var label = document.createElement("span");
      label.innerHTML = (count ? "<b>" + count + "</b> " : "") +
        escapeHtml(t(count === 1 ? singular : plural));
      chip.appendChild(icon);
      chip.appendChild(label);
      if (note) chip.title = t(note);
      els.previewSpecials.appendChild(chip);
    }

    if (spec.wilds) addSpecial("wild", spec.wilds, "wildcard", "wildcards");
    if (spec.bonus) addSpecial("bonus", spec.bonus, "bonus tile", "bonus tiles");
    if (spec.stones && spec.goal !== "stones") addSpecial("stone", spec.stones, "stone", "stones");
    if (spec.ice) addSpecial("ice", spec.ice, "ice tile", "ice tiles");
    if (spec.locks) addSpecial("lock", spec.locks, "locked tile", "locked tiles");
    if (spec.bombs) addSpecial("bomb", spec.bombs, "bomb", "bombs");
    if (spec.mirror) addSpecial("mirror", 0, "Mirror board", "Mirror board");
    if (!els.previewSpecials.children.length) {
      var none = document.createElement("span");
      none.className = "intro-special";
      none.textContent = t("No special tiles on this board");
      els.previewSpecials.appendChild(none);
    }
    els.introAppBtn.classList.toggle("hidden", !(LINK.web && LINK.inApp && state.challenge));
    if (state.challenge) {
      // Often someone's first look at the game: let them read, then tap.
      state.introHold = true;
    } else {
      renderNewTileNote(spec);
      renderNewGoalNote(spec);
    }

    var powerParts = [];
    Object.keys(START_POWERS).forEach(function (id) {
      var amount = START_POWERS[id];
      powerParts.push(tn(amount, "{n} " + POWER_NAMES[id], "{n} " + POWER_NAMES[id] + "s"));
    });
    els.previewPowers.textContent = spec.puzzle
      ? t("Undo · Restart · Hint")
      : powerParts.join(" · ");
    els.previewStartBtn.textContent = spec.puzzle ? t("Start puzzle") : t("Start level");
    if (spec.puzzle) {
      els.previewEyebrow.textContent = t("Puzzle") + " · " + t(puzzlePackName(spec.pack));
      renderPuzzleNote();
    }

    // Replaying a cleared level shows the record to beat.
    var best = isCampaign() ? Number(state.levelBest[state.level]) || 0 : 0;
    var stars = isCampaign() ? state.stars[state.level] || 0 : 0;
    els.previewBest.classList.toggle("hidden", !best);
    if (best) {
      els.previewBest.innerHTML = escapeHtml(t("Your best")) + " <b>" + format(best) + "</b> " +
        "<span class=\"star-glyph\">" + "★★★".slice(0, stars) + "</span>" +
        "<span class=\"dim-stars\">" + "★★★".slice(stars) + "</span>" +
        " · " + escapeHtml(t("beat it for a new record"));
    }
  }

  // The first board with a new kind of tile explains it on the card itself.
  var TILE_NOTES = {
    ice: "New: ice. Frozen letters can't be swapped. Spell a word through one to melt it.",
    locks: "New: locked tiles. They can't be swapped, but they still spell words and clear.",
    bombs: "New: bombs. Use one in a word and its whole row clears for bonus points.",
    mirror: "New: mirror board. Words also count right-to-left and bottom-to-top."
  };
  function renderNewTileNote(spec) {
    var seen = readJson(STORE.seenTiles, {}) || {};
    var fresh = null;
    ["ice", "locks", "bombs", "mirror"].forEach(function (key) {
      if (!fresh && spec[key] && !seen[key]) fresh = key;
    });
    if (!fresh) return;
    seen[fresh] = true;
    writeJson(STORE.seenTiles, seen);
    els.previewGoalNote.textContent = t(TILE_NOTES[fresh]);
    // A new rule deserves time to read: the card waits for a tap.
    state.introHold = true;
  }

  // The first time each kind of goal comes up, the card says what it asks
  // for and waits for a tap, so players learn the map holds more than one
  // kind of level.
  var GOAL_NOTES = {
    words: "New goal: spell a set number of words. Short words count too, so keep swapping.",
    long: "New goal: find one long word. Look for a swap that spells 5 letters or more.",
    stones: "New goal: stones. Spell words right next to them to crack them all."
  };
  function renderNewGoalNote(spec) {
    if (state.introHold || !isCampaign() || !GOAL_NOTES[spec.goal]) return;
    var seen = readJson(STORE.seenGoals, {}) || {};
    if (seen[spec.goal]) return;
    seen[spec.goal] = true;
    writeJson(STORE.seenGoals, seen);
    els.previewGoalNote.textContent = t(GOAL_NOTES[spec.goal]);
    state.introHold = true;
  }

  function armIntroTimer() {
    var delay = prefersReducedMotion() ? 800 : INTRO_AUTO_MS;
    if (introTimer) clearTimeout(introTimer);
    introTimer = null;
    // Cards that teach something (a new tile, or the very first level)
    // wait for a tap instead of timing out.
    var hold = state.introHold || tutorialWanted();
    state.introHold = false;
    if (hold) return;
    introTimer = setTimeout(dismissIntro, delay);
  }

  function dismissIntro() {
    if (state.screen !== "intro") return;
    if (introTimer) {
      clearTimeout(introTimer);
      introTimer = null;
    }
    // If the intro is skipped before the board has finished dropping, keep
    // input locked; the drop timer will release it once the tiles land.
    if (!state.dropping) state.busy = false;
    setScreen("playing");
    showLevelIntro();
    updateHUD();
    if (tutorialWanted()) startTutor();
  }

  function starsFor() {
    var ratio = state.spec.goal === "score" ? state.levelScore / state.target : 0;
    if (state.moves >= 9 || ratio >= 1.35) return 3;
    if (state.moves >= 5 || ratio >= 1.15) return 2;
    return 1;
  }

  function goalCompleteText() {
    if (state.spec.goal === "words") return t("{n} words found", { n: state.spec.words });
    if (state.spec.goal === "stones") return t("{n} stones cleared", { n: state.spec.stones });
    if (state.spec.goal === "long") return t("{n}-letter word found", { n: LONG_GOAL });
    return t("Target reached");
  }

  function levelComplete() {
    var bonus = state.moves * BONUS_PER_MOVE;
    var stars = starsFor();
    var campaign = isCampaign();
    var firstClear = campaign && state.stars[state.level] == null;

    state.totalScore += bonus;
    state.stats.totalPoints += bonus;
    stopClock();
    els.lcPbNote.classList.add("hidden");

    if (campaign) {
      state.best = Math.max(state.best, state.totalScore);
      state.bestLevel = Math.max(state.bestLevel, state.level);

      if (stars > (state.stars[state.level] || 0)) {
        state.stars[state.level] = stars;
        writeStars(state.stars);
      }

      // Personal best per level: the level score plus the move bonus.
      var levelTotal = state.levelScore + bonus;
      var previous = Number(state.levelBest[state.level]) || 0;
      if (levelTotal > previous) {
        state.levelBest[state.level] = levelTotal;
        writeJson(STORE.levelBest, state.levelBest);
        if (previous) {
          els.lcPbNote.textContent = t("New personal best! +{n} over your old record", { n: format(levelTotal - previous) });
          els.lcPbNote.classList.remove("hidden");
        }
      } else if (previous) {
        els.lcPbNote.textContent = t("Your record here is {n}. {gap} more to beat it.", {
          n: format(previous), gap: format(previous - levelTotal + 1)
        });
        els.lcPbNote.classList.remove("hidden");
      }

      writeValue(STORE.best, state.best);
      writeValue(STORE.bestLevel, state.bestLevel);
      recordLevelClear(stars, firstClear);
      els.lcGoal.textContent = goalCompleteText();
      els.nextGoal.classList.remove("hidden");
      els.lcDailyNote.classList.add("hidden");
      els.lcNextLevel.textContent = state.level + 1;
      els.lcNextTarget.textContent = goalSummary(state.level + 1);
      els.nextBtn.textContent = LINK.web && state.level >= LINK.webLevels
        ? t("More levels in the free app") : t("Next level");
      els.lcQuitBtn.classList.remove("hidden");
      els.lcMapBtn.classList.remove("hidden");
    } else if (state.mode === "daily") {
      writeStats();
      recordDailyClear();
      els.lcGoal.textContent = t("Daily goal complete");
      els.nextGoal.classList.add("hidden");
      els.lcDailyNote.classList.remove("hidden");
      els.lcDailyNote.innerHTML = escapeHtml(t("Daily streak")) + " · <strong>" +
        escapeHtml(tn(state.stats.dailyStreak, "{n} day", "{n} days")) +
        "</strong> · " + escapeHtml(t("today")) + " " + format(state.totalScore) +
        (state.shieldUsed ? "<br>" + escapeHtml(t("Your streak shield covered a missed day.")) : "");
      els.nextBtn.textContent = t("Back to title");
      els.lcQuitBtn.classList.add("hidden");
      els.lcMapBtn.classList.add("hidden");
    } else {
      recordWeeklyClear();
      els.lcGoal.textContent = t("Weekly goal complete");
      els.nextGoal.classList.add("hidden");
      els.lcDailyNote.classList.remove("hidden");
      els.lcDailyNote.innerHTML = escapeHtml(t("This week's best")) + " · <strong>" +
        format(state.stats.weeklyBest) + "</strong>";
      els.nextBtn.textContent = t("Back to title");
      els.lcQuitBtn.classList.add("hidden");
      els.lcMapBtn.classList.add("hidden");
    }
    els.lcShareBtn.classList.toggle("hidden", !isDated());

    clearSave();
    updateBestLabels();

    els.lcEyebrow.textContent = campaign
      ? t("Level {n} complete", { n: state.level })
      : state.mode === "daily" ? t("Daily challenge complete") : t("Weekly challenge complete");
    els.lcScore.textContent = format(state.levelScore);
    els.lcBonus.textContent = "+" + format(bonus);
    els.lcWords.textContent = state.levelWords;
    els.lcTotal.textContent = format(state.totalScore);
    els.lcBestWord.textContent = state.levelBestWord || "—";
    els.lcStarNote.textContent = state.moves > 0
      ? tn(state.moves, "Finished with {n} move to spare", "Finished with {n} moves to spare")
      : t("Goal cleared on your last move");
    state.lastStars = stars;
    renderWordReview();
    renderStars(stars);

    state.busy = true;
    setScreen("levelcomplete");
    sound.levelUp();
    haptic(18);
  }

  function recordWeeklyClear() {
    var key = weekKey();
    if (state.stats.weeklyKey !== key) {
      state.stats.weeklyKey = key;
      state.stats.weeklyBest = 0;
      state.stats.weeklyCompleted += 1;
    }
    state.stats.weeklyBest = Math.max(state.stats.weeklyBest, state.totalScore);
    state.stats.bestRun = Math.max(state.stats.bestRun, state.totalScore);
    writeStats();
    checkAchievements(false);
  }

  // The outro reads like a scorecard: every word from the level, with the
  // longest one highlighted, capped so the sheet never grows too tall.
  // Each word is a button that shows its meaning.
  function renderWordReview() {
    els.lcWordCount.textContent = state.levelWordList.length;
    els.lcWordList.innerHTML = "";

    if (!state.levelWordList.length) {
      var empty = document.createElement("span");
      empty.className = "word-empty";
      empty.textContent = t("No words this time — next run!");
      els.lcWordList.appendChild(empty);
      return;
    }

    var ordered = state.levelWordList.slice().sort(function (a, b) {
      return b.length - a.length || a.localeCompare(b);
    });
    var shown = ordered.slice(0, 9);

    shown.forEach(function (word, index) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "word-chip" + (word === state.levelBestWord ? " best" : "");
      chip.textContent = word;
      chip.dataset.word = word;
      chip.style.animationDelay = (index * 0.03) + "s";
      els.lcWordList.appendChild(chip);
    });

    if (ordered.length > shown.length) {
      var more = document.createElement("span");
      more.className = "word-chip more";
      more.textContent = t("+{n} more", { n: ordered.length - shown.length });
      els.lcWordList.appendChild(more);
    }
  }

  function renderStars(count, target) {
    var box = target || els.lcStars;
    box.innerHTML = "";
    for (var i = 0; i < 3; i++) {
      var star = document.createElement("span");
      star.className = "star" + (i < count ? "" : " dim");
      star.textContent = "★";
      box.appendChild(star);
    }
    box.setAttribute("aria-label", t("{n} of 3 stars", { n: count }));
  }

  function nextLevel() {
    if (!isCampaign()) {
      quitToTitle();
      return;
    }
    if (LINK.web && state.level >= LINK.webLevels) {
      window.open(LINK.store("wordmote", "levels"), "_blank", "noopener");
      return;
    }
    state.level += 1;
    state.busy = false;
    startLevel();
  }

  /* ---------- level map ---------- */

  function openLevels(from) {
    if (from) state.returnScreen = from;
    else if (state.screen !== "levels") state.returnScreen = state.screen;
    renderLevelMap();
    setScreen("levels");
  }

  function closeLevels() {
    var back = state.returnScreen;
    if (!back || back === "levels") back = "title";
    setScreen(back);
  }

  function jumpToLevel(level) {
    state.mode = "campaign";
    state.dailyDate = "";
    state.level = Math.max(1, level);
    state.totalScore = 0;
    state.levelStartTotal = 0;
    state.levelScore = 0;
    state.busy = false;
    clearSave();
    startLevel();
  }

  function onLevelNodeClick(event) {
    var node = event.currentTarget;
    var level = parseInt(node.dataset.level, 10);
    if (!Number.isFinite(level)) return;
    if (level > unlockedLevel()) {
      showToast(t("Clear level {n} first", { n: unlockedLevel() }), 1400);
      sound.invalid();
      return;
    }
    sound.select();
    jumpToLevel(level);
  }

  // Corner marks on the map: score levels stay plain.
  var GOAL_MARKS = { words: "Aa", long: "↔", stones: "◆" };

  function renderLevelMap() {
    var unlocked = unlockedLevel();
    var count = LINK.web ? LINK.webLevels : Math.max(170, state.bestLevel + 12);
    els.levelMap.innerHTML = "";

    for (var level = 1; level <= count; level++) {
      var stars = state.stars[level] || 0;
      var locked = level > unlocked;
      var node = document.createElement("button");
      node.type = "button";
      node.className = "level-node";
      node.dataset.level = String(level);
      node.setAttribute("role", "listitem");
      if (locked) node.classList.add("locked");
      if (level === unlocked) node.classList.add("current");
      if (stars > 0) node.classList.add("done");
      var record = Number(state.levelBest[level]) || 0;
      node.setAttribute("aria-label",
        t("Level {n}", { n: level }) + ", " + (locked ? t("locked") : t("{n} of 3 stars", { n: stars })) +
        ", " + goalSummary(level) + (record ? ", " + t("best {n}", { n: format(record) }) : ""));
      if (record) node.title = t("Best {n}", { n: format(record) });
      if (isMirrorLevel(level)) node.classList.add("mirror");
      var goal = goalFor(level);
      if (GOAL_MARKS[goal]) {
        var mark = document.createElement("span");
        mark.className = "level-node-goal goal-" + goal;
        mark.setAttribute("aria-hidden", "true");
        mark.textContent = GOAL_MARKS[goal];
        node.appendChild(mark);
      }

      var number = document.createElement("span");
      number.className = "level-node-num";
      number.textContent = level;
      node.appendChild(number);

      var row = document.createElement("span");
      row.className = "level-node-stars";
      for (var index = 0; index < 3; index++) {
        var star = document.createElement("span");
        star.textContent = "★";
        if (index >= stars) star.className = "dim";
        row.appendChild(star);
      }
      node.appendChild(row);

      node.addEventListener("click", onLevelNodeClick);
      els.levelMap.appendChild(node);
    }

    els.mapLevel.textContent = t("Next: level {n} of {total}", { n: unlocked, total: count }) +
      " · " + goalSummary(unlocked);
    els.mapStars.textContent = starTotal(state.stars);
    els.mapStarTotal.textContent = count * 3;
    els.mapPlayBtn.textContent = t("Play level {n}", { n: unlocked });

    var current = els.levelMap.querySelector(".level-node.current");
    if (current && current.scrollIntoView) {
      setTimeout(function () { current.scrollIntoView({ block: "nearest" }); }, 40);
    }
  }

  function gameOver() {
    var daily = state.mode === "daily";
    var weekly = state.mode === "weekly";
    var weekBest = state.stats.weeklyKey === weekKey() ? state.stats.weeklyBest : 0;
    var isNewBest = daily
      ? state.totalScore > state.stats.dailyBest
      : weekly ? state.totalScore > weekBest : state.totalScore > state.best;
    stopClock();
    els.overEyebrow.textContent = t("Out of moves");
    els.overTitle.textContent = t("So close!");

    if (daily) {
      state.stats.dailyBest = Math.max(state.stats.dailyBest, state.totalScore);
      state.stats.bestRun = Math.max(state.stats.bestRun, state.totalScore);
      writeStats();
      checkAchievements(false);
    } else if (weekly) {
      if (state.stats.weeklyKey !== weekKey()) {
        state.stats.weeklyKey = weekKey();
        state.stats.weeklyBest = 0;
      }
      state.stats.weeklyBest = Math.max(state.stats.weeklyBest, state.totalScore);
      writeStats();
    } else {
      state.best = Math.max(state.best, state.totalScore);
      writeValue(STORE.best, state.best);
    }

    clearSave();
    updateBestLabels();

    els.goScore.textContent = format(state.totalScore);
    els.goLevelLine.textContent = isCampaign() ? t("level {n}", { n: state.level }) : modeName();
    els.goGoal.textContent = t("Goal was {goal}", {
      goal: isCampaign() ? goalSummary(state.level) : summaryForSpec(state.spec)
    });
    els.goRun.textContent = runNote();
    els.goBest.textContent = format(daily ? state.stats.dailyBest : weekly ? state.stats.weeklyBest : state.best);
    els.goMapBtn.classList.toggle("hidden", !isCampaign());
    els.goShareBtn.classList.toggle("hidden", !isDated());
    els.goShareBtn.textContent = t("Share result");
    els.duelName.classList.add("hidden");
    els.goAppBtn.classList.toggle("hidden", !LINK.web);
    els.newBestBadge.classList.toggle("hidden", !isNewBest);
    state.lastStars = 0;

    state.busy = true;
    setScreen("gameover");
    sound.gameOver();
    haptic(18);
  }

  function runNote() {
    return t("This run") + " · " + tn(state.levelWords, "{n} word", "{n} words") +
      (state.levelBestWord ? " · " + t("best {n}", { n: state.levelBestWord }) : "");
  }

  // Time Attack ends on the clock. It reuses the game-over sheet with its own
  // headline, and a new best is a win rather than a loss.
  function timeUp() {
    stopClock();
    var isNewBest = state.levelScore > (state.runStartBest || 0);
    state.stats.bestRun = Math.max(state.stats.bestRun, state.totalScore);
    writeStats();
    checkAchievements(false);
    els.overEyebrow.textContent = t("Time Attack");
    els.overTitle.textContent = t("Time's up!");
    els.goScore.textContent = format(state.levelScore);
    els.goLevelLine.textContent = t("Time Attack");
    els.goGoal.textContent = t("{n} seconds", { n: TIMED_SECONDS });
    els.goRun.textContent = runNote();
    els.goBest.textContent = format(state.stats.timedBest);
    els.goMapBtn.classList.add("hidden");
    if (state.challenge) {
      var gap = state.levelScore - state.challenge.score;
      els.overEyebrow.textContent = t("Challenge");
      els.overTitle.textContent = gap > 0 ? t("You win!") : gap === 0 ? t("It's a tie!") : t("So close!");
      els.goGoal.textContent = state.challenge.by
        ? state.challenge.by + ": " + format(state.challenge.score)
        : t("To beat: {n}", { n: format(state.challenge.score) });
    }
    // Any Time Attack board can be sent on, with this score to beat.
    els.goShareBtn.textContent = t("Challenge a friend");
    els.goShareBtn.classList.toggle("hidden", !state.levelScore);
    els.duelName.classList.toggle("hidden", !state.levelScore);
    els.duelName.value = readName();
    els.goAppBtn.classList.toggle("hidden", !LINK.web);
    els.newBestBadge.classList.toggle("hidden", !isNewBest);
    state.busy = true;
    setScreen("gameover");
    sound.levelUp();
    haptic(18);
  }

  function retryLevel() {
    if (isPuzzle()) {
      state.busy = false;
      restartMode();
      return;
    }
    clearSave();
    state.busy = false;
    if (restartMode()) return;
    state.totalScore = state.levelStartTotal;
    state.levelScore = 0;
    state.busy = false;
    startLevel();
  }

  function quitToTitle() {
    // Keep any in-progress run so the title's Resume button can restore it.
    // Completed and failed runs clear their save in levelComplete/gameOver.
    // A Zen run keeps its save too; its best was banked as it went.
    stopClock();
    if (state.tutor) skipTutor();
    if (isCampaign()) {
      state.best = Math.max(state.best, state.totalScore);
      writeValue(STORE.best, state.best);
    }
    writeStats();
    checkAchievements(false);
    state.mode = "campaign";
    state.dailyDate = "";
    state.busy = false;
    if (state.challenge) {
      state.challenge = null;
      try {
        if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
        // Back to the player's own language and word list.
        if (I18N && I18N.borrowed) { window.location.reload(); return; }
      } catch (error) { /* stay as we are */ }
    }
    updateBestLabels();
    setScreen("title");
  }

  function reshuffle() {
    state.busy = true;
    showToast(t("No moves — reshuffling"), 1500);
    sound.shuffle();
    els.board.classList.remove("shuffle");
    void els.board.offsetWidth;
    els.board.classList.add("shuffle");

    setTimeout(function () {
      els.board.classList.remove("shuffle");
      newBoard(true);
    }, 280);
  }

  /* ---------- hints ---------- */

  function useHint() {
    if (state.screen !== "playing" || state.busy || state.powers.hint <= 0) return;

    var moves = Core.findMoves(state.board, DICT);
    if (!moves.length) {
      reshuffle();
      return;
    }

    disarmPower(false);
    deselectTile();
    var move = moves[Math.floor(Math.random() * moves.length)];
    spendPower("hint");
    clearHint();
    sound.hint();
    haptic(8);
    updateHUD();

    [move.a, move.b].forEach(function (position) {
      var cell = state.board[position.r][position.c];
      var tile = cell && tiles.get(cell.id);
      if (tile) tile.element.classList.add("hint");
    });

    hintTimer = setTimeout(clearHint, 1900);
  }

  /* ---------- powers ---------- */

  var POWER_UI = {
    hint: { button: "hintBtn", count: "hintCount" },
    shuffle: { button: "shuffleBtn", count: "shuffleCount" },
    hammer: { button: "hammerBtn", count: "hammerCount" },
    wild: { button: "wildBtn", count: "wildCount" },
    swap: { button: "swapBtn", count: "swapCount" }
  };

  var ARM_CAPTION = {
    hammer: "Hammer armed: tap any tile to smash it",
    wild: "Wildcard armed: tap a letter to turn it wild",
    swap: "Swap armed: tap two tiles to trade places"
  };

  function updatePowerDock() {
    Object.keys(POWER_UI).forEach(function (id) {
      var ui = POWER_UI[id];
      var button = els[ui.button];
      var count = els[ui.count];
      if (!button || !count) return;
      count.textContent = state.powers[id] || 0;
      var armed = state.armed === id;
      button.classList.toggle("armed", armed);
      button.setAttribute("aria-pressed", armed ? "true" : "false");
      button.disabled = state.screen !== "playing" || state.busy || (state.powers[id] || 0) <= 0;
    });
  }

  function updatePowerMeter() {
    if (!els.powerMeterFill) return;
    var full = state.meter >= METER_MAX;
    var canClaim = full && state.screen === "playing";
    var percent = Math.max(0, Math.min(100, (state.meter / METER_MAX) * 100));
    els.powerMeterFill.style.width = percent.toFixed(1) + "%";
    if (els.powerMeterText) {
      els.powerMeterText.textContent = full ? t("READY") : state.meter + "/" + METER_MAX;
      els.powerMeterText.hidden = canClaim;
    }
    if (els.powerClaimBtn) {
      els.powerClaimBtn.hidden = !canClaim;
    }
    if (els.powerMeter) {
      els.powerMeter.classList.toggle("ready", canClaim);
      els.powerMeter.classList.toggle("near", !full && state.meter >= METER_MAX - 4);
    }
  }

  // Charges are earned, not bought: good play fills the meter. A full meter
  // waits for the player to tap CLAIM, so a hot cascade is never swallowed by
  // an automatic payout mid-animation.
  function addPowerPoints(points) {
    if (state.screen !== "playing" || !points) return;
    state.meter = Math.min(state.meter + points, METER_MAX * 4);
    updatePowerMeter();
    floatMeter(points);
  }

  // A small "+2" rises off the meter so it is clear what just filled it.
  function floatMeter(points) {
    if (!els.powerMeter) return;
    var tag = document.createElement("span");
    tag.className = "meter-float";
    tag.textContent = "+" + points;
    els.powerMeter.appendChild(tag);
    setTimeout(function () { tag.remove(); }, 1000);
  }

  function claimPower() {
    if (state.screen !== "playing" || state.meter < METER_MAX) return;
    state.meter -= METER_MAX;
    if (state.meter < 0) state.meter = 0;
    grantPower();
    recordClaim();
    updatePowerMeter();
  }

  function nextPowerId() {
    var best = null;
    var bestRatio = Infinity;
    POWER_ORDER.forEach(function (id) {
      var count = state.powers[id] || 0;
      var cap = POWER_CAP[id];
      if (count >= cap) return;
      var ratio = count / cap;
      if (ratio < bestRatio - 1e-6) {
        bestRatio = ratio;
        best = id;
      }
    });
    return best;
  }

  function grantPower() {
    var id = nextPowerId();
    if (!id) {
      state.levelScore += FULL_POWER_BONUS;
      state.totalScore += FULL_POWER_BONUS;
      showToast(t("Powers full: +{n} points", { n: FULL_POWER_BONUS }), 1200);
      return;
    }

    state.powers[id] = (state.powers[id] || 0) + 1;
    state.hints = state.powers.hint;
    updatePowerDock();

    var ui = POWER_UI[id];
    var button = ui && els[ui.button];
    if (button) {
      button.classList.remove("gain");
      void button.offsetWidth;
      button.classList.add("gain");
      setTimeout(function () { button.classList.remove("gain"); }, 900);
    }
    if (els.powerMeter) {
      els.powerMeter.classList.remove("paid");
      void els.powerMeter.offsetWidth;
      els.powerMeter.classList.add("paid");
      setTimeout(function () { els.powerMeter.classList.remove("paid"); }, 700);
    }

    sound.charge();
    haptic(12);
    showToast(t("Power up! +1 {power}", { power: t(POWER_NAMES[id]) }), 1400);
  }

  function updateCaption() {
    if (!els.caption) return;
    if (state.armed === "swap") {
      els.caption.textContent = state.powerPick
        ? t("Now tap the second tile, or tap Swap to cancel")
        : t(ARM_CAPTION.swap);
      els.caption.classList.add("prompt");
    } else if (state.armed) {
      els.caption.textContent = t(ARM_CAPTION[state.armed]) + " · " + t("tap it again to cancel");
      els.caption.classList.add("prompt");
    } else if (state.tutor) {
      // The guided first level owns the caption until it finishes.
      if (state.tutor === 1) pointTutorCaption();
    } else {
      els.caption.textContent = state.spec && state.spec.mirror
        ? t("Mirror board: words read both ways")
        : t("Swap two neighboring letters to spell a word");
      els.caption.classList.remove("prompt");
    }
  }

  function pointTutorCaption() {
    if (!state.tutorMove) return;
    els.caption.textContent = t("Swap the two glowing tiles to spell {word}", { word: state.tutorMove.words[0].word });
    els.caption.classList.add("prompt");
  }

  function disarmPower(update) {
    var had = state.armed || state.powerPick;
    state.armed = null;
    state.powerPick = null;
    if (els.board) {
      els.board.removeAttribute("data-target");
      tiles.forEach(function (tile) { tile.element.classList.remove("picked"); });
    }
    updateCaption();
    if (had && update !== false) updatePowerDock();
  }

  function spendPower(id) {
    state.powers[id] = Math.max(0, (state.powers[id] || 0) - 1);
    state.hints = state.powers.hint;
    var ui = POWER_UI[id];
    if (ui && els[ui.button]) {
      var button = els[ui.button];
      button.classList.remove("spent");
      void button.offsetWidth;
      button.classList.add("spent");
      setTimeout(function () { button.classList.remove("spent"); }, 420);
    }
  }

  function armPower(id) {
    if (state.screen !== "playing" || state.busy) return;
    if ((state.powers[id] || 0) <= 0) {
      sound.invalid();
      return;
    }
    if (state.armed === id) {
      disarmPower();
      sound.tap();
      return;
    }

    disarmPower(false);
    clearHint();
    deselectTile();
    state.armed = id;
    state.powerPick = null;
    els.board.setAttribute("data-target", id);
    updateCaption();
    sound.select();
    haptic(8);
    updatePowerDock();
  }

  function handlePowerTap(position) {
    if (!state.armed) return;
    if (state.armed === "hammer") useHammer(position);
    else if (state.armed === "wild") useWild(position);
    else if (state.armed === "swap") usePowerSwap(position);
  }

  function showBurst(position, kind, count) {
    var element = document.createElement("div");
    element.className = "burst " + (kind || "");
    element.style.left = (position.c * geo.stride + geo.cell / 2) + "px";
    element.style.top = (position.r * geo.stride + geo.cell / 2) + "px";
    var total = count || 8;
    for (var i = 0; i < total; i++) {
      var shard = document.createElement("i");
      shard.className = "shard";
      shard.style.setProperty("--a", (i * (360 / total) + Math.random() * 16) + "deg");
      shard.style.setProperty("--d", (18 + Math.random() * 26) + "px");
      element.appendChild(shard);
    }
    els.fx.appendChild(element);
    setTimeout(function () { element.remove(); }, 650);
  }

  function useShuffle() {
    if (state.screen !== "playing" || state.busy || (state.powers.shuffle || 0) <= 0) return;

    disarmPower(false);
    clearHint();
    deselectTile();
    spendPower("shuffle");
    state.busy = true;
    updateHUD();
    sound.shuffle();
    haptic(10);
    showToast(t("Board shuffled, progress kept"), 1200);
    els.board.classList.remove("shuffle");
    void els.board.offsetWidth;
    els.board.classList.add("shuffle");
    showBurst({ r: (ROWS - 1) / 2, c: (COLS - 1) / 2 }, "shuffle", 10);

    setTimeout(function () {
      els.board.classList.remove("shuffle");
      newBoard(true);
    }, 280);
  }

  function useHammer(position) {
    var cell = state.board[position.r][position.c];
    if (!cell) return;

    state.busy = true;
    disarmPower(false);
    clearHint();
    spendPower("hammer");
    spendMove();
    updateHUD(true);
    var tile = tiles.get(cell.id);
    if (tile) tile.element.classList.add("smashing");
    showBurst(position, "", 9);
    sound.smash();
    haptic(26);

    if (cell.stone) {
      state.stonesBroken++;
      showToast(t("Stone smashed"), 900);
      addPowerPoints(METER_STONE);
      updateHUD();
    } else {
      showToast(t("Tile smashed"), 760);
    }

    setTimeout(function () {
      if (tile) {
        tile.element.remove();
        tiles.delete(cell.id);
      }
      state.board[position.r][position.c] = null;
      collapseBoard(0);
    }, 300);
  }

  function useWild(position) {
    var cell = state.board[position.r][position.c];
    if (!cell) return;
    if (cell.stone) {
      showToast(t("Pick a letter tile"), 900);
      sound.invalid();
      return;
    }
    if (cell.wild) {
      showToast(t("That tile is already wild"), 1000);
      return;
    }

    state.busy = true;
    disarmPower(false);
    clearHint();
    spendPower("wild");
    updateHUD();
    var tile = tiles.get(cell.id);
    if (tile) tile.element.classList.add("forging");
    showBurst(position, "spark", 10);
    sound.forge();
    haptic(14);

    setTimeout(function () {
      cell.wild = true;
      cell.letter = "?";
      cell.bonus = 0;
      if (tile) {
        tile.element.remove();
        tiles.delete(cell.id);
      }
      var fresh = createTileElement(cell);
      tiles.set(cell.id, fresh);
      els.grid.appendChild(fresh.element);
      placeTile(fresh.element, position.r, position.c, false);
      fresh.element.classList.add("forging");
      setTimeout(function () { fresh.element.classList.remove("forging"); }, 600);
      showToast(t("Wildcard forged"), 900);
      state.busy = false;
      updateHUD();
    }, 220);
  }

  function usePowerSwap(position) {
    var cell = state.board[position.r][position.c];
    if (!cell) return;
    if (cell.stone) {
      showToast(t("Stones can't be swapped"), 900);
      sound.invalid();
      return;
    }
    if (Core.isFixed(cell)) {
      explainFixed(cell);
      return;
    }

    if (!state.powerPick) {
      state.powerPick = { r: position.r, c: position.c, id: cell.id };
      var picked = tiles.get(cell.id);
      if (picked) picked.element.classList.add("picked");
      updateCaption();
      sound.tap();
      return;
    }

    if (state.powerPick.id === cell.id) {
      var same = tiles.get(cell.id);
      if (same) same.element.classList.remove("picked");
      state.powerPick = null;
      updateCaption();
      return;
    }

    var a = state.powerPick;
    var b = { r: position.r, c: position.c };
    var cellA = state.board[a.r][a.c];
    var cellB = state.board[b.r][b.c];
    if (!cellA || !cellB) return;

    state.busy = true;
    state.powerPick = null;
    var tileA = tiles.get(cellA.id);
    var tileB = tiles.get(cellB.id);
    if (tileA) tileA.element.classList.remove("picked");
    Core.swapCells(state.board, a, b);
    if (tileA) placeTile(tileA.element, b.r, b.c, true);
    if (tileB) placeTile(tileB.element, a.r, a.c, true);
    sound.swap();

    setTimeout(function () {
      var words = Core.findWords(state.board, DICT);
      if (!words.length) {
        Core.swapCells(state.board, a, b);
        if (tileA) placeTile(tileA.element, a.r, a.c, true);
        if (tileB) placeTile(tileB.element, b.r, b.c, true);
        sound.invalid();
        haptic(20);
        state.busy = false;
        updateHUD();
        updateCaption();
        showToast(t("That swap spells nothing, no charge spent"), 1300);
        return;
      }

      spendPower("swap");
      spendMove();
      disarmPower(false);
      updateHUD(true);
      resolveWords(words, 1);
    }, T.swap);
  }

  /* ---------- pause ---------- */

  function pauseGame() {
    if (state.screen !== "playing" || state.busy) return;
    els.pauseLevel.textContent = isCampaign() ? t("Level {n}", { n: state.level }) : modeName();
    els.pauseGoal.textContent = pausedGoalText(state.spec);
    els.pauseScore.textContent = t("{n} points", { n: format(state.levelScore) });
    els.pauseToGo.textContent = isOpenEnded()
      ? t("best {n}", { n: format(openEndedBest()) })
      : t("{n} to go", { n: goalRemainingText() });
    els.restartBtn.textContent = isCampaign() ? t("Restart level") : t("Start over");
    // A puzzle has no place on the level map; its own list replaces it.
    els.pauseMapBtn.textContent = isPuzzle() ? t("All puzzles") : t("Level map");
    // A friend's challenge is left through the title screen only, which puts
    // the player's own language and saved run back.
    els.pauseMapBtn.classList.toggle("hidden", !!state.challenge);
    saveRun(true);
    setScreen("paused");
  }

  function resumeGame() {
    if (state.screen !== "paused") return;
    setScreen("playing");
  }

  function restartLevel() {
    if (isPuzzle()) {
      state.busy = false;
      restartMode();
      return;
    }
    clearSave();
    state.busy = false;
    if (restartMode()) return;
    state.totalScore = state.levelStartTotal;
    state.levelScore = 0;
    startLevel();
  }

  /* ---------- overlays / toast ---------- */

  function openHow() {
    els.howScreen.classList.remove("hidden");
  }

  function closeHow() {
    els.howScreen.classList.add("hidden");
  }

  /* ---------- stats / settings / daily sheets ---------- */

  function openLayer(screen, from) {
    state.returnScreen = from || (state.screen === "title" ? "title" : state.screen);
    setScreen(screen);
  }

  function closeLayer(fallback) {
    var back = state.returnScreen;
    if (!back || back === state.screen) back = fallback || "title";
    setScreen(back);
  }

  function addStatCell(value, label) {
    var cell = document.createElement("div");
    var number = document.createElement("span");
    number.textContent = value;
    var caption = document.createElement("small");
    caption.textContent = label;
    cell.appendChild(number);
    cell.appendChild(caption);
    return cell;
  }

  function renderAchievements() {
    els.achList.innerHTML = "";
    ACHIEVEMENTS.forEach(function (entry) {
      var unlocked = !!state.achievements[entry.id];
      var item = document.createElement("div");
      item.className = "ach-item" + (unlocked ? " unlocked" : "");
      item.setAttribute("role", "listitem");
      item.setAttribute("aria-label", t(entry.name) + ", " + (unlocked ? t("unlocked") : t("locked")) + ": " + t(entry.desc));

      var badge = document.createElement("span");
      badge.className = "ach-badge";
      badge.textContent = unlocked ? "★" : "·";

      var copy = document.createElement("span");
      copy.className = "ach-copy";
      var name = document.createElement("b");
      name.textContent = t(entry.name);
      var desc = document.createElement("small");
      desc.textContent = t(entry.desc);
      copy.appendChild(name);
      copy.appendChild(desc);

      item.appendChild(badge);
      item.appendChild(copy);
      els.achList.appendChild(item);
    });
    els.achCount.textContent = achievementCount() + " / " + ACHIEVEMENTS.length;
  }

  function renderStats() {
    els.statsGrid.innerHTML = "";
    var stats = state.stats;
    var cells = [
      [format(stats.levelsCompleted), t("levels cleared")],
      [format(stats.wordsFound), t("words found")],
      [stats.bestWord || "—", t("best word")],
      ["×" + Math.max(1, stats.longestChain), t("longest chain")],
      [format(stats.stonesBroken), t("stones cracked")],
      [format(starTotal(state.stars)), t("stars earned")],
      [format(liveStreak()), t("daily streak")],
      [format(stats.bestRun), t("best run")],
      [format(stats.zenBest), t("best Zen")],
      [format(stats.timedBest), t("best Time Attack")]
    ];
    cells.forEach(function (cell) {
      els.statsGrid.appendChild(addStatCell(cell[0], cell[1]));
    });
    els.journalBtn.textContent = t("Word journal · {n} of {total}", {
      n: format(journalCount()), total: format(DICT.size)
    });
    renderAchievements();
    if (els.achList) els.achList.scrollTop = 0;
  }

  function openStats(from) {
    renderStats();
    openLayer("stats", from);
  }

  function closeStats() {
    closeLayer("title");
  }

  /* ---------- word journal ---------- */

  var journalFilter = 0;

  function openJournal() {
    // The journal opens over the stats sheet and returns to it.
    state.journalReturn = state.screen;
    renderJournal();
    setScreen("journal");
  }

  function closeJournal() {
    var back = state.journalReturn || "stats";
    if (back === "stats") renderStats();
    setScreen(back);
  }

  function renderJournal() {
    var words = Array.from(state.journal).sort();
    var total = DICT.size;
    els.journalCount.textContent = t("{n} of {total} words discovered", {
      n: format(words.length), total: format(total)
    });
    els.journalFill.style.width = clamp((words.length / Math.max(1, total)) * 100, 0, 100).toFixed(2) + "%";

    els.journalFilters.innerHTML = "";
    [0, 3, 4, 5, 6].forEach(function (length) {
      var count = length
        ? words.filter(function (word) { return word.length === length; }).length
        : words.length;
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "filter-chip" + (journalFilter === length ? " on" : "");
      chip.textContent = (length ? t("{n} letters", { n: length }) : t("All")) + " · " + count;
      chip.addEventListener("click", function () {
        journalFilter = length;
        renderJournal();
      });
      els.journalFilters.appendChild(chip);
    });

    els.journalList.innerHTML = "";
    var shown = journalFilter
      ? words.filter(function (word) { return word.length === journalFilter; })
      : words;
    if (!shown.length) {
      var empty = document.createElement("p");
      empty.className = "word-empty";
      empty.textContent = t("Words you spell are collected here. Tap one to see what it means.");
      els.journalList.appendChild(empty);
      return;
    }
    var fragment = document.createDocumentFragment();
    var letter = "";
    shown.forEach(function (word) {
      if (word[0] !== letter) {
        letter = word[0];
        var head = document.createElement("span");
        head.className = "journal-letter";
        head.textContent = letter;
        fragment.appendChild(head);
      }
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "word-chip";
      chip.dataset.word = word;
      chip.textContent = word;
      fragment.appendChild(chip);
    });
    els.journalList.appendChild(fragment);
    els.journalList.scrollTop = 0;
  }

  /* ---------- word meanings ---------- */

  // Meanings are a separate ~650 KiB file, loaded the first time a word is
  // tapped so the game itself starts just as fast.
  var defsState = "idle";
  var defsWaiters = [];

  function loadDefs(callback) {
    if (window.WORD_DEFS) { callback(true); return; }
    if (LANG !== "en") { callback(false); return; }
    defsWaiters.push(callback);
    if (defsState === "loading") return;
    defsState = "loading";
    var script = document.createElement("script");
    script.src = "defs-en.js";
    script.onload = function () {
      defsState = "ready";
      defsWaiters.splice(0).forEach(function (fn) { fn(!!window.WORD_DEFS); });
    };
    script.onerror = function () {
      defsState = "idle";
      defsWaiters.splice(0).forEach(function (fn) { fn(false); });
    };
    document.head.appendChild(script);
  }

  var POS_LABEL = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

  // Entries: "n|meaning", "@base|plural of" (read the base's entry), or
  // "@base|past of|v|meaning" when the base is not in the word list.
  function lookupMeaning(word) {
    var defs = window.WORD_DEFS || {};
    var entry = defs[word.toLowerCase()];
    if (!entry) return null;
    var parts = entry.split("|");
    if (entry[0] !== "@") return { pos: POS_LABEL[parts[0]] || "", text: parts.slice(1).join("|") };
    var base = parts[0].slice(1);
    var how = parts[1];
    var pos;
    var text;
    if (parts.length >= 4) {
      pos = POS_LABEL[parts[2]] || "";
      text = parts.slice(3).join("|");
    } else {
      var baseEntry = (defs[base] || "").split("|");
      pos = POS_LABEL[baseEntry[0]] || "";
      text = baseEntry.slice(1).join("|");
    }
    if (!text) return null;
    return { pos: pos, text: text, how: how, base: base.toUpperCase() };
  }

  function showMeaning(word, anchor) {
    if (!word) return;
    els.meaningWord.textContent = word;
    els.meaningPos.textContent = "";
    els.meaningText.textContent = LANG === "en" ? t("Looking it up…") : "";
    els.meaning.classList.remove("hidden");
    if (meaningTimer) clearTimeout(meaningTimer);
    placeMeaning(anchor);
    loadDefs(function (ok) {
      if (els.meaningWord.textContent !== word) return;
      if (LANG !== "en") {
        els.meaningText.textContent = t("Word meanings are available in English only for now.");
      } else {
        var info = ok ? lookupMeaning(word) : null;
        if (!info) {
          els.meaningText.textContent = t("A valid word, but there's no meaning on file for it.");
        } else {
          els.meaningPos.textContent = (info.how ? t(info.how) + " " + info.base + " · " : "") + t(info.pos);
          els.meaningText.textContent = info.text;
        }
      }
      // During play the card steps aside on its own.
      if (state.screen === "playing") meaningTimer = setTimeout(hideMeaning, 5200);
    });
  }

  function placeMeaning(anchor) {
    var card = els.meaning;
    card.style.top = "";
    if (!anchor || !anchor.getBoundingClientRect) return;
    var rect = anchor.getBoundingClientRect();
    var top = rect.bottom + 8;
    if (top > window.innerHeight - 150) top = Math.max(12, rect.top - 140);
    card.style.top = Math.round(top) + "px";
  }

  function hideMeaning() {
    if (!els.meaning) return;
    if (meaningTimer) clearTimeout(meaningTimer);
    meaningTimer = null;
    els.meaning.classList.add("hidden");
  }

  /* ---------- sharing ---------- */

  var LENGTH_SQUARES = { 3: "🟨", 4: "🟩", 5: "🟦", 6: "🟪" };

  // A spoiler-free result: no words, just their lengths as coloured squares.
  function shareText() {
    var won = state.screen === "levelcomplete";
    var header = state.mode === "weekly"
      ? t("Wordmote Weekly {week}", { week: state.dailyDate })
      : t("Wordmote Daily #{n}", { n: puzzleNumber(state.dailyDate || localDateKey()) });
    var stars = won ? "★★★".slice(0, state.lastStars || 0) + "☆☆☆".slice(state.lastStars || 0) : "✗";
    var words = state.levelWordList.slice().sort(function (a, b) { return a.length - b.length; });
    var squares = words.slice(0, 18).map(function (word) { return LENGTH_SQUARES[word.length] || "⬜"; }).join("");
    if (words.length > 18) squares += " +" + (words.length - 18);
    var lines = [
      header + " " + stars,
      squares || "·",
      tn(state.levelWords, "{n} word", "{n} words") + " · " + t("{n} points", { n: format(state.totalScore) }),
      (state.levelLongest ? t("Longest: {n} letters", { n: state.levelLongest }) : "") +
        (won && state.moves ? " · " + tn(state.moves, "{n} move to spare", "{n} moves to spare") : "")
    ];
    if (state.mode === "daily" && won && liveStreak() > 1) {
      lines.push(t("Streak: {n} days", { n: liveStreak() }));
    }
    lines.push(LINK.site);
    return lines.filter(Boolean).join("\n");
  }

  function readName() {
    try { return window.localStorage.getItem(STORE.name) || ""; } catch (error) { return ""; }
  }

  // The board just played in Time Attack, as a link with its score to beat.
  function duelText() {
    var name = LINK.cleanName ? LINK.cleanName(els.duelName.value) : "";
    if (name !== readName()) writeValue(STORE.name, name);
    return t("I scored {n} points in {s} seconds on this Wordmote board. Can you beat me?", {
      n: format(state.levelScore), s: TIMED_SECONDS
    }) + "\n" + LINK.make(LANG, state.openSeed, state.levelScore, name);
  }

  function shareResult() {
    var text = state.mode === "timed" ? duelText() : shareText();
    sound.tap();
    try {
      if (window.AndroidBridge && window.AndroidBridge.share) {
        window.AndroidBridge.share(text, t("Share your result"));
        return;
      }
    } catch (error) { /* fall through to the web share options */ }
    if (navigator.share) {
      navigator.share({ text: text }).catch(function () { /* cancelled */ });
      return;
    }
    copyText(text);
  }

  function copyText(text) {
    var done = function () { showToast(t("Result copied. Paste it anywhere."), 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { showToast(text, 4000); });
      return;
    }
    showToast(text, 4000);
  }

  /* ---------- modes ---------- */

  function openModes(from) {
    renderModes();
    openLayer("modes", from);
  }

  function closeModes() {
    closeLayer("title");
  }

  function renderModes() {
    var week = weekKey();
    var spec = weeklySpec(week);
    var best = state.stats.weeklyKey === week ? state.stats.weeklyBest : 0;
    var saved = state.savedRun;
    var resume = saved && saved.mode === "weekly" && saved.date === week;
    els.weeklyNote.textContent = t("{week} · reach {n} points in {moves} moves.", {
      week: week, n: format(spec.target), moves: spec.moves
    }) + " " + (best ? t("Your best this week: {n}", { n: format(best) }) : t("Not cleared yet this week."));
    els.weeklyPlayBtn.textContent = resume ? t("Resume weekly") : best ? t("Play again") : t("Play weekly");
    var zenSaved = saved && saved.mode === "zen";
    els.zenNote.textContent = t("No goal and no move limit. Best {n}.", { n: format(state.stats.zenBest) });
    els.zenPlayBtn.textContent = zenSaved ? t("Resume Zen") : t("Play Zen");
    els.timedNote.textContent = t("{n} seconds, unlimited moves. Best {best}.", {
      n: TIMED_SECONDS, best: format(state.stats.timedBest)
    }) + " " + t("Send your score to a friend to beat.");
    els.puzzleCard.classList.toggle("hidden", !PUZZLES);
    if (PUZZLES) {
      els.puzzleNote.textContent = t("Fixed boards that never refill. Break every stone in the fewest swaps.") +
        " " + puzzleProgressText();
    }
  }

  function playWeekly() {
    var saved = state.savedRun;
    if (saved && saved.mode === "weekly" && saved.date === weekKey() && resumeSavedRun()) return;
    startWeekly();
  }

  function playZen() {
    var saved = state.savedRun;
    if (saved && saved.mode === "zen" && resumeSavedRun()) return;
    startOpen("zen");
  }

  /* ---------- puzzles ---------- */

  // Packs come from puzzles-<lang>.js (tools/build-puzzles.js). Every board
  // is fixed and never refills; the goal is to break every stone in exactly
  // the shortest number of swaps that can do it.
  var PUZZLE_PACK_NAMES = {
    pebbles: "Pebbles",
    rubble: "Rubble",
    quarry: "Quarry",
    frost: "Frost & Fuse"
  };
  // A pack opens once this many puzzles of the pack before it are solved.
  var PUZZLE_PACK_UNLOCK = 10;
  var PUZZLE_HINT_NODES = 40000;

  function puzzlePackName(pack) {
    var entry = PUZZLES && PUZZLES.packs[pack];
    return entry ? PUZZLE_PACK_NAMES[entry.id] || entry.id : "";
  }

  function puzzleTitle(pack, index) {
    return t(puzzlePackName(pack)) + " " + (index + 1);
  }

  function puzzleStarsFor(pack) {
    var entry = PUZZLES && PUZZLES.packs[pack];
    if (!entry) return [];
    var saved = state.puzzleStars[entry.id];
    return entry.puzzles.map(function (p, i) {
      var value = Array.isArray(saved) ? parseInt(saved[i], 10) : 0;
      return Number.isFinite(value) ? clamp(value, 0, 3) : 0;
    });
  }

  function puzzleSolvedCount(pack) {
    return puzzleStarsFor(pack).filter(function (s) { return s > 0; }).length;
  }

  function puzzleTotals() {
    var solved = 0;
    var stars = 0;
    var total = 0;
    if (!PUZZLES) return { solved: 0, stars: 0, total: 0 };
    PUZZLES.packs.forEach(function (entry, pack) {
      puzzleStarsFor(pack).forEach(function (s) {
        total++;
        if (s) solved++;
        stars += s;
      });
    });
    return { solved: solved, stars: stars, total: total };
  }

  function puzzlePackOpen(pack) {
    return pack === 0 || puzzleSolvedCount(pack - 1) >= PUZZLE_PACK_UNLOCK;
  }

  function puzzleOpen(pack, index) {
    if (!puzzlePackOpen(pack)) return false;
    return index === 0 || puzzleStarsFor(pack)[index - 1] > 0;
  }

  function puzzleSpec(pack, index) {
    var entry = PUZZLES.packs[pack];
    var puzzle = entry.puzzles[index];
    var marks = puzzle.m || "";
    function count(text, mark) { return text.split(mark).length - 1; }
    return {
      level: 0,
      puzzle: true,
      noRefill: true,
      pack: pack,
      index: index,
      date: "puzzle",
      rows: entry.rows,
      cols: entry.cols,
      moves: puzzle.p,
      mix: "normal",
      goal: "stones",
      target: 0,
      wilds: count(puzzle.g, "?"),
      bonus: 0,
      stones: count(puzzle.g, "#"),
      words: 0,
      long: 0,
      requireLong: false,
      ice: count(marks, "i"),
      locks: count(marks, "l"),
      bombs: count(marks, "b"),
      mirror: false,
      grid: puzzle.g,
      marks: marks,
      solution: puzzle.s.slice()
    };
  }

  function decodePuzzle(spec) {
    var board = [];
    for (var r = 0; r < spec.rows; r++) {
      var row = [];
      for (var c = 0; c < spec.cols; c++) {
        var index = r * spec.cols + c;
        var letter = spec.grid.charAt(index);
        var mark = spec.marks.charAt(index);
        var cell = letter === "#" ? Core.makeStone()
          : letter === "?" ? Core.makeWild()
          : Core.makeTile(letter);
        if (mark === "i") cell.ice = 1;
        else if (mark === "l") cell.lock = true;
        else if (mark === "b") cell.bomb = true;
        row.push(cell);
      }
      board.push(row);
    }
    return board;
  }

  // Same code as tools/build-puzzles.js: top-left cell, then h or v.
  function puzzleMoveCode(a, b) {
    var first = a.r < b.r || (a.r === b.r && a.c < b.c) ? a : b;
    return first.r + "" + first.c + (a.r === b.r ? "h" : "v");
  }

  function puzzleMoveFromCode(code) {
    var r = Number(code.charAt(0));
    var c = Number(code.charAt(1));
    return code.charAt(2) === "h"
      ? { a: { r: r, c: c }, b: { r: r, c: c + 1 } }
      : { a: { r: r, c: c }, b: { r: r + 1, c: c } };
  }

  function startPuzzle(pack, index) {
    if (!PUZZLES || !PUZZLES.packs[pack] || !PUZZLES.packs[pack].puzzles[index]) return;
    stopClock();
    state.mode = "puzzle";
    state.dailyDate = "puzzle";
    state.totalScore = 0;
    state.levelStartTotal = 0;
    state.puzzleHistory = [];
    state.puzzleLine = [];
    state.puzzleHints = 0;
    state.rng = Core.makeRng(1);
    startLevel(puzzleSpec(pack, index), "puzzle");
  }

  // The very first puzzle explains the rules and waits for a tap.
  function renderPuzzleNote() {
    if (state.introHold) return;
    var seen = readJson(STORE.seenGoals, {}) || {};
    if (seen.puzzle) return;
    seen.puzzle = true;
    writeJson(STORE.seenGoals, seen);
    els.previewGoalNote.textContent = t("New: puzzles. These letters never refill, so plan ahead. Break every stone in the swaps given; undo any swap for free.");
    state.introHold = true;
  }

  function puzzleSnapshot() {
    return {
      board: Core.cloneBoard(state.board),
      moves: state.moves,
      stonesBroken: state.stonesBroken,
      levelScore: state.levelScore,
      totalScore: state.totalScore,
      levelWords: state.levelWords,
      levelLongest: state.levelLongest,
      levelBestWord: state.levelBestWord,
      levelWordList: state.levelWordList.slice()
    };
  }

  function restorePuzzleSnapshot(snapshot) {
    clearHint();
    deselectTile();
    state.board = Core.cloneBoard(snapshot.board);
    state.moves = snapshot.moves;
    state.stonesBroken = snapshot.stonesBroken;
    state.levelScore = snapshot.levelScore;
    state.totalScore = snapshot.totalScore;
    state.levelWords = snapshot.levelWords;
    state.levelLongest = snapshot.levelLongest;
    state.levelBestWord = snapshot.levelBestWord;
    state.levelWordList = snapshot.levelWordList.slice();
    buildTiles(false);
    state.busy = false;
    setScreen("playing");
    updateHUD();
  }

  function canEditPuzzle() {
    return isPuzzle() && !state.busy && !state.dropping &&
      (state.screen === "playing" || state.screen === "puzzlestuck");
  }

  function undoPuzzle() {
    if (!canEditPuzzle() || !state.puzzleHistory.length) return;
    state.puzzleLine.pop();
    restorePuzzleSnapshot(state.puzzleHistory.pop());
    sound.shuffle();
    haptic(8);
  }

  // Start over on the same board without the preview card.
  function resetPuzzle() {
    if (!canEditPuzzle() || !state.puzzleHistory.length) return;
    var first = state.puzzleHistory[0];
    state.puzzleHistory = [];
    state.puzzleLine = [];
    restorePuzzleSnapshot(first);
    sound.shuffle();
    haptic(8);
  }

  // While the player follows the stored solution, the hint is its next
  // swap. Off that line, a short search from the current board finds a
  // winning swap if one exists, or says this line can't win.
  function puzzleHint() {
    if (!isPuzzle() || state.screen !== "playing" || state.busy || state.dropping) return;
    var line = state.puzzleLine;
    var solution = state.spec.solution || [];
    var onTrack = line.length < solution.length && line.every(function (code, i) { return code === solution[i]; });
    var move = null;
    if (onTrack) {
      move = puzzleMoveFromCode(solution[line.length]);
    } else {
      var result = Core.solvePuzzle(state.board, DICT, state.moves, { first: true, nodeLimit: PUZZLE_HINT_NODES });
      if (result.line && result.line.length) move = result.line[0];
    }
    if (!move) {
      showToast(t("No way to win from here. Undo a swap and try another line."), 2200);
      sound.invalid();
      return;
    }
    state.puzzleHints++;
    deselectTile();
    clearHint();
    sound.hint();
    haptic(8);
    [move.a, move.b].forEach(function (position) {
      var cell = state.board[position.r][position.c];
      var tile = cell && tiles.get(cell.id);
      if (tile) tile.element.classList.add("hint");
    });
    hintTimer = setTimeout(clearHint, 2400);
    updateHUD();
  }

  function updatePuzzleBar() {
    if (!els.puzzleBar) return;
    var on = isPuzzle();
    els.puzzleBar.hidden = !on;
    if (!on) return;
    var idle = state.screen === "playing" && !state.busy;
    els.puzzleUndoBtn.disabled = !idle || !state.puzzleHistory.length;
    els.puzzleResetBtn.disabled = !idle || !state.puzzleHistory.length;
    els.puzzleHintBtn.disabled = !idle;
    els.puzzleHintNote.textContent = state.puzzleHints
      ? tn(state.puzzleHints, "{n} hint used", "{n} hints used")
      : t("No hints yet: 3 stars");
  }

  function puzzleStarCount() {
    if (!state.puzzleHints) return 3;
    return state.puzzleHints === 1 ? 2 : 1;
  }

  function puzzleSolved() {
    var spec = state.spec;
    var entry = PUZZLES.packs[spec.pack];
    var stars = puzzleStarCount();
    var all = puzzleStarsFor(spec.pack);
    var before = all[spec.index] || 0;
    all[spec.index] = Math.max(before, stars);
    state.puzzleStars[entry.id] = all;
    writeJson(STORE.puzzles, state.puzzleStars);
    if (!before) state.stats.puzzlesSolved += 1;
    if (stars === 3 && before < 3) state.stats.puzzlesPerfect += 1;
    writeStats();
    checkAchievements(false);

    els.pdEyebrow.textContent = t("Puzzle") + " · " + puzzleTitle(spec.pack, spec.index);
    renderStars(stars, els.pdStars);
    els.pdNote.textContent = !state.puzzleHints
      ? t("Solved without a hint")
      : tn(state.puzzleHints, "Solved with {n} hint", "Solved with {n} hints");
    els.pdWords.textContent = state.levelWordList.join(" · ");
    var next = nextPuzzle(spec.pack, spec.index);
    els.pdNextBtn.classList.toggle("hidden", !next);
    els.pdNextBtn.textContent = next && next.pack !== spec.pack
      ? t("Start {pack}", { pack: t(puzzlePackName(next.pack)) })
      : t("Next puzzle");
    els.pdTotals.textContent = puzzleProgressText();

    state.busy = true;
    setTimeout(function () {
      if (state.mode !== "puzzle") return;
      setScreen("puzzledone");
      sound.levelUp();
      haptic(18);
    }, 260);
  }

  // The next puzzle that is open after this one: the rest of this pack,
  // then the first unsolved puzzle of the next open pack.
  function nextPuzzle(pack, index) {
    if (!PUZZLES) return null;
    var entry = PUZZLES.packs[pack];
    if (index + 1 < entry.puzzles.length && puzzleOpen(pack, index + 1)) return { pack: pack, index: index + 1 };
    var following = pack + 1;
    if (following >= PUZZLES.packs.length || !puzzlePackOpen(following)) return null;
    var free = puzzleStarsFor(following).indexOf(0);
    return { pack: following, index: free < 0 ? 0 : free };
  }

  function playNextPuzzle() {
    var next = nextPuzzle(state.spec.pack, state.spec.index);
    if (next) startPuzzle(next.pack, next.index);
    else leavePuzzleForList();
  }

  function puzzleStuck() {
    var noWords = state.moves > 0;
    els.psEyebrow.textContent = puzzleTitle(state.spec.pack, state.spec.index);
    els.psTitle.textContent = noWords ? t("No words left") : t("Out of swaps");
    els.psNote.textContent = tn(state.stonesBroken, "{n} stone broken", "{n} stones broken") +
      " · " + tn(Math.max(0, state.spec.stones - state.stonesBroken), "{n} to go", "{n} to go");
    state.busy = false;
    setScreen("puzzlestuck");
    sound.invalid();
    haptic(18);
  }

  function puzzleProgressText() {
    var totals = puzzleTotals();
    return t("{solved} of {total} solved", { solved: totals.solved, total: totals.total }) +
      " · " + totals.stars + " ★";
  }

  function openPuzzles(from) {
    renderPuzzles();
    openLayer("puzzles", from);
  }

  // From a finished or failed puzzle, the list replaces the run: Back then
  // leads to Modes rather than to a board that is already over.
  function leavePuzzleForList() {
    state.mode = "campaign";
    state.dailyDate = "";
    state.busy = false;
    openPuzzles("modes");
  }

  function closePuzzles() {
    closeLayer("modes");
  }

  function renderPuzzles() {
    els.puzzlePacks.innerHTML = "";
    els.puzzlesProgress.textContent = PUZZLES ? puzzleProgressText() : "";
    if (!PUZZLES) return;
    PUZZLES.packs.forEach(function (entry, pack) {
      var open = puzzlePackOpen(pack);
      var stars = puzzleStarsFor(pack);
      var section = document.createElement("div");
      section.className = "puzzle-pack" + (open ? "" : " locked");
      var head = document.createElement("div");
      head.className = "puzzle-pack-head";
      var name = document.createElement("b");
      name.textContent = t(puzzlePackName(pack));
      var meta = document.createElement("small");
      meta.textContent = open
        ? t("{solved} of {total} solved", { solved: puzzleSolvedCount(pack), total: entry.puzzles.length })
        : t("Solve {n} in {pack} to open", { n: PUZZLE_PACK_UNLOCK, pack: t(puzzlePackName(pack - 1)) });
      head.appendChild(name);
      head.appendChild(meta);
      section.appendChild(head);

      var grid = document.createElement("div");
      grid.className = "puzzle-grid";
      grid.setAttribute("role", "list");
      entry.puzzles.forEach(function (puzzle, index) {
        var playable = puzzleOpen(pack, index);
        var button = document.createElement("button");
        button.type = "button";
        button.className = "puzzle-cell" + (stars[index] ? " solved" : "") + (playable ? "" : " locked");
        button.disabled = !playable;
        button.setAttribute("role", "listitem");
        button.setAttribute("aria-label", puzzleTitle(pack, index) + ", " +
          (playable ? tn(stars[index], "{n} star", "{n} stars") : t("locked")));
        var number = document.createElement("span");
        number.textContent = index + 1;
        var glyphs = document.createElement("small");
        glyphs.className = "puzzle-stars";
        glyphs.textContent = playable ? "★★★".slice(0, stars[index]) + "☆☆☆".slice(stars[index]) : "—";
        button.appendChild(number);
        button.appendChild(glyphs);
        button.addEventListener("click", function () {
          sound.unlock();
          startPuzzle(pack, index);
        });
        grid.appendChild(button);
      });
      section.appendChild(grid);
      els.puzzlePacks.appendChild(section);
    });
  }

  /* ---------- settings ---------- */

  function setToggle(button, on) {
    if (!button) return;
    button.setAttribute("aria-checked", on ? "true" : "false");
  }

  function applySettings() {
    setToggle(els.soundToggle, !state.muted);
    setToggle(els.hapticsToggle, state.haptics);
    setToggle(els.motionToggle, state.reducedMotion);
    setToggle(els.colorToggle, state.colorAid);
    applyMotionPreference();
    document.documentElement.classList.toggle("color-aid", state.colorAid);
  }

  function applyMotionPreference() {
    var reduced = prefersReducedMotion();
    document.documentElement.classList.toggle("reduce-motion", reduced);
  }

  function openSettings(from) {
    applySettings();
    resetResetButton();
    openLayer("settings", from);
  }

  function closeSettings() {
    closeLayer("title");
  }

  function setMuted(value) {
    state.muted = !!value;
    writeValue(STORE.muted, state.muted ? "1" : "0");
    applyMute();
    applySettings();
    if (!state.muted) {
      sound.unlock();
      sound.tap();
    }
  }

  function toggleHaptics() {
    state.haptics = !state.haptics;
    writeValue(STORE.haptics, state.haptics ? "1" : "0");
    applySettings();
    if (state.haptics) haptic(18);
    sound.tap();
  }

  function toggleMotion() {
    state.reducedMotion = !state.reducedMotion;
    writeValue(STORE.reducedMotion, state.reducedMotion ? "1" : "0");
    applySettings();
    sound.tap();
  }

  function toggleColorAid() {
    state.colorAid = !state.colorAid;
    writeValue(STORE.colorAid, state.colorAid ? "1" : "0");
    applySettings();
    sound.tap();
  }

  function renderLanguages() {
    if (!els.langSelect || !I18N) return;
    els.langSelect.innerHTML = "";
    Object.keys(I18N.languages).forEach(function (code) {
      var option = document.createElement("option");
      option.value = code;
      option.textContent = I18N.languages[code];
      if (code === I18N.lang) option.selected = true;
      els.langSelect.appendChild(option);
    });
  }

  // Switching language swaps the word list, so the page reloads. A board in
  // progress was dealt for the old language's letters and dictionary, so it
  // is dropped; progress, stars and stats are shared by every language.
  function changeLanguage(code) {
    if (!I18N || code === I18N.lang || !I18N.languages[code]) return;
    clearSave();
    writeValue(LANG_KEY, code);
    state.resetting = true;
    writeStats();
    writeJson(STORE.journal, Array.from(state.journal));
    try { window.location.reload(); } catch (error) { /* reload manually */ }
  }

  function resetResetButton() {
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
    state.resetArmed = false;
    if (!els.resetBtn) return;
    els.resetBtn.classList.remove("armed");
    els.resetBtn.textContent = t("Reset all progress");
  }

  function armReset() {
    if (!state.resetArmed) {
      state.resetArmed = true;
      els.resetBtn.classList.add("armed");
      els.resetBtn.textContent = t("Tap again to erase everything");
      sound.invalid();
      haptic(24);
      resetTimer = setTimeout(resetResetButton, 4200);
      return;
    }
    resetResetButton();
    Object.keys(STORE).forEach(function (key) { removeValue(STORE[key]); });
    if (I18N) {
      Object.keys(I18N.languages).forEach(function (code) {
        removeValue("wordmote.journal." + code);
        removeValue("wordmote.puzzles." + code);
      });
    }
    state.resetting = true;
    state.savedRun = null;
    state.best = 0;
    state.bestLevel = 0;
    state.stars = {};
    state.stats = sanitizeStats({});
    state.achievements = {};
    try { window.location.reload(); } catch (error) { /* reload manually */ }
  }

  /* ---------- daily ---------- */

  function openDaily(from) {
    renderDaily();
    openLayer("daily", from);
  }

  function renderDaily() {
    var key = localDateKey();
    var spec = dailySpec(key);
    var done = isDailyComplete();
    var saved = state.savedRun;
    var canResume = !!saved && saved.mode === "daily" && saved.date === key && !done;

    els.dailyEyebrow.textContent = t("Daily") + " · " + dateLabel(key) + " · #" + puzzleNumber(key);
    els.dailyTitle.textContent = done ? t("Daily complete") : t("Today's puzzle");
    els.dailyNote.textContent = done
      ? t("You cleared today's board. A practice run will not change your streak.")
      : (canResume ? t("Your board is waiting where you left it.") : t("A fresh 6×6 board built offline from today's date.")) +
        " " + t("Goal: {goal} · {n} moves.", { goal: summaryForSpec(spec), n: spec.moves });

    var streak = liveStreak();
    els.dailyStats.innerHTML = "";
    els.dailyStats.appendChild(addStatCell(format(streak), t("day streak")));
    els.dailyStats.appendChild(addStatCell(format(state.stats.dailyCompleted), t("dailies done")));
    els.dailyStats.appendChild(addStatCell(done ? format(state.stats.dailyBest) : "—", t("today's best")));

    // The shield forgives one missed day a week; say whether it is armed.
    var ready = shieldReady(key);
    var atRisk = streak > 0 && state.stats.lastDaily !== key && state.stats.lastDaily !== previousDateKey(key);
    els.dailyShield.classList.toggle("used", !ready);
    els.dailyShield.textContent = atRisk
      ? t("🛡 Your shield is covering yesterday. Play today to keep your {n}-day streak.", { n: streak })
      : ready
        ? t("🛡 Streak shield ready: miss one day this week and your streak survives.")
        : t("🛡 Shield used this week. It recharges on Monday.");

    els.dailyPlayBtn.textContent = canResume ? t("Resume daily") : done ? t("Practice again") : t("Play daily");
    els.dailyPlayBtn.dataset.resume = canResume ? "1" : "0";
  }

  function closeDaily() {
    closeLayer("title");
  }

  function playDaily() {
    var key = localDateKey();
    var saved = state.savedRun;
    if (saved && saved.mode === "daily" && saved.date === key && !isDailyComplete()) {
      if (resumeSavedRun()) return;
    }
    startDaily();
  }

  function resumeRun() {
    if (state.savedRun) {
      sound.unlock();
      if (resumeSavedRun()) return;
    }
    startGame();
  }

  function showLevelIntro() {
    if (els.introLevel) els.introLevel.textContent = levelLabel();
    els.levelIntro.classList.remove("show");
    void els.levelIntro.offsetWidth;
    els.levelIntro.classList.add("show");
  }

  function showToast(message, duration) {
    els.toast.textContent = message;
    els.toast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove("show");
    }, duration || 1500);
  }

  /* ---------- back handling ---------- */

  function handleBack() {
    if (els.meaning && !els.meaning.classList.contains("hidden")) {
      hideMeaning();
      return;
    }
    if (!els.howScreen.classList.contains("hidden")) {
      closeHow();
      return;
    }
    if (state.armed || state.powerPick) {
      disarmPower();
      return;
    }
    if (state.screen === "intro") {
      dismissIntro();
      return;
    }
    if (state.screen === "levels") {
      closeLevels();
      return;
    }
    if (state.screen === "daily") {
      closeDaily();
      return;
    }
    if (state.screen === "modes") {
      closeModes();
      return;
    }
    if (state.screen === "puzzles") {
      closePuzzles();
      return;
    }
    if (state.screen === "puzzledone") {
      playNextPuzzle();
      return;
    }
    if (state.screen === "puzzlestuck") {
      if (state.puzzleHistory.length) undoPuzzle();
      else quitToTitle();
      return;
    }
    if (state.screen === "journal") {
      closeJournal();
      return;
    }
    if (state.screen === "stats") {
      closeStats();
      return;
    }
    if (state.screen === "settings") {
      closeSettings();
      return;
    }
    if (state.screen === "paused") {
      resumeGame();
      return;
    }
    if (state.screen === "playing") {
      pauseGame();
      return;
    }
    if (state.screen === "levelcomplete") {
      nextLevel();
      return;
    }
    if (state.screen === "gameover") {
      quitToTitle();
      return;
    }
    if (state.screen === "title") {
      if (window.AndroidBridge && window.AndroidBridge.exit) window.AndroidBridge.exit();
    }
  }

  function pauseFromSystem() {
    if (state.screen === "playing" && !state.busy) pauseGame();
    else stopClock();
  }

  /* ---------- static text ---------- */

  // HTML holds the English text. Elements marked data-i18n are translated in
  // place; data-i18n-html keeps inline markup; data-i18n-aria translates the
  // aria-label and title attributes.
  function translatePage() {
    if (!I18N || I18N.lang === "en") return;
    document.documentElement.lang = I18N.lang;
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n]"), function (node) {
      node.textContent = t(node.textContent.trim().replace(/\s+/g, " "));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n-html]"), function (node) {
      node.innerHTML = t(node.innerHTML.trim().replace(/\s+/g, " "));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-i18n-aria]"), function (node) {
      var label = node.getAttribute("aria-label");
      if (label) node.setAttribute("aria-label", t(label));
      var title = node.getAttribute("title");
      if (title) node.setAttribute("title", t(title));
    });
  }

  /* ---------- events ---------- */

  // Word chips anywhere (ticker, scorecard, journal) open their meaning.
  function onWordChip(event) {
    var chip = event.target.closest ? event.target.closest("[data-word]") : null;
    if (!chip) return;
    event.stopPropagation();
    sound.tap();
    showMeaning(chip.dataset.word, chip);
  }

  function bindEvents() {
    els.playBtn.addEventListener("click", function () {
      sound.unlock();
      startGame();
    });
    if (els.continueBtn) els.continueBtn.addEventListener("click", resumeRun);
    els.dailyBtn.addEventListener("click", function () { sound.unlock(); openDaily("title"); });
    els.modesBtn.addEventListener("click", function () { sound.unlock(); openModes("title"); });
    els.statsBtn.addEventListener("click", function () { openStats("title"); });
    els.settingsBtn.addEventListener("click", function () { openSettings("title"); });
    els.dailyCloseBtn.addEventListener("click", closeDaily);
    els.statsCloseBtn.addEventListener("click", closeStats);
    els.settingsCloseBtn.addEventListener("click", closeSettings);
    els.modesCloseBtn.addEventListener("click", closeModes);
    els.weeklyPlayBtn.addEventListener("click", function () { sound.unlock(); playWeekly(); });
    els.zenPlayBtn.addEventListener("click", function () { sound.unlock(); playZen(); });
    els.timedPlayBtn.addEventListener("click", function () { sound.unlock(); startOpen("timed"); });
    els.puzzlePlayBtn.addEventListener("click", function () { sound.unlock(); openPuzzles("modes"); });
    els.puzzlesCloseBtn.addEventListener("click", closePuzzles);
    els.puzzleUndoBtn.addEventListener("click", undoPuzzle);
    els.puzzleResetBtn.addEventListener("click", resetPuzzle);
    els.puzzleHintBtn.addEventListener("click", puzzleHint);
    els.pdNextBtn.addEventListener("click", playNextPuzzle);
    els.pdListBtn.addEventListener("click", leavePuzzleForList);
    els.pdQuitBtn.addEventListener("click", quitToTitle);
    els.psUndoBtn.addEventListener("click", undoPuzzle);
    els.psRestartBtn.addEventListener("click", function () {
      if (state.puzzleHistory.length) resetPuzzle();
      else restartMode();
    });
    els.psListBtn.addEventListener("click", leavePuzzleForList);
    els.journalBtn.addEventListener("click", openJournal);
    els.journalCloseBtn.addEventListener("click", closeJournal);
    els.dailyPlayBtn.addEventListener("click", function () { sound.unlock(); playDaily(); });
    els.soundToggle.addEventListener("click", function () { setMuted(!state.muted); });
    els.hapticsToggle.addEventListener("click", toggleHaptics);
    els.motionToggle.addEventListener("click", toggleMotion);
    els.colorToggle.addEventListener("click", toggleColorAid);
    if (els.langSelect) {
      els.langSelect.addEventListener("change", function () { changeLanguage(els.langSelect.value); });
    }
    els.resetBtn.addEventListener("click", armReset);
    els.pauseSettingsBtn.addEventListener("click", function () { openSettings("paused"); });
    els.howBtn.addEventListener("click", openHow);
    els.howCloseBtn.addEventListener("click", closeHow);
    els.pauseBtn.addEventListener("click", pauseGame);
    els.resumeBtn.addEventListener("click", resumeGame);
    els.restartBtn.addEventListener("click", restartLevel);
    els.quitBtn.addEventListener("click", quitToTitle);
    els.nextBtn.addEventListener("click", nextLevel);
    els.lcQuitBtn.addEventListener("click", quitToTitle);
    els.retryBtn.addEventListener("click", retryLevel);
    els.goHomeBtn.addEventListener("click", quitToTitle);
    els.lcShareBtn.addEventListener("click", shareResult);
    els.goShareBtn.addEventListener("click", shareResult);
    els.duelName.placeholder = t("Your name (optional)");
    els.duelName.setAttribute("aria-label", t("Your name (optional)"));
    els.duelName.addEventListener("focus", function () { els.overScreen.classList.add("typing"); });
    els.duelName.addEventListener("blur", function () { els.overScreen.classList.remove("typing"); });
    els.duelName.addEventListener("keydown", function (event) { if (event.key === "Enter") els.duelName.blur(); });
    // A second link opened in the same tab.
    window.addEventListener("hashchange", function () { window.location.reload(); });
    if (LINK.web) {
      els.goAppBtn.href = LINK.store("wordmote", "link");
      els.titleAppBtn.href = LINK.store("wordmote", "home");
      els.titleAppBtn.classList.remove("hidden");
      if (LINK.inApp) els.introAppBtn.href = LINK.open();
    }
    els.tutorSkip.addEventListener("click", skipTutor);
    els.hintBtn.addEventListener("click", useHint);
    els.shuffleBtn.addEventListener("click", useShuffle);
    els.hammerBtn.addEventListener("click", function () { armPower("hammer"); });
    els.wildBtn.addEventListener("click", function () { armPower("wild"); });
    els.swapBtn.addEventListener("click", function () { armPower("swap"); });
    if (els.powerClaimBtn) els.powerClaimBtn.addEventListener("click", claimPower);
    els.previewStartBtn.addEventListener("click", dismissIntro);
    els.introScreen.addEventListener("pointerdown", function (event) {
      if (event.target === els.introAppBtn) return;
      event.preventDefault();
      dismissIntro();
    });

    [els.ticker, els.lcWordList, els.journalList].forEach(function (list) {
      list.addEventListener("click", onWordChip);
    });
    els.meaning.addEventListener("click", hideMeaning);
    document.addEventListener("pointerdown", function (event) {
      if (els.meaning.classList.contains("hidden")) return;
      if (event.target.closest && event.target.closest("[data-word], #meaning")) return;
      hideMeaning();
    }, true);

    els.levelPill.addEventListener("click", function () {
      if (state.busy || state.screen !== "playing") return;
      openLevels();
    });
    els.levelsBtn.addEventListener("click", function () { openLevels("title"); });
    els.pauseMapBtn.addEventListener("click", function () {
      if (isPuzzle()) openPuzzles("paused");
      else openLevels("paused");
    });
    els.lcMapBtn.addEventListener("click", function () { openLevels("levelcomplete"); });
    els.goMapBtn.addEventListener("click", function () { openLevels("gameover"); });
    els.mapCloseBtn.addEventListener("click", closeLevels);
    els.mapPlayBtn.addEventListener("click", function () { jumpToLevel(unlockedLevel()); });

    els.soundBtn.addEventListener("click", function () {
      setMuted(!state.muted);
    });

    els.grid.addEventListener("pointerdown", onPointerDown);
    els.grid.addEventListener("pointermove", onPointerMove);
    els.grid.addEventListener("pointerup", onPointerUp);
    els.grid.addEventListener("pointercancel", onPointerUp);
    els.board.addEventListener("contextmenu", function (event) { event.preventDefault(); });

    window.addEventListener("resize", layout);
    window.addEventListener("orientationchange", function () { setTimeout(layout, 120); });

    if (window.ResizeObserver) {
      new ResizeObserver(layout).observe(els.stage);
    }

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) pauseFromSystem();
    });

    window.addEventListener("beforeunload", function () {
      if (state.resetting) return;
      if (state.screen === "playing" && !state.busy) saveRun(true);
      if (isCampaign()) state.best = Math.max(state.best, state.totalScore);
      writeValue(STORE.best, state.best);
      writeStats();
      writeJson(STORE.journal, Array.from(state.journal));
    });
  }

  function boot() {
    if (state.savedRun && state.savedRun.mode === "daily" && state.savedRun.date !== localDateKey()) {
      clearSave();
    }
    if (state.savedRun && state.savedRun.mode === "weekly" && state.savedRun.date !== weekKey()) {
      clearSave();
    }
    translatePage();
    renderLanguages();
    applySettings();
    applyMute();
    checkAchievements(true);
    updateBestLabels();
    bindEvents();
    setScreen("title");
    layout();
    setTimeout(layout, 60);
    if (LINK.challenge) startOpen("timed", LINK.challenge);
    else if (LINK.broken) showToast(t("This link doesn't work. Ask for it again."), 3000);
  }

  window.Wordmote = {
    handleBack: handleBack,
    pauseFromSystem: pauseFromSystem,
    _state: state,
    _spec: levelSpec,
    _goalFor: goalFor,
    _summary: goalSummary,
    _weeklySpec: weeklySpec,
    _puzzleSpec: function (pack, index) { return PUZZLES ? puzzleSpec(pack, index) : null; },
    _startPuzzle: startPuzzle,
    _puzzles: function () { return PUZZLES; },
    _shareText: shareText,
    _lookupMeaning: lookupMeaning,
    _loadDefs: loadDefs,
    _weekKey: weekKey,
    _liveStreak: liveStreak
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
