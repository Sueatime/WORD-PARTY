(function () {
  'use strict';

  const byId = id => document.getElementById(id);
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  const maxPlayers = 10;
  const joinTime = 30000;
  const answerTime = 20000;
  const wordPoints = 3;
  const bonuses = [30, 20, 10];
  const difficulties = ['Easy', 'Medium', 'Hard', 'Extreme', 'Impossible'];

  let players = [];
  let phase = 'lobby';
  let turn = -1;
  let round = 0;
  let word;
  let outcome;
  let attempt;
  let deadline = 0;
  let duration = 0;
  let disconnected = false;
  let voting = false;
  let pausedAt = null;
  let repeated = false;
  let lastTick;

  // Only keep the current level's recording decoded in memory.
  const clipSeconds = 3;
  let recordingLevel = -1;
  let levels, decks, recording, audio, cancelPlayback;
  let loadFailed = false;
  const synth = window.speechSynthesis;
  const picker = byId('voice');
  let voices = [];
  let selectedVoice, voicePreference;
  let needsGesture = false;

  function levelIndex() {
    return Math.min(Math.floor(Math.max(0, round - 1) / 2), difficulties.length - 1);
  }

  function updateVoices() {
    // Voices can arrive after the page loads. Preserve an explicit host choice.
    voices = synth.getVoices().filter(voice => /^en([-_]|$)/i.test(voice.lang));
    const preferred = voices.find(v => /natural|premium|enhanced|neural/i.test(v.name)) ||
      voices.find(v => /google us english/i.test(v.name)) ||
      voices.find(v => v.default) || voices.find(v => /^en[-_]US$/i.test(v.lang)) || voices[0];
    picker.replaceChildren(...voices.map(v => new Option(v.name, v.voiceURI)), new Option('Recorded voice', 'recording'));
    selectedVoice = voicePreference === 'recording' ? null :
      voices.find(v => v.voiceURI === voicePreference) || preferred;
    picker.value = selectedVoice?.voiceURI || 'recording';
    render();
    if (phase === 'prompt' && !cancelPlayback) playPrompt();
  }

  picker.onchange = () => {
    stopVoice();
    voicePreference = picker.value;
    selectedVoice = voices.find(v => v.voiceURI === picker.value);
    needsGesture = false;
    render();
  };

  function voiceReady() {
    return levels && (selectedVoice ? !needsGesture : recording && audio.state === 'running');
  }

  async function loadVoice() {
    const level = levelIndex();
    recordingLevel = level;
    recording = null;
    loadFailed = false;
    render();
    try {
      if (!levels) {
        const list = await fetch('words.txt');
        if (!list.ok) throw new Error('Missing word list');
        const words = await list.text();
        levels = words.trim().split(/\r?\n\s*\r?\n/).map(group =>
          group.split(/\r?\n/).map((line, i) => {
            const [text, part, definition] = line.split('|');
            return { text, part, definition, start: i * clipSeconds };
          })
        );
      }
      // Browser speech can start while the backup recording loads.
      render();
      if (phase === 'prompt') playPrompt();
      if (!audio) {
        audio = new AudioContext({ sampleRate: 16000 });
        audio.onstatechange = () => {
          render();
          if (phase === 'prompt') playPrompt();
        };
      }
      const response = await fetch('words-' + (level + 1) + '.mp3');
      if (!response.ok) throw new Error('Missing backup voice');
      const buffer = await audio.decodeAudioData(await response.arrayBuffer());
      if (level !== recordingLevel) return;
      if (Math.abs(buffer.duration - levels[level].length * clipSeconds) > 0.25) {
        throw new Error('Word list and recording differ in length');
      }
      recording = buffer;
    } catch (error) {
      if (level !== recordingLevel) return;
      console.warn(error);
      loadFailed = true;
    }
    render();
    if (phase === 'prompt') playPrompt();
  }

  function stopVoice() {
    if (cancelPlayback) cancelPlayback();
    cancelPlayback = null;
  }

  function speak(clip, done) {
    stopVoice();
    if (!voiceReady()) return;
    if (!selectedVoice) {
      const source = audio.createBufferSource();
      source.buffer = recording;
      source.connect(audio.destination);
      source.onended = () => {
        cancelPlayback = null;
        if (done) done();
      };
      cancelPlayback = () => {
        source.onended = null;
        source.stop();
      };
      source.start(0, clip.start, clipSeconds);
      return;
    }

    const utterance = new SpeechSynthesisUtterance('The word is ' + clip.text + '.');
    utterance.voice = selectedVoice;
    utterance.lang = selectedVoice.lang;
    utterance.rate = 0.85;
    // A stalled speech service must never start the clock on an unheard word.
    function fallback(event) {
      stopVoice();
      if (event?.error === 'not-allowed') {
        needsGesture = true;
      } else {
        selectedVoice = null;
        voicePreference = picker.value = 'recording';
        if (voiceReady()) speak(clip, done);
      }
      render();
    }
    const timeout = setTimeout(fallback, 5000);
    cancelPlayback = () => {
      clearTimeout(timeout);
      utterance.onend = utterance.onerror = null;
      synth.cancel();
    };
    utterance.onend = () => {
      clearTimeout(timeout);
      cancelPlayback = null;
      if (done) done();
    };
    utterance.onerror = fallback;
    try {
      synth.speak(utterance);
    } catch {
      fallback();
    }
  }

  function playPrompt() {
    if (!voiceReady() || cancelPlayback || pausedAt !== null) return;
    if (!word) {
      const level = levelIndex();
      if (!decks[level]?.length) decks[level] = levels[level].slice();
      const deck = decks[level];
      word = deck.splice(Math.floor(Math.random() * deck.length), 1)[0];
      if (!demo && window.reportAnswer) window.reportAnswer(word.text);
      render();
    }
    speak(word, () => {
      phase = 'answer';
      repeated = false;
      lastTick = 0;
      startClock(answerTime);
      render();
      if (demo) byId('entry').focus();
    });
  }

  byId('sound').onclick = async () => {
    if (loadFailed && !(levels && selectedVoice)) {
      loadVoice();
      return;
    }
    needsGesture = false;
    if (audio && audio.state === 'suspended') {
      const resume = audio.resume();
      if (!selectedVoice) await resume;
    }
    if (pausedAt !== null) return;
    render();
    if (phase === 'lobby') speak(levels[0].find(item => item.text === 'honey') || levels[0][0]);
    if (phase === 'prompt') playPrompt();
    if (phase === 'answer') speak(word);
  };

  // Short, quiet cues leave room for the voice and the host's microphone.
  function chime(notes, length) {
    if (audio?.state !== 'running') return;
    notes.forEach((frequency, i) => {
      const at = audio.currentTime + i * length;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.12, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, at + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + length);
    });
  }

  document.addEventListener('pointerdown', () => {
    if (audio?.state === 'suspended') audio.resume();
  });

  function startClock(ms) {
    duration = ms;
    deadline = ms ? performance.now() + ms : 0;
  }

  function drawClock() {
    const visible = deadline && phase !== 'result' && pausedAt === null;
    byId('clock').hidden = byId('track').hidden = !visible;
    if (!visible) return;
    const left = Math.max(0, deadline - performance.now());
    const prefix = phase === 'lobby' ? 'Starts in ' : phase === 'finished' ? 'New lobby in ' : '';
    byId('clock').textContent = prefix + Math.ceil(left / 1000) + 's';
    byId('fill').style.transform = 'scaleX(' + left / duration + ')';
    byId('stage').classList.toggle('urgent', phase === 'answer' && left <= 5000);
  }

  function tick() {
    if (pausedAt !== null || !deadline) return;
    if (performance.now() < deadline) {
      const left = deadline - performance.now();
      if (phase === 'answer' && !repeated && left <= answerTime / 2) {
        repeated = true;
        if (!cancelPlayback && left > 5000) speak(word);
      }
      const seconds = Math.ceil(left / 1000);
      if (phase === 'answer' && seconds <= 5 && seconds !== lastTick) {
        lastTick = seconds;
        if (!cancelPlayback) chime([seconds === 1 ? 1100 : 820], 0.09);
      }
      drawClock();
      return;
    }
    startClock(0);
    switch (phase) {
      case 'lobby':
        decks = [];
        nextTurn();
        break;
      case 'answer':
        resolveAnswer(null);
        break;
      case 'result':
        if (remaining() === 1) finish();
        else nextTurn();
        break;
      case 'finished':
        nextSession();
        break;
    }
  }

  function remaining() {
    return players.filter(player => !player.rank).length;
  }

  function nextIndex() {
    let i = turn;
    do {
      i = (i + 1) % players.length;
    } while (players[i].rank);
    return i;
  }

  function nextTurn() {
    stopVoice();
    const next = nextIndex();
    if (turn < 0 || next <= turn) round++;
    turn = next;
    phase = 'prompt';
    word = null;
    if (recordingLevel !== levelIndex()) loadVoice();
    else {
      render();
      playPrompt();
    }
  }

  function award(player, points, win = false) {
    player.points += points;
    // Only nextSession can request a vote, after the podium has finished.
    if (!demo) window.sendScore(player.name, 'Spelling Bee', points, win, false);
  }

  function resolveAnswer(answer) {
    stopVoice();
    const player = players[turn];
    phase = 'result';
    attempt = answer;
    if (answer === word.text) {
      player.streak++;
      award(player, wordPoints, true);
      outcome = 'Correct! +' + wordPoints + ' points · +1 win';
      chime([523, 659, 784], 0.13);
    } else {
      player.streak = 0;
      player.rank = remaining();
      outcome = answer === null ? 'Time’s up!' : 'Wrong spelling';
      chime(answer === null ? [440, 330, 220] : [330, 196], 0.18);
    }
    startClock(3000);
    render();
  }

  function finish() {
    phase = 'finished';
    const champion = players.find(player => !player.rank);
    champion.rank = 1;
    players.sort((a, b) => a.rank - b.rank);
    players.slice(0, 3).forEach((player, index) => award(player, bonuses[index]));
    chime([523, 659, 784, 1047], 0.19);
    startClock(12000);
    render();
  }

  async function nextSession() {
    // Keep the standings visible until the stream decides whether to open a vote.
    drawClock();
    if (!demo && await window.wpBeforeNextSession?.(players.map(player => player.name))) return;
    players = [];
    turn = -1;
    round = 0;
    phase = 'lobby';
    if (recordingLevel !== levelIndex()) loadVoice();
    else render();
  }

  function comment(user, text) {
    if (pausedAt !== null) return;
    tick(); // Enforce the deadline even between timer callbacks.
    const name = String(user || '').trim();
    const id = name.toLowerCase();
    const message = String(text || '').trim().toLowerCase();
    if (!id || !message) return;
    if (phase === 'lobby' && message === 'join') {
      if (players.length >= maxPlayers || players.some(player => player.id === id)) return;
      players.push({ name, id, points: 0, rank: 0, streak: 0 });
      if (players.length >= 2) startClock(joinTime);
      render();
    } else if (phase === 'answer' && players[turn].id === id && message !== 'join') {
      if (message === '!repeat') {
        speak(word);
        return;
      }
      resolveAnswer(message.replace(/[\s-]/g, ''));
    }
  }

  window.liveKeepSymbols = true;
  // The answer clock is off while the word loads or is spoken.
  window.wpSessionActive = () => phase === 'prompt' || deadline !== 0;
  window.onLiveComment = (user, text) => {
    if (!demo) comment(user, text);
  };

  // The relay stops forwarding chat during a vote. Freeze turns during outages too.
  function updatePause() {
    if (demo || (disconnected || voting) === (pausedAt !== null)) return;
    if (pausedAt === null) {
      pausedAt = performance.now();
      stopVoice();
    } else {
      if (deadline) deadline += performance.now() - pausedAt;
      pausedAt = null;
      if (phase === 'prompt') playPrompt();
      if (phase === 'answer' && voiceReady()) speak(word);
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

  function span(className, text) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    return el;
  }

  function reveal(element, text) {
    element.className = text.length > 10 ? 'reveal long' : 'reveal';
    element.replaceChildren(...Array.from(text, (letter, i) => {
      const tile = span('', letter);
      tile.style.setProperty('--i', i);
      return tile;
    }));
  }

  function renderRoster() {
    const lobby = phase === 'lobby';
    const final = phase === 'finished';
    const roster = byId('roster');
    byId('rosterTitle').textContent = final ? 'Final standings' : lobby ? 'Players' : 'Turn order';
    byId('count').textContent = final ? 'Total points' : lobby ? players.length + ' / 10' : remaining() + ' left';
    roster.classList.toggle('ranking', final);
    roster.replaceChildren();
    for (let i = 0; i < (lobby ? maxPlayers : players.length); i++) {
      const player = players[i];
      const row = document.createElement('li');
      const medal = final && ['🥇', '🥈', '🥉'][i];
      row.append(span(medal ? 'medal' : 'slot', medal || i + 1));
      row.append(span('name', player ? player.name : 'Open'));
      if (!player) row.className = 'empty';
      else if (!lobby) {
        if (!final && player.streak) {
          const streak = span('streak', '🔥' + player.streak);
          streak.setAttribute('aria-label', player.streak + ' correct in a row');
          row.append(streak);
        }
        if (final && bonuses[i]) row.append(span('bonus', '+' + bonuses[i] + ' bonus'));
        if (!final && player.rank) row.className = 'out';
        else if (!final && i === turn) row.className = 'active';
        row.append(span('points', player.points));
      }
      roster.append(row);
    }
  }

  function render() {
    const lobby = phase === 'lobby';
    const final = phase === 'finished';
    const player = players[turn];
    const playing = (phase === 'prompt' || phase === 'answer') && pausedAt === null;
    const result = phase === 'result' && pausedAt === null;
    const sound = byId('sound');
    const ready = voiceReady();
    const loaded = !!(levels && (selectedVoice || recording));
    const loadError = loadFailed && !loaded;
    picker.hidden = !lobby || !voices.length || pausedAt !== null;
    const stage = byId('stage');
    stage.className = playing ? 'playing' : '';
    sound.hidden = final || phase === 'result' || pausedAt !== null;
    sound.disabled = !loadError && (!loaded || (phase === 'prompt' && ready));
    sound.classList.toggle('primary', !!loadError || (loaded && !ready));
    byId('soundText').textContent = loadError ? 'Retry voice' : !loaded ? 'Loading voice…' :
      !ready ? 'Enable sound' : lobby ? 'Test voice' : phase === 'prompt' ? 'Speaking…' : 'Play again';
    byId('preview').hidden = !lobby || window !== window.parent;
    byId('preview').textContent = demo ? 'Exit demo' : 'Try a demo';
    byId('preview').href = demo ? './' : '?demo=1';
    byId('upNext').hidden = !playing;
    if (playing) byId('nextName').textContent = players[nextIndex()].name;
    byId('clue').hidden = !playing || !word;
    if (playing && word) {
      byId('wordInfo').textContent = word.part + ' · ' + word.text.length + ' letters';
      byId('meaning').textContent = word.definition;
      byId('blanks').replaceChildren(...Array.from(word.text, () => span('', '')));
    }

    let label, title, detail;
    if (pausedAt !== null) {
      label = 'Game paused';
      title = voting ? 'Voting in progress' : 'Reconnecting to chat…';
      detail = 'The timer is paused.';
    } else if (lobby) {
      label = demo ? 'Demo · No scores saved' : 'TikTok Live';
      title = 'Lobby full';
      detail = players.length < 2 ? 'Waiting for at least 2 players' :
        players.length < maxPlayers ? 'Each new player restarts the countdown' : 'All 10 players are in!';
      if (loadError) detail = 'Couldn’t load the voice. Tap retry.';
    } else if (final) {
      label = 'Spelling Bee champion';
      title = players[0].name;
      detail = players[0].points + ' points including the first-place bonus';
    } else if (phase === 'result') {
      stage.className = player.rank ? 'wrong' : 'correct';
      label = outcome;
      title = word.text.toUpperCase();
      detail = player.name + (player.rank ? ' is out' : ' · 🔥 ' + player.streak + ' in a row');
    } else {
      label = 'Round ' + round + ' · ' + difficulties[levelIndex()];
      title = player.name;
      detail = phase === 'answer' ? 'Spell in one comment · !repeat for audio' :
        loadError ? 'Voice unavailable. Tap retry.' : !loaded ? 'Loading voice…' :
        !ready ? 'Host, enable sound to begin' : 'Listen to the word…';
    }
    byId('label').textContent = label;
    const headline = byId('headline');
    const guess = byId('attempt');
    // Only show short spelling attempts, never arbitrary chat messages.
    guess.hidden = !(result && player.rank && attempt && /^[a-z]{1,18}$/.test(attempt));
    if (!guess.hidden) reveal(guess, attempt.toUpperCase());
    if (result) {
      reveal(headline, title);
    } else {
      headline.className = '';
      headline.textContent = title;
      if (lobby && players.length < maxPlayers && pausedAt === null) {
        headline.innerHTML = 'Comment <b>JOIN</b> to play';
      }
    }
    byId('detail').textContent = detail;
    renderRoster();
    drawClock();

    byId('demo').hidden = !demo || !((lobby && players.length < maxPlayers) || phase === 'answer');
    if (demo) {
      byId('demoLabel').textContent = lobby ? 'Add a player to simulate a join comment' : 'Demo answer for ' + player.name;
      byId('entry').placeholder = lobby ? 'Player name' : 'Type the word';
      byId('submit').textContent = lobby ? 'Join' : 'Spell';
    }
  }

  byId('demo').onsubmit = event => {
    event.preventDefault();
    if (!demo) return;
    const input = byId('entry');
    if (phase === 'lobby') comment(input.value, 'join');
    else if (phase === 'answer') comment(players[turn].name, input.value);
    input.value = '';
  };

  if (synth && window.SpeechSynthesisUtterance) {
    synth.onvoiceschanged = updateVoices;
    updateVoices();
  }
  loadVoice();
  setInterval(tick, 100);
})();
