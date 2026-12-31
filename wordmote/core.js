/*
 * Wordmote — board engine.
 * Pure logic, no DOM. Shared by the game and the Node balancing script.
 *
 * Board size and letter mix are set with configure() before generating or
 * scanning a board, so one engine can drive 5x5 early levels and 6x6 later
 * ones. Special tiles:
 *   - wild:   matches any letter (letter is stored as "?")
 *   - bonus:  doubles the points of any word it is part of
 *   - stone:  immovable, is not a letter, and breaks when a word clears
 *             next to it
 *   - ice:    a letter frozen in place for one match: the first word through
 *             it melts the ice and the letter stays
 *   - lock:   a letter that cannot be swapped, but still spells words and
 *             clears normally (gravity still moves it)
 *   - bomb:   a letter that also clears its whole row when its word clears
 *
 * A "mirror" configuration also reads every line right-to-left and
 * bottom-to-top.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WordCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var DEFAULT_ROWS = 6;
  var DEFAULT_COLS = 6;
  var MIN_LEN = 3;
  var MAX_LEN = 6;
  var ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  // Rough English letter frequency, scaled to integer weights.
  var FREQUENCY = {
    A: 82, B: 15, C: 28, D: 43, E: 127, F: 22, G: 20, H: 61, I: 70,
    J: 2, K: 8, L: 40, M: 24, N: 67, O: 75, P: 19, Q: 1, R: 60,
    S: 63, T: 91, U: 28, V: 10, W: 24, X: 2, Y: 20, Z: 1
  };

  function scaled(overrides) {
    var weights = {};
    Object.keys(FREQUENCY).forEach(function (letter) {
      var factor = overrides[letter] == null ? 1 : overrides[letter];
      weights[letter] = Math.max(0, FREQUENCY[letter] * factor);
    });
    return weights;
  }

  // easy   - no rare letters, extra vowels
  // normal - plain English
  // hard   - more rare letters, slightly fewer vowels
  // expert - noticeably rare-letter heavy
  var MIX_OVERRIDES = {
    easy: {
      J: 0, Q: 0, X: 0, Z: 0,
      A: 1.4, E: 1.35, I: 1.4, O: 1.35, U: 1.3,
      T: 1.05, N: 1.05, S: 1.05, R: 1.05, L: 1.05
    },
    normal: {},
    hard: {
      J: 2.6, Q: 1.6, X: 2.8, Z: 2.2,
      A: 0.95, E: 0.95, I: 0.95, O: 0.95, U: 0.95
    },
    expert: {
      J: 4.5, Q: 2, X: 4.5, Z: 3.5,
      B: 1.2, F: 1.2, H: 1.12, K: 1.6, V: 1.45, W: 1.35, Y: 1.35,
      A: 0.9, E: 0.9, I: 0.9, O: 0.9, U: 0.88
    }
  };

  var MIX_WEIGHTS = {
    easy: scaled(MIX_OVERRIDES.easy),
    normal: FREQUENCY,
    hard: scaled(MIX_OVERRIDES.hard),
    expert: scaled(MIX_OVERRIDES.expert)
  };

  function buildBag(weights) {
    var bag = [];
    Object.keys(weights).forEach(function (letter) {
      var count = Math.max(0, Math.round(weights[letter]));
      for (var i = 0; i < count; i++) bag.push(letter);
    });
    return bag;
  }

  var BAGS = {
    easy: buildBag(MIX_WEIGHTS.easy),
    normal: buildBag(MIX_WEIGHTS.normal),
    hard: buildBag(MIX_WEIGHTS.hard),
    expert: buildBag(MIX_WEIGHTS.expert)
  };

  /**
   * Swap in a language's own letter frequencies. The mix overrides (fewer
   * rare letters on easy boards, more on expert ones) are applied on top, so
   * a German board gets German letters at every difficulty.
   */
  function setLetterWeights(weights) {
    if (!weights) return;
    var base = {};
    Object.keys(FREQUENCY).forEach(function (letter) {
      var value = Number(weights[letter]);
      base[letter] = Number.isFinite(value) && value >= 0 ? value : 0;
    });
    Object.keys(MIX_OVERRIDES).forEach(function (mix) {
      var overrides = MIX_OVERRIDES[mix];
      var scaledWeights = {};
      Object.keys(base).forEach(function (letter) {
        var factor = overrides[letter] == null ? 1 : overrides[letter];
        // Foreign alphabets lean on letters English treats as rare (Z in
        // German, J in Spanish). When such a letter is common in this
        // language, easy boards keep half of it and hard boards only get a
        // small extra nudge instead of the full rare-letter multiplier.
        if (base[letter] > 12) {
          if (factor === 0) factor = 0.5;
          else if (factor > 1) factor = 1 + (factor - 1) * 0.25;
        }
        scaledWeights[letter] = Math.max(0, base[letter] * factor);
      });
      BAGS[mix] = buildBag(scaledWeights);
    });
    cfg.bag = BAGS[cfg.mix];
  }

  var cfg = {
    rows: DEFAULT_ROWS,
    cols: DEFAULT_COLS,
    mix: "normal",
    mirror: false,
    bag: BAGS.normal
  };

  /**
   * Set the shape and letter mix for every following engine call.
   * Returns the new config so callers can read the clamped values back.
   */
  function configure(options) {
    options = options || {};
    cfg.rows = clampInt(options.rows, 4, 8, DEFAULT_ROWS);
    cfg.cols = clampInt(options.cols, 4, 8, cfg.rows);
    cfg.mix = BAGS[options.mix] ? options.mix : "normal";
    cfg.bag = BAGS[cfg.mix];
    cfg.mirror = !!options.mirror;
    return { rows: cfg.rows, cols: cfg.cols, mix: cfg.mix, mirror: cfg.mirror };
  }

  function clampInt(value, min, max, fallback) {
    var number = parseInt(value, 10);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  function dimensions() {
    return { rows: cfg.rows, cols: cfg.cols, mix: cfg.mix, mirror: cfg.mirror };
  }

  var idCounter = 1;

  function makeTile(letter) {
    return { id: idCounter++, letter: letter };
  }

  function makeWild() {
    return { id: idCounter++, letter: "?", wild: true };
  }

  function makeBonus(letter) {
    return { id: idCounter++, letter: letter, bonus: 2 };
  }

  function makeStone() {
    return { id: idCounter++, letter: "", stone: true };
  }

  function resetIds() {
    idCounter = 1;
  }

  function makeRng(seed) {
    var a = (seed >>> 0) || 0x9e3779b9;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pickLetter(rng) {
    return cfg.bag[Math.floor(rng() * cfg.bag.length)];
  }

  function randomBoard(rng) {
    var board = [];
    for (var r = 0; r < cfg.rows; r++) {
      var row = [];
      for (var c = 0; c < cfg.cols; c++) row.push(makeTile(pickLetter(rng)));
      board.push(row);
    }
    return board;
  }

  /* ---------- wildcard-aware word scanning ---------- */

  // Prefix sets let a wildcard search stop early instead of trying all 26
  // letters at every position. Cached per dictionary.
  var prefixDict = null;
  var prefixSet = null;

  function prefixesFor(dict) {
    if (dict === prefixDict && prefixSet) return prefixSet;
    prefixSet = new Set();
    dict.forEach(function (word) {
      var limit = Math.min(word.length, MAX_LEN);
      for (var i = 1; i <= limit; i++) prefixSet.add(word.slice(0, i));
    });
    prefixDict = dict;
    return prefixSet;
  }

  /** Return the first dictionary word matching the pattern, or null. */
  function matchWord(letters, dict, prefixes) {
    var hasWild = false;
    for (var i = 0; i < letters.length; i++) {
      if (letters[i] == null) { hasWild = true; break; }
    }

    if (!hasWild) {
      var joined = letters.join("");
      return dict.has(joined) ? joined : null;
    }

    var result = null;

    function search(index, word) {
      if (result) return;
      if (index === letters.length) {
        if (dict.has(word)) result = word;
        return;
      }
      var letter = letters[index];
      if (letter != null) {
        var next = word + letter;
        if (prefixes.has(next)) search(index + 1, next);
        return;
      }
      for (var k = 0; k < ALPHABET.length; k++) {
        var candidate = word + ALPHABET[k];
        if (prefixes.has(candidate)) search(index + 1, candidate);
      }
    }

    search(0, "");
    return result;
  }

  function cellRefs(start, count, horizontal, fixed) {
    var refs = [];
    for (var i = 0; i < count; i++) {
      if (horizontal) refs.push({ r: fixed, c: start + i });
      else refs.push({ r: start + i, c: fixed });
    }
    return refs;
  }

  /**
   * Find every word in the given rows and columns. A swap can only change
   * words on the lines it touches, so findMoves() passes just those lines.
   * Words fully contained inside a longer word on the same line are dropped,
   * so "SCAT" does not also report "CAT". Stones block a line; wildcards
   * stand in for any letter.
   */
  function collectWords(board, dict, rowIndexes, colIndexes) {
    var found = [];
    var prefixes = prefixesFor(dict);

    function scanLine(getCell, start, maxLength, horizontal, fixed) {
      var letters = [];
      var cells = [];
      for (var len = 1; len <= MAX_LEN && len <= maxLength; len++) {
        var cell = getCell(start + len - 1);
        if (!cell || cell.stone) break;
        letters.push(cell.wild ? null : cell.letter);
        cells.push(horizontal ? { r: fixed, c: start + len - 1 } : { r: start + len - 1, c: fixed });
        if (len < MIN_LEN) continue;
        var word = matchWord(letters, dict, prefixes);
        if (word) {
          found.push({
            word: word,
            dir: horizontal ? "h" : "v",
            cells: cells.slice()
          });
        } else if (cfg.mirror) {
          // Mirror boards also read the line backwards. A word that reads
          // both ways is reported once, forwards.
          var reversed = matchWord(letters.slice().reverse(), dict, prefixes);
          if (reversed) {
            found.push({
              word: reversed,
              dir: horizontal ? "h" : "v",
              reverse: true,
              cells: cells.slice().reverse()
            });
          }
        }
      }
    }

    for (var i = 0; i < rowIndexes.length; i++) {
      (function (row) {
        for (var start = 0; start < cfg.cols; start++) {
          scanLine(function (index) { return board[row][index]; }, start,
            cfg.cols - start, true, row);
        }
      })(rowIndexes[i]);
    }

    for (var k = 0; k < colIndexes.length; k++) {
      (function (column) {
        for (var start = 0; start < cfg.rows; start++) {
          scanLine(function (index) { return board[index][column]; }, start,
            cfg.rows - start, false, column);
        }
      })(colIndexes[k]);
    }

    return dropContainedWords(board, found);
  }

  function allIndexes(count) {
    var list = [];
    for (var i = 0; i < count; i++) list.push(i);
    return list;
  }

  function findWords(board, dict) {
    return collectWords(board, dict, allIndexes(cfg.rows), allIndexes(cfg.cols));
  }

  function dropContainedWords(board, found) {
    if (found.length < 2) return found;

    found.sort(function (a, b) { return b.cells.length - a.cells.length; });

    var kept = [];
    for (var i = 0; i < found.length; i++) {
      var candidate = found[i];
      var ids = {};
      candidate.cells.forEach(function (p) {
        ids[board[p.r][p.c].id] = true;
      });
      var contained = false;
      for (var k = 0; k < kept.length; k++) {
        var all = true;
        for (var j = 0; j < candidate.cells.length; j++) {
          var p = candidate.cells[j];
          if (!kept[k].ids[board[p.r][p.c].id]) { all = false; break; }
        }
        if (all) { contained = true; break; }
      }
      if (!contained) {
        candidate.ids = ids;
        kept.push(candidate);
      }
    }
    return kept;
  }

  function swapCells(board, a, b) {
    var tmp = board[a.r][a.c];
    board[a.r][a.c] = board[b.r][b.c];
    board[b.r][b.c] = tmp;
  }

  /** Stones, locked letters and frozen (iced) letters cannot be swapped. */
  function isFixed(cell) {
    return !cell || !!cell.stone || !!cell.lock || !!cell.ice;
  }

  /** Every adjacent swap that creates at least one word. Fixed tiles never move. */
  function findMoves(board, dict) {
    var moves = [];
    for (var r = 0; r < cfg.rows; r++) {
      for (var c = 0; c < cfg.cols; c++) {
        var cell = board[r][c];
        if (isFixed(cell)) continue;

        if (c + 1 < cfg.cols) {
          var right = board[r][c + 1];
          if (!isFixed(right)) {
            var a = { r: r, c: c };
            var b = { r: r, c: c + 1 };
            swapCells(board, a, b);
            var words = collectWords(board, dict, [r], [c, c + 1]);
            swapCells(board, a, b);
            if (words.length) moves.push({ a: a, b: b, words: words });
          }
        }
        if (r + 1 < cfg.rows) {
          var down = board[r + 1][c];
          if (!isFixed(down)) {
            var a2 = { r: r, c: c };
            var b2 = { r: r + 1, c: c };
            swapCells(board, a2, b2);
            var words2 = collectWords(board, dict, [r, r + 1], [c]);
            swapCells(board, a2, b2);
            if (words2.length) moves.push({ a: a2, b: b2, words: words2 });
          }
        }
      }
    }
    return moves;
  }

  function shuffle(list, rng) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function allPositions() {
    var list = [];
    for (var r = 0; r < cfg.rows; r++) {
      for (var c = 0; c < cfg.cols; c++) list.push({ r: r, c: c });
    }
    return list;
  }

  /** Turn a few random tiles into wilds, bonus tiles, stones and blockers. */
  function placeSpecials(board, rng, options) {
    var wilds = Math.max(0, options.wilds || 0);
    // Matches game.js: mirror deals hold one wildcard at most, or the deal
    // can almost never be cleaned of ready-made words.
    if (cfg.mirror) wilds = Math.min(wilds, 1);
    var bonus = Math.max(0, options.bonus || 0);
    var stones = Math.max(0, options.stones || 0);
    var ice = Math.max(0, options.ice || 0);
    var locks = Math.max(0, options.locks || 0);
    var bombs = Math.max(0, options.bombs || 0);
    var room = cfg.rows * cfg.cols - 9;
    stones = Math.min(stones, Math.max(0, room));
    wilds = Math.min(wilds, cfg.rows * cfg.cols - stones);
    bonus = Math.min(bonus, cfg.rows * cfg.cols - stones - wilds);

    var positions = shuffle(allPositions(), rng);
    var index = 0;

    // Two wildcards within two cells of each other in a line spell a word
    // with almost any letter, so the deal could never be cleaned. Keep them
    // apart; on a crowded board, fall back to any free spot.
    var wildSpots = [];
    function crowdsWild(pos) {
      return wildSpots.some(function (o) {
        return (o.r === pos.r && Math.abs(o.c - pos.c) <= 2) ||
          (o.c === pos.c && Math.abs(o.r - pos.r) <= 2);
      });
    }
    for (var w = 0; w < wilds; w++) {
      var pickAt = -1;
      for (var scan = index; scan < positions.length; scan++) {
        if (!crowdsWild(positions[scan])) { pickAt = scan; break; }
      }
      if (pickAt < 0) pickAt = index;
      if (pickAt >= positions.length) break;
      var wildPos = positions[pickAt];
      positions[pickAt] = positions[index];
      positions[index++] = wildPos;
      var wildTile = board[wildPos.r][wildPos.c];
      if (wildTile && !wildTile.stone) {
        board[wildPos.r][wildPos.c] = makeWild();
        wildSpots.push(wildPos);
      }
    }

    for (var b = 0; b < bonus; b++) {
      var bonusPos = positions[index++];
      var bonusTile = board[bonusPos.r][bonusPos.c];
      if (bonusTile && !bonusTile.stone) {
        board[bonusPos.r][bonusPos.c] = makeBonus(bonusTile.letter);
      }
    }

    for (var s = 0; s < stones; s++) {
      var stonePos = positions[index++];
      if (!stonePos) break;
      board[stonePos.r][stonePos.c] = makeStone();
    }

    // Ice, locks and bombs sit on plain letters only, so a tile never
    // carries two special rules at once.
    function plainSpot() {
      while (index < positions.length) {
        var spot = positions[index++];
        var tile = board[spot.r][spot.c];
        if (tile && !tile.stone && !tile.wild && !tile.bonus) return tile;
      }
      return null;
    }
    var t;
    for (var i = 0; i < ice; i++) { t = plainSpot(); if (t) t.ice = 1; }
    for (var k = 0; k < locks; k++) { t = plainSpot(); if (t) t.lock = true; }
    for (var b2 = 0; b2 < bombs; b2++) { t = plainSpot(); if (t) t.bomb = true; }
  }

  /** Replace one letter in the first word found, to break accidental words. */
  function breakWords(board, dict, rng) {
    for (var guard = 0; guard < 80; guard++) {
      var found = findWords(board, dict);
      if (!found.length) return true;
      var cells = found[0].cells;
      var pick = cells[Math.floor(rng() * cells.length)];
      board[pick.r][pick.c] = makeTile(pickLetter(rng));
    }
    return !findWords(board, dict).length;
  }

  /**
   * Wildcards can turn an otherwise clean board into a word. Keep the
   * wildcards by replacing a normal letter inside such a word instead; only
   * fall back to replacing the wildcard itself if nothing else is available.
   */
  function cleanWildWords(board, dict, rng) {
    // Mirror boards read every line both ways, so they need more passes.
    var passes = cfg.mirror ? 80 : 40;
    for (var guard = 0; guard < passes; guard++) {
      var found = findWords(board, dict);
      if (!found.length) return true;

      // Change a random plain letter of the first word that has one, so a
      // stubborn word does not get the same cell rerolled every time.
      var pick = null;
      for (var i = 0; i < found.length && !pick; i++) {
        var plain = found[i].cells.filter(function (p) {
          var cell = board[p.r][p.c];
          return cell && !cell.wild && !cell.stone;
        });
        if (plain.length) pick = plain[Math.floor(rng() * plain.length)];
      }
      // No plain letter to swap means the deal is rejected rather than
      // removing one of the level's special tiles.
      if (!pick) return false;
      // A bonus tile keeps its bonus and only gets a new letter.
      var old = board[pick.r][pick.c];
      board[pick.r][pick.c] = old.bonus ? makeBonus(pickLetter(rng)) : makeTile(pickLetter(rng));
    }
    return !findWords(board, dict).length;
  }

  /**
   * Build a board with no words already on it and at least `minMoves`
   * available swaps. A random deal nearly always contains a short word, so
   * each word is broken up by replacing one of its letters before the board
   * is accepted.
   *
   * options: minMoves, attempts, wilds, bonus, stones, requireLong
   */
  function makeBoard(dict, rng, options) {
    options = options || {};
    var minMoves = options.minMoves == null ? 2 : options.minMoves;
    var attempts = options.attempts == null ? 400 : options.attempts;
    var best = null;
    var bestMoveCount = -1;

    for (var i = 0; i < attempts; i++) {
      var board = randomBoard(rng);
      if (!breakWords(board, dict, rng)) continue;

      placeSpecials(board, rng, options);

      // A wildcard can turn a line into a word by itself, so clean up again.
      if (!cleanWildWords(board, dict, rng)) continue;

      var moves = findMoves(board, dict);
      if (moves.length < minMoves) {
        if (moves.length > bestMoveCount) {
          best = board;
          bestMoveCount = moves.length;
        }
        continue;
      }

      if (options.requireLong) {
        var hasLong = moves.some(function (move) {
          return move.words.some(function (word) { return word.word.length >= 5; });
        });
        if (!hasLong) {
          if (moves.length > bestMoveCount) {
            best = board;
            bestMoveCount = moves.length;
          }
          continue;
        }
      }

      return board;
    }

    return best || randomBoard(rng);
  }

  function clearCells(board, cells) {
    cells.forEach(function (p) {
      board[p.r][p.c] = null;
    });
  }

  /**
   * Compact columns downward and fill the top with fresh tiles.
   * Stones are fixed obstacles: letters fall and refill only in the gap
   * above each stone, and the stone itself never moves.
   */
  function collapse(board, rng, settleDict, options) {
    var noRefill = !!(options && options.noRefill);
    var spawned = [];
    for (var c = 0; c < cfg.cols; c++) {
      var bottom = cfg.rows - 1;
      while (bottom >= 0) {
        var bottomCell = board[bottom][c];
        if (bottomCell && bottomCell.stone) {
          bottom--;
          continue;
        }

        var top = bottom;
        while (top > 0) {
          var above = board[top - 1][c];
          if (above && above.stone) break;
          top--;
        }

        var write = bottom;
        for (var r = bottom; r >= top; r--) {
          var cell = board[r][c];
          if (!cell) continue;
          if (write !== r) {
            board[write][c] = cell;
            board[r][c] = null;
          }
          write--;
        }

        // Puzzle boards never refill: the gap above the fallen letters
        // stays empty, and an empty cell ends a word like a stone does.
        while (noRefill && write >= top) board[write--][c] = null;

        while (write >= top) {
          var tile = makeTile(pickLetter(rng));
          board[write][c] = tile;
          spawned.push({ tile: tile, r: write, c: c });
          write--;
        }

        bottom = top - 1;
      }
    }
    if (settleDict) settleSpawns(board, rng, settleDict, spawned);
    return spawned;
  }

  /**
   * Reroll freshly dropped letters that complete a word, so a long cascade
   * winds down instead of running on for a dozen steps. Letters that merely
   * shifted down are left alone: they can still finish a word.
   */
  function settleSpawns(board, rng, dict, spawned) {
    if (!spawned.length) return;
    var fresh = {};
    spawned.forEach(function (s) { fresh[s.r + "," + s.c] = s; });
    for (var guard = 0; guard < 40; guard++) {
      var hit = null;
      var found = findWords(board, dict);
      for (var i = 0; i < found.length && !hit; i++) {
        var cells = found[i].cells.filter(function (p) { return fresh[p.r + "," + p.c]; });
        if (cells.length) hit = cells[Math.floor(rng() * cells.length)];
      }
      if (!hit) return;
      var spawn = fresh[hit.r + "," + hit.c];
      spawn.tile.letter = pickLetter(rng);
    }
  }

  /** Unique stones orthogonally adjacent to any of the cleared cells. */
  function adjacentStones(board, cells) {
    var seen = {};
    var stones = [];
    var deltas = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    cells.forEach(function (p) {
      deltas.forEach(function (delta) {
        var r = p.r + delta[0];
        var c = p.c + delta[1];
        if (r < 0 || c < 0 || r >= cfg.rows || c >= cfg.cols) return;
        var cell = board[r][c];
        if (!cell || !cell.stone) return;
        var key = r + ":" + c;
        if (seen[key]) return;
        seen[key] = true;
        stones.push({ r: r, c: c, cell: cell });
      });
    });
    return stones;
  }

  function countStones(board) {
    var total = 0;
    board.forEach(function (row) {
      row.forEach(function (cell) {
        if (cell && cell.stone) total++;
      });
    });
    return total;
  }

  function wordScore(length) {
    if (length <= 2) return 0;
    if (length === 3) return 30;
    if (length === 4) return 60;
    if (length === 5) return 100;
    return 160;
  }

  /** Points for one word, including any x2 bonus tiles it covers. */
  function wordPoints(word, board) {
    var points = wordScore(word.word.length);
    if (board && word.cells) {
      word.cells.forEach(function (p) {
        var cell = board[p.r] && board[p.r][p.c];
        if (cell && cell.bonus) points *= cell.bonus;
      });
    }
    return points;
  }

  function scoreWords(words, multiplier, board) {
    var total = 0;
    words.forEach(function (word) { total += wordPoints(word, board); });
    return Math.round(total * (multiplier || 1));
  }

  /**
   * The closest almost-word on the given lines: a 3-6 letter stretch that
   * would spell a word if one letter were different. Prefers stretches that
   * touch one of the `focus` cells, then longer words. Returns
   * { word, cells, missing } where missing is the index of the wrong letter
   * in word order, or null.
   */
  function nearMiss(board, dict, rowIndexes, colIndexes, focus) {
    var prefixes = prefixesFor(dict);
    var focusKeys = {};
    (focus || []).forEach(function (p) { focusKeys[p.r + ":" + p.c] = true; });
    var best = null;

    function consider(letters, cells) {
      var touches = cells.some(function (p) { return focusKeys[p.r + ":" + p.c]; });
      for (var i = 0; i < letters.length; i++) {
        if (letters[i] == null) continue;
        var probe = letters.slice();
        probe[i] = null;
        var word = matchWord(probe, dict, prefixes);
        if (!word || word === letters.join("")) continue;
        var score = (touches ? 100 : 0) + word.length;
        if (!best || score > best.score) {
          best = { score: score, word: word, cells: cells.slice(), missing: i };
        }
        return;
      }
    }

    function scan(getCell, length, horizontal, fixed) {
      for (var start = 0; start < length; start++) {
        var letters = [];
        var cells = [];
        for (var len = 1; len <= MAX_LEN && start + len <= length; len++) {
          var cell = getCell(start + len - 1);
          if (!cell || cell.stone) break;
          letters.push(cell.wild ? null : cell.letter);
          cells.push(horizontal ? { r: fixed, c: start + len - 1 } : { r: start + len - 1, c: fixed });
          if (len < MIN_LEN) continue;
          consider(letters, cells);
          if (cfg.mirror) consider(letters.slice().reverse(), cells.slice().reverse());
        }
      }
    }

    rowIndexes.forEach(function (row) {
      scan(function (i) { return board[row][i]; }, cfg.cols, true, row);
    });
    colIndexes.forEach(function (column) {
      scan(function (i) { return board[i][column]; }, cfg.rows, false, column);
    });
    if (!best) return null;
    return { word: best.word, cells: best.cells, missing: best.missing };
  }

  function isAdjacent(a, b) {
    return Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;
  }

  /* ---------- puzzle boards: no refill, exact rules, solver ---------- */

  function cloneBoard(board) {
    return board.map(function (row) {
      return row.map(function (cell) { return cell ? Object.assign({}, cell) : null; });
    });
  }

  /**
   * Clear one step of words exactly as game.js resolveWords() does: a bomb
   * in a word sweeps its row, an iced letter in a word melts and stays
   * (unless a bomb sweeps its row), and every stone beside a cleared cell, or
   * in a swept row, breaks. Returns the number of stones broken.
   */
  function clearStep(board, words) {
    var seen = {};
    var wordCells = [];
    var rows = {};
    words.forEach(function (word) {
      word.cells.forEach(function (p) {
        var key = p.r + ":" + p.c;
        if (seen[key]) return;
        seen[key] = true;
        wordCells.push({ r: p.r, c: p.c });
        var cell = board[p.r][p.c];
        if (cell && cell.bomb) rows[p.r] = true;
      });
    });
    var extra = [];
    var sweptStones = [];
    Object.keys(rows).forEach(function (key) {
      var r = Number(key);
      for (var c = 0; c < cfg.cols; c++) {
        var cell = board[r][c];
        if (!cell) continue;
        if (cell.stone) sweptStones.push({ r: r, c: c });
        else if (!seen[r + ":" + c]) extra.push({ r: r, c: c });
      }
    });
    var touched = wordCells.concat(extra);
    var stones = adjacentStones(board, touched);
    sweptStones.forEach(function (s) {
      if (!stones.some(function (o) { return o.r === s.r && o.c === s.c; })) stones.push(s);
    });
    touched.forEach(function (p) {
      var cell = board[p.r][p.c];
      if (!cell) return;
      if (cell.ice && !rows[p.r]) cell.ice = 0;
      else board[p.r][p.c] = null;
    });
    var broken = 0;
    stones.forEach(function (s) {
      if (board[s.r][s.c] && board[s.r][s.c].stone) {
        board[s.r][s.c] = null;
        broken++;
      }
    });
    return broken;
  }

  /**
   * Play one swap on a no-refill puzzle board, cascades included, without
   * touching the original. Returns null when the swap spells nothing, else
   * { board, stones (broken), words (list of spelled words), chain }.
   */
  function playPuzzleMove(board, dict, a, b) {
    if (!isAdjacent(a, b)) return null;
    if (isFixed(board[a.r][a.c]) || isFixed(board[b.r][b.c])) return null;
    var next = cloneBoard(board);
    swapCells(next, a, b);
    var rows = a.r === b.r ? [a.r] : [a.r, b.r];
    var cols = a.c === b.c ? [a.c] : [a.c, b.c];
    var words = collectWords(next, dict, rows, cols);
    if (!words.length) return null;
    var result = { board: next, stones: 0, words: [], chain: 0 };
    while (words.length) {
      result.chain++;
      words.forEach(function (w) { result.words.push(w.word); });
      result.stones += clearStep(next, words);
      collapse(next, null, null, { noRefill: true });
      words = findWords(next, dict);
    }
    return result;
  }

  function moveKey(move) {
    return move.a.r + "" + move.a.c + (move.a.r === move.b.r ? "h" : "v");
  }

  /**
   * Search a puzzle board for ways to break every stone within `depth`
   * swaps. Options:
   *   first:     stop at the first solution (for hints)
   *   nodeLimit: give up (aborted: true) after this many positions
   * Returns { depth, line, solutions, sequences, firstMoves } where line is
   * one shortest solution as [{a, b}], or null when there is none.
   */
  function solvePuzzle(board, dict, maxDepth, options) {
    options = options || {};
    var nodeLimit = options.nodeLimit || 200000;
    var nodes = 0;
    if (!countStones(board)) return { depth: 0, line: [], solutions: 1, sequences: 1, firstMoves: {} };

    function search(current, depth, path, stats) {
      if (++nodes > nodeLimit) return;
      var moves = findMoves(current, dict);
      for (var i = 0; i < moves.length; i++) {
        var move = moves[i];
        var played = playPuzzleMove(current, dict, move.a, move.b);
        if (!played) continue;
        if (depth === 1) stats.sequences++;
        var line = path.concat([{ a: move.a, b: move.b }]);
        if (!countStones(played.board)) {
          stats.solutions++;
          if (!stats.line) stats.line = line;
          stats.firstMoves[moveKey(line[0])] = true;
          if (options.first) return;
          continue;
        }
        if (depth > 1) {
          search(played.board, depth - 1, line, stats);
          if (options.first && stats.line) return;
        }
      }
    }

    for (var depth = 1; depth <= maxDepth; depth++) {
      var stats = { line: null, solutions: 0, sequences: 0, firstMoves: {} };
      search(board, depth, [], stats);
      if (nodes > nodeLimit) return { depth: -1, line: null, aborted: true };
      // Deepening one swap at a time means the first depth with a win is
      // the shortest solution, and its counts cover that length only.
      if (stats.line) {
        stats.depth = depth;
        return stats;
      }
    }
    return { depth: -1, line: null };
  }

  return {
    DEFAULT_ROWS: DEFAULT_ROWS,
    DEFAULT_COLS: DEFAULT_COLS,
    MIN_LEN: MIN_LEN,
    MAX_LEN: MAX_LEN,
    MIXES: ["easy", "normal", "hard", "expert"],
    configure: configure,
    dimensions: dimensions,
    makeRng: makeRng,
    makeBoard: makeBoard,
    randomBoard: randomBoard,
    findWords: findWords,
    findMoves: findMoves,
    swapCells: swapCells,
    clearCells: clearCells,
    collapse: collapse,
    adjacentStones: adjacentStones,
    countStones: countStones,
    wordScore: wordScore,
    wordPoints: wordPoints,
    scoreWords: scoreWords,
    isAdjacent: isAdjacent,
    isFixed: isFixed,
    cloneBoard: cloneBoard,
    playPuzzleMove: playPuzzleMove,
    solvePuzzle: solvePuzzle,
    makeTile: makeTile,
    makeStone: makeStone,
    makeWild: makeWild,
    nearMiss: nearMiss,
    setLetterWeights: setLetterWeights,
    resetIds: resetIds,
    pickLetter: pickLetter
  };
});
