/*
  live-comments.js
  Add this to any game page to turn TikTok viewer comments into guesses.

  How it works:
  1. Connects to your relay on Render.
  2. For each comment, it types the comment into the game's text box
     and presses the game's Guess / Submit button.

  For games that need special handling, define this BEFORE this script:
    window.onLiveComment = function (user, text) { ...your game's code... };
*/
(function () {
  if (window.__liveCommentsLoaded) return;
  window.__liveCommentsLoaded = true;

  var RELAY = 'wss://tiktok-relay-7iss.onrender.com';
  var ws = null;
  var wait = 2000;
  var sessionVote = null;

  // ---- small status badge (green = connected, orange = connecting) ----
  var badge = document.createElement('div');
  badge.className = 'wp-live-status';
  badge.style.cssText =
    'position:fixed;left:calc(8px + env(safe-area-inset-left,0px));' +
    'bottom:calc(8px + env(safe-area-inset-bottom,0px));z-index:99999;padding:4px 10px;' +
    'border-radius:12px;font:12px sans-serif;color:#fff;background:#e67e22;' +
    'opacity:.85;pointer-events:none';
  badge.textContent = 'Live comments: connecting...';
  function addBadge() { document.body.appendChild(badge); }
  if (document.body) addBadge();
  else document.addEventListener('DOMContentLoaded', addBadge);

  function setBadge(ok) {
    badge.style.background = ok ? '#27ae60' : '#e67e22';
    badge.textContent = ok ? 'Live comments: connected' : 'Live comments: connecting...';
    window.dispatchEvent(new CustomEvent('wp_live_connection', { detail: ok }));
  }

  // ---- find the game's text box and submit button ----
  function visible(el) {
    return el && el.offsetParent !== null && !el.disabled;
  }

  function findInput() {
    var list = document.querySelectorAll(
      'input[type="text"], input:not([type]), input[type="search"], textarea'
    );
    for (var i = 0; i < list.length; i++) {
      if (visible(list[i])) return list[i];
    }
    return null;
  }

  function findButton() {
    var list = document.querySelectorAll('button');
    for (var i = 0; i < list.length; i++) {
      var t = (list[i].textContent || '').trim().toLowerCase();
      if (visible(list[i]) && /^(guess|submit|enter|send|go|check|ok|add)/.test(t)) {
        return list[i];
      }
    }
    return null;
  }

  function pressEnter(el) {
    ['keydown', 'keypress', 'keyup'].forEach(function (type) {
      el.dispatchEvent(
        new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })
      );
    });
  }

  // For games with no text box (they listen to the keyboard):
  // press each letter key, then Enter, one after another
  function typeOnKeyboard(text) {
    var letters = text.toUpperCase().replace(/[^A-Z]/g, '');
    if (!letters) return;
    var keys = letters.split('').concat(['Enter']);
    var target = document.body || document;
    keys.forEach(function (k, i) {
      setTimeout(function () {
        var isEnter = k === 'Enter';
        var code = isEnter ? 13 : k.charCodeAt(0);
        ['keydown', 'keyup'].forEach(function (type) {
          target.dispatchEvent(new KeyboardEvent(type, {
            key: isEnter ? 'Enter' : k.toLowerCase(),
            code: isEnter ? 'Enter' : 'Key' + k,
            keyCode: code,
            which: code,
            bubbles: true
          }));
        });
      }, i * 30);
    });
  }

  function handleComment(user, text) {
    text = String(text || '').trim();
    if (!window.liveKeepSymbols) {
      text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]/g, '');
    }
    if (!text) return;

    // Games with their own handler
    if (typeof window.onLiveComment === 'function') {
      window.onLiveComment(user, text);
      return;
    }

    // Your games already define submitGuess(word, name): use it
    if (typeof window.submitGuess === 'function') {
      window.submitGuess(text, user);
      return;
    }

    // Default: type it in and submit
    var input = findInput();
    if (!input) {
      typeOnKeyboard(text);
      return;
    }
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var btn = findButton();
    if (btn) btn.click();
    else pressEnter(input);
  }

  // ---- connection with automatic reconnect ----
  function connect() {
    try {
      ws = new WebSocket(RELAY);
    } catch (e) {
      setTimeout(connect, wait);
      return;
    }
    ws.onopen = function () {
      wait = 2000;
      setBadge(true);
    };
    ws.onmessage = function (e) {
      try {
        var d = JSON.parse(e.data);
        if (d.type === 'session_vote') {
          if (sessionVote && d.requestId === sessionVote.id) sessionVote.finish(d.opened === null ? null : d.opened === true);
          return;
        }
        handleComment(d.user, d.comment);
      } catch (err) { }
    };
    ws.onclose = function () {
      if (sessionVote) sessionVote.finish(null);
      setBadge(false);
      wait = Math.min(wait * 1.5, 15000);
      setTimeout(connect, wait);
    };
    ws.onerror = function () {
      try { ws.close(); } catch (e) { }
    };
  }
  // Elimination games request a vote only after their final standings have finished.
  window.requestSessionVote = function (game, players) {
    if (!ws || ws.readyState !== 1 || !Number.isInteger(window.wpLiveRound)) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var id = Date.now();
      var timeout = setTimeout(function () { finish(null); }, 15000);
      function finish(opened) {
        clearTimeout(timeout);
        sessionVote = null;
        resolve(opened);
      }
      sessionVote = { id: id, finish: finish };
      try {
        ws.send(JSON.stringify({ type: 'session_end', game: game, players: players, liveRound: window.wpLiveRound, requestId: id }));
      } catch (e) { finish(null); }
    });
  };
  // ---- send points to the relay (saved to the leaderboard) ----
  // Games with multiple wins per round can signal the end separately.
  window.sendScore = function (user, game, points, win, roundEnd) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({
        type: 'score', user: user, game: game, points: points, win: win === true,
        roundEnd: roundEnd, liveRound: window.wpLiveRound
      }));
    }
  };
  // ---- scoring: 5 for the first correct viewer, 2 (once per viewer) for a guess that fits ----
  // bonus: if the correct guess is the game's 1st or 2nd guess of the round, the winner gets 2 wins
  var scoredIn = {};
  var roundWon = false;
  var attempts = 0;
  var NO_BONUS = { 'Word Climb': 1 };
  window.__bonusWin = false;
  window.newRound = function () { scoredIn = {}; roundWon = false; attempts = 0; window.__bonusWin = false; };
  window.noteAttempt = function () { attempts++; };
  window.scoreWin = function (user, game, points) {
    attempts++;
    if (roundWon) return;
    roundWon = true;
    window.__bonusWin = !NO_BONUS[game] && attempts <= 2;
    user = String(user || '').trim();
    if (!user) return;
    window.sendScore(user, game, points, true);
    if (window.__bonusWin) window.sendScore(user, game, 0, true);
  };
  window.scoreGuess = function (user, game, isWin) {
    if (isWin) { window.scoreWin(user, game, 5); return; }
    attempts++;
    user = String(user || '').trim();
    if (!user) return;
    if (!scoredIn[user]) { scoredIn[user] = true; window.sendScore(user, game, 2); }
  };
  connect();
})();
