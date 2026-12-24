(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  const maxPlayers = 20;
  const bonuses = [3, 2, 1];
  const levels = ['Easy', 'Medium', 'Hard', 'Extreme'];
  const pick = items => items[Math.floor(Math.random() * items.length)];
  const claimed = new Set();
  let common, dictionary, clue;
  let players = [];
  let phase = 'loading';
  let round = 0;
  let level = 0;
  let misses = 0;
  let duration = 0;
  let deadline = 0;
  let roundStart = 0;
  let pausedAt = null;
  let disconnected = false;
  let voting = false;

  async function words(file) {
    const response = await fetch('../' + file + '.txt');
    if (!response.ok) throw new Error('Cannot load ' + file);
    return (await response.text()).match(/^[A-Z]+$/gm) || [];
  }

  async function load() {
    phase = 'loading';
    render();
    try {
      const [answers, guesses] = await Promise.all([words('answers'), words('guesses')]);
      if (!answers.length || !guesses.length) throw new Error('Empty dictionary');
      common = answers;
      dictionary = new Set([...guesses, ...answers]);
    } catch (error) {
      console.warn(error);
      phase = 'error';
      render();
      return;
    }
    lobby();
  }

  // Check the supply of familiar answers before offering a clue. Players can
  // also use any matching word in the larger guesses dictionary.
  function nextClue() {
    const first = pick('BCDFGLMPST');
    const last = pick('DELNRTY');
    const letter = pick('AEINOR');
    const size = pick([5, 6]);
    const rules = [
      [
        ['Starts with ' + first, w => w.startsWith(first)],
        ['Ends in ' + last, w => w.endsWith(last)],
        [size + ' letters', w => w.length === size],
        ['Contains ' + first, w => w.includes(first)]
      ],
      [
        [size + ' letters · ends in ' + last, w => w.length === size && w.endsWith(last)],
        [size + ' letters · starts with ' + first, w => w.length === size && w.startsWith(first)],
        ['6+ letters · no adjacent vowels', w => w.length >= 6 && !/[AEIOU]{2}/.test(w)],
        ['5+ letters · double letter', w => w.length >= 5 && /(.)\1/.test(w)]
      ],
      [
        ['Contains J, Q or Z', w => /[JQZ]/.test(w)],
        ['Contains both ' + first + ' and R', w => w.includes(first) && w.includes('R')],
        ['6 letters · no ' + letter, w => w.length === 6 && !w.includes(letter)],
        ['6+ letters · exactly two ' + letter + '’s', w => w.length >= 6 && w.split(letter).length === 3]
      ],
      [
        ['7 letters · no ' + letter, w => w.length === 7 && !w.includes(letter)],
        ['6 letters · starts with ' + first + ' · has ' + letter, w => w.length === 6 && w.startsWith(first) && w.includes(letter)],
        ['8 letters · 3 vowels', w => w.length === 8 && w.replace(/[^AEIOU]/g, '').length === 3],
        ['7+ letters · double letter', w => w.length >= 7 && /(.)\1/.test(w)],
        ['7 letters · ends in ' + last, w => w.length === 7 && w.endsWith(last)]
      ]
    ];
    const options = rules[level].filter(([title]) => title !== clue?.title);
    while (options.length) {
      const [title, matches] = options.splice(Math.floor(Math.random() * options.length), 1)[0];
      const examples = common.filter(matches);
      if (examples.length >= Math.max(10, active().length)) return { title, matches, examples };
    }
    return { title: 'Contains ' + letter, matches: w => w.includes(letter), examples: common.filter(w => w.includes(letter)) };
  }

  function active() {
    return players.filter(player => !player.out);
  }

  function clock(ms) {
    duration = ms;
    deadline = ms ? performance.now() + ms : 0;
    render();
  }

  function lobby() {
    phase = 'lobby';
    players = [];
    round = misses = 0;
    clue = null;
    clock(0);
    if (demo) ['Alex', 'Sam', 'Jo'].forEach(name => comment(name, 'join'));
  }

  function startRound() {
    phase = 'play';
    round++;
    level = Math.min(3, Math.floor(round / 2));
    claimed.clear();
    for (const player of active()) {
      player.word = '';
      player.safeOrder = 0;
      player.feedback = '';
    }
    clue = nextClue();
    if (!demo) window.reportAnswer?.(clue.examples.slice(0, 3).join(', '));
    if (demo) {
      $('player').replaceChildren(...active().map(player => new Option(player.name, player.name)));
      $('entry').value = '';
    }
    roundStart = performance.now();
    clock(Math.max(12, 40 - Math.floor(round / 2) * 5) * 1000);
  }

  function award(player, points, win) {
    player.points += points;
    // Neither word wins nor podium bonuses finish the session.
    if (!demo) window.sendScore(player.name, 'Word Knockout', points, win, false);
  }

  function resolveRound() {
    // Give everyone a fresh clue after a miss. Two empty rounds close an idle session.
    misses = claimed.size ? 0 : misses + 1;
    if (claimed.size) {
      for (const player of active()) {
        if (!player.word) player.out = round;
      }
    }
    phase = 'result';
    clock(4000);
  }

  function finish() {
    phase = 'final';
    // Each surviving player has one correct answer per completed scoring round.
    // Break simultaneous eliminations by total response time, then join order.
    players.sort((a, b) => b.points - a.points || a.elapsed - b.elapsed);
    if (players[0].points) {
      players.slice(0, 3).forEach((player, i) => award(player, bonuses[i], false));
    }
    clock(12000);
  }

  async function nextSession() {
    // Keep the standings visible until the stream decides whether to open a vote.
    clock(0);
    if (!demo && await window.wpBeforeNextSession?.(players.map(player => player.name))) return;
    lobby();
  }

  function tick() {
    if (pausedAt !== null || !deadline) return;
    const now = performance.now();
    if (now < deadline) return drawClock();
    if (phase === 'play' && now < deadline + 3000) {
      // Measure the grace period from the actual deadline, even on a throttled tab.
      phase = 'grace';
      duration = 3000;
      deadline += duration;
      render();
    } else if (phase === 'play' || phase === 'grace') resolveRound();
    else if (phase === 'final') nextSession();
    else if (phase === 'result' && (active().length === 1 || misses === 2)) finish();
    else startRound();
  }

  function comment(user, text) {
    if (pausedAt !== null) return;
    tick();
    const name = String(user || '').trim();
    const id = name.toLowerCase();
    const word = String(text || '').trim().toUpperCase();
    if (!id || !word) return;
    const player = players.find(p => p.id === id);
    if (phase === 'lobby') {
      if (word !== 'JOIN' || player || players.length >= maxPlayers) return;
      players.push({ id, name, points: 0, elapsed: 0, seat: players.length });
      if (players.length === 2) clock(30000);
      else if (players.length === maxPlayers && deadline - performance.now() > 3000) clock(3000);
      else if (players.length === maxPlayers) render();
      else renderRoster();
      return;
    }
    if (!['play', 'grace'].includes(phase) || word === 'JOIN' || !player || player.out || player.word) return;
    if (!/^[A-Z]+$/.test(word) || !dictionary.has(word)) player.feedback = 'Try again';
    else if (!clue.matches(word)) player.feedback = 'No match';
    else if (claimed.has(word)) player.feedback = 'Taken!';
    else {
      claimed.add(word);
      player.word = word;
      player.safeOrder = claimed.size;
      player.elapsed += performance.now() - roundStart;
      award(player, 1, true);
      if (demo) $('player').value = active().find(p => !p.word)?.name || '';
    }
    const row = $('seat-' + player.seat);
    updateFighter(row, player);
    if (player.word) {
      row.classList.add('scored');
      if (claimed.size === active().length) return resolveRound();
      updateSafeCount();
      positionFighters();
    }
  }

  window.liveKeepSymbols = true;
  // The timed lobby, every round and the final standings share one session.
  window.wpSessionActive = () => deadline !== 0;
  window.onLiveComment = (user, text) => {
    if (!demo) comment(user, text);
  };

  // The relay stops forwarding chat during votes. Exclude pauses from tie times too.
  function updatePause() {
    if (demo || (disconnected || voting) === (pausedAt !== null)) return;
    if (pausedAt === null) pausedAt = performance.now();
    else {
      const gap = performance.now() - pausedAt;
      if (deadline) deadline += gap;
      roundStart += gap;
      pausedAt = null;
    }
    render();
  }

  window.addEventListener('wp_live_connection', event => {
    disconnected = !event.detail;
    updatePause();
  });
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== 'wp_voting') return;
    voting = !!event.data.active;
    updatePause();
  });

  function drawClock() {
    const visible = deadline && pausedAt === null;
    $('timer').hidden = !visible;
    if (!visible) return;
    const left = Math.max(0, deadline - performance.now());
    const caption = phase === 'lobby' ? 'Starts in ' : phase === 'final' ? 'New lobby in ' :
      phase === 'result' ? (active().length === 1 || misses === 2 ? 'Results in ' : 'Next round in ') : '';
    $('time').textContent = caption + Math.ceil(left / 1000) + 's';
    $('fill').style.transform = 'scaleX(' + left / duration + ')';
    $('timer').classList.toggle('urgent', phase === 'grace' || (phase === 'play' && left <= 5000));
  }

  function span(cls, text) {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    return el;
  }

  const fighters = ['cat', 'bear', 'bunny', 'bird', 'frog'];
  const colors = ['#ffbe59', '#a2dfff', '#ffacce', '#ffea72', '#8feda2'];
  const gloves = ['#ff465c', '#4e91ff', '#ac69ff', '#06caad'];

  function addFighter(row, player) {
    const seat = player.seat;
    row.id = 'seat-' + seat;
    const fighter = $('fighter').content.cloneNode(true);
    fighter.querySelector('.ears').setAttribute('href', '#' + fighters[seat % fighters.length]);
    row.style.setProperty('--gloves', gloves[seat % gloves.length]);
    row.style.setProperty('--player', colors[(seat + Math.floor(seat / fighters.length)) % colors.length]);
    row.style.setProperty('--offset', -(seat * 137) + 'ms');
    row.prepend(fighter);
    row.append(span('points', ''), span('status', ''));
    updateFighter(row, player);
  }

  function updateFighter(row, player) {
    row.className = player.out ? 'out' : player.word ? 'safe' : player.feedback ? 'retry' : '';
    row.classList.toggle('long-word', phase === 'result' && player.word.length > 7);
    row.querySelector('.points').textContent = player.points;
    row.querySelector('.status').textContent = player.out ? 'Out' : player.word ?
      (phase === 'result' ? player.word : '✓ Safe') : player.feedback;
  }

  function updateSafeCount() {
    $('count').textContent = claimed.size + ' / ' + active().length + ' safe';
  }

  // Give each fighter a moving patch of canvas. Fill the ropes in answer
  // order so a safe fighter never gets displaced by a later answer.
  const ring = $('players');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let positions = [];
  let frame;
  let lastFrame;
  let movementTime = 0;

  function positionFighters() {
    if (!positions.length) return;
    const width = ring.clientWidth - 2 * parseFloat(getComputedStyle(ring).paddingLeft);
    const height = ring.clientHeight - 16;
    const count = positions.length;
    const wide = width > height * 1.4;
    // Even columns keep both sides balanced when everyone gets through.
    const columns = count <= 4 || (!wide && count <= 6) ? 2 : wide && count > 12 ? 6 : 4;
    const rows = Math.ceil(count / columns);
    const step = height / rows;
    const w = Math.min(width / columns * .81, step * 1.5, width * .30);
    const h = Math.min(step * .91, w * 1.13);
    const lanes = Array.from({ length: rows }, (_, i) => ({
      y: (i + .5) * step, left: 0, right: width, moving: 0
    }));
    const order = lanes.slice().sort((a, b) => Math.abs(a.y - height / 2) - Math.abs(b.y - height / 2));
    ring.style.setProperty('--seat-width', w + 'px');
    ring.style.setProperty('--seat-height', h + 'px');
    ring.style.setProperty('--seat-font', Math.max(12, Math.min(w * .18, h * .23, 26)) + 'px');
    ring.classList.toggle('compact', h < 75);
    ring.classList.toggle('reveal', phase === 'result');

    const safe = positions.filter(item => item.player.word);
    safe.sort((a, b) => a.player.safeOrder - b.player.safeOrder);
    for (const item of safe) {
      const index = item.player.safeOrder - 1;
      const lane = order[Math.floor(index / 2) % rows];
      const left = index % 2 === 0;
      item.x = left ? lane.left + w / 2 : lane.right - w / 2;
      item.y = lane.y;
      item.dx = item.dy = item.sway = 0;
      if (left) lane.left += w;
      else lane.right -= w;
    }

    // Prefer the most open lanes, breaking ties toward the middle.
    const moving = positions.filter(item => !item.player.word);
    // When the ropes leave a clear strip down the middle, let the last
    // few fighters roam through it instead of staying in an empty corner.
    const center = moving.length && moving.length <= rows && safe.length <= rows * 2;
    const open = center ? moving.map((_, i) => ({
      left: w, right: width - w, y: (i + .5) * height / moving.length, moving: 0
    })) : order;
    const space = lane => lane.right - lane.left - lane.moving * w;
    for (let i = 0; i < moving.length; i++) {
      const lane = open.reduce((a, b) => space(a) >= space(b) ? a : b);
      lane.moving++;
    }
    // Keep most of the free space at the edges. Fighters in each lane
    // sidestep together, with independent footwork in the gaps.
    const spots = [];
    for (const lane of open) {
      if (!lane.moving) continue;
      const spare = space(lane);
      const stride = w + spare * .35 / lane.moving;
      for (let i = 0; i < lane.moving; i++) {
        spots.push({
          x: (lane.left + lane.right) / 2 + (i - (lane.moving - 1) / 2) * stride,
          y: lane.y,
          sway: spare * .22,
          dx: (stride - w) * .45,
          dy: ((center ? height / moving.length : step) - h) * .36
        });
      }
    }
    // Retain nearby spots first so a single score doesn't shuffle the field.
    const distance = (item, spot) => Math.hypot(item.x - spot.x, item.y - spot.y);
    for (const item of moving) {
      const nearest = item.x === undefined ? spots[0] :
        spots.reduce((a, b) => distance(item, a) <= distance(item, b) ? a : b);
      Object.assign(item, nearest);
      spots.splice(spots.indexOf(nearest), 1);
    }
    cancelAnimationFrame(frame);
    lastFrame = performance.now();
    moveFighters(lastFrame);
  }

  function moveFighters(now) {
    const elapsed = Math.max(0, Math.min(64, now - lastFrame));
    lastFrame = now;
    const moving = !reduceMotion.matches && pausedAt === null && (phase === 'play' || phase === 'grace');
    if (moving) movementTime += elapsed / 1000;
    const blend = reduceMotion.matches ? 1 : 1 - Math.exp(-elapsed / 115);
    let settling = false;
    for (const item of positions) {
      const seed = item.player.seat;
      const x = item.x + item.sway * Math.sin(movementTime * 1.6 + item.y * .03)
        + item.dx * Math.sin(movementTime * 2.1 + seed * 2.4);
      const y = item.y + item.dy * Math.cos(movementTime * 1.45 + seed * 3.7);
      const travel = item.left === undefined ? Infinity : Math.abs(x - item.left) + Math.abs(y - item.top);
      if (travel === 0) continue;
      if (item.left !== undefined && travel > .5 && !reduceMotion.matches) {
        settling = true;
        item.left += (x - item.left) * blend;
        item.top += (y - item.top) * blend;
      } else {
        item.left = x;
        item.top = y;
      }
      item.row.style.transform = 'translate(' + item.left + 'px,' + item.top + 'px) translate(-50%, -50%)';
    }
    if (moving || settling) frame = requestAnimationFrame(moveFighters);
  }

  new ResizeObserver(positionFighters).observe(ring);
  reduceMotion.addEventListener('change', positionFighters);

  function renderRoster() {
    const waiting = !round;
    const final = phase === 'final';
    const podium = final && players[0].points > 0;
    const list = $('players');
    const visible = final ? players : players.filter(p => !p.out || p.out === round);
    $('rosterTitle').textContent = waiting ? 'Players' : final ? 'Final standings' :
      visible.length === 2 ? 'Final two' : 'In the ring';
    if (waiting) $('count').textContent = players.length + ' / ' + maxPlayers;
    else if (final) $('count').textContent = 'Total points';
    else if (phase === 'result') $('count').textContent = active().length + ' left';
    else updateSafeCount();
    document.body.classList.toggle('match', !waiting && !final);
    // Preserve positions through pauses, the grace period and the answer reveal.
    if (!waiting && !final && list.dataset.round === String(round)) {
      if (phase === 'result') {
        for (const { row, player } of positions) updateFighter(row, player);
      }
      positionFighters();
      return;
    }
    cancelAnimationFrame(frame);
    positions = [];
    list.className = waiting ? 'waiting' : final ? 'standings' : 'fighters';
    list.dataset.round = waiting || final ? '' : round;
    list.replaceChildren();
    for (let i = 0; i < (waiting ? maxPlayers : visible.length); i++) {
      const p = visible[i];
      const row = document.createElement('li');
      if (!p) {
        row.className = 'open';
        row.append(span('slot', i + 1));
      } else {
        // Keep suffixes visible so similar handles remain distinguishable on phones.
        const chars = Array.from(p.name);
        const name = span('name', '');
        name.append(span('prefix', chars.slice(0, -2).join('')), chars.slice(-2).join(''));
        name.title = p.name;
        if (final) {
          const bonus = podium && bonuses[i];
          row.append(span('place', bonus ? ['🥇', '🥈', '🥉'][i] : i + 1), name);
          if (bonus) row.append(span('bonus', '+' + bonus));
          row.append(span('points', p.points));
        } else if (waiting) {
          const badge = span('badge', Array.from(p.name)[0].toUpperCase());
          badge.style.setProperty('--player', ['#ff9287', '#75d5ff', '#ffc859', '#7be0b3', '#e5a4ff'][p.seat % 5]);
          row.append(badge, name);
        } else {
          row.append(name);
          addFighter(row, p);
          positions.push({ row, player: p });
        }
      }
      list.append(row);
    }
    positionFighters();
  }

  function render() {
    const waiting = phase === 'lobby';
    const playing = phase === 'play' || phase === 'grace';
    const paused = pausedAt !== null;
    let label, headline, detail;
    if (phase === 'error') {
      label = 'Dictionary unavailable';
      headline = 'Couldn’t load words';
      detail = 'Check your connection and try again.';
    } else if (phase === 'loading') {
      headline = 'Loading words…';
    } else if (paused) {
      label = 'Timer paused';
      headline = voting ? 'Voting in progress' : 'Reconnecting to chat…';
      detail = 'Play resumes automatically.';
    } else if (waiting) {
      label = demo ? 'Demo · No scores saved' : 'TikTok Live';
      headline = 'Lobby full';
      detail = players.length < 2 ? 'Waiting for at least 2 players' : 'Match the clue each round to stay in.';
    } else if (phase === 'final') {
      label = players[0].points ? 'Knockout champion' : 'Session over';
      headline = players[0].points ? players[0].name : 'No words scored';
      detail = players[0].points ? 'Ties go to the fastest total answer time.' : 'No bonuses this time.';
    } else if (phase === 'result') {
      label = 'Round ' + round + ' complete';
      headline = misses ? 'No matches' : active().length === 1 ? 'Last player standing!' : active().length + ' players safe';
      detail = misses ? (misses === 1 ? 'Everyone gets another clue.' : 'Two empty rounds. Session over.') :
        'One possible answer was ' + pick(clue.examples) + '.';
    } else {
      label = 'Round ' + round + ' · ' + levels[level];
      headline = clue.title;
      detail = phase === 'grace' ? 'Stream delay · Still accepting answers!' : 'No repeats this round · Retry until safe';
    }
    $('label').textContent = label || '';
    $('headline').textContent = headline;
    if (playing && !paused) {
      // Treat individual clue letters like the tiles on the Word Party menu.
      $('headline').replaceChildren(...headline.split(/(\b[A-Z]\b)/).map((part, i) =>
        i % 2 ? span('letter', part) : part));
    }
    if (waiting && !paused && players.length < maxPlayers) {
      $('headline').replaceChildren('Comment ', $('join').content.cloneNode(true), ' to play');
    }
    $('detail').textContent = detail || '';
    $('retry').hidden = phase !== 'error';
    $('preview').hidden = window !== window.parent || (!demo && !waiting);
    $('sandbox').hidden = !demo || !(waiting || playing);
    if (demo) {
      $('player').hidden = waiting;
      $('entry').placeholder = waiting ? 'Player name' : 'Enter a word';
      $('submit').textContent = waiting ? 'Join' : 'Guess';
      $('start').hidden = !waiting || players.length < 2;
    }
    renderRoster();
    drawClock();
  }

  $('preview').href = demo ? './' : '?demo=1';
  $('preview').textContent = demo ? 'Exit demo' : 'Try a demo';
  $('retry').onclick = load;
  $('start').onclick = () => {
    if (demo && phase === 'lobby' && players.length >= 2) startRound();
  };
  $('sandbox').onsubmit = event => {
    event.preventDefault();
    if (!demo) return;
    const input = $('entry');
    if (phase === 'lobby') comment(input.value, 'join');
    else comment($('player').value, input.value);
    input.value = '';
    input.focus();
  };
  setInterval(tick, 100);
  load();
})();
