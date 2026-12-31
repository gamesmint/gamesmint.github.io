/* ============================================================
   Wordmote — challenge links
   A player sends a friend the board they just played in Time Attack
   and the score to beat. The friend plays the same board in the
   browser (this same page, built by tools/build-web.js) or in the
   app. Everything travels in the link, after its "#": browsers never
   send that part to a server, so nothing is stored anywhere.
   Fields: v version, l language, s board seed, p points to beat,
   f sender's name. Loaded before i18n.js, because the board only
   works with its own language's word list.
   ============================================================ */
(function (root) {
  "use strict";

  var SITE = "https://gamesmint.github.io/wordmote/";
  var LANGS = ["en", "es", "de", "fr", "pt"];
  var NAME_MAX = 20;

  // The last four characters are a checksum, so a link that was cut short
  // says so instead of opening the wrong board.
  function checksum(text) {
    var hash = 2166136261;
    for (var i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    hash = ((hash >>> 16) ^ hash) & 65535;
    return hash.toString(16).padStart(4, "0");
  }

  function pack(data) {
    var bytes = new TextEncoder().encode(JSON.stringify(data));
    var text = btoa(String.fromCharCode.apply(null, bytes))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return text + checksum(text);
  }

  function unpack(text) {
    try {
      if (!/^[\w-]{8,1500}$/.test(text)) return null;
      var body = text.slice(0, -4);
      if (checksum(body) !== text.slice(-4)) return null;
      var raw = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
      var bytes = Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (error) {
      return null;
    }
  }

  // Names come from other people: no control or direction characters, one
  // line, 20 characters. They are only ever shown with textContent.
  function cleanName(value) {
    if (typeof value !== "string") return "";
    var text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, " ")
      .replace(/ +/g, " ").trim();
    return Array.from(text).slice(0, NAME_MAX).join("");
  }

  function whole(value, max) {
    return Number.isInteger(value) && value >= 0 && value <= max;
  }

  function read(text) {
    var data = unpack(text);
    if (!data || data.v !== 1 || LANGS.indexOf(data.l) < 0) return null;
    if (!whole(data.s, 4294967295) || !whole(data.p, 9999999) || !data.p) return null;
    return { lang: data.l, seed: data.s, score: data.p, by: cleanName(data.f) };
  }

  // The link this page was opened with: from the address in a browser, from
  // the Android shell inside the app (which hands each link over once).
  function opened() {
    try {
      if (root.AndroidBridge && root.AndroidBridge.link) {
        var text = root.AndroidBridge.link();
        if (text) return text;
      }
    } catch (error) { /* no shell */ }
    var hash = root.location ? root.location.hash : "";
    return hash.length > 8 ? hash.slice(1) : "";
  }

  var text = opened();
  var challenge = text ? read(text) : null;

  root.WMLink = {
    site: SITE,
    nameMax: NAME_MAX,
    // The browser version is a taste of the app; build-web.js marks it.
    web: !!root.document && root.document.documentElement.hasAttribute("data-web"),
    webLevels: 15,
    challenge: challenge,
    broken: !!text && !challenge,
    text: text,
    read: read,
    cleanName: cleanName,
    make: function (lang, seed, score, name) {
      var data = { v: 1, l: lang, s: seed, p: score };
      if (name) data.f = name;
      return SITE + "c/#" + pack(data);
    },
    // Chrome on Android opens the app with the same challenge if it is there,
    // and its Google Play page if it is not.
    inApp: !!challenge && !!root.navigator && /Android/.test(root.navigator.userAgent),
    open: function () {
      return "intent://play?c=" + text + "#Intent;scheme=wordmote;package=com.gamesmint.wordmote;" +
        "S.browser_fallback_url=" + encodeURIComponent(root.WMLink.store("wordmote", "open")) + ";end";
    },
    store: function (id, from) {
      return "https://play.google.com/store/apps/details?id=com.gamesmint." + id +
        "&referrer=" + encodeURIComponent("utm_source=wordmote&utm_medium=" + from);
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
